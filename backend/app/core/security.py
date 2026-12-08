import hashlib
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from app.core.config import get_settings

JWT_ALGORITHM = "HS256"
COMPANION_TOKEN_PREFIX = "sgc_"  # noqa: S105 - public token format prefix, not a secret


def hash_companion_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def generate_companion_token() -> tuple[str, str, str]:
    plaintext = COMPANION_TOKEN_PREFIX + secrets.token_urlsafe(32)
    return plaintext, plaintext[:12], hash_companion_token(plaintext)


_hasher = PasswordHasher()
# Verified against when the email is unknown so both failure paths cost the same.
_DUMMY_HASH = _hasher.hash("suppergrid-dummy-password")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    try:
        return _hasher.verify(password_hash or _DUMMY_HASH, password) and password_hash is not None
    except (VerificationError, InvalidHashError):
        return False


def needs_rehash(password_hash: str) -> bool:
    return _hasher.check_needs_rehash(password_hash)


def create_session_token(*, user_id: uuid.UUID, household_id: uuid.UUID, role: str) -> str:
    settings = get_settings()
    now = datetime.now(UTC)
    payload = {
        "sub": str(user_id),
        "hid": str(household_id),
        "role": role,
        "iat": now,
        "exp": now + timedelta(minutes=settings.jwt_expire_minutes),
    }
    return jwt.encode(payload, settings.jwt_secret_key, algorithm=JWT_ALGORITHM)


def decode_session_token(token: str) -> dict[str, Any]:
    """Raises jwt.PyJWTError when the token is invalid or expired."""
    return jwt.decode(
        token,
        get_settings().jwt_secret_key,
        algorithms=[JWT_ALGORITHM],
        options={"require": ["sub", "hid", "exp", "iat"]},
    )


def hash_invite_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()
