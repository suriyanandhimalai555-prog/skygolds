import { useState, type ReactNode } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle,
  XCircle,
  RefreshCw,
  ImageOff,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { TableBodySkeleton } from "@/components/ui/Skeleton";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { listKyc, reviewKyc } from "@/api/adminKyc";
import type { KycDocRow, KycStatus } from "@/types";

const PAGE_SIZE = 20;

// ── KYC status badge ──────────────────────────────────────────────────────────
function KycBadge({ status }: { status: KycStatus }) {
  const map: Record<KycStatus, string> = {
    pending:  "badge-pending",
    approved: "badge-approved",
    rejected: "badge-rejected",
  };
  return <span className={map[status]}>{status}</span>;
}

// ── Reject dialog ─────────────────────────────────────────────────────────────
function RejectDialog({
  doc,
  onClose,
  onConfirm,
  loading,
}: {
  doc: KycDocRow;
  onClose: () => void;
  onConfirm: (reason: string) => void;
  loading: boolean;
}) {
  const [reason, setReason] = useState("");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-md mx-4 card-glass p-6 space-y-4 animate-slide-up">
        <h2 className="text-base font-semibold text-content">Reject KYC Document</h2>
        <p className="text-sm text-muted">
          Rejecting{" "}
          <span className="font-medium text-content capitalize">{doc.doc_type}</span>{" "}
          for{" "}
          <span className="font-medium text-content">{doc.full_name}</span>
        </p>
        <div>
          <label className="block text-sm font-medium text-content mb-1">
            Reason <span className="text-red-400">*</span>
          </label>
          <textarea
            className="w-full border border-hairline rounded-lg bg-surface-2 text-content placeholder:text-muted px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition-colors"
            rows={3}
            placeholder="e.g. Image unclear, name mismatch, expired document…"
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
export function KycQueuePage() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const [statusFilter, setStatusFilter] = useState<KycStatus>("pending");
  const [page,         setPage]         = useState(0);
  const [rejectTarget, setRejectTarget] = useState<KycDocRow | null>(null);

  const offset = page * PAGE_SIZE;

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["admin-kyc", statusFilter, offset],
    queryFn: () =>
      listKyc({ status: statusFilter, limit: PAGE_SIZE, offset }),
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["admin-kyc"] });
  };

  const approveMut = useMutation({
    mutationFn: (id: string) => reviewKyc(id, "approved"),
    onSuccess: () => {
      toast({ title: "KYC document approved", variant: "success" });
      invalidate();
    },
    onError: (err: Error) => {
      toast({ title: "Approval failed", description: err.message, variant: "error" });
    },
  });

  const rejectMut = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      reviewKyc(id, "rejected", reason),
    onSuccess: () => {
      toast({ title: "KYC document rejected", variant: "default" });
      setRejectTarget(null);
      invalidate();
    },
    onError: (err: Error) => {
      toast({ title: "Rejection failed", description: err.message, variant: "error" });
    },
  });

  const rows       = data?.data ?? [];
  const total      = data?.page.total ?? 0;
  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <div className="space-y-5">
      {rejectTarget && (
        <RejectDialog
          doc={rejectTarget}
          onClose={() => setRejectTarget(null)}
          onConfirm={(reason) => rejectMut.mutate({ id: rejectTarget.id, reason })}
          loading={rejectMut.isPending}
        />
      )}

      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold font-display text-content">KYC Review</h1>
          <p className="text-sm text-muted mt-0.5">{total} documents</p>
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
            onChange={(v) => { setStatusFilter(v as KycStatus); setPage(0); }}
          >
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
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
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Doc Type</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Preview</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Status</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Submitted</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {isLoading ? (
                <TableBodySkeleton rows={6} cols={6} />
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-sm text-muted">
                    {statusFilter === "pending"
                      ? "No pending KYC documents — you're all caught up!"
                      : "No documents found"}
                  </td>
                </tr>
              ) : (
                rows.map((doc) => (
                  <tr key={doc.id} className="hover:bg-white/3 transition-colors">
                    <td className="px-4 py-3">
                      <p className="font-medium text-content">{doc.full_name}</p>
                      <p className="text-xs text-muted">{doc.email}</p>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium capitalize bg-surface-2 text-muted border border-hairline">
                        {doc.doc_type}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {doc.file_url ? (
                        <a
                          href={doc.file_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={doc.original_name}
                        >
                          {doc.mime.startsWith("image/") ? (
                            <img
                              src={doc.file_url}
                              alt={doc.original_name}
                              className="h-10 w-16 object-cover rounded border border-hairline hover:opacity-80 transition-opacity"
                            />
                          ) : (
                            <span className="text-xs text-brand-400 underline underline-offset-2">
                              {doc.original_name}
                            </span>
                          )}
                        </a>
                      ) : (
                        <span className="flex items-center gap-1 text-xs text-muted">
                          <ImageOff className="h-3.5 w-3.5" />
                          No preview
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <KycBadge status={doc.status} />
                    </td>
                    <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">
                      {new Date(doc.created_at).toLocaleString("en-IN", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </td>
                    <td className="px-4 py-3">
                      {doc.status === "pending" && (
                        <div className="flex items-center gap-1 justify-end">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            title="Approve"
                            loading={approveMut.isPending && approveMut.variables === doc.id}
                            onClick={() => approveMut.mutate(doc.id)}
                            className="text-green-400 hover:bg-green-500/10"
                          >
                            <CheckCircle className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            title="Reject"
                            onClick={() => setRejectTarget(doc)}
                            className="text-red-400 hover:bg-red-500/10"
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
