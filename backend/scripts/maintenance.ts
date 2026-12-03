/**
 * Maintenance-mode escape hatch — toggle `general.maintenance_mode` directly in
 * the DB, no login required. Use this if the admin UI is ever unreachable.
 *
 *   npm run maintenance:off   # turn it OFF  (recover a locked-out platform)
 *   npm run maintenance:on    # turn it ON
 *   npm run maintenance:status
 *
 * The running server re-reads this flag from the DB every ~30s (see
 * startMaintenanceAutoRefresh), so a change here takes effect within seconds
 * without a restart.
 */
import { Pool } from "pg";

async function main(): Promise<void> {
  const arg = (process.argv[2] ?? "status").toLowerCase();
  if (!["on", "off", "status"].includes(arg)) {
    console.error(`Usage: maintenance <on|off|status> (got "${arg}")`);
    process.exit(1);
  }

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    if (arg === "status") {
      const r = await pool.query<{ value: unknown }>(
        "SELECT value FROM settings WHERE key = 'general.maintenance_mode'"
      );
      console.log(`maintenance_mode = ${JSON.stringify(r.rows[0]?.value)}`);
      return;
    }

    const next = arg === "on";
    const r = await pool.query(
      `UPDATE settings SET value = $1::jsonb, changed_at = now()
       WHERE key = 'general.maintenance_mode'`,
      [JSON.stringify(next)]
    );
    if (r.rowCount === 0) {
      console.error("Setting 'general.maintenance_mode' not found — is the DB seeded?");
      process.exit(1);
    }
    console.log(`✅  maintenance_mode set to ${next}. The running server picks this up within ~30s.`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("maintenance script failed:", err.message);
  process.exit(1);
});
