/**
 * Public landing page ("/"). Dark body under the blue header bar, wide caps
 * two-tone section headings with a short blue underline, carousels with round
 * blue arrow buttons. All copy describes real platform behaviour; prices come
 * from the public GET /prices feed (server-computed — never in the browser).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Banknote,
  ChevronLeft,
  ChevronRight,
  Coins,
  LineChart,
  Mail,
  Phone,
  ShieldCheck,
  Upload,
  Users2,
} from "lucide-react";
import { PublicLayout } from "@/components/layout/PublicLayout";
import { usePrice } from "@/hooks/usePrice";
import { usePublicConfig } from "@/hooks/usePublicConfig";
import { useSession } from "@/hooks/useAuth";
import { formatINRDisplay } from "@/lib/money";
import { fromNow } from "@/lib/time";
import { ALL_METALS, metalLabel } from "@/lib/metals";
import { cn } from "@/lib/utils";
import type { Metal } from "@/types";

// ── Shared bits ────────────────────────────────────────────────────────────────

function Heading({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h2 id={id} className="heading-wide scroll-mt-28">
      {children}
    </h2>
  );
}

function RoundArrow({
  dir,
  onClick,
  label,
  className,
}: {
  dir: "left" | "right";
  onClick: () => void;
  label: string;
  className?: string;
}) {
  const Icon = dir === "left" ? ArrowLeft : ArrowRight;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        "hidden sm:flex h-14 w-14 rounded-full bg-brand-500 text-gray-950 shadow-lg",
        "items-center justify-center hover:bg-brand-400 transition-colors flex-shrink-0",
        className
      )}
    >
      <Icon className="h-6 w-6" strokeWidth={2.5} />
    </button>
  );
}

// ── Hero banner carousel ───────────────────────────────────────────────────────

const SLIDES = [
  {
    eyebrow: "Digital gold & silver",
    title: "Own real metal, starting with any amount",
    body: "Add money to your wallet by UPI or bank transfer. Once we verify it, buy coins and bars or invest at the live, server-calculated rate.",
    cta: { to: "/register", label: "Start investing" },
    tint: "from-amber-500/30 via-amber-300/10",
    symbol: "Au",
  },
  {
    eyebrow: "Live market pricing",
    title: "Prices that follow the market, all day",
    body: "Buy and sell rates track international spot prices converted to INR per gram, refreshed automatically.",
    cta: { to: "/register", label: "See live prices" },
    tint: "from-brand-500/35 via-brand-400/10",
    symbol: "Ag",
  },
  {
    eyebrow: "Refer & earn",
    title: "Earn when the people you invite invest",
    body: "Share your referral link. When the people you refer buy or invest, commissions are credited to your wallet automatically.",
    cta: { to: "/register", label: "Get my referral link" },
    tint: "from-emerald-500/30 via-emerald-400/10",
    symbol: "₹",
  },
];

function HeroCarousel() {
  const [i, setI] = useState(0);
  const paused = useRef(false);
  const go = (d: number) => setI((x) => (x + d + SLIDES.length) % SLIDES.length);

  useEffect(() => {
    const t = setInterval(() => !paused.current && go(1), 6000);
    return () => clearInterval(t);
  }, []);

  const s = SLIDES[i];
  return (
    <section
      aria-roledescription="carousel"
      aria-label="Highlights"
      className="relative overflow-hidden rounded-3xl border border-brand-500/30 bg-[#0b1626]"
      onMouseEnter={() => (paused.current = true)}
      onMouseLeave={() => (paused.current = false)}
    >
      {/* tech-frame decoration */}
      <div className={cn("absolute inset-0 bg-gradient-to-br to-transparent transition-colors duration-700", s.tint)} />
      <div className="absolute inset-0 opacity-30 [background-image:repeating-linear-gradient(115deg,transparent_0_22px,rgba(90,166,240,0.18)_22px_24px)]" />
      <div className="absolute -right-16 -top-16 h-72 w-72 rounded-full border-[10px] border-brand-400/25" />
      <div className="absolute right-10 top-1/2 -translate-y-1/2 hidden md:flex h-44 w-44 lg:h-56 lg:w-56 rounded-full border-4 border-brand-400/60 bg-[#0b1626]/80 items-center justify-center shadow-[0_0_60px_rgba(90,166,240,0.35)]">
        <span className="font-wide text-5xl lg:text-6xl text-white">{s.symbol}</span>
      </div>

      <div key={i} className="relative px-12 sm:px-16 md:pr-72 lg:pr-80 py-10 sm:py-14 animate-fade-in">
        <p className="font-wide text-[11px] sm:text-xs uppercase tracking-[0.2em] text-brand-300">{s.eyebrow}</p>
        <h1 className="mt-3 text-2xl sm:text-4xl font-semibold text-white leading-tight">{s.title}</h1>
        <p className="mt-3 max-w-xl text-sm sm:text-base text-white/75">{s.body}</p>
        <Link
          to={s.cta.to}
          className="mt-6 inline-flex items-center gap-2 rounded-full bg-white px-6 h-11 text-sm font-bold uppercase tracking-wide text-gray-900 hover:bg-white/90"
        >
          {s.cta.label}
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>

      <button
        type="button"
        onClick={() => go(-1)}
        aria-label="Previous highlight"
        className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 p-1 text-white/90 hover:text-white"
      >
        <ChevronLeft className="h-8 w-8 sm:h-10 sm:w-10" strokeWidth={3} />
      </button>
      <button
        type="button"
        onClick={() => go(1)}
        aria-label="Next highlight"
        className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 p-1 text-white/90 hover:text-white"
      >
        <ChevronRight className="h-8 w-8 sm:h-10 sm:w-10" strokeWidth={3} />
      </button>

      <div className="absolute bottom-3 inset-x-0 flex justify-center gap-2">
        {SLIDES.map((_, n) => (
          <button
            key={n}
            type="button"
            aria-label={`Show highlight ${n + 1}`}
            aria-current={n === i}
            onClick={() => setI(n)}
            className={cn("h-1.5 rounded-full transition-all", n === i ? "w-6 bg-brand-400" : "w-2 bg-white/40")}
          />
        ))}
      </div>
    </section>
  );
}

