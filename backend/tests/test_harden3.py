import asyncio
import uuid
from types import SimpleNamespace

from pydantic import BaseModel

from app.adapters.llm import OpenAILLMAdapter
from app.adapters.llm.coordinator import LLMCoordinator


class MealIdea(BaseModel):
    title: str
    prep_minutes: int


def _completion(content: str):
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content))])


class FakeCompletions:
    def __init__(self, outputs: list[str]) -> None:
        self.outputs = outputs
        self.calls = []

    async def create(self, **kwargs):
        self.calls.append(kwargs)
        return _completion(self.outputs.pop(0))


def _adapter(
    outputs: list[str], disable_thinking: bool
) -> tuple[OpenAILLMAdapter, FakeCompletions]:
    adapter = OpenAILLMAdapter(
        base_url="http://llm.test",
        api_key="test",
        model="qwen",
        timeout=12.5,
        disable_thinking=disable_thinking,
    )
    completions = FakeCompletions(outputs)
    adapter._client = SimpleNamespace(chat=SimpleNamespace(completions=completions))
    return adapter, completions


async def test_disable_thinking_sends_extra_body_on_json_calls() -> None:
    adapter, completions = _adapter(['{"title":"Tacos","prep_minutes":20}'], True)
    await adapter.complete_json(system_prompt="s", user_prompt="u", response_model=MealIdea)
    assert completions.calls[0]["extra_body"] == {
        "chat_template_kwargs": {"enable_thinking": False}
    }


async def test_thinking_enabled_omits_extra_body() -> None:
    adapter, completions = _adapter(['{"title":"Tacos","prep_minutes":20}'], False)
    await adapter.complete_json(system_prompt="s", user_prompt="u", response_model=MealIdea)
    assert "extra_body" not in completions.calls[0]


async def test_disable_thinking_omits_extra_body_on_text_calls() -> None:
    adapter, completions = _adapter(["plain text"], True)
    result = await adapter.complete_text(system_prompt="s", user_prompt="u")
    assert result == "plain text"
    assert "extra_body" not in completions.calls[0]


async def test_concurrency_two_slots_run_in_parallel() -> None:
    coordinator = LLMCoordinator(max_concurrency=2)
    household_id = uuid.uuid4()
    running = 0
    max_running = 0

    async def enrich(meal_id: uuid.UUID) -> None:
        nonlocal running, max_running
        async with coordinator.background_enrichment_slot(household_id, meal_id) as decision:
            assert decision.should_run
            running += 1
            max_running = max(max_running, running)
            await asyncio.sleep(0.05)
            running -= 1

    await asyncio.gather(*(enrich(uuid.uuid4()) for _ in range(2)))
    assert max_running == 2


async def test_concurrency_default_is_serial() -> None:
    coordinator = LLMCoordinator(max_concurrency=1)
    household_id = uuid.uuid4()
    running = 0
    max_running = 0

    async def enrich(meal_id: uuid.UUID) -> None:
        nonlocal running, max_running
        async with coordinator.background_enrichment_slot(household_id, meal_id) as decision:
            assert decision.should_run
            running += 1
            max_running = max(max_running, running)
            await asyncio.sleep(0.02)
            running -= 1

    await asyncio.gather(*(enrich(uuid.uuid4()) for _ in range(2)))
    assert max_running == 1


async def test_concurrent_slots_pause_behind_interactive_priority() -> None:
    coordinator = LLMCoordinator(max_concurrency=2)
    household_id = uuid.uuid4()
    started: list[uuid.UUID] = []

    async def enrich(meal_id: uuid.UUID) -> None:
        async with coordinator.background_enrichment_slot(household_id, meal_id) as decision:
            if decision.should_run:
                started.append(meal_id)

    async with coordinator.interactive_llm_priority(household_id):
        tasks = [asyncio.create_task(enrich(uuid.uuid4())) for _ in range(2)]
        await asyncio.sleep(0.05)
        assert started == []
    await asyncio.gather(*tasks)
    assert len(started) == 2
