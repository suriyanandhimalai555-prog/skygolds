/**
 * Migration 004 — Allow members to cancel a pending withdrawal.
 * Widens the withdrawals.status CHECK to include 'cancelled'. Additive only.
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`ALTER TABLE withdrawals DROP CONSTRAINT withdrawals_status_check`);
  pgm.sql(`
    ALTER TABLE withdrawals ADD CONSTRAINT withdrawals_status_check
      CHECK (status IN ('pending', 'approved', 'rejected', 'paid', 'cancelled'))
  `);
};

exports.down = async (pgm) => {
  // Revert to the original 4-value set (fails if any 'cancelled' rows exist,
  // which is the correct safety behaviour).
  pgm.sql(`ALTER TABLE withdrawals DROP CONSTRAINT withdrawals_status_check`);
  pgm.sql(`
    ALTER TABLE withdrawals ADD CONSTRAINT withdrawals_status_check
      CHECK (status IN ('pending', 'approved', 'rejected', 'paid'))
  `);
};
