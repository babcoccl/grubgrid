from datetime import date
from pathlib import Path
from types import SimpleNamespace

import httpcore
import pytest
from pydantic import BaseModel, ValidationError

from app.adapters.exports import CartExportAdapter, ExportItem, StubCartExportAdapter
from app.adapters.flyers import FlyerProvider, RawStoreDeal, StubFlyerProvider
from app.adapters.llm import LLMOutputError, LLMProvider, OpenAILLMAdapter, StubLLMProvider
from app.adapters.recipes import parse_recipe_html, validate_public_http_url
from app.adapters.recipes.http_fetcher import PublicIPNetworkBackend, ssrf_safe_transport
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
    assert "Output ONLY valid JSON matching the requested schema" in system_prompt
    assert '"prep_minutes"' not in system_prompt


class SchemaUnsupportedCompletions(FakeCompletions):
    async def create(self, **kwargs):
        self.calls.append(kwargs)
        if len(self.calls) == 1:
            exc = Exception("json_schema response_format unsupported")
            exc.status_code = 400
            raise exc
        return _completion(self.outputs.pop(0))


async def test_openai_json_object_fallback_embeds_schema() -> None:
    adapter = OpenAILLMAdapter(
        base_url="http://llm.test", api_key="test", model="qwen", timeout=12.5
    )
    completions = SchemaUnsupportedCompletions(['{"title":"Tacos","prep_minutes":20}'])
    adapter._client = SimpleNamespace(chat=SimpleNamespace(completions=completions))

    result = await adapter.complete_json(
        system_prompt="s", user_prompt="u", response_model=MealIdea
    )

    assert result.prep_minutes == 20
    assert len(completions.calls) == 2
    assert completions.calls[0]["response_format"]["type"] == "json_schema"
    assert completions.calls[1]["response_format"].type == "json_object"
    fallback_prompt = completions.calls[1]["messages"][0]["content"]
    assert "JSON Schema" in fallback_prompt and '"prep_minutes"' in fallback_prompt


async def test_openai_complete_json_strips_think_blocks_before_json() -> None:
    adapter, completions = _adapter_with_outputs(
        ['<think>reasoning here</think>\n```json\n{"title":"Tacos","prep_minutes":20}\n```']
    )
    result = await adapter.complete_json(
        system_prompt="s", user_prompt="u", response_model=MealIdea
    )
    assert result == MealIdea(title="Tacos", prep_minutes=20)
    assert len(completions.calls) == 1


async def test_openai_complete_json_strips_think_blocks_without_fences() -> None:
    adapter, completions = _adapter_with_outputs(
        ['<think>reasoning here</think>\n{"title":"Tacos","prep_minutes":20}']
    )
    result = await adapter.complete_json(
        system_prompt="s", user_prompt="u", response_model=MealIdea
    )
    assert result == MealIdea(title="Tacos", prep_minutes=20)
    assert len(completions.calls) == 1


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


def test_ssrf_safe_transport_enables_http2() -> None:
    transport = ssrf_safe_transport()
    assert transport._pool._http2 is True  # type: ignore[attr-defined]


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


# --- Phase 1C: Flipp flyer adapter -------------------------------------------


def _flipp_item(**overrides):
    item = {
        "id": 1,
        "flyer_item_id": 111,
        "name": "Boneless Chicken Breast",
        "merchant_name": "Hannaford",
        "current_price": 2.99,
        "pre_price_text": "",
        "post_price_text": "/lb",
        "price_text": "",
        "valid_from": "2026-12-06T00:00:00-05:00",
        "valid_to": "2026-12-12T23:59:59-05:00",
        "original_price": 4.99,
    }
    item.update(overrides)
    return item


