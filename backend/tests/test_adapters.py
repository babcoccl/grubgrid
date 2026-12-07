from pathlib import Path
from types import SimpleNamespace

import httpcore
import pytest
from pydantic import BaseModel, ValidationError

from app.adapters.exports import CartExportAdapter, ExportItem, StubCartExportAdapter
from app.adapters.flyers import FlyerProvider, RawStoreDeal, StubFlyerProvider
from app.adapters.llm import LLMOutputError, LLMProvider, OpenAILLMAdapter, StubLLMProvider
from app.adapters.recipes import parse_recipe_html, validate_public_http_url
from app.adapters.recipes.http_fetcher import PublicIPNetworkBackend
from app.adapters.search import SearchProvider, SearchResult, StubSearchProvider
from app.adapters.storage import LocalStorageAdapter, StorageProvider, StubStorageProvider


class MealIdea(BaseModel):
    title: str
    prep_minutes: int


async def test_stub_llm_returns_validated_fixtures_and_records_calls() -> None:
    llm: LLMProvider = StubLLMProvider(
        json_fixtures={"MealIdea": {"title": "Tacos", "prep_minutes": 20}}, text="hello"
    )
    idea = await llm.complete_json(system_prompt="s", user_prompt="u", response_model=MealIdea)
    assert idea == MealIdea(title="Tacos", prep_minutes=20)
    assert await llm.complete_text(system_prompt="s", user_prompt="u", model="fast") == "hello"
    assert isinstance(llm, StubLLMProvider)
    assert [call["model"] for call in llm.calls] == [None, "fast"]


async def test_stub_llm_rejects_fixture_that_violates_schema() -> None:
    llm = StubLLMProvider(json_fixtures={"MealIdea": {"title": "Tacos"}})
    with pytest.raises(ValidationError):
        await llm.complete_json(system_prompt="s", user_prompt="u", response_model=MealIdea)


async def test_stub_search_is_deterministic_and_honours_max_results() -> None:
    search: SearchProvider = StubSearchProvider()
    first = await search.search("sheet pan chicken", max_results=2)
    assert first == await search.search("sheet pan chicken", max_results=2)
    assert len(first) == 2
    assert "sheet pan chicken" in first[0].title

    fixture = [SearchResult(title="Chili", url="https://recipes.example.com/chili")]
    assert await StubSearchProvider(fixture).search("anything") == fixture


async def test_stub_flyer_returns_deals_for_requested_stores_only() -> None:
    flyers: FlyerProvider = StubFlyerProvider()
    deals = await flyers.fetch_weekly_deals(zip_code="04043", store_slugs=["hannaford", "aldi"])
    assert [deal.store_slug for deal in deals] == ["hannaford", "aldi"]

    fixture = [
        RawStoreDeal(store_slug="hannaford", item_name="Chicken thighs", sale_price_text="$1.99"),
        RawStoreDeal(store_slug="costco", item_name="Butter", sale_price_text="$9.99"),
    ]
    filtered = await StubFlyerProvider(fixture).fetch_weekly_deals(
        zip_code="04043", store_slugs=["hannaford"]
    )
    assert [deal.item_name for deal in filtered] == ["Chicken thighs"]


def test_stub_cart_export_builds_content_and_search_links() -> None:
    exporter: CartExportAdapter = StubCartExportAdapter()
    items = [ExportItem(display_name="Ground beef"), ExportItem(display_name="Soft shells")]

    plain = exporter.export_items(store_name="Aldi", items=items)
    assert plain.content == "- Ground beef\n- Soft shells"
    assert plain.links == []

    linked = exporter.export_items(
        store_name="Hannaford",
        items=items,
        search_url_template="https://shop.example.com/search?keyword={query}",
    )
    assert linked.links == [
        "https://shop.example.com/search?keyword=Ground+beef",
        "https://shop.example.com/search?keyword=Soft+shells",
    ]


@pytest.mark.parametrize("kind", ["stub", "local"])
async def test_storage_roundtrip(kind: str, tmp_path: Path) -> None:
    storage: StorageProvider = (
        StubStorageProvider() if kind == "stub" else LocalStorageAdapter(tmp_path)
    )
    locator = await storage.put_bytes("receipts/2026/a.txt", b"milk", "text/plain")
    assert locator
    assert await storage.get_bytes("receipts/2026/a.txt") == b"milk"

    await storage.delete("receipts/2026/a.txt")
    await storage.delete("receipts/2026/a.txt")  # deleting a missing key is a no-op
    with pytest.raises(KeyError):
        await storage.get_bytes("receipts/2026/a.txt")


async def test_local_storage_rejects_keys_outside_root(tmp_path: Path) -> None:
    storage = LocalStorageAdapter(tmp_path / "root")
    for key in ("../escape.txt", "/etc/passwd", ""):
        with pytest.raises(ValueError, match="Invalid storage key"):
            await storage.put_bytes(key, b"x", "text/plain")


def _completion(content: str):
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content))])


