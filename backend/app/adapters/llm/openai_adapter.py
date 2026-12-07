import json
import re
from typing import Any, cast

from openai import NOT_GIVEN, AsyncOpenAI
from openai.types import ResponseFormatJSONObject
from pydantic import ValidationError

from app.adapters.llm.base import T


class LLMOutputError(ValueError):
    """Raised when an LLM cannot produce schema-valid JSON after one repair retry."""


def _strip_json_fences(content: str) -> str:
    without_thinking = re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL | re.IGNORECASE)
    stripped = without_thinking.strip()
    match = re.fullmatch(r"```(?:json)?\s*(.*?)\s*```", stripped, flags=re.DOTALL | re.IGNORECASE)
    return (match.group(1) if match else stripped).strip()


class OpenAILLMAdapter:
    """LLMProvider backed by any OpenAI-compatible endpoint (local Qwen or a cloud API)."""

    def __init__(self, *, base_url: str, api_key: str, model: str, timeout: float = 60.0) -> None:
        self._client = AsyncOpenAI(base_url=base_url, api_key=api_key, timeout=timeout)
        self._model = model

    async def complete_text(
        self, *, system_prompt: str, user_prompt: str, model: str | None = None
    ) -> str:
        return await self._complete(system_prompt, user_prompt, model, json_mode=False)

    async def complete_json(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        response_model: type[T],
        model: str | None = None,
    ) -> T:
        schema = json.dumps(response_model.model_json_schema(), separators=(",", ":"))
        structured_system_prompt = (
            f"{system_prompt}\n\nOutput ONLY valid JSON matching this JSON Schema. "
            f"Do not use markdown fences or explanatory text.\n{schema}"
        )
        content = await self._complete(structured_system_prompt, user_prompt, model, json_mode=True)
        try:
            return response_model.model_validate_json(_strip_json_fences(content))
        except ValidationError as first_error:
            repair_prompt = (
                f"{user_prompt}\n\nYour prior output was invalid JSON for the required schema.\n"
                f"Validation error: {first_error}\n"
                f"Invalid output:\n{content}\n\n"
                "Return corrected valid JSON only, with no markdown or explanation."
            )
            repaired = await self._complete(
                structured_system_prompt, repair_prompt, model, json_mode=True
            )
            try:
                return response_model.model_validate_json(_strip_json_fences(repaired))
            except ValidationError as second_error:
                raise LLMOutputError(
                    f"LLM output failed schema validation after repair retry: {second_error}"
                ) from second_error

    async def _complete(
        self, system_prompt: str, user_prompt: str, model: str | None, *, json_mode: bool
    ) -> str:
        create = cast(Any, self._client.chat.completions.create)
        completion = await create(
            model=model or self._model,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            response_format=(
                ResponseFormatJSONObject(type="json_object") if json_mode else NOT_GIVEN
            ),
        )
        return completion.choices[0].message.content or ""
