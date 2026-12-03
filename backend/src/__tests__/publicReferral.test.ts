/**
 * Tests for the public referral-code resolution service.
 *
 * maskSponsorName — pure unit tests, no DB.
 * resolveReferralCode — integration tests against the real DB (fileParallelism:false).
 */
import { describe, it, expect, afterAll } from "vitest";
import { pool } from "../db/pool";
import { maskSponsorName, resolveReferralCode } from "../services/referrals/publicReferralService";

// ── maskSponsorName ────────────────────────────────────────────────────────────

describe("maskSponsorName", () => {
  it("title-cases first name and appends last initial", () => {
    expect(maskSponsorName("SANJAYVANAN S G")).toBe("Sanjayvanan G.");
  });

  it("handles two-token names (First Last)", () => {
    expect(maskSponsorName("John Smith")).toBe("John S.");
  });

  it("handles single-token names without appending an initial", () => {
    expect(maskSponsorName("Alice")).toBe("Alice");
  });

  it("handles lowercase input", () => {
    expect(maskSponsorName("alice wonder")).toBe("Alice W.");
  });

  it("collapses extra whitespace", () => {
    expect(maskSponsorName("  Bob   Lee  ")).toBe("Bob L.");
  });
});

// ── resolveReferralCode — integration tests ────────────────────────────────────

let seq = 0;
const insertedIds: string[] = [];

async function insertSponsor(opts: { is_active?: boolean } = {}): Promise<{ id: string; code: string }> {
  const n = ++seq;
  const code = `PUBTST${n}T${Date.now()}`.slice(0, 20);
  const r = await pool.query<{ id: string }>(
    `INSERT INTO users
       (full_name, email, phone, password_hash, referral_code, role, is_active)
     VALUES ($1, $2, $3, '$argon2id$v=19$m=65536,t=3,p=4$test', $4, 'user', $5)
     RETURNING id`,
    [
      `Pub Test ${n}`,
      `pubtest_${n}_${Date.now()}@example.test`,
      `97${String(n).padStart(8, "0")}`,
      code,
      opts.is_active ?? true,
    ]
  );
  const id = r.rows[0].id;
  insertedIds.push(id);
  return { id, code };
}

afterAll(async () => {
  if (insertedIds.length === 0) return;
  await pool.query(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, [insertedIds]);
  await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [insertedIds]);
  insertedIds.length = 0;
});

describe("resolveReferralCode", () => {
  it("resolves a valid active code and returns a masked sponsor name", async () => {
    const { code } = await insertSponsor();
    const result = await resolveReferralCode(code);
    expect(result.valid).toBe(true);
    if (result.valid) {
      // Inserted as "Pub Test N" → masked to "Pub N." (first + last-initial)
      expect(result.sponsor_name).toMatch(/^Pub \w+\.$/);
    }
  });

  it("returns valid:false for an unknown code", async () => {
    const result = await resolveReferralCode("DOESNOTEXIST999");
    expect(result.valid).toBe(false);
  });

  it("returns valid:false for an inactive sponsor", async () => {
    const { code } = await insertSponsor({ is_active: false });
    const result = await resolveReferralCode(code);
    expect(result.valid).toBe(false);
  });

  it("normalises lowercase input (case-insensitive lookup)", async () => {
    const { code } = await insertSponsor();
    const result = await resolveReferralCode(code.toLowerCase());
    expect(result.valid).toBe(true);
  });

  it("never exposes password_hash or any raw PII in the result", async () => {
    const { code } = await insertSponsor();
    const result = await resolveReferralCode(code);
    const json = JSON.stringify(result);
    expect(json).not.toContain("argon2");
    expect(json).not.toContain("password");
    expect(json).not.toContain("email");
  });
});
