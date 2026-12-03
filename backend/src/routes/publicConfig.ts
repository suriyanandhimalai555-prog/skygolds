import { Router, Request, Response } from "express";
import { getSettingString } from "../queries/settings";
import { isMaintenanceOn } from "../middleware/maintenance";

const router = Router();

/**
 * GET /public/config — unauthenticated, non-secret app config.
 * Drives the site name / support contact shown to users and the maintenance
 * screen.  Exempt from the maintenance guard so the maintenance page can load.
 */
router.get("/config", async (_req: Request, res: Response) => {
  const [siteName, supportEmail, supportPhone] = await Promise.all([
    getSettingString("general.site_name", "Gold & Silver Platform"),
    getSettingString("general.support_email", ""),
    getSettingString("general.support_phone", ""),
  ]);

  res.json({
    site_name: siteName,
    support_email: supportEmail,
    support_phone: supportPhone,
    maintenance_mode: isMaintenanceOn(),
  });
});

export default router;
