import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Settings2, Save, AlertCircle, CheckCircle2, Info, X, AlertTriangle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { cn } from "@/lib/utils";
import { getSettings, updateSetting } from "@/api/prices";
import { useSession } from "@/hooks/useAuth";
import type { SettingRow } from "@/types";

const GRP_LABELS: Record<string, string> = {
  price: "Price & Spreads",
  deposits: "Deposits",
  withdrawals: "Withdrawals",
  referrals: "Referrals",
  general: "General",
};

const GRP_ORDER = ["price", "deposits", "referrals", "withdrawals", "general"];

// ── Per-setting UI metadata ──────────────────────────────────────────────────
// `control` overrides the value_type-derived widget. `options` drives a
// dropdown (so admins pick, never type, enum values). `impact` is the plain
// explanation of what changing the value does. `warn` marks a high-impact
// setting that requires an explicit confirm before saving.
type Control = "toggle" | "select" | "number" | "text" | "json";
interface FieldMeta {
  control?: Control;
  label?: string;
  options?: { value: string; label: string }[];
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  impact?: string;
  warn?: boolean;
}

const FIELD_META: Record<string, FieldMeta> = {
  // ── Price ──────────────────────────────────────────────────────────────────
  "price.fetch_interval_seconds": {
    label: "Price fetch interval", unit: "sec", min: 5,
    impact: "How often the server polls the price provider. Lower = fresher prices but more provider API calls (mind rate limits).",
  },
  "price.broadcast_interval_seconds": {
    label: "Live broadcast interval", unit: "sec", min: 1,
    impact: "Minimum gap between live price pushes to browsers. Lower = snappier tickers, more socket traffic.",
  },
  "price.stale_threshold_minutes": {
    label: "Stale price threshold", unit: "min", min: 1, warn: true,
    impact: "If the cached price is older than this, deposit approvals are BLOCKED until a fresh price arrives. Lower = safer but more approvals blocked during a provider outage.",
  },
  "price.market_adjustment_percent": {
    label: "Market adjustment", unit: "%", step: 0.01, warn: true,
    impact: "Shifts the raw converted price up/down (duty, GST, dealer premium) before spreads. Affects BOTH buy and sell prices for every user, immediately.",
  },
  "price.buy_spread_percent": {
    label: "Buy spread", unit: "%", step: 0.01, min: 0, warn: true,
    impact: "Margin ADDED to the buy price. Higher = users pay more per gram and receive fewer grams for the same rupees. Applies to all new deposits immediately.",
  },
  "price.sell_spread_percent": {
    label: "Sell spread", unit: "%", step: 0.01, min: 0, warn: true,
    impact: "Margin SUBTRACTED from the sell price. Higher = users receive fewer rupees when selling metal back.",
  },
  "price.max_price_jump_percent": {
    label: "Max price jump guard", unit: "%", step: 0.1, min: 0,
    impact: "A single tick that moves more than this % is rejected as a glitch and the previous price is kept. Too low = valid fast moves rejected; too high = bad ticks accepted.",
  },
  // ── Deposits ─────────────────────────────────────────────────────────────
  "deposit.min_amount_gold_inr": {
    label: "Min gold deposit", unit: "₹", min: 0,
    impact: "Smallest rupee amount a user can deposit for gold in one transaction. Submissions below this are rejected.",
  },
  "deposit.max_amount_gold_inr": {
    label: "Max gold deposit", unit: "₹", min: 0,
    impact: "Largest rupee amount a user can deposit for gold in one transaction.",
  },
  "deposit.min_amount_silver_inr": {
    label: "Min silver deposit", unit: "₹", min: 0,
    impact: "Smallest rupee amount a user can deposit for silver in one transaction.",
  },
  "deposit.max_amount_silver_inr": {
    label: "Max silver deposit", unit: "₹", min: 0,
    impact: "Largest rupee amount a user can deposit for silver in one transaction.",
  },
  "deposit.min_amount_platinum_inr": {
    label: "Min platinum deposit", unit: "₹", min: 0,
    impact: "Smallest rupee amount a user can deposit for platinum in one transaction.",
  },
  "deposit.max_amount_platinum_inr": {
    label: "Max platinum deposit", unit: "₹", min: 0,
    impact: "Largest rupee amount a user can deposit for platinum in one transaction.",
  },
  "deposit.min_amount_usdt_inr": {
    label: "Min USDT deposit", unit: "₹", min: 0,
    impact: "Smallest rupee amount a user can deposit for USDT in one transaction.",
  },
  "deposit.max_amount_usdt_inr": {
    label: "Max USDT deposit", unit: "₹", min: 0,
    impact: "Largest rupee amount a user can deposit for USDT in one transaction.",
  },
  "deposit.rate_lock_mode": {
    label: "Rate lock mode", control: "select", warn: true,
    options: [
      { value: "at_approval", label: "At approval — live price when an admin approves" },
      { value: "at_submission", label: "At submission — price locked when the user submits" },
    ],
    impact: "When the buy rate is fixed for a deposit. 'At approval' (default) uses the live price the moment you approve. 'At submission' locks the price the instant the user submits, honoured for the window below — after that, approval is blocked and the user must resubmit.",
  },
  "deposit.rate_lock_window_minutes": {
    label: "Rate lock window", unit: "min", min: 1,
    impact: "Only used in 'At submission' mode: how long a submission-locked rate stays valid. After this, approval fails with RATE_LOCK_EXPIRED and the user must resubmit.",
  },
  "deposit.screenshot_max_bytes": {
    label: "Max screenshot size", unit: "bytes", min: 1024,
    impact: "Maximum proof-screenshot file size. Uploads larger than this are rejected (10485760 = 10 MB).",
  },
  "deposit.screenshot_allowed_types": {
    impact: "Allowed MIME types for proof screenshots (JSON array). Only change if you know the exact MIME strings.",
  },
  "deposit.payment_methods": {
    impact: "Payment methods shown to users on the deposit screen (JSON array).",
  },
  "deposit.payment_details": {
    warn: true,
    impact: "UPI / bank details shown to users when depositing (JSON object). Double-check every field — users pay real money to these accounts.",
  },
  // ── Withdrawals ──────────────────────────────────────────────────────────
  "withdrawal.min_amount_inr": {
    label: "Min withdrawal", unit: "₹", min: 0,
    impact: "Smallest INR wallet withdrawal a user can request.",
  },
  "withdrawal.processing_notes": {
    label: "Processing notes",
    impact: "Free text shown to users about how long withdrawals take.",
  },
  // ── Referrals ────────────────────────────────────────────────────────────
  "referral.max_depth": {
    label: "Referral depth", unit: "levels", min: 1, max: 10, warn: true,
    impact: "How many upline levels a deposit's commissions can reach (1–10). Higher = deeper payouts and slightly heavier approval queries. Levels beyond your rule's configured percentages earn nothing.",
  },
  // ── General ──────────────────────────────────────────────────────────────
  "general.site_name": { label: "Site name", impact: "Platform name shown across the UI." },
  "general.support_email": { label: "Support email", impact: "Support email address shown to users." },
  "general.support_phone": { label: "Support phone", impact: "Support phone shown to users. Leave blank to hide it." },
  "general.maintenance_mode": {
    label: "Maintenance mode", control: "toggle", warn: true,
    impact: "When ON, all non-admin users are locked out and shown a maintenance message. Turn ON only during planned maintenance.",
  },
  "general.registration_open": {
    label: "Registration open", control: "toggle",
    impact: "When OFF, new sign-ups are blocked. Existing users are unaffected.",
  },
};

