# ADR-0008: Rebrand Application from Grubgrid to SupperGrid (`suppergrid.com`)

- **Status:** Accepted
- **Date:** 2026-12-07

## Context
During pre-deployment domain acquisition following Phase 1 MVP completion, `grubgrid.com` and `grubgrid.io` were found to be already registered. To secure a memorable, linguistically clear, ownable `.com` domain suitable for both private household deployment and potential future multi-tenant SaaS expansion, the owner evaluated unclaimed candidates and registered **`suppergrid.com`** via Cloudflare Registrar.

## Decision
1. **Brand & Codebase Rename:** Rebrand the application, UI, API metadata, session cookies, localStorage keys, package names, Docker Compose stacks/volumes/networks, CI database settings, and living documentation from **Grubgrid** to **SupperGrid** (`suppergrid.com` / `api.suppergrid.com`).
2. **Pre-Deployment Timing:** Execute the rename cleanly before initial Synology DS920+ production database creation so no live database/volume migration or session cookie transition is needed.
3. **Preserve Historical Records:** Leave prior ADRs (`0001`–`0007`) and completed Phase 0–1E specs untouched as accurate historical records of the original codename. Keep GitHub repository slug references (`babcoccl/grubgrid`) accurate until/unless the GitHub repository itself is renamed.

## Consequences
- **Positive:** Clean, cohesive `.com` brand across web UI, PWA manifest, Cloudflare Pages (`https://suppergrid.com`), Cloudflare Tunnel (`https://api.suppergrid.com`), and first-party cookies (`.suppergrid.com`).
- **Negative:** One low-risk refactor PR before initial deployment; any local dev Docker volumes created under `grubgrid-dev` can simply be discarded/recreated under `suppergrid-dev`.
