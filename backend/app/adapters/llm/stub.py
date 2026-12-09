from typing import Any

from app.adapters.llm.base import T


class StubLLMProvider:
    """Offline LLMProvider: returns canned fixtures keyed by response model name."""

    def __init__(
        self, *, json_fixtures: dict[str, Any] | None = None, text: str = "stub response"
    ) -> None:
        self._json_fixtures = json_fixtures or {}
        self._text = text
        self.error: Exception | None = None
        self.calls: list[dict[str, object]] = []

    def set_json_fixture(self, response_model_name: str, fixture: Any) -> None:
        self._json_fixtures[response_model_name] = fixture

    async def complete_json(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        response_model: type[T],
        model: str | None = None,
        max_tokens: int | None = None,
        repair: bool = True,
        temperature: float | None = None,
    ) -> T:
        self._record(system_prompt, user_prompt, model, max_tokens, temperature)
        if self.error is not None:
            raise self.error
        return response_model.model_validate(self._json_fixtures[response_model.__name__])

    async def complete_text(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        model: str | None = None,
        max_tokens: int | None = None,
    ) -> str:
        self._record(system_prompt, user_prompt, model, max_tokens, None)
        return self._text

    def _record(
        self,
        system_prompt: str,
        user_prompt: str,
        model: str | None,
        max_tokens: int | None,
        temperature: float | None,
    ) -> None:
        self.calls.append(
            {
                "system_prompt": system_prompt,
                "user_prompt": user_prompt,
                "model": model,
                "max_tokens": max_tokens,
                "temperature": temperature,
            }
        )
