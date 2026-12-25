import uuid
from datetime import UTC, datetime, timedelta

import jwt
import pytest
from httpx import AsyncClient
from sqlalchemy import delete, select, update

from app.core.config import Settings
from app.core.security import JWT_ALGORITHM, hash_invite_token
from app.households.models import HouseholdInvite, HouseholdMember, User
from tests.conftest import ClientFactory, TestSession

PASSWORD = "correct-horse-battery"


async def register(client: AsyncClient, email: str, **extra: str) -> dict:
    payload = {"email": email, "password": PASSWORD, "display_name": email.split("@")[0], **extra}
    response = await client.post("/api/v1/auth/register", json=payload)
    assert response.status_code == 201, response.text
    return response.json()


async def create_invite(client: AsyncClient, **body: object) -> dict:
    response = await client.post("/api/v1/households/invites", json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def test_register_creates_owner_household_and_httponly_cookie(
    client: AsyncClient, settings: Settings
) -> None:
    response = await client.post(
        "/api/v1/auth/register",
        json={"email": "Alex@Example.com", "password": PASSWORD, "display_name": "Alex"},
    )
    assert response.status_code == 201
    body = response.json()
    assert body["user"]["email"] == "alex@example.com"
    assert body["role"] == "owner"
    assert body["household"]["name"] == "Alex's Household"
    assert [m["role"] for m in body["members"]] == ["owner"]
    assert "password_hash" not in response.text

    set_cookie = response.headers["set-cookie"]
    assert set_cookie.startswith(f"{settings.session_cookie_name}=")
    assert "HttpOnly" in set_cookie
    assert "SameSite=lax" in set_cookie


async def test_register_validation_and_duplicate_email(client: AsyncClient) -> None:
    short = await client.post(
        "/api/v1/auth/register",
        json={"email": "a@example.com", "password": "short", "display_name": "A"},
    )
    assert short.status_code == 422

    await register(client, "a@example.com", household_name="Home")
    duplicate = await client.post(
        "/api/v1/auth/register",
        json={"email": "A@example.com", "password": PASSWORD, "display_name": "A"},
    )
    assert duplicate.status_code == 409


async def test_first_user_bootstrap_then_403_when_registration_closed(
    client: AsyncClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "allow_public_registration", False)

    await register(client, "first@example.com")

    second = await client.post(
        "/api/v1/auth/register",
        json={"email": "second@example.com", "password": PASSWORD, "display_name": "Second"},
    )
    assert second.status_code == 403


async def test_invited_adult_joins_same_household_as_member(
    client_factory: ClientFactory, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "allow_public_registration", False)
    async with client_factory() as owner, client_factory() as partner:
        owner_session = await register(owner, "owner@example.com", household_name="The Smiths")
        invite = await create_invite(owner)

        async with TestSession() as db:
            stored = await db.scalar(select(HouseholdInvite))
        assert stored is not None
        assert stored.token_hash == hash_invite_token(invite["invite_token"])
        assert stored.token_hash != invite["invite_token"]

        joined = await register(partner, "partner@example.com", invite_token=invite["invite_token"])
        assert joined["household"]["id"] == owner_session["household"]["id"]
        assert joined["role"] == "member"
        assert {m["email"]: m["role"] for m in joined["members"]} == {
            "owner@example.com": "owner",
            "partner@example.com": "member",
        }

        # The invite is single-use and no longer listed as active.
        reuse = await partner.post(
            "/api/v1/auth/register",
            json={
                "email": "third@example.com",
                "password": PASSWORD,
                "display_name": "Third",
                "invite_token": invite["invite_token"],
            },
        )
        assert reuse.status_code == 400
        assert (await owner.get("/api/v1/households/invites")).json() == []

        # Members can list invites but cannot create or revoke them.
        assert (await partner.get("/api/v1/households/invites")).status_code == 200
        assert (await partner.post("/api/v1/households/invites", json={})).status_code == 403
        other_invite = await create_invite(owner)
        revoke = await partner.delete(f"/api/v1/households/invites/{other_invite['invite_id']}")
        assert revoke.status_code == 403


async def test_invite_rejects_wrong_email_expired_and_unknown_tokens(
    client_factory: ClientFactory,
) -> None:
    async with client_factory() as owner, client_factory() as guest:
        await register(owner, "owner@example.com")
        targeted = await create_invite(owner, invited_email="Invited@Example.com")
        assert targeted["invited_email"] == "invited@example.com"

        def attempt(email: str, token: str) -> dict:
            return {
                "email": email,
                "password": PASSWORD,
                "display_name": "Guest",
                "invite_token": token,
            }

        wrong_email = await guest.post(
            "/api/v1/auth/register",
            json=attempt("other@example.com", targeted["invite_token"]),
        )
        assert wrong_email.status_code == 400

        unknown = await guest.post(
            "/api/v1/auth/register", json=attempt("invited@example.com", "not-a-real-token")
        )
        assert unknown.status_code == 400

        async with TestSession() as db:
            await db.execute(
                update(HouseholdInvite).values(expires_at=datetime.now(UTC) - timedelta(hours=1))
            )
            await db.commit()
        expired = await guest.post(
            "/api/v1/auth/register",
            json=attempt("invited@example.com", targeted["invite_token"]),
        )
        assert expired.status_code == 400
        assert (await owner.get("/api/v1/households/invites")).json() == []


async def test_households_cannot_read_or_revoke_each_others_invites(
    client_factory: ClientFactory,
) -> None:
    async with client_factory() as alpha, client_factory() as beta:
        alpha_session = await register(alpha, "alpha@example.com")
        beta_session = await register(beta, "beta@example.com")
        assert alpha_session["household"]["id"] != beta_session["household"]["id"]

        alpha_invite = await create_invite(alpha, invited_email="friend@example.com")
        beta_invite = await create_invite(beta)

        alpha_list = (await alpha.get("/api/v1/households/invites")).json()
        beta_list = (await beta.get("/api/v1/households/invites")).json()
        assert [i["id"] for i in alpha_list] == [alpha_invite["invite_id"]]
        assert [i["id"] for i in beta_list] == [beta_invite["invite_id"]]
        assert set(alpha_list[0]) == {"id", "invited_email", "expires_at", "created_at"}

        cross = await beta.delete(f"/api/v1/households/invites/{alpha_invite['invite_id']}")
        assert cross.status_code == 404
        assert len((await alpha.get("/api/v1/households/invites")).json()) == 1

        own = await alpha.delete(f"/api/v1/households/invites/{alpha_invite['invite_id']}")
        assert own.status_code == 204
        assert (await alpha.get("/api/v1/households/invites")).json() == []

        # /auth/me never leaks the other household's members.
        me = (await alpha.get("/api/v1/auth/me")).json()
        assert [m["email"] for m in me["members"]] == ["alpha@example.com"]


async def test_login_cookie_bearer_and_logout(
    client_factory: ClientFactory, settings: Settings
) -> None:
    async with client_factory() as setup:
        await register(setup, "casey@example.com", household_name="Casey Home")

    async with client_factory() as browser, client_factory() as api:
        assert (await browser.get("/api/v1/auth/me")).status_code == 401

        login = await browser.post(
            "/api/v1/auth/login", json={"email": "CASEY@example.com", "password": PASSWORD}
        )
        assert login.status_code == 200
        assert "HttpOnly" in login.headers["set-cookie"]
        token = browser.cookies[settings.session_cookie_name]

        via_cookie = await browser.get("/api/v1/auth/me")
        assert via_cookie.status_code == 200
        assert via_cookie.json()["household"]["name"] == "Casey Home"

        via_bearer = await api.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert via_bearer.status_code == 200
        assert via_bearer.json() == via_cookie.json()

        logout = await browser.post("/api/v1/auth/logout")
        assert logout.status_code == 204
        assert f'{settings.session_cookie_name}=""' in logout.headers["set-cookie"]
        assert settings.session_cookie_name not in browser.cookies
        assert (await browser.get("/api/v1/auth/me")).status_code == 401


async def test_login_failures_are_indistinguishable(client: AsyncClient) -> None:
    await register(client, "dana@example.com")
    client.cookies.clear()

    wrong_password = await client.post(
        "/api/v1/auth/login", json={"email": "dana@example.com", "password": "wrong-password"}
    )
    unknown_email = await client.post(
        "/api/v1/auth/login", json={"email": "nobody@example.com", "password": PASSWORD}
    )
    assert wrong_password.status_code == unknown_email.status_code == 401
    assert wrong_password.json() == unknown_email.json()
    assert "set-cookie" not in wrong_password.headers


async def test_session_rejected_for_bad_tokens_inactive_user_or_removed_member(
    client: AsyncClient, settings: Settings
) -> None:
    session = await register(client, "eli@example.com")
    user_id = uuid.UUID(session["user"]["id"])
    token = client.cookies[settings.session_cookie_name]
    client.cookies.clear()

    def bearer(value: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {value}"}

    assert (await client.get("/api/v1/auth/me", headers=bearer(token))).status_code == 200
    assert (await client.get("/api/v1/auth/me", headers=bearer("garbage"))).status_code == 401

    claims = jwt.decode(token, settings.jwt_secret_key, algorithms=[JWT_ALGORITHM])
    assert {"sub", "hid", "role", "exp", "iat"} <= set(claims)
    forged = jwt.encode(claims, "some-other-signing-key-0123456789abcdef", JWT_ALGORITHM)
    assert (await client.get("/api/v1/auth/me", headers=bearer(forged))).status_code == 401
    expired = jwt.encode(
        {**claims, "exp": datetime.now(UTC) - timedelta(minutes=1)},
        settings.jwt_secret_key,
        JWT_ALGORITHM,
    )
    assert (await client.get("/api/v1/auth/me", headers=bearer(expired))).status_code == 401

    async with TestSession() as db:
        await db.execute(update(User).where(User.id == user_id).values(is_active=False))
        await db.commit()
    assert (await client.get("/api/v1/auth/me", headers=bearer(token))).status_code == 401
    inactive_login = await client.post(
        "/api/v1/auth/login", json={"email": "eli@example.com", "password": PASSWORD}
    )
    assert inactive_login.status_code == 401

    async with TestSession() as db:
        await db.execute(update(User).where(User.id == user_id).values(is_active=True))
        await db.execute(delete(HouseholdMember).where(HouseholdMember.user_id == user_id))
        await db.commit()
    assert (await client.get("/api/v1/auth/me", headers=bearer(token))).status_code == 401


def test_production_requires_jwt_secret_and_secure_cookies(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("COOKIE_SECURE")
    with pytest.raises(ValueError, match="JWT_SECRET_KEY"):
        Settings(_env_file=None, app_env="production")
    with pytest.raises(ValueError, match="JWT_SECRET_KEY"):
        Settings(
            _env_file=None,
            app_env="production",
            jwt_secret_key="change-me-generate-with-openssl-rand-hex-32",
        )

    production = Settings(
        _env_file=None,
        app_env="production",
        jwt_secret_key="x" * 48,
        cors_origins="https://app.example.com, https://example.com",  # type: ignore[arg-type]
    )
    assert production.cookie_secure is True
    assert production.cors_origins == ["https://app.example.com", "https://example.com"]
    assert Settings(_env_file=None, app_env="development").cookie_secure is False


async def test_empty_invite_token_is_rejected_not_treated_as_open_signup(
    client: AsyncClient,
) -> None:
    response = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "guest@example.com",
            "password": PASSWORD,
            "display_name": "Guest",
            "invite_token": "",
        },
    )
    assert response.status_code == 400


async def test_welcome_easter_egg_is_null_when_unset(client_factory: ClientFactory) -> None:
    async with client_factory() as client:
        registered = await register(client, "vip@example.com")
        assert registered["welcome_easter_egg"] is None
        assert (await client.get("/api/v1/auth/me")).json()["welcome_easter_egg"] is None

        client.cookies.clear()
        login = await client.post(
            "/api/v1/auth/login", json={"email": "vip@example.com", "password": PASSWORD}
        )
        assert login.status_code == 200
        assert login.json()["welcome_easter_egg"] is None


async def test_welcome_easter_egg_matches_case_insensitively_without_leaking(
    client_factory: ClientFactory, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "welcome_easter_egg_email", "VIP@Example.com")
    monkeypatch.setattr(settings, "welcome_easter_egg_title", "Welcome Chef!")
    monkeypatch.setattr(settings, "welcome_easter_egg_message", "Line 1\\nLine 2")
    monkeypatch.setattr(settings, "welcome_easter_egg_from", "Love, Family")
    expected = {"title": "Welcome Chef!", "message": "Line 1\nLine 2", "from_name": "Love, Family"}

    async with client_factory() as vip, client_factory() as other:
        registered = await register(vip, "vip@example.com")
        assert registered["welcome_easter_egg"] == expected
        assert (await vip.get("/api/v1/auth/me")).json()["welcome_easter_egg"] == expected

        vip.cookies.clear()
        login = await vip.post(
            "/api/v1/auth/login", json={"email": "VIP@example.com", "password": PASSWORD}
        )
        assert login.status_code == 200
        assert login.json()["welcome_easter_egg"] == expected

        other_session = await register(other, "other@example.com")
        assert other_session["welcome_easter_egg"] is None
        assert (await other.get("/api/v1/auth/me")).json()["welcome_easter_egg"] is None
