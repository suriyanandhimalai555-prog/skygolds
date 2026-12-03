/**
 * Shared password validation schema.
 * Used by registration, admin-assisted password reset, and any future flows
 * that create or change passwords. Single definition — never duplicated.
 */
import { z } from "zod";

export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
  .regex(/[a-z]/, "Password must contain at least one lowercase letter")
  .regex(/\d/, "Password must contain at least one digit");
