from app.adapters.flyers.base import RawStoreDeal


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
