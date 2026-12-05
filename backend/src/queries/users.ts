import { query, queryOne } from "../db/query";
import { TxClient } from "../db/tx";
import { UserRow, HoldingRow } from "../types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── Read ───────────────────────────────────────────────────────────────────────

export async function findUserById(id: string): Promise<UserRow | null> {
  if (!UUID_RE.test(id)) return null;
  return queryOne<UserRow>(
    `SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL`,
    [id]
  );
}

export async function findUserByEmail(email: string): Promise<UserRow | null> {
  return queryOne<UserRow>(
    `SELECT * FROM users WHERE email = $1 AND deleted_at IS NULL`,
    [email]
  );
}

export async function findUserByUsername(username: string): Promise<UserRow | null> {
  return queryOne<UserRow>(
    `SELECT * FROM users WHERE username = $1 AND deleted_at IS NULL`,
    [username]
  );
}

/**
 * Find the single account that owns a (normalised) phone number. Returns null
 * when no account — or more than one legacy account — has it, so an ambiguous
 * number can never log anyone in.
 */
export async function findUserByPhone(phone: string): Promise<UserRow | null> {
  const res = await query<UserRow>(
    `SELECT * FROM users WHERE phone = $1 AND deleted_at IS NULL LIMIT 2`,
    [phone]
  );
  return res.rows.length === 1 ? res.rows[0] : null;
}

/**
 * Serialise writers of one phone number for the rest of the transaction, then
 * report whether another account already has it. Call before INSERT/UPDATE.
 */
export async function lockAndCheckPhoneTaken(
  client: TxClient,
  phone: string,
  exceptUserId?: string
): Promise<boolean> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`users.phone:${phone}`]);
  const row = await client.queryOne<{ id: string }>(
    `SELECT id FROM users
     WHERE phone = $1 AND deleted_at IS NULL AND ($2::uuid IS NULL OR id <> $2::uuid)
     LIMIT 1`,
    [phone, exceptUserId ?? null]
  );
  return row !== null;
}

export async function findUserByReferralCode(code: string): Promise<UserRow | null> {
  return queryOne<UserRow>(
    `SELECT * FROM users WHERE referral_code = $1 AND deleted_at IS NULL`,
    [code]
  );
}

/**
 * Public-safe sponsor lookup — projects only non-sensitive columns.
 * Never returns password_hash or other PII beyond name + active status.
 */
export async function findSponsorByReferralCode(
  code: string
): Promise<{ id: string; full_name: string; is_active: boolean } | null> {
  return queryOne<{ id: string; full_name: string; is_active: boolean }>(
    `SELECT id, full_name, is_active FROM users WHERE referral_code = $1 AND deleted_at IS NULL`,
    [code]
  );
}

// ── Write (must be called inside a tx when paired with ledger writes) ──────────

