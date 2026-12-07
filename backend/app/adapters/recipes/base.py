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


class RecipeFetcher(Protocol):
    async def fetch(self, url: str) -> ScrapedRecipe: ...
