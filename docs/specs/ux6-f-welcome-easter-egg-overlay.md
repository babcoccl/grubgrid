# Spec: UX6-F — Env-Driven Evergreen Warm-Kitchen Welcome Easter Egg Overlay

> **Spec ID:** `UX6-F`  
> **Status:** Ready for Devin.ai *(zero DB migrations, zero personal data in Git!)*  
> **Target Branch:** `feat/ux6-f-welcome-easter-egg-overlay`  
> **Recommended Devin Model:** **Devin SWE 2.1+**  
> **Outpost Required:** **No** *(100% offline backend + OpenAPI typegen + frontend + Playwright E2E)*  
> **Prerequisites:** Latest `main` (post-`UX6-E`)  
> **Reference Docs:** `AGENTS.md`, `docs/adr/0010-warm-kitchen-editorial-design-system.md`

---

## 1. Objective

Add a **100% privacy-safe, environment-variable-driven animated welcome easter egg overlay** that greets a designated VIP user with a warm, celebratory kitchen-themed welcome card on their initial sign-up / first login—while keeping **zero personal email addresses, real names, or personal messages anywhere in the Git repository or public frontend bundle**.

When enabled via private server `.env` variables:
- Only the authenticated user whose email matches `WELCOME_EASTER_EGG_EMAIL` (case-insensitive) receives an optional `welcome_easter_egg` payload on `/api/v1/auth/register`, `/api/v1/auth/login`, and `/api/v1/auth/me`.
- Every other user (and all default/test environments where `WELCOME_EASTER_EGG_EMAIL` is unset) receives `welcome_easter_egg: null` and sees zero UI change.
- On the frontend, the matched user sees a joyous **evergreen warm-kitchen celebration overlay** (floating warm gold & emerald sparkles/hearts/confetti using pure CSS animations, respecting `prefers-reduced-motion`, Light & Dark mode, mobile `375px`/`390px` & desktop) that dismisses smoothly straight into `/onboarding` (or `/`) and remembers dismissal in `localStorage` so it never nags on subsequent reloads.

### Strict Privacy Rule (Non-Negotiable)
- **NEVER** hardcode any real email address, real person's name, or personal message in code, tests, `.env.example`, or PR descriptions. Use synthetic test values like `vip@example.com` and `other@example.com` in unit/integration tests.

---

## 2. Backend Scope (Zero Migrations)

### 2.1 Configuration (`backend/app/core/config.py`, `infra/docker-compose.synology.yml`, `.env.example`)
Add 4 optional settings to `Settings` in `backend/app/core/config.py` (all included in `_empty_to_none` so blank env strings cleanly resolve to `None`):
- `welcome_easter_egg_email: str | None = None`
- `welcome_easter_egg_title: str | None = None`
- `welcome_easter_egg_message: str | None = None`
- `welcome_easter_egg_from: str | None = None`

Add optional pass-through lines in `infra/docker-compose.synology.yml` under `suppergrid-api.environment`:
```yaml
      WELCOME_EASTER_EGG_EMAIL: ${WELCOME_EASTER_EGG_EMAIL:-}
      WELCOME_EASTER_EGG_TITLE: ${WELCOME_EASTER_EGG_TITLE:-}
      WELCOME_EASTER_EGG_MESSAGE: ${WELCOME_EASTER_EGG_MESSAGE:-}
      WELCOME_EASTER_EGG_FROM: ${WELCOME_EASTER_EGG_FROM:-}
```
Document the commented optional env vars generically in `.env.example` (using placeholder values like `# WELCOME_EASTER_EGG_EMAIL=`).

### 2.2 Auth Session Schema & Matcher (`backend/app/households/schemas.py`, `backend/app/households/service.py`)
1. In `backend/app/households/schemas.py`, add:
   ```python
   class WelcomeEasterEggOut(BaseModel):
       title: str
       message: str
       from_name: str | None = None
   ```
   And add an optional field to `AuthSessionResponse`:
   ```python
   welcome_easter_egg: WelcomeEasterEggOut | None = None
   ```
