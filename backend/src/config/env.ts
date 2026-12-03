import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  PORT: z.coerce.number().default(3001),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  FRONTEND_URL: z.string().default("http://localhost:5173"),
  // Comma-separated list of additional allowed CORS origins (e.g. the production
  // frontend domain when it differs from FRONTEND_URL).
  CORS_EXTRA_ORIGINS: z.string().optional(),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  CSRF_SECRET: z.string().min(32, "CSRF_SECRET must be at least 32 characters"),
  // Signing secret for the Bearer auth token (JWT). Auth is header-based (not a
  // cookie) so it survives the frontend and backend being on different domains.
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),

  // Price provider — precedence: UniRate/Hybrid → GoldAPI → deterministic fake.
  // With UNIRATE_API_KEY set: UNIRATE_PRO=true → pure UniRate (metals via its Pro
  // commodities endpoint); otherwise → Hybrid (metals via Yahoo, INR via UniRate free).
  UNIRATE_API_KEY: z.string().optional(),
  UNIRATE_PRO: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  GOLDAPI_KEY: z.string().optional(),

  // S3 file storage (used from Phase 3 onward for deposit proof + KYC uploads)
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),
  AWS_S3_BUCKET: z.string().optional(),
  AWS_REGION: z.string().default("ap-south-1"),
  AWS_ENDPOINT_URL: z.string().optional(), // override for LocalStack in dev
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error(
    "❌  Invalid environment variables:\n",
    JSON.stringify(parsed.error.flatten().fieldErrors, null, 2)
  );
  process.exit(1);
}

export const config = parsed.data;
export type Config = typeof config;
