/**
 * Migration 009 — Login by username or mobile number (email login removed).
 *
 * - Adds users.username (case-insensitive, unique). Existing accounts get one
 *   derived from the part of their email before the "@".
 * - Normalises stored phone numbers to bare digits (Indian numbers lose the
 *   +91 / 91 / 0 prefix) so a number typed at login matches the stored one.
 *
 * Phone uniqueness for new sign-ups is enforced in the auth service; a number
 * shared by several pre-existing accounts simply cannot be used to log in.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.sql(`ALTER TABLE users ADD COLUMN username citext`);

  pgm.sql(`
    WITH cleaned AS (
      SELECT id, created_at,
             left(regexp_replace(lower(split_part(email, '@', 1)), '[^a-z0-9_.]', '', 'g'), 20) AS base
      FROM users
    ),
    shaped AS (
      SELECT id, created_at,
             CASE
               WHEN base ~ '^[a-z]' AND length(base) >= 3 THEN base
               ELSE 'user' || base
             END AS base
      FROM cleaned
    ),
    numbered AS (
      SELECT id, base,
             row_number() OVER (PARTITION BY base ORDER BY created_at, id) AS rn
      FROM shaped
    )
    UPDATE users u
    SET username = CASE
                     WHEN n.rn = 1 THEN n.base
                     ELSE n.base || '_' || substr(md5(u.id::text), 1, 6)
                   END
    FROM numbered n
    WHERE n.id = u.id
  `);

  pgm.sql(`CREATE UNIQUE INDEX idx_users_username ON users(username)`);

  // Same rule as normalizePhone() in src/lib/phone.ts.
  pgm.sql(`
    UPDATE users
    SET phone = CASE
                  WHEN d ~ '^91[0-9]{10}$' THEN substr(d, 3)
                  WHEN d ~ '^0[0-9]{10}$'  THEN substr(d, 2)
                  ELSE d
                END
    FROM (SELECT id, regexp_replace(phone, '[^0-9]', '', 'g') AS d
          FROM users WHERE phone IS NOT NULL) s
    WHERE s.id = users.id AND s.d <> ''
  `);

  pgm.sql(`CREATE INDEX idx_users_phone ON users(phone) WHERE phone IS NOT NULL`);
};

exports.down = (pgm) => {
  pgm.sql(`DROP INDEX IF EXISTS idx_users_phone`);
  pgm.sql(`DROP INDEX IF EXISTS idx_users_username`);
  pgm.sql(`ALTER TABLE users DROP COLUMN IF EXISTS username`);
};
