/**
 * /invest — buy gold, silver or USDT by rupee amount, plus Diamond VIP.
 *
 * Diamond VIP is priced by the admin per carat and has a high minimum. Every
 * investment is paid from the wallet and carries the same lock-in period.
 */
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertCircle, Crown, Lock } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { calcGramsEstimate, Decimal, formatGramsShort, formatINRDisplay, parseDecimal } from "@/lib/money";
import { metalBgClass, metalColor, metalIcon, metalLabel, quantityUnit } from "@/lib/metals";
import { formatDate } from "@/lib/time";
import type { Metal, PurchaseConfig } from "@/types";
import {
  ConfirmPurchaseDialog,
  PurchaseHistory,
  WalletBar,
  usePurchaseConfig,
  type PendingPurchase,
} from "../buy/shared";

const unitName = (m: Metal) => (m === "usdt" ? "unit" : m === "diamond" ? "carat" : "gram");
const assetName = (m: Metal) => (m === "diamond" ? "Diamond VIP" : metalLabel(m));

export function InvestPage() {
  const { data: config, isLoading, isError } = usePurchaseConfig();
  const [searchParams] = useSearchParams();
  const [metal, setMetal] = useState<Metal>("gold");
  const [amountStr, setAmountStr] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingPurchase | null>(null);

  // ?metal=silver preselects the asset (dashboard buttons link here)
  useEffect(() => {
    const wanted = searchParams.get("metal");
    const match = config?.investments.find((i) => i.metal === wanted);
    if (match) setMetal(match.metal);
  }, [searchParams, config]);

  const selected = config?.investments.find((i) => i.metal === metal);
  const price = config?.prices[metal] ?? null;

  let amount: Decimal | null = null;
  try {
    amount = amountStr ? new Decimal(amountStr) : null;
  } catch {
    amount = null;
  }
  const units = amount && price && amount.gt(0) ? calcGramsEstimate(amount, price.buy_price) : null;

  function submit() {
    if (!selected || !config) return;
    if (!price) { setError(`${assetName(metal)} is not available right now.`); return; }
    if (!amount || amount.lte(0)) { setError("Enter an amount"); return; }
    const min = parseDecimal(selected.min_inr);
    const max = parseDecimal(selected.max_inr);
    if (amount.lt(min)) { setError(`Minimum is ${formatINRDisplay(min)}`); return; }
    if (max.gt(0) && amount.gt(max)) { setError(`Maximum is ${formatINRDisplay(max)}`); return; }
    if (!units || units.lte(0)) { setError("Amount is too small"); return; }
    setError(null);
    setPending({
      payload: { product: "investment", metal, amount_inr: amount.toFixed(2) },
      title: assetName(metal),
      detail: `≈ ${formatGramsShort(units)} ${quantityUnit(metal)}`,
      estimatedTotal: amount,
    });
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 py-6">
      <div>
        <h1 className="text-2xl font-bold font-display text-content">Invest</h1>
        <p className="mt-1 text-sm text-muted">
          Invest any amount from your wallet in gold, silver or USDT — or join Diamond VIP.
        </p>
      </div>

      <WalletBar balance={config?.wallet_balance_inr} />

      {isLoading ? (
        <div className="flex justify-center py-10">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-brand-500 border-t-transparent" />
        </div>
      ) : isError || !config ? (
        <p className="card p-6 text-sm text-red-400">Could not load investment options. Please refresh the page.</p>
      ) : (
        <>
          <section>
            <h2 className="mb-3 text-lg font-semibold text-content">Choose an asset</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {config.investments.map((inv) => (
                <AssetCard
                  key={inv.metal}
                  inv={inv}
                  price={config.prices[inv.metal]}
                  selected={metal === inv.metal}
                  onSelect={() => { setMetal(inv.metal); setError(null); }}
                />
              ))}
            </div>
          </section>

          <section className="card p-5">
            <h2 className="text-lg font-semibold text-content">
              Invest in {assetName(metal)}
            </h2>

            <label htmlFor="invest-amount" className="mt-4 block text-sm font-medium text-content">
              Amount (INR)
            </label>
            <div className="relative mt-1.5">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-base font-medium text-muted">₹</span>
              <input
                id="invest-amount"
                type="number"
                inputMode="decimal"
                min="0"
                step="1"
                value={amountStr}
                onChange={(e) => { setAmountStr(e.target.value); setError(null); }}
                placeholder={selected ? `Minimum ${formatINRDisplay(selected.min_inr)}` : ""}
                className={cn(
                  "block w-full rounded-lg border bg-surface-2 py-2.5 pl-8 pr-4 text-base text-content placeholder:text-muted",
                  "focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500 transition-colors",
                  error ? "border-red-500/60" : "border-hairline"
                )}
              />
            </div>
            {error && (
              <p className="mt-1.5 flex items-center gap-1 text-sm text-red-400">
                <AlertCircle className="h-4 w-4 flex-shrink-0" /> {error}
              </p>
            )}
            {selected && (
              <p className="mt-1.5 text-xs text-muted">
                Range: {formatINRDisplay(selected.min_inr)} – {formatINRDisplay(selected.max_inr)}
              </p>
            )}

            <div className="mt-4 rounded-xl border border-hairline bg-surface-2 px-4 py-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm text-muted">You get about</span>
                <span className={cn("text-lg font-bold tabular", metalColor(metal))}>
                  {units ? `${formatGramsShort(units)} ${quantityUnit(metal)}` : "—"}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-muted">
                {price
                  ? `at ${formatINRDisplay(price.buy_price)} per ${unitName(metal)}${price.is_stale ? " (delayed)" : ""}`
                  : `${assetName(metal)} is not on sale right now.`}
              </p>
            </div>

            {config.lock_in_days > 0 && (
              <p className="mt-3 flex items-start gap-2 text-xs text-muted">
                <Lock className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
                <span>Every investment has a {config.lock_in_days}-day lock-in before it can be sold back.</span>
              </p>
            )}

            <Button className="mt-5 w-full" size="lg" onClick={submit} disabled={!price}>
              Invest in {assetName(metal)}
            </Button>
          </section>

          <HoldingsCard config={config} />
        </>
      )}

      <PurchaseHistory />

      {pending && config && (
        <ConfirmPurchaseDialog
          pending={pending}
          balance={config.wallet_balance_inr}
          lockInDays={config.lock_in_days}
          onClose={() => setPending(null)}
          onDone={() => { setPending(null); setAmountStr(""); }}
        />
      )}
    </div>
  );
}

