/**
 * /withdrawals — member: two ways to cash out, plus history.
 *   • Sell metal: sell gold/silver holdings at the live sell price (hold-debit).
 *   • Withdraw INR: cash out the INR wallet balance.
 * Requesting holds the metal/INR immediately; admin then pays out.
 */
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Lock, RefreshCw, Wallet, Coins, ShieldAlert, XCircle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { ApiError } from "@/api/client";
import {
  getWithdrawalConfig,
  listWithdrawals,
  createWithdrawal,
  createSellBack,
  cancelWithdrawal,
} from "@/api/withdrawals";
import { formatINRDisplay, formatGramsShort, parseDecimal, Decimal } from "@/lib/money";
import { metalLabel, metalColor, quantityUnit, ALL_METALS } from "@/lib/metals";
import { formatDate } from "@/lib/time";
import type { WithdrawalStatus, WithdrawalRow, WithdrawalConfig, Metal } from "@/types";

const PAGE_SIZE = 20;

function StatusBadge({ status }: { status: WithdrawalStatus }) {
  if (status === "approved") {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-blue-500/15 text-blue-300 border border-blue-500/25">
        approved
      </span>
    );
  }
  const map: Record<Exclude<WithdrawalStatus, "approved">, string> = {
    pending: "badge-pending", paid: "badge-approved", rejected: "badge-rejected", cancelled: "badge-cancelled",
  };
  return <span className={map[status as Exclude<WithdrawalStatus, "approved">]}>{status}</span>;
}

function kindLabel(w: WithdrawalRow): string {
  return w.kind === "sell_back" ? `Sell ${w.metal}` : "INR wallet";
}

function FilterSelect({ label, value, onChange, children }: {
  label: string; value: string; onChange: (v: string) => void; children: ReactNode;
}) {
  return (
    <div>
      <label className="block text-xs font-medium text-muted mb-1">{label}</label>
      <select
        className="border border-hairline rounded-lg bg-surface-2 text-content px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 transition-colors"
        value={value} onChange={(e) => onChange(e.target.value)}
      >
        {children}
      </select>
    </div>
  );
}

