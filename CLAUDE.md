# CLAUDE.md — Gold & Silver Platform Architecture

> Read this before making any change. It is the single source of truth for architecture decisions, money rules, and things you must never do.

---

## Architecture overview

```
Browser ──(HTTP/WS)──► Vite dev proxy ──► Express 5 backend ──► PostgreSQL 18
                                               │
                                          Amazon S3 (private bucket, signed URLs)
```

**One Express process. One PostgreSQL instance. No Redis. No queues. No microservices.**
This is the right choice for ~100 concurrent users / ~12,000 registered users (§4 of the brief).

### Two folders, no workspace

- `backend/` — Express 5, TypeScript, node-pg-migrate, hand-written SQL, vitest
- `frontend/` — React 18, Vite, Tailwind, TanStack Query, React Router v6, vitest + Playwright
- Types that need sharing are **duplicated** in `backend/src/types/` and `frontend/src/types/`.
  This is intentional — no workspace magic, no shared package.

### Backend layers (strict top-down, no skipping)

```
routes/           thin: parse with Zod → call service → format response
services/         ALL business logic; owns transactions; calls queries
queries/          parameterized SQL only; no logic, no joins beyond what's needed
db/               pool, tx() wrapper, query helper
```

---

## Money and grams rules (non-negotiable)

1. **Postgres columns:** INR → `NUMERIC(18,2)`, grams → `NUMERIC(18,6)`, rates → `NUMERIC(18,4)`. **Never** `FLOAT`, `DOUBLE`, `REAL`, `DECIMAL` with fewer precision digits.
2. **JavaScript:** Use `decimal.js` for all arithmetic. Import from `backend/src/lib/money.ts` or `frontend/src/lib/money.ts`. **Never** use `Number()`, `parseFloat()`, or `+str` on a money/grams value.
3. **JSON transport:** Money and grams cross the API as **strings** (e.g., `"amount": "10000.00"`). The frontend parses them with `new Decimal(str)`. Never send or receive floats for financial values.
4. **Rounding:**
   - INR amounts: round to 2 decimal places (half-up for display, exact for storage).
   - Grams credited to a user: **floor to 6 decimal places** (the user is never over-credited).
   - Rates: round to 4 decimal places (half-up, for display and storage).
5. **Grams formula:** `grams = floor6(amount_inr / locked_buy_rate)`.
6. **Price formula:**
   - `inr_per_gram_raw = spot_usd_per_oz / 31.1035 * usd_inr_rate`
   - `buy_price = inr_per_gram_raw * (1 + market_adjustment%) * (1 + buy_spread%)`
   - `sell_price = inr_per_gram_raw * (1 + market_adjustment%) * (1 - sell_spread%)`
   - All three percentages are fetched from the `settings` table, never hardcoded.

---

## Money flow: deposit → wallet → purchase

Members never buy directly with a bank transfer. Money goes into the INR wallet first, then is spent from the wallet.

Both steps are stored in the `deposits` table, distinguished by `kind`:

| `kind` | What it is | Status | Has |
|---|---|---|---|
| `topup` | Money sent to the platform (UTR + proof screenshot) | `pending` until an admin approves | `utr`; no metal |
| `purchase` | An instant buy paid from the wallet | created already `approved` | `product`, `metal`, `locked_rate`, `grams_credited`, `locked_until`; no UTR |

Commissions, lock-in and reports all hang off the `purchase` row (`commissions.deposit_id`).

### Deposit approval (wallet top-up) — `services/deposits/approvalService.ts`

```
BEGIN
  SELECT … FROM deposits WHERE id = $1 FOR UPDATE   -- lock; prevent double-approve
  → assert kind = 'topup' and status = 'pending' (return existing if already approved — idempotent)
  → SELECT … FROM wallet_balances WHERE user_id = $x FOR UPDATE
  → INSERT INTO wallet_ledger ('deposit' credit) + UPDATE wallet_balances
  → UPDATE deposits SET status = 'approved'
  → INSERT INTO deposit_status_history, notifications, audit_logs
COMMIT
```

No price is read, no metal is credited and no commission is paid here.