interface AssetCardProps {
  inv: PurchaseConfig["investments"][number];
  price: PurchaseConfig["prices"][Metal];
  selected: boolean;
  onSelect: () => void;
}

function AssetCard({ inv, price, selected, onSelect }: AssetCardProps) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "relative flex items-center gap-4 rounded-2xl border-2 p-4 text-left transition-all",
        "focus:outline-none focus:ring-2 focus:ring-brand-500/60",
        selected ? "border-brand-500 bg-brand-500/10" : "border-hairline bg-surface hover:border-brand-500/30",
        inv.vip && !selected && "border-sky-500/40"
      )}
    >
      <span className={cn("flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl text-lg", metalBgClass(inv.metal))}>
        {metalIcon(inv.metal)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-base font-bold text-content">{metalLabel(inv.metal)}</span>
          {inv.vip && (
            <span className="inline-flex items-center gap-1 rounded-full bg-gold-500/15 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-gold-300 ring-1 ring-gold-500/40">
              <Crown className="h-3 w-3" /> VIP
            </span>
          )}
        </span>
        <span className={cn("mt-0.5 block text-sm font-semibold tabular", metalColor(inv.metal))}>
          {price ? `${formatINRDisplay(price.buy_price)} / ${quantityUnit(inv.metal)}` : "Not on sale yet"}
        </span>
        <span className="mt-0.5 block text-xs text-muted">Minimum {formatINRDisplay(inv.min_inr)}</span>
      </span>
    </button>
  );
}

function HoldingsCard({ config }: { config: PurchaseConfig }) {
  const held = config.holdings.filter((h) => parseDecimal(h.units).gt(0));
  if (held.length === 0) return null;

  return (
    <section className="card p-5 sm:p-6">
      <h2 className="mb-4 text-lg font-semibold text-content">My Holdings</h2>
      <div className="divide-y divide-hairline">
        {held.map((h) => {
          const locked = parseDecimal(h.locked_units);
          const free = Decimal.max(parseDecimal(h.units).minus(locked), 0);
          const unit = quantityUnit(h.metal);
          return (
            <div key={h.metal} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="text-sm font-medium text-content">{assetName(h.metal)}</p>
                <p className="text-xs text-muted tabular">
                  {formatGramsShort(h.units)} {unit} held
                </p>
              </div>
              <div className="text-right text-xs tabular">
                <p className="text-green-400">{formatGramsShort(free)} {unit} can be sold</p>
                {locked.gt(0) && (
                  <p className="mt-0.5 inline-flex items-center gap-1 text-gold-300">
                    <Lock className="h-3 w-3" />
                    {formatGramsShort(locked)} {unit} locked
                    {h.next_unlock_at ? ` · next unlock ${formatDate(h.next_unlock_at)}` : ""}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
