/**
 * /deposits — "My Deposits": the member's own deposit history.
 * Deposits are wallet top-ups. Creation lives in /wallet/add; this is the
 * tracking surface.
 */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Eye, RefreshCw, Plus } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { TableBodySkeleton } from "@/components/ui/Skeleton";
import { listDeposits } from "@/api/deposits";
import { formatINRDisplay, parseDecimal } from "@/lib/money";
import { metalChipClass, metalLabel, quantityUnit } from "@/lib/metals";
import type { DepositStatus, Metal } from "@/types";

const PAGE_SIZE = 20;

function statusBadgeClass(status: DepositStatus): string {
  const map: Record<DepositStatus, string> = {
    pending:   "badge-pending",
    approved:  "badge-approved",
    rejected:  "badge-rejected",
    cancelled: "badge-cancelled",
    reversed:  "badge-reversed",
  };
  return map[status] ?? "badge-cancelled";
}

/** Deposits listed here are wallet top-ups; older rows may still name an asset. */
function MetalChip({ metal }: { metal: Metal | null }) {
  if (!metal) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-brand-500/10 text-brand-300 border border-brand-500/25">
        Wallet top-up
      </span>
    );
  }
  return (
    <span className={metalChipClass(metal)}>
      {metalLabel(metal)}
    </span>
  );
}

function FilterSelect({
  label, value, onChange, children,
}: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-muted mb-1">{label}</label>
      <select
        className="border border-hairline rounded-lg bg-surface-2 text-content px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 transition-colors"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {children}
      </select>
    </div>
  );
}

export function DepositsPage() {
  const [statusFilter, setStatusFilter] = useState<DepositStatus | "">("");
  const [page, setPage] = useState(0);
  const offset = page * PAGE_SIZE;

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["deposits", statusFilter, offset],
    queryFn: () => listDeposits(PAGE_SIZE, offset, statusFilter || undefined),
  });

  const rows = data?.data ?? [];
  const total = data?.page.total ?? 0;
  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <div className="space-y-5 pb-24 lg:pb-0">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold font-display text-content">My Deposits</h1>
          <p className="text-sm text-muted mt-0.5">{total} deposit{total === 1 ? "" : "s"}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Link to="/wallet/add">
            <Button size="sm"><Plus className="h-4 w-4" />Add money</Button>
          </Link>
        </div>
      </div>

      {/* Filter */}
      <Card>
        <CardContent className="p-4 flex flex-wrap gap-3">
          <FilterSelect
            label="Status"
            value={statusFilter}
            onChange={(v) => { setStatusFilter(v as DepositStatus | ""); setPage(0); }}
          >
            <option value="">All</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="cancelled">Cancelled</option>
          </FilterSelect>
        </CardContent>
      </Card>

      {/* Mobile card list */}
      <div className="sm:hidden">
        {isLoading ? (
          <Card>
            <CardContent className="p-0 divide-y divide-hairline">
              {[...Array(5)].map((_, i) => (
                <div key={i} className="flex items-center justify-between px-4 py-3.5 gap-3">
                  <div className="space-y-1.5 flex-1">
                    <div className="skeleton h-4 w-16 rounded" />
                    <div className="skeleton h-3 w-28 rounded" />
                  </div>
                  <div className="text-right space-y-1.5">
                    <div className="skeleton h-4 w-20 rounded" />
                    <div className="skeleton h-5 w-16 rounded-full" />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        ) : rows.length === 0 ? (
          <Card>
            <CardContent className="p-10 text-center space-y-3">
              <p className="text-sm text-muted">
                {statusFilter ? `No ${statusFilter} deposits.` : "You haven't made any deposits yet."}
              </p>
              <Link to="/wallet/add">
                <Button size="sm"><Plus className="h-4 w-4" />Make your first deposit</Button>
              </Link>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="p-0 divide-y divide-hairline">
              {rows.map((dep) => (
                <Link key={dep.id} to={`/deposits/${dep.id}`} className="flex items-center justify-between px-4 py-3.5 gap-3 hover:bg-white/3 transition-colors">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-0.5">
                      <MetalChip metal={dep.metal} />
                      <span className={statusBadgeClass(dep.status)}>{dep.status}</span>
                    </div>
                    <p className="text-xs text-muted mt-1">
                      {new Date(dep.submitted_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                    </p>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="text-sm font-semibold tabular text-content">{formatINRDisplay(dep.amount_inr)}</p>
                    {dep.status === "approved" && dep.grams_credited && (
                      <p className="text-xs text-green-400 mt-0.5">{parseDecimal(dep.grams_credited).toFixed(4)} {quantityUnit(dep.metal ?? "gold")}</p>
                    )}
                  </div>
                </Link>
              ))}
            </CardContent>
          </Card>
        )}
      </div>

      {/* Desktop table */}
      <Card className="hidden sm:block">
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-hairline bg-surface-2/50">
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Metal</th>
                <th className="text-right text-xs font-semibold text-muted px-4 py-3">Amount</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">UTR</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Status</th>
                <th className="text-right text-xs font-semibold text-muted px-4 py-3">Grams</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Proof</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Submitted</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {isLoading ? (
                <TableBodySkeleton rows={6} cols={8} />
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-10 text-center">
                    <div className="space-y-3">
                      <p className="text-sm text-muted">
                        {statusFilter ? `No ${statusFilter} deposits.` : "You haven't made any deposits yet."}
                      </p>
                      <Link to="/wallet/add">
                        <Button size="sm"><Plus className="h-4 w-4" />Make your first deposit</Button>
                      </Link>
                    </div>
                  </td>
                </tr>
              ) : (
                rows.map((dep) => (
                  <tr key={dep.id} className="hover:bg-white/3 transition-colors">
                    <td className="px-4 py-3"><MetalChip metal={dep.metal} /></td>
                    <td className="px-4 py-3 text-right font-medium tabular text-content">
                      {formatINRDisplay(dep.amount_inr)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-muted">{dep.utr}</td>
                    <td className="px-4 py-3"><span className={statusBadgeClass(dep.status)}>{dep.status}</span></td>
                    <td className="px-4 py-3 text-right text-xs">
                      {dep.status === "approved" && dep.grams_credited ? (
                        <span className="text-green-400 font-medium">{parseDecimal(dep.grams_credited).toFixed(4)}{quantityUnit(dep.metal ?? "gold")}</span>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {dep.proof_file_id ? (
                        <span className="text-green-400 font-medium">Yes</span>
                      ) : (
                        <span className="text-muted">No</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">
                      {new Date(dep.submitted_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end">
                        <Link to={`/deposits/${dep.id}`}>
                          <Button variant="ghost" size="icon-sm" title="View details">
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {/* Pagination */}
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
