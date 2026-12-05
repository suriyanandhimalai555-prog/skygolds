/**
 * /wallet — the member's wallet & ledger.
 *   Cash tab:  INR balance + totals + full wallet_ledger history.
 *   Metal tab: gold/silver holdings + metal_ledger history (one metal at a time,
 *              because balance_after is a per-(user,metal) running balance).
 */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Wallet, Coins, ArrowDownLeft, ArrowUpRight, TrendingUp, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { TableBodySkeleton } from "@/components/ui/Skeleton";
import { getWalletSummary, listWalletLedger, listMetalLedger } from "@/api/wallet";
import { formatINRDisplay, formatGramsDisplay, parseDecimal } from "@/lib/money";
import { formatDateTime } from "@/lib/time";
import { metalLabel, metalColor, quantityUnit, ALL_METALS } from "@/lib/metals";
import type { Metal, WalletSummary, WalletLedgerRow, MetalLedgerRow } from "@/types";

const PAGE_SIZE = 20;

const ENTRY_LABEL: Record<string, string> = {
  deposit: "Money added",
  purchase: "Purchase",
  commission: "Commission",
  withdrawal: "Withdrawal",
  reversal: "Refund",
  adjustment: "Adjustment",
  sell_back: "Sell-back",
  deposit_credit: "Deposit",
};
const entryLabel = (t: string) => ENTRY_LABEL[t] ?? t;

const WALLET_ENTRY_TYPES = ["deposit", "purchase", "commission", "withdrawal", "reversal", "adjustment", "sell_back"];

