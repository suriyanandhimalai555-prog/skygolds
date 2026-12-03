/**
 * Migration 008 — Widen referral_rules cap columns from numeric(18,2) to
 * numeric(18,6).
 *
 * The four cap_* columns (cap_per_deposit, cap_daily, cap_weekly, cap_monthly)
 * were created as NUMERIC(18,2), which is correct for INR-denominated caps but
 * silently truncates grams-denominated caps to 2 decimal places.  Grams values
 * must be stored with 6 decimal places per the platform's money rules (CLAUDE.md).
 * Widening to NUMERIC(18,6) is a superset of NUMERIC(18,2) — existing INR cap
 * values are unchanged; grams caps can now be stored at full precision.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  for (const col of ["cap_per_deposit", "cap_daily", "cap_weekly", "cap_monthly"]) {
    pgm.alterColumn("referral_rules", col, { type: "numeric(18,6)" });
  }
};

exports.down = (pgm) => {
  // Note: downgrading WILL truncate any grams caps that use more than 2 dp.
  for (const col of ["cap_per_deposit", "cap_daily", "cap_weekly", "cap_monthly"]) {
    pgm.alterColumn("referral_rules", col, { type: "numeric(18,2)" });
  }
};
