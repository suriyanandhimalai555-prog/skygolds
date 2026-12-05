import argon2 from "argon2";
import { tx } from "../../db/tx";
import {
  findUserByEmail,
  findUserByUsername,
  findUserByPhone,
  findUserByReferralCode,
  lockAndCheckPhoneTaken,
  updateUserProfile,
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
import { normalizePhone, parseLoginIdentifier, USERNAME_RE } from "../../lib/phone";

/** Postgres unique-violation on a given constraint/index. */
function isUniqueViolation(err: unknown, constraint: string): boolean {
  const e = err as { code?: string; constraint?: string };
  return e?.code === "23505" && e?.constraint === constraint;
}

/**
 * Resolve a login identifier (username or mobile number) to an account.
 * Email addresses are deliberately not accepted.
 */
export async function findUserByLoginIdentifier(raw: string): Promise<UserRow | null> {
  const id = parseLoginIdentifier(raw);
  if (!id) return null;
  return id.kind === "username" ? findUserByUsername(id.value) : findUserByPhone(id.value);
}

const MAX_FAILED_LOGINS = 10;
const LOCKOUT_WINDOW_MINUTES = 30;
const INVALID_LOGIN_MESSAGE = "Invalid username / mobile number or password";

// ── Register ───────────────────────────────────────────────────────────────────

export interface RegisterInput {
  /** Optional contact address — never a login identifier. */
  email?: string;
  username: string;
  password: string;
  full_name: string;
  phone: string;
  referral_code?: string; // sponsor's code — required unless the setting is off
}

export async function registerUser(input: RegisterInput): Promise<UserRow> {
  // Check registration is open
  const regOpen = await getSettingBool("general.registration_open", true);
  if (!regOpen) {
    throw new AppError(403, "REGISTRATION_CLOSED", "New registrations are currently closed");
  }

  const username = input.username.trim().toLowerCase();
  if (!USERNAME_RE.test(username)) {
    throw new AppError(
      400,
      "INVALID_USERNAME",
      "Username must start with a letter and be 3–30 letters, numbers, dots or underscores"
    );
  }
  const phone = normalizePhone(input.phone);
  if (!phone) {
    throw new AppError(400, "INVALID_PHONE", "Enter a valid mobile number");
  }

  // A sponsor's referral code is required to join (admin can switch this off).
  const referralRequired = await getSettingBool("general.referral_code_required", true);
  if (referralRequired && !input.referral_code) {
    throw new AppError(400, "REFERRAL_CODE_REQUIRED", "A referral code is required to join");
  }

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
  const email = input.email?.trim() || null;
  if (email && (await findUserByEmail(email))) {
    throw new AppError(409, "EMAIL_EXISTS", "An account with this email already exists");
  }
  if (await findUserByUsername(username)) {
    throw new AppError(409, "USERNAME_EXISTS", "This username is already taken");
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

  try {
    return await tx(async (client) => {
      // A mobile number is a login identifier, so it must belong to one account.
      if (await lockAndCheckPhoneTaken(client, phone)) {
        throw new AppError(409, "PHONE_EXISTS", "An account with this mobile number already exists");
      }

      const user = await createUser(client, {
        email,
        username,
        password_hash,
        role: "user",
        full_name: input.full_name,
        phone,
        referral_code: myCode,
        parent_id: parentId,
      });

      await initWalletBalance(client, user.id);
      await initHoldings(client, user.id);

      return user;
    });
  } catch (err) {
    // Lost a race with a concurrent sign-up for the same username / email.
    if (isUniqueViolation(err, "idx_users_username")) {
      throw new AppError(409, "USERNAME_EXISTS", "This username is already taken");
    }
    if (isUniqueViolation(err, "users_email_key")) {
      throw new AppError(409, "EMAIL_EXISTS", "An account with this email already exists");
    }
    throw err;
  }
}

// ── Profile ────────────────────────────────────────────────────────────────────

/** Update the caller's own address / mobile number. */
export async function updateOwnProfile(
  userId: string,
  data: { address?: string | null; phone?: string | null }
): Promise<void> {
  let phone = data.phone;
  if (typeof phone === "string") {
    const normalized = normalizePhone(phone);
    if (!normalized) {
      throw new AppError(400, "INVALID_PHONE", "Enter a valid mobile number");
    }
    phone = normalized;
  }

  await tx(async (client) => {
    if (typeof phone === "string" && (await lockAndCheckPhoneTaken(client, phone, userId))) {
      throw new AppError(409, "PHONE_EXISTS", "An account with this mobile number already exists");
    }
    await updateUserProfile(client, userId, { address: data.address, phone });
  });
}

// ── Login ──────────────────────────────────────────────────────────────────────

export interface LoginInput {
  /** Username or mobile number — never an email address. */
  identifier: string;
  password: string;
  ip?: string;
  userAgent?: string;
}

export interface LoginResult {
  user: UserRow;
}

export async function loginUser(input: LoginInput): Promise<LoginResult> {
  const user = await findUserByLoginIdentifier(input.identifier);

  // Lockout key: one stable key per account when the identifier matched (so
  // attempts by username and by mobile number count together), otherwise the
  // identifier as typed.
  const lockKey = user
    ? user.email ?? `user:${user.id}`
    : input.identifier.trim().toLowerCase();

  // Check lockout before attempting password verification
  const failedCount = await countRecentFailedLogins(lockKey, LOCKOUT_WINDOW_MINUTES);
  if (failedCount >= MAX_FAILED_LOGINS) {
    throw new AppError(
      429,
      "ACCOUNT_LOCKED",
      `Too many failed attempts. Try again in ${LOCKOUT_WINDOW_MINUTES} minutes.`
    );
  }

  if (!user || user.deleted_at) {
    // Record failed attempt (don't reveal whether the user exists)
    await recordLoginEvent({ email: lockKey, success: false, ip: input.ip, userAgent: input.userAgent });
    throw new AppError(401, "INVALID_CREDENTIALS", INVALID_LOGIN_MESSAGE);
  }

  if (!user.is_active) {
    await recordLoginEvent({ userId: user.id, email: lockKey, success: false, ip: input.ip, userAgent: input.userAgent });
    throw new AppError(403, "ACCOUNT_DEACTIVATED", "Your account has been deactivated");
  }

  const valid = await argon2.verify(user.password_hash, input.password);
  if (!valid) {
    await recordLoginEvent({ userId: user.id, email: lockKey, success: false, ip: input.ip, userAgent: input.userAgent });
    throw new AppError(401, "INVALID_CREDENTIALS", INVALID_LOGIN_MESSAGE);
  }

  await recordLoginEvent({ userId: user.id, email: lockKey, success: true, ip: input.ip, userAgent: input.userAgent });
  await touchLastLogin(user.id);

  return { user };
}

// ── Create root/admin user (seed script only) ──────────────────────────────────

export async function createSystemUser(data: {
  email: string;
  username: string;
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
      username: data.username.toLowerCase(),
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