function StatCard({ icon: Icon, label, value, accent }: {
  icon: React.ElementType; label: string; value: string; accent?: string;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center gap-2 text-muted">
          <Icon className="h-4 w-4" />
          <span className="text-xs font-medium uppercase tracking-wide">{label}</span>
        </div>
        <p className={`mt-2 text-lg font-semibold truncate ${accent ?? "text-content"}`}>{value}</p>
      </CardContent>
    </Card>
  );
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

function Pagination({ page, totalPages, setPage }: { page: number; totalPages: number; setPage: (f: (p: number) => number) => void }) {
  if (totalPages <= 1) return null;
  return (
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
  );
}

export function WalletPage() {
  const [tab, setTab] = useState<"cash" | "metal">("cash");
  const { data: summary } = useQuery<WalletSummary>({ queryKey: ["wallet", "summary"], queryFn: getWalletSummary });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold font-display text-content">Wallet &amp; Ledger</h1>
          <p className="text-sm text-muted mt-0.5">Your cash balance, holdings, and full transaction history.</p>
        </div>
        <Link to="/wallet/add">
          <Button size="sm"><Plus className="h-4 w-4" />Add money</Button>
        </Link>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-hairline">
        {(["cash", "metal"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-2 text-sm font-medium -mb-px border-b-2 transition-colors ${
              tab === t ? "border-brand-500 text-content" : "border-transparent text-muted hover:text-content"
            }`}
          >
            {t === "cash" ? "Cash (INR)" : "Metal"}
          </button>
        ))}
      </div>

      {tab === "cash" ? <CashTab summary={summary} /> : <MetalTab summary={summary} />}
    </div>
  );
}

function CashTab({ summary }: { summary?: WalletSummary }) {
  const [entryType, setEntryType] = useState("");
  const [page, setPage] = useState(0);
  const offset = page * PAGE_SIZE;

  const { data, isLoading } = useQuery({
    queryKey: ["wallet", "ledger", entryType, offset],
    queryFn: () => listWalletLedger(PAGE_SIZE, offset, entryType || undefined),
  });
  const rows = data?.data ?? [];
  const totalPages = Math.ceil((data?.page.total ?? 0) / PAGE_SIZE);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon={Wallet} label="Balance" value={summary ? formatINRDisplay(summary.balance_inr) : "…"} />
        <StatCard icon={ArrowDownLeft} label="Total in" value={summary ? formatINRDisplay(summary.total_in_inr) : "…"} accent="text-green-400" />
        <StatCard icon={ArrowUpRight} label="Total out" value={summary ? formatINRDisplay(summary.total_out_inr) : "…"} accent="text-red-400" />
        <StatCard icon={TrendingUp} label="Earnings" value={summary ? formatINRDisplay(summary.earnings_inr) : "…"} />
      </div>

      <Card>
        <CardContent className="p-4 flex flex-wrap gap-3">
          <FilterSelect label="Type" value={entryType} onChange={(v) => { setEntryType(v); setPage(0); }}>
            <option value="">All</option>
            {WALLET_ENTRY_TYPES.map((t) => <option key={t} value={t}>{entryLabel(t)}</option>)}
          </FilterSelect>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-hairline bg-surface-2/50">
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Date</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Type</th>
                <th className="text-right text-xs font-semibold text-muted px-4 py-3">Amount</th>
                <th className="text-right text-xs font-semibold text-muted px-4 py-3">Balance after</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {isLoading ? (
                <TableBodySkeleton rows={6} cols={4} />
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="p-10 text-center text-sm text-muted">No transactions yet.</td>
                </tr>
              ) : (
                rows.map((r: WalletLedgerRow) => {
                  const credit = r.direction === "credit";
                  return (
                    <tr key={r.id} className="hover:bg-white/3 transition-colors">
                      <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">{formatDateTime(r.posted_at)}</td>
                      <td className="px-4 py-3 text-content">{entryLabel(r.entry_type)}</td>
                      <td className={`px-4 py-3 text-right font-medium tabular ${credit ? "text-green-400" : "text-red-400"}`}>
                        {credit ? "+" : "−"}{formatINRDisplay(r.amount_inr)}
                      </td>
                      <td className="px-4 py-3 text-right tabular text-muted">{formatINRDisplay(r.balance_after)}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Pagination page={page} totalPages={totalPages} setPage={setPage} />
    </div>
  );
}

function MetalTab({ summary }: { summary?: WalletSummary }) {
  const [metal, setMetal] = useState<Metal>("gold");
  const [page, setPage] = useState(0);
  const offset = page * PAGE_SIZE;

  const { data, isLoading } = useQuery({
    queryKey: ["wallet", "metal-ledger", metal, offset],
    queryFn: () => listMetalLedger(PAGE_SIZE, offset, metal),
  });
  const rows = data?.data ?? [];
  const totalPages = Math.ceil((data?.page.total ?? 0) / PAGE_SIZE);

  const holding = (m: Metal) => summary?.holdings.find((h) => h.metal === m);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        {ALL_METALS.map((m) => {
          const h    = holding(m);
          const unit = quantityUnit(m);
          return (
            <Card key={m}>
              <CardContent className="p-4">
                <div className="flex items-center gap-2 text-muted">
                  <Coins className={`h-4 w-4 ${metalColor(m)}`} />
                  <span className="text-xs font-medium uppercase tracking-wide">{metalLabel(m)}</span>
                </div>
                <p className="mt-2 text-lg font-semibold text-content">
                  {h
                    ? formatGramsDisplay(h.grams, `${unit} ${metalLabel(m).toLowerCase()}`)
                    : `0 ${unit} ${metalLabel(m).toLowerCase()}`}
                </p>
                {h && parseDecimal(h.grams).greaterThan(0) && (
                  <p className="text-xs text-muted mt-0.5">Invested {formatINRDisplay(h.invested_inr)}</p>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Card>
        <CardContent className="p-4 flex flex-wrap gap-3">
          <FilterSelect label="Asset" value={metal} onChange={(v) => { setMetal(v as Metal); setPage(0); }}>
            {ALL_METALS.map((m) => (
              <option key={m} value={m}>{metalLabel(m)}</option>
            ))}
          </FilterSelect>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-hairline bg-surface-2/50">
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Date</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Type</th>
                <th className="text-right text-xs font-semibold text-muted px-4 py-3">Grams</th>
                <th className="text-right text-xs font-semibold text-muted px-4 py-3">Balance after</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {isLoading ? (
                <TableBodySkeleton rows={6} cols={4} />
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="p-10 text-center text-sm text-muted">No {metal} transactions yet.</td>
                </tr>
              ) : (
                rows.map((r: MetalLedgerRow) => {
                  const credit = r.direction === "credit";
                  return (
                    <tr key={r.id} className="hover:bg-white/3 transition-colors">
                      <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">{formatDateTime(r.posted_at)}</td>
                      <td className="px-4 py-3 text-content">{entryLabel(r.entry_type)}</td>
                      <td className={`px-4 py-3 text-right font-medium tabular ${credit ? "text-green-400" : "text-red-400"}`}>
                        {credit ? "+" : "−"}{parseDecimal(r.grams).toFixed(6)}
                      </td>
                      <td className="px-4 py-3 text-right tabular text-muted">{parseDecimal(r.balance_after).toFixed(6)}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Pagination page={page} totalPages={totalPages} setPage={setPage} />
    </div>
  );
}
