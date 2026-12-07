import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Response, status

from app.core.config import Settings, get_settings
from app.core.deps import CurrentContext, DbSession, OwnerContext
from app.core.security import create_session_token
from app.households import service
from app.households.models import HouseholdMember
from app.households.schemas import (
    AuthSessionResponse,
    InviteCreatedResponse,
    InviteCreateRequest,
    InviteOut,
    LoginRequest,
    RegisterRequest,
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
