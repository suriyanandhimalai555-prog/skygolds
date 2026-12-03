# Gold & Silver Buying Platform

A professional platform for buying gold and silver via direct bank/UPI deposits, with a configurable MLM referral income system.

## Quick start

### Prerequisites
- Node.js 20+
- Docker & Docker Compose

### 1. Start the database

```bash
docker compose up -d db
```

### 2. Backend

```bash
cd backend
cp .env.example .env        # edit DATABASE_URL etc. if needed
npm install
npm run migrate:up          # run all migrations
npm run seed                # create root admin + default settings
npm run dev                 # starts on :3001
```

### 3. Frontend

```bash
cd frontend
npm install
npm run dev                 # starts on :5173, proxies /api → :3001
```

Open http://localhost:5173

## Default accounts (after seed)

| Role | Email | Password |
|---|---|---|
| super_admin | admin@goldsilver.local | Admin@123456 |
| verifier | verifier@goldsilver.local | Admin@123456 |
| user | user@goldsilver.local | Admin@123456 |

> Change passwords immediately on any real deployment.

## Project layout

```
Gold-silver-platform/
├── docker-compose.yml     # Postgres 18 + Adminer (dev)
├── uploads/               # local file storage (never public)
├── backend/               # Express 5 + TypeScript
└── frontend/              # React 18 + Vite + Tailwind
```

See `CLAUDE.md` for architecture, money rules, and the "never do this" list.

## Running tests

```bash
# Backend (needs Docker for testcontainers)
cd backend && npm test

# Frontend
cd frontend && npm test
```

## Phases

1. ✅ **Foundation** — auth, schema, shells, seed, CI
2. 🔜 Prices — GoldAPI adapter, WebSocket, live dashboard
3. 🔜 Deposits — buy flow, upload, approval transaction
4. 🔜 Referrals — tree engine, commission calc, rules UI
5. 🔜 Withdrawals & KYC
6. 🔜 Hardening — security, reconciliation, backups
