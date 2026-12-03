/**
 * /admin/withdrawals — verifier/super_admin queue.
 * Two-step flow: pending → approve → mark paid (record payout_ref);
 * reject (with reason + refund) available before paid.
 */
import { useState, type ReactNode } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle, XCircle, BadgeCheck, RefreshCw, ChevronLeft, ChevronRight } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { TableBodySkeleton } from "@/components/ui/Skeleton";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { formatINRDisplay } from "@/lib/money";
import { metalLabel, quantityUnit } from "@/lib/metals";
import {
  listWithdrawalsAdmin,
  approveWithdrawal,
  markWithdrawalPaid,
  rejectWithdrawal,
} from "@/api/adminWithdrawals";
import type { Metal, WithdrawalStatus, AdminWithdrawalRow } from "@/types";

const PAGE_SIZE = 20;

function StatusBadge({ status }: { status: WithdrawalStatus }) {
  if (status === "approved") {
    return <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-blue-500/15 text-blue-300 border border-blue-500/25">approved</span>;
  }
  const map: Record<Exclude<WithdrawalStatus, "approved">, string> = {
    pending: "badge-pending", paid: "badge-approved", rejected: "badge-rejected", cancelled: "badge-cancelled",
  };
  return <span className={map[status as Exclude<WithdrawalStatus, "approved">]}>{status}</span>;
}

