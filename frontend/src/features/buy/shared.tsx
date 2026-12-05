/**
 * Pieces shared by the Buy (coins & bars) and Invest pages.
 *
 * Money rule: the browser never sends a price or a total. Totals shown here are
 * estimates from the live price; the server prices the purchase and debits the
 * wallet when the member confirms.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, Plus, Wallet } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { ApiError } from "@/api/client";
import { createPurchase, getPurchaseConfig, listPurchases, type CreatePurchasePayload } from "@/api/purchases";
import { Decimal, formatGramsShort, formatINRDisplay, parseDecimal } from "@/lib/money";
import { metalChipClass, metalLabel, quantityUnit } from "@/lib/metals";
import { formatDate } from "@/lib/time";
import type { DepositRow, PurchaseConfig, PurchaseProduct } from "@/types";

export const PURCHASE_CONFIG_KEY = ["purchase-config"];

export function usePurchaseConfig() {
  return useQuery<PurchaseConfig>({
    queryKey: PURCHASE_CONFIG_KEY,
    queryFn: getPurchaseConfig,
    staleTime: 30_000,
  });
}

export function productLabel(product: PurchaseProduct | null): string {
  switch (product) {
    case "gold_coin":   return "Gold Coin";
    case "silver_coin": return "Silver Coin";
    case "gold_bar":    return "Gold Bar";
    case "silver_bar":  return "Silver Bar";
    default:            return "Investment";
  }
}

/** "0.5 g", "1 g", "1 kg" */
export function weightLabel(weight: string): string {
  const w = parseDecimal(weight);
  if (w.gte(1000)) return `${formatGramsShort(w.dividedBy(1000)).replace(/\.00$/, "")} kg`;
  return `${formatGramsShort(w).replace(/\.00$/, "")} g`;
}

// ── Wallet bar ────────────────────────────────────────────────────────────────

export function WalletBar({ balance }: { balance: string | undefined }) {
  return (
    <div className="card flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
      <div className="flex items-center gap-3 min-w-0">
        <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-brand-500/15 text-brand-300">
          <Wallet className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs text-muted">Wallet balance</p>
          <p className="text-xl font-semibold tabular text-content break-all">
            {balance === undefined ? "—" : formatINRDisplay(balance)}
          </p>
        </div>
      </div>
      <Link to="/wallet/add">
        <Button variant="outline" size="sm">
          <Plus className="h-4 w-4" /> Add money
        </Button>
      </Link>
    </div>
  );
}

// ── Confirm + submit ──────────────────────────────────────────────────────────

export interface PendingPurchase {
  payload: CreatePurchasePayload;
  title: string;
  /** e.g. "2 × 0.5 g" or "≈ 1.5603 g" */
  detail: string;
  estimatedTotal: Decimal;
}

interface ConfirmProps {
  pending: PendingPurchase;
  balance: string;
  lockInDays: number;
  onClose: () => void;
  onDone: (purchase: DepositRow) => void;
}

export function ConfirmPurchaseDialog({ pending, balance, lockInDays, onClose, onDone }: ConfirmProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [submitting, setSubmitting] = useState(false);

  const short = pending.estimatedTotal.gt(parseDecimal(balance));

  async function confirm() {
    setSubmitting(true);
    try {
      const purchase = await createPurchase(pending.payload);
      toast({
        title: "Purchase completed",
        description: `${formatINRDisplay(purchase.amount_inr)} paid from your wallet.`,
        variant: "success",
      });
      // Wallet, holdings, dashboard and history all changed.
      await queryClient.invalidateQueries();
      onDone(purchase);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Something went wrong. Please try again.";
      toast({ title: "Purchase failed", description: msg, variant: "error" });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-md mx-4 card-glass p-6 space-y-4 animate-slide-up" role="dialog" aria-modal="true">
        <h2 className="text-base font-semibold text-content">Confirm purchase</h2>

        <div className="rounded-xl border border-hairline bg-surface p-4 space-y-2 text-sm">
          <Line label="Item" value={pending.title} />
          <Line label="Quantity" value={pending.detail} />
          <Line label="Estimated total" value={formatINRDisplay(pending.estimatedTotal)} strong />
          <Line label="Wallet balance" value={formatINRDisplay(balance)} />
        </div>

        <p className="text-xs text-muted">
          The final price is set at the live rate at the moment you confirm, and is paid from your wallet.
        </p>
        {lockInDays > 0 && (
          <p className="flex items-start gap-2 rounded-lg border border-gold-500/20 bg-gold-500/10 px-3 py-2 text-xs text-gold-300">
            <Lock className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
            <span>This purchase has a {lockInDays}-day lock-in. It can be sold back only after that.</span>
          </p>
        )}
        {short && (
          <p className="rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-400">
            Your wallet balance is not enough for this purchase.{" "}
            <Link to="/wallet/add" className="font-medium underline underline-offset-2">Add money</Link>
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose} disabled={submitting}>Cancel</Button>
          <Button onClick={confirm} loading={submitting} disabled={submitting || short}>
            Confirm &amp; pay
          </Button>
        </div>
      </div>
    </div>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-muted">{label}</span>
      <span className={strong ? "text-base font-semibold tabular text-content" : "tabular text-content"}>{value}</span>
    </div>
  );
}

// ── History ───────────────────────────────────────────────────────────────────

const PAGE_SIZE = 10;

export function PurchaseHistory() {
  const [page, setPage] = useState(0);
  const { data, isLoading } = useQuery({
    queryKey: ["purchases", page],
    queryFn: () => listPurchases(PAGE_SIZE, page * PAGE_SIZE),
  });

  const rows = data?.data ?? [];
  const total = data?.page.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const now = Date.now();

  return (
    <section className="card p-5 sm:p-6">
      <h2 className="text-lg font-semibold text-content mb-4">My Purchases</h2>
      {isLoading ? (
        <p className="py-6 text-sm text-muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="py-6 text-sm text-muted">You haven&apos;t bought anything yet.</p>
      ) : (
        <div className="divide-y divide-hairline">
          {rows.map((p) => {
            const locked = !!p.locked_until && new Date(p.locked_until).getTime() > now;
            return (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-content">
                    {productLabel(p.product)}
                    {p.metal && <span className={metalChipClass(p.metal)}>{metalLabel(p.metal)}</span>}
                  </p>
                  <p className="mt-0.5 text-xs text-muted tabular">
                    {p.quantity && p.unit_weight ? `${p.quantity} × ${weightLabel(p.unit_weight)} · ` : ""}
                    {p.metal && p.grams_credited
                      ? `${formatGramsShort(p.grams_credited)} ${quantityUnit(p.metal)}`
                      : ""}
                    {p.locked_rate && p.metal ? ` at ${formatINRDisplay(p.locked_rate)}/${quantityUnit(p.metal)}` : ""}
                  </p>
                  <p className="mt-0.5 text-xs text-muted">{formatDate(p.submitted_at)}</p>
                </div>
                <div className="text-right flex-shrink-0">
                  <p className="text-sm font-semibold tabular text-content">{formatINRDisplay(p.amount_inr)}</p>
                  {p.locked_until &&
                    (locked ? (
                      <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-gold-300">
                        <Lock className="h-3 w-3" /> Locked until {formatDate(p.locked_until)}
                      </p>
                    ) : (
                      <p className="mt-0.5 text-xs text-green-400">Can be sold</p>
                    ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {total > PAGE_SIZE && (
        <div className="mt-4 flex items-center justify-between text-sm">
          <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <span className="text-muted">Page {page + 1} of {pages}</span>
          <Button variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      )}
    </section>
  );
}
