/**
 * /admin/password-resets — super_admin only.
 * Lists reset requests; admin can resolve (set new password) or reject.
 * Admin should contact the user out-of-band with the new password.
 */
import { useState, type ReactNode } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { KeyRound, XCircle, RefreshCw, ChevronLeft, ChevronRight, Eye, EyeOff } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { TableBodySkeleton } from "@/components/ui/Skeleton";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { useSession } from "@/hooks/useAuth";
import {
  listPasswordResets,
  resolvePasswordReset,
  rejectPasswordReset,
} from "@/api/adminPasswordResets";
import type { AdminPasswordResetRow, PasswordResetStatus } from "@/types";

const PAGE_SIZE = 20;

function StatusBadge({ status }: { status: PasswordResetStatus }) {
  const map: Record<PasswordResetStatus, string> = {
    pending: "badge-pending",
    resolved: "badge-approved",
    rejected: "badge-rejected",
  };
  return <span className={map[status]}>{status}</span>;
}

// ── Reject dialog (reuses existing textarea pattern) ──────────────────────────
function RejectDialog({
  row, onClose, onConfirm, loading,
}: {
  row: AdminPasswordResetRow;
  onClose: () => void;
  onConfirm: (reason: string) => void;
  loading: boolean;
}) {
  const [val, setVal] = useState("");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-md mx-4 card-glass p-6 space-y-4 animate-slide-up">
        <h2 className="text-base font-semibold text-content">
          Reject request — {row.email}
        </h2>
        <div>
          <label className="block text-sm font-medium text-content mb-1">
            Reason <span className="text-muted font-normal">(optional)</span>
          </label>
          <textarea
            className="w-full border border-hairline rounded-lg bg-surface-2 text-content placeholder:text-muted px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-brand-500 transition-colors"
            rows={3}
            placeholder="e.g. Duplicate request, unknown account…"
            value={val}
            onChange={(e) => setVal(e.target.value)}
          />
        </div>
        <div className="flex gap-3 justify-end">
          <Button variant="outline" size="sm" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button variant="destructive" size="sm" loading={loading} onClick={() => onConfirm(val.trim())}>
            Reject
          </Button>
        </div>
      </div>
    </div>
  );
}

