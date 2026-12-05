/**
 * /wallet/add — add money to the wallet (4 steps)
 *
 * Step 1: Enter INR amount
 * Step 2: View payment details (UPI / bank transfer)
 * Step 3: Enter UTR + upload screenshot → submit
 * Step 4: Success confirmation
 *
 * A deposit only tops up the wallet. Once an admin approves it the money shows
 * in the wallet balance, and the member spends it on the Buy / Invest pages.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  ClipboardCopy,
  AlertCircle,
  Upload,
  X,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { Decimal, formatINRDisplay, parseDecimal } from "@/lib/money";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import {
  createDeposit,
  getDepositConfig,
  uploadDepositProof,
} from "@/api/deposits";
import { ApiError } from "@/api/client";
import type { DepositConfig, DepositRow } from "@/types";

// ── Step indices ──────────────────────────────────────────────────────────────
const STEP_AMOUNT  = 0;
const STEP_PAYMENT = 1;
const STEP_PROOF   = 2;
const STEP_SUCCESS = 3;
const STEP_LABELS  = ["Amount", "Payment", "Proof", "Done"];

// ── Main component ────────────────────────────────────────────────────────────
export function AddMoneyPage() {
  const [step,          setStep]          = useState(STEP_AMOUNT);
  const [amountStr,     setAmountStr]     = useState("");
  const [utr,           setUtr]           = useState("");
  const [proofFile,     setProofFile]     = useState<File | null>(null);
  const [proofPreview,  setProofPreview]  = useState<string | null>(null);
  const [submitting,    setSubmitting]    = useState(false);
  const [createdDeposit,setCreatedDeposit]= useState<DepositRow | null>(null);

  const { toast }  = useToast();

  const { data: config, isLoading: configLoading } = useQuery<DepositConfig>({
    queryKey: ["deposit-config"],
    queryFn:   getDepositConfig,
    staleTime: 60_000,
  });

  useEffect(() => {
    return () => { if (proofPreview) URL.revokeObjectURL(proofPreview); };
  }, [proofPreview]);

  const next = () => setStep((s) => Math.min(s + 1, STEP_SUCCESS));
  const back = () => setStep((s) => Math.max(s - 1, STEP_AMOUNT));

  const limits = config?.limits;
  const minInr  = limits ? parseDecimal(limits.min_inr)  : null;
  const maxInr  = limits ? parseDecimal(limits.max_inr)  : null;

  const [amountError, setAmountError] = useState<string | null>(null);

  function validateAmount(value: string): boolean {
    if (!value) { setAmountError("Please enter an amount"); return false; }
    let d: Decimal;
    try { d = new Decimal(value); } catch {
      setAmountError("Enter a valid number"); return false;
    }
    if (d.lessThanOrEqualTo(0)) { setAmountError("Amount must be positive"); return false; }
    if (minInr && d.lessThan(minInr)) {
      setAmountError(`Minimum is ${formatINRDisplay(minInr)}`); return false;
    }
    if (maxInr && d.greaterThan(maxInr)) {
      setAmountError(`Maximum is ${formatINRDisplay(maxInr)}`); return false;
    }
    setAmountError(null);
    return true;
  }

  const fileInputRef = useRef<HTMLInputElement>(null) as React.RefObject<HTMLInputElement>;

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.type)) {
      toast({ title: "Invalid file type", description: "Please upload a JPEG, PNG or WebP screenshot.", variant: "error" });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast({ title: "File too large", description: "Maximum screenshot size is 10 MB.", variant: "error" });
      return;
    }
    if (proofPreview) URL.revokeObjectURL(proofPreview);
    setProofFile(file);
    setProofPreview(URL.createObjectURL(file));
  }

  const handleSubmit = useCallback(async () => {
    if (!utr.trim()) {
      toast({ title: "UTR required", description: "Enter the payment reference / UTR number.", variant: "error" });
      return;
    }
    if (utr.trim().length < 6) {
      toast({ title: "UTR too short", description: "UTR must be at least 6 characters.", variant: "error" });
      return;
    }
    if (!proofFile) {
      toast({ title: "Screenshot required", description: "Please upload a payment screenshot.", variant: "error" });
      return;
    }
    setSubmitting(true);
    try {
      const amountForApi = new Decimal(amountStr).toFixed(2);
      const deposit = await createDeposit({ amount_inr: amountForApi, utr: utr.trim() });
      try {
        await uploadDepositProof(deposit.id, proofFile);
      } catch (err) {
        if (err instanceof ApiError && err.code === "STORAGE_NOT_CONFIGURED") {
          toast({ title: "Deposit received — proof upload pending", description: "Storage is not yet configured.", variant: "warning" });
        } else {
          toast({ title: "Screenshot upload failed", description: "Your deposit was created. Re-upload from My Deposits.", variant: "warning" });
        }
      }
      setCreatedDeposit(deposit);
      setStep(STEP_SUCCESS);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Something went wrong. Please try again.";
      toast({ title: "Submission failed", description: msg, variant: "error" });
    } finally {
      setSubmitting(false);
    }
  }, [utr, proofFile, amountStr, toast]);

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      {/* Page title */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold font-display text-content">Add Money to Wallet</h1>
        <p className="mt-1 text-sm text-muted">
          Send the payment, submit the reference, and the amount is added to your
          wallet after verification. Use your wallet balance to buy or invest.
        </p>
      </div>

      {step < STEP_SUCCESS && (
        <Stepper current={step} labels={STEP_LABELS.slice(0, STEP_SUCCESS)} />
      )}

      {configLoading && step < STEP_SUCCESS ? (
        <div className="mt-8 flex justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-brand-500 border-t-transparent" />
        </div>
      ) : (
        <>
          {step === STEP_AMOUNT && (
            <AmountStep
              amountStr={amountStr}
              onAmountChange={(v) => { setAmountStr(v); setAmountError(null); }}
              amountError={amountError}
              limits={{ min: minInr, max: maxInr }}
              onNext={() => { if (validateAmount(amountStr)) next(); }}
            />
          )}
          {step === STEP_PAYMENT && (
            <PaymentStep config={config} amountStr={amountStr} onBack={back} onNext={next} />
          )}
          {step === STEP_PROOF && (
            <ProofStep
              utr={utr}
              onUtrChange={setUtr}
              proofFile={proofFile}
              proofPreview={proofPreview}
              onFilePick={() => fileInputRef.current?.click()}
              onFileClear={() => { setProofFile(null); setProofPreview(null); }}
              fileInputRef={fileInputRef}
              onFileChange={handleFileChange}
              onBack={back}
              onSubmit={handleSubmit}
              submitting={submitting}
            />
          )}
          {step === STEP_SUCCESS && createdDeposit && (
            <SuccessStep deposit={createdDeposit} />
          )}
        </>
      )}
    </div>
  );
}