// ── Section tabs (wide caps, active underline) ─────────────────────────────────

const TABS = [
  { id: "how-it-works", label: "How it works" },
  { id: "metals",       label: "Metals" },
  { id: "top",          label: "Home" },
  { id: "why-us",       label: "Why us" },
  { id: "contact",      label: "Contact us" },
];

function SectionTabs() {
  const [active, setActive] = useState("top");
  const jump = (id: string) => {
    setActive(id);
    if (id === "top") window.scrollTo({ top: 0, behavior: "smooth" });
    else document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return (
    <nav aria-label="Sections" className="hidden md:flex items-center justify-center gap-2 lg:gap-8">
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => jump(t.id)}
          className={cn(
            "font-wide uppercase whitespace-nowrap text-sm lg:text-lg text-white px-3 lg:px-6 pb-3 border-b-2 transition-colors",
            active === t.id ? "border-brand-400" : "border-transparent hover:text-brand-300"
          )}
        >
          {t.label}
        </button>
      ))}
    </nav>
  );
}

// ── Metals carousel ────────────────────────────────────────────────────────────

const METAL_STYLE: Record<Metal, { disc: string; symbol: string; note: string }> = {
  gold:     { disc: "from-amber-300 to-amber-600 text-amber-950", symbol: "Au", note: "24K, priced per gram" },
  silver:   { disc: "from-slate-200 to-slate-400 text-slate-800", symbol: "Ag", note: "999 fine, priced per gram" },
  usdt:     { disc: "from-teal-400 to-teal-600 text-white",       symbol: "₮",  note: "Priced per unit" },
  diamond:  { disc: "from-sky-300 to-indigo-500 text-white",      symbol: "◆",  note: "VIP, priced per carat" },
};

