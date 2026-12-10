import logging


def configure_logging(app_env: str) -> None:
    logging.basicConfig(
        level=logging.DEBUG if app_env == "development" else logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    # httpx logs full request URLs (including query strings) at INFO; external
    # provider keys can travel in query strings, so never log them.
    logging.getLogger("httpx").setLevel(logging.WARNING)
