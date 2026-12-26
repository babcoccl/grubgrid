import hmac
import secrets
import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, status
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.core.deps import AuthContext
from app.core.security import (
    generate_companion_token,
    hash_invite_token,
    hash_password,
    needs_rehash,
    verify_password,
)
from app.households.models import (
    CompanionToken,
    Household,
    HouseholdDaySchedule,
    HouseholdInvite,
    HouseholdMember,
    HouseholdPerson,
    HouseholdStore,
    User,
)
from app.households.schemas import (
    INSTACART_STORE_SLUGS,
    AuthSessionResponse,
    CompanionTokenCreatedResponse,
    CompanionTokenCreateRequest,
    CompanionTokenOut,
    DayScheduleOut,
    HouseholdOut,
    HouseholdPersonCreateRequest,
    HouseholdPersonUpdateRequest,
    HouseholdUpdateRequest,
    InviteCreatedResponse,
    InviteCreateRequest,
    LoginRequest,
    MemberOut,
    RegisterRequest,
    StoreBulkCreateRequest,
    StoreCreateRequest,
    StoreUpdateRequest,
    UserOut,
    WeeklyScheduleUpdateRequest,
    WelcomeEasterEggOut,
)
from app.shopping.models import HouseholdProductLink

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


def _welcome_easter_egg_for_email(email: str, settings: Settings) -> WelcomeEasterEggOut | None:
    configured_email = settings.welcome_easter_egg_email
    if not configured_email:
        return None
    matches = hmac.compare_digest(
        email.strip().lower().encode(), configured_email.strip().lower().encode()
    )
    if not matches:
        return None
    return WelcomeEasterEggOut(
        title=(settings.welcome_easter_egg_title or "Welcome to Your Kitchen!").strip(),
        message=(
            settings.welcome_easter_egg_message
            or "Your personalized meal planner is ready—"
            "here's to easier weeknights and great meals together."
        )
        .strip()
        .replace("\\n", "\n"),
        from_name=(
            settings.welcome_easter_egg_from.strip() if settings.welcome_easter_egg_from else None
        ),
    )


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
    settings = get_settings()
    return AuthSessionResponse(
        user=UserOut.model_validate(current[0]),
        role=current[1],
        household=HouseholdOut.model_validate(household),
        allow_third_party_store_logos=settings.allow_third_party_store_logos,
        welcome_easter_egg=_welcome_easter_egg_for_email(current[0].email, settings),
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


async def create_companion_token(
    db: AsyncSession, ctx: AuthContext, data: CompanionTokenCreateRequest
) -> CompanionTokenCreatedResponse:
    plaintext, prefix, token_hash = generate_companion_token()
    row = CompanionToken(
        household_id=ctx.household_id,
        user_id=ctx.user_id,
        label=data.label,
        token_prefix=prefix,
        token_hash=token_hash,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return CompanionTokenCreatedResponse(
        id=row.id,
        label=row.label,
        token_prefix=row.token_prefix,
        token=plaintext,
        created_at=row.created_at,
    )


async def list_companion_tokens(db: AsyncSession, ctx: AuthContext) -> list[CompanionTokenOut]:
    rows = (
        await db.execute(
            select(CompanionToken, User.display_name)
            .join(User, User.id == CompanionToken.user_id)
            .where(
                CompanionToken.household_id == ctx.household_id,
                CompanionToken.revoked_at.is_(None),
            )
            .order_by(CompanionToken.created_at.desc())
        )
    ).all()
    return [
        CompanionTokenOut(
            id=row.id,
            label=row.label,
            token_prefix=row.token_prefix,
            user_display_name=display_name,
            last_used_at=row.last_used_at,
            created_at=row.created_at,
        )
        for row, display_name in rows
    ]


async def revoke_companion_token(db: AsyncSession, ctx: AuthContext, token_id: uuid.UUID) -> None:
    row = await db.scalar(
        select(CompanionToken).where(
            CompanionToken.id == token_id,
            CompanionToken.household_id == ctx.household_id,
            CompanionToken.revoked_at.is_(None),
        )
    )
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Companion token not found")
    row.revoked_at = datetime.now(UTC)
    await db.commit()


# --- Phase 1A: household profile & stores ---------------------------------


def _slugify(name: str) -> str:
    import re

    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")[:64]


async def update_household(
    db: AsyncSession, ctx: AuthContext, data: HouseholdUpdateRequest
) -> Household:
    household = await db.scalar(select(Household).where(Household.id == ctx.household_id))
    if household is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Household not found")
    fields = data.model_fields_set
    if data.name is not None:
        household.name = data.name
    if "zip_code" in fields:
        household.zip_code = data.zip_code or None
    if data.timezone is not None:
        household.timezone = data.timezone
    if data.default_dinners_per_week is not None:
        household.default_dinners_per_week = data.default_dinners_per_week
    if data.default_new_meal_ratio is not None:
        household.default_new_meal_ratio = data.default_new_meal_ratio
    if data.allergies is not None:
        household.allergies = data.allergies
    if data.appliances is not None:
        household.appliances = data.appliances
    if data.dislikes is not None:
        household.dislikes = data.dislikes
    if "dietary_notes" in fields:
        household.dietary_notes = data.dietary_notes
    if data.preferred_recipe_sites is not None:
        settings_json = dict(household.settings_json or {})
        settings_json["preferred_recipe_sites"] = data.preferred_recipe_sites
        household.settings_json = settings_json
    if data.preferred_cuisines is not None:
        settings_json = dict(household.settings_json or {})
        settings_json["preferred_cuisines"] = data.preferred_cuisines
        household.settings_json = settings_json
    if data.enable_kid_forks is not None:
        settings_json = dict(household.settings_json or {})
        settings_json["enable_kid_forks"] = data.enable_kid_forks
        household.settings_json = settings_json
    if data.health_focus is not None:
        settings_json = dict(household.settings_json or {})
        settings_json["health_focus"] = data.health_focus
        household.settings_json = settings_json
    if data.nutrition_goals is not None:
        settings_json = dict(household.settings_json or {})
        settings_json["nutrition_goals"] = data.nutrition_goals
        household.settings_json = settings_json
    if data.complete_meals_with_sides is not None:
        settings_json = dict(household.settings_json or {})
        settings_json["complete_meals_with_sides"] = data.complete_meals_with_sides
        household.settings_json = settings_json
    if data.show_breakfast_lunch_on_week is not None:
        settings_json = dict(household.settings_json or {})
        settings_json["show_breakfast_lunch_on_week"] = data.show_breakfast_lunch_on_week
        household.settings_json = settings_json
    if data.custom_breakfast_options is not None:
        settings_json = dict(household.settings_json or {})
        settings_json["custom_breakfast_options"] = data.custom_breakfast_options
        household.settings_json = settings_json
    if data.custom_lunch_options is not None:
        settings_json = dict(household.settings_json or {})
        settings_json["custom_lunch_options"] = data.custom_lunch_options
        household.settings_json = settings_json
    if data.confirm_allergies:
        household.allergies_confirmed_at = datetime.now(UTC)
    await db.commit()
    await db.refresh(household)
    return household


def _default_day_type(day_of_week: int) -> str:
    return "planned_meal" if 1 <= day_of_week <= 5 else "skip"


def _day_schedule_out(row: HouseholdDaySchedule | None, day_of_week: int) -> DayScheduleOut:
    if row is None:
        return DayScheduleOut(
            id=None,
            day_of_week=day_of_week,
            default_slot_type=_default_day_type(day_of_week),
            max_active_minutes=None,
            preferred_appliances=[],
            allow_pre_prep=True,
            schedule_label=None,
        )
    return DayScheduleOut(
        id=row.id,
        day_of_week=row.day_of_week,
        default_slot_type=row.default_slot_type,
        max_active_minutes=row.max_active_minutes,
        preferred_appliances=[str(item) for item in row.preferred_appliances or []],
        allow_pre_prep=row.allow_pre_prep,
        schedule_label=row.schedule_label,
    )


async def list_weekly_schedule(db: AsyncSession, ctx: AuthContext) -> list[DayScheduleOut]:
    rows = list(
        (
            await db.scalars(
                select(HouseholdDaySchedule).where(
                    HouseholdDaySchedule.household_id == ctx.household_id
                )
            )
        ).all()
    )
    by_day = {row.day_of_week: row for row in rows}
    return [_day_schedule_out(by_day.get(day), day) for day in range(7)]


async def update_weekly_schedule(
    db: AsyncSession, ctx: AuthContext, data: WeeklyScheduleUpdateRequest
) -> list[DayScheduleOut]:
    rows = list(
        (
            await db.scalars(
                select(HouseholdDaySchedule).where(
                    HouseholdDaySchedule.household_id == ctx.household_id,
                    HouseholdDaySchedule.day_of_week.in_([day.day_of_week for day in data.days]),
                )
            )
        ).all()
    )
    by_day = {row.day_of_week: row for row in rows}
    for day in data.days:
        row = by_day.get(day.day_of_week)
        if row is None:
            row = HouseholdDaySchedule(
                household_id=ctx.household_id,
                day_of_week=day.day_of_week,
            )
            db.add(row)
        row.default_slot_type = day.default_slot_type
        row.max_active_minutes = day.max_active_minutes
        row.preferred_appliances = list(day.preferred_appliances)
        row.allow_pre_prep = day.allow_pre_prep
        row.schedule_label = day.schedule_label
    await db.commit()
    return await list_weekly_schedule(db, ctx)


async def _clear_other_primary(
    db: AsyncSession, ctx: AuthContext, keep_store_id: uuid.UUID | None
) -> None:
    stmt = (
        update(HouseholdStore)
        .where(
            HouseholdStore.household_id == ctx.household_id,
            HouseholdStore.is_primary_curbside.is_(True),
        )
        .values(is_primary_curbside=False)
    )
    if keep_store_id is not None:
        stmt = stmt.where(HouseholdStore.id != keep_store_id)
    # no_autoflush: a pending new/updated primary must not be inserted before
    # the UPDATE runs, or the partial unique index would fire out of order.
    with db.no_autoflush:
        await db.execute(stmt)


async def list_stores(db: AsyncSession, ctx: AuthContext) -> Sequence[HouseholdStore]:
    result = await db.scalars(
        select(HouseholdStore)
        .where(HouseholdStore.household_id == ctx.household_id)
        .order_by(HouseholdStore.sort_order, HouseholdStore.name)
    )
    return result.all()


def _resolve_slug(data: StoreCreateRequest) -> str:
    if data.chain_slug:
        return data.chain_slug
    slug = _slugify(data.name)
    if not slug:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "Could not derive a chain_slug from name"
        )
    return slug


async def create_store(
    db: AsyncSession, ctx: AuthContext, data: StoreCreateRequest
) -> HouseholdStore:
    slug = _resolve_slug(data)
    existing = await db.scalar(
        select(HouseholdStore.id).where(
            HouseholdStore.household_id == ctx.household_id,
            HouseholdStore.chain_slug == slug,
        )
    )
    if existing is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Store with this slug already exists")
    store = HouseholdStore(
        household_id=ctx.household_id,
        name=data.name,
        chain_slug=slug,
        is_primary_curbside=data.is_primary_curbside,
        supports_flyers=data.supports_flyers,
        search_url_template=data.search_url_template,
        logo_url=data.logo_url,
        cart_integration_type=("instacart_idp" if slug in INSTACART_STORE_SLUGS else "none"),
        cart_integration_enabled=slug in INSTACART_STORE_SLUGS,
        sort_order=data.sort_order,
    )
    db.add(store)
    if store.is_primary_curbside:
        await _clear_other_primary(db, ctx, keep_store_id=store.id)
    await db.flush()
    await db.commit()
    await db.refresh(store)
    return store


async def bulk_create_stores(
    db: AsyncSession, ctx: AuthContext, data: StoreBulkCreateRequest
) -> tuple[list[HouseholdStore], int]:
    existing_slugs = set(
        (
            await db.scalars(
                select(HouseholdStore.chain_slug).where(
                    HouseholdStore.household_id == ctx.household_id
                )
            )
        ).all()
    )
    created: list[HouseholdStore] = []
    skipped = 0
    primary_taken = False
    seen: set[str] = set()
    for item in data.stores:
        slug = _resolve_slug(item)
        if slug in existing_slugs or slug in seen:
            skipped += 1
            continue
        seen.add(slug)
        # An explicitly requested primary overrides any existing one; only the
        # first such item in the payload gets it so the invariant holds.
        is_primary = item.is_primary_curbside and not primary_taken
        if is_primary:
            primary_taken = True
            await _clear_other_primary(db, ctx, keep_store_id=None)
        store = HouseholdStore(
            household_id=ctx.household_id,
            name=item.name,
            chain_slug=slug,
            is_primary_curbside=is_primary,
            supports_flyers=item.supports_flyers,
            search_url_template=item.search_url_template,
            logo_url=item.logo_url,
            cart_integration_type=("instacart_idp" if slug in INSTACART_STORE_SLUGS else "none"),
            cart_integration_enabled=slug in INSTACART_STORE_SLUGS,
            sort_order=item.sort_order,
        )
        db.add(store)
        created.append(store)
    await db.flush()
    await db.commit()
    for store in created:
        await db.refresh(store)
    return created, skipped


async def update_store(
    db: AsyncSession, ctx: AuthContext, store_id: uuid.UUID, data: StoreUpdateRequest
) -> HouseholdStore:
    store = await db.scalar(
        select(HouseholdStore).where(
            HouseholdStore.id == store_id,
            HouseholdStore.household_id == ctx.household_id,
        )
    )
    if store is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Store not found")
    if data.chain_slug is not None and data.chain_slug != store.chain_slug:
        existing = await db.scalar(
            select(HouseholdStore.id).where(
                HouseholdStore.household_id == ctx.household_id,
                HouseholdStore.chain_slug == data.chain_slug,
                HouseholdStore.id != store.id,
            )
        )
        if existing is not None:
            raise HTTPException(status.HTTP_409_CONFLICT, "Store with this slug already exists")
        store.chain_slug = data.chain_slug
    if data.name is not None:
        store.name = data.name
    if data.is_primary_curbside is not None:
        store.is_primary_curbside = data.is_primary_curbside
    if data.supports_flyers is not None:
        store.supports_flyers = data.supports_flyers
    if data.clear_search_url_template:
        store.search_url_template = None
    elif data.search_url_template is not None:
        store.search_url_template = data.search_url_template
    if "logo_url" in data.model_fields_set:
        store.logo_url = data.logo_url
    if data.cart_integration_enabled is not None:
        if data.cart_integration_enabled and store.cart_integration_type != "instacart_idp":
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "Digital cart integration is not supported for this store.",
            )
        store.cart_integration_enabled = data.cart_integration_enabled
    if data.clear_external_retailer_key:
        store.external_retailer_key = None
    elif "external_retailer_key" in data.model_fields_set:
        store.external_retailer_key = data.external_retailer_key
    if data.sort_order is not None:
        store.sort_order = data.sort_order
    if store.is_primary_curbside:
        await _clear_other_primary(db, ctx, keep_store_id=store.id)
    await db.flush()
    await db.commit()
    await db.refresh(store)
    return store


