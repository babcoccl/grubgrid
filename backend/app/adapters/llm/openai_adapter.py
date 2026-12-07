from openai import AsyncOpenAI

from app.adapters.llm.base import T


class OpenAILLMAdapter:
    """LLMProvider backed by any OpenAI-compatible endpoint (local Qwen or a cloud API)."""

    def __init__(self, *, base_url: str, api_key: str, model: str) -> None:
        self._client = AsyncOpenAI(base_url=base_url, api_key=api_key)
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
        content = await self._complete(system_prompt, user_prompt, model, json_mode=True)
        return response_model.model_validate_json(content)

    async def _complete(
        self, system_prompt: str, user_prompt: str, model: str | None, *, json_mode: bool
    ) -> str:
        completion = await self._client.chat.completions.create(
            model=model or self._model,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            response_format={"type": "json_object"} if json_mode else {"type": "text"},
        )
        return completion.choices[0].message.content or ""
