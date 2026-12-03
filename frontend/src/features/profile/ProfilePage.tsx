/**
 * /profile — account details, address, and KYC submission.
 *
 * KYC lifecycle from the user's side:
 *   submit → pending → admin approves (verified) or rejects (with reason) → re-submit.
 * A doc_type that is pending or approved cannot be re-submitted (backend 409);
 * a rejected one can.
 *
 * Images only (jpg/png/webp) — documents are re-encoded server-side via sharp.
 */
import { useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, ShieldAlert, Upload, FileText, Clock, MapPin, Pencil, Check, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Sk } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { ApiError } from "@/api/client";
import { getMe, listMyKyc, submitKyc, type KycDocType } from "@/api/kyc";
import { updateProfile } from "@/api/auth";
import { formatDateTime } from "@/lib/time";
import type { KycDocRow, PagedResponse, User } from "@/types";

const DOC_TYPES: { value: KycDocType; label: string }[] = [
  { value: "pan", label: "PAN Card" },
  { value: "aadhaar", label: "Aadhaar" },
  { value: "bank_proof", label: "Bank Proof" },
  { value: "other", label: "Other" },
];

const DOC_LABEL: Record<string, string> = Object.fromEntries(
  DOC_TYPES.map((d) => [d.value, d.label])
);

const statusBadge: Record<string, string> = {
  pending: "badge-pending",
  approved: "badge-approved",
  rejected: "badge-rejected",
};

