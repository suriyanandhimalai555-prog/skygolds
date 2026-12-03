import { Router, Request, Response } from "express";
import { getLatestPrices } from "../services/prices/priceService";

const router = Router();

// GET /prices — polling fallback for clients that can't use WebSocket
// No auth required; rate is also used on the landing page teaser.
router.get("/", (_req: Request, res: Response) => {
  res.json(getLatestPrices());
});

export default router;
