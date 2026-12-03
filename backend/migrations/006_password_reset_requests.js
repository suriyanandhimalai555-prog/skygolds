/**
 * Migration 006 — Admin-assisted password reset requests.
 *
 * Adds a password_reset_requests table so users can submit a reset request
 * and a super_admin can resolve it by setting a new password directly.
 * No email infrastructure is needed — the admin contacts the user out-of-band.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    CREATE TABLE password_reset_requests (
      id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id       uuid        REFERENCES users(id),          -- nullable: request from unknown email
      email         citext      NOT NULL,
      status        text        NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'resolved', 'rejected')),
      note          text,                                      -- optional context from the user
      requested_at  timestamptz NOT NULL DEFAULT now(),
      resolved_by   uuid        REFERENCES users(id),
      resolved_at   timestamptz,
      ip            inet
    )
  `);

  pgm.sql(`
    CREATE INDEX idx_password_reset_requests_status
      ON password_reset_requests (status, requested_at DESC)
  `);
};

exports.down = async (pgm) => {
  pgm.sql(`DROP TABLE IF EXISTS password_reset_requests`);
};