2. In `backend/app/households/service.py`, add a small pure helper `_welcome_easter_egg_for_email(email: str, settings: Settings) -> WelcomeEasterEggOut | None`:
   - If `not settings.welcome_easter_egg_email`: return `None`.
   - Compare `email.strip().lower() == settings.welcome_easter_egg_email.strip().lower()` using `hmac.compare_digest` (clean constant-time comparison).
   - If matched, return `WelcomeEasterEggOut` with:
     - `title = (settings.welcome_easter_egg_title or "Welcome to Your Kitchen!").strip()`
     - `message = (settings.welcome_easter_egg_message or "Your personalized meal planner is ready—here's to easier weeknights and great meals together.").strip().replace("\\n", "\n")` *(supporting `\n` in `.env` strings cleanly!)*
     - `from_name = settings.welcome_easter_egg_from.strip() if settings.welcome_easter_egg_from else None`
   - Wire `welcome_easter_egg=_welcome_easter_egg_for_email(current[0].email, settings)` inside `load_session(...)` so `/auth/register`, `/auth/login`, and `/auth/me` all share the exact same single source of truth!
3. **Regenerate OpenAPI & Frontend TypeScript Types (`AGENTS.md`):**
   - Regenerate `frontend/src/api/openapi.json` (if tracked) and run `npm run gen:api-types` in `frontend/` so `Schemas['AuthSessionResponse']` includes `welcome_easter_egg?: WelcomeEasterEggOut | null`.

---

## 3. Frontend Scope — Evergreen Warm-Kitchen Celebration Overlay

### 3.1 `WelcomeEasterEggOverlay.tsx` (`frontend/src/components/WelcomeEasterEggOverlay.tsx`)
Create a self-contained, joyful, warm-kitchen editorial celebration modal overlay matching `ADR-0010`:
- **Visibility & One-Time Persistence:**
  - Triggered when `session?.welcome_easter_egg` is non-null AND `localStorage.getItem(seenKey)` is not `'1'`, where `seenKey = \`suppergrid:welcome-easter-egg-seen:${session.user.id}\``.
  - Guard `localStorage` access in `try/catch` for privacy/restricted browser modes.
  - Dismissing (via CTA button, `×` button, or `Escape` key) sets `seenKey = '1'` and closes the overlay cleanly, leaving the user right on `/onboarding` (Step 1 for fresh accounts) or `/` without interrupting any route or query state!
- **Evergreen Warm-Kitchen Celebration Aesthetics (Light & Dark Mode):**
  - Backdrop: `fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-stone-950/65 p-4 backdrop-blur-sm`
  - Ambient pure-CSS animated celebration layer (`pointer-events-none`, `aria-hidden="true"`, strictly disabled under `motion-reduce:hidden` / `@media (prefers-reduced-motion: reduce)`):
    - 16–20 lightweight CSS-animated floating/drifting celebration accents in SupperGrid's evergreen warm-kitchen palette: **warm amber/gold (`amber-400`/`amber-300`)**, **kitchen herb emerald (`emerald-400`/`emerald-500`)**, **warm terracotta/rose (`rose-300`/`orange-300`)**, mixing tiny sparkles (`✦`), soft confetti dots, and subtle hearts floating gently around the card!
    - Define clean `@keyframes` (`sg-welcome-float`, `sg-welcome-pop`) in `frontend/src/index.css` — zero external animation/confetti npm dependencies!
  - Celebration Card (`role="dialog"`, `aria-modal="true"`, `aria-labelledby="welcome-easter-egg-title"`):
    - `relative w-full max-w-md overflow-hidden rounded-3xl border border-amber-200/80 bg-stone-50 shadow-2xl dark:border-amber-800/60 dark:bg-stone-900` with a warm top accent band (`bg-gradient-to-r from-emerald-700 via-emerald-600 to-amber-500`).
    - Animated warm-kitchen medallion at top center featuring `CookingPot`, `Sparkles`, and `Heart` icons (`lucide-react`) in a soft amber/emerald badge (`motion-safe:animate-[sg-welcome-pop_0.5s_ease-out]`).
    - Subtle eyebrow pill: `"A little kitchen surprise"` (warm amber pill).
    - Heading (`<h2 id="welcome-easter-egg-title">`): renders `welcome_easter_egg.title` in warm editorial typography (`text-2xl font-semibold tracking-tight text-stone-900 dark:text-stone-100`).
    - Message body: renders `welcome_easter_egg.message` with `whitespace-pre-line text-base leading-relaxed text-stone-700 dark:text-stone-300` (scrollable cleanly if long on `375×667`).
    - Optional signature (`welcome_easter_egg.from_name`): warm italic sign-off (`text-sm font-medium italic text-emerald-800 dark:text-emerald-300`).
    - Primary CTA button (`min-h-12 w-full btn btn-primary text-base`):
      - Label: `"Let's set up our kitchen"` (with `ArrowRight` icon) when `!session.household.allergies_confirmed_at`, otherwise `"Open SupperGrid"`.
    - Accessible top-right close (`×`) button (`min-h-11 min-w-11`, `aria-label="Close welcome message"`).
    - Move keyboard focus into the dialog / primary CTA on open and support `Escape` to dismiss.

