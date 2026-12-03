/**
 * Migration 002 — Default settings
 * Seeds the settings table with all admin-configurable business values.
 * Every value here is the default; admins can change them in the Settings panel.
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  const settings = [
    // ── Price ──────────────────────────────────────────────────────────────────
    {
      key: "price.fetch_interval_seconds",
      value: "180",
      value_type: "number",
      grp: "price",
      description: "How often (in seconds) to poll the price provider. UniRate Pro caps /commodities/rates at 1,000/day; 180s = 480 calls/day.",
    },
    {
      key: "price.broadcast_interval_seconds",
      value: "3",
      value_type: "number",
      grp: "price",
      description: "Minimum interval (seconds) between WebSocket price broadcasts",
    },
    {
      key: "price.stale_threshold_minutes",
      value: "5",
      value_type: "number",
      grp: "price",
      description: "Minutes after which a cached price is considered stale; deposit approval is blocked if stale",
    },
    {
      key: "price.market_adjustment_percent",
      value: "0",
      value_type: "number",
      grp: "price",
      description: "Market adjustment % applied to the raw converted price (accounts for duty/GST/dealer premium)",
    },
    {
      key: "price.buy_spread_percent",
      value: "2",
      value_type: "number",
      grp: "price",
      description: "Dealer spread % added on top of the adjusted price for buy orders",
    },
    {
      key: "price.sell_spread_percent",
      value: "2",
      value_type: "number",
      grp: "price",
      description: "Dealer spread % subtracted from the adjusted price for sell orders",
    },
    {
      key: "price.max_price_jump_percent",
      value: "5",
      value_type: "number",
      grp: "price",
      description: "Maximum allowed % change in a single price tick; larger jumps are rejected and admin is alerted",
    },

    // ── Deposits ───────────────────────────────────────────────────────────────
    {
      key: "deposit.min_amount_gold_inr",
      value: "1000",
      value_type: "number",
      grp: "deposits",
      description: "Minimum INR deposit amount for gold",
    },
    {
      key: "deposit.max_amount_gold_inr",
      value: "500000",
      value_type: "number",
      grp: "deposits",
      description: "Maximum INR deposit amount for gold per transaction",
    },
    {
      key: "deposit.min_amount_silver_inr",
      value: "500",
      value_type: "number",
      grp: "deposits",
      description: "Minimum INR deposit amount for silver",
    },
    {
      key: "deposit.max_amount_silver_inr",
      value: "200000",
      value_type: "number",
      grp: "deposits",
      description: "Maximum INR deposit amount for silver per transaction",
    },
    {
      key: "deposit.rate_lock_mode",
      value: '"at_approval"',
      value_type: "string",
      grp: "deposits",
      description: 'Rate locking mode: "at_approval" (default) or "at_submission"',
    },
    {
      key: "deposit.rate_lock_window_minutes",
      value: "60",
      value_type: "number",
      grp: "deposits",
      description: 'For rate_lock_mode="at_submission": max age of a locked rate at approval time',
    },
    {
      key: "deposit.screenshot_max_bytes",
      value: "10485760",
      value_type: "number",
      grp: "deposits",
      description: "Maximum screenshot file size in bytes (default 10 MB)",
    },
    {
      key: "deposit.screenshot_allowed_types",
      value: '["image/jpeg","image/png","image/webp"]',
      value_type: "json",
      grp: "deposits",
      description: "Allowed MIME types for deposit proof screenshots",
    },
    {
      key: "deposit.payment_methods",
      value: '["upi","bank_transfer"]',
      value_type: "json",
      grp: "deposits",
      description: "Enabled payment methods shown to users",
    },
    {
      key: "deposit.payment_details",
      value: JSON.stringify({
        upi: {
          id: "goldsilver@upi",
          name: "Gold & Silver Platform",
        },
        bank_transfer: {
          bank_name: "Example Bank",
          account_number: "0000000000",
          ifsc: "EXAM0000000",
          account_name: "Gold & Silver Platform Pvt Ltd",
        },
      }),
      value_type: "json",
      grp: "deposits",
      description: "Payment details shown to users when making a deposit (UPI ID, bank details, etc.)",
    },

    // ── Withdrawals ────────────────────────────────────────────────────────────
    {
      key: "withdrawal.min_amount_inr",
      value: "100",
      value_type: "number",
      grp: "withdrawals",
      description: "Minimum INR wallet withdrawal amount",
    },
    {
      key: "withdrawal.kyc_threshold_inr",
      value: "50000",
      value_type: "number",
      grp: "withdrawals",
      description: "Cumulative withdrawal amount above which KYC is required",
    },
    {
      key: "withdrawal.processing_notes",
      value: '"Withdrawals are processed within 2 business days."',
      value_type: "string",
      grp: "withdrawals",
      description: "Notes shown to users about withdrawal processing time",
    },

    // ── General ────────────────────────────────────────────────────────────────
    {
      key: "general.site_name",
      value: '"Gold & Silver Platform"',
      value_type: "string",
      grp: "general",
      description: "Platform name shown in the UI",
    },
    {
      key: "general.support_email",
      value: '"support@goldsilver.local"',
      value_type: "string",
      grp: "general",
      description: "Support email address shown to users",
    },
    {
      key: "general.support_phone",
      value: '""',
      value_type: "string",
      grp: "general",
      description: "Support phone number (leave empty to hide)",
    },
    {
      key: "general.maintenance_mode",
      value: "false",
      value_type: "bool",
      grp: "general",
      description: "When true, all non-admin requests receive a maintenance message",
    },
    {
      key: "general.registration_open",
      value: "true",
      value_type: "bool",
      grp: "general",
      description: "When false, new user registrations are blocked",
    },
  ];

  for (const s of settings) {
    pgm.sql(`
      INSERT INTO settings (key, value, value_type, grp, description)
      VALUES (
        ${pgm.db ? `'${s.key}'` : `'${s.key}'`},
        '${s.value.replace(/'/g, "''")}',
        '${s.value_type}',
        '${s.grp}',
        '${s.description.replace(/'/g, "''")}'
      )
      ON CONFLICT (key) DO NOTHING
    `);
  }

  // Treasury seeds (both metals start at 0 grams held)
  pgm.sql(`
    INSERT INTO treasury_inventory (metal, grams_held)
    VALUES ('gold', 0), ('silver', 0)
    ON CONFLICT (metal) DO NOTHING
  `);
};

exports.down = async (pgm) => {
  pgm.sql(`DELETE FROM settings WHERE key LIKE 'price.%' OR key LIKE 'deposit.%' OR key LIKE 'withdrawal.%' OR key LIKE 'general.%'`);
  pgm.sql(`DELETE FROM treasury_inventory`);
};