function controlFor(row: SettingRow, meta: FieldMeta): Control {
  if (meta.control) return meta.control;
  if (row.value_type === "bool") return "toggle";
  if (row.value_type === "number") return "number";
  if (row.value_type === "json") return "json";
  return "text";
}

/** Render a setting's stored value as an editable string. */
function toEditString(row: SettingRow): string {
  if (row.value_type === "json") return JSON.stringify(row.value ?? null, null, 2);
  if (row.value_type === "bool") return row.value === true || row.value === "true" ? "true" : "false";
  return String(row.value ?? "");
}

/** Human-readable display of the current value for the read-only view. */
function toDisplayString(row: SettingRow, meta: FieldMeta): string {
  if (row.value_type === "bool") return row.value === true || row.value === "true" ? "On" : "Off";
  if (row.value_type === "json") return JSON.stringify(row.value ?? null);
  const opt = meta.options?.find((o) => o.value === String(row.value));
  if (opt) return opt.label;
  return `${row.value ?? ""}${meta.unit ? ` ${meta.unit}` : ""}`;
}

const selectClass =
  "flex h-8 w-full rounded-lg border border-hairline bg-surface-2 px-3 text-sm text-content " +
  "focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/25 transition-colors " +
  "disabled:cursor-not-allowed disabled:opacity-50";

