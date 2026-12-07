from pathlib import Path

import pytest
from pydantic import BaseModel, ValidationError

from app.adapters.exports import CartExportAdapter, ExportItem, StubCartExportAdapter
from app.adapters.flyers import FlyerProvider, RawStoreDeal, StubFlyerProvider
from app.adapters.llm import LLMProvider, StubLLMProvider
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
