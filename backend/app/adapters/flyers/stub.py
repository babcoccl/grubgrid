from app.adapters.flyers.base import DiscoveredStore, RawStoreDeal


class StubFlyerProvider:
    """Offline FlyerProvider: returns fixture deals filtered to the requested stores."""

    def __init__(self, deals: list[RawStoreDeal] | None = None) -> None:
        self._deals = deals

    async def fetch_weekly_deals(
        self, *, zip_code: str, store_slugs: list[str]
    ) -> list[RawStoreDeal]:
        if self._deals is not None:
            return [deal for deal in self._deals if deal.store_slug in store_slugs]
        return [
            RawStoreDeal(
                store_slug=slug,
                item_name="Ground beef 80/20",
                sale_price_text="$3.99/lb",
                category="meat",
                raw_payload={"zip_code": zip_code},
            )
            for slug in store_slugs
        ]

    async def discover_stores(self, *, zip_code: str) -> list[DiscoveredStore]:
        names = [
            ("Hannaford", "hannaford"),
            ("ALDI", "aldi"),
            ("Market Basket", "market_basket"),
            ("Costco", "costco"),
            ("Target", "target"),
            ("Walmart", "walmart"),
        ]
        return [
            DiscoveredStore(
                name=name,
                chain_slug=slug,
                logo_url=f"https://logos.example.com/{slug}.png",
                supports_flyers=True,
            )
            for name, slug in names
        ]