// ── Prompt dialog (reused for reject reason + payout ref) ───────────────────────
function PromptDialog({ title, label, placeholder, required, confirmLabel, onClose, onConfirm, loading }: {
  title: string; label: string; placeholder: string; required: boolean;
  confirmLabel: string; onClose: () => void; onConfirm: (v: string) => void; loading: boolean;
}) {
  const [val, setVal] = useState("");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-md mx-4 card-glass p-6 space-y-4 animate-slide-up">
        <h2 className="text-base font-semibold text-content">{title}</h2>
        <div>
          <label className="block text-sm font-medium text-content mb-1">
            {label}{required && <span className="text-red-400"> *</span>}
          </label>
          <textarea
            className="w-full border border-hairline rounded-lg bg-surface-2 text-content placeholder:text-muted px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-brand-500 transition-colors"
            rows={3} placeholder={placeholder} value={val} onChange={(e) => setVal(e.target.value)}
          />
        </div>
        <div className="flex gap-3 justify-end">
          <Button variant="outline" size="sm" onClick={onClose} disabled={loading}>Cancel</Button>
          <Button size="sm" loading={loading} disabled={required && !val.trim()} onClick={() => onConfirm(val.trim())}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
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

export function WithdrawalQueuePage() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<WithdrawalStatus | "">("pending");
  const [page, setPage] = useState(0);
  const [payTarget, setPayTarget] = useState<AdminWithdrawalRow | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminWithdrawalRow | null>(null);

  const offset = page * PAGE_SIZE;
  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["admin-withdrawals", statusFilter, offset],
    queryFn: () => listWithdrawalsAdmin({ status: statusFilter || undefined, limit: PAGE_SIZE, offset }),
  });

  const invalidate = () => { void qc.invalidateQueries({ queryKey: ["admin-withdrawals"] }); };

  const approveMut = useMutation({
    mutationFn: (id: string) => approveWithdrawal(id),
    onSuccess: () => { toast({ title: "Approved", variant: "success" }); invalidate(); },
    onError: (e: Error) => toast({ title: "Approve failed", description: e.message, variant: "error" }),
  });
  const payMut = useMutation({
    mutationFn: ({ id, ref }: { id: string; ref: string }) => markWithdrawalPaid(id, ref || undefined),
    onSuccess: () => { toast({ title: "Marked paid", variant: "success" }); setPayTarget(null); invalidate(); },
    onError: (e: Error) => toast({ title: "Mark paid failed", description: e.message, variant: "error" }),
  });
  const rejectMut = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => rejectWithdrawal(id, reason),
    onSuccess: () => { toast({ title: "Rejected & refunded", variant: "default" }); setRejectTarget(null); invalidate(); },
    onError: (e: Error) => toast({ title: "Reject failed", description: e.message, variant: "error" }),
  });

  const rows = data?.data ?? [];
  const total = data?.page.total ?? 0;
  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <div className="space-y-5">
      {payTarget && (
        <PromptDialog
          title={`Mark paid — ${formatINRDisplay(payTarget.amount_inr ?? "0")} to ${payTarget.user_full_name}`}
          label="Payout reference (bank/UPI txn id)" placeholder="e.g. UTR 1234567890"
          required={false} confirmLabel="Mark paid" loading={payMut.isPending}
          onClose={() => setPayTarget(null)} onConfirm={(ref) => payMut.mutate({ id: payTarget.id, ref })}
        />
      )}
      {rejectTarget && (
        <PromptDialog
          title={`Reject — ${formatINRDisplay(rejectTarget.amount_inr ?? "0")} (refunds the member)`}
          label="Reason" placeholder="e.g. Bank details invalid"
          required confirmLabel="Reject" loading={rejectMut.isPending}
          onClose={() => setRejectTarget(null)} onConfirm={(reason) => rejectMut.mutate({ id: rejectTarget.id, reason })}
        />
      )}

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold font-display text-content">Withdrawal Queue</h1>
          <p className="text-sm text-muted mt-0.5">{total} withdrawals</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />Refresh
        </Button>
      </div>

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

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-hairline bg-surface-2/50">
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">User</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Kind</th>
                <th className="text-right text-xs font-semibold text-muted px-4 py-3">Amount</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Status</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Requested</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Payout ref</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {isLoading ? (
                <TableBodySkeleton rows={6} cols={7} />
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-sm text-muted">No withdrawals found</td>
                </tr>
              ) : (
                rows.map((w) => (
                  <tr key={w.id} className="hover:bg-white/3 transition-colors">
                    <td className="px-4 py-3">
                      <p className="font-medium text-content">{w.user_full_name}</p>
                      <p className="text-xs text-muted">{w.user_email}</p>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {w.kind === "sell_back" ? (
                        <span className="text-content">
                          Sell {metalLabel((w.metal ?? "gold") as Metal)}
                          <span className="block text-muted">
                            {w.grams} {quantityUnit((w.metal ?? "gold") as Metal)} @ {formatINRDisplay(w.sell_rate ?? "0")}
                          </span>
                        </span>
                      ) : (
                        <span className="text-muted">INR wallet</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-medium tabular text-content">{formatINRDisplay(w.amount_inr ?? "0")}</td>
                    <td className="px-4 py-3"><StatusBadge status={w.status} /></td>
                    <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">
                      {new Date(w.requested_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-muted">{w.payout_ref ?? "—"}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1 justify-end">
                        {w.status === "pending" && (
                          <>
                            <Button variant="ghost" size="icon-sm" title="Approve" className="text-blue-300 hover:bg-blue-500/10"
                              loading={approveMut.isPending && approveMut.variables === w.id}
                              onClick={() => approveMut.mutate(w.id)}>
                              <CheckCircle className="h-3.5 w-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon-sm" title="Reject" className="text-red-400 hover:bg-red-500/10"
                              onClick={() => setRejectTarget(w)}>
                              <XCircle className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        )}
                        {w.status === "approved" && (
                          <>
                            <Button variant="ghost" size="icon-sm" title="Mark paid" className="text-green-400 hover:bg-green-500/10"
                              onClick={() => setPayTarget(w)}>
                              <BadgeCheck className="h-3.5 w-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon-sm" title="Reject" className="text-red-400 hover:bg-red-500/10"
                              onClick={() => setRejectTarget(w)}>
                              <XCircle className="h-3.5 w-3.5" />
                            </Button>
                          </>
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