async def delete_store(db: AsyncSession, ctx: AuthContext, store_id: uuid.UUID) -> None:
    await db.execute(
        delete(HouseholdProductLink).where(
            HouseholdProductLink.household_id == ctx.household_id,
            HouseholdProductLink.store_id == store_id,
        )
    )
    deleted = await db.scalar(
        delete(HouseholdStore)
        .where(
            HouseholdStore.id == store_id,
            HouseholdStore.household_id == ctx.household_id,
        )
        .returning(HouseholdStore.id)
    )
    if deleted is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Store not found")
    await db.commit()


# --- Phase 3A: household people profiles ------------------------------------


async def _validate_linked_user(
    db: AsyncSession, ctx: AuthContext, linked_user_id: uuid.UUID | None
) -> None:
    if linked_user_id is None:
        return
    member = await db.scalar(
        select(HouseholdMember.id).where(
            HouseholdMember.household_id == ctx.household_id,
            HouseholdMember.user_id == linked_user_id,
        )
    )
    if member is None:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "linked_user_id is not a member of this household"
        )


async def list_people(
    db: AsyncSession, ctx: AuthContext, *, include_inactive: bool = False
) -> list[HouseholdPerson]:
    stmt = select(HouseholdPerson).where(HouseholdPerson.household_id == ctx.household_id)
    if not include_inactive:
        stmt = stmt.where(HouseholdPerson.is_active.is_(True))
    stmt = stmt.order_by(HouseholdPerson.sort_order, HouseholdPerson.role, HouseholdPerson.name)
    return list((await db.scalars(stmt)).all())


