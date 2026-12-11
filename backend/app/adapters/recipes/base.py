from typing import Protocol

from pydantic import BaseModel, Field


class ScrapedRecipe(BaseModel):
    url: str
    title: str | None = None
    raw_ingredients: list[str] = Field(default_factory=list)
    instructions: str | None = None
    prep_minutes: int | None = None
    cook_minutes: int | None = None
    total_minutes: int | None = None
    yields: str | None = None
    fallback_text: str | None = None
    image_url: str | None = None
    category: str | None = None


class RecipeFetcher(Protocol):
    async def fetch(self, url: str) -> ScrapedRecipe: ...


class RecipeFetchError(ValueError):
    def __init__(
        self,
        message: str,
        *,
        status_code: int | None = None,
        is_transient: bool = False,
        final_url: str | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.is_transient = is_transient
        self.final_url = final_url
