import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, ArrowRight, Briefcase, History, ShoppingCart, Users2, Wallet, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { getMe } from "@/api/auth";
import { useDashboard } from "@/hooks/useDashboard";
import { usePrice } from "@/hooks/usePrice";
import { formatINRDisplay, formatGramsShort, parseDecimal } from "@/lib/money";
import { metalLabel, quantityUnit, ALL_METALS } from "@/lib/metals";
import { formatDateTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { Metal, PriceBroadcast, User } from "@/types";

const statusBadge: Record<string, string> = {
  pending:   "badge-pending",
  approved:  "badge-approved",
  rejected:  "badge-rejected",
  cancelled: "badge-cancelled",
  reversed:  "badge-reversed",
};

/** Round "logo" disc per asset, like the site logos in an accounts list. */
const DISC: Record<Metal, { ring: string; bg: string; text: string; symbol: string }> = {
  gold:     { ring: "ring-amber-300",  bg: "bg-gradient-to-br from-amber-300 to-amber-500", text: "text-amber-950", symbol: "Au" },
  silver:   { ring: "ring-slate-300",  bg: "bg-gradient-to-br from-slate-200 to-slate-400", text: "text-slate-800", symbol: "Ag" },
  usdt:     { ring: "ring-teal-300",   bg: "bg-gradient-to-br from-teal-400 to-teal-600",   text: "text-white",     symbol: "₮" },
  diamond:  { ring: "ring-sky-300",    bg: "bg-gradient-to-br from-sky-300 to-indigo-500",  text: "text-white",     symbol: "◆" },
};

function MetalDisc({ metal, size = "md" }: { metal: Metal; size?: "md" | "lg" }) {
  const d = DISC[metal];
  return (
    <span
      className={cn(
        "flex flex-shrink-0 items-center justify-center rounded-full ring-2 ring-offset-2 ring-offset-white font-bold",
        d.ring, d.bg, d.text,
        size === "lg" ? "h-14 w-14 text-lg" : "h-12 w-12 text-base"
      )}
      aria-hidden
    >
      {d.symbol}
    </span>
  );
}

function SectionTitle({ icon: Icon, children }: { icon: React.ElementType; children: React.ReactNode }) {
  return (
    <h1 className="flex items-center gap-2.5 text-2xl font-semibold text-content">
      <Icon className="h-6 w-6" fill="currentColor" strokeWidth={1.5} />
      {children}
    </h1>
  );
}

function priceFor(prices: PriceBroadcast | null, metal: Metal) {
  return prices?.[metal] ?? null;
}

export function DashboardPage() {
  const { data, isLoading } = useDashboard();
  const { data: me } = useQuery<{ user: User }>({ queryKey: ["me", "profile"], queryFn: getMe });
  const { prices } = usePrice();
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const incompleteFields: string[] = [];
  if (me?.user && !me.user.address) incompleteFields.push("address");
  if (me?.user && !me.user.phone) incompleteFields.push("phone number");
  const showBanner = !bannerDismissed && incompleteFields.length > 0;

  const holdingOf = (m: Metal) => data?.holdings.find((h) => h.metal === m);
  const held = ALL_METALS.filter((m) => parseDecimal(holdingOf(m)?.grams ?? "0").gt(0));
  const notHeld = ALL_METALS.filter((m) => !held.includes(m));

  if (isLoading) {
    return (
      <div className="space-y-5">
        <div className="skeleton h-8 w-40" />
        <div className="skeleton h-64 rounded-2xl" />
        <div className="skeleton h-48 rounded-2xl" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SectionTitle icon={Briefcase}>Portfolio</SectionTitle>

      {/* Profile completion banner */}
      {showBanner && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <AlertCircle className="h-5 w-5 text-amber-400 flex-shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-amber-300">Complete your profile</p>
            <p className="mt-0.5 text-xs text-muted">
              Your {incompleteFields.join(" and ")} {incompleteFields.length === 1 ? "is" : "are"} missing.{" "}
              <Link to="/profile" className="font-medium text-brand-600 underline underline-offset-2">
                Update now →
              </Link>
            </p>
          </div>
          <button
            onClick={() => setBannerDismissed(true)}
            className="text-muted hover:text-content transition-colors flex-shrink-0"
            aria-label="Dismiss"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Quick totals */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <Link to="/wallet" className="card p-4 sm:p-5 flex items-center gap-3 hover:border-brand-300 transition-colors">
          <span className="hidden sm:flex h-11 w-11 rounded-full bg-brand-50 text-brand-600 items-center justify-center flex-shrink-0">
            <Wallet className="h-5 w-5" />
          </span>
          <span className="min-w-0">
            <span className="block text-xs text-muted">Wallet balance</span>
            <span className="block text-base sm:text-xl font-semibold tabular text-content break-all">
              {formatINRDisplay(data?.wallet_balance_inr ?? "0")}
            </span>
          </span>
        </Link>
        <Link to="/referrals" className="card p-4 sm:p-5 flex items-center gap-3 hover:border-brand-300 transition-colors">
          <span className="hidden sm:flex h-11 w-11 rounded-full bg-green-50 text-green-600 items-center justify-center flex-shrink-0">
            <Users2 className="h-5 w-5" />
          </span>
          <span className="min-w-0">
            <span className="block text-xs text-muted">Referral earnings</span>
            <span className="block text-base sm:text-xl font-semibold tabular text-content break-all">
              {formatINRDisplay(data?.total_referral_earnings_inr ?? "0")}
            </span>
          </span>
        </Link>
      </div>

      {/* My Holdings — like "My Accounts" */}
      <section className="card p-5 sm:p-6">
        <h2 className="text-2xl font-semibold text-content mb-4">My Holdings</h2>
        {held.length === 0 ? (
          <p className="py-6 text-sm text-muted">
            You don&apos;t hold anything yet. Add money to your wallet, then pick an asset below.
          </p>
        ) : (
          <div className="divide-y divide-hairline">
            {held.map((m) => {
              const h = holdingOf(m)!;
              const p = priceFor(prices, m);
              return (
                <div key={m} className="py-5 first:pt-0 last:pb-0">
                  <div className="flex items-center gap-3">
                    <MetalDisc metal={m} />
                    <div className="min-w-0">
                      <p className="text-xl font-medium text-content">{metalLabel(m)}</p>
                      <p className="text-sm text-muted tabular">
                        {formatGramsShort(h.grams)} {quantityUnit(m)} held
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm text-muted">
                      Invested <span className="font-medium text-content tabular">{formatINRDisplay(h.invested_inr)}</span>
                    </p>
                    <p className="rounded border border-hairline bg-white px-2 py-1 text-sm text-muted shadow-sm tabular">
                      Buy: <span className="font-semibold text-content">{p ? formatINRDisplay(p.buy_price) : "—"}</span>
                      <span className="mx-1.5 text-hairline">|</span>
                      Sell: <span className="font-semibold text-content">{p ? formatINRDisplay(p.sell_price) : "—"}</span>
                    </p>
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-2">
                    <Link to={`/invest?metal=${m}`}>
                      <Button variant="deposit" className="w-full h-11 text-base">Buy</Button>
                    </Link>
                    <Link to={`/withdrawals?metal=${m}`}>
                      <Button variant="withdraw" className="w-full h-11 text-base">Sell</Button>
                    </Link>
                    <Link to="/wallet">
                      <Button variant="warning" className="w-full h-11 text-base">
                        <History className="h-4 w-4 hidden sm:inline" />
                        History
                      </Button>
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Start investing — like "Create Account" */}
      {notHeld.length > 0 && (
        <section className="card p-5 sm:p-6">
          <h2 className="text-2xl font-semibold text-content mb-4">
            {held.length === 0 ? "Start Investing" : "Add to Portfolio"}
          </h2>
          <div className="divide-y divide-hairline">
            {notHeld.map((m) => {
              const p = priceFor(prices, m);
              return (
                <div key={m} className="py-5 first:pt-0 last:pb-0">
                  <div className="flex items-center gap-4">
                    <MetalDisc metal={m} size="lg" />
                    <div className="min-w-0">
                      <p className="text-lg text-content">{metalLabel(m)}</p>
                      <p className="text-sm text-muted tabular">
                        {p ? `${formatINRDisplay(p.buy_price)} per ${m === "usdt" ? "unit" : m === "diamond" ? "carat" : "gram"}` : "Price loading…"}
                      </p>
                    </div>
                  </div>
                  <Link to={`/invest?metal=${m}`} className="mt-3 block">
                    <Button className="w-full h-11 text-base font-bold uppercase tracking-wider bg-brand-500 bg-none hover:bg-brand-600 shadow-sm">
                      <ShoppingCart className="h-4 w-4" />
                      Buy {metalLabel(m)}
                    </Button>
                  </Link>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Recent deposits */}
      {(data?.recent_deposits?.length ?? 0) > 0 && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>Recent Deposits</CardTitle>
              <Link
                to="/deposits"
                className="text-xs text-brand-600 hover:text-brand-700 font-medium flex items-center gap-1 transition-colors"
              >
                View all <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            <div className="divide-y divide-hairline">
              {data?.recent_deposits.map((d) => (
                <Link
                  key={d.id}
                  to={`/deposits/${d.id}`}
                  className="flex items-center justify-between gap-3 py-3 hover:bg-black/[0.02] -mx-2 px-2 rounded-lg"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-brand-500/15 text-brand-300 flex-shrink-0">
                      <Wallet className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-content">Wallet top-up</p>
                      <p className="text-xs text-muted truncate">{formatDateTime(d.submitted_at)}</p>
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="text-sm font-semibold tabular text-content">{formatINRDisplay(d.amount_inr)}</p>
                    <span className={statusBadge[d.status] ?? "badge-pending"}>{d.status}</span>
                  </div>
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

    </div>
  );
}

function MetalDiscSmall({ metal }: { metal: Metal }) {
  const d = DISC[metal] ?? DISC.gold;
  return (
    <span className={cn("h-9 w-9 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0", d.bg, d.text)} aria-hidden>
      {d.symbol}
    </span>
  );
}
