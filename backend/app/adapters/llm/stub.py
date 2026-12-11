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
        presence_penalty: float | None = None,
        frequency_penalty: float | None = None,
        top_p: float | None = None,
    ) -> T:
        self._record(
            system_prompt,
            user_prompt,
            model,
            max_tokens,
            temperature,
            presence_penalty,
            frequency_penalty,
            top_p,
        )
        if self.error is not None:
            raise self.error
        fixture = self._json_fixtures.get(response_model.__name__)
        if fixture is None:
            for base in response_model.__mro__[1:]:
                fixture = self._json_fixtures.get(base.__name__)
                if fixture is not None:
                    break
        return response_model.model_validate(fixture)

    async def complete_text(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        model: str | None = None,
        max_tokens: int | None = None,
    ) -> str:
        self._record(system_prompt, user_prompt, model, max_tokens, None, None, None, None)
        return self._text

    def _record(
        self,
        system_prompt: str,
        user_prompt: str,
        model: str | None,
        max_tokens: int | None,
        temperature: float | None,
        presence_penalty: float | None,
        frequency_penalty: float | None,
        top_p: float | None,
    ) -> None:
        self.calls.append(
            {
                "system_prompt": system_prompt,
                "user_prompt": user_prompt,
                "model": model,
                "max_tokens": max_tokens,
                "temperature": temperature,
                "presence_penalty": presence_penalty,
                "frequency_penalty": frequency_penalty,
                "top_p": top_p,
            }
        )
