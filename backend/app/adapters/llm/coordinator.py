import asyncio
import uuid
from collections.abc import AsyncIterator
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from dataclasses import dataclass
from typing import Literal


@dataclass(eq=False)
class EnrichmentSlotDecision:
    should_run: bool
    reason: Literal["started", "duplicate", "cancelled"]

    def __bool__(self) -> bool:
        return self.should_run

    def __eq__(self, other: object) -> bool:
        if isinstance(other, bool):
            return self.should_run == other
        if isinstance(other, EnrichmentSlotDecision):
            return (self.should_run, self.reason) == (other.should_run, other.reason)
        return False


@dataclass
class EnrichmentTaskState:
    cancelled: bool = False
    claimed: bool = False
    started: bool = False
    done: bool = False
    task: asyncio.Task[object] | None = None


class LLMCoordinator:
    """Serialize background enrichment behind interactive planner calls."""

    def __init__(self, max_concurrency: int | None = None) -> None:
        self._max_concurrency = max_concurrency
        self._condition = asyncio.Condition()
        self._interactive_count = 0
        self._states: dict[tuple[uuid.UUID, uuid.UUID], EnrichmentTaskState] = {}
        self._background_semaphore: asyncio.Semaphore | None = None

    def _semaphore(self) -> asyncio.Semaphore:
        if self._background_semaphore is None:
            if self._max_concurrency is not None:
                slots = self._max_concurrency
            else:
                from app.core.config import get_settings

                slots = get_settings().llm_enrichment_concurrency
            slots = max(1, min(8, slots))
            self._background_semaphore = asyncio.Semaphore(slots)
        return self._background_semaphore

    def register_enrichment(self, household_id: uuid.UUID, meal_id: uuid.UUID) -> bool:
        key = (household_id, meal_id)
        existing = self._states.get(key)
        if existing is not None and not existing.done:
            return False
        self._states[key] = EnrichmentTaskState()
        return True

    async def wait_for_interactive_idle(self, household_id: uuid.UUID | None = None) -> None:
        del household_id  # Interactive planner traffic shares one model server.
        async with self._condition:
            await self._condition.wait_for(lambda: self._interactive_count == 0)

    @asynccontextmanager
    async def interactive_llm_priority(self, household_id: uuid.UUID) -> AsyncIterator[None]:
        async with self._condition:
            self._interactive_count += 1
            for (state_household_id, _), state in self._states.items():
                if state_household_id == household_id and not state.started:
                    state.cancelled = True
            self._condition.notify_all()
        try:
            yield
        finally:
            async with self._condition:
                self._interactive_count = max(0, self._interactive_count - 1)
                self._condition.notify_all()

    @asynccontextmanager
    async def background_enrichment_slot(
        self, household_id: uuid.UUID, meal_id: uuid.UUID
    ) -> AsyncIterator[EnrichmentSlotDecision]:
        key = (household_id, meal_id)
        duplicate = False
        async with self._condition:
            existing = self._states.get(key)
            if existing is not None and not existing.done:
                if existing.claimed:
                    duplicate = True
                state = existing
                state.claimed = True
            else:
                state = EnrichmentTaskState(claimed=True)
                self._states[key] = state
        if duplicate:
            yield EnrichmentSlotDecision(False, "duplicate")
            return

        acquired = False
        try:
            async with self._condition:
                state.task = asyncio.current_task()
            await self.wait_for_interactive_idle(household_id)
            async with self._condition:
                cancelled = state.cancelled
            if not cancelled:
                await self._semaphore().acquire()
                acquired = True
                await self.wait_for_interactive_idle(household_id)
                async with self._condition:
                    if not state.cancelled:
                        state.started = True
            if state.started:
                current_task = asyncio.current_task()
                state.task = current_task
            yield EnrichmentSlotDecision(state.started, "started" if state.started else "cancelled")
        finally:
            if acquired:
                self._semaphore().release()
            async with self._condition:
                state.done = True
                if self._states.get(key) is state:
                    self._states.pop(key, None)
                self._condition.notify_all()

    async def shutdown(self) -> None:
        async with self._condition:
            tasks = [
                state.task
                for state in self._states.values()
                if state.task is not None and not state.task.done()
            ]
            for state in self._states.values():
                state.cancelled = True
            self._condition.notify_all()
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    def reset(self, max_concurrency: int | None = None) -> None:
        self._max_concurrency = max_concurrency
        self._condition = asyncio.Condition()
        self._interactive_count = 0
        self._states = {}
        self._background_semaphore = None


_coordinator = LLMCoordinator()


def get_llm_coordinator() -> LLMCoordinator:
    return _coordinator


def reset_llm_coordinator() -> None:
    _coordinator.reset()


def configure_llm_coordinator(max_concurrency: int | None = None) -> None:
    _coordinator.reset(max_concurrency)


def register_enrichment(household_id: uuid.UUID, meal_id: uuid.UUID) -> bool:
    return _coordinator.register_enrichment(household_id, meal_id)


async def shutdown_llm_coordinator() -> None:
    await _coordinator.shutdown()


async def wait_for_interactive_idle(household_id: uuid.UUID | None = None) -> None:
    await _coordinator.wait_for_interactive_idle(household_id)


def interactive_llm_priority(household_id: uuid.UUID) -> AbstractAsyncContextManager[None]:
    return _coordinator.interactive_llm_priority(household_id)


def background_enrichment_slot(
    household_id: uuid.UUID, meal_id: uuid.UUID
) -> AbstractAsyncContextManager[EnrichmentSlotDecision]:
    return _coordinator.background_enrichment_slot(household_id, meal_id)
