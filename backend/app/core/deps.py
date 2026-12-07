import uuid
from typing import Annotated, Literal

import jwt
from fastapi import Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.adapters.flyers.base import FlyerProvider
from app.adapters.flyers.flipp_adapter import FlippFlyerAdapter
from app.adapters.flyers.stub import StubFlyerProvider
from app.adapters.llm.base import LLMProvider
from app.adapters.llm.openai_adapter import OpenAILLMAdapter
from app.adapters.llm.stub import StubLLMProvider
from app.adapters.recipes.base import RecipeFetcher
from app.adapters.recipes.http_fetcher import HttpRecipeFetcher
from app.adapters.recipes.stub import StubRecipeFetcher
from app.core.config import get_settings
from app.core.database import SessionLocal, get_db
from app.core.security import decode_session_token
from app.households.models import HouseholdMember, User

DbSession = Annotated[AsyncSession, Depends(get_db)]


def default_meal_enrichment_fixture() -> dict[str, object]:
    return {
        "title": "Family Dinner",
        "source_type": "text_casual",
        "prep_minutes": 10,
        "cook_minutes": 20,
        "pre_prep_notes": None,
        "kid_variation_notes": "Set aside a plain portion before adding strong seasoning.",
        "tags": {"proteins": [], "cuisines": [], "cooking_methods": [], "effort_level": "quick"},
        "allergen_flags": [],
        "components": [
            {
                "role": "main",
                "name": "Family dinner",
                "prep_style": "from_scratch",
                "instructions": None,
                "recipe_url": None,
            }
        ],
        "ingredients": [
            {
                "display_name": "Chicken",
                "quantity": 1,
                "unit": "lb",
                "category": "meat",
                "is_optional": False,
                "for_kid_variation": False,
            }
        ],
    }


def get_llm_provider() -> LLMProvider:
    settings = get_settings()
    if settings.llm_provider == "openai":
        return OpenAILLMAdapter(
            base_url=settings.llm_base_url,
            api_key=settings.llm_api_key,
            model=settings.llm_model,
            timeout=settings.llm_timeout_seconds,
        )
    return StubLLMProvider(
        json_fixtures={"MealEnrichmentResult": default_meal_enrichment_fixture()}
    )


def get_flyer_provider() -> FlyerProvider:
    if get_settings().flyer_provider == "flipp":
        return FlippFlyerAdapter()
    return StubFlyerProvider()


def get_recipe_fetcher() -> RecipeFetcher:
    if get_settings().recipe_fetcher == "http":
        return HttpRecipeFetcher()
    return StubRecipeFetcher()


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    return SessionLocal


LLMProviderDep = Annotated[LLMProvider, Depends(get_llm_provider)]
FlyerProviderDep = Annotated[FlyerProvider, Depends(get_flyer_provider)]
RecipeFetcherDep = Annotated[RecipeFetcher, Depends(get_recipe_fetcher)]
SessionFactoryDep = Annotated[async_sessionmaker[AsyncSession], Depends(get_session_factory)]


class AuthContext(BaseModel):
    user_id: uuid.UUID
    household_id: uuid.UUID
    role: Literal["owner", "member"]
    email: str
    display_name: str


def _extract_token(request: Request) -> str | None:
    token = request.cookies.get(get_settings().session_cookie_name)
    if token:
        return token
    scheme, _, credentials = request.headers.get("Authorization", "").partition(" ")
    return credentials if scheme.lower() == "bearer" and credentials else None


async def get_current_context(request: Request, db: DbSession) -> AuthContext:
    unauthorized = HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")
    token = _extract_token(request)
    if token is None:
        raise unauthorized
    try:
        payload = decode_session_token(token)
        user_id = uuid.UUID(payload["sub"])
        household_id = uuid.UUID(payload["hid"])
    except (jwt.PyJWTError, ValueError):
        raise unauthorized from None

    row = (
        await db.execute(
            select(User, HouseholdMember.role)
            .join(HouseholdMember, HouseholdMember.user_id == User.id)
            .where(
                User.id == user_id,
                User.is_active.is_(True),
                HouseholdMember.household_id == household_id,
            )
        )
    ).first()
    if row is None:
        raise unauthorized
    user, role = row
    return AuthContext(
        user_id=user.id,
        household_id=household_id,
        role=role,
        email=user.email,
        display_name=user.display_name,
    )


CurrentContext = Annotated[AuthContext, Depends(get_current_context)]


async def require_owner(ctx: CurrentContext) -> AuthContext:
    if ctx.role != "owner":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Owner role required")
    return ctx


OwnerContext = Annotated[AuthContext, Depends(require_owner)]
