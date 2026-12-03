/**
 * Login identifiers: username and mobile number.
 * Duplicated from backend/src/lib/phone.ts — keep in sync manually.
 */

/** Starts with a letter; 3–30 chars of letters, digits, "_" or ".". */
export const USERNAME_RE = /^[a-zA-Z][a-zA-Z0-9_.]{2,29}$/;

/**
 * Canonical form of a mobile number: bare digits, with the Indian country code
 * (+91 / 91) or trunk prefix (0) removed. Returns null when the input is not a
 * plausible phone number.
 */
export function normalizePhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^\+?[0-9\s\-().]+$/.test(trimmed)) return null;
  let digits = trimmed.replace(/[^0-9]/g, "");
  if (/^91[0-9]{10}$/.test(digits)) digits = digits.slice(2);
  else if (/^0[0-9]{10}$/.test(digits)) digits = digits.slice(1);
  if (digits.length < 7 || digits.length > 15) return null;
  return digits;
}

export type LoginIdentifier =
  | { kind: "username"; value: string }
  | { kind: "phone"; value: string };

/**
 * Classify what the user typed at login. Usernames always start with a letter
 * and phone numbers never do, so the two cannot be confused. An email address
 * is neither — it resolves to null.
 */
export function parseLoginIdentifier(raw: string): LoginIdentifier | null {
  const value = raw.trim();
  if (USERNAME_RE.test(value)) return { kind: "username", value: value.toLowerCase() };
  const phone = normalizePhone(value);
  return phone ? { kind: "phone", value: phone } : null;
}
