import { useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle, XCircle, ImageOff, ExternalLink } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { formatINRDisplay, formatGramsDisplay } from "@/lib/money";
import {
  getAdminDeposit,
  approveAdminDeposit,
  rejectAdminDeposit,
} from "@/api/adminDeposits";
import type { DepositStatus } from "@/types";

/** Map deposit status to shared badge class */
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

function LabeledValue({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs font-medium text-muted uppercase tracking-wide">{label}</p>
      <div className="mt-0.5 text-sm text-content">{value}</div>
    </div>
  );
}

export function DepositDetailPage() {
  const { id }  = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const qc = useQueryClient();

  const [showRejectForm, setShowRejectForm] = useState(false);
  const [reason,         setReason]         = useState("");

  const { data: dep, isLoading, error } = useQuery({
    queryKey: ["admin-deposit", id],
    queryFn:  () => getAdminDeposit(id!),
    enabled:  !!id,
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["admin-deposit", id] });
    void qc.invalidateQueries({ queryKey: ["admin-deposits"] });
  };

  const approveMut = useMutation({
    mutationFn: () => approveAdminDeposit(id!),
    onSuccess: () => { toast({ title: "Deposit approved", variant: "success" }); invalidate(); },
    onError: (err: Error) => { toast({ title: "Approval failed", description: err.message, variant: "error" }); },
  });

  const rejectMut = useMutation({
    mutationFn: () => rejectAdminDeposit(id!, reason.trim()),
    onSuccess: () => { toast({ title: "Deposit rejected" }); setShowRejectForm(false); invalidate(); },
    onError: (err: Error) => { toast({ title: "Rejection failed", description: err.message, variant: "error" }); },
  });

  if (isLoading) {
    return <div className="py-12 text-center text-sm text-muted">Loading…</div>;
  }
  if (error || !dep) {
    return (
      <div className="py-12 text-center space-y-3">
        <p className="text-sm text-muted">Deposit not found</p>
        <Button variant="outline" size="sm" onClick={() => navigate(-1)}>Go back</Button>
      </div>
    );
  }

  const isPending = dep.status === "pending";

  return (
    <div className="space-y-5 max-w-3xl">
      {/* Back + header */}
      <div className="flex items-start gap-3">
        <Link to="/admin/deposits">
          <Button variant="ghost" size="icon-sm">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-bold font-display text-content">Deposit Detail</h1>
            <span className={statusBadgeClass(dep.status)}>{dep.status}</span>
          </div>
          <p className="text-xs text-muted font-mono mt-0.5">{dep.id}</p>
        </div>
      </div>

      {/* User + deposit info */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Card>
          <CardContent className="p-5 space-y-4">
            <p className="text-xs font-semibold text-muted uppercase tracking-wide">Customer</p>
            <LabeledValue label="Name"  value={dep.user_full_name} />
            <LabeledValue label="Contact" value={dep.user_email ?? "—"} />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5 space-y-4">
            <p className="text-xs font-semibold text-muted uppercase tracking-wide">Deposit</p>
            <LabeledValue
              label="Amount"
              value={<span className="text-base font-semibold text-content">{formatINRDisplay(dep.amount_inr)}</span>}
            />
            <LabeledValue label="Type"           value={<span>{dep.metal ? <span className="capitalize">{dep.metal}</span> : "Wallet top-up"}</span>} />
            <LabeledValue label="UTR / Reference" value={<span className="font-mono text-sm">{dep.utr}</span>} />
            <LabeledValue
              label="Submitted"
              value={new Date(dep.submitted_at).toLocaleString("en-IN", { dateStyle: "long", timeStyle: "medium" })}
            />
          </CardContent>
        </Card>
      </div>

      {/* Approval result */}
      {dep.status === "approved" && dep.grams_credited && dep.locked_rate && (
        <div className="rounded-2xl border border-green-500/25 p-5 grid grid-cols-2 gap-4"
             style={{ background: "rgba(34,197,94,0.08)" }}>
          <LabeledValue
            label="Grams Credited"
            value={
              <span className="text-base font-semibold text-green-400">
                {formatGramsDisplay(dep.grams_credited, dep.metal === "gold" ? "g gold" : "g silver")}
              </span>
            }
          />
          <LabeledValue
            label="Locked Rate"
            value={<span className="text-content">{formatINRDisplay(dep.locked_rate)} / g</span>}
          />
          {dep.credited_at && (
            <LabeledValue
              label="Credited At"
              value={new Date(dep.credited_at).toLocaleString("en-IN")}
            />
          )}
        </div>
      )}

      {/* Rejection info */}
      {dep.status === "rejected" && dep.rejection_reason && (
        <div className="rounded-2xl border border-red-500/25 p-5"
             style={{ background: "rgba(239,68,68,0.08)" }}>
          <p className="text-xs font-semibold text-red-400 uppercase tracking-wide mb-1">
            Rejection Reason
          </p>
          <p className="text-sm text-content">{dep.rejection_reason}</p>
          {dep.rejected_at && (
            <p className="text-xs text-muted mt-2">
              {new Date(dep.rejected_at).toLocaleString("en-IN")}
            </p>
          )}
        </div>
      )}

      {/* Proof screenshot */}
      <Card>
        <CardContent className="p-5">
          <p className="text-xs font-semibold text-muted uppercase tracking-wide mb-3">
            Payment Proof
          </p>
          {dep.proof_url ? (
            <div className="space-y-3">
              <img
                src={dep.proof_url}
                alt="Payment proof"
                className="max-w-full max-h-96 rounded-xl border border-hairline object-contain ring-1 ring-white/5"
              />
              <a
                href={dep.proof_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-brand-400 hover:text-brand-300 transition-colors"
              >
                <ExternalLink className="h-3 w-3" />
                Open full size
              </a>
            </div>
          ) : dep.proof_stored_name ? (
            <div className="flex items-center gap-2 text-sm rounded-lg p-3 border border-yellow-500/25"
                 style={{ background: "rgba(234,179,8,0.08)", color: "#fcd34d" }}>
              <ImageOff className="h-4 w-4 flex-shrink-0" />
              <span>Proof uploaded but signed URL unavailable (S3 not configured)</span>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-sm text-muted rounded-lg bg-surface-2 border border-hairline p-3">
              <ImageOff className="h-4 w-4 flex-shrink-0" />
              <span>No proof uploaded</span>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Actions */}
      {isPending && (
        <Card>
          <CardContent className="p-5 space-y-4">
            <p className="text-xs font-semibold text-muted uppercase tracking-wide">
              Review Actions
            </p>

            {!showRejectForm ? (
              <div className="flex gap-3">
                <Button
                  variant="success"
                  loading={approveMut.isPending}
                  onClick={() => approveMut.mutate()}
                >
                  <CheckCircle className="h-4 w-4" />
                  Approve Deposit
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setShowRejectForm(true)}
                  className="text-red-400 border-red-500/30 hover:bg-red-500/10"
                >
                  <XCircle className="h-4 w-4" />
                  Reject
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="block text-sm font-medium text-content mb-1">
                    Rejection reason <span className="text-red-400">*</span>
                  </label>
                  <textarea
                    className="w-full border border-hairline rounded-lg bg-surface-2 text-content placeholder:text-muted px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition-colors"
                    rows={3}
                    placeholder="e.g. Payment not received, UTR mismatch…"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </div>
                <div className="flex gap-3">
                  <Button
                    variant="destructive"
                    size="sm"
                    loading={rejectMut.isPending}
                    disabled={!reason.trim()}
                    onClick={() => rejectMut.mutate()}
                  >
                    Confirm Rejection
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => { setShowRejectForm(false); setReason(""); }}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
