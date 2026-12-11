import json
import logging
import re
from typing import Any, cast

from openai import NOT_GIVEN, AsyncOpenAI
from openai.types import ResponseFormatJSONObject
from pydantic import ValidationError

from app.adapters.llm.base import T

logger = logging.getLogger(__name__)


class LLMOutputError(ValueError):
    """Raised when an LLM cannot produce schema-valid JSON."""


def _strip_json_fences(content: str) -> str:
    without_thinking = re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL | re.IGNORECASE)
    stripped = without_thinking.strip()
    match = re.fullmatch(r"```(?:json)?\s*(.*?)\s*```", stripped, flags=re.DOTALL | re.IGNORECASE)
    return (match.group(1) if match else stripped).strip()


def _json_schema_format(response_model: type[T]) -> dict[str, Any]:
    return {
        "type": "json_schema",
        "json_schema": {
            "name": response_model.__name__,
            "schema": response_model.model_json_schema(),
            "strict": False,
        },
    }


def _json_schema_unsupported(exc: Exception) -> bool:
    status_code = getattr(exc, "status_code", None)
    message = str(exc).lower()
    return status_code in {400, 404, 409, 415, 422, 500, 501} and (
        "json_schema" in message or "response_format" in message or "response format" in message
    )


class OpenAILLMAdapter:
    """LLMProvider backed by any OpenAI-compatible endpoint (local Qwen or a cloud API)."""

    def __init__(
        self,
        *,
        base_url: str,
        api_key: str,
        model: str,
        timeout: float = 60.0,
        disable_thinking: bool = False,
        min_p: float | None = None,
    ) -> None:
        self._client = AsyncOpenAI(
            base_url=base_url,
            api_key=api_key,
            timeout=timeout,
            max_retries=0,
        )
        self._model = model
        self._disable_thinking = disable_thinking
        self._min_p = min_p
        self.last_response_format: str | None = None

    async def complete_text(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        model: str | None = None,
        max_tokens: int | None = None,
    ) -> str:
        return await self._complete(
            system_prompt,
            user_prompt,
            model,
            json_mode=False,
            response_model=None,
            max_tokens=max_tokens,
        )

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
        schema = json.dumps(response_model.model_json_schema(), separators=(",", ":"))
        schema_system_prompt = (
            f"{system_prompt}\n\nOutput ONLY valid JSON matching this JSON Schema. "
            f"Do not use markdown fences or explanatory text.\n{schema}"
        )
        native_system_prompt = (
            f"{system_prompt}\n\nOutput ONLY valid JSON matching the requested schema. "
            "No markdown fences or commentary."
        )
        content = await self._complete(
            native_system_prompt,
            user_prompt,
            model,
            json_mode=True,
            response_model=response_model,
            max_tokens=max_tokens,
            temperature=temperature,
            presence_penalty=presence_penalty,
            frequency_penalty=frequency_penalty,
            top_p=top_p,
            fallback_system_prompt=schema_system_prompt,
        )
        try:
            return response_model.model_validate_json(_strip_json_fences(content))
        except ValidationError as first_error:
            if not repair:
                raise LLMOutputError(
                    f"LLM output failed schema validation without repair: {first_error}"
                ) from first_error
            repair_prompt = (
                f"{user_prompt}\n\nYour prior output was invalid JSON for the required schema.\n"
                f"Validation error: {first_error}\n"
                f"Invalid output:\n{content}\n\n"
                "Return corrected valid JSON only, with no markdown or explanation."
            )
            repaired = await self._complete(
                schema_system_prompt,
                repair_prompt,
                model,
                json_mode=True,
                response_model=response_model,
                max_tokens=max_tokens,
                temperature=temperature,
                presence_penalty=presence_penalty,
                frequency_penalty=frequency_penalty,
                top_p=top_p,
            )
            try:
                return response_model.model_validate_json(_strip_json_fences(repaired))
            except ValidationError as second_error:
                raise LLMOutputError(
                    f"LLM output failed schema validation after repair retry: {second_error}"
                ) from second_error

    async def _create_completion(
        self,
        *,
        model: str | None,
        system_prompt: str,
        user_prompt: str,
        response_format: object,
        max_tokens: int | None,
        temperature: float | None = None,
        presence_penalty: float | None = None,
        frequency_penalty: float | None = None,
        top_p: float | None = None,
    ) -> str:
        create = cast(Any, self._client.chat.completions.create)
        kwargs: dict[str, Any] = {}
        extra_body: dict[str, Any] = {}
        if self._disable_thinking and response_format is not NOT_GIVEN:
            extra_body["chat_template_kwargs"] = {"enable_thinking": False}
        if self._min_p is not None:
            extra_body["min_p"] = self._min_p
        if extra_body:
            kwargs["extra_body"] = extra_body
        if presence_penalty is not None:
            kwargs["presence_penalty"] = presence_penalty
        if frequency_penalty is not None:
            kwargs["frequency_penalty"] = frequency_penalty
        if top_p is not None:
            kwargs["top_p"] = top_p
        completion = await create(
            model=model or self._model,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            response_format=response_format,
            max_tokens=max_tokens if max_tokens is not None else NOT_GIVEN,
            temperature=temperature if temperature is not None else NOT_GIVEN,
            **kwargs,
        )
        choice = completion.choices[0]
        if getattr(choice, "finish_reason", None) == "length":
            logger.warning(
                "LLM completion truncated at max_tokens=%s; output may be incomplete",
                max_tokens,
            )
        return choice.message.content or ""

    async def _complete(
        self,
        system_prompt: str,
        user_prompt: str,
        model: str | None,
        *,
        json_mode: bool,
        response_model: type[T] | None,
        max_tokens: int | None,
        temperature: float | None = None,
        presence_penalty: float | None = None,
        frequency_penalty: float | None = None,
        top_p: float | None = None,
        fallback_system_prompt: str | None = None,
    ) -> str:
        if not json_mode or response_model is None:
            self.last_response_format = None
            return await self._create_completion(
                model=model,
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                response_format=NOT_GIVEN,
                max_tokens=max_tokens,
                temperature=temperature,
                presence_penalty=presence_penalty,
                frequency_penalty=frequency_penalty,
                top_p=top_p,
            )

        try:
            self.last_response_format = "json_schema"
            return await self._create_completion(
                model=model,
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                response_format=_json_schema_format(response_model),
                max_tokens=max_tokens,
                temperature=temperature,
                presence_penalty=presence_penalty,
                frequency_penalty=frequency_penalty,
                top_p=top_p,
            )
        except Exception as exc:
            if not _json_schema_unsupported(exc):
                self.last_response_format = "json_schema"
                raise
            self.last_response_format = "json_object"
            return await self._create_completion(
                model=model,
                system_prompt=fallback_system_prompt or system_prompt,
                user_prompt=user_prompt,
                response_format=ResponseFormatJSONObject(type="json_object"),
                max_tokens=max_tokens,
                temperature=temperature,
                presence_penalty=presence_penalty,
                frequency_penalty=frequency_penalty,
                top_p=top_p,
            )