// ── Stepper ───────────────────────────────────────────────────────────────────
function Stepper({ current, labels }: { current: number; labels: string[] }) {
  return (
    <div className="mb-8 flex items-center gap-0">
      {labels.map((label, i) => (
        <React.Fragment key={label}>
          <div className="flex flex-col items-center">
            <div
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold transition-all",
                i < current
                  ? "bg-brand-gradient text-white shadow-glow"
                  : i === current
                  ? "border-2 border-brand-500 bg-surface text-brand-400"
                  : "border-2 border-hairline bg-surface text-muted"
              )}
            >
              {i < current ? <Check className="h-4 w-4" /> : i + 1}
            </div>
            <span
              className={cn(
                "mt-1 hidden text-xs sm:block",
                i === current ? "font-semibold text-brand-400" : "text-muted"
              )}
            >
              {label}
            </span>
          </div>
          {i < labels.length - 1 && (
            <div
              className={cn(
                "h-0.5 flex-1 transition-colors",
                i < current ? "bg-brand-gradient" : "bg-hairline"
              )}
            />
          )}
        </React.Fragment>
      ))}
    </div>
  );
}

// ── Step 1: Amount ────────────────────────────────────────────────────────────
interface AmountStepProps {
  amountStr: string;
  onAmountChange: (v: string) => void;
  amountError: string | null;
  limits: { min: Decimal | null; max: Decimal | null };
  onNext: () => void;
}