def test_parse_flipp_items_filters_formats_and_categorizes() -> None:
    from app.adapters.flyers.flipp_adapter import parse_flipp_items

    payload = {
        "items": [
            _flipp_item(),
            _flipp_item(id=2, flyer_item_id=222, name="Ground Beef 80/20 3 lb Family Pack"),
            _flipp_item(id=3, flyer_item_id=333, merchant_name="Walmart", name="Tide Detergent"),
            _flipp_item(id=4, flyer_item_id=444, name=""),  # empty name dropped
            _flipp_item(id=5, flyer_item_id=555, name="Boneless Chicken Breast"),  # dupe
            _flipp_item(
                id=6,
                flyer_item_id=666,
                name="Honeycrisp Apples",
                current_price=None,
                price_text="2/$5.00",
                valid_to="not-a-date",
            ),
            _flipp_item(
                id=7,
                flyer_item_id=777,
                name="Mystery Item",
                current_price=None,
                price_text="",
                pre_price_text="",
                post_price_text="",
            ),
        ]
    }
    deals = parse_flipp_items(payload, store_slug="hannaford", aliases=["hannaford"])
    assert len(deals) == 4
    chicken = deals[0]
    assert chicken.sale_price_text == "$2.99/lb"
    assert chicken.category == "meat"
    assert chicken.valid_through == date(2026, 12, 12)
    assert chicken.normalized_ingredient == "boneless chicken breast"
    assert chicken.raw_payload["merchant_name"] == "Hannaford"

    beef = deals[1]
    assert beef.normalized_ingredient == "ground beef 80/20"
    assert beef.category == "meat"

    apples = deals[2]
    assert apples.sale_price_text == "2/$5.00"
    assert apples.category == "produce"
    assert apples.valid_through is None  # malformed date tolerated

    mystery = deals[3]
    assert mystery.sale_price_text == "On Sale"
    assert mystery.category == "other"


def test_parse_flipp_items_extracts_only_safe_https_images() -> None:
    from app.adapters.flyers.flipp_adapter import parse_flipp_items

    payload = {
        "items": [
            _flipp_item(
                flyer_item_id=1,
                name="Chicken breast",
                clean_image_url="https://images.example.com/clean.jpg",
                clipping_image_url="https://images.example.com/clipping.jpg",
            ),
            _flipp_item(
                flyer_item_id=2,
                name="Ground beef",
                clean_image_url="http://images.example.com/insecure.jpg",
                clipping_image_url="https://images.example.com/clipping.jpg",
                large_image_url="https://images.example.com/large.jpg",
            ),
            _flipp_item(
                flyer_item_id=3,
                name="Broccoli",
                image_url="javascript:alert(1)",
            ),
            _flipp_item(
                flyer_item_id=4,
                name="Milk",
                image_url=f"https://images.example.com/{'x' * 1001}.jpg",
            ),
        ]
    }
    deals = parse_flipp_items(payload, store_slug="hannaford", aliases=["hannaford"])
    assert deals[0].image_url == "https://images.example.com/clean.jpg"
    assert deals[1].image_url == "https://images.example.com/clipping.jpg"
    assert deals[2].image_url is None
    assert deals[3].image_url is None


def test_parse_flipp_items_merchant_aliases_and_cap() -> None:
    from app.adapters.flyers.flipp_adapter import MAX_DEALS_PER_STORE, parse_flipp_items

    payload = {
        "items": [
            _flipp_item(merchant_name="Shaw's Supermarket", name=f"Item {i}", flyer_item_id=i)
            for i in range(100)
        ]
        + [_flipp_item(merchant_name="Shaws", name="Milk gallon", flyer_item_id=999)]
    }
    deals = parse_flipp_items(payload, store_slug="shaws", aliases=["shaw's", "shaws"])
    assert len(deals) == MAX_DEALS_PER_STORE
    # alias "shaws" also matches "shaw's supermarket" (substring) plus the plain Shaws item
    assert any(
        d.item_name == "Milk gallon"
        for d in parse_flipp_items(
            {"items": payload["items"][-1:]}, store_slug="shaws", aliases=["shaw's", "shaws"]
        )
    )


async def test_flipp_adapter_resilient_per_store_failure() -> None:
    import httpx

    from app.adapters.flyers.flipp_adapter import FlippFlyerAdapter

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.params["q"] == "Hannaford":
            return httpx.Response(200, json={"items": [_flipp_item()]}, request=request)
        return httpx.Response(500, json={"error": "boom"}, request=request)

    adapter = FlippFlyerAdapter(transport=httpx.MockTransport(handler))
    deals = await adapter.fetch_weekly_deals(zip_code="04043", store_slugs=["hannaford", "aldi"])
    assert len(deals) == 1
    assert deals[0].store_slug == "hannaford"
    assert len(adapter.last_warnings) == 1
    assert "aldi" in adapter.last_warnings[0]


async def test_flipp_adapter_handles_malformed_json() -> None:
    import httpx

    from app.adapters.flyers.flipp_adapter import FlippFlyerAdapter

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"not json at all", request=request)

    adapter = FlippFlyerAdapter(transport=httpx.MockTransport(handler))
    deals = await adapter.fetch_weekly_deals(zip_code="04043", store_slugs=["aldi"])
    assert deals == []
    assert adapter.last_warnings