### Purchase (the most critical flow) — `services/purchases/purchaseService.ts`

```
BEGIN
  → read latest price from in-memory cache; assert not stale
  → coins/bars:  units = weight × quantity;  amount = ceil2(units × buy_price)
    investment:  amount given;               units  = floor6(amount / buy_price)
  → FOR EACH affected user (buyer + all upline ancestors), ascending user_id:
      SELECT … FROM holdings / wallet_balances … FOR UPDATE
  → assert buyer wallet balance >= amount
  → INSERT INTO deposits (kind = 'purchase', status = 'approved', locked_until = now() + lock_in_days)
  → INSERT INTO wallet_ledger ('purchase' debit) + UPDATE wallet_balances
  → INSERT INTO metal_ledger ('purchase' credit) + UPDATE holdings
  → run referral engine (see below)
  → INSERT INTO notifications, audit_logs
COMMIT
```

A failure at any step rolls back everything. The request body never carries a price, a total or a balance.

### Products

- **Buy page** — `gold_coin`, `silver_coin`, `gold_bar`, `silver_bar`: fixed weights from the `purchase.*_weights` settings.
- **Invest page** — `investment` in gold, silver, USDT or diamond by rupee amount, bounded by `deposit.min/max_amount_{asset}_inr`.
- **Diamond (VIP)** has no market feed: buy/sell price per carat are the settings `price.diamond_buy_price_per_carat` / `price.diamond_sell_price_per_carat`. A buy price of 0 means it is not on sale.

### Lock-in

Every purchase gets `locked_until = now() + purchase.lock_in_days`. Sell-back (`requestSellBack`) refuses to sell more than `holding − Σ grams_credited of purchases still locked`, computed under the holding row lock. Wallet cash (unused top-ups, commissions) is not locked.

---

## Referral engine

Runs inside the purchase transaction (never outside it) — commissions are earned when a member buys, not when they top up. Code: `services/referrals/referralEngine.ts`.

1. Recursive CTE on `users.parent_id` from the buyer upward, up to `max_depth` (from settings or active rule).
2. Pick the `referral_rules` row where `effective_from <= credited_at <= effective_to` (or effective_to IS NULL) and `is_active = true`.
3. For each eligible ancestor at level L:
   - Check activation rules (sponsor_min_own_purchase, is_active).
   - Check qualification rules (min_deposit_to_qualify, qualifying_purchases).
   - Compute commission: `rule_level.percentage / 100 * basis_amount` (floor 6dp for grams, 2dp for INR).
   - Apply caps (per-deposit, daily, weekly, monthly).
   - INSERT into wallet_ledger or metal_ledger (per payout_form).
   - UPDATE wallet_balances or holdings.
   - INSERT into commissions.
4. Inactive ancestor → skip (or roll_up per inactive_ancestor_behavior setting).

---

## Ledger rules

- `wallet_ledger` and `metal_ledger` are **append-only**. Database triggers block `UPDATE` and `DELETE`.
- Balances are **never stored as a single mutable column** (except in the maintained `wallet_balances` and `holdings` tables used for locking). The authoritative balance is always the running sum of the ledger.
- Corrections are **reversing entries** (a new row with the opposite direction), never edits.
- `balance_after` in each ledger row is the running balance after that entry, computed as previous balance ± this entry's amount. Always recompute from the locked balance row, never trust a client-supplied value.
- The `wallet_balances` and `holdings` tables are maintained synchronously in the same transaction as the ledger write. They are the lockable representatives of the balance; query them with `FOR UPDATE` before any ledger write.

---

## Referral tree safety

- `parent_id` is set at registration and is **immutable** except via a `super_admin` action that is audit-logged and checks for cycles.
- `CHECK (id <> parent_id)` in the database prevents self-referral.
- Cycle prevention is enforced in the service layer before every sponsor-change operation.
- All recursive CTEs on the tree have a hard `LIMIT depth` (the `max_depth` setting) to bound query cost.
- Downline views are paginated and load children on demand (never the whole tree in one query).

---

## How prices flow from provider to browser

