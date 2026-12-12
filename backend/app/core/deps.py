import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal

import jwt
from fastapi import Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.adapters.exports.base import CartExportAdapter, DigitalCartProvider
from app.adapters.exports.instacart_idp import InstacartIDPAdapter
from app.adapters.exports.search_links import StoreSearchExportAdapter
from app.adapters.exports.stub import StubDigitalCartProvider
from app.adapters.flyers.base import FlyerProvider
from app.adapters.flyers.flipp_adapter import FlippFlyerAdapter
from app.adapters.flyers.stub import StubFlyerProvider
from app.adapters.images.base import ImageProvider
from app.adapters.images.recipe_link import RecipeLinkImageAdapter
from app.adapters.images.stub import StubImageProvider
from app.adapters.llm.base import LLMProvider
from app.adapters.llm.openai_adapter import OpenAILLMAdapter
from app.adapters.llm.stub import StubLLMProvider
from app.adapters.recipes.base import RecipeFetcher
from app.adapters.recipes.http_fetcher import HttpRecipeFetcher
from app.adapters.recipes.stub import StubRecipeFetcher
from app.adapters.search.base import SearchProvider
from app.adapters.search.searxng_adapter import SearXNGSearchAdapter
from app.adapters.search.stub import StubSearchProvider
from app.adapters.storage.base import StorageProvider
from app.adapters.storage.local import LocalStorageAdapter
from app.adapters.storage.stub import StubStorageProvider
from app.core.config import get_settings
from app.core.database import SessionLocal, get_db
from app.core.security import COMPANION_TOKEN_PREFIX, decode_session_token, hash_companion_token
from app.households.models import CompanionToken, HouseholdMember, User

DbSession = Annotated[AsyncSession, Depends(get_db)]
_test_storage_provider = StubStorageProvider()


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
                "instructions": (
                    "1. Season chicken and cook in a skillet over medium-high heat for "
                    "6–7 minutes per side until internal temperature reaches 165°F. "
                    "2. Rest 5 minutes, slice, and serve."
                ),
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


def default_planned_week_fixture() -> dict[str, object]:
    unknown_favorite = "00000000-0000-0000-0000-000000000000"
    new_meal = {
        "title": "Sheet Pan Chicken and Vegetables",
        "brief_description": "Seasoned sheet pan chicken with roasted vegetables.",
        "source_url": "https://recipes.example.com/1",
        "prep_minutes": 15,
        "cook_minutes": 30,
    }
    slots = [
        {
            "day_of_week": 1,
            "existing_meal_id": None,
            "new_meal": new_meal,
            "custom_kid_notes": None,
            "custom_pre_prep_notes": None,
            "reasoning_badge": "New sale-inspired sheet pan dinner",
            "matched_deal_ids": [],
        },
        *[
            {
                "day_of_week": day,
                "existing_meal_id": unknown_favorite,
                "new_meal": None,
                "custom_kid_notes": None,
                "custom_pre_prep_notes": None,
                "reasoning_badge": "Reliable family favorite",
                "matched_deal_ids": [],
            }
            for day in (2, 3, 4, 5)
        ],
    ]
    return {"slots": slots}


def default_single_slot_fixture() -> dict[str, object]:
    return {
        "existing_meal_id": "00000000-0000-0000-0000-000000000000",
        "new_meal": None,
        "custom_kid_notes": None,
        "custom_pre_prep_notes": None,
        "reasoning_badge": "Fresh family favorite",
        "matched_deal_ids": [],
    }


def default_household_profile_brief_fixture() -> dict[str, object]:
    return {
        "cooking_persona": (
            "A practical family kitchen balancing familiar favorites "
            "with a few flavorful weeknight variations."
        ),
        "weeknight_strategy": (
            "Use quick, repeatable dinners with shared ingredients "
            "and appliance-friendly cooking methods."
        ),
        "flavor_directions": ["american", "comfort", "italian"],
        "kid_friendly_strategy": (
            "Keep sauces and strong seasonings flexible with a plain portion when helpful."
        ),
        "protein_rotation_hints": ["chicken", "ground beef", "beans", "pork"],
        "search_query_themes": [
            "easy italian family dinner",
            "quick comfort food weeknight dinner",
            "sheet pan family chicken dinner",
        ],
    }


def default_llm_fixtures() -> dict[str, object]:
    return {
        "MealEnrichmentResult": default_meal_enrichment_fixture(),
        "SlimPlannedWeekDraft": default_planned_week_fixture(),
        "SlimSingleSlotProposal": default_single_slot_fixture(),
        "HouseholdProfileBrief": default_household_profile_brief_fixture(),
    }


def get_llm_provider() -> LLMProvider:
    settings = get_settings()
    if settings.llm_provider == "openai":
        return OpenAILLMAdapter(
            base_url=settings.llm_base_url,
            api_key=settings.llm_api_key,
            model=settings.llm_model,
            timeout=settings.llm_timeout_seconds,
            disable_thinking=settings.llm_disable_thinking,
            min_p=settings.llm_min_p,
        )
    return StubLLMProvider(json_fixtures=default_llm_fixtures())