# --- Phase 1D: SearXNG search adapter ----------------------------------------


def test_parse_searxng_results_filters_dedupes_and_caps() -> None:
    from app.adapters.search.searxng_adapter import parse_searxng_results

    payload = {
        "results": [
            {
                "title": "Chicken Dinner",
                "url": "https://recipes.example.com/chicken/",
                "content": "x" * 350,
            },
            {
                "title": "Chicken Dinner dupe",
                "url": "https://recipes.example.com/chicken",
                "content": "dupe",
            },
            {"title": "Video", "url": "https://www.youtube.com/watch?v=1", "content": "video"},
            {"title": "Pin", "url": "https://pinterest.com/pin/1", "content": "pin"},
            {"title": "TikTok", "url": "https://tiktok.com/@x/video/1", "content": "tiktok"},
            {"title": "", "url": "https://recipes.example.com/empty", "content": "empty"},
            {"title": "Bad scheme", "url": "ftp://example.com/recipe", "content": "bad"},
            {"title": "Rice Bowls", "url": "https://recipes.example.com/rice", "content": "rice"},
            {"title": "Soup", "url": "https://recipes.example.com/soup", "content": "soup"},
        ]
    }
    results = parse_searxng_results(payload, max_results=2)
    assert len(results) == 2
    assert results[0].title == "Chicken Dinner"
    assert results[0].url == "https://recipes.example.com/chicken"
    assert len(results[0].snippet) == 300
    assert results[1].title == "Rice Bowls"


def test_parse_searxng_results_preserves_distinct_path_parameters() -> None:
    from app.adapters.search.searxng_adapter import parse_searxng_results

    payload = {
        "results": [
            {"title": "Chicken One", "url": "https://recipes.example.com/chicken;v=1"},
            {"title": "Chicken Two", "url": "https://recipes.example.com/chicken;v=2"},
        ]
    }

    results = parse_searxng_results(payload)

    assert [result.url for result in results] == [
        "https://recipes.example.com/chicken;v=1",
        "https://recipes.example.com/chicken;v=2",
    ]


async def test_searxng_adapter_search_success_and_query_params() -> None:
    import httpx

    from app.adapters.search.searxng_adapter import SearXNGSearchAdapter

    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url)
        return httpx.Response(
            200,
            json={"results": [{"title": "Chicken", "url": "https://recipes.example.com/chicken"}]},
            request=request,
        )

    adapter = SearXNGSearchAdapter(
        "http://searxng.test/", transport=httpx.MockTransport(handler), timeout=0.5
    )
    results = await adapter.search("sheet pan chicken", max_results=3)
    assert len(results) == 1
    assert seen[0].params["q"] == "sheet pan chicken"
    assert seen[0].params["format"] == "json"
    assert seen[0].params["categories"] == "general"
    assert seen[0].params["language"] == "en-US"


async def test_searxng_adapter_degrades_to_empty_on_errors() -> None:
    import httpx

    from app.adapters.search.searxng_adapter import SearXNGSearchAdapter

    def http_error(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"error": "boom"}, request=request)

    adapter = SearXNGSearchAdapter(
        "http://searxng.test", transport=httpx.MockTransport(http_error), timeout=0.5
    )
    assert await adapter.search("anything") == []

    def malformed(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"not json", request=request)

    adapter = SearXNGSearchAdapter(
        "http://searxng.test", transport=httpx.MockTransport(malformed), timeout=0.5
    )
    assert await adapter.search("anything") == []

    def timeout(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=request)

    adapter = SearXNGSearchAdapter(
        "http://searxng.test", transport=httpx.MockTransport(timeout), timeout=0.5
    )
    assert await adapter.search("anything") == []


class SchemaUnsupportedError(Exception):
    status_code = 400


async def test_openai_adapter_uses_json_schema_max_tokens_and_no_retry_configuration() -> None:
    adapter, completions = _adapter_with_outputs(['{"title":"Tacos","prep_minutes":20}'])

    result = await adapter.complete_json(
        system_prompt="s",
        user_prompt="u",
        response_model=MealIdea,
        max_tokens=321,
        repair=False,
    )

    assert result == MealIdea(title="Tacos", prep_minutes=20)
    assert completions.calls[0]["max_tokens"] == 321
    response_format = completions.calls[0]["response_format"]
    assert response_format["type"] == "json_schema"
    assert response_format["json_schema"]["name"] == "MealIdea"
    assert adapter.last_response_format == "json_schema"