class FakeCompletions:
    def __init__(self, outputs: list[str]) -> None:
        self.outputs = outputs
        self.calls = []

    async def create(self, **kwargs):
        self.calls.append(kwargs)
        return _completion(self.outputs.pop(0))


def _adapter_with_outputs(outputs: list[str]) -> tuple[OpenAILLMAdapter, FakeCompletions]:
    adapter = OpenAILLMAdapter(
        base_url="http://llm.test", api_key="test", model="qwen", timeout=12.5
    )
    completions = FakeCompletions(outputs)
    adapter._client = SimpleNamespace(chat=SimpleNamespace(completions=completions))
    return adapter, completions


async def test_openai_complete_json_strips_markdown_fences() -> None:
    adapter, completions = _adapter_with_outputs(
        ['```json\n{"title":"Tacos","prep_minutes":20}\n```']
    )
    result = await adapter.complete_json(
        system_prompt="s", user_prompt="u", response_model=MealIdea
    )
    assert result == MealIdea(title="Tacos", prep_minutes=20)
    assert len(completions.calls) == 1
    system_prompt = completions.calls[0]["messages"][0]["content"]
    assert "JSON Schema" in system_prompt and '"prep_minutes"' in system_prompt


async def test_openai_complete_json_repairs_once_then_succeeds() -> None:
    adapter, completions = _adapter_with_outputs(
        ['{"title":"Tacos"}', '{"title":"Tacos","prep_minutes":20}']
    )
    result = await adapter.complete_json(
        system_prompt="s", user_prompt="u", response_model=MealIdea
    )
    assert result.prep_minutes == 20
    assert len(completions.calls) == 2
    repair_prompt = completions.calls[1]["messages"][1]["content"]
    assert "prior output was invalid" in repair_prompt
    assert "Validation error" in repair_prompt


async def test_openai_complete_json_raises_after_failed_repair() -> None:
    adapter, completions = _adapter_with_outputs(['{"title":"Tacos"}', '{"title":"Still bad"}'])
    with pytest.raises(LLMOutputError):
        await adapter.complete_json(system_prompt="s", user_prompt="u", response_model=MealIdea)
    assert len(completions.calls) == 2


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/x",
        "http://192.168.1.10/x",
        "http://10.0.0.8/x",
        "http://169.254.169.254/latest/meta-data",
        "http://localhost:11434",
        "file:///etc/passwd",
        "ftp://example.com",
    ],
)
async def test_recipe_fetcher_ssrf_guard_rejects_non_public_urls(url: str) -> None:
    with pytest.raises(ValueError):
        await validate_public_http_url(url)


def test_parse_recipe_html_extracts_schema_org_recipe() -> None:
    html = """<html><head><script type="application/ld+json">
    {"@context":"https://schema.org","@type":"Recipe","name":"Test Chicken",
     "recipeIngredient":["1 lb chicken","salt"],"recipeInstructions":"Cook it.",
     "prepTime":"PT10M","cookTime":"PT20M","totalTime":"PT30M","recipeYield":"4 servings"}
    </script></head><body>Recipe</body></html>"""
    recipe = parse_recipe_html(html, "https://example.com/chicken")
    assert recipe.title == "Test Chicken"
    assert recipe.raw_ingredients == ["1 lb chicken", "salt"]
    assert recipe.instructions == "Cook it."
    assert recipe.prep_minutes == 10
    assert recipe.cook_minutes == 20
    assert recipe.total_minutes == 30
    assert recipe.yields == "4 servings"
    assert recipe.fallback_text is None


def test_parse_recipe_html_falls_back_to_visible_text() -> None:
    html = """<html><body><header>noise</header><main><h1>Plain page</h1>
    <p>Some text</p><script>bad()</script></main><footer>foot</footer></body></html>"""
    recipe = parse_recipe_html(html, "https://example.com/plain")
    assert recipe.title is None
    assert recipe.raw_ingredients == []
    assert recipe.fallback_text == "Plain page\nSome text"


class RecordingNetworkBackend:
    def __init__(self) -> None:
        self.hosts: list[str] = []

    async def connect_tcp(self, host: str, port: int, **kwargs):
        self.hosts.append(host)
        raise httpcore.ConnectError("recorded")

    async def connect_unix_socket(self, path: str, **kwargs):
        raise httpcore.ConnectError("unix")

    async def sleep(self, seconds: float) -> None:
        return None


async def test_public_ip_network_backend_rejects_private_ips_before_connecting() -> None:
    delegate = RecordingNetworkBackend()
    backend = PublicIPNetworkBackend(delegate)  # type: ignore[arg-type]
    with pytest.raises(httpcore.ConnectError):
        await backend.connect_tcp("127.0.0.1", 80)
    assert delegate.hosts == []


async def test_public_ip_network_backend_connects_only_to_literal_public_ip() -> None:
    delegate = RecordingNetworkBackend()
    backend = PublicIPNetworkBackend(delegate)  # type: ignore[arg-type]
    with pytest.raises(httpcore.ConnectError, match="recorded"):
        await backend.connect_tcp("8.8.8.8", 80)
    assert delegate.hosts == ["8.8.8.8"]