def get_flyer_provider() -> FlyerProvider:
    if get_settings().flyer_provider == "flipp":
        return FlippFlyerAdapter()
    return StubFlyerProvider()


def get_recipe_fetcher() -> RecipeFetcher:
    if get_settings().recipe_fetcher == "http":
        return HttpRecipeFetcher()
    return StubRecipeFetcher()


def get_search_provider() -> SearchProvider:
    settings = get_settings()
    if settings.search_provider == "searxng":
        return SearXNGSearchAdapter(base_url=settings.searxng_base_url)
    return StubSearchProvider()


def get_image_provider() -> ImageProvider:
    settings = get_settings()
    if settings.app_env == "test" or settings.image_provider == "stub":
        return StubImageProvider()
    return RecipeLinkImageAdapter(timeout=settings.image_download_timeout_seconds)


def get_storage_provider() -> StorageProvider:
    settings = get_settings()
    if settings.app_env == "test":
        return _test_storage_provider
    return LocalStorageAdapter(settings.storage_local_path)


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    return SessionLocal


def get_cart_export_adapter() -> CartExportAdapter:
    return StoreSearchExportAdapter()


def get_digital_cart_provider() -> DigitalCartProvider:
    settings = get_settings()
    if settings.app_env == "test":
        return StubDigitalCartProvider(configured=False)
    return InstacartIDPAdapter(
        api_key=settings.instacart_api_key,
        base_url=settings.instacart_base_url,
        partner_linkback_url=settings.instacart_partner_linkback_url,
        timeout=settings.instacart_timeout_seconds,
    )


LLMProviderDep = Annotated[LLMProvider, Depends(get_llm_provider)]
FlyerProviderDep = Annotated[FlyerProvider, Depends(get_flyer_provider)]
RecipeFetcherDep = Annotated[RecipeFetcher, Depends(get_recipe_fetcher)]
SearchProviderDep = Annotated[SearchProvider, Depends(get_search_provider)]
SessionFactoryDep = Annotated[async_sessionmaker[AsyncSession], Depends(get_session_factory)]
CartExportAdapterDep = Annotated[CartExportAdapter, Depends(get_cart_export_adapter)]
DigitalCartProviderDep = Annotated[DigitalCartProvider, Depends(get_digital_cart_provider)]
ImageProviderDep = Annotated[ImageProvider, Depends(get_image_provider)]
StorageProviderDep = Annotated[StorageProvider, Depends(get_storage_provider)]


class AuthContext(BaseModel):
    user_id: uuid.UUID
    household_id: uuid.UUID
    role: Literal["owner", "member"]
    email: str
    display_name: str
    is_companion: bool = False


def _extract_token(request: Request) -> str | None:
    token = request.cookies.get(get_settings().session_cookie_name)
    if token:
        return token
    scheme, _, credentials = request.headers.get("Authorization", "").partition(" ")
    return credentials if scheme.lower() == "bearer" and credentials else None


async def _companion_context(db: DbSession, token: str) -> AuthContext | None:
    row = (
        await db.execute(
            select(CompanionToken, User, HouseholdMember.role)
            .join(User, User.id == CompanionToken.user_id)
            .join(
                HouseholdMember,
                and_(
                    HouseholdMember.user_id == User.id,
                    HouseholdMember.household_id == CompanionToken.household_id,
                ),
            )
            .where(
                CompanionToken.token_hash == hash_companion_token(token),
                CompanionToken.revoked_at.is_(None),
                User.is_active.is_(True),
            )
        )
    ).first()
    if row is None:
        return None
    companion, user, role = row
    now = datetime.now(UTC)
    if companion.last_used_at is None or companion.last_used_at < now - timedelta(minutes=5):
        companion.last_used_at = now
        await db.commit()
    return AuthContext(
        user_id=user.id,
        household_id=companion.household_id,
        role=role,
        email=user.email,
        display_name=user.display_name,
        is_companion=True,
    )


async def get_current_context(request: Request, db: DbSession) -> AuthContext:
    unauthorized = HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")
    token = _extract_token(request)
    if token is None:
        raise unauthorized
    if token.startswith(COMPANION_TOKEN_PREFIX):
        companion = await _companion_context(db, token)
        if companion is None:
            raise unauthorized
        return companion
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


async def require_interactive_context(ctx: CurrentContext) -> AuthContext:
    if ctx.is_companion:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Interactive session required")
    return ctx


InteractiveContext = Annotated[AuthContext, Depends(require_interactive_context)]


async def require_owner(ctx: CurrentContext) -> AuthContext:
    if ctx.role != "owner":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Owner role required")
    return ctx


OwnerContext = Annotated[AuthContext, Depends(require_owner)]
