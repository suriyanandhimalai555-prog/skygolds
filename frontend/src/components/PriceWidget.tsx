import { Wifi, WifiOff, AlertTriangle, RefreshCw } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { cn } from "@/lib/utils";
import { formatINRDisplay } from "@/lib/money";
import { fromNow } from "@/lib/time";
import { usePrice } from "@/hooks/usePrice";
import { metalLabel, metalColor, metalBorderColor, metalIcon, quantityUnit, ALL_METALS } from "@/lib/metals";
import type { Metal, PriceSnapshot } from "@/types";

function MetalCard({
  snap,
  isConnected,
}: {
  snap: PriceSnapshot | null | undefined;
  isConnected: boolean;
}) {
  if (!snap) {
    return (
      <Card className="flex-1 min-w-0">
        <CardContent className="p-5">
          <div className="flex items-center gap-2 animate-pulse">
            <RefreshCw className="h-4 w-4 text-muted animate-spin" />
            <span className="text-sm text-muted">Loading prices…</span>
          </div>
        </CardContent>
      </Card>
    );
  }

  const metal = snap.metal as Metal;
  const unit  = quantityUnit(metal);

  return (
    <Card
      className={cn(
        "flex-1 min-w-0 border-l-4 transition-shadow hover:shadow-card-hover",
        metalBorderColor(metal)
      )}
    >
      <CardContent className="p-5">
        {/* Header row */}
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span className={cn("text-xl", metalColor(metal))}>
              {metalIcon(metal)}
            </span>
            <span className="font-semibold text-content text-sm">
              {metalLabel(metal)}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {snap.is_stale && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium border text-yellow-300"
                style={{ background: "rgba(234,179,8,0.12)", borderColor: "rgba(234,179,8,0.25)" }}
              >
                <AlertTriangle className="h-3 w-3" />
                Delayed
              </span>
            )}
            {isConnected ? (
              <Wifi className="h-3.5 w-3.5 text-green-400" />
            ) : (
              <WifiOff className="h-3.5 w-3.5 text-muted" />
            )}
          </div>
        </div>

        {/* Prices */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <p className="text-xs text-muted mb-0.5 font-medium uppercase tracking-wide">
              Buy
            </p>
            <p className={cn("text-lg font-bold tabular", metalColor(metal))}>
              {formatINRDisplay(snap.buy_price)}
              <span className="text-xs font-normal text-muted ml-1">/{unit}</span>
            </p>
          </div>
          <div>
            <p className="text-xs text-muted mb-0.5 font-medium uppercase tracking-wide">
              Sell
            </p>
            <p className="text-lg font-bold tabular text-content">
              {formatINRDisplay(snap.sell_price)}
              <span className="text-xs font-normal text-muted ml-1">/{unit}</span>
            </p>
          </div>
        </div>

        {/* Timestamp */}
        <p className="mt-2.5 text-xs text-muted/70">
          Updated {fromNow(snap.fetched_at)}
        </p>
      </CardContent>
    </Card>
  );
}

export function PriceWidget() {
  const { prices, isConnected } = usePrice();

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
      {ALL_METALS.map((m) => (
        <MetalCard key={m} snap={prices?.[m]} isConnected={isConnected} />
      ))}
    </div>
  );
}