async def test_openai_adapter_falls_back_to_json_object_when_schema_is_unsupported() -> None:
    adapter, completions = _adapter_with_outputs(['{"title":"Tacos","prep_minutes":20}'])
    original_create = completions.create
    calls = []

    async def raise_schema_error_then_delegate(**kwargs):
        calls.append(kwargs)
        if len(calls) == 1:
            raise SchemaUnsupportedError("response_format json_schema is not supported")
        return await original_create(**kwargs)

    completions.create = raise_schema_error_then_delegate
    result = await adapter.complete_json(
        system_prompt="s", user_prompt="u", response_model=MealIdea, repair=False
    )

    assert result == MealIdea(title="Tacos", prep_minutes=20)
    assert len(calls) == 2
    assert calls[0]["response_format"]["type"] == "json_schema"
    assert calls[1]["response_format"].type == "json_object"
    assert adapter.last_response_format == "json_object"


async def test_openai_adapter_repair_disabled_does_not_retry_invalid_json() -> None:
    adapter, completions = _adapter_with_outputs(['{"title":"Tacos"}'])

    with pytest.raises(LLMOutputError):
        await adapter.complete_json(
            system_prompt="s", user_prompt="u", response_model=MealIdea, repair=False
        )

    assert len(completions.calls) == 1


def test_openai_adapter_disables_openai_client_retries() -> None:
    adapter = OpenAILLMAdapter(
        base_url="http://llm.test", api_key="test", model="qwen", timeout=12.5
    )
    assert adapter._client.max_retries == 0


def test_parse_flipp_merchants_filters_dedupes_and_validates_logos() -> None:
    from app.adapters.flyers.flipp_adapter import parse_flipp_merchants

    payload = {
        "flyers": [
            {
                "merchant": "Wegmans",
                "categories": ["All Flyers", "Groceries"],
                "merchant_logo": "https://images.example.com/wegmans.png",
            },
            {
                "merchant": "Wegmans",
                "categories": ["Groceries"],
                "merchant_logo": "https://images.example.com/duplicate.png",
            },
            {
                "merchant": "Best Buy",
                "categories": ["Electronics"],
                "merchant_logo": "https://images.example.com/bestbuy.png",
            },
            {
                "merchant": "H-E-B",
                "categories_csv": "All Flyers,Supermarket",
                "merchant_logo": "javascript:alert(1)",
            },
            {
                "merchant": "Costco",
                "categories": ["Warehouse"],
                "merchant_logo": "http://images.example.com/costco.png",
            },
        ]
    }

    stores = parse_flipp_merchants(payload)
    assert [store.name for store in stores] == ["Costco", "H-E-B", "Wegmans"]
    assert stores[0].chain_slug == "costco"
    assert stores[0].logo_url == "http://images.example.com/costco.png"
    assert stores[1].chain_slug == "heb"
    assert stores[1].logo_url is None
    assert stores[2].chain_slug == "wegmans"
    assert stores[2].logo_url == "https://images.example.com/wegmans.png"


def test_parse_flipp_merchants_accepts_food_dict_categories_and_known_chains() -> None:
    from app.adapters.flyers.flipp_adapter import parse_flipp_merchants

    payload = {
        "flyers": [
            {"merchant": "Local Co-op", "categories": [{"name": "Food"}]},
            {"merchant": "Whole Foods", "categories": []},
            {"merchant": "CVS", "categories": ["Pharmacy"]},
        ]
    }

    assert [store.name for store in parse_flipp_merchants(payload)] == [
        "Local Co-op",
        "Whole Foods",
    ]


def test_parse_flipp_items_matches_discovered_chain_names() -> None:
    from app.adapters.flyers.flipp_adapter import parse_flipp_items

    payload = {
        "items": [
            _flipp_item(merchant_name="Wegmans", name="Chicken thighs", flyer_item_id=1),
            _flipp_item(merchant_name="Stop & Shop", name="Broccoli", flyer_item_id=2),
            _flipp_item(merchant_name="H-E-B", name="Milk", flyer_item_id=3),
        ]
    }
    assert parse_flipp_items(payload, store_slug="wegmans", aliases=["wegmans"])
    assert (
        len(parse_flipp_items(payload, store_slug="stop_and_shop", aliases=["stop and shop"])) == 1
    )
    assert len(parse_flipp_items(payload, store_slug="heb", aliases=["heb"])) == 1


