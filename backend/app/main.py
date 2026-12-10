import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import APIRouter, FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import text
from starlette.types import ASGIApp, Receive, Scope, Send

from app import __version__
from app.adapters.llm.coordinator import shutdown_llm_coordinator
from app.core.config import get_settings
from app.core.deps import DbSession
from app.core.logging import configure_logging
from app.deals.router import deals_router
from app.households.router import auth_router, households_router
from app.insights.router import insights_router
from app.meals.router import meals_router
from app.planner.router import planner_router
from app.routines.router import routines_router
from app.shopping.product_links import product_links_router
from app.shopping.router import shopping_router
from app.staples.router import staples_router

logger = logging.getLogger(__name__)


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"
    version: str = __version__


class ReadyResponse(BaseModel):
    status: Literal["ready"] = "ready"
    database: Literal["ok"] = "ok"


health_router = APIRouter(prefix="/health", tags=["health"])


@health_router.get("")
async def health() -> HealthResponse:
    return HealthResponse()


@health_router.get("/ready")
async def ready(db: DbSession) -> ReadyResponse:
    try:
        await db.execute(text("SELECT 1"))
    except Exception:
        logger.exception("Readiness check failed")
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Database unavailable") from None
    return ReadyResponse()


class UnhandledExceptionMiddleware:
    """Catch unhandled exceptions INSIDE CORSMiddleware so 500 responses keep
    Access-Control-Allow-Origin instead of surfacing as a CORS block in browsers.

    Registered before CORSMiddleware: add_middleware inserts at position 0, so the
    first registration ends up innermost in the final middleware stack.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        try:
            await self.app(scope, receive, send)
        except Exception:
            logger.exception("Unhandled exception on %s %s", scope.get("method"), scope.get("path"))
            response = JSONResponse(status_code=500, content={"detail": "Internal server error"})
            await response(scope, receive, send)


@asynccontextmanager
async def _lifespan(_app: FastAPI) -> AsyncIterator[None]:
    try:
        yield
    finally:
        await shutdown_llm_coordinator()


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.app_env)
    app = FastAPI(title=settings.app_name, version=__version__, lifespan=_lifespan)
    app.add_middleware(UnhandledExceptionMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    api = APIRouter(prefix="/api/v1")
    api.include_router(health_router)
    api.include_router(auth_router)
    api.include_router(households_router)
    api.include_router(staples_router)
    api.include_router(meals_router)
    api.include_router(deals_router)
    api.include_router(planner_router)
    api.include_router(routines_router)
    api.include_router(shopping_router)
    api.include_router(product_links_router)
    api.include_router(insights_router)
    app.include_router(api)
    return app


app = create_app()
