/**
 * /invest — buy gold, silver or USDT by rupee amount, plus Diamond VIP.
 *
 * Diamond VIP is priced by the admin per carat and has a high minimum. Every
 * investment is paid from the wallet and carries the same lock-in period.
 */
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Crown, Lock, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { calcGramsEstimate, Decimal, formatGramsShort, formatINRDisplay, parseDecimal } from "@/lib/money";
import { metalBgClass, metalColor, metalIcon, metalLabel, quantityUnit } from "@/lib/metals";
import { formatDate, formatDateTime } from "@/lib/time";
import { usePrice } from "@/hooks/usePrice";
import type { Metal, PurchaseConfig } from "@/types";
import {
  ConfirmPurchaseDialog,
  PURCHASE_CONFIG_KEY,
  PurchaseHistory,
  WalletBar,
  usePurchaseConfig,
  type PendingPurchase,
} from "../buy/shared";
import { OfferSlideshow, type OfferSlide } from "./OfferSlideshow";

type Investment = PurchaseConfig["investments"][number];
type AssetPrice = PurchaseConfig["prices"][Metal];

const unitName = (m: Metal) => (m === "usdt" ? "unit" : m === "diamond" ? "carat" : "gram");
const assetName = (m: Metal) => (m === "diamond" ? "Diamond VIP" : metalLabel(m));