async def create_person(
    db: AsyncSession, ctx: AuthContext, data: HouseholdPersonCreateRequest
) -> HouseholdPerson:
    await _validate_linked_user(db, ctx, data.linked_user_id)
    person = HouseholdPerson(
        household_id=ctx.household_id,
        name=data.name,
        role=data.role,
        linked_user_id=data.linked_user_id,
        allergies=list(data.allergies),
        block_household_plan=data.block_household_plan,
        dislikes=list(data.dislikes),
        likes=list(data.likes),
        notes=data.notes,
        sort_order=data.sort_order,
    )
    db.add(person)
    await db.commit()
    await db.refresh(person)
    return person


async def get_person(db: AsyncSession, ctx: AuthContext, person_id: uuid.UUID) -> HouseholdPerson:
    person = await db.scalar(
        select(HouseholdPerson).where(
            HouseholdPerson.id == person_id,
            HouseholdPerson.household_id == ctx.household_id,
        )
    )
    if person is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Person not found")
    return person


async def update_person(
    db: AsyncSession, ctx: AuthContext, person_id: uuid.UUID, data: HouseholdPersonUpdateRequest
) -> HouseholdPerson:
    person = await get_person(db, ctx, person_id)
    if data.name is not None:
        person.name = data.name
    if data.role is not None:
        person.role = data.role
    if data.clear_linked_user:
        person.linked_user_id = None
    elif data.linked_user_id is not None:
        await _validate_linked_user(db, ctx, data.linked_user_id)
        person.linked_user_id = data.linked_user_id
    if data.allergies is not None:
        person.allergies = list(data.allergies)
    if data.block_household_plan is not None:
        person.block_household_plan = data.block_household_plan
    if data.dislikes is not None:
        person.dislikes = list(data.dislikes)
    if data.likes is not None:
        person.likes = list(data.likes)
    if "notes" in data.model_fields_set:
        person.notes = data.notes
    if data.is_active is not None:
        person.is_active = data.is_active
    if data.sort_order is not None:
        person.sort_order = data.sort_order
    await db.commit()
    await db.refresh(person)
    return person


async def delete_person(db: AsyncSession, ctx: AuthContext, person_id: uuid.UUID) -> None:
    person = await get_person(db, ctx, person_id)
    await db.delete(person)
    await db.commit()
