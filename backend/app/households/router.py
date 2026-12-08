import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select

from app.core.config import Settings, get_settings
from app.core.deps import CurrentContext, DbSession, InteractiveContext, OwnerContext
from app.core.security import create_session_token
from app.households import service
from app.households.models import Household, HouseholdMember
from app.households.presets import APPLIANCE_CATALOG, STORE_PRESETS
from app.households.schemas import (
    AppliancePresetOut,
    AuthSessionResponse,
    CompanionTokenCreatedResponse,
    CompanionTokenCreateRequest,
    CompanionTokenOut,
    DayScheduleOut,
    HouseholdOut,
    HouseholdPersonCreateRequest,
    HouseholdPersonOut,
    HouseholdPersonUpdateRequest,
    HouseholdUpdateRequest,
    InviteCreatedResponse,
    InviteCreateRequest,
    InviteOut,
    LoginRequest,
    RegisterRequest,
    StoreBulkCreateRequest,
    StoreBulkCreateResponse,
    StoreCreateRequest,
    StoreOut,
    StorePresetOut,
    StoreUpdateRequest,
    WeeklyScheduleUpdateRequest,
)

auth_router = APIRouter(prefix="/auth", tags=["auth"])
households_router = APIRouter(prefix="/households", tags=["households"])

SettingsDep = Annotated[Settings, Depends(get_settings)]


async def _start_session(
    response: Response, db: DbSession, settings: Settings, member: HouseholdMember
) -> AuthSessionResponse:
    token = create_session_token(
        user_id=member.user_id, household_id=member.household_id, role=member.role
    )
    response.set_cookie(
        settings.session_cookie_name,
        token,
        max_age=settings.jwt_expire_minutes * 60,
        httponly=True,
        secure=bool(settings.cookie_secure),
        samesite=settings.cookie_samesite,
        domain=settings.cookie_domain,
        path="/",
    )
    return await service.load_session(db, user_id=member.user_id, household_id=member.household_id)


@auth_router.post("/register", status_code=status.HTTP_201_CREATED)
async def register(
    data: RegisterRequest, response: Response, db: DbSession, settings: SettingsDep
) -> AuthSessionResponse:
    member = await service.register(db, data, settings)
    return await _start_session(response, db, settings, member)


@auth_router.post("/login")
async def login(
    data: LoginRequest, response: Response, db: DbSession, settings: SettingsDep
) -> AuthSessionResponse:
    member = await service.authenticate(db, data)
    return await _start_session(response, db, settings, member)


@auth_router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(response: Response, settings: SettingsDep) -> None:
    response.delete_cookie(
        settings.session_cookie_name,
        httponly=True,
        secure=bool(settings.cookie_secure),
        samesite=settings.cookie_samesite,
        domain=settings.cookie_domain,
        path="/",
    )


@auth_router.get("/me")
async def me(ctx: CurrentContext, db: DbSession) -> AuthSessionResponse:
    return await service.load_session(db, user_id=ctx.user_id, household_id=ctx.household_id)


@households_router.post("/invites", status_code=status.HTTP_201_CREATED)
async def create_invite(
    data: InviteCreateRequest, ctx: OwnerContext, db: DbSession
) -> InviteCreatedResponse:
    return await service.create_invite(db, ctx, data)


@households_router.get("/invites", response_model=list[InviteOut])
async def list_invites(ctx: CurrentContext, db: DbSession) -> object:
    return await service.list_active_invites(db, ctx)


