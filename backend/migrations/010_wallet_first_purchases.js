/**
 * Migration 010 — Wallet-first buying, coins/bars, Diamond VIP, lock-in.
 *
 * Money flow changes from "deposit → metal" to "deposit → wallet → purchase":
 *
 *   • A deposit (kind = 'topup') is money sent to the platform. Admin approval
 *     credits the member's INR wallet. It has no metal.
 *   • A purchase (kind = 'purchase') is an instant buy paid from the wallet. It
 *     is stored in the same `deposits` table so commissions, reports and the
 *     referral engine keep one source record. It has no UTR, is created already
 *     'approved', and carries product / quantity / locked_until.
 *
 * Also:
 *   • users.email becomes optional.
 *   • 'diamond' joins the asset list (priced by admin, held in carats).
 *     'platinum' stays allowed in the CHECKs so historical rows remain valid,
 *     but the application no longer offers it.
 *   • New ledger entry types: wallet 'deposit' / 'purchase', metal 'purchase'.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  // ── users.email optional ───────────────────────────────────────────────────
  pgm.sql(`ALTER TABLE users ALTER COLUMN email DROP NOT NULL`);

  // ── asset list: add diamond ────────────────────────────────────────────────
  for (const table of ["deposits", "holdings", "metal_ledger", "withdrawals"]) {
    pgm.sql(`ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${table}_metal_check`);
    pgm.sql(`
      ALTER TABLE ${table}
        ADD CONSTRAINT ${table}_metal_check
        CHECK (metal IN ('gold', 'silver', 'platinum', 'usdt', 'diamond'))
    `);
  }

  // ── ledger entry types ─────────────────────────────────────────────────────
  pgm.sql(`ALTER TABLE wallet_ledger DROP CONSTRAINT IF EXISTS wallet_ledger_entry_type_check`);
  pgm.sql(`
    ALTER TABLE wallet_ledger ADD CONSTRAINT wallet_ledger_entry_type_check
      CHECK (entry_type IN ('deposit', 'purchase', 'commission', 'sell_back', 'withdrawal', 'reversal', 'adjustment'))
  `);
  pgm.sql(`ALTER TABLE metal_ledger DROP CONSTRAINT IF EXISTS metal_ledger_entry_type_check`);
  pgm.sql(`
    ALTER TABLE metal_ledger ADD CONSTRAINT metal_ledger_entry_type_check
      CHECK (entry_type IN ('deposit_credit', 'purchase', 'commission', 'sell_back', 'reversal', 'adjustment'))
  `);

  // ── deposits: top-ups and purchases ────────────────────────────────────────
  pgm.sql(`ALTER TABLE deposits ALTER COLUMN metal DROP NOT NULL`);
  pgm.sql(`ALTER TABLE deposits ALTER COLUMN utr DROP NOT NULL`);
  pgm.sql(`
    ALTER TABLE deposits
      ADD COLUMN kind         text NOT NULL DEFAULT 'topup'
                              CHECK (kind IN ('topup', 'purchase')),
      ADD COLUMN product      text
                              CHECK (product IN ('gold_coin', 'silver_coin', 'gold_bar', 'silver_bar', 'investment')),
      ADD COLUMN quantity     integer       CHECK (quantity > 0),
      ADD COLUMN unit_weight  numeric(18,6) CHECK (unit_weight > 0),
      ADD COLUMN locked_until timestamptz
  `);

  // Existing rows: an approved deposit that credited metal is a historical
  // purchase (it stays sellable — no lock-in is applied retroactively).
  // Anything else becomes a plain wallet top-up request.
  pgm.sql(`
    UPDATE deposits
    SET kind = 'purchase', product = 'investment'
    WHERE grams_credited IS NOT NULL AND status IN ('approved', 'reversed')
  `);
  pgm.sql(`UPDATE deposits SET metal = NULL, locked_rate = NULL, rate_locked_at = NULL WHERE kind = 'topup'`);

  pgm.sql(`
    ALTER TABLE deposits ADD CONSTRAINT deposits_kind_shape CHECK (
      (kind = 'topup'    AND metal IS NULL     AND utr IS NOT NULL AND product IS NULL)
      OR
      (kind = 'purchase' AND metal IS NOT NULL AND product IS NOT NULL)
    )
  `);
  pgm.sql(`CREATE INDEX idx_deposits_kind_user ON deposits(kind, user_id, submitted_at DESC)`);
  pgm.sql(`
    CREATE INDEX idx_deposits_locked ON deposits(user_id, metal, locked_until)
    WHERE kind = 'purchase' AND status = 'approved' AND locked_until IS NOT NULL
  `);

  // ── settings ───────────────────────────────────────────────────────────────
  pgm.sql(`
    INSERT INTO settings (key, value, value_type, grp, description)
    VALUES
      ('deposit.min_topup_inr', '100', 'number', 'deposits',
       'Minimum INR a member can add to their wallet in one deposit'),
      ('deposit.max_topup_inr', '2500000', 'number', 'deposits',
       'Maximum INR a member can add to their wallet in one deposit'),
      ('purchase.lock_in_days', '180', 'number', 'deposits',
       'Days after a purchase before the member can sell it back'),
      ('purchase.gold_coin_weights', '["0.5","1","2","5","8","10"]', 'json', 'deposits',
       'Gold coin sizes offered on the Buy page, in grams'),
      ('purchase.silver_coin_weights', '["0.5","1","5","10","20","50"]', 'json', 'deposits',
       'Silver coin sizes offered on the Buy page, in grams'),
      ('purchase.gold_bar_weights', '["20","50","100"]', 'json', 'deposits',
       'Gold bar sizes offered on the Buy page, in grams'),
      ('purchase.silver_bar_weights', '["100","250","500","1000"]', 'json', 'deposits',
       'Silver bar sizes offered on the Buy page, in grams'),
      ('purchase.max_quantity', '100', 'number', 'deposits',
       'Maximum number of coins or bars in a single purchase'),
      ('deposit.min_amount_diamond_inr', '100000', 'number', 'deposits',
       'Minimum INR for a Diamond VIP investment'),
      ('deposit.max_amount_diamond_inr', '10000000', 'number', 'deposits',
       'Maximum INR for a single Diamond VIP investment'),
      ('general.referral_code_required', 'true', 'bool', 'general',
       'Whether a sponsor referral code is required to register'),
      ('price.diamond_buy_price_per_carat', '0', 'number', 'price',
       'Diamond VIP buy price in INR per carat. 0 = Diamond VIP is not on sale'),
      ('price.diamond_sell_price_per_carat', '0', 'number', 'price',
       'Diamond VIP sell-back price in INR per carat. 0 = sell-back not available')
    ON CONFLICT (key) DO NOTHING
  `);

  // Deposit limits were per metal; they now bound an investment purchase.
  pgm.sql(`
    UPDATE settings SET description = replace(replace(description, 'deposit amount', 'investment amount'), 'INR deposit', 'INR investment')
    WHERE key LIKE 'deposit.m%_amount_%_inr'
  `);
  // Retired: platinum, and submission-time rate locking (purchases are instant
  // at the live price, so there is no rate to lock).
  pgm.sql(`
    DELETE FROM settings WHERE key IN (
      'deposit.min_amount_platinum_inr', 'deposit.max_amount_platinum_inr',
      'deposit.rate_lock_mode', 'deposit.rate_lock_window_minutes'
    )
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DELETE FROM settings WHERE key IN (
      'deposit.min_topup_inr', 'deposit.max_topup_inr', 'purchase.lock_in_days',
      'purchase.gold_coin_weights', 'purchase.silver_coin_weights',
      'purchase.gold_bar_weights', 'purchase.silver_bar_weights', 'purchase.max_quantity',
      'deposit.min_amount_diamond_inr', 'deposit.max_amount_diamond_inr',
      'general.referral_code_required',
      'price.diamond_buy_price_per_carat', 'price.diamond_sell_price_per_carat'
    )
  `);
  pgm.sql(`DROP INDEX IF EXISTS idx_deposits_locked`);
  pgm.sql(`DROP INDEX IF EXISTS idx_deposits_kind_user`);
  pgm.sql(`ALTER TABLE deposits DROP CONSTRAINT IF EXISTS deposits_kind_shape`);
  pgm.sql(`
    ALTER TABLE deposits
      DROP COLUMN IF EXISTS locked_until,
      DROP COLUMN IF EXISTS unit_weight,
      DROP COLUMN IF EXISTS quantity,
      DROP COLUMN IF EXISTS product,
      DROP COLUMN IF EXISTS kind
  `);
  // Not reverted (would fail on rows written since): email NOT NULL, utr/metal
  // NOT NULL, and the widened metal / entry_type CHECK constraints.
};