export async function createUser(
  client: TxClient,
  data: {
    email: string | null;
    username: string;
    password_hash: string;
    role: string;
    full_name: string;
    phone?: string;
    referral_code: string;
    parent_id?: string | null;
  }
): Promise<UserRow> {
  const row = await client.queryOne<UserRow>(
    `INSERT INTO users (email, username, password_hash, role, full_name, phone, referral_code, parent_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [
      data.email,
      data.username,
      data.password_hash,
      data.role,
      data.full_name,
      data.phone ?? null,
      data.referral_code,
      data.parent_id ?? null,
    ]
  );
  if (!row) throw new Error("Failed to insert user");
  return row;
}

export async function initWalletBalance(client: TxClient, userId: string): Promise<void> {
  await client.query(
    `INSERT INTO wallet_balances (user_id) VALUES ($1) ON CONFLICT DO NOTHING`,
    [userId]
  );
}

export async function initHoldings(client: TxClient, userId: string): Promise<void> {
  await client.query(
    `INSERT INTO holdings (user_id, metal) VALUES ($1, 'gold'), ($1, 'silver') ON CONFLICT DO NOTHING`,
    [userId]
  );
}

export async function updateUserProfile(
  client: TxClient,
  userId: string,
  data: { address?: string | null; phone?: string | null }
): Promise<void> {
  const sets: string[] = [];
  const values: unknown[] = [];
  let i = 1;

  if (data.address !== undefined) {
    sets.push(`address = $${i++}`);
    values.push(data.address);
  }
  if (data.phone !== undefined) {
    sets.push(`phone = $${i++}`);
    values.push(data.phone);
  }
  if (sets.length === 0) return;

  sets.push(`updated_at = now()`);
  values.push(userId);
  await client.query(
    `UPDATE users SET ${sets.join(", ")} WHERE id = $${i}`,
    values
  );
}

export async function touchLastLogin(userId: string): Promise<void> {
  await query(
    `UPDATE users SET last_login_at = now() WHERE id = $1`,
    [userId]
  );
}

export async function setEmailVerified(userId: string): Promise<void> {
  await query(
    `UPDATE users SET email_verified_at = now() WHERE id = $1`,
    [userId]
  );
}

/**
 * Update a user's password hash.
 * Must be called inside a transaction alongside the audit-log write.
 */
export async function setPasswordHash(
  client: TxClient,
  userId: string,
  passwordHash: string
): Promise<void> {
  await client.query(
    `UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`,
    [userId, passwordHash]
  );
}

// ── Account lockout helper ─────────────────────────────────────────────────────

/**
 * Count recent failed login attempts for a lockout key (within the last N
 * minutes). The key lives in login_events.email: the account's email when the
 * identifier matched an account, otherwise the identifier as typed.
 */
export async function countRecentFailedLogins(
  email: string,
  withinMinutes = 30
): Promise<number> {
  const row = await queryOne<{ cnt: string }>(
    `SELECT COUNT(*) AS cnt
     FROM login_events
     WHERE email = $1
       AND success = false
       AND created_at > now() - ($2 || ' minutes')::interval`,
    [email, withinMinutes]
  );
  return parseInt(row?.cnt ?? "0", 10);
}

export async function recordLoginEvent(data: {
  userId?: string;
  email: string;
  success: boolean;
  ip?: string;
  userAgent?: string;
}): Promise<void> {
  await query(
    `INSERT INTO login_events (user_id, email, success, ip, user_agent)
     VALUES ($1, $2, $3, $4, $5)`,
    [data.userId ?? null, data.email, data.success, data.ip ?? null, data.userAgent ?? null]
  );
}

// ── Admin queries ──────────────────────────────────────────────────────────────

export async function listUsers(params: {
  limit: number;
  offset: number;
  role?: string;
  search?: string;
  active?: boolean;
}): Promise<{ rows: UserRow[]; total: number }> {
  const conditions: string[] = ["u.deleted_at IS NULL"];
  const values: unknown[] = [];
  let i = 1;

  if (params.role) {
    conditions.push(`u.role = $${i++}`);
    values.push(params.role);
  }
  if (params.active !== undefined) {
    conditions.push(`u.is_active = $${i++}`);
    values.push(params.active);
  }
  if (params.search) {
    conditions.push(`(u.email ILIKE $${i} OR u.username ILIKE $${i} OR u.phone ILIKE $${i} OR u.full_name ILIKE $${i} OR u.referral_code ILIKE $${i})`);
    values.push(`%${params.search}%`);
    i++;
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

  // Explicit safe-column list — never SELECT * so password_hash cannot leak
  const safeColumns = `
    u.id, u.email, u.username, u.role, u.full_name, u.phone, u.address, u.referral_code, u.parent_id,
    u.is_active, u.last_login_at, u.email_verified_at, u.kyc_verified_at, u.created_at
  `;

  const [rows, countRow] = await Promise.all([
    query<UserRow>(
      `SELECT ${safeColumns} FROM users u ${where} ORDER BY u.created_at DESC LIMIT $${i} OFFSET $${i + 1}`,
      [...values, params.limit, params.offset]
    ),
    queryOne<{ total: string }>(
      `SELECT COUNT(*) AS total FROM users u ${where}`,
      values
    ),
  ]);

  return { rows: rows.rows, total: parseInt(countRow?.total ?? "0", 10) };
}

// ── Admin detail helpers ───────────────────────────────────────────────────────

export async function getUserHoldings(userId: string): Promise<HoldingRow[]> {
  const result = await query<HoldingRow>(
    `SELECT metal, grams, invested_inr FROM holdings WHERE user_id = $1 ORDER BY metal`,
    [userId]
  );
  return result.rows;
}

export async function getUserWalletBalance(userId: string): Promise<string | null> {
  const row = await queryOne<{ balance_inr: string }>(
    `SELECT balance_inr FROM wallet_balances WHERE user_id = $1`,
    [userId]
  );
  return row?.balance_inr ?? null;
}

export async function findSponsor(
  sponsorId: string
): Promise<{ full_name: string; referral_code: string } | null> {
  return queryOne<{ full_name: string; referral_code: string }>(
    `SELECT full_name, referral_code FROM users WHERE id = $1 AND deleted_at IS NULL`,
    [sponsorId]
  );
}