### 3.2 Mount in `AppShell.tsx` (`frontend/src/components/AppShell.tsx`)
- Render `<WelcomeEasterEggOverlay />` inside `AppShell` whenever `session?.welcome_easter_egg` is present.
- Because `AppShell` wraps both `/onboarding` and `/`, registering as the matched email immediately lands on `/onboarding` with the warm welcome celebration revealed on top, and tapping `"Let's set up our kitchen"` drops straight into Step 1 of onboarding!

---

## 4. Non-Goals (Do Not Scope-Creep)
- Do **NOT** add any database table, column, or Alembic migration.
- Do **NOT** hardcode any real email address, real name, or personal message anywhere in the repository.
- Do **NOT** install new npm or Python dependencies (pure CSS keyframes + existing `lucide-react` icons only).
- Do **NOT** show any welcome overlay or change any behavior when `WELCOME_EASTER_EGG_EMAIL` is unset.

---

## 5. Verification & Acceptance Criteria
1. **Backend Pytest (`backend/tests/`):**
   - With `WELCOME_EASTER_EGG_EMAIL` unset: `/auth/register`, `/auth/login`, and `/auth/me` return `welcome_easter_egg: null`.
   - With `WELCOME_EASTER_EGG_EMAIL="VIP@Example.com"`, `WELCOME_EASTER_EGG_TITLE="Welcome Chef!"`, `WELCOME_EASTER_EGG_MESSAGE="Line 1\\nLine 2"`, `WELCOME_EASTER_EGG_FROM="Love, Family"`:
     - Registering or logging in as `vip@example.com` returns `welcome_easter_egg == {"title": "Welcome Chef!", "message": "Line 1\nLine 2", "from_name": "Love, Family"}`.
     - Registering or logging in as `other@example.com` returns `welcome_easter_egg: null` (never leaks to other accounts!).
2. **Frontend Vitest (`frontend/src/tests/`):**
   - Renders nothing when `session.welcome_easter_egg` is `null` or `undefined`.
   - Renders dialog with title, multi-line message, signature, and `"Let's set up our kitchen"` CTA when `welcome_easter_egg` is present and `!allergies_confirmed_at` (and `"Open SupperGrid"` when `allergies_confirmed_at` is set).
   - Clicking the CTA (or pressing `Escape`) dismisses the overlay, sets `localStorage` seen key for `session.user.id`, and does not re-render on remount for that user.
3. **Quality Gates (`AGENTS.md`):**
   - `backend/`: `ruff check .`, `ruff format --check .`, `mypy app`, `pytest -q` all pass.
   - `frontend/`: `npm run gen:api-types` (clean schema sync), `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` all pass.
   - Offline Playwright E2E (`scripts/run_e2e.sh`) passes cleanly (zero regressions across all 31+ tests!).
   - Self-review confirms **zero personal emails, names, secrets, or LAN IPs** anywhere in the diff.
