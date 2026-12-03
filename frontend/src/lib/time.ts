/**
 * Frontend time helpers.
 * All timestamps from the API are UTC ISO 8601.
 * Display them in IST (Asia/Kolkata, UTC+5:30).
 */
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import relativeTime from "dayjs/plugin/relativeTime";

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(relativeTime);

const IST = "Asia/Kolkata";

/** Format a UTC timestamp as "29 Sep 2026, 4:25 PM IST" */
export function formatDateTime(utcStr: string | null | undefined): string {
  if (!utcStr) return "—";
  return dayjs.utc(utcStr).tz(IST).format("D MMM YYYY, h:mm A");
}

/** Format a UTC timestamp as "29 Sep 2026" */
export function formatDate(utcStr: string | null | undefined): string {
  if (!utcStr) return "—";
  return dayjs.utc(utcStr).tz(IST).format("D MMM YYYY");
}

/** "2 minutes ago", "in 3 hours", etc. */
export function fromNow(utcStr: string | null | undefined): string {
  if (!utcStr) return "—";
  return dayjs.utc(utcStr).fromNow();
}

/** Return true if the UTC timestamp is older than `minutes` minutes. */
export function isStale(utcStr: string | null | undefined, minutes: number): boolean {
  if (!utcStr) return true;
  return dayjs().diff(dayjs.utc(utcStr), "minute") > minutes;
}