function SettingField({ row, isSuperAdmin }: { row: SettingRow; isSuperAdmin: boolean }) {
  const qc = useQueryClient();
  const meta = FIELD_META[row.key] ?? {};
  const control = controlFor(row, meta);

  const rawValue = toEditString(row);
  const [editValue, setEditValue] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const mutation = useMutation({
    mutationFn: (v: unknown) => updateSetting(row.key, v),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin", "settings"] });
      setEditValue(null);
      setConfirming(false);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    },
  });

  const displayValue = editValue ?? rawValue;
  const isDirty = editValue !== null && editValue !== rawValue;

  const change = (v: string) => {
    setEditValue(v);
    setConfirming(false);
    setLocalError(null);
  };
  const cancel = () => {
    setEditValue(null);
    setConfirming(false);
    setLocalError(null);
  };

  const commit = () => {
    // Coerce to the correct type before sending.
    let coerced: unknown;
    if (row.value_type === "number") {
      const n = Number(displayValue);
      if (displayValue.trim() === "" || Number.isNaN(n)) {
        setLocalError("Enter a valid number");
        return;
      }
      coerced = n;
    } else if (row.value_type === "bool") {
      coerced = displayValue === "true";
    } else if (row.value_type === "json") {
      try {
        coerced = JSON.parse(displayValue);
      } catch {
        setLocalError("Invalid JSON");
        return;
      }
    } else {
      coerced = displayValue;
    }

    // High-impact settings require a second, explicit confirm click.
    if (meta.warn && !confirming) {
      setConfirming(true);
      return;
    }
    mutation.mutate(coerced);
  };

  // ── Editable controls (super_admin) ────────────────────────────────────────
  const editor = () => {
    if (control === "toggle") {
      return (
        <div className="inline-flex rounded-lg border border-hairline overflow-hidden">
          {[
            { v: "false", label: "Off" },
            { v: "true", label: "On" },
          ].map((opt) => (
            <button
              key={opt.v}
              type="button"
              disabled={mutation.isPending}
              onClick={() => change(opt.v)}
              className={cn(
                "px-3 h-8 text-sm font-medium transition-colors",
                displayValue === opt.v
                  ? opt.v === "true"
                    ? "bg-green-600 text-white"
                    : "bg-surface-2 text-content"
                  : "bg-transparent text-muted hover:text-content hover:bg-white/5"
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      );
    }
    if (control === "select") {
      return (
        <select
          value={displayValue}
          onChange={(e) => change(e.target.value)}
          disabled={mutation.isPending}
          className={cn(selectClass, "w-72", isDirty && "border-brand-400 ring-1 ring-brand-400/25")}
        >
          {meta.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    }
    if (control === "json") {
      return (
        <textarea
          value={displayValue}
          onChange={(e) => change(e.target.value)}
          disabled={mutation.isPending}
          rows={4}
          spellCheck={false}
          className={cn(
            "w-72 rounded-lg border border-hairline bg-surface-2 px-3 py-2 text-xs font-mono text-content",
            "focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/25",
            isDirty && "border-brand-400 ring-1 ring-brand-400/25"
          )}
        />
      );
    }
    // number / text
    return (
      <div className="flex items-center gap-1.5">
        <Input
          type={control === "number" ? "number" : "text"}
          inputMode={control === "number" ? "decimal" : undefined}
          min={meta.min}
          max={meta.max}
          step={meta.step}
          value={displayValue}
          onChange={(e) => change(e.target.value)}
          className={cn(
            "w-40 text-sm text-right font-mono h-8",
            isDirty && "border-brand-400 ring-1 ring-brand-400/25"
          )}
          disabled={mutation.isPending}
        />
        {meta.unit && <span className="text-xs text-muted w-10">{meta.unit}</span>}
      </div>
    );
  };

  return (
    <div className="group flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-4 py-4 border-b border-hairline last:border-0">
      {/* Label + explanation */}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-content">
          {meta.label ?? row.key}
        </p>
        <p className="text-[11px] font-mono text-muted/70 mt-0.5">{row.key}</p>
        {meta.impact && (
          <div className="flex items-start gap-1.5 mt-1.5">
            <Info className="h-3.5 w-3.5 text-brand-400/70 flex-shrink-0 mt-0.5" />
            <p className="text-xs text-muted leading-relaxed">{meta.impact}</p>
          </div>
        )}
      </div>

      {/* Control */}
      <div className="flex flex-col items-start sm:items-end gap-2 flex-shrink-0">
        {isSuperAdmin ? (
          <>
            <div className="flex items-center gap-2">
              {editor()}
              {isDirty && !confirming && (
                <>
                  <Button size="sm" className="h-8 px-3" onClick={commit} disabled={mutation.isPending}>
                    <Save className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 w-8 p-0"
                    onClick={cancel}
                    disabled={mutation.isPending}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </>
              )}
              {saved && <CheckCircle2 className="h-4 w-4 text-green-400 flex-shrink-0" />}
              {mutation.isError && (
                <span title="Save failed">
                  <AlertCircle className="h-4 w-4 text-red-400 flex-shrink-0" />
                </span>
              )}
            </div>

            {localError && <p className="text-xs text-red-400">{localError}</p>}

            {/* Confirm step for high-impact settings */}
            {confirming && (
              <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2">
                <AlertTriangle className="h-4 w-4 text-amber-400 flex-shrink-0" />
                <span className="text-xs text-amber-200">Apply this change now?</span>
                <Button
                  size="sm"
                  variant="gold"
                  className="h-7 px-3"
                  onClick={commit}
                  loading={mutation.isPending}
                >
                  Confirm
                </Button>
                <Button size="sm" variant="ghost" className="h-7 px-2" onClick={cancel}>
                  Cancel
                </Button>
              </div>
            )}
          </>
        ) : (
          <span className="text-sm font-medium text-content bg-surface-2 px-3 py-1 rounded-lg border border-hairline">
            {toDisplayString(row, meta)}
          </span>
        )}
      </div>
    </div>
  );
}

export function AdminSettingsPage() {
  const { data: session } = useSession();
  const isSuperAdmin = session?.role === "super_admin";
  const [activeGrp, setActiveGrp] = useState<string>("price");

  const { data, isLoading, isError } = useQuery({
    queryKey: ["admin", "settings"],
    queryFn: () => getSettings(),
  });

  const grouped = data ? groupSettings(data.data) : {};

  return (
    <div className="space-y-6 pb-20 lg:pb-0">
      {/* Header */}
      <div>
        <div className="flex items-center gap-2 mb-1">
          <Settings2 className="h-5 w-5 text-brand-400" />
          <h1 className="text-xl font-bold font-display text-content">Settings</h1>
        </div>
        <p className="text-sm text-muted">
          Admin-editable business values. Each row explains what changes when you edit it, and every
          change is audit-logged.
          {!isSuperAdmin && (
            <span className="ml-2 font-medium" style={{ color: "#fcd34d" }}>
              (Read-only — super_admin role required to edit)
            </span>
          )}
        </p>
      </div>

      {/* Group tabs */}
      <div className="flex gap-1 overflow-x-auto pb-1 scrollbar-none">
        {GRP_ORDER.map((grp) => (
          <button
            key={grp}
            onClick={() => setActiveGrp(grp)}
            className={cn(
              "px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors",
              activeGrp === grp
                ? "bg-brand-gradient text-white shadow-glow"
                : "bg-surface-2 text-muted border border-hairline hover:bg-white/5 hover:text-content"
            )}
          >
            {GRP_LABELS[grp] ?? grp}
          </button>
        ))}
      </div>

      {isLoading && (
        <div className="space-y-3">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="h-16 skeleton rounded-xl" />
          ))}
        </div>
      )}

      {isError && (
        <Card>
          <CardContent className="py-10 text-center">
            <AlertCircle className="h-10 w-10 text-red-400/50 mx-auto mb-3" />
            <p className="text-sm text-red-400 font-medium">Failed to load settings</p>
          </CardContent>
        </Card>
      )}

      {!isLoading && !isError && (
        <Card>
          <CardHeader>
            <CardTitle>{GRP_LABELS[activeGrp] ?? activeGrp} Settings</CardTitle>
          </CardHeader>
          <CardContent className="pt-0 px-5 pb-5">
            {(grouped[activeGrp] ?? []).length === 0 ? (
              <p className="text-sm text-muted py-8 text-center">No settings in this group.</p>
            ) : (
              grouped[activeGrp].map((row) => (
                <SettingField key={row.key} row={row} isSuperAdmin={isSuperAdmin} />
              ))
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function groupSettings(rows: SettingRow[]): Record<string, SettingRow[]> {
  return rows.reduce<Record<string, SettingRow[]>>((acc, row) => {
    const g = row.grp ?? "general";
    (acc[g] ??= []).push(row);
    return acc;
  }, {});
}
