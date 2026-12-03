import { Router, Request, Response } from "express";
import { z } from "zod";
import { loginUser, registerUser } from "../services/auth/authService";
import { requestPasswordReset } from "../services/auth/passwordResetService";
import { loginRateLimit, registerRateLimit, forgotPasswordRateLimit } from "../middleware/rateLimiter";
import { requireAuth } from "../middleware/auth";
import { passwordSchema } from "../services/auth/passwordPolicy";
import { signAuthToken } from "../lib/jwt";

const router = Router();

// ── POST /auth/register ───────────────────────────────────────────────────────
const registerSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: passwordSchema,
  full_name: z.string().min(2, "Name must be at least 2 characters").max(100),
  phone: z.string().regex(/^\+?[0-9]{7,15}$/).optional(),
  referral_code: z.string().optional(),
});

router.post("/register", registerRateLimit, async (req: Request, res: Response) => {
  const body = registerSchema.parse(req.body);
  const user = await registerUser({
    email: body.email,
    password: body.password,
    full_name: body.full_name,
    phone: body.phone,
    referral_code: body.referral_code,
  });

  // Auto-login after registration: issue a Bearer token the client stores.
  const token = signAuthToken({ userId: user.id, role: user.role, email: user.email });

  res.status(201).json({
    token,
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      full_name: user.full_name,
      referral_code: user.referral_code,
    },
  });
});

// ── POST /auth/login ──────────────────────────────────────────────────────────
const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1, "Password is required"),
});

router.post("/login", loginRateLimit, async (req: Request, res: Response) => {
  const body = loginSchema.parse(req.body);
  const { user } = await loginUser({
    email: body.email,
    password: body.password,
    ip: req.ip,
    userAgent: req.get("user-agent"),
  });

  const token = signAuthToken({ userId: user.id, role: user.role, email: user.email });

  res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      full_name: user.full_name,
      referral_code: user.referral_code,
    },
  });
});

// ── POST /auth/logout ─────────────────────────────────────────────────────────
// Stateless: the client discards its Bearer token. There is no server-side
// session to destroy. (A token stays valid until it expires — see plan notes.)
router.post("/logout", (_req: Request, res: Response) => {
  res.json({ ok: true });
});

// ── GET /auth/me — quick session check ───────────────────────────────────────
router.get("/me", requireAuth, (req: Request, res: Response) => {
  res.json({
    userId: req.session.userId,
    role: req.session.role,
    email: req.session.email,
  });
});

// ── POST /auth/forgot-password ─────────────────────────────────────────────────
// Always returns { ok: true } — never reveals whether the email is registered.
const forgotPasswordSchema = z.object({
  email: z.string().email("Invalid email address"),
  note: z.string().max(500).optional(),
});

router.post("/forgot-password", forgotPasswordRateLimit, async (req: Request, res: Response) => {
  const body = forgotPasswordSchema.parse(req.body);
  await requestPasswordReset({
    email: body.email,
    note: body.note,
    ip: req.ip,
  });
  res.json({ ok: true });
});

export default router;
