/**
 * Shared types — duplicated in frontend/src/types/index.ts.
 * Keep in sync manually; no workspace magic.
 */

export type Role = "user" | "verifier" | "super_admin";
/**
 * Assets a member can hold. `diamond` is priced by the admin (INR per carat)
 * rather than a market feed. Platinum was retired; old rows may still carry it.
 */
export type Metal = "gold" | "silver" | "usdt" | "diamond";
export type DepositKind = "topup" | "purchase";
export type PurchaseProduct = "gold_coin" | "silver_coin" | "gold_bar" | "silver_bar" | "investment";
export type DepositStatus = "pending" | "approved" | "rejected" | "cancelled" | "reversed";
export type WithdrawalStatus = "pending" | "approved" | "rejected" | "paid" | "cancelled";
export type CommissionStatus = "earned" | "paid" | "reversed";
export type Direction = "credit" | "debit";

// ── Users ──────────────────────────────────────────────────────────────────────
export interface User {
  id: string;
  /** Optional contact address — not a login identifier. */
  email: string | null;
  /** Login name. Null only for legacy rows created outside registration. */
  username: string | null;
  role: Role;
  full_name: string;
  phone: string | null;
  address: string | null;
  referral_code: string;
  parent_id: string | null;
  is_active: boolean;
  last_login_at: string | null;
  email_verified_at: string | null;
  kyc_verified_at: string | null;
  created_at: string;
}

export interface UserRow extends User {
  password_hash: string;
  commission_override: Record<string, string> | null;
  deactivated_at: string | null;
  deleted_at: string | null;
  updated_at: string;
}

// ── Auth ───────────────────────────────────────────────────────────────────────
export interface RegisterBody {
  email?: string;
  username: string;
  password: string;
  full_name: string;
  phone: string;
  referral_code: string;
}

export interface LoginBody {
  /** Username or mobile number. */
  identifier: string;
  password: string;
}

// ── Prices ─────────────────────────────────────────────────────────────────────
export interface PriceRow {
  id: string;
  metal: Metal;
  source: string;
  spot_usd_per_oz: string;
  usd_inr: string;
  inr_per_gram: string;
  fetched_at: string;
  source_timestamp: string | null;
}

export interface PriceSnapshot {
  metal: Metal;
  inr_per_gram_raw: string;     // pre-spread
  buy_price: string;             // with market_adjustment + buy_spread
  sell_price: string;            // with market_adjustment + sell_spread
  fetched_at: string;
  source: string;
  is_stale: boolean;
}

export interface PriceBroadcast {
  gold: (PriceSnapshot & { is_stale: boolean }) | null;
  silver: (PriceSnapshot & { is_stale: boolean }) | null;
  usdt: (PriceSnapshot & { is_stale: boolean }) | null;
  diamond: (PriceSnapshot & { is_stale: boolean }) | null;
  broadcast_at: string;
}

// ── Deposits ───────────────────────────────────────────────────────────────────
/**
 * One row of `deposits`. Two kinds share the table:
 *   topup    — money sent in; admin approval credits the INR wallet. No metal.
 *   purchase — instant buy paid from the wallet; created already 'approved'.
 */
