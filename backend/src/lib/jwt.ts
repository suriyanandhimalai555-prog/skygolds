import jwt from "jsonwebtoken";
import { config } from "../config/env";
import { Role } from "../types";

// The authenticated identity carried by the Bearer token. Kept intentionally
// small — just what requireAuth/requireRole and the routes read off req.session.
export interface AuthTokenPayload {
  userId: string;
  role: Role;
  /** Null when the member registered without an email address. */
  email: string | null;
}

// 1 day bounds the exposure window of a stolen token. Auth is stateless, so
// there is no server-side revocation before expiry (see CLAUDE.md / plan notes).
const TOKEN_TTL = "1d";

export function signAuthToken(payload: AuthTokenPayload): string {
  return jwt.sign(payload, config.JWT_SECRET, { expiresIn: TOKEN_TTL });
}

/** Verify and decode a Bearer token. Throws if invalid/expired. */
export function verifyAuthToken(token: string): AuthTokenPayload {
  const decoded = jwt.verify(token, config.JWT_SECRET) as jwt.JwtPayload;
  return {
    userId: decoded.userId as string,
    role: decoded.role as Role,
    email: (decoded.email as string | null | undefined) ?? null,
  };
}
