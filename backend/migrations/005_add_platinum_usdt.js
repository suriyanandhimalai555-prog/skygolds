/**
 * Migration 005 — Add platinum and USDT as new tradable asset types.
 *
 * Widens the metal CHECK constraint on 6 tables and seeds:
 *   • deposit limit settings for platinum and usdt
 *   • treasury_inventory rows for platinum and usdt
 *
 * NOTE: the down migration will fail (correctly) if any platinum/usdt rows
 * exist — this is the intended safety behaviour for a forward-only migration.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  // ── Widen metal CHECK on 6 tables ──────────────────────────────────────────
  // Postgres auto-names inline CHECK constraints as {table}_{column}_check.
  // Verified against migration 004 which uses the same naming convention
  // for withdrawals_status_check.
  const tables = [
    "prices",
    "deposits",
    "holdings",
    "metal_ledger",
    "withdrawals",
    "treasury_inventory",
  ];

  for (const table of tables) {
    pgm.sql(
      `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${table}_metal_check`
    );
    pgm.sql(`
      ALTER TABLE ${table}
        ADD CONSTRAINT ${table}_metal_check
        CHECK (metal IN ('gold', 'silver', 'platinum', 'usdt'))
    `);
  }

  // ── Seed deposit limits ────────────────────────────────────────────────────
  pgm.sql(`
    INSERT INTO settings (key, value, value_type, grp, description)
    VALUES
      ('deposit.min_amount_platinum_inr', '1000', 'number', 'deposits',
       'Minimum INR deposit amount for platinum'),
      ('deposit.max_amount_platinum_inr', '500000', 'number', 'deposits',
       'Maximum INR deposit amount for platinum per transaction'),
      ('deposit.min_amount_usdt_inr', '500', 'number', 'deposits',
       'Minimum INR deposit amount for USDT'),
      ('deposit.max_amount_usdt_inr', '500000', 'number', 'deposits',
       'Maximum INR deposit amount for USDT per transaction')
    ON CONFLICT (key) DO NOTHING
  `);

  // ── Seed treasury inventory rows ──────────────────────────────────────────
  pgm.sql(`
    INSERT INTO treasury_inventory (metal, grams_held)
    VALUES ('platinum', 0), ('usdt', 0)
    ON CONFLICT (metal) DO NOTHING
  `);
};

exports.down = async (pgm) => {
  // Remove seeded data first (fail fast if platinum/usdt rows exist elsewhere)
  pgm.sql(`
    DELETE FROM treasury_inventory WHERE metal IN ('platinum', 'usdt')
  `);
  pgm.sql(`
    DELETE FROM settings WHERE key IN (
      'deposit.min_amount_platinum_inr',
      'deposit.max_amount_platinum_inr',
      'deposit.min_amount_usdt_inr',
      'deposit.max_amount_usdt_inr'
    )
  `);

  // Revert CHECK constraints (will fail if any platinum/usdt rows exist)
  const tables = [
    "prices",
    "deposits",
    "holdings",
    "metal_ledger",
    "withdrawals",
    "treasury_inventory",
  ];

  for (const table of tables) {
    pgm.sql(
      `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${table}_metal_check`
    );
    pgm.sql(`
      ALTER TABLE ${table}
        ADD CONSTRAINT ${table}_metal_check
        CHECK (metal IN ('gold', 'silver'))
    `);
  }
};
