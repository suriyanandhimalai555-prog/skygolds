/**
 * Shared types — duplicated from backend/src/types/index.ts.
 * Keep in sync manually.
 */

export type Role = "user" | "verifier" | "super_admin";
export type Metal = "gold" | "silver" | "platinum" | "usdt";
export type DepositStatus = "pending" | "approved" | "rejected" | "cancelled" | "reversed";
export type WithdrawalStatus = "pending" | "approved" | "rejected" | "paid" | "cancelled";
export type CommissionStatus = "earned" | "paid" | "reversed";
export type Direction = "credit" | "debit";

export interface User {
  id: string;
  email: string;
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

export interface SessionUser {
  userId: string;
  role: Role;
  email: string;
}

export interface PriceSnapshot {
  metal: Metal;
  inr_per_gram_raw: string;
  buy_price: string;
  sell_price: string;
  fetched_at: string;
  source: string;
  is_stale: boolean;
}

export interface PriceBroadcast {
  gold: PriceSnapshot | null;
  silver: PriceSnapshot | null;
  platinum: PriceSnapshot | null;
  usdt: PriceSnapshot | null;
  broadcast_at: string;
}

export interface HoldingRow {
  user_id: string;
  metal: Metal;
  grams: string;
  invested_inr: string;
}

// ── Wallet / ledger ──────────────────────────────────────────────────────────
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

export interface WalletSummary {
  balance_inr: string;
  total_in_inr: string;
  total_out_inr: string;
  earnings_inr: string;
  holdings: Pick<HoldingRow, "metal" | "grams" | "invested_inr">[];
}

export interface DepositRow {
  id: string;
  user_id: string;
  metal: Metal;
  amount_inr: string;
  status: DepositStatus;
  locked_rate: string | null;
  grams_credited: string | null;
  utr: string;
  rejection_reason: string | null;
  submitted_at: string;
  credited_at: string | null;
  rejected_at: string | null;
  proof_file_id?: string | null;
  screenshot_uploaded_at?: string | null;
}

/** GET /deposits/:id — includes the member's own presigned proof URL. */
export type UserDepositDetail = DepositRow & {
  proof_url?: string | null;
  has_proof?: boolean;
};

// ── Withdrawals ──────────────────────────────────────────────────────────────
export interface WithdrawalRow {
  id: string;
  user_id: string;
  kind: "inr_wallet" | "sell_back";
  metal: Metal | null;
  grams: string | null;
  sell_rate: string | null;
  amount_inr: string | null;
  status: WithdrawalStatus;
  rejection_reason: string | null;
  payout_ref: string | null;
  requested_at: string;
  approved_at: string | null;
  paid_at: string | null;
  rejected_at: string | null;
}

export interface SellPriceInfo {
  sell_price: string;
  is_stale: boolean;
  max_sellable_inr: string;
}

export interface WithdrawalConfig {
  min_amount_inr: string;
  processing_notes: string;
  wallet_balance_inr: string;
  kyc_verified: boolean;
  holdings: { metal: Metal; grams: string }[];
  sell_prices: {
    gold: SellPriceInfo | null;
    silver: SellPriceInfo | null;
    platinum: SellPriceInfo | null;
    usdt: SellPriceInfo | null;
  };
}

export interface AdminWithdrawalRow extends WithdrawalRow {
  user_full_name: string;
  user_email: string;
}

// ── Deposit config (from GET /deposits/config) ─────────────────────────────────
export interface UpiPaymentDetail {
  id: string;
  name: string;
}

export interface BankTransferDetail {
  bank_name: string;
  account_number: string;
  ifsc: string;
  account_name: string;
}

export type PaymentDetails = {
  upi?: UpiPaymentDetail;
  bank_transfer?: BankTransferDetail;
  [key: string]: unknown;
};

export interface DepositConfig {
  limits: {
    gold: { min_inr: string; max_inr: string };
    silver: { min_inr: string; max_inr: string };
    platinum: { min_inr: string; max_inr: string };
    usdt: { min_inr: string; max_inr: string };
  };
  payment_methods: string[];
  payment_details: PaymentDetails;
  prices: {
    gold: { buy_price: string; is_stale: boolean } | null;
    silver: { buy_price: string; is_stale: boolean } | null;
    platinum: { buy_price: string; is_stale: boolean } | null;
    usdt: { buy_price: string; is_stale: boolean } | null;
  };
}

export interface AdminDepositRow extends DepositRow {
  user_full_name: string;
  user_email: string;
  proof_stored_name: string | null;
  proof_mime_type: string | null;
  proof_url?: string | null;
}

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

export interface PageMeta {
  limit: number;
  offset: number;
  total: number;
}

export interface PagedResponse<T> {
  data: T[];
  page: PageMeta;
}

// ── Referrals ────────────────────────────────────────────────────────────────
export interface ReferralSummary {
  referral_code: string;
  direct_count: number;
  downline_count: number;
  earnings_inr: string;
  earnings_grams: { metal: Metal; grams: string }[];
}

export interface DownlineNode {
  id: string;
  full_name: string;
  referral_code: string;
  is_active: boolean;
  created_at: string;
  child_count: number;
}

export interface CommissionRow {
  id: string;
  level: number;
  basis: "amount_inr" | "grams";
  amount_inr: string | null;
  grams: string | null;
  payout_form: "inr_wallet" | "metal_grams";
  status: string;
  earned_at: string;
  source_name: string;
  metal: Metal;
}

// ── Admin referral rules ───────────────────────────────────────────────────────
export interface AdminRuleLevel {
  id: string;
  rule_id: string;
  level: number;
  percentage: string;
  enabled: boolean;
}

export interface AdminReferralRule {
  id: string;
  name: string;
  mode: "unilevel" | "binary";
  commission_basis: "amount_inr" | "grams";
  payout_form: "inr_wallet" | "metal_grams";
  min_deposit_to_qualify: string;
  qualifying_purchases: "first_only" | "every";
  max_depth: number;
  sponsor_min_own_purchase: string;
  inactive_ancestor_behavior: "skip" | "roll_up";
  cap_per_deposit: string | null;
  cap_daily: string | null;
  cap_weekly: string | null;
  cap_monthly: string | null;
  effective_from: string;
  effective_to: string | null;
  is_active: boolean;
  levels: AdminRuleLevel[];
}

export interface CreateRulePayload {
  name: string;
  mode: "unilevel" | "binary";
  commission_basis: "amount_inr" | "grams";
  payout_form: "inr_wallet" | "metal_grams";
  min_deposit_to_qualify: string;
  qualifying_purchases: "first_only" | "every";
  max_depth: number;
  sponsor_min_own_purchase: string;
  inactive_ancestor_behavior: "skip" | "roll_up";
  cap_per_deposit: string | null;
  cap_daily: string | null;
  cap_weekly: string | null;
  cap_monthly: string | null;
  effective_from: string;
  levels: { level: number; percentage: string }[];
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

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

// ── Admin user detail ──────────────────────────────────────────────────────────
export interface AdminUserDetail extends User {
  holdings: HoldingRow[];
  wallet_balance: string | null;
  sponsor: { full_name: string; referral_code: string } | null;
}

// ── KYC ───────────────────────────────────────────────────────────────────────
export type KycStatus = "pending" | "approved" | "rejected";

export interface KycDocRow {
  id: string;
  user_id: string;
  full_name: string;
  email: string;
  doc_type: string;
  status: KycStatus;
  review_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  original_name: string;
  stored_name: string;
  mime: string;
  created_at: string;
  file_url?: string | null;
}

// ── Audit logs ─────────────────────────────────────────────────────────────────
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

export interface AuditMeta {
  actions: string[];
  entity_types: string[];
}

// ── Reports ────────────────────────────────────────────────────────────────────
// Money/grams fields arrive as strings; format via lib/money.ts only.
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

// ── Notifications (mirrors backend/src/types) ───────────────────────────────
export type NotificationType =
  | "deposit_approved"
  | "deposit_rejected"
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

export interface NotificationsResponse extends PagedResponse<NotificationRow> {
  unread_count: number;
}
