# Frontend — Gold & Silver Platform

React 18 + TypeScript + Vite + Tailwind CSS.

## Setup

```bash
npm install
npm run dev     # starts on :5173, proxies /api → :3001
```

## Scripts

| Script | What it does |
|--------|-------------|
| `npm run dev` | Vite dev server with HMR |
| `npm run build` | TypeScript compile + Vite build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Unit/component tests (vitest) |
| `npm run test:e2e` | Playwright E2E tests |

## Design system

Zoho Books / Finance style — clean, calm, data-dense.

- **Font:** Inter (Google Fonts)
- **Brand colour:** Indigo (brand-600: #4f46e5)
- **Metal accents:** Gold (#b45309) and Silver (#64748b)
- **Spacing:** 8px grid (Tailwind's default scale)
- **Cards:** white, rounded-xl, shadow-card, border-gray-100
- **Layout:** persistent left sidebar on desktop; bottom tab bar + hamburger on mobile
- **Tables → cards on mobile**, dialogs → bottom sheets on mobile

### Money formatting

All amounts arrive from the API as **strings**. Parse with `Decimal` from `src/lib/money.ts`.
**Never** pass to `Number()` or `parseFloat()`.

```typescript
import { formatINRDisplay, formatGramsShort } from "@/lib/money";
// ₹1,23,456.78
// 1.234567
```

### Time formatting

All timestamps from the API are UTC ISO 8601. Display in IST:

```typescript
import { formatDateTime } from "@/lib/time";
// "29 Sep 2026, 4:25 PM"
```

## Architecture

```
src/
  api/          typed fetch client + per-entity API functions
  components/   design system (Button, Input, Card, Toast…) + layout shells
  features/     one folder per feature (auth, dashboard, deposits, …)
  hooks/        React Query hooks (useAuth, usePrice, …)
  lib/          money, time, utils
  types/        shared types (duplicated from backend)
```

The API client lives in `src/api/client.ts`. It:
- Automatically fetches and caches the CSRF token for mutations
- Redirects to `/login` on 401
- Throws `ApiError` (extends `Error`) with `status`, `code`, `message`