function MetalsCarousel() {
  const { prices } = usePrice();
  const track = useRef<HTMLDivElement>(null);
  const scroll = (dir: 1 | -1) => {
    const el = track.current;
    if (el) el.scrollBy({ left: dir * (el.clientWidth * 0.8), behavior: "smooth" });
  };

  return (
    <div className="flex items-center gap-2 sm:gap-4">
      <RoundArrow dir="left" label="Previous metals" onClick={() => scroll(-1)} />
      <div
        ref={track}
        className="flex-1 flex gap-4 overflow-x-auto snap-x snap-mandatory scroll-smooth py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {ALL_METALS.map((m) => {
          const p = prices?.[m];
          const st = METAL_STYLE[m];
          return (
            <article
              key={m}
              className="snap-start flex-shrink-0 w-[82%] sm:w-[46%] lg:w-[calc(25%-12px)] rounded-2xl border border-hairline bg-surface p-5 hover:border-brand-500/60 transition-colors"
            >
              <div className="flex items-center gap-3">
                <span className={cn("h-12 w-12 rounded-full bg-gradient-to-br flex items-center justify-center font-bold", st.disc)}>
                  {st.symbol}
                </span>
                <div>
                  <h3 className="font-wide uppercase text-sm text-white">{metalLabel(m)}</h3>
                  <p className="text-xs text-muted">{st.note}</p>
                </div>
              </div>
              <dl className="mt-5 grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-surface-2 p-3">
                  <dt className="text-[11px] uppercase tracking-wide text-muted">Buy</dt>
                  <dd className="mt-0.5 text-sm sm:text-base font-semibold tabular text-white">
                    {p ? formatINRDisplay(p.buy_price) : "—"}
                  </dd>
                </div>
                <div className="rounded-xl bg-surface-2 p-3">
                  <dt className="text-[11px] uppercase tracking-wide text-muted">Sell</dt>
                  <dd className="mt-0.5 text-sm sm:text-base font-semibold tabular text-white">
                    {p ? formatINRDisplay(p.sell_price) : "—"}
                  </dd>
                </div>
              </dl>
              <p className="mt-3 text-[11px] text-muted">
                {p ? (p.is_stale ? "Price update delayed" : `Updated ${fromNow(p.fetched_at)}`) : "Price unavailable"}
              </p>
              <Link
                to={`/register`}
                className="mt-4 flex h-10 items-center justify-center rounded-lg bg-brand-500 text-sm font-bold uppercase tracking-wide text-white hover:bg-brand-600"
              >
                Buy {metalLabel(m)}
              </Link>
            </article>
          );
        })}
      </div>
      <RoundArrow dir="right" label="Next metals" onClick={() => scroll(1)} />
    </div>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────────

const STEPS = [
  { icon: Upload,     title: "Pay & upload proof", body: "Choose a metal and amount, pay by UPI or bank transfer, then upload your payment reference." },
  { icon: BadgeCheck, title: "We verify",          body: "Our team checks your payment. Every approval is recorded with a full audit trail." },
  { icon: Coins,      title: "Metal credited",     body: "Your grams are credited at the locked rate and appear in your holdings instantly." },
];

const FEATURES = [
  { icon: LineChart,   title: "Live pricing",       body: "Rates follow the international spot market, converted to INR per gram." },
  { icon: ShieldCheck, title: "Exact accounting",   body: "Every rupee and gram is recorded in an append-only ledger — nothing is ever edited." },
  { icon: Users2,      title: "Referral earnings",  body: "Invite friends and earn commissions on their approved purchases, across levels." },
  { icon: Banknote,    title: "Sell back anytime",  body: "Sell your metal at the live rate or withdraw your wallet balance to your bank." },
];

