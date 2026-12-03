/**
 * Integration tests for the audit-log read layer (queries/auditLogs.ts).
 * Seeds rows at a far-future timestamp + unique action names so assertions are
 * isolated from the seeded/pre-existing audit data.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { pool } from "../db/pool";
import { listAuditLogs, getAuditMeta } from "../queries/auditLogs";

const TAG = `test_${Date.now()}`;
const ACTION_A = `zz_action_a_${TAG}`;
const ACTION_B = `zz_action_b_${TAG}`;
const ENTITY = `zz_entity_${TAG}`;
const FUTURE_FROM = "2099-01-01T00:00:00.000Z";
const FUTURE_TO = "2099-12-31T23:59:59.999Z";

let actorId: string;
const insertedIds: string[] = [];

async function seedAudit(action: string, when: string, newValue: unknown): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, old_value, new_value, ip, created_at)
     VALUES ($1, $2, $3, gen_random_uuid(), NULL, $4::jsonb, '10.0.0.1', $5::timestamptz)
     RETURNING id`,
    [actorId, action, ENTITY, JSON.stringify(newValue), when]
  );
  insertedIds.push(r.rows[0].id);
  return r.rows[0].id;
}

beforeAll(async () => {
  const u = await pool.query<{ id: string }>(
    `INSERT INTO users (full_name, email, phone, password_hash, referral_code, role, is_active)
     VALUES ('Audit Actor', $1, $2, '$argon2id$v=19$m=65536,t=3,p=4$x', $3, 'super_admin', true)
     RETURNING id`,
    [`auditactor_${TAG}@test.local`, `79${String(Date.now()).slice(-8)}`, `AUDREF${TAG}`]
  );
  actorId = u.rows[0].id;

  await seedAudit(ACTION_A, "2099-06-01T10:00:00.000Z", { foo: "bar" });
  await seedAudit(ACTION_B, "2099-06-02T10:00:00.000Z", { baz: 1 });
});

afterAll(async () => {
  if (insertedIds.length) {
    await pool.query(`DELETE FROM audit_logs WHERE id = ANY($1::uuid[])`, [insertedIds]);
  }
  await pool.query(`DELETE FROM notifications WHERE user_id = $1`, [actorId]);
  await pool.query(`DELETE FROM users WHERE id = $1`, [actorId]);
});

describe("listAuditLogs", () => {
  it("returns both seeded rows within the future date range, newest first", async () => {
    const { rows, total } = await listAuditLogs({ limit: 50, offset: 0, from: FUTURE_FROM, to: FUTURE_TO });
    const mine = rows.filter((r) => r.entity_type === ENTITY);
    expect(mine).toHaveLength(2);
    expect(total).toBeGreaterThanOrEqual(2);
    // newest first → ACTION_B (Jun 2) before ACTION_A (Jun 1)
    expect(mine[0].action).toBe(ACTION_B);
    expect(mine[1].action).toBe(ACTION_A);
  });

  it("joins the actor's name and email", async () => {
    const { rows } = await listAuditLogs({ limit: 50, offset: 0, action: ACTION_A });
    expect(rows[0].actor_name).toBe("Audit Actor");
    expect(rows[0].actor_email).toBe(`auditactor_${TAG}@test.local`);
    expect(rows[0].ip).toBe("10.0.0.1");
  });

  it("filters by action", async () => {
    const { rows, total } = await listAuditLogs({ limit: 50, offset: 0, action: ACTION_B });
    expect(total).toBe(1);
    expect(rows[0].action).toBe(ACTION_B);
    expect(rows[0].new_value).toEqual({ baz: 1 });
  });

  it("filters by entity_type", async () => {
    const { rows, total } = await listAuditLogs({ limit: 50, offset: 0, entityType: ENTITY });
    expect(total).toBe(2);
    expect(rows.every((r) => r.entity_type === ENTITY)).toBe(true);
  });

  it("returns empty for a malformed actorId instead of throwing", async () => {
    const res = await listAuditLogs({ limit: 10, offset: 0, actorId: "not-a-uuid" });
    expect(res).toEqual({ rows: [], total: 0 });
  });

  it("paginates", async () => {
    const page1 = await listAuditLogs({ limit: 1, offset: 0, entityType: ENTITY });
    const page2 = await listAuditLogs({ limit: 1, offset: 1, entityType: ENTITY });
    expect(page1.rows).toHaveLength(1);
    expect(page2.rows).toHaveLength(1);
    expect(page1.rows[0].id).not.toBe(page2.rows[0].id);
  });
});

describe("getAuditMeta", () => {
  it("includes the seeded actions and entity type as distinct values", async () => {
    const meta = await getAuditMeta();
    expect(meta.actions).toContain(ACTION_A);
    expect(meta.actions).toContain(ACTION_B);
    expect(meta.entity_types).toContain(ENTITY);
  });
});
