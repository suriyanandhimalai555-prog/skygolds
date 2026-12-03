/**
 * Admin referral-rule supersede model (service-level, hits the real DB).
 *
 * Guards: unit pairing, no backdating, contiguous levels.
 * Behaviour: publishing a version closes the current open-ended rule and becomes
 * the active one; deactivate flips is_active.
 *
 * Isolation: the suite mutates the shared seeded "Default Unilevel" rule, so each
 * test snapshots and fully restores it (delete any created versions, reset the
 * seed's effective_to/is_active). Runs serially via fileParallelism:false.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { pool } from "../db/pool";
import { createRuleVersion, deactivateRule } from "../services/referrals/referralRuleService";
import type { CreateRuleInput } from "../services/referrals/referralRuleService";

let actorId: string;
let seed: { id: string; effective_to: string | null; is_active: boolean };

function baseInput(overrides: Partial<CreateRuleInput> = {}): CreateRuleInput {
  return {
    name: "Test Version",
    mode: "unilevel",
    commission_basis: "amount_inr",
    payout_form: "inr_wallet",
    min_deposit_to_qualify: "0",
    qualifying_purchases: "every",
    max_depth: 2,
    sponsor_min_own_purchase: "0",
    inactive_ancestor_behavior: "skip",
    cap_per_deposit: null,
    cap_daily: null,
    cap_weekly: null,
    cap_monthly: null,
    effective_from: new Date(Date.now() + 1000).toISOString(),
    levels: [{ level: 1, percentage: "7" }, { level: 2, percentage: "3" }],
    ...overrides,
  };
}

beforeEach(async () => {
  actorId = (await pool.query<{ id: string }>(
    "SELECT id FROM users WHERE role = 'super_admin' LIMIT 1"
  )).rows[0].id;
  const r = await pool.query<{ id: string; effective_to: string | null; is_active: boolean }>(
    "SELECT id, effective_to, is_active FROM referral_rules WHERE name = 'Default Unilevel'"
  );
  seed = r.rows[0];
});

afterEach(async () => {
  // Remove any versions created by the test (everything except the seed rule),
  // then restore the seed to its pristine open-ended active state.
  await pool.query(
    `DELETE FROM referral_rule_levels WHERE rule_id IN
       (SELECT id FROM referral_rules WHERE id <> $1)`,
    [seed.id]
  );
  await pool.query(`DELETE FROM audit_logs WHERE entity_type = 'referral_rule'`);
  await pool.query(`DELETE FROM referral_rules WHERE id <> $1`, [seed.id]);
  await pool.query(
    `UPDATE referral_rules SET effective_to = $2, is_active = $3 WHERE id = $1`,
    [seed.id, seed.effective_to, seed.is_active]
  );
});

describe("createRuleVersion — guards", () => {
  it("rejects a basis/payout unit mismatch", async () => {
    await expect(
      createRuleVersion(baseInput({ commission_basis: "grams", payout_form: "inr_wallet" }), actorId, "::1")
    ).rejects.toMatchObject({ statusCode: 422, code: "REFERRAL_RULE_UNIT_MISMATCH" });
  });

  it("rejects a backdated effective_from", async () => {
    await expect(
      createRuleVersion(
        baseInput({ effective_from: new Date(Date.now() - 3_600_000).toISOString() }),
        actorId,
        "::1"
      )
    ).rejects.toMatchObject({ statusCode: 422, code: "EFFECTIVE_FROM_IN_PAST" });
  });

  it("rejects non-contiguous levels", async () => {
    await expect(
      createRuleVersion(
        baseInput({ max_depth: 3, levels: [{ level: 1, percentage: "5" }, { level: 3, percentage: "1" }] }),
        actorId,
        "::1"
      )
    ).rejects.toMatchObject({ statusCode: 422, code: "NON_CONTIGUOUS_LEVELS" });
  });

  it("rejects levels exceeding max_depth", async () => {
    await expect(
      createRuleVersion(
        baseInput({ max_depth: 1, levels: [{ level: 1, percentage: "5" }, { level: 2, percentage: "2" }] }),
        actorId,
        "::1"
      )
    ).rejects.toMatchObject({ statusCode: 422, code: "TOO_MANY_LEVELS" });
  });
});

describe("createRuleVersion — supersede", () => {
  it("closes the current open-ended rule and makes the new one active", async () => {
    const created = await createRuleVersion(baseInput(), actorId, "::1");

    expect(created.is_active).toBe(true);
    expect(created.effective_to).toBeNull();
    expect(created.levels).toHaveLength(2);

    // the seed rule is now closed (effective_to stamped)
    const closed = await pool.query<{ effective_to: string | null }>(
      "SELECT effective_to FROM referral_rules WHERE id = $1",
      [seed.id]
    );
    expect(closed.rows[0].effective_to).not.toBeNull();

    // exactly one open-ended active rule, and it's the new one
    const open = await pool.query<{ id: string }>(
      "SELECT id FROM referral_rules WHERE is_active AND deleted_at IS NULL AND effective_to IS NULL"
    );
    expect(open.rows).toHaveLength(1);
    expect(open.rows[0].id).toBe(created.id);
  });
});

describe("deactivateRule", () => {
  it("sets is_active = false", async () => {
    const updated = await deactivateRule(seed.id, actorId, "::1");
    expect(updated.is_active).toBe(false);
    const row = await pool.query<{ is_active: boolean }>(
      "SELECT is_active FROM referral_rules WHERE id = $1",
      [seed.id]
    );
    expect(row.rows[0].is_active).toBe(false);
  });
});
