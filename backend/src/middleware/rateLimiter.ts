import { RateLimiterMemory } from "rate-limiter-flexible";
import { Request, Response, NextFunction } from "express";

// 1000 login attempts per IP per 15 minutes (demo-generous; restore to 5 for production)
const loginByIp = new RateLimiterMemory({ points: 1000, duration: 900, keyPrefix: "login_ip" });

// 1000 registrations per IP per hour (demo-generous; restore to 3 for production)
const registerByIp = new RateLimiterMemory({ points: 1000, duration: 3600, keyPrefix: "reg_ip" });

// 1000 deposit submissions per user per hour (demo-generous; restore to 10 for production)
const depositByUser = new RateLimiterMemory({ points: 1000, duration: 3600, keyPrefix: "dep_user" });

// 1000 file uploads per user per hour (demo-generous; restore to 20 for production)
const uploadByUser = new RateLimiterMemory({ points: 1000, duration: 3600, keyPrefix: "upl_user" });

// 5000 referral-code lookups per IP per 10 minutes (demo-generous; restore to 30 for production)
const resolveReferralByIp = new RateLimiterMemory({ points: 5000, duration: 600, keyPrefix: "ref_resolve_ip" });

// 1000 forgot-password requests per IP per hour (demo-generous; restore to 5 for production)
const forgotPasswordByIp = new RateLimiterMemory({ points: 1000, duration: 3600, keyPrefix: "forgot_ip" });

function ipKey(req: Request): string {
  return (req.ip ?? req.socket.remoteAddress ?? "unknown").replace(/:/g, "_");
}

function userKey(req: Request): string {
  return req.session.userId ?? ipKey(req);
}

function limitMiddleware(
  limiter: RateLimiterMemory,
  keyFn: (req: Request) => string
) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await limiter.consume(keyFn(req));
      next();
    } catch {
      res.status(429).json({
        error: {
          code: "RATE_LIMITED",
          message: "Too many requests. Please try again later.",
        },
      });
    }
  };
}

export const loginRateLimit = limitMiddleware(loginByIp, ipKey);
export const registerRateLimit = limitMiddleware(registerByIp, ipKey);
export const depositRateLimit = limitMiddleware(depositByUser, userKey);
export const uploadRateLimit = limitMiddleware(uploadByUser, userKey);
export const resolveReferralRateLimit = limitMiddleware(resolveReferralByIp, ipKey);
export const forgotPasswordRateLimit = limitMiddleware(forgotPasswordByIp, ipKey);