export function WithdrawalsPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  // ?mode=inr opens the cash tab; ?metal=silver preselects the sell-back asset
  const [searchParams] = useSearchParams();
  const [mode, setMode] = useState<"sell" | "inr">(searchParams.get("mode") === "inr" ? "inr" : "sell");
  const [statusFilter, setStatusFilter] = useState<WithdrawalStatus | "">("");
  const [page, setPage] = useState(0);
  const offset = page * PAGE_SIZE;

  const { data: config } = useQuery({ queryKey: ["withdrawal-config"], queryFn: getWithdrawalConfig });
  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["withdrawals", statusFilter, offset],
    queryFn: () => listWithdrawals(PAGE_SIZE, offset, statusFilter || undefined),
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["withdrawals"] });
    void qc.invalidateQueries({ queryKey: ["withdrawal-config"] });
  };

  const cancel = useMutation({
    mutationFn: (id: string) => cancelWithdrawal(id),
    onSuccess: () => { toast({ title: "Withdrawal cancelled", variant: "success" }); invalidate(); },
    onError: (e) => toast({ title: "Cancel failed", description: e instanceof ApiError ? e.message : "Error", variant: "error" }),
  });

  const rows = data?.data ?? [];
  const total = data?.page.total ?? 0;
  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold font-display text-content">Withdrawals</h1>
          <p className="text-sm text-muted mt-0.5">{total} request{total === 1 ? "" : "s"}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />Refresh
        </Button>
      </div>

      {/* Mode toggle */}
      <div className="flex gap-1 border-b border-hairline">
        {(["sell", "inr"] as const).map((m) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            className={`px-4 py-2 text-sm font-medium -mb-px border-b-2 transition-colors ${
              mode === m ? "border-brand-500 text-content" : "border-transparent text-muted hover:text-content"
            }`}
          >
            {m === "sell" ? "Sell metal" : "Withdraw INR"}
          </button>
        ))}
      </div>

      {/* Hard KYC block — no withdrawals of any kind without verified KYC */}
      {config && !config.kyc_verified && (
        <div className="flex items-start gap-3 rounded-lg border border-yellow-500/30 p-4" style={{ background: "rgba(234,179,8,0.08)" }}>
          <ShieldAlert className="h-5 w-5 text-yellow-400 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-yellow-300">KYC verification required</p>
            <p className="text-xs text-yellow-300/80 mt-0.5">
              All withdrawals — both selling assets and cashing out your INR wallet — require completed KYC.{" "}
              <Link to="/profile" className="underline font-medium">Complete KYC on your profile</Link> to enable withdrawals.
            </p>
          </div>
        </div>
      )}

      {mode === "sell"
        ? <SellMetalCard config={config} onDone={invalidate} />
        : <InrWithdrawCard config={config} onDone={invalidate} />}

      {/* Filter */}
      <Card>
        <CardContent className="p-4 flex flex-wrap gap-3">
          <FilterSelect label="Status" value={statusFilter} onChange={(v) => { setStatusFilter(v as WithdrawalStatus | ""); setPage(0); }}>
            <option value="">All</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="paid">Paid</option>
            <option value="rejected">Rejected</option>
            <option value="cancelled">Cancelled</option>
          </FilterSelect>
        </CardContent>
      </Card>

      {/* History */}
      <Card>
        <CardContent className="p-0 overflow-x-auto">
          {isLoading ? (
            <div className="p-8 text-center text-sm text-muted">Loading…</div>
          ) : rows.length === 0 ? (
            <div className="p-10 text-center text-sm text-muted">
              {statusFilter ? `No ${statusFilter} withdrawals.` : "You haven't requested any withdrawals yet."}
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-hairline bg-surface-2/50">
                  <th className="text-left text-xs font-semibold text-muted px-4 py-3">Type</th>
                  <th className="text-right text-xs font-semibold text-muted px-4 py-3">Amount</th>
                  <th className="text-left text-xs font-semibold text-muted px-4 py-3">Status</th>
                  <th className="text-left text-xs font-semibold text-muted px-4 py-3">Requested</th>
                  <th className="text-left text-xs font-semibold text-muted px-4 py-3">Details</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {rows.map((w: WithdrawalRow) => (
                  <tr key={w.id} className="hover:bg-white/3 transition-colors">
                    <td className="px-4 py-3 capitalize text-content">{kindLabel(w)}</td>
                    <td className="px-4 py-3 text-right font-medium tabular text-content">
                      {formatINRDisplay(w.amount_inr ?? "0")}
                    </td>
                    <td className="px-4 py-3"><StatusBadge status={w.status} /></td>
                    <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">
                      {new Date(w.requested_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">
                      {w.kind === "sell_back" && w.grams && (
                        <span className="text-muted">{formatGramsShort(w.grams)} {w.metal} @ {formatINRDisplay(w.sell_rate ?? "0")}</span>
                      )}
                      {w.status === "paid" && w.payout_ref && <span className="ml-1">· Ref <span className="font-mono text-content">{w.payout_ref}</span></span>}
                      {w.status === "rejected" && w.rejection_reason && <span className="ml-1 text-red-400">{w.rejection_reason}</span>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {w.status === "pending" && (
                        <Button
                          variant="ghost" size="sm"
                          className="text-red-400 hover:bg-red-500/10"
                          loading={cancel.isPending && cancel.variables === w.id}
                          onClick={() => cancel.mutate(w.id)}
                        >
                          <XCircle className="h-3.5 w-3.5" />Cancel
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted">Page {page + 1} of {totalPages}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
              <ChevronLeft className="h-4 w-4" />Prev
            </Button>
            <Button variant="outline" size="sm" disabled={page >= totalPages - 1} onClick={() => setPage((p) => p + 1)}>
              Next<ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Sell metal ──────────────────────────────────────────────────────────────
function SellMetalCard({ config, onDone }: { config?: WithdrawalConfig; onDone: () => void }) {
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const [metal, setMetal] = useState<Metal>(
    ALL_METALS.find((m) => m === searchParams.get("metal")) ?? "gold"
  );
  const [amount, setAmount] = useState("");

  const sell = useMutation({
    mutationFn: () => createSellBack(metal, parseDecimal(amount).toFixed(2)),
    onSuccess: () => { toast({ title: "Sell request submitted", variant: "success" }); setAmount(""); onDone(); },
    onError: (e) => toast({ title: "Sell failed", description: e instanceof ApiError ? e.message : "Error", variant: "error" }),
  });

  const priceInfo = config?.sell_prices[metal] ?? null;
  const holding = config?.holdings.find((h) => h.metal === metal);
  const heldGrams = holding ? parseDecimal(holding.grams) : new Decimal(0);
  const min = config ? parseDecimal(config.min_amount_inr) : null;
  const maxSellable = priceInfo ? parseDecimal(priceInfo.max_sellable_inr) : null;
  const stale = !priceInfo || priceInfo.is_stale;

  let amountError: string | null = null;
  let gramsPreview: string | null = null;
  if (amount.trim()) {
    let amt: Decimal | null = null;
    try { amt = parseDecimal(amount); } catch { amountError = "Enter a valid amount"; }
    if (amt && priceInfo) {
      if (min && amt.lessThan(min)) amountError = `Minimum is ${formatINRDisplay(config!.min_amount_inr)}`;
      else if (maxSellable && amt.greaterThan(maxSellable)) amountError = `You can sell up to ${formatINRDisplay(priceInfo.max_sellable_inr)}`;
      else gramsPreview = amt.dividedBy(priceInfo.sell_price).toDecimalPlaces(6, Decimal.ROUND_UP).toFixed(6);
    }
  }

  return (
    <Card>
      <CardHeader><CardTitle>Sell metal for cash</CardTitle></CardHeader>
      <CardContent className="p-5 pt-3 space-y-4">
        <div className="flex flex-wrap gap-2">
          {ALL_METALS.map((m) => (
            <button
              key={m}
              onClick={() => { setMetal(m); setAmount(""); }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm capitalize transition-colors ${
                metal === m ? "border-brand-500 bg-brand-500/10 text-content" : "border-hairline text-muted hover:text-content"
              }`}
            >
              <Coins className={`h-4 w-4 ${metalColor(m)}`} />{metalLabel(m)}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
          <div>
            <p className="text-xs text-muted uppercase tracking-wide">You hold</p>
            <p className="font-semibold text-content">{formatGramsShort(heldGrams)} {quantityUnit(metal)}</p>
          </div>
          <div>
            <p className="text-xs text-muted uppercase tracking-wide">Sell price</p>
            <p className="font-semibold text-content">
              {priceInfo ? `${formatINRDisplay(priceInfo.sell_price)}/${quantityUnit(metal)}` : "—"}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted uppercase tracking-wide">Max sellable</p>
            <p className="font-semibold text-content">{maxSellable ? formatINRDisplay(priceInfo!.max_sellable_inr) : "—"}</p>
          </div>
        </div>

        {priceInfo && parseDecimal(priceInfo.locked_units).gt(0) && (
          <div className="flex items-start gap-2 text-sm rounded-lg p-3 border border-gold-500/25 bg-gold-500/10 text-gold-300">
            <Lock className="h-4 w-4 flex-shrink-0 mt-0.5" />
            <span>
              {formatGramsShort(priceInfo.locked_units)} {quantityUnit(metal)} of your {metalLabel(metal)} is in its
              lock-in period and cannot be sold yet
              {priceInfo.next_unlock_at ? ` (next unlock ${formatDate(priceInfo.next_unlock_at)})` : ""}.
            </span>
          </div>
        )}

        {stale && (
          <div className="flex items-start gap-2 text-sm rounded-lg p-3 border border-yellow-500/25 text-yellow-300" style={{ background: "rgba(234,179,8,0.08)" }}>
            <ShieldAlert className="h-4 w-4 flex-shrink-0 mt-0.5" />
            <span>Live {metal} price is unavailable right now — selling is temporarily disabled. Try again shortly.</span>
          </div>
        )}

        <div className="max-w-xs">
          <label className="block text-sm font-medium text-content mb-1.5">Cash amount (INR)</label>
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder={config ? `min ${config.min_amount_inr}` : "Amount"}
            disabled={stale || heldGrams.lessThanOrEqualTo(0)}
            className="w-full rounded-lg border border-hairline bg-surface-2 px-3 py-2 text-sm text-content focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-50"
          />
          {amountError && <p className="mt-1 text-xs text-red-400">{amountError}</p>}
          {!amountError && gramsPreview && (
            <p className="mt-1 text-xs text-muted">≈ {gramsPreview} {metal} will be sold at the locked price.</p>
          )}
        </div>

        <Button
          onClick={() => sell.mutate()}
          disabled={!amount.trim() || !!amountError || stale || sell.isPending || !config?.kyc_verified}
          loading={sell.isPending}
        >
          Sell &amp; request payout
        </Button>

        {config?.processing_notes && <p className="text-xs text-muted">{config.processing_notes}</p>}
      </CardContent>
    </Card>
  );
}

// ── Withdraw INR wallet ───────────────────────────────────────────────────────
function InrWithdrawCard({ config, onDone }: { config?: WithdrawalConfig; onDone: () => void }) {
  const { toast } = useToast();
  const [amount, setAmount] = useState("");

  const create = useMutation({
    mutationFn: () => createWithdrawal(parseDecimal(amount).toFixed(2)),
    onSuccess: () => { toast({ title: "Withdrawal requested", variant: "success" }); setAmount(""); onDone(); },
    onError: (e) => toast({ title: "Request failed", description: e instanceof ApiError ? e.message : "Error", variant: "error" }),
  });

  const balance = config ? parseDecimal(config.wallet_balance_inr) : null;
  const min = config ? parseDecimal(config.min_amount_inr) : null;

  let amountError: string | null = null;
  if (amount.trim()) {
    let amt: Decimal | null = null;
    try { amt = parseDecimal(amount); } catch { amountError = "Enter a valid amount"; }
    if (amt) {
      if (min && amt.lessThan(min)) amountError = `Minimum is ${formatINRDisplay(config!.min_amount_inr)}`;
      else if (balance && amt.greaterThan(balance)) amountError = "Exceeds your wallet balance";
    }
  }

  const kycVerified = config?.kyc_verified ?? true; // optimistic while loading

  return (
    <Card>
      <CardHeader><CardTitle>Withdraw INR wallet</CardTitle></CardHeader>
      <CardContent className="p-5 pt-3 space-y-4">
        <div className="flex items-center gap-2 text-sm">
          <Wallet className="h-4 w-4 text-muted" />
          <span className="text-muted">Available balance:</span>
          <span className="font-semibold text-content">{config ? formatINRDisplay(config.wallet_balance_inr) : "…"}</span>
        </div>

        <div className="max-w-xs">
          <label className="block text-sm font-medium text-content mb-1.5">Amount (INR)</label>
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder={config ? `min ${config.min_amount_inr}` : "Amount"}
            disabled={!kycVerified}
            className="w-full rounded-lg border border-hairline bg-surface-2 px-3 py-2 text-sm text-content focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-50"
          />
          {amountError && <p className="mt-1 text-xs text-red-400">{amountError}</p>}
        </div>

        <Button
          onClick={() => create.mutate()}
          disabled={!amount.trim() || !!amountError || create.isPending || !kycVerified}
          loading={create.isPending}
        >
          Request withdrawal
        </Button>

        {config?.processing_notes && <p className="text-xs text-muted">{config.processing_notes}</p>}
      </CardContent>
    </Card>
  );
}
