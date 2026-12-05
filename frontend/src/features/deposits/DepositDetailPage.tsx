/**
 * /deposits/:id — member view of a single deposit.
 * Mirrors the admin DepositDetailPage layout, minus approve/reject; adds the
 * member's own proof image, proof re-upload (pending + missing), and cancel.
 */
import { useRef, useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ImageOff, ExternalLink, Upload, XCircle } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { ApiError } from "@/api/client";
import { formatINRDisplay, formatGramsDisplay } from "@/lib/money";
import { getDeposit, cancelDeposit, uploadDepositProof } from "@/api/deposits";
import type { DepositStatus } from "@/types";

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
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);

  const [confirmCancel, setConfirmCancel] = useState(false);
  const [file, setFile] = useState<File | null>(null);

  const { data: dep, isLoading, error } = useQuery({
    queryKey: ["deposit", id],
    queryFn: () => getDeposit(id!),
    enabled: !!id,
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["deposit", id] });
    void qc.invalidateQueries({ queryKey: ["deposits"] });
  };

  const cancelMut = useMutation({
    mutationFn: () => cancelDeposit(id!),
    onSuccess: () => { toast({ title: "Deposit cancelled", variant: "success" }); setConfirmCancel(false); invalidate(); },
    onError: (e) => toast({ title: "Could not cancel", description: e instanceof ApiError ? e.message : "Error", variant: "error" }),
  });

  const uploadMut = useMutation({
    mutationFn: () => uploadDepositProof(id!, file!),
    onSuccess: () => {
      toast({ title: "Proof uploaded", variant: "success" });
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
      invalidate();
    },
    onError: (e) => toast({ title: "Upload failed", description: e instanceof ApiError ? e.message : "Error", variant: "error" }),
  });

  if (isLoading) return (
    <div className="space-y-5 max-w-3xl">
      <div className="flex items-start gap-3">
        <div className="skeleton h-8 w-8 rounded-lg" />
        <div className="flex-1 space-y-2">
          <div className="skeleton h-6 w-36 rounded" />
          <div className="skeleton h-3 w-56 rounded" />
        </div>
      </div>
      <div className="skeleton h-52 rounded-2xl" />
      <div className="skeleton h-32 rounded-2xl" />
    </div>
  );
  if (error || !dep) {
    return (
      <div className="py-12 text-center space-y-3">
        <p className="text-sm text-muted">Deposit not found</p>
        <Button variant="outline" size="sm" onClick={() => navigate("/deposits")}>Back to My Deposits</Button>
      </div>
    );
  }

  const isPending = dep.status === "pending";

  return (
    <div className="space-y-5 max-w-3xl">
      {/* Header */}
      <div className="flex items-start gap-3">
        <Link to="/deposits">
          <Button variant="ghost" size="icon-sm"><ArrowLeft className="h-4 w-4" /></Button>
        </Link>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-bold font-display text-content">Deposit</h1>
            <span className={statusBadgeClass(dep.status)}>{dep.status}</span>
          </div>
          <p className="text-xs text-muted font-mono mt-0.5">{dep.id}</p>
        </div>
      </div>

      {/* Facts */}
      <Card>
        <CardContent className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <LabeledValue
            label="Amount"
            value={<span className="text-base font-semibold text-content">{formatINRDisplay(dep.amount_inr)}</span>}
          />
          <LabeledValue label="Type" value={<span>{dep.metal ? <span className="capitalize">{dep.metal}</span> : "Wallet top-up"}</span>} />
          <LabeledValue label="UTR / Reference" value={<span className="font-mono text-sm">{dep.utr}</span>} />
          <LabeledValue
            label="Submitted"
            value={new Date(dep.submitted_at).toLocaleString("en-IN", { dateStyle: "long", timeStyle: "short" })}
          />
        </CardContent>
      </Card>

      {/* Approved result */}
      {dep.status === "approved" && dep.grams_credited && dep.locked_rate && (
        <div className="rounded-2xl border border-green-500/25 p-5 grid grid-cols-2 gap-4" style={{ background: "rgba(34,197,94,0.08)" }}>
          <LabeledValue
            label="Grams Credited"
            value={<span className="text-base font-semibold text-green-400">{formatGramsDisplay(dep.grams_credited, dep.metal === "gold" ? "g gold" : "g silver")}</span>}
          />
          <LabeledValue label="Locked Rate" value={<span className="text-content">{formatINRDisplay(dep.locked_rate)} / g</span>} />
          {dep.credited_at && (
            <LabeledValue label="Credited At" value={new Date(dep.credited_at).toLocaleString("en-IN")} />
          )}
        </div>
      )}

      {/* Rejected result */}
      {dep.status === "rejected" && dep.rejection_reason && (
        <div className="rounded-2xl border border-red-500/25 p-5" style={{ background: "rgba(239,68,68,0.08)" }}>
          <p className="text-xs font-semibold text-red-400 uppercase tracking-wide mb-1">Rejection Reason</p>
          <p className="text-sm text-content">{dep.rejection_reason}</p>
          {dep.rejected_at && <p className="text-xs text-muted mt-2">{new Date(dep.rejected_at).toLocaleString("en-IN")}</p>}
        </div>
      )}

      {/* Proof */}
      <Card>
        <CardContent className="p-5">
          <p className="text-xs font-semibold text-muted uppercase tracking-wide mb-3">Payment Proof</p>
          {dep.proof_url ? (
            <div className="space-y-3">
              <img src={dep.proof_url} alt="Payment proof" className="max-w-full max-h-96 rounded-xl border border-hairline object-contain ring-1 ring-white/5" />
              <a href={dep.proof_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs text-brand-400 hover:text-brand-300 transition-colors">
                <ExternalLink className="h-3 w-3" />Open full size
              </a>
            </div>
          ) : dep.has_proof ? (
            <div className="flex items-center gap-2 text-sm rounded-lg p-3 border border-yellow-500/25 text-yellow-300" style={{ background: "rgba(234,179,8,0.08)" }}>
              <ImageOff className="h-4 w-4 flex-shrink-0" />
              <span>Proof uploaded but preview unavailable right now.</span>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-sm text-muted rounded-lg bg-surface-2 border border-hairline p-3">
              <ImageOff className="h-4 w-4 flex-shrink-0" />
              <span>No proof uploaded{isPending ? " yet." : "."}</span>
            </div>
          )}

          {/* Re-upload when pending and no proof on file */}
          {isPending && !dep.has_proof && (
            <div className="mt-4 space-y-2 border-t border-hairline pt-4">
              <p className="text-sm font-medium text-content">Upload payment proof</p>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-surface-2 file:px-4 file:py-2 file:text-sm file:font-medium file:text-content hover:file:bg-hairline/40"
              />
              <Button size="sm" disabled={!file || uploadMut.isPending} loading={uploadMut.isPending} onClick={() => uploadMut.mutate()}>
                <Upload className="h-4 w-4" />Upload proof
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Cancel (pending only) */}
      {isPending && (
        <Card>
          <CardContent className="p-5 space-y-3">
            <p className="text-xs font-semibold text-muted uppercase tracking-wide">Actions</p>
            {!confirmCancel ? (
              <Button variant="outline" className="text-red-400 border-red-500/30 hover:bg-red-500/10" onClick={() => setConfirmCancel(true)}>
                <XCircle className="h-4 w-4" />Cancel deposit
              </Button>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-content">Cancel this pending deposit? This cannot be undone.</p>
                <div className="flex gap-3">
                  <Button variant="destructive" size="sm" loading={cancelMut.isPending} onClick={() => cancelMut.mutate()}>
                    Confirm cancel
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setConfirmCancel(false)}>Keep deposit</Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
