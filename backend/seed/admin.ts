/**
 * Admin-only seed — creates super_admin + verifier accounts.
 * Safe to run against production; idempotent (skips if email already exists).
 *
 * Usage with the configured PostgreSQL database:
 *   DATABASE_URL=<postgresql-connection-url> npx tsx seed/admin.ts
 */
import "../src/config/env";
import { createSystemUser } from "../src/services/auth/authService";
import { pool } from "../src/db/pool";
import { query } from "../src/db/query";

async function seedAdmin() {
  console.log("🌱  Seeding admin accounts…");

  const admin = await createSystemUser({
    email: "admin@goldsilver.local",
    username: "admin",
    password: "Admin@123456",
    role: "super_admin",
    full_name: "Super Admin",
    referral_code: "ADMIN000",
  });
  console.log(`✔  super_admin: ${admin.email}  (referral_code: ${admin.referral_code})`);

  const verifier = await createSystemUser({
    email: "verifier@goldsilver.local",
    username: "verifier",
    password: "Admin@123456",
    role: "verifier",
    full_name: "Deposit Verifier",
    referral_code: "VERIFY01",
  });
  await query(
    `UPDATE users SET parent_id = $1 WHERE id = $2 AND parent_id IS NULL`,
    [admin.id, verifier.id]
  );
  console.log(`✔  verifier: ${verifier.email}`);

  await query(
    `UPDATE users SET email_verified_at = now() WHERE email IN ($1, $2) AND email_verified_at IS NULL`,
    ["admin@goldsilver.local", "verifier@goldsilver.local"]
  );

  console.log("\n✅  Admin seed complete.\n");
  console.log("Accounts:");
  console.log("  super_admin  username: admin      Admin@123456");
  console.log("  verifier     username: verifier   Admin@123456");
  console.log("\n⚠️   Change these passwords in production!\n");
}

seedAdmin()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(() => {
    pool.end();
  });
