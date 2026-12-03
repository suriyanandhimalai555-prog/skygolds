/**
 * /admin/referral-rules — supersede-model rule management.
 *
 * Admins never edit a rule in place; they publish a NEW effective-dated version.
 * Creating a version closes the current open-ended rule (server-side) so the
 * timeline stays unambiguous and past approvals keep the rule they ran under.
 */
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, RefreshCw, Power, X } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Sk } from "@/components/ui/Skeleton";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { ApiError } from "@/api/client";
import { listRules, createRuleVersion, deactivateRule } from "@/api/adminReferralRules";
import { formatDateTime } from "@/lib/time";
import type { AdminReferralRule, CreateRulePayload } from "@/types";

// A paired "commission type" hides the basis/payout fields and makes a unit
// mismatch impossible from the UI (the server rejects mismatches too).
type CommissionType = "inr" | "grams";
function typeToUnits(t: CommissionType): Pick<CreateRulePayload, "commission_basis" | "payout_form"> {
  return t === "inr"
    ? { commission_basis: "amount_inr", payout_form: "inr_wallet" }
    : { commission_basis: "grams", payout_form: "metal_grams" };
}

export function ReferralRulesPage() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [showForm, setShowForm] = useState(false);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["admin-referral-rules"],
    queryFn: listRules,
  });
  const rules = data?.data ?? [];

  const deactivate = useMutation({
    mutationFn: (id: string) => deactivateRule(id),
    onSuccess: () => {
      toast({ title: "Rule deactivated", variant: "success" });
      qc.invalidateQueries({ queryKey: ["admin-referral-rules"] });
    },
    onError: (e) =>
      toast({ title: "Failed", description: e instanceof ApiError ? e.message : "Error", variant: "error" }),
  });

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold font-display text-content">Referral Rules</h1>
          <p className="text-sm text-muted mt-0.5">
            {rules.length} version{rules.length === 1 ? "" : "s"} · publish a new version to change commissions
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => setShowForm((s) => !s)}>
            {showForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {showForm ? "Cancel" : "New version"}
          </Button>
        </div>
      </div>

      {showForm && (
        <NewVersionForm
          onDone={() => {
            setShowForm(false);
            qc.invalidateQueries({ queryKey: ["admin-referral-rules"] });
          }}
        />
      )}

      {isLoading ? (
        <div className="space-y-4">
          {[...Array(2)].map((_, i) => (
            <Card key={i}>
              <CardContent className="p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <Sk className="h-5 w-32 rounded" />
                  <Sk className="h-6 w-16 rounded-full" />
                </div>
                <div className="grid grid-cols-3 gap-4">
                  {[...Array(3)].map((_, j) => (
                    <div key={j} className="space-y-1.5">
                      <Sk className="h-3 w-16 rounded" />
                      <Sk className="h-5 w-24 rounded" />
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : rules.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-sm text-muted">No rules yet.</CardContent></Card>
      ) : (
        <div className="space-y-4">
          {rules.map((rule) => (
            <RuleCard
              key={rule.id}
              rule={rule}
              onDeactivate={() => deactivate.mutate(rule.id)}
              deactivating={deactivate.isPending}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function RuleCard({
  rule,
  onDeactivate,
  deactivating,
}: {
  rule: AdminReferralRule;
  onDeactivate: () => void;
  deactivating: boolean;
}) {
  const open = rule.effective_to === null;
  const live = rule.is_active && open;
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-semibold text-content">{rule.name}</h3>
              {live ? (
                <span className="badge-approved">active</span>
              ) : !rule.is_active ? (
                <span className="badge-rejected">inactive</span>
              ) : (
                <span className="badge-cancelled">superseded</span>
              )}
            </div>
            <p className="text-xs text-muted mt-1">
              {rule.commission_basis === "amount_inr" ? "INR (% of deposit → wallet)" : "Grams (% of grams → holdings)"}
              {" · "}depth {rule.max_depth}
              {" · "}{rule.qualifying_purchases === "every" ? "every deposit" : "first deposit only"}
              {" · "}inactive: {rule.inactive_ancestor_behavior}
            </p>
            <p className="text-xs text-muted mt-0.5">
              Effective {formatDateTime(rule.effective_from)}
              {rule.effective_to ? ` → ${formatDateTime(rule.effective_to)}` : " → open"}
            </p>
          </div>
          {live && (
            <Button variant="outline" size="sm" onClick={onDeactivate} disabled={deactivating}>
              <Power className="h-4 w-4" />
              Deactivate
            </Button>
          )}
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {rule.levels.map((l) => (
            <span
              key={l.id}
              className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-surface-2 px-2.5 py-1 text-xs"
            >
              <span className="text-muted">L{l.level}</span>
              <span className="font-medium text-content">{Number(l.percentage)}%</span>
            </span>
          ))}
        </div>

        {(rule.cap_per_deposit || rule.cap_daily || rule.cap_weekly || rule.cap_monthly) && (
          <p className="text-xs text-muted mt-2">
            Caps:
            {rule.cap_per_deposit && ` per-deposit ${rule.cap_per_deposit}`}
            {rule.cap_daily && ` daily ${rule.cap_daily}`}
            {rule.cap_weekly && ` weekly ${rule.cap_weekly}`}
            {rule.cap_monthly && ` monthly ${rule.cap_monthly}`}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function NewVersionForm({ onDone }: { onDone: () => void }) {
  const { toast } = useToast();

  const [name, setName] = useState("");
  const [type, setType] = useState<CommissionType>("inr");
  const [maxDepth, setMaxDepth] = useState(3);
  const [qualifying, setQualifying] = useState<"every" | "first_only">("every");
  const [inactiveBehavior, setInactiveBehavior] = useState<"skip" | "roll_up">("skip");
  const [minDeposit, setMinDeposit] = useState("0");
  const [sponsorMin, setSponsorMin] = useState("0");
  const [capPerDeposit, setCapPerDeposit] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(toLocalInput(new Date()));
  const [levels, setLevels] = useState<string[]>(["5", "2", "1"]);

  // keep the level-percentage rows in sync with max_depth
  function setDepth(n: number) {
    const d = Math.max(1, Math.min(50, n || 1));
    setMaxDepth(d);
    setLevels((prev) => {
      const next = prev.slice(0, d);
      while (next.length < d) next.push("0");
      return next;
    });
  }

  const create = useMutation({
    mutationFn: () => {
      const unitLabel = typeToUnits(type).commission_basis;
      void unitLabel;
      const payload: CreateRulePayload = {
        name: name.trim(),
        mode: "unilevel",
        ...typeToUnits(type),
        min_deposit_to_qualify: minDeposit || "0",
        qualifying_purchases: qualifying,
        max_depth: maxDepth,
        sponsor_min_own_purchase: sponsorMin || "0",
        inactive_ancestor_behavior: inactiveBehavior,
        cap_per_deposit: capPerDeposit.trim() ? capPerDeposit.trim() : null,
        cap_daily: null,
        cap_weekly: null,
        cap_monthly: null,
        effective_from: new Date(effectiveFrom).toISOString(),
        levels: levels.map((pct, i) => ({ level: i + 1, percentage: pct || "0" })),
      };
      return createRuleVersion(payload);
    },
    onSuccess: () => {
      toast({ title: "New version published", variant: "success" });
      onDone();
    },
    onError: (e) =>
      toast({
        title: "Could not publish",
        description: e instanceof ApiError ? e.message : "Error",
        variant: "error",
      }),
  });

  return (
    <Card>
      <CardContent className="p-5 space-y-4">
        <h3 className="font-semibold text-content">New rule version</h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Name">
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Unilevel v2" />
          </Field>
          <Field label="Commission type">
            <select className={inputCls} value={type} onChange={(e) => setType(e.target.value as CommissionType)}>
              <option value="inr">INR — % of deposit → INR wallet</option>
              <option value="grams">Grams — % of grams → metal holdings</option>
            </select>
          </Field>
          <Field label="Max depth (levels)">
            <input type="number" min={1} max={50} className={inputCls} value={maxDepth} onChange={(e) => setDepth(Number(e.target.value))} />
          </Field>
          <Field label="Qualifying purchases">
            <select className={inputCls} value={qualifying} onChange={(e) => setQualifying(e.target.value as "every" | "first_only")}>
              <option value="every">Every deposit</option>
              <option value="first_only">First deposit only</option>
            </select>
          </Field>
          <Field label="Inactive ancestor">
            <select className={inputCls} value={inactiveBehavior} onChange={(e) => setInactiveBehavior(e.target.value as "skip" | "roll_up")}>
              <option value="skip">Skip (burn the slot)</option>
              <option value="roll_up">Roll up (compress)</option>
            </select>
          </Field>
          <Field label="Min deposit to qualify (INR)">
            <input className={inputCls} value={minDeposit} onChange={(e) => setMinDeposit(e.target.value)} placeholder="0" />
          </Field>
          <Field label="Sponsor min own purchase (INR)">
            <input className={inputCls} value={sponsorMin} onChange={(e) => setSponsorMin(e.target.value)} placeholder="0" />
          </Field>
          <Field label={`Cap per deposit (${type === "inr" ? "INR" : "grams"}, optional)`}>
            <input className={inputCls} value={capPerDeposit} onChange={(e) => setCapPerDeposit(e.target.value)} placeholder="none" />
          </Field>
          <Field label="Effective from">
            <input type="datetime-local" className={inputCls} value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
          </Field>
        </div>

        <div>
          <label className="block text-xs font-medium text-muted mb-1.5">Level percentages</label>
          <div className="flex flex-wrap gap-3">
            {levels.map((pct, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <span className="text-xs text-muted w-6">L{i + 1}</span>
                <input
                  className={`${inputCls} w-24`}
                  value={pct}
                  onChange={(e) =>
                    setLevels((prev) => prev.map((p, j) => (j === i ? e.target.value : p)))
                  }
                  placeholder="%"
                />
              </div>
            ))}
          </div>
          <p className="text-xs text-muted mt-1.5">
            One percentage per level, contiguous from L1. Published version supersedes the current active rule.
          </p>
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onDone}>Cancel</Button>
          <Button size="sm" onClick={() => create.mutate()} disabled={!name.trim() || create.isPending} loading={create.isPending}>
            Publish version
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

const inputCls =
  "w-full border border-hairline rounded-lg bg-surface-2 text-content px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 transition-colors";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-muted mb-1">{label}</label>
      {children}
    </div>
  );
}

/** Date → value for <input type="datetime-local"> in local time. */
function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
