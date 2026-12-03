/**
 * time.ts — All timestamps stored in UTC. The API returns ISO 8601 strings.
 * The UI formats them to IST. The backend only ever uses the database clock
 * (now()), never the Node process clock for business events.
 */

/** Return the current UTC timestamp as an ISO 8601 string (for display/logging). */
export function nowISO(): string {
  return new Date().toISOString();
}

/** Return true if a date is older than `minutes` minutes from now. */
export function isOlderThanMinutes(date: Date, minutes: number): boolean {
  const ageMs = Date.now() - date.getTime();
  return ageMs > minutes * 60 * 1_000;
}

/** Add minutes to a date, return a new Date. */
export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60 * 1_000);
}
