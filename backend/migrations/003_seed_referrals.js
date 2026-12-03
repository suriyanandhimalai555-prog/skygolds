/**
 * Migration 003 — Default referral seed
 *
 * Seeds:
 *   - `referral.max_depth` setting (governs how deep the ancestor-chain walk goes)
 *   - One active "Default Unilevel" referral_rules row
 *   - Three referral_rule_levels for that rule: L1 = 5%, L2 = 2%, L3 = 1%
 *     (amount_inr basis → inr_wallet payout, no caps, applies to every qualifying deposit)
 *
 * Admins can deactivate or supersede this rule once a referral-rule admin UI is built.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  // ── referral.max_depth setting ─────────────────────────────────────────────
  pgm.sql(`
    INSERT INTO settings (key, value, value_type, grp, description)
    VALUES (
      'referral.max_depth',
      '3',
      'number',
      'referrals',
      'How many upline levels a deposit''s commissions can reach (1–10)'
    )
    ON CONFLICT (key) DO NOTHING
  `);

  // ── Default Unilevel rule + 3 levels in one CTE ───────────────────────────
  //
  // Uses a writable CTE so the level rows can reference the freshly-generated
  // rule UUID without a round-trip.
  pgm.sql(`
    WITH new_rule AS (
      INSERT INTO referral_rules (
        name,
        mode,
        commission_basis,
        payout_form,
        min_deposit_to_qualify,
        qualifying_purchases,
        max_depth,
        sponsor_min_own_purchase,
        inactive_ancestor_behavior,
        cap_per_deposit,
        cap_daily,
        cap_weekly,
        cap_monthly,
        effective_from,
        effective_to,
        is_active
      )
      VALUES (
        'Default Unilevel',
        'unilevel',
        'amount_inr',
        'inr_wallet',
        0,
        'every',
        3,
        0,
        'skip',
        NULL,
        NULL,
        NULL,
        NULL,
        '2020-01-01T00:00:00Z',
        NULL,
        true
      )
      RETURNING id
    )
    INSERT INTO referral_rule_levels (rule_id, level, percentage, enabled)
    SELECT new_rule.id, t.level, t.pct, true
    FROM   new_rule
    CROSS  JOIN (VALUES (1, 5.0000), (2, 2.0000), (3, 1.0000)) AS t(level, pct)
  `);
};

exports.down = async (pgm) => {
  // referral_rule_levels cascade-deletes when the rule is removed
  pgm.sql(`DELETE FROM referral_rules WHERE name = 'Default Unilevel'`);
  pgm.sql(`DELETE FROM settings WHERE key = 'referral.max_depth'`);
};