export function ProfilePage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);

  const [docType, setDocType] = useState<KycDocType>("pan");
  const [file, setFile] = useState<File | null>(null);

  // Address editing state
  const [editingAddress, setEditingAddress] = useState(false);
  const [addressDraft, setAddressDraft] = useState("");

  const { data: me } = useQuery<{ user: User }>({
    queryKey: ["me", "profile"],
    queryFn: getMe,
  });

  const { data: kyc, isLoading: kycLoading } = useQuery<PagedResponse<KycDocRow>>({
    queryKey: ["me", "kyc"],
    queryFn: () => listMyKyc(50, 0),
  });

  const submit = useMutation({
    mutationFn: () => submitKyc(docType, file!),
    onSuccess: () => {
      toast({
        title: "Document submitted",
        description: "Your document is now pending review.",
        variant: "success",
      });
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
      queryClient.invalidateQueries({ queryKey: ["me", "kyc"] });
    },
    onError: (err) => {
      toast({
        title: "Could not submit",
        description: err instanceof ApiError ? err.message : "Something went wrong.",
        variant: "error",
      });
    },
  });

  const saveProfile = useMutation({
    mutationFn: (data: { address: string | null }) => updateProfile(data),
    onSuccess: (res) => {
      toast({ title: "Profile updated", variant: "success" });
      queryClient.setQueryData(["me", "profile"], res);
      // also refresh dashboard banner
      queryClient.invalidateQueries({ queryKey: ["me", "profile"] });
      setEditingAddress(false);
    },
    onError: (err) => {
      toast({
        title: "Could not save",
        description: err instanceof ApiError ? err.message : "Something went wrong.",
        variant: "error",
      });
    },
  });

  function startEditAddress() {
    setAddressDraft(me?.user.address ?? "");
    setEditingAddress(true);
  }

  function cancelEditAddress() {
    setEditingAddress(false);
  }

  function submitAddress() {
    const trimmed = addressDraft.trim();
    saveProfile.mutate({ address: trimmed || null });
  }

  const verified = !!me?.user.kyc_verified_at;
  const docs = kyc?.data ?? [];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-content">Profile &amp; KYC</h1>
        <p className="mt-1 text-sm text-muted">
          Manage your account details and identity documents.
        </p>
      </div>

      {/* Account details */}
      <Card>
        <CardHeader>
          <CardTitle>Account</CardTitle>
        </CardHeader>
        <CardContent className="p-5 pt-3 space-y-2 text-sm">
          <Row label="Name" value={me?.user.full_name ?? "—"} />
          <Row label="Username" value={me?.user.username ?? "—"} />
          <Row label="Email" value={me?.user.email ?? "—"} />
          <Row label="Mobile" value={me?.user.phone ?? "—"} />
          <Row label="Referral code" value={me?.user.referral_code ?? "—"} />
          <div className="flex items-center justify-between pt-1">
            <span className="text-muted">KYC status</span>
            {verified ? (
              <span className="inline-flex items-center gap-1 text-green-500 font-medium">
                <BadgeCheck className="h-4 w-4" /> Verified
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-yellow-500 font-medium">
                <ShieldAlert className="h-4 w-4" /> Not verified
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Address */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-brand-400" />
              Address
            </CardTitle>
            {!editingAddress && (
              <button
                onClick={startEditAddress}
                className="inline-flex items-center gap-1.5 text-xs text-brand-400 hover:text-brand-300 font-medium transition-colors"
              >
                <Pencil className="h-3.5 w-3.5" />
                {me?.user.address ? "Edit" : "Add address"}
              </button>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-5 pt-3">
          {editingAddress ? (
            <div className="space-y-3">
              <textarea
                value={addressDraft}
                onChange={(e) => setAddressDraft(e.target.value)}
                rows={3}
                maxLength={500}
                placeholder="Enter your full address (house no., street, city, state, PIN)"
                className="w-full rounded-lg border border-hairline bg-surface-2 px-3 py-2 text-sm text-content placeholder:text-muted/50 focus:outline-none focus:ring-2 focus:ring-brand-400 resize-none"
              />
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  onClick={submitAddress}
                  disabled={saveProfile.isPending}
                  loading={saveProfile.isPending}
                >
                  <Check className="h-3.5 w-3.5 mr-1.5" />
                  Save
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={cancelEditAddress}
                  disabled={saveProfile.isPending}
                >
                  <X className="h-3.5 w-3.5 mr-1.5" />
                  Cancel
                </Button>
              </div>
            </div>
          ) : me?.user.address ? (
            <p className="text-sm text-content whitespace-pre-wrap">{me.user.address}</p>
          ) : (
            <p className="text-sm text-muted/70 italic">
              No address saved yet. Click &ldquo;Add address&rdquo; to add one.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Submit a document */}
      <Card>
        <CardHeader>
          <CardTitle>Submit a document</CardTitle>
        </CardHeader>
        <CardContent className="p-5 pt-3 space-y-4">
          <div>
            <label className="block text-sm font-medium text-content mb-1.5">
              Document type
            </label>
            <select
              value={docType}
              onChange={(e) => setDocType(e.target.value as KycDocType)}
              className="w-full rounded-lg border border-hairline bg-surface-2 px-3 py-2 text-sm text-content focus:outline-none focus:ring-2 focus:ring-brand-400"
            >
              {DOC_TYPES.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-content mb-1.5">
              File <span className="text-muted font-normal">(JPG, PNG or WebP image)</span>
            </label>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-surface-2 file:px-4 file:py-2 file:text-sm file:font-medium file:text-content hover:file:bg-hairline/40"
            />
            {file && (
              <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted">
                <FileText className="h-3.5 w-3.5" /> {file.name}
              </p>
            )}
          </div>

          <Button
            onClick={() => submit.mutate()}
            disabled={!file || submit.isPending}
            loading={submit.isPending}
          >
            <Upload className="h-4 w-4 mr-2" />
            Submit for review
          </Button>
        </CardContent>
      </Card>

      {/* My documents */}
      <Card>
        <CardHeader>
          <CardTitle>My documents</CardTitle>
        </CardHeader>
        <CardContent className="p-5 pt-3">
          {kycLoading ? (
            <div className="space-y-1">
              {[...Array(3)].map((_, i) => (
                <div key={i} className="flex items-start justify-between gap-4 py-3 border-b border-hairline last:border-0">
                  <div className="space-y-1.5 flex-1">
                    <Sk className="h-4 w-32 rounded" />
                    <Sk className="h-3 w-24 rounded" />
                  </div>
                  <Sk className="h-5 w-16 rounded-full" />
                </div>
              ))}
            </div>
          ) : docs.length === 0 ? (
            <p className="text-sm text-muted">
              You haven&apos;t submitted any documents yet.
            </p>
          ) : (
            <ul className="divide-y divide-hairline">
              {docs.map((doc) => (
                <li key={doc.id} className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-content">
                      {DOC_LABEL[doc.doc_type] ?? doc.doc_type}
                    </p>
                    <p className="mt-0.5 flex items-center gap-1 text-xs text-muted">
                      <Clock className="h-3 w-3" /> {formatDateTime(doc.created_at)}
                    </p>
                    {doc.status === "rejected" && doc.review_reason && (
                      <p className="mt-1 text-xs text-red-400">
                        Rejected: {doc.review_reason} — you can submit this document type again.
                      </p>
                    )}
                    {doc.file_url && (
                      <a
                        href={doc.file_url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 inline-block text-xs text-brand-400 hover:underline"
                      >
                        View upload
                      </a>
                    )}
                  </div>
                  <span className={statusBadge[doc.status] ?? ""}>{doc.status}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted">{label}</span>
      <span className="text-content font-medium">{value}</span>
    </div>
  );
}
