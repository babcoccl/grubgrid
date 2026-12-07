import uuid
from typing import Annotated, Literal

import jwt
from fastapi import Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import decode_session_token
from app.households.models import HouseholdMember, User

DbSession = Annotated[AsyncSession, Depends(get_db)]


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