export function LandingPage() {
  const { data: config } = usePublicConfig();
  const { data: session } = useSession();

  return (
    <PublicLayout bare>
      <div id="top" className="mx-auto max-w-7xl px-4 sm:px-8 py-6 sm:py-10 space-y-14 sm:space-y-20">
        <HeroCarousel />

        <SectionTabs />

        <section className="space-y-8 sm:space-y-10">
          <Heading id="metals">
            <span className="accent">Available</span> Metals
          </Heading>
          <MetalsCarousel />
        </section>

        <section className="space-y-8 sm:space-y-10">
          <Heading id="how-it-works">
            How It <span className="accent">Works</span>
          </Heading>
          <ol className="grid gap-4 md:grid-cols-3">
            {STEPS.map(({ icon: Icon, title, body }, n) => (
              <li key={title} className="relative rounded-2xl border border-hairline bg-surface p-6">
                <span className="absolute right-5 top-4 font-wide text-3xl text-brand-500/30">0{n + 1}</span>
                <Icon className="h-8 w-8 text-brand-400" />
                <h3 className="mt-4 text-lg font-semibold text-white">{title}</h3>
                <p className="mt-1.5 text-sm text-muted">{body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="space-y-8 sm:space-y-10">
          <Heading id="why-us">
            What Makes Us <span className="accent">Best ?</span>
          </Heading>
          <div className="rounded-3xl bg-brand-600 p-4 sm:p-8">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
              {FEATURES.map(({ icon: Icon, title, body }) => (
                <div key={title} className="rounded-[2rem] bg-[#12151C] p-5 sm:p-6 text-center">
                  <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border-2 border-brand-400/70 shadow-[0_0_24px_rgba(90,166,240,0.35)]">
                    <Icon className="h-8 w-8 text-brand-300" />
                  </span>
                  <h3 className="mt-4 font-wide uppercase text-xs sm:text-sm text-white">{title}</h3>
                  <p className="mt-2 text-xs sm:text-sm text-muted">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {!session && (
          <section className="rounded-3xl border border-brand-500/30 bg-gradient-to-r from-brand-700/40 to-transparent p-6 sm:p-10 flex flex-col sm:flex-row items-center justify-between gap-5">
            <div>
              <p className="font-wide uppercase text-lg sm:text-2xl text-white">
                Start with <span className="text-brand-400">any amount</span>
              </p>
              <p className="mt-2 text-sm text-muted">Create a free account in under a minute.</p>
            </div>
            <Link
              to="/register"
              className="inline-flex h-12 items-center rounded-full bg-white px-8 text-base font-bold uppercase tracking-wide text-gray-900 hover:bg-white/90"
            >
              Join now
            </Link>
          </section>
        )}

        <section className="space-y-8 sm:space-y-10">
          <Heading id="contact">
            <span className="accent">Contact</span> Us
          </Heading>
          <div className="mx-auto grid max-w-3xl gap-4 sm:grid-cols-2">
            {config?.support_email && (
              <a
                href={`mailto:${config.support_email}`}
                className="flex items-center gap-4 rounded-2xl border border-hairline bg-surface p-5 hover:border-brand-500/60"
              >
                <Mail className="h-7 w-7 text-brand-400" />
                <span>
                  <span className="block text-xs uppercase tracking-wide text-muted">Email</span>
                  <span className="text-white">{config.support_email}</span>
                </span>
              </a>
            )}
            {config?.support_phone && (
              <a
                href={`tel:${config.support_phone.replace(/[^\d+]/g, "")}`}
                className="flex items-center gap-4 rounded-2xl border border-hairline bg-surface p-5 hover:border-brand-500/60"
              >
                <Phone className="h-7 w-7 text-brand-400" />
                <span>
                  <span className="block text-xs uppercase tracking-wide text-muted">Phone</span>
                  <span className="text-white">{config.support_phone}</span>
                </span>
              </a>
            )}
            {!config?.support_email && !config?.support_phone && (
              <p className="sm:col-span-2 text-center text-sm text-muted">
                Sign in and visit your profile for support options.
              </p>
            )}
          </div>
        </section>
      </div>
    </PublicLayout>
  );
}