@households_router.delete("/invites/{invite_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_invite(invite_id: uuid.UUID, ctx: OwnerContext, db: DbSession) -> None:
    await service.revoke_invite(db, ctx, invite_id)


@households_router.post("/companion-tokens", status_code=status.HTTP_201_CREATED)
async def create_companion_token(
    data: CompanionTokenCreateRequest, ctx: InteractiveContext, db: DbSession
) -> CompanionTokenCreatedResponse:
    return await service.create_companion_token(db, ctx, data)


@households_router.get("/companion-tokens")
async def list_companion_tokens(ctx: CurrentContext, db: DbSession) -> list[CompanionTokenOut]:
    return await service.list_companion_tokens(db, ctx)


@households_router.delete("/companion-tokens/{token_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_companion_token(
    token_id: uuid.UUID, ctx: InteractiveContext, db: DbSession
) -> None:
    await service.revoke_companion_token(db, ctx, token_id)


# --- Phase 1A: household profile & stores ---------------------------------


@households_router.get("/current")
async def get_current_household(ctx: CurrentContext, db: DbSession) -> HouseholdOut:
    household = await db.scalar(select(Household).where(Household.id == ctx.household_id))
    if household is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Household not found")
    return HouseholdOut.model_validate(household)


@households_router.patch("/current")
async def update_current_household(
    data: HouseholdUpdateRequest, ctx: CurrentContext, db: DbSession
) -> HouseholdOut:
    household = await service.update_household(db, ctx, data)
    return HouseholdOut.model_validate(household)


@households_router.get("/appliances/catalog")
async def appliance_catalog(ctx: CurrentContext) -> list[AppliancePresetOut]:
    return APPLIANCE_CATALOG


@households_router.get("/schedule")
async def get_weekly_schedule(ctx: CurrentContext, db: DbSession) -> list[DayScheduleOut]:
    return await service.list_weekly_schedule(db, ctx)


@households_router.put("/schedule")
async def put_weekly_schedule(
    data: WeeklyScheduleUpdateRequest, ctx: CurrentContext, db: DbSession
) -> list[DayScheduleOut]:
    return await service.update_weekly_schedule(db, ctx, data)


@households_router.get("/store-presets")
async def store_presets(ctx: CurrentContext) -> list[StorePresetOut]:
    return STORE_PRESETS


@households_router.get("/stores")
async def list_stores(ctx: CurrentContext, db: DbSession) -> list[StoreOut]:
    return [StoreOut.model_validate(store) for store in await service.list_stores(db, ctx)]


@households_router.post("/stores", status_code=status.HTTP_201_CREATED)
async def create_store(data: StoreCreateRequest, ctx: CurrentContext, db: DbSession) -> StoreOut:
    store = await service.create_store(db, ctx, data)
    return StoreOut.model_validate(store)


@households_router.post("/stores/bulk", status_code=status.HTTP_201_CREATED)
async def bulk_create_stores(
    data: StoreBulkCreateRequest, ctx: CurrentContext, db: DbSession
) -> StoreBulkCreateResponse:
    created, skipped = await service.bulk_create_stores(db, ctx, data)
    return StoreBulkCreateResponse(
        stores=[StoreOut.model_validate(store) for store in created],
        created_count=len(created),
        skipped_count=skipped,
    )


@households_router.patch("/stores/{store_id}")
async def update_store(
    store_id: uuid.UUID, data: StoreUpdateRequest, ctx: CurrentContext, db: DbSession
) -> StoreOut:
    store = await service.update_store(db, ctx, store_id, data)
    return StoreOut.model_validate(store)


@households_router.delete("/stores/{store_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_store(store_id: uuid.UUID, ctx: CurrentContext, db: DbSession) -> None:
    await service.delete_store(db, ctx, store_id)


# --- Phase 3A: household people profiles -------------------------------------


@households_router.get("/people")
async def list_people(
    ctx: CurrentContext, db: DbSession, include_inactive: bool = False
) -> list[HouseholdPersonOut]:
    people = await service.list_people(db, ctx, include_inactive=include_inactive)
    return [HouseholdPersonOut.model_validate(person) for person in people]


@households_router.post("/people", status_code=status.HTTP_201_CREATED)
async def create_person(
    data: HouseholdPersonCreateRequest, ctx: CurrentContext, db: DbSession
) -> HouseholdPersonOut:
    person = await service.create_person(db, ctx, data)
    return HouseholdPersonOut.model_validate(person)


@households_router.patch("/people/{person_id}")
async def update_person(
    person_id: uuid.UUID, data: HouseholdPersonUpdateRequest, ctx: CurrentContext, db: DbSession
) -> HouseholdPersonOut:
    person = await service.update_person(db, ctx, person_id, data)
    return HouseholdPersonOut.model_validate(person)


@households_router.delete("/people/{person_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_person(person_id: uuid.UUID, ctx: CurrentContext, db: DbSession) -> None:
    await service.delete_person(db, ctx, person_id)
