/**
 * Wipe all member data and start again with two accounts.
 *
 *   npm run db:reset -- --yes
 *
 * Empties every table except the platform configuration (settings, referral
 * rules, treasury rows) and the migration history, then creates:
 *
 *   • a super_admin  — signs in to /admin
 *   • a first member — its referral code is what new sign-ups enter
 *
 * The two accounts are separate roots: the admin is not anyone's sponsor.
 * Passwords are generated here and printed once; pass ADMIN_PASSWORD /
 * MEMBER_PASSWORD to choose them instead.
 *
 * This cannot be undone. It refuses to run without --yes.
 */
import "../src/config/env";
import { randomBytes } from "node:crypto";
import { pool } from "../src/db/pool";
import { tx } from "../src/db/tx";
import { createSystemUser } from "../src/services/auth/authService";

/** Configuration, not member data — left as it is. */
const KEEP = ["pgmigrations", "settings", "referral_rules", "referral_rule_levels", "treasury_inventory"];

const ADMIN = { username: "admin", email: "admin@skygolds.local", full_name: "Super Admin", referral_code: "ADMIN000" };
const MEMBER = { username: "skygold", email: "member@skygolds.local", full_name: "Skygolds Member", referral_code: "SKYGOLD1" };

const newPassword = () => `${randomBytes(9).toString("base64url")}@7a`;

async function wipe(): Promise<string[]> {
  return tx(async (client) => {
    const { rows } = await client.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> ALL($1) ORDER BY 1`,
      [KEEP]
    );
    const wiped = rows.map((r) => r.tablename);
    if (wiped.length === 0) return wiped;

    // Kept tables point at rows being removed (e.g. settings.updated_by →
    // users). Postgres refuses to TRUNCATE a referenced table, and CASCADE
    // would empty the kept tables too — so lift those foreign keys, clear the
    // pointers, and put the keys back, all inside this transaction.
    const fks = await client.query<{ tbl: string; name: string; def: string; cols: string[] }>(
      `SELECT c.conrelid::regclass::text AS tbl,
              c.conname                  AS name,
              pg_get_constraintdef(c.oid) AS def,
              ARRAY(SELECT a.attname::text FROM pg_attribute a
                    WHERE a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)) AS cols
       FROM pg_constraint c
       WHERE c.contype = 'f'
         AND c.connamespace = 'public'::regnamespace
         AND c.conrelid::regclass::text = ANY($1)
         AND c.confrelid::regclass::text = ANY($2)`,
      [KEEP, wiped]
    );
    for (const fk of fks.rows) {
      await client.query(`ALTER TABLE "${fk.tbl}" DROP CONSTRAINT "${fk.name}"`);
      for (const col of fk.cols) {
        await client.query(`UPDATE "${fk.tbl}" SET "${col}" = NULL WHERE "${col}" IS NOT NULL`);
      }
    }

    await client.query(`TRUNCATE ${wiped.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY`);

    for (const fk of fks.rows) {
      await client.query(`ALTER TABLE "${fk.tbl}" ADD CONSTRAINT "${fk.name}" ${fk.def}`);
    }
    return wiped;
  });
}

async function main(): Promise<void> {
  const target = new URL(process.env.DATABASE_URL ?? "");
  const where = `${target.hostname}:${target.port}${target.pathname}`;

  if (!process.argv.includes("--yes")) {
    console.error(`This deletes ALL member data in ${where}.\nRe-run with --yes to continue.`);
    process.exit(1);
  }

  console.log(`Resetting ${where} …`);
  const wiped = await wipe();
  console.log(`✔  emptied ${wiped.length} tables (kept: ${KEEP.join(", ")})`);

  const adminPassword = process.env.ADMIN_PASSWORD ?? newPassword();
  const memberPassword = process.env.MEMBER_PASSWORD ?? newPassword();

  const admin = await createSystemUser({ ...ADMIN, password: adminPassword, role: "super_admin" });
  const member = await createSystemUser({ ...MEMBER, password: memberPassword, role: "user" });
  await pool.query(`UPDATE users SET email_verified_at = now() WHERE id = ANY($1)`, [[admin.id, member.id]]);

  console.log("\n✅  Done. Save these — the passwords are not shown again.\n");
  console.log(`  Admin    username: ${admin.username}    password: ${adminPassword}`);
  console.log(`  Member   username: ${member.username}  password: ${memberPassword}`);
  console.log(`\n  Referral code for new sign-ups: ${member.referral_code}\n`);
}

main()
  .catch((err) => {
    console.error("Reset failed:", err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
