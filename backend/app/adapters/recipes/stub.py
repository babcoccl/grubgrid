from app.adapters.recipes.base import ScrapedRecipe


class StubRecipeFetcher:
    """Offline RecipeFetcher keyed by URL, with a safe deterministic default."""

    def __init__(self, fixtures: dict[str, ScrapedRecipe] | None = None) -> None:
        self.fixtures = fixtures or {}
        self.fetched_urls: list[str] = []
        self.error: Exception | None = None

    async def fetch(self, url: str) -> ScrapedRecipe:
        self.fetched_urls.append(url)
        if self.error is not None:
            raise self.error
        return self.fixtures.get(
            url,
            ScrapedRecipe(
                url=url,
                title="Stub Recipe",
                raw_ingredients=["1 lb chicken", "2 cups rice", "1 tbsp oil", "1 tsp salt"],
                instructions="Cook chicken and rice.",
                prep_minutes=10,
                cook_minutes=25,
                total_minutes=35,
                yields="4 servings",
                image_url="https://cdn.example.com/stub-recipe.jpg",
                category="Main Course",
            ),
        )
