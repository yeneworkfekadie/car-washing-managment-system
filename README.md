# CWMS — Car Wash Management System

Production-grade car wash management system per `SRS-CWMS-2026-V2.0`.

## Stack

- **API:** Node.js 22+, TypeScript, Fastify, BullMQ, `ws` (real-time), Zod
- **DB:** PostgreSQL 16 (`pg`, parameterized SQL, money in integer cents)
- **Cache/Queue:** Redis 7
- **Payments:** Stripe (Checkout, Billing, Portal, Webhooks, Tax) — SAQ A
- **Notifications:** Twilio SMS + SendGrid Email via BullMQ workers
- **Web:** React 19 + Vite + Tailwind PWA (customer portal, attendant POS, admin console)

## Quick start (Docker — recommended)

```bash
cp .env.example .env        # fill in secrets (JWT_SECRET required)
docker compose up -d --build   # postgres + redis + api + frontend
npm run db:migrate          # run from host, or: docker exec cwms-postgres psql ...
npm run db:seed
```

- Frontend (PWA): http://localhost:8080
- API: http://localhost:4000 — check `curl localhost:4000/health`
- Postgres: localhost:5434 · Redis: localhost:6380

## Quick start (local dev, no API container)

```bash
npm install
cp .env.example .env
docker compose up -d postgres redis   # infra only
npm run db:migrate && npm run db:seed
npm run dev:backend                   # tsx watch on :4000
npm run dev:frontend                  # vite dev server on :5173
```

## Tests

```bash
npm test          # unit tests (packages/shared pricing/FSM/schemas)
npm run test:e2e  # live-stack acceptance suite TC-01/02/03 (requires docker compose up + migrate + seed)
```

## Repo layout

```
backend/           REST API + WebSockets + BullMQ workers (Fastify, TS)
frontend/          React PWA — customer portal, attendant POS, admin console
db/migrations/     Ordered SQL migrations
db/seed.mjs        Deterministic seed data
packages/shared/   Zod schemas, pricing math, FSM rules (used by both sides)
```

## Milestones

1. Foundation & data layer (this milestone)
2. Auth, RBAC & vehicles
3. Booking engine, concurrency & Stripe
4. Operations, WebSockets & notifications
5. Subscriptions & analytics
6. Frontend PWA + verification suite
