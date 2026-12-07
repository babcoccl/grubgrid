from app.adapters.search.base import SearchResult


class StubSearchProvider:
    """Offline SearchProvider: returns the given fixtures, or deterministic generated results."""

    def __init__(self, results: list[SearchResult] | None = None) -> None:
        self._results = results

    async def search(self, query: str, *, max_results: int = 5) -> list[SearchResult]:
        results = self._results
        if results is None:
            results = [
                SearchResult(
                    title=f"{query} recipe {n}",
                    url=f"https://recipes.example.com/{n}",
                    snippet=f"Stub result {n} for {query}",
                )
                for n in range(1, 4)
            ]
        return results[:max_results]
