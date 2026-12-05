/**
 * Shared types — duplicated from backend/src/types/index.ts.
 * Keep in sync manually.
 */

export type Role = "user" | "verifier" | "super_admin";
/**
 * Assets a member can hold. `diamond` is priced by the admin (INR per carat).
 * Platinum was retired; it is no longer offered.
 */
export type Metal = "gold" | "silver" | "usdt" | "diamond";
export type DepositKind = "topup" | "purchase";
export type PurchaseProduct = "gold_coin" | "silver_coin" | "gold_bar" | "silver_bar" | "investment";
export type DepositStatus = "pending" | "approved" | "rejected" | "cancelled" | "reversed";
export type WithdrawalStatus = "pending" | "approved" | "rejected" | "paid" | "cancelled";
export type CommissionStatus = "earned" | "paid" | "reversed";
export type Direction = "credit" | "debit";

export interface User {
  id: string;
  /** Optional contact address — not used to log in. */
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

export interface SessionUser {
  userId: string;
  role: Role;
  email: string | null;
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
  usdt: PriceSnapshot | null;
  /** Admin-set price per carat; null until a buy price is configured. */
  diamond: PriceSnapshot | null;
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

/**
 * One row of deposits. `topup` = money added to the wallet (admin-approved);
 * `purchase` = an instant buy paid from the wallet.
 */
export interface DepositRow {
  id: string;
  user_id: string;
  kind: DepositKind;
  /** Null for a wallet top-up. */
  metal: Metal | null;
  product: PurchaseProduct | null;
  quantity: number | null;
  unit_weight: string | null;
  /** Purchases: cannot be sold back before this time. */
  locked_until: string | null;
  amount_inr: string;
  status: DepositStatus;
  locked_rate: string | null;
  grams_credited: string | null;
  utr: string | null;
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
  /** Units still in their lock-in period — not sellable yet. */
  locked_units: string;
  next_unlock_at: string | null;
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
    usdt: SellPriceInfo | null;
    diamond: SellPriceInfo | null;
  };
}

export interface AdminWithdrawalRow extends WithdrawalRow {
  user_full_name: string;
  /** Email if the member gave one, otherwise their username or mobile. */
  user_email: string | null;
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

/** GET /deposits/config — what the Add Money form needs. */
export interface DepositConfig {
  limits: { min_inr: string; max_inr: string };
  payment_methods: string[];
  payment_details: PaymentDetails;
}

// ── Purchases (from GET /purchases/config) ───────────────────────────────────
export type PieceProduct = Exclude<PurchaseProduct, "investment">;

export interface PurchaseConfig {
  wallet_balance_inr: string;
  lock_in_days: number;
  max_quantity: number;
  /** Buy page: fixed-weight coins and bars; weights are in grams. */
  products: { product: PieceProduct; metal: Metal; weights: string[] }[];
  /** Invest page: assets bought by rupee amount. */
  investments: { metal: Metal; min_inr: string; max_inr: string; vip: boolean }[];
  prices: Record<Metal, { buy_price: string; is_stale: boolean } | null>;
  holdings: { metal: Metal; units: string; locked_units: string; next_unlock_at: string | null }[];
}

export interface AdminDepositRow extends DepositRow {
  user_full_name: string;
  /** Email if the member gave one, otherwise their username or mobile. */
  user_email: string | null;
  user_username: string | null;
  user_phone: string | null;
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