def test_chain_slugify_canonicalizes_sprouts_farmers_market() -> None:
    from app.adapters.flyers.flipp_adapter import chain_slugify

    assert chain_slugify("Sprouts Farmers Market") == "sprouts"


def test_parse_flipp_items_matches_common_retailer_suffixes() -> None:
    from app.adapters.flyers.flipp_adapter import parse_flipp_items

    payload = {
        "items": [
            _flipp_item(merchant_name="Walmart Supercenter", name="Milk", flyer_item_id=1),
            _flipp_item(merchant_name="Costco Wholesale", name="Paper towels", flyer_item_id=2),
        ]
    }

    assert len(parse_flipp_items(payload, store_slug="walmart", aliases=["walmart"])) == 1
    assert len(parse_flipp_items(payload, store_slug="costco", aliases=["costco"])) == 1


def test_parse_flipp_items_does_not_merge_similar_grocery_chains() -> None:
    from app.adapters.flyers.flipp_adapter import parse_flipp_items

    payload = {
        "items": [
            _flipp_item(merchant_name="Giant Food", name="Chicken", flyer_item_id=1),
            _flipp_item(merchant_name="Giant Food Stores", name="Broccoli", flyer_item_id=2),
        ]
    }

    deals = parse_flipp_items(payload, store_slug="giant_food", aliases=["giant food"])
    assert [deal.item_name for deal in deals] == ["Chicken"]


async def test_flipp_discover_stores_uses_offline_response_cache_and_never_raises() -> None:
    import httpx

    from app.adapters.flyers.flipp_adapter import FlippFlyerAdapter

    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if request.url.params["postal_code"] == "99999":
            return httpx.Response(500, json={"error": "down"}, request=request)
        return httpx.Response(
            200,
            json={
                "flyers": [
                    {
                        "merchant": "Wegmans",
                        "categories": ["Groceries"],
                        "merchant_logo": "https://images.example.com/wegmans.png",
                    }
                ]
            },
            request=request,
        )

    zip_code = "04199"
    FlippFlyerAdapter._discovery_cache.pop(zip_code, None)  # noqa: SLF001
    adapter = FlippFlyerAdapter(transport=httpx.MockTransport(handler))
    first = await adapter.discover_stores(zip_code=zip_code)
    second = await adapter.discover_stores(zip_code=zip_code)
    assert [store.name for store in first] == ["Wegmans"]
    assert second == first
    assert calls == 1
    assert await adapter.discover_stores(zip_code="99999") == []


async def test_openai_adapter_passes_sampling_controls_when_provided() -> None:
    adapter, completions = _adapter_with_outputs(['{"title":"Tacos","prep_minutes":20}'])

    await adapter.complete_json(
        system_prompt="s",
        user_prompt="u",
        response_model=MealIdea,
        temperature=0.85,
        presence_penalty=0.35,
        top_p=0.92,
    )

    call = completions.calls[0]
    assert call["temperature"] == 0.85
    assert call["presence_penalty"] == 0.35
    assert call["top_p"] == 0.92
    assert "frequency_penalty" not in call
    assert "extra_body" not in call


async def test_openai_adapter_min_p_uses_extra_body_only_when_configured() -> None:
    adapter = OpenAILLMAdapter(
        base_url="http://llm.test", api_key="test", model="qwen", timeout=12.5, min_p=0.05
    )
    completions = FakeCompletions(['{"title":"Tacos","prep_minutes":20}'])
    adapter._client = SimpleNamespace(chat=SimpleNamespace(completions=completions))

    await adapter.complete_json(system_prompt="s", user_prompt="u", response_model=MealIdea)

    assert completions.calls[0]["extra_body"] == {"min_p": 0.05}


async def test_openai_adapter_warns_when_completion_is_truncated(caplog) -> None:
    adapter, completions = _adapter_with_outputs(['{"title":"Tacos","prep_minutes":20}'])

    async def truncated_create(**kwargs):
        completions.calls.append(kwargs)
        return SimpleNamespace(
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(content='{"title":"Tacos","prep_minutes":20}'),
                    finish_reason="length",
                )
            ]
        )

    completions.create = truncated_create
    with caplog.at_level("WARNING"):
        await adapter.complete_json(system_prompt="s", user_prompt="u", response_model=MealIdea)

    assert "truncated" in caplog.text
