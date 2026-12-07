import logging


def configure_logging(app_env: str) -> None:
    logging.basicConfig(
        level=logging.DEBUG if app_env == "development" else logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
