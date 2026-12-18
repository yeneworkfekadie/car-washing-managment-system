# CWMS — Car Wash Management System

Production-grade car wash management system per `SRS-CWMS-2026-V2.0`.

## Stack

- **API:** Node.js 22+, TypeScript, Fastify, BullMQ, `ws` (real-time), Zod
- **DB:** PostgreSQL 16 (`pg`, parameterized SQL, money in integer cents)
- **Cache/Queue:** Redis 7
- **Payments:** Stripe (Checkout, Billing, Portal, Webhooks, Tax) — SAQ A
- **Notifications:** Twilio SMS + SendGrid Email via BullMQ workers
- **Web:** React 19 + Vite + Tailwind PWA (customer portal, attendant POS, admin console)

## Quick start

```bash
npm install
cp .env.example .env        # fill in secrets
npm run db:up               # postgres + redis via docker compose
npm run db:migrate          # apply SQL migrations
npm run db:seed             # catalog, bays, demo users (password: password123)
npm run dev:api             # API on :4000
```

## Repo layout

```
db/migrations/    Ordered SQL migrations
db/seed.mjs       Deterministic seed data
packages/shared/  Zod schemas, pricing math, FSM rules
apps/api/         REST API + WebSockets + workers
apps/web/         React PWA (customer / attendant / admin)
```

## Milestones

1. Foundation & data layer (this milestone)
2. Auth, RBAC & vehicles
3. Booking engine, concurrency & Stripe
4. Operations, WebSockets & notifications
5. Subscriptions & analytics
6. Frontend PWA + verification suite
