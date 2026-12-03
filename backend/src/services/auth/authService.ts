import argon2 from "argon2";
import { tx } from "../../db/tx";
import {
  findUserByEmail,
  findUserByReferralCode,
  createUser,
  initWalletBalance,
  initHoldings,
  touchLastLogin,
  countRecentFailedLogins,
  recordLoginEvent,
} from "../../queries/users";
import { getSettingBool } from "../../queries/settings";
import { generateReferralCode } from "../../lib/hash";
import { AppError } from "../../middleware/errorHandler";
import { Role, UserRow } from "../../types";

const MAX_FAILED_LOGINS = 10;
const LOCKOUT_WINDOW_MINUTES = 30;

// ── Register ───────────────────────────────────────────────────────────────────

export interface RegisterInput {
  email: string;
  password: string;
  full_name: string;
  phone?: string;
  referral_code?: string; // sponsor's code — optional
}

export async function registerUser(input: RegisterInput): Promise<UserRow> {
  // Check registration is open
  const regOpen = await getSettingBool("general.registration_open", true);
  if (!regOpen) {
    throw new AppError(403, "REGISTRATION_CLOSED", "New registrations are currently closed");
  }

  // Validate sponsor if a code was provided
  let parentId: string | null = null;
  if (input.referral_code) {
    const sponsor = await findUserByReferralCode(input.referral_code);
    if (!sponsor) {
      throw new AppError(400, "INVALID_REFERRAL_CODE", "Invalid referral code");
    }
    if (!sponsor.is_active) {
      throw new AppError(400, "INACTIVE_SPONSOR", "The referred sponsor account is inactive");
    }
    parentId = sponsor.id;
  }

  // Check email uniqueness (the DB constraint will also catch this, but give a nicer error)
  const existing = await findUserByEmail(input.email);
  if (existing) {
    throw new AppError(409, "EMAIL_EXISTS", "An account with this email already exists");
  }

  const password_hash = await argon2.hash(input.password, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 4,
  });

  // Generate a unique referral code for this new user
  let myCode: string;
  let attempts = 0;
  do {
    myCode = generateReferralCode(8);
    const collision = await findUserByReferralCode(myCode);
    if (!collision) break;
    attempts++;
  } while (attempts < 10);

  return tx(async (client) => {
    const user = await createUser(client, {
      email: input.email,
      password_hash,
      role: "user",
      full_name: input.full_name,
      phone: input.phone,
      referral_code: myCode,
      parent_id: parentId,
    });

    await initWalletBalance(client, user.id);
    await initHoldings(client, user.id);

    return user;
  });
}

// ── Login ──────────────────────────────────────────────────────────────────────

export interface LoginInput {
  email: string;
  password: string;
  ip?: string;
  userAgent?: string;
}

export interface LoginResult {
  user: UserRow;
}

export async function loginUser(input: LoginInput): Promise<LoginResult> {
  const user = await findUserByEmail(input.email);

  // Check lockout before attempting password verification
  const failedCount = await countRecentFailedLogins(input.email, LOCKOUT_WINDOW_MINUTES);
  if (failedCount >= MAX_FAILED_LOGINS) {
    throw new AppError(
      429,
      "ACCOUNT_LOCKED",
      `Too many failed attempts. Try again in ${LOCKOUT_WINDOW_MINUTES} minutes.`
    );
  }

  if (!user || user.deleted_at) {
    // Record failed attempt (don't reveal whether the user exists)
    await recordLoginEvent({ email: input.email, success: false, ip: input.ip, userAgent: input.userAgent });
    throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
  }

  if (!user.is_active) {
    await recordLoginEvent({ userId: user.id, email: input.email, success: false, ip: input.ip, userAgent: input.userAgent });
    throw new AppError(403, "ACCOUNT_DEACTIVATED", "Your account has been deactivated");
  }

  const valid = await argon2.verify(user.password_hash, input.password);
  if (!valid) {
    await recordLoginEvent({ userId: user.id, email: input.email, success: false, ip: input.ip, userAgent: input.userAgent });
    throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
  }

  await recordLoginEvent({ userId: user.id, email: user.email, success: true, ip: input.ip, userAgent: input.userAgent });
  await touchLastLogin(user.id);

  return { user };
}

// ── Create root/admin user (seed script only) ──────────────────────────────────

export async function createSystemUser(data: {
  email: string;
  password: string;
  role: Role;
  full_name: string;
  referral_code: string;
}): Promise<UserRow> {
  const existing = await findUserByEmail(data.email);
  if (existing) return existing;

  const password_hash = await argon2.hash(data.password, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 4,
  });

  return tx(async (client) => {
    const user = await createUser(client, {
      email: data.email,
      password_hash,
      role: data.role,
      full_name: data.full_name,
      referral_code: data.referral_code,
      parent_id: null,
    });
    await initWalletBalance(client, user.id);
    await initHoldings(client, user.id);
    return user;
  });
}
