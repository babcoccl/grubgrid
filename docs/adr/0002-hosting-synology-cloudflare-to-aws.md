# ADR-0002: Synology DS920+ + Cloudflare Free Tier MVP with AWS Migration Path

- **Status:** Accepted
- **Date:** 2026-12-06

## Context
Grubgrid must be accessible over the public internet while running as cost-efficiently as possible for a private household MVP, yet remain cleanly portable to a centrally deployed multi-tenant AWS SaaS if expanded later. The user already owns a Synology DiskStation DS920+ (currently running PostgreSQL for an automated low-frequency trading application) and a dedicated home server running Qwen 27B.

## Decision
1. **Frontend:** Deploy static Vite/React build to **Cloudflare Pages** (Free Tier) on a custom domain (`app.grubgrid.<domain>`).
2. **Backend Ingress:** Expose the FastAPI container via **Cloudflare Tunnel (`cloudflared`)** (`api.grubgrid.<domain>`) — zero open router ports, automatic TLS, \$0/mo.
3. **Synology DS920+ Docker Stack:** Run a self-contained Docker Compose stack containing:
   - `grubgrid-api` (stateless FastAPI container)
   - `grubgrid-db` (**dedicated PostgreSQL 16 container** with resource caps, e.g., 256–512 MB RAM, isolated from the existing trading-app Postgres instance)
   - `searxng` (optional local web-search container at \$0/mo)
   - `cloudflared` (tunnel connector)
4. **Cloud Portability:** Keep the API 100% stateless and avoid Synology-specific APIs or filesystem assumptions (wrap future receipt/flyer uploads behind a `StorageProvider` interface).

## Alternatives Considered
- **Sharing the existing trading-app PostgreSQL instance:** Slightly lower RAM usage, but creates operational blast radius (migrations, restarts, locks, or resource spikes in Grubgrid could impact automated trading).
- **Cloud-hosted MVP from day one (AWS/Fly.io/Railway):** Adds \$15–\$40+/mo recurring spend unnecessarily during private household validation.

## Consequences
- **Positive:** Near-\$0/mo operating cost (domain registration only ~\$10/yr); zero risk to the live trading database; clean 1:1 migration path to AWS (S3/CloudFront + ECS Fargate/App Runner + RDS Postgres).
- **Negative:** MVP uptime depends on home internet/power and DS920+ availability (acceptable for private household MVP).
