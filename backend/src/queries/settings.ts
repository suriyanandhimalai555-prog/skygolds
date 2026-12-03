import { query, queryOne } from "../db/query";
import { TxClient } from "../db/tx";
import { SettingRow } from "../types";
import { Decimal } from "../lib/money";

export async function getSetting(key: string): Promise<SettingRow | null> {
  return queryOne<SettingRow>(
    `SELECT * FROM settings WHERE key = $1 AND deleted_at IS NULL`,
    [key]
  );
}

export async function getSettingValue(key: string): Promise<unknown> {
  const row = await getSetting(key);
  return row?.value ?? null;
}

export async function getSettingNumber(key: string, fallback = 0): Promise<number> {
  const val = await getSettingValue(key);
  const n = Number(val);
  return isNaN(n) ? fallback : n;
}

/**
 * Read a money/grams/rate setting as a Decimal (never a JS float).
 * Falls back when the row is missing or the value is not a finite number.
 */
export async function getSettingDecimal(key: string, fallback: string): Promise<Decimal> {
  const val = await getSettingValue(key);
  if (typeof val === "string" || typeof val === "number") {
    try {
      const d = new Decimal(String(val).trim());
      if (d.isFinite()) return d;
    } catch {
      /* invalid decimal string → fallback */
    }
  }
  return new Decimal(fallback);
}

export async function getSettingString(key: string, fallback = ""): Promise<string> {
  const val = await getSettingValue(key);
  return typeof val === "string" ? val : fallback;
}

export async function getSettingBool(key: string, fallback = false): Promise<boolean> {
  const val = await getSettingValue(key);
  if (typeof val === "boolean") return val;
  if (val === "true" || val === 1) return true;
  if (val === "false" || val === 0) return false;
  return fallback;
}

export async function listSettings(grp?: string): Promise<SettingRow[]> {
  if (grp) {
    const result = await query<SettingRow>(
      `SELECT * FROM settings WHERE grp = $1 AND deleted_at IS NULL ORDER BY key`,
      [grp]
    );
    return result.rows;
  }
  const result = await query<SettingRow>(
    `SELECT * FROM settings WHERE deleted_at IS NULL ORDER BY grp, key`
  );
  return result.rows;
}

export async function updateSetting(
  client: TxClient | null,
  key: string,
  value: unknown,
  actorId: string,
  ip?: string
): Promise<SettingRow> {
  const db = client ?? { query: query as TxClient["query"], queryOne: queryOne as TxClient["queryOne"] };

  // Fetch old value for history
  const old = await queryOne<SettingRow>(`SELECT * FROM settings WHERE key = $1`, [key]);
  if (!old) throw new Error(`Setting not found: ${key}`);

  const serialized = JSON.stringify(value);
  const row = await db.queryOne<SettingRow>(
    `UPDATE settings
     SET value = $1::jsonb, updated_by = $2, changed_at = now()
     WHERE key = $3
     RETURNING *`,
    [serialized, actorId, key]
  );
  if (!row) throw new Error(`Setting not found: ${key}`);

  // Write history
  await db.query(
    `INSERT INTO settings_history (setting_key, old_value, new_value, actor_id)
     VALUES ($1, $2::jsonb, $3::jsonb, $4)`,
    [key, JSON.stringify(old.value), serialized, actorId]
  );

  // Write audit log
  await db.query(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, old_value, new_value, ip)
     VALUES ($1, 'update_setting', 'setting', $2, $3::jsonb, $4::jsonb, $5)`,
    [actorId, row.id, JSON.stringify(old.value), serialized, ip ?? null]
  );

  return row;
}