export function InvestPage() {
  const { data: config, isLoading, isError } = usePurchaseConfig();
  const [searchParams] = useSearchParams();
  const [metal, setMetal] = useState<Metal>("gold");
  const [amountStr, setAmountStr] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingPurchase | null>(null);
  const [details, setDetails] = useState<Investment | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const formRef = useRef<HTMLElement>(null);
  const queryClient = useQueryClient();
  const { prices: live } = usePrice();

  /** "Invest now" on a plan card: pick the asset and bring the form into view. */
  function choosePlan(m: Metal) {
    setMetal(m);
    setError(null);
    setDetails(null);
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      document.getElementById("invest-amount")?.focus({ preventScroll: true });
    });
  }

  async function refresh() {
    setRefreshing(true);
    try {
      await queryClient.invalidateQueries({ queryKey: PURCHASE_CONFIG_KEY });
    } finally {
      setRefreshing(false);
    }
  }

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
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6">
      <RateHeader
        investments={config?.investments}
        prices={config?.prices}
        updatedAt={live?.gold?.fetched_at ?? live?.broadcast_at}
      />

      {isLoading ? (
        <div className="flex justify-center py-10">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-brand-500 border-t-transparent" />
        </div>
      ) : isError || !config ? (
        <p className="card p-6 text-sm text-red-400">Could not load investment options. Please refresh the page.</p>
      ) : (
        <>
          <OfferSlideshow slides={buildOffers(config)} />

          <div className="flex justify-end">
            <Button variant="outline" size="sm" onClick={refresh} disabled={refreshing}>
              <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} /> Refresh
            </Button>
          </div>

          <section>
            <h1 className="text-xl font-bold font-display text-content">Invest with Skygolds</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Put any amount from your wallet into gold, silver or USDT at the live rate, or join
              Diamond VIP. Your holding is credited the moment you confirm.
            </p>
          </section>

          <WalletBar balance={config.wallet_balance_inr} />

          <section>
            <h2 className="text-lg font-semibold text-content">Investment Plans</h2>
            <p className="mt-1 text-sm text-muted">Choose the plan that suits you.</p>
            <PlanCarousel
              investments={config.investments}
              prices={config.prices}
              lockInDays={config.lock_in_days}
              selected={metal}
              onKnowMore={setDetails}
              onInvest={choosePlan}
            />
          </section>

          <section ref={formRef} className="card scroll-mt-20 p-5">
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

      {details && config && (
        <PlanDetailsDialog
          inv={details}
          price={config.prices[details.metal]}
          lockInDays={config.lock_in_days}
          onClose={() => setDetails(null)}
          onInvest={() => choosePlan(details.metal)}
        />
      )}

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

/** Slides are built from live settings so an offer never shows a stale number. */
function buildOffers(config: PurchaseConfig): OfferSlide[] {
  const onSale = config.investments.filter((i) => config.prices[i.metal]);
  const regular = onSale.filter((i) => !i.vip);
  const vip = onSale.find((i) => i.vip);
  const slides: OfferSlide[] = [];

  if (regular.length > 0) {
    const lowest = regular.reduce((a, b) => (parseDecimal(b.min_inr).lt(parseDecimal(a.min_inr)) ? b : a));
    slides.push({
      id: "start",
      eyebrow: "Start small",
      title: `Invest from just ${formatINRDisplay(lowest.min_inr)}`,
      body: `${regular.map((i) => metalLabel(i.metal)).join(", ")} at the live rate, straight from your wallet.`,
      tone: "gold",
    });
  }
  if (vip) {
    slides.push({
      id: "vip",
      eyebrow: "Diamond VIP",
      title: "A plan for our VIP members",
      body: `Diamond by the carat, from ${formatINRDisplay(vip.min_inr)}.`,
      tone: "brand",
    });
  }
  slides.push({
    id: "refer",
    eyebrow: "Refer & earn",
    title: "Earn when your friends invest",
    body: "Share your referral code and get a commission on every purchase your team makes.",
    tone: "navy",
    cta: { label: "My referrals", to: "/referrals" },
  });
  slides.push({
    id: "coins",
    eyebrow: "Coins & bars",
    title: "Buy gold and silver by weight",
    body: "Fixed-weight coins and bars at the same live rate.",
    tone: "silver",
    cta: { label: "Go to Buy", to: "/buy" },
  });
  return slides;
}

// ── Rate header ───────────────────────────────────────────────────────────────

interface RateHeaderProps {
  investments: Investment[] | undefined;
  prices: PurchaseConfig["prices"] | undefined;
  updatedAt: string | undefined;
}

function RateHeader({ investments, prices, updatedAt }: RateHeaderProps) {
  return (
    <div>
      <div className="rounded-2xl bg-brand-gradient px-4 pb-16 pt-5 text-center">
        <p className="text-sm font-medium text-white">
          {updatedAt ? `Rate updated on ${formatDateTime(updatedAt)}` : "Live rates"}
        </p>
      </div>
      <div className="-mt-12 grid grid-cols-2 gap-3 px-3 sm:grid-cols-4">
        {(investments ?? []).map((inv) => {
          const price = prices?.[inv.metal];
          return (
            <div key={inv.metal} className="card flex items-center gap-3 p-3 shadow-card-hover sm:p-4">
              <span
                className={cn(
                  "flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full text-base",
                  metalBgClass(inv.metal)
                )}
              >
                {metalIcon(inv.metal)}
              </span>
              <div className="min-w-0 flex-1 text-right">
                <p className="text-sm font-medium text-content">{metalLabel(inv.metal)} Rate</p>
                <p className={cn("truncate text-base font-bold tabular", metalColor(inv.metal))}>
                  {price ? formatINRDisplay(price.buy_price) : "—"}
                </p>
                <p className="text-xs text-muted">
                  {price ? `Per ${unitName(inv.metal)}${price.is_stale ? " · delayed" : ""}` : "Not on sale"}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Plan cards ────────────────────────────────────────────────────────────────

const planGradient: Record<Metal, string> = {
  gold: "bg-gold-gradient",
  silver: "bg-gradient-to-br from-silver-600 to-silver-400",
  usdt: "bg-gradient-to-br from-teal-700 to-teal-500",
  diamond: "bg-brand-gradient",
};

const planTagline: Record<Metal, string> = {
  gold: "Easy | Flexible | Convenient.",
  silver: "Affordable | Flexible.",
  usdt: "Dollar-linked | Simple.",
  diamond: "Exclusive | By the carat.",
};

interface PlanCarouselProps {
  investments: Investment[];
  prices: PurchaseConfig["prices"];
  lockInDays: number;
  selected: Metal;
  onKnowMore: (inv: Investment) => void;
  onInvest: (metal: Metal) => void;
}

function PlanCarousel({ investments, prices, lockInDays, selected, onKnowMore, onInvest }: PlanCarouselProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);

  function onScroll() {
    const track = trackRef.current;
    if (!track) return;
    const cards = Array.from(track.children) as HTMLElement[];
    const left = track.scrollLeft + track.offsetLeft;
    let nearest = 0;
    cards.forEach((c, i) => {
      if (Math.abs(c.offsetLeft - left) < Math.abs(cards[nearest].offsetLeft - left)) nearest = i;
    });
    setActive(nearest);
  }

  function goTo(i: number) {
    const card = trackRef.current?.children[i] as HTMLElement | undefined;
    card?.scrollIntoView({ behavior: "smooth", inline: "start", block: "nearest" });
  }

  return (
    <>
      <div
        ref={trackRef}
        onScroll={onScroll}
        className="-mx-4 mt-4 flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-px-4 px-4 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {investments.map((inv) => {
          const price = prices[inv.metal];
          return (
            <article
              key={inv.metal}
              className={cn(
                "flex w-[85%] flex-shrink-0 snap-start flex-col overflow-hidden rounded-2xl border bg-surface shadow-card sm:w-[22rem]",
                selected === inv.metal ? "border-brand-500" : "border-hairline"
              )}
            >
              <div className={cn("flex flex-1 items-center gap-3 p-5 text-white", planGradient[inv.metal])}>
                <div className="min-w-0 flex-1">
                  <span className="inline-flex items-center gap-1 rounded bg-black/25 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide">
                    {inv.vip && <Crown className="h-3 w-3" />}
                    {inv.vip ? "VIP" : "Skygolds"}
                  </span>
                  <h3 className="mt-3 text-lg font-bold uppercase tracking-wide">
                    {assetName(inv.metal)} {inv.vip ? "" : "Investment"}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-white/90">
                    {planTagline[inv.metal]}
                    <br />
                    Start with just {formatINRDisplay(inv.min_inr)}
                    {lockInDays > 0 && (
                      <>
                        {" | "}
                        {lockInDays}-day lock-in
                      </>
                    )}
                  </p>
                </div>
                <span className="flex h-20 w-20 flex-shrink-0 flex-col items-center justify-center rounded-full border-2 border-dashed border-white/60 bg-white/15 text-center">
                  <span className="text-xl leading-none">{metalIcon(inv.metal)}</span>
                  <span className="mt-1 text-[10px] font-bold uppercase leading-tight tracking-wide">
                    {metalLabel(inv.metal)}
                  </span>
                </span>
              </div>
              <div className="grid grid-cols-2 divide-x divide-hairline">
                <button
                  type="button"
                  onClick={() => onKnowMore(inv)}
                  className="px-3 py-3.5 text-sm font-medium text-muted transition-colors hover:text-content focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
                >
                  Know More
                </button>
                <button
                  type="button"
                  onClick={() => onInvest(inv.metal)}
                  disabled={!price}
                  className="px-3 py-3.5 text-sm font-semibold text-brand-400 transition-colors hover:text-brand-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:text-muted"
                >
                  {price ? "Invest Now" : "Not on sale"}
                </button>
              </div>
            </article>
          );
        })}
      </div>
      <div className="mt-3 flex justify-center gap-1.5">
        {investments.map((inv, i) => (
          <button
            key={inv.metal}
            type="button"
            aria-label={`Show ${assetName(inv.metal)} plan`}
            aria-current={i === active}
            onClick={() => goTo(i)}
            className={cn(
              "h-2 rounded-full transition-all",
              i === active ? "w-6 bg-brand-500" : "w-2 bg-hairline hover:bg-muted"
            )}
          />
        ))}
      </div>
    </>
  );
}

interface PlanDetailsProps {
  inv: Investment;
  price: AssetPrice;
  lockInDays: number;
  onClose: () => void;
  onInvest: () => void;
}

function PlanDetailsDialog({ inv, price, lockInDays, onClose, onInvest }: PlanDetailsProps) {
  const max = parseDecimal(inv.max_inr);
  const rows: [string, string][] = [
    ["Today's rate", price ? `${formatINRDisplay(price.buy_price)} per ${unitName(inv.metal)}` : "Not on sale yet"],
    ["Minimum", formatINRDisplay(inv.min_inr)],
    ...(max.gt(0) ? ([["Maximum", formatINRDisplay(max)]] as [string, string][]) : []),
    ["Lock-in", lockInDays > 0 ? `${lockInDays} days` : "None"],
    ["Paid from", "Your wallet"],
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div
        className="card-glass mx-4 w-full max-w-md animate-slide-up space-y-4 p-6"
        role="dialog"
        aria-modal="true"
        aria-labelledby="plan-details-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="plan-details-title" className="text-base font-semibold text-content">
            {assetName(inv.metal)}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="text-muted hover:text-content">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-2 rounded-xl border border-hairline bg-surface p-4 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-3">
              <span className="text-muted">{label}</span>
              <span className="tabular text-content">{value}</span>
            </div>
          ))}
        </div>
        <p className="text-xs leading-relaxed text-muted">
          You choose a rupee amount; we convert it at the live rate when you confirm and add the{" "}
          {unitName(inv.metal)}s to your holding.
          {lockInDays > 0 && ` You can sell back after the ${lockInDays}-day lock-in.`}
        </p>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button onClick={onInvest} disabled={!price}>Invest Now</Button>
        </div>
      </div>
    </div>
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
