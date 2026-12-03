import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle,
  XCircle,
  ChevronLeft,
  ChevronRight,
  Eye,
  RefreshCw,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { TableBodySkeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { formatINRDisplay, parseDecimal } from "@/lib/money";
import { metalChipClass, metalLabel, quantityUnit, ALL_METALS } from "@/lib/metals";
import {
  listDepositsAdmin,
  approveAdminDeposit,
  rejectAdminDeposit,
} from "@/api/adminDeposits";
import type { DepositStatus, Metal, AdminDepositRow } from "@/types";

const PAGE_SIZE = 20;

/** Map a deposit status to the shared badge CSS class */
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

// ── Reject dialog ─────────────────────────────────────────────────────────────
function RejectDialog({
  deposit,
  onClose,
  onConfirm,
  loading,
}: {
  deposit: AdminDepositRow;
  onClose: () => void;
  onConfirm: (reason: string) => void;
  loading: boolean;
}) {
  const [reason, setReason] = useState("");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-md mx-4 card-glass p-6 space-y-4 animate-slide-up">
        <h2 className="text-base font-semibold text-content">Reject Deposit</h2>
        <p className="text-sm text-muted">
          Rejecting{" "}
          <span className="font-medium text-content">{deposit.user_full_name}</span>{" "}
          ·{" "}
          <span className="font-medium text-content">{formatINRDisplay(deposit.amount_inr)}</span>{" "}
          {deposit.metal}
        </p>
        <div>
          <label className="block text-sm font-medium text-content mb-1">
            Reason <span className="text-red-400">*</span>
          </label>
          <textarea
            className="w-full border border-hairline rounded-lg bg-surface-2 text-content placeholder:text-muted px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition-colors"
            rows={3}
            placeholder="e.g. Payment not received, duplicate UTR…"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <div className="flex gap-3 justify-end">
          <Button variant="outline" size="sm" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            size="sm"
            loading={loading}
            disabled={!reason.trim()}
            onClick={() => onConfirm(reason.trim())}
          >
            Reject
          </Button>
        </div>
      </div>
    </div>
  );
}

// ── Filter select helper ──────────────────────────────────────────────────────
function FilterSelect({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: ReactNode;
}) {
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

// ── Page ──────────────────────────────────────────────────────────────────────
export function DepositQueuePage() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const [statusFilter, setStatusFilter] = useState<DepositStatus | "">("");
  const [metalFilter,  setMetalFilter]  = useState<Metal | "">("");
  const [page,         setPage]         = useState(0);
  const [rejectTarget, setRejectTarget] = useState<AdminDepositRow | null>(null);

  const offset = page * PAGE_SIZE;
  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["admin-deposits", statusFilter, metalFilter, offset],
    queryFn: () =>
      listDepositsAdmin({
        status: statusFilter || undefined,
        metal:  metalFilter  || undefined,
        limit:  PAGE_SIZE,
        offset,
      }),
  });

  const invalidate = () => { void qc.invalidateQueries({ queryKey: ["admin-deposits"] }); };

  const approveMut = useMutation({
    mutationFn: (id: string) => approveAdminDeposit(id),
    onSuccess: () => { toast({ title: "Deposit approved", variant: "success" }); invalidate(); },
    onError: (err: Error) => { toast({ title: "Approval failed", description: err.message, variant: "error" }); },
  });

  const rejectMut = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => rejectAdminDeposit(id, reason),
    onSuccess: () => { toast({ title: "Deposit rejected", variant: "default" }); setRejectTarget(null); invalidate(); },
    onError: (err: Error) => { toast({ title: "Rejection failed", description: err.message, variant: "error" }); },
  });

  const rows       = data?.data ?? [];
  const total      = data?.page.total ?? 0;
  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <div className="space-y-5">
      {rejectTarget && (
        <RejectDialog
          deposit={rejectTarget}
          onClose={() => setRejectTarget(null)}
          onConfirm={(reason) => rejectMut.mutate({ id: rejectTarget.id, reason })}
          loading={rejectMut.isPending}
        />
      )}

      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold font-display text-content">Deposit Queue</h1>
          <p className="text-sm text-muted mt-0.5">{total} deposits</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {/* Filters */}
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
          </FilterSelect>
          <FilterSelect
            label="Metal"
            value={metalFilter}
            onChange={(v) => { setMetalFilter(v as Metal | ""); setPage(0); }}
          >
            <option value="">All</option>
            {ALL_METALS.map((m) => (
              <option key={m} value={m}>{metalLabel(m)}</option>
            ))}
          </FilterSelect>
        </CardContent>
      </Card>

      {/* Table */}
      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-hairline bg-surface-2/50">
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">User</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Metal</th>
                <th className="text-right text-xs font-semibold text-muted px-4 py-3">Amount</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">UTR</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Status</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Submitted</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Proof</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {isLoading ? (
                <TableBodySkeleton rows={6} cols={8} />
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-sm text-muted">No deposits found</td>
                </tr>
              ) : (
                rows.map((dep) => (
                  <tr key={dep.id} className="hover:bg-white/3 transition-colors">
                    <td className="px-4 py-3">
                      <p className="font-medium text-content">{dep.user_full_name}</p>
                      <p className="text-xs text-muted">{dep.user_email}</p>
                    </td>
                    <td className="px-4 py-3">
                      <span className={metalChipClass(dep.metal as Metal)}>
                        {metalLabel(dep.metal as Metal)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-medium tabular text-content">
                      {formatINRDisplay(dep.amount_inr)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-muted">{dep.utr}</td>
                    <td className="px-4 py-3">
                      <span className={statusBadgeClass(dep.status)}>
                        {dep.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">
                      {new Date(dep.submitted_at).toLocaleString("en-IN", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {dep.proof_stored_name ? (
                        <span className="text-green-400 font-medium">Yes</span>
                      ) : (
                        <span className="text-muted">No</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1 justify-end">
                        <Link to={`/admin/deposits/${dep.id}`}>
                          <Button variant="ghost" size="icon-sm" title="View details">
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                        </Link>
                        {dep.status === "pending" && (
                          <>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              title="Approve"
                              loading={approveMut.isPending && approveMut.variables === dep.id}
                              onClick={() => approveMut.mutate(dep.id)}
                              className="text-green-400 hover:bg-green-500/10"
                            >
                              <CheckCircle className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              title="Reject"
                              onClick={() => setRejectTarget(dep)}
                              className="text-red-400 hover:bg-red-500/10"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        )}
                        {dep.status === "approved" && dep.grams_credited && (
                          <span className="text-xs text-green-400 font-medium ml-1">
                            {parseDecimal(dep.grams_credited).toFixed(4)}{quantityUnit(dep.metal as Metal)}
                          </span>
                        )}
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
          <span className="text-muted">
            Page {page + 1} of {totalPages}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 0}
              onClick={() => setPage((p) => p - 1)}
            >
              <ChevronLeft className="h-4 w-4" />
              Prev
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages - 1}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
