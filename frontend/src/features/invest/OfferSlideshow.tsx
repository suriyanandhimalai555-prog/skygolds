/**
 * Auto-advancing offer banner with dot navigation.
 * Pauses while hovered or focused, and does not auto-advance for members who
 * ask for reduced motion.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

export interface OfferSlide {
  id: string;
  eyebrow: string;
  title: string;
  body: string;
  tone: "gold" | "brand" | "navy" | "silver";
  cta?: { label: string; to: string };
}

const toneClass: Record<OfferSlide["tone"], string> = {
  gold: "bg-gold-gradient",
  brand: "bg-brand-gradient",
  navy: "bg-gradient-to-br from-navy-700 to-navy-500",
  silver: "bg-gradient-to-br from-silver-700 to-silver-500",
};

const INTERVAL_MS = 5000;

export function OfferSlideshow({ slides }: { slides: OfferSlide[] }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const count = slides.length;
  const current = count > 0 ? index % count : 0;

  useEffect(() => {
    if (paused || count < 2) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % count), INTERVAL_MS);
    return () => clearInterval(timer);
  }, [paused, count]);

  if (count === 0) return null;

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Offers"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="overflow-hidden rounded-2xl shadow-card">
        <div
          className="flex transition-transform duration-500 ease-out motion-reduce:transition-none"
          style={{ transform: `translateX(-${current * 100}%)` }}
        >
          {slides.map((s, i) => (
            <div
              key={s.id}
              aria-hidden={i !== current}
              className={cn("flex min-h-[10rem] w-full flex-shrink-0 flex-col justify-center p-6 text-white sm:min-h-[12rem] sm:p-8", toneClass[s.tone])}
            >
              <p className="text-xs font-semibold uppercase tracking-widest text-white/80">{s.eyebrow}</p>
              <p className="mt-1.5 font-display text-2xl font-bold sm:text-3xl">{s.title}</p>
              <p className="mt-2 max-w-md text-sm text-white/90">{s.body}</p>
              {s.cta && (
                <Link
                  to={s.cta.to}
                  tabIndex={i === current ? 0 : -1}
                  className="mt-3 inline-flex items-center gap-1 self-start rounded-lg bg-white/20 px-3 py-1.5 text-sm font-semibold hover:bg-white/30"
                >
                  {s.cta.label} <ArrowRight className="h-4 w-4" />
                </Link>
              )}
            </div>
          ))}
        </div>
      </div>

      {count > 1 && (
        <div className="mt-3 flex justify-center gap-1.5">
          {slides.map((s, i) => (
            <button
              key={s.id}
              type="button"
              aria-label={`Offer ${i + 1} of ${count}: ${s.title}`}
              aria-current={i === current}
              onClick={() => setIndex(i)}
              className={cn(
                "h-2 rounded-full transition-all",
                i === current ? "w-6 bg-brand-500" : "w-2 bg-hairline hover:bg-muted"
              )}
            />
          ))}
        </div>
      )}
    </section>
  );
}
