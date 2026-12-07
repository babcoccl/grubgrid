import secrets
import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, status
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.deps import AuthContext
from app.core.security import hash_invite_token, hash_password, needs_rehash, verify_password
from app.households.models import Household, HouseholdInvite, HouseholdMember, User
from app.households.schemas import (
    AuthSessionResponse,
    HouseholdOut,
    InviteCreatedResponse,
    InviteCreateRequest,
    LoginRequest,
    MemberOut,
    RegisterRequest,
    UserOut,
)

BOOTSTRAP_LOCK_ID = 0x67727562  # arbitrary app-wide advisory lock key


async def register(db: AsyncSession, data: RegisterRequest, settings: Settings) -> HouseholdMember:
    now = datetime.now(UTC)
    invite: HouseholdInvite | None = None
    if data.invite_token is not None:
        # The opaque token itself identifies the tenant; no caller household exists yet.
        invite = await db.scalar(
            select(HouseholdInvite)
            .where(
                HouseholdInvite.token_hash == hash_invite_token(data.invite_token),
                HouseholdInvite.accepted_at.is_(None),
                HouseholdInvite.expires_at > now,
            )
            .with_for_update()
        )
        if invite is None or (invite.invited_email and invite.invited_email != data.email):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid or expired invite")
    elif not settings.allow_public_registration:
        # Serialize bootstrap so concurrent requests cannot both see an empty users table.
        await db.execute(select(func.pg_advisory_xact_lock(BOOTSTRAP_LOCK_ID)))
        if await db.scalar(select(User.id).limit(1)) is not None:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Registration is invite-only")

    user = User(
        email=data.email,
        password_hash=hash_password(data.password),
        display_name=data.display_name,
    )
    db.add(user)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Email already registered") from None

    if invite is not None:
        invite.accepted_at = now
        household_id, role = invite.household_id, "member"
    else:
        household = Household(name=data.household_name or f"{data.display_name}'s Household")
        db.add(household)
        await db.flush()
        household_id, role = household.id, "owner"

    member = HouseholdMember(household_id=household_id, user_id=user.id, role=role)
    db.add(member)
    await db.commit()
    return member


async def authenticate(db: AsyncSession, data: LoginRequest) -> HouseholdMember:
    invalid = HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid email or password")
    user = await db.scalar(select(User).where(User.email == data.email))
    if not verify_password(data.password, user.password_hash if user else None):
        raise invalid
    if user is None or not user.is_active:
        raise invalid
    # shortcut: a user has one household in Phase 0; add a household switcher when that changes.
    member = await db.scalar(
        select(HouseholdMember)
        .where(HouseholdMember.user_id == user.id)
        .order_by(HouseholdMember.created_at)
        .limit(1)
    )
    if member is None:
        raise invalid
    if needs_rehash(user.password_hash):
        user.password_hash = hash_password(data.password)
        await db.commit()
    return member


async def load_session(
    db: AsyncSession, *, user_id: uuid.UUID, household_id: uuid.UUID
) -> AuthSessionResponse:
    household = await db.scalar(select(Household).where(Household.id == household_id))
    rows = (
        await db.execute(
            select(User, HouseholdMember.role)
            .join(HouseholdMember, HouseholdMember.user_id == User.id)
            .where(HouseholdMember.household_id == household_id)
            .order_by(HouseholdMember.created_at, User.email)
        )
    ).all()
    current = next(((user, role) for user, role in rows if user.id == user_id), None)
    if household is None or current is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")
    return AuthSessionResponse(
        user=UserOut.model_validate(current[0]),
        role=current[1],
        household=HouseholdOut.model_validate(household),
        members=[
            MemberOut(user_id=user.id, email=user.email, display_name=user.display_name, role=role)
            for user, role in rows
        ],
    )


async def create_invite(
    db: AsyncSession, ctx: AuthContext, data: InviteCreateRequest
) -> InviteCreatedResponse:
    token = secrets.token_urlsafe(32)
    invite = HouseholdInvite(
        household_id=ctx.household_id,
        invited_email=data.invited_email,
        token_hash=hash_invite_token(token),
        expires_at=datetime.now(UTC) + timedelta(hours=data.expires_in_hours),
        created_by_user_id=ctx.user_id,
    )
    db.add(invite)
    await db.commit()
    return InviteCreatedResponse(
        invite_id=invite.id,
        invite_token=token,
        expires_at=invite.expires_at,
        invited_email=invite.invited_email,
    )


async def list_active_invites(db: AsyncSession, ctx: AuthContext) -> Sequence[HouseholdInvite]:
    result = await db.scalars(
        select(HouseholdInvite)
        .where(
            HouseholdInvite.household_id == ctx.household_id,
            HouseholdInvite.accepted_at.is_(None),
            HouseholdInvite.expires_at > datetime.now(UTC),
        )
        .order_by(HouseholdInvite.created_at.desc())
    )
    return result.all()


async def revoke_invite(db: AsyncSession, ctx: AuthContext, invite_id: uuid.UUID) -> None:
    deleted = await db.scalar(
        delete(HouseholdInvite)
        .where(
            HouseholdInvite.id == invite_id,
            HouseholdInvite.household_id == ctx.household_id,
        )
        .returning(HouseholdInvite.id)
    )
    if deleted is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invite not found")
    await db.commit()
