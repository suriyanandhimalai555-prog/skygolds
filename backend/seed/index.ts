/**
 * Seed script — Phase 1
 *
 * Creates the three role fixture accounts (super_admin, verifier, user).
 * Run after migrations: npm run seed
 *
 * Idempotent: safe to run multiple times.
 */
import "../src/config/env";
import { createSystemUser } from "../src/services/auth/authService";
import { pool } from "../src/db/pool";
import { tx } from "../src/db/tx";
import { query } from "../src/db/query";

async function seed() {
  console.log("🌱  Seeding database…");

  // 1. super_admin (root user — no parent_id)
  const admin = await createSystemUser({
    email: "admin@goldsilver.local",
    username: "admin",
    password: "Admin@123456",
    role: "super_admin",
    full_name: "Super Admin",
    referral_code: "ADMIN000",
  });
  console.log(`✔  super_admin: ${admin.email}  (referral_code: ${admin.referral_code})`);

  // 2. verifier (sponsored by admin)
  const verifier = await createSystemUser({
    email: "verifier@goldsilver.local",
    username: "verifier",
    password: "Admin@123456",
    role: "verifier",
    full_name: "Deposit Verifier",
    referral_code: "VERIFY01",
  });
  // Set parent_id to admin if not set
  await query(
    `UPDATE users SET parent_id = $1 WHERE id = $2 AND parent_id IS NULL`,
    [admin.id, verifier.id]
  );
  console.log(`✔  verifier: ${verifier.email}`);

  // 3. sample user (sponsored by admin)
  const user = await createSystemUser({
    email: "user@goldsilver.local",
    username: "user",
    password: "Admin@123456",
    role: "user",
    full_name: "Sample User",
    referral_code: "USER0001",
  });
  await query(
    `UPDATE users SET parent_id = $1 WHERE id = $2 AND parent_id IS NULL`,
    [admin.id, user.id]
  );
  console.log(`✔  user: ${user.email}  (referral_code: ${user.referral_code})`);

  // 4. Set admin's email_verified_at (seed accounts are trusted)
  await query(
    `UPDATE users SET email_verified_at = now() WHERE email IN ($1, $2, $3) AND email_verified_at IS NULL`,
    ["admin@goldsilver.local", "verifier@goldsilver.local", "user@goldsilver.local"]
  );

  console.log("\n✅  Seed complete.\n");
  console.log("Default accounts:");
  console.log("  super_admin  username: admin      Admin@123456");
  console.log("  verifier     username: verifier   Admin@123456");
  console.log("  user         username: user       Admin@123456");
  console.log("\n⚠️   Change these passwords before deploying to production!\n");
}

seed()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(() => {
    pool.end();
  });