```
[GoldAPI.io / fake provider]
     │ polls every fetch_interval seconds
     ▼
price service (backend process)
  ├─ convert USD/oz → INR/gram
  ├─ apply max_price_jump guard (reject + alert if spike > threshold)
  ├─ store in prices / fx_rates tables (throttled to one row per interval)
  └─ update in-memory cache { gold: PriceSnapshot, silver: PriceSnapshot }
         │
         ▼
socket.io broadcaster
  └─ emit 'price' event to all authenticated connections
         ≤ once per broadcast_interval_seconds
         │
         ▼
frontend usePrice hook
  ├─ primary: socket.io-client (auto-reconnect)
  └─ fallback: polling GET /prices every 10s when socket is down
```

**The browser NEVER computes the buy/sell rate.** Purchases and sell-backs always read the server-side in-memory cache. If the cache is stale (older than stale_threshold_minutes), they are blocked. Diamond is the exception: its price comes from settings, so it is never stale.

---

## Settings system

Every business value lives in the `settings` table. No value is hardcoded in application code.

```typescript
// Always read settings like this — never hardcode
const staleMinutes = await settingsService.getNumber('price.stale_threshold_minutes');
```

Every write to `settings` also writes to `settings_history` (old value, new value, actor, timestamp).

---

## How to run the app

```bash
# 1. Start db
docker compose up -d db

# 2. Backend
cd backend && cp .env.example .env && npm install
npm run migrate:up
npm run seed
npm run dev        # :3001

# 3. Frontend
cd frontend && npm install
npm run dev        # :5173
```

## How to run the tests

```bash
cd backend && npm test           # vitest (integration: needs Docker)
cd frontend && npm test          # vitest + @testing-library/react
cd frontend && npm run test:e2e  # Playwright
```

---

## NEVER DO THIS

| Rule | Why |
|------|-----|
| Use `Number()`, `parseFloat()`, or `+str` on money/grams | JavaScript floats silently lose precision; e.g., `0.1 + 0.2 !== 0.3`. Always use `decimal.js`. |
| Read a price from the request body to compute grams | The browser can send any number. Only the server-side cache is authoritative. |
| Edit a `wallet_ledger` or `metal_ledger` row | These tables are append-only; the DB trigger will reject the change. Create a reversing entry instead. |
| Calculate commissions outside an open database transaction | Concurrent purchases can share an upline ancestor. The balance-row locks in the purchase tx are what prevent double-crediting. |
| Read a user's balance from anywhere but the ledger / maintained balance table | `SELECT SUM(...)` or `SELECT balance FROM wallet_balances` — never a client-supplied balance. |
| Hardcode any percentage, fee, limit, or payment detail | Every business value is an admin-editable setting. |
| Skip the `FOR UPDATE` lock before writing a ledger entry | Two concurrent purchases sharing an upline ancestor will both see the same prior balance and both over-credit. |
| Return an unbounded list from any endpoint | Every list endpoint is paginated with a max page size. |
| Run a recursive CTE without a depth limit | A pathological tree (depth 10,000) will bring down Postgres. Always `LIMIT max_depth`. |
| Call `gen_random_uuid()` from Node for a primary key | Use Postgres `DEFAULT gen_random_uuid()`. Node UUIDs bypass the DB default and can conflict with sequences. |

---

## Skill routing

When the user's request matches an available skill, invoke it via the Skill tool. Route only to skills in the session's available-skills list; answer directly for quick questions or small scoped edits.

Key routing rules:
- Product ideas/brainstorming → invoke /office-hours
- Strategy/scope → invoke /plan-ceo-review
- Architecture → invoke /plan-eng-review
- Design system/plan review → invoke /design-consultation or /plan-design-review
- Full review pipeline → invoke /autoplan
- Bugs/errors → invoke /investigate, unless one read-only check confirms the cause and a narrow fix (then fix it and run the focused test)
- QA/testing site behavior → invoke /qa or /qa-only
- Code review/diff check → invoke /review
- Visual polish → invoke /design-review
- Ship/deploy/PR → invoke /ship or /land-and-deploy
- Save progress → invoke /context-save
- Resume context → invoke /context-restore
- Author a backlog-ready spec/issue → invoke /spec
