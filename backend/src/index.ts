import "./config/env"; // must be first — validates env vars and loads dotenv
import express, { Request, Response } from "express";
import http from "http";
import cors from "cors";
import pinoHttp from "pino-http";

import { config } from "./config/env";
import { pool } from "./db/pool";
import { logger } from "./middleware/logger";
import { errorHandler, notFound } from "./middleware/errorHandler";
import { attachAuth } from "./middleware/auth";
import routes from "./routes";
import { createSocketServer } from "./socket";
import { startPriceService, stopPriceService } from "./services/prices/priceService";
import { maintenanceGuard, refreshMaintenanceFlag, startMaintenanceAutoRefresh } from "./middleware/maintenance";

const app = express();
const httpServer = http.createServer(app);

// ── Trust proxy (needed for req.ip when behind nginx in prod) ─────────────────
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
  );

  next();
});
// ── Request logging ───────────────────────────────────────────────────────────
// High-frequency routes that are polled or retried automatically:
//   /prices        — frontend fallback-polls every 10s per tab while socket is down
//   /socket.io     — socket.io handshake + polling transport (retries indefinitely)
// We suppress successful (2xx/3xx) traffic on these to reduce production
// 500 logs/sec cap, while keeping all 4xx/5xx errors fully logged.
// OPTIONS preflights (CORS) are also silenced — they carry no useful payload.
const NOISY_PATHS = ["/prices", "/socket.io"];
app.use(
  pinoHttp({
    logger,
    autoLogging: {
      ignore: (req) =>
        req.url === "/health" ||
        req.method === "OPTIONS" ||
        NOISY_PATHS.some((p) => req.url?.startsWith(p)),
    },
    // For the noisy routes, only log warn/error-level (4xx/5xx); suppress 2xx/3xx.
    customLogLevel: (req, res, err) => {
      if (err) return "error";
      if (res.statusCode >= 500) return "error";
      if (res.statusCode >= 400) return "warn";
      // Silence successful responses on high-frequency routes
      if (
        req.method === "OPTIONS" ||
        NOISY_PATHS.some((p) => req.url?.startsWith(p))
      ) {
        return "silent";
      }
      return "info";
    },
  })
);

// ── CORS (for dev and socket.io) ──────────────────────────────────────────────
const allowedOrigins = new Set([
  config.FRONTEND_URL,
  ...(config.CORS_EXTRA_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean),
]);

app.use(
  cors({
    origin: (origin, cb) => {
      // Allow server-to-server (no origin header) and any listed origin
      if (!origin || allowedOrigins.has(origin)) return cb(null, true);
      cb(new Error(`CORS: origin ${origin} not allowed`));
    },
    // No cookies are used for auth anymore, so credentials aren't required.
    // Kept harmless-false; auth travels in the Authorization header.
    credentials: false,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

// ── Body parsing ──────────────────────────────────────────────────────────────
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

// ── Public backend root ───────────────────────────────────────────────────────
app.get("/", (_req: Request, res: Response) => {
  res.status(200).type("text/plain").send("Skygolds Backend Running Successfully");
});

// ── Auth (Bearer token → req.session) ─────────────────────────────────────────
// Replaces cookie sessions: reads the Authorization header, verifies the JWT and
// populates req.session. Header-based auth works across different frontend/backend
// domains (the old SameSite=None cookie was dropped as a third-party cookie).
// No CSRF layer is needed — an attacker cannot set the Authorization header
// cross-site, and no auth cookie is sent automatically by the browser.
app.use(attachAuth);

// ── Maintenance kill-switch ───────────────────────────────────────────────────
// Runs after auth (needs req.session.role).  Admins and /auth,/public,/health
// are exempt (see middleware/maintenance.ts).
app.use(maintenanceGuard);

// ── Health check (no auth) ────────────────────────────────────────────────────
app.get("/health", (_req: Request, res: Response) => {
  res.json({ ok: true, ts: new Date().toISOString() });
});
app.get("/health/ready", async (_req: Request, res: Response) => {
  try {
    await pool.query("SELECT 1");
    res.status(200).json({ ok: true, database: "ready" });
  } catch {
    res.status(503).json({ ok: false, database: "unavailable" });
  }
});
// ── API routes ────────────────────────────────────────────────────────────────
app.use("/", routes);

// ── 404 & error handler ───────────────────────────────────────────────────────
app.use(notFound);
app.use(errorHandler);

// ── Socket.io ─────────────────────────────────────────────────────────────────
// Sockets authenticate via a Bearer token in the handshake (see socket.ts) and
// share the same CORS allowlist as the HTTP API.
const io = createSocketServer(httpServer, allowedOrigins);

// ── Start ─────────────────────────────────────────────────────────────────────
const PORT = config.PORT;

httpServer.listen(PORT, () => {
  logger.info(`🚀  Backend listening on http://localhost:${PORT}  [${config.NODE_ENV}]`);
  // Start price polling after server is ready
  // Retry until it starts, so a database that is not ready at boot does not
  // leave prices dead until the next restart.
  const startPrices = () => {
    startPriceService(io).catch((err) => {
      logger.error({ err }, "price service failed to start — retrying in 30s");
      setTimeout(startPrices, 30_000).unref();
    });
  };
  startPrices();
  // Prime the maintenance flag from settings (fails open to OFF), then keep it
  // in sync with the DB so an out-of-band toggle (CLI escape hatch / direct DB
  // edit) takes effect on the running server without a restart.
  refreshMaintenanceFlag();
  startMaintenanceAutoRefresh();
});

// Graceful shutdown
process.on("SIGTERM", () => {
  logger.info("SIGTERM received, closing server…");
  stopPriceService();
  httpServer.close(() => {
    pool.end(() => {
      logger.info("DB pool closed. Bye.");
      process.exit(0);
    });
  });
});

export { httpServer };
