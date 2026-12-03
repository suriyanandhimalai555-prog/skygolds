# Backend — Gold & Silver Platform

Express 5 + TypeScript + PostgreSQL.

## Setup

```bash
cp .env.example .env   # edit DATABASE_URL etc.
npm install
npm run migrate:up
npm run seed
npm run dev            # starts on :3001
```

## Scripts

| Script | What it does |
|--------|-------------|
| `npm run dev` | Start with `tsx watch` (hot-reload) |
| `npm run build` | Compile to `dist/` |
| `npm start` | Run compiled `dist/index.js` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm run migrate:up` | Run all pending migrations |
| `npm run migrate:down` | Roll back one migration |
| `npm run seed` | Seed fixture accounts + default settings |
| `npm test` | Run all tests (vitest) |

## Env vars

See `.env.example` for all variables. Required:
- `DATABASE_URL` — PostgreSQL connection string
- `SESSION_SECRET` — min 32 chars, random
- `CSRF_SECRET` — min 32 chars, random

Optional:
- `GOLDAPI_KEY` — omit to use the fake price provider

## Architecture notes

See `CLAUDE.md` at the repo root for the full architecture, money rules, and "never do this" list.

### Layer contract

- **routes/** — parse with Zod → call service → format response. No business logic.
- **services/** — all business logic; owns transactions. Never called from routes without Zod parsing first.
- **queries/** — parameterized SQL only. No logic.
- **db/** — pool, tx() wrapper. No SQL.