// ── Resolve dialog — password input ───────────────────────────────────────────
function ResolveDialog({
  row, onClose, onConfirm, loading,
}: {
  row: AdminPasswordResetRow;
  onClose: () => void;
  onConfirm: (password: string) => void;
  loading: boolean;
}) {
  const [pwd, setPwd] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = () => {
    if (pwd.length < 8) { setError("Password must be at least 8 characters"); return; }
    if (!/[A-Z]/.test(pwd)) { setError("Must contain at least one uppercase letter"); return; }
    if (!/[a-z]/.test(pwd)) { setError("Must contain at least one lowercase letter"); return; }
    if (!/\d/.test(pwd)) { setError("Must contain at least one digit"); return; }
    setError(null);
    onConfirm(pwd);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-md mx-4 card-glass p-6 space-y-4 animate-slide-up">
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-full bg-brand-500/15 flex items-center justify-center flex-shrink-0">
            <KeyRound className="h-4 w-4 text-brand-400" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-content">Set new password</h2>
            <p className="text-xs text-muted">{row.user_full_name ?? row.email}</p>
          </div>
        </div>

        {/* User contact info for out-of-band delivery */}
        {(row.email || row.user_phone) && (
          <div className="rounded-lg bg-surface-2 border border-hairline px-4 py-3 text-sm space-y-1">
            <p className="text-xs font-semibold text-muted uppercase tracking-wide mb-1">
              Contact to deliver new password
            </p>
            {row.email && (
              <p className="text-content">
                <span className="text-muted">Requested as: </span>{row.email}
              </p>
            )}
            {row.user_phone && (
              <p className="text-content">
                <span className="text-muted">Phone: </span>{row.user_phone}
              </p>
            )}
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-content mb-1">
            New password <span className="text-red-400">*</span>
          </label>
          <div className="relative">
            <input
              type={show ? "text" : "password"}
              className="w-full border border-hairline rounded-lg bg-surface-2 text-content placeholder:text-muted px-3 py-2 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 transition-colors"
              placeholder="Min 8 chars, upper + lower + digit"
              value={pwd}
              onChange={(e) => { setPwd(e.target.value); setError(null); }}
              autoComplete="new-password"
            />
            <button
              type="button"
              aria-label={show ? "Hide password" : "Show password"}
              onClick={() => setShow((s) => !s)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-content transition-colors"
            >
              {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {error && <p className="mt-1 text-xs text-red-400">{error}</p>}
          <p className="mt-1 text-xs text-muted">
            Min 8 chars · uppercase · lowercase · digit
          </p>
        </div>

        <div className="flex gap-3 justify-end">
          <Button variant="outline" size="sm" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button size="sm" loading={loading} disabled={!pwd} onClick={handleConfirm}>
            Set password &amp; resolve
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
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {children}
      </select>
    </div>
  );
}

export function PasswordResetQueuePage() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data: session } = useSession();
  const isSuperAdmin = session?.role === "super_admin";

  const [statusFilter, setStatusFilter] = useState<PasswordResetStatus | "">("pending");
  const [page, setPage] = useState(0);
  const [resolveTarget, setResolveTarget] = useState<AdminPasswordResetRow | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminPasswordResetRow | null>(null);

  const offset = page * PAGE_SIZE;
  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["admin-password-resets", statusFilter, offset],
    queryFn: () =>
      listPasswordResets({ status: statusFilter || undefined, limit: PAGE_SIZE, offset }),
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["admin-password-resets"] });
  };

  const resolveMut = useMutation({
    mutationFn: ({ id, password }: { id: string; password: string }) =>
      resolvePasswordReset(id, password),
    onSuccess: () => {
      toast({ title: "Password reset", description: "User's password has been updated. Contact them with the new password.", variant: "success" });
      setResolveTarget(null);
      invalidate();
    },
    onError: (e: Error) =>
      toast({ title: "Reset failed", description: e.message, variant: "error" }),
  });

  const rejectMut = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      rejectPasswordReset(id, reason || undefined),
    onSuccess: () => {
      toast({ title: "Request rejected", variant: "default" });
      setRejectTarget(null);
      invalidate();
    },
    onError: (e: Error) =>
      toast({ title: "Reject failed", description: e.message, variant: "error" }),
  });

  const rows = data?.data ?? [];
  const total = data?.page.total ?? 0;
  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <div className="space-y-5">
      {resolveTarget && (
        <ResolveDialog
          row={resolveTarget}
          loading={resolveMut.isPending}
          onClose={() => setResolveTarget(null)}
          onConfirm={(password) => resolveMut.mutate({ id: resolveTarget.id, password })}
        />
      )}
      {rejectTarget && (
        <RejectDialog
          row={rejectTarget}
          loading={rejectMut.isPending}
          onClose={() => setRejectTarget(null)}
          onConfirm={(reason) => rejectMut.mutate({ id: rejectTarget.id, reason })}
        />
      )}

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold font-display text-content">Password Resets</h1>
          <p className="text-sm text-muted mt-0.5">{total} request{total !== 1 ? "s" : ""}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {!isSuperAdmin && (
        <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 px-4 py-3 text-sm text-amber-300">
          Resolving and rejecting requests requires super_admin role.
        </div>
      )}

      <Card>
        <CardContent className="p-4 flex flex-wrap gap-3">
          <FilterSelect
            label="Status"
            value={statusFilter}
            onChange={(v) => { setStatusFilter(v as PasswordResetStatus | ""); setPage(0); }}
          >
            <option value="">All</option>
            <option value="pending">Pending</option>
            <option value="resolved">Resolved</option>
            <option value="rejected">Rejected</option>
          </FilterSelect>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-hairline bg-surface-2/50">
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">User</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Phone</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Note</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Status</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Requested</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {isLoading ? (
                <TableBodySkeleton rows={6} cols={6} />
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-sm text-muted">No requests found</td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id} className="hover:bg-white/3 transition-colors">
                    <td className="px-4 py-3">
                      {r.user_id ? (
                        <>
                          <p className="font-medium text-content">{r.user_full_name ?? "—"}</p>
                          <p className="text-xs text-muted">{r.email}</p>
                        </>
                      ) : (
                        <>
                          <p className="text-xs font-medium text-amber-400">No matching account</p>
                          <p className="text-xs text-muted">{r.email}</p>
                        </>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm text-muted">
                      {r.user_phone ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted max-w-xs truncate">
                      {r.note ?? "—"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">
                      {new Date(r.requested_at).toLocaleString("en-IN", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </td>
                    <td className="px-4 py-3">
                      {isSuperAdmin && r.status === "pending" && (
                        <div className="flex items-center gap-1 justify-end">
                          {r.user_id && (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              title="Set new password"
                              className="text-brand-300 hover:bg-brand-500/10"
                              onClick={() => setResolveTarget(r)}
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            title="Reject"
                            className="text-red-400 hover:bg-red-500/10"
                            onClick={() => setRejectTarget(r)}
                          >
                            <XCircle className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )}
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
              <ChevronLeft className="h-4 w-4" />Prev
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages - 1}
              onClick={() => setPage((p) => p + 1)}
            >
              Next<ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