export interface DepositRow {
  id: string;
  user_id: string;
  kind: DepositKind;
  /** Null for a top-up. */
  metal: Metal | null;
  product: PurchaseProduct | null;
  /** Coins / bars: number of pieces and the weight of each, in grams. */
  quantity: number | null;
  unit_weight: string | null;
  /** Purchases: sell-back is blocked until this moment. */
  locked_until: string | null;
  amount_inr: string;
  status: DepositStatus;
  locked_rate: string | null;
  grams_credited: string | null;
  price_id: string | null;
  /** Bank / UPI reference. Null for a purchase. */
  utr: string | null;
  proof_file_id: string | null;
  rejection_reason: string | null;
  reviewed_by: string | null;
  submitted_at: string;
  screenshot_uploaded_at: string | null;
  rate_locked_at: string | null;
  reviewed_at: string | null;
  credited_at: string | null;
  rejected_at: string | null;
  reversed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface WithdrawalRow {
  id: string;
  user_id: string;
  kind: "inr_wallet" | "sell_back";
  metal: Metal | null;
  amount_inr: string | null;
  grams: string | null;
  sell_rate: string | null;
  status: WithdrawalStatus;
  rejection_reason: string | null;
  reviewed_by: string | null;
  payout_ref: string | null;
  requested_at: string;
  approved_at: string | null;
  paid_at: string | null;
  rejected_at: string | null;
  created_at: string;
  updated_at: string;
}

// ── Ledger ─────────────────────────────────────────────────────────────────────
export interface WalletLedgerRow {
  id: string;
  user_id: string;
  entry_type: string;
  direction: Direction;
  amount_inr: string;
  balance_after: string;
  ref_type: string | null;
  ref_id: string | null;
  posted_at: string;
}

export interface MetalLedgerRow {
  id: string;
  user_id: string;
  metal: Metal;
  entry_type: string;
  direction: Direction;
  grams: string;
  balance_after: string;
  ref_type: string | null;
  ref_id: string | null;
  posted_at: string;
}

// ── Holdings ───────────────────────────────────────────────────────────────────
export interface HoldingRow {
  user_id: string;
  metal: Metal;
  grams: string;
  invested_inr: string;
}

// ── Settings ───────────────────────────────────────────────────────────────────
export interface SettingRow {
  id: string;
  key: string;
  value: unknown;
  value_type: "number" | "string" | "bool" | "json";
  grp: string;
  description: string | null;
  updated_by: string | null;
  changed_at: string | null;
}

// ── Pagination ─────────────────────────────────────────────────────────────────
export interface PageMeta {
  limit: number;
  offset: number;
  total: number;
}

export interface PagedResponse<T> {
  data: T[];
  page: PageMeta;
}

// ── Password reset ─────────────────────────────────────────────────────────────
export type PasswordResetStatus = "pending" | "resolved" | "rejected";

export interface PasswordResetRequestRow {
  id: string;
  user_id: string | null;
  email: string;
  status: PasswordResetStatus;
  note: string | null;
  requested_at: string;
  resolved_by: string | null;
  resolved_at: string | null;
  ip: string | null;
}

/** Extended row returned by admin list — includes user contact details. */
export interface AdminPasswordResetRow extends PasswordResetRequestRow {
  user_full_name: string | null;
  user_username: string | null;
  user_phone: string | null;
}

// ── Audit logs ─────────────────────────────────────────────────────────────────
/** A single audit_logs row joined with the acting user's name/email. */
export interface AuditLogRow {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  old_value: unknown | null;
  new_value: unknown | null;
  ip: string | null;
  created_at: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
}

// ── Reports ────────────────────────────────────────────────────────────────────
/** All money/grams fields are strings (NUMERIC cast to text) per the money rules. */
export interface ReportStatusBucket {
  status: string;
  count: number;
  amount_inr: string;
}
export interface ReportMetalGrams {
  metal: Metal;
  grams: string;
}
export interface ReportRoleCount {
  role: Role;
  count: number;
}
export interface ReportSummary {
  range: { from: string | null; to: string | null };
  deposits: {
    by_status: ReportStatusBucket[];
    total_count: number;
    total_amount_inr: string;
    approved_grams: ReportMetalGrams[];
  };
  withdrawals: {
    by_status: ReportStatusBucket[];
    total_count: number;
    total_amount_inr: string;
  };
  commissions: {
    count: number;
    total_amount_inr: string;
  };
  users: {
    total: number;
    active: number;
    by_role: ReportRoleCount[];
    new_signups: number;
  };
  holdings: {
    by_metal: ReportMetalGrams[];
    total_invested_inr: string;
  };
}

// ── API error ──────────────────────────────────────────────────────────────────
export interface ApiError {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

// ── Notifications ──────────────────────────────────────────────────────────────

export type NotificationType =
  | "deposit_approved"
  | "deposit_rejected"
  | "purchase_completed"
  | "commission_earned"
  | "withdrawal_approved"
  | "withdrawal_paid"
  | "withdrawal_rejected"
  | "kyc_approved"
  | "kyc_rejected";

export type NotificationRefType = "deposit" | "withdrawal" | "kyc_document";

export interface NotificationRow {
  id: string;
  user_id: string;
  type: NotificationType;
  title: string;
  body: string | null;
  ref_type: NotificationRefType | null;
  ref_id: string | null;
  read_at: string | null;
  created_at: string;
}