function AmountStep({ amountStr, onAmountChange, amountError, limits, onNext }: AmountStepProps) {
  return (
    <div className="mt-4">
      <h2 className="mb-4 text-lg font-semibold text-content">
        How much do you want to add?
      </h2>

      <div className="rounded-2xl border border-hairline bg-surface p-5 shadow-card">
        {/* Amount input */}
        <label className="block text-sm font-medium text-content">Amount (INR)</label>
        <div className="relative mt-1.5">
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted text-base font-medium">
            ₹
          </span>
          <input
            type="number"
            inputMode="decimal"
            min="0"
            step="1"
            value={amountStr}
            onChange={(e) => onAmountChange(e.target.value)}
            placeholder="e.g. 5000"
            className={cn(
              "block w-full rounded-lg border py-2.5 pl-8 pr-4 text-base bg-surface-2 text-content placeholder:text-muted",
              "focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition-colors",
              amountError
                ? "border-red-500/60 focus:ring-red-500/30"
                : "border-hairline"
            )}
          />
        </div>
        {amountError && (
          <p className="mt-1.5 flex items-center gap-1 text-sm text-red-400">
            <AlertCircle className="h-4 w-4 flex-shrink-0" /> {amountError}
          </p>
        )}
        <p className="mt-1.5 text-xs text-muted">
          {limits.min && limits.max
            ? `Range: ${formatINRDisplay(limits.min)} – ${formatINRDisplay(limits.max)}`
            : ""}
        </p>

        <p className="mt-4 text-xs rounded-lg px-3 py-2 bg-gold-500/10 border border-gold-500/20 text-gold-300">
          This amount is added to your wallet once your payment is verified. Nothing is
          bought automatically — you choose what to buy from your wallet balance.
        </p>
      </div>

      <div className="mt-6 flex justify-end">
        <Button onClick={onNext}>
          Continue to Payment <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

// ── Step 3: Payment details ───────────────────────────────────────────────────
interface PaymentStepProps {
  config: DepositConfig | undefined;
  amountStr: string;
  onBack: () => void;
  onNext: () => void;
}

function PaymentStep({ config, amountStr, onBack, onNext }: PaymentStepProps) {
  const { toast }  = useToast();
  const [method, setMethod] = useState<string>("upi");

  const methods = config?.payment_methods ?? ["upi"];
  const details = config?.payment_details ?? {};
  const amountDisplay = amountStr
    ? (() => { try { return formatINRDisplay(amountStr); } catch { return amountStr; } })()
    : "—";

  function copy(text: string, label: string) {
    navigator.clipboard.writeText(text).then(() => {
      toast({ title: `${label} copied`, variant: "success" });
    });
  }

  const upi  = details.upi;
  const bank = details.bank_transfer;

  return (
    <div className="mt-4">
      <h2 className="mb-2 text-lg font-semibold text-content">Make your payment</h2>
      <p className="mb-4 text-sm text-muted">
        Send exactly{" "}
        <span className="font-semibold text-content">{amountDisplay}</span>{" "}
        to the details below, then save the UTR / reference number.
      </p>

      {/* Method tabs */}
      {methods.length > 1 && (
        <div className="mb-4 flex gap-2">
          {methods.map((m) => (
            <Button
              key={m}
              type="button"
              variant={method === m ? "default" : "secondary"}
              size="sm"
              onClick={() => setMethod(m)}
            >
              {m === "upi" ? "UPI" : "Bank Transfer"}
            </Button>
          ))}
        </div>
      )}

      <div className="rounded-2xl border border-hairline bg-surface p-5 shadow-card">
        {method === "upi" && upi ? (
          <div className="space-y-3">
            <DetailRow label="UPI ID"  value={upi.id}   onCopy={() => copy(upi.id, "UPI ID")} />
            <DetailRow label="Name"    value={upi.name} />
            <DetailRow label="Amount"  value={amountDisplay} />
          </div>
        ) : method === "bank_transfer" && bank ? (
          <div className="space-y-3">
            <DetailRow label="Account Name"   value={bank.account_name} />
            <DetailRow label="Account Number" value={bank.account_number} onCopy={() => copy(bank!.account_number, "Account number")} />
            <DetailRow label="IFSC Code"      value={bank.ifsc}          onCopy={() => copy(bank!.ifsc, "IFSC code")} />
            <DetailRow label="Bank"           value={bank.bank_name} />
            <DetailRow label="Amount"         value={amountDisplay} />
          </div>
        ) : (
          <p className="text-sm text-muted">Payment details not available.</p>
        )}
      </div>

      <div className="mt-4 rounded-xl border border-brand-500/25 bg-brand-500/10 px-4 py-3 text-sm text-brand-300">
        <strong>Important:</strong> After paying, note the <strong>UTR</strong> / transaction reference
        number from your payment app. You&apos;ll need it in the next step.
      </div>

      <NavButtons onBack={onBack} onNext={onNext} nextLabel="I've paid — continue" />
    </div>
  );
}

function DetailRow({ label, value, onCopy }: { label: string; value: string; onCopy?: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-hairline bg-surface-2 px-3 py-2.5">
      <div>
        <p className="text-xs text-muted">{label}</p>
        <p className="mt-0.5 font-mono text-sm font-semibold text-content break-all">{value}</p>
      </div>
      {onCopy && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onCopy}
          title="Copy"
          className="flex-shrink-0"
        >
          <ClipboardCopy className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}

// ── Step 4: Proof + UTR ───────────────────────────────────────────────────────
interface ProofStepProps {
  utr: string;
  onUtrChange: (v: string) => void;
  proofFile: File | null;
  proofPreview: string | null;
  onFilePick: () => void;
  onFileClear: () => void;
  fileInputRef: React.RefObject<HTMLInputElement>;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onBack: () => void;
  onSubmit: () => void;
  submitting: boolean;
}

function ProofStep({
  utr, onUtrChange, proofFile, proofPreview, onFilePick, onFileClear,
  fileInputRef, onFileChange, onBack, onSubmit, submitting,
}: ProofStepProps) {
  return (
    <div className="mt-4">
      <h2 className="mb-4 text-lg font-semibold text-content">Upload payment proof</h2>

      <div className="rounded-2xl border border-hairline bg-surface p-5 shadow-card space-y-5">
        {/* UTR field */}
        <div>
          <label className="block text-sm font-medium text-content mb-1.5" htmlFor="utr-input">
            UTR / Transaction Reference
          </label>
          <input
            id="utr-input"
            type="text"
            autoCapitalize="characters"
            value={utr}
            onChange={(e) => onUtrChange(e.target.value)}
            placeholder="e.g. 123456789012"
            className="block w-full rounded-lg border border-hairline bg-surface-2 text-content placeholder:text-muted px-3 py-2.5 text-base focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/25 transition-colors"
          />
          <p className="mt-1 text-xs text-muted">
            Find this in your UPI app or bank statement after the transfer.
          </p>
        </div>

        {/* Screenshot upload */}
        <div>
          <label className="block text-sm font-medium text-content mb-1.5">
            Payment Screenshot
          </label>

          {proofPreview ? (
            <div className="relative mt-2 overflow-hidden rounded-xl border border-hairline bg-surface-2">
              <img
                src={proofPreview}
                alt="Payment screenshot preview"
                className="max-h-64 w-full object-contain"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onFileClear}
                className="absolute right-2 top-2 bg-surface/80 hover:bg-surface hover:text-red-400"
                title="Remove screenshot"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onFilePick}
              className="mt-2 flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-hairline bg-surface-2 py-8 text-sm text-muted transition-colors hover:border-brand-500/50 hover:bg-brand-500/5 focus:outline-none focus:ring-2 focus:ring-brand-500"
            >
              <Upload className="h-8 w-8 text-muted/60" />
              <span className="font-medium text-content">Click to upload screenshot</span>
              <span className="text-xs text-muted">JPEG · PNG · WebP · max 10 MB</span>
            </button>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={onFileChange}
            className="sr-only"
          />
        </div>

        {proofFile && (
          <p className="flex items-center gap-1.5 text-sm text-green-400">
            <Check className="h-4 w-4" />
            {proofFile.name} ({(proofFile.size / 1024).toFixed(0)} KB)
          </p>
        )}
      </div>

      <div className="mt-6 flex items-center justify-between gap-3">
        <Button variant="outline" onClick={onBack} disabled={submitting}>
          <ArrowLeft className="h-4 w-4" /> Back
        </Button>
        <Button onClick={onSubmit} disabled={submitting} loading={submitting}>
          {!submitting && <>Submit Deposit <ChevronRight className="h-4 w-4" /></>}
        </Button>
      </div>
    </div>
  );
}

// ── Step 5: Success ───────────────────────────────────────────────────────────
function SuccessStep({ deposit }: { deposit: DepositRow }) {
  return (
    <div className="mt-6 rounded-2xl border border-green-500/25 p-6 text-center shadow-glow-green animate-slide-up"
         style={{ background: "rgba(34,197,94,0.08)" }}>
      <div className="flex justify-center">
        <CheckCircle2 className="h-14 w-14 text-green-400" />
      </div>
      <h2 className="mt-3 text-2xl font-bold font-display text-content">Deposit Received!</h2>
      <p className="mt-2 text-sm text-muted">
        Your payment is under review. Once verified, the amount will be added to your wallet.
      </p>

      <div className="mx-auto mt-5 max-w-xs rounded-xl border border-hairline bg-surface p-4 text-left shadow-card">
        <div className="space-y-2 text-sm">
          <Row label="Deposit ID" value={deposit.id.slice(0, 8) + "…"} mono />
          <Row label="Amount"     value={formatINRDisplay(deposit.amount_inr)} />
          <Row label="UTR"        value={deposit.utr ?? "—"} mono />
          <Row
            label="Status"
            value={<span className="badge-pending">Pending review</span>}
          />
        </div>
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
        <Link to="/deposits">
          <Button>
            View My Deposits <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
        <Link to="/dashboard">
          <Button variant="outline">Go to Dashboard</Button>
        </Link>
      </div>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="text-muted">{label}</span>
      <span className={cn("text-right text-content font-medium", mono && "font-mono text-xs break-all")}>
        {value}
      </span>
    </div>
  );
}

// ── Shared nav buttons ────────────────────────────────────────────────────────
function NavButtons({ onBack, onNext, nextLabel = "Continue" }: { onBack: () => void; onNext: () => void; nextLabel?: string }) {
  return (
    <div className="mt-6 flex items-center justify-between gap-3">
      <Button variant="outline" onClick={onBack}>
        <ArrowLeft className="h-4 w-4" /> Back
      </Button>
      <Button onClick={onNext}>
        {nextLabel} <ArrowRight className="h-4 w-4" />
      </Button>
    </div>
  );
}
