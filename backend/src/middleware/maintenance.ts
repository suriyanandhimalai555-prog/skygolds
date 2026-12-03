import { Request, Response, NextFunction } from "express";
import { getSettingBool } from "../queries/settings";
import { logger } from "./logger";

/**
 * Maintenance-mode kill-switch.
 *
 * When `general.maintenance_mode` is true, all non-admin traffic is turned away
 * with a 503 so the platform can be worked on safely.  The flag is cached in
 * memory (refreshed at startup and whenever an admin toggles the setting) so we
 * never pay a DB round-trip per request.
 */
let maintenanceOn = false;

const MESSAGE =
  "The platform is temporarily down for maintenance. Please try again shortly.";

// Path prefixes that must stay reachable even during maintenance:
//   /auth   → an admin can always log in and toggle it back off (load-bearing;
//             without it a logged-out super_admin would lock themselves out).
//   /public → the maintenance screen loads its own content (site name, support).
//   /health → uptime checks.
const EXEMPT_PREFIXES = ["/auth", "/public", "/health"];

/** Reload the cached flag from settings.  Fails open (OFF) so a bad read never
 *  locks everyone out. */
export async function refreshMaintenanceFlag(): Promise<void> {
  try {
    maintenanceOn = await getSettingBool("general.maintenance_mode", false);
  } catch (err) {
    logger.warn({ err }, "failed to refresh maintenance flag — assuming OFF");
    maintenanceOn = false;
  }
}

export function isMaintenanceOn(): boolean {
  return maintenanceOn;
}

/**
 * Periodically re-read the flag from the DB so an out-of-band change (the
 * `maintenance:off` CLI escape hatch, or a direct DB edit) reaches the running
 * server without a restart or an admin PATCH. This makes the DB the source of
 * truth: a stuck "on" state always self-heals once the DB says off. Returns the
 * timer so the caller can clear it on shutdown.
 */
export function startMaintenanceAutoRefresh(intervalMs = 30_000): NodeJS.Timeout {
  const timer = setInterval(() => {
    void refreshMaintenanceFlag();
  }, intervalMs);
  timer.unref(); // don't keep the process alive just for this
  return timer;
}

export function maintenanceGuard(req: Request, res: Response, next: NextFunction): void {
  if (!maintenanceOn) return next();
  // Admin staff (super_admin, verifier) bypass entirely so they can keep operating and turn it back off.
  if (req.session?.role === "super_admin" || req.session?.role === "verifier") return next();
  const exempt = EXEMPT_PREFIXES.some(
    (p) => req.path === p || req.path.startsWith(p + "/")
  );
  if (exempt) return next();
  res.status(503).json({ error: { code: "MAINTENANCE", message: MESSAGE } });
}
