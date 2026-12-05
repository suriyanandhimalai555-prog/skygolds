/**
 * /buy — gold and silver coins and bars.
 *
 * Each product is sold in fixed weights (coins start at 0.5 g). The member
 * picks a size and a quantity and pays from their wallet. Sizes come from
 * settings; prices are the live buy rate per gram.
 */
import { useState } from "react";
import { Coins, Minus, Plus, RectangleHorizontal } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { formatINRDisplay, parseDecimal } from "@/lib/money";
import { metalBgClass, metalColor } from "@/lib/metals";
import type { PieceProduct, PurchaseConfig } from "@/types";
import {
  ConfirmPurchaseDialog,
  PurchaseHistory,
  WalletBar,
  productLabel,
  usePurchaseConfig,
  weightLabel,
  type PendingPurchase,
} from "./shared";

export function BuyPage() {
  const { data: config, isLoading, isError } = usePurchaseConfig();
  const [pending, setPending] = useState<PendingPurchase | null>(null);

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 py-6">
      <div>
        <h1 className="text-2xl font-bold font-display text-content">Buy Coins &amp; Bars</h1>
        <p className="mt-1 text-sm text-muted">
          Gold and silver in fixed sizes, starting from 0.5 gram. Paid from your wallet at the live rate.
        </p>
      </div>

      <WalletBar balance={config?.wallet_balance_inr} />

      {isLoading ? (
        <div className="flex justify-center py-10">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-brand-500 border-t-transparent" />
        </div>
      ) : isError || !config ? (
        <p className="card p-6 text-sm text-red-400">Could not load products. Please refresh the page.</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {config.products.map((p) => (
            <ProductCard key={p.product} item={p} config={config} onBuy={setPending} />
          ))}
        </div>
      )}

      <PurchaseHistory />

      {pending && config && (
        <ConfirmPurchaseDialog
          pending={pending}
          balance={config.wallet_balance_inr}
          lockInDays={config.lock_in_days}
          onClose={() => setPending(null)}
          onDone={() => setPending(null)}
        />
      )}
    </div>
  );
}

interface ProductCardProps {
  item: PurchaseConfig["products"][number];
  config: PurchaseConfig;
  onBuy: (p: PendingPurchase) => void;
}

function ProductCard({ item, config, onBuy }: ProductCardProps) {
  const [weight, setWeight] = useState<string | null>(item.weights[0] ?? null);
  const [quantity, setQuantity] = useState(1);

  const price = config.prices[item.metal];
  const isBar = item.product.endsWith("_bar");
  const Icon = isBar ? RectangleHorizontal : Coins;
  const name = productLabel(item.product as PieceProduct);

  // Estimate only — the server sets the real price when the member confirms.
  const total =
    price && weight ? parseDecimal(weight).times(quantity).times(price.buy_price).toDecimalPlaces(2) : null;

  const clamp = (n: number) => Math.min(Math.max(1, n), config.max_quantity);
  const unavailable = !price || item.weights.length === 0;

  return (
    <section className="card flex flex-col p-5">
      <div className="flex items-center gap-3">
        <span className={cn("flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl", metalBgClass(item.metal))}>
          <Icon className="h-6 w-6" />
        </span>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-content">{name}</h2>
          <p className={cn("text-sm font-medium tabular", metalColor(item.metal))}>
            {price ? `${formatINRDisplay(price.buy_price)} / g` : "Price unavailable"}
            {price?.is_stale && <span className="ml-1 text-xs text-muted">(delayed)</span>}
          </p>
        </div>
      </div>

      <p className="mt-4 text-xs font-medium uppercase tracking-wide text-muted">Size</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {item.weights.length === 0 && <p className="text-sm text-muted">No sizes available right now.</p>}
        {item.weights.map((w) => (
          <button
            key={w}
            type="button"
            onClick={() => setWeight(w)}
            aria-pressed={weight === w}
            className={cn(
              "rounded-lg border px-3 py-1.5 text-sm font-medium tabular transition-colors",
              "focus:outline-none focus:ring-2 focus:ring-brand-500/60",
              weight === w
                ? "border-brand-500 bg-brand-500/15 text-content"
                : "border-hairline bg-surface-2 text-muted hover:border-brand-500/40 hover:text-content"
            )}
          >
            {weightLabel(w)}
          </button>
        ))}
      </div>

      <div className="mt-4 flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Quantity</p>
          <div className="mt-2 inline-flex items-center rounded-lg border border-hairline bg-surface-2">
            <button
              type="button"
              aria-label="Decrease quantity"
              onClick={() => setQuantity((q) => clamp(q - 1))}
              disabled={quantity <= 1}
              className="flex h-10 w-10 items-center justify-center text-content disabled:opacity-40"
            >
              <Minus className="h-4 w-4" />
            </button>
            <span className="w-10 text-center text-base font-semibold tabular text-content" aria-live="polite">
              {quantity}
            </span>
            <button
              type="button"
              aria-label="Increase quantity"
              onClick={() => setQuantity((q) => clamp(q + 1))}
              disabled={quantity >= config.max_quantity}
              className="flex h-10 w-10 items-center justify-center text-content disabled:opacity-40"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="text-right">
          <p className="text-xs text-muted">Estimated total</p>
          <p className="text-xl font-bold tabular text-content">{total ? formatINRDisplay(total) : "—"}</p>
        </div>
      </div>

      <Button
        className="mt-5 w-full"
        size="lg"
        disabled={unavailable || !weight || !total}
        onClick={() => {
          if (!weight || !total) return;
          onBuy({
            payload: { product: item.product, unit_weight: weight, quantity },
            title: name,
            detail: `${quantity} × ${weightLabel(weight)}`,
            estimatedTotal: total,
          });
        }}
      >
        Buy {name}
      </Button>
    </section>
  );
}
