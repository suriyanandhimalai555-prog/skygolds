import { Request, Response, NextFunction } from "express";
import { Role } from "../types";
import { verifyAuthToken } from "../lib/jwt";

// The authenticated identity for a request. Populated by attachAuth from the
// Bearer token. We keep the property name `req.session` (a plain object, not the
// old express-session store) so the many existing `req.session.userId/role/email`
// read sites across routes/ and middleware/ keep working unchanged.
export interface AuthSession {
  userId?: string;
  role?: Role;
  email?: string | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      session: AuthSession;
    }
  }
}

/**
 * Reads `Authorization: Bearer <token>`, verifies it, and attaches the decoded
 * identity to `req.session`. An absent or invalid token yields an empty session
 * (requireAuth/requireRole then reject). Auth is header-based so it works across
 * different frontend/backend domains (no third-party cookie problem).
 */
export function attachAuth(req: Request, _res: Response, next: NextFunction): void {
  req.session = {};
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) {
    try {
      req.session = verifyAuthToken(header.slice("Bearer ".length));
    } catch {
      // invalid/expired token → leave req.session empty
    }
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.session.userId) {
    res.status(401).json({ error: { code: "UNAUTHORIZED", message: "Authentication required" } });
    return;
  }
  next();
}

export function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.session.userId) {
      res.status(401).json({ error: { code: "UNAUTHORIZED", message: "Authentication required" } });
      return;
    }
    if (!req.session.role || !roles.includes(req.session.role)) {
      res.status(403).json({ error: { code: "FORBIDDEN", message: "Insufficient permissions" } });
      return;
    }
    next();
  };
}
