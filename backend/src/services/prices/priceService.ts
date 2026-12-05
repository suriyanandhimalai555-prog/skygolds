import type { Server } from "socket.io";
import { pool } from "../../db/pool";
import { logger } from "../../middleware/logger";
import {
  convertUsdOzToInrGram,
  calcBuyPrice,
  calcSellPrice,
  assertNoPriceJump,
  PriceJumpError,
  toDecimal,
} from "../../lib/money";
import { FakeProvider } from "../../prices/fakeProvider";
import { GoldApiProvider } from "../../prices/goldApiProvider";
import { UniRateProvider } from "../../prices/uniRateProvider";
import { HybridProvider } from "../../prices/hybridProvider";
import type { PriceProvider, PriceTick } from "../../prices/types";
import type { Metal, PriceSnapshot } from "../../types";
import { config } from "../../config/env";

interface PriceSettings {
  fetchIntervalSeconds: number;
  broadcastIntervalSeconds: number;
  staleThresholdMinutes: number;
  marketAdjustmentPercent: string;
  buySpreadPercent: string;
  sellSpreadPercent: string;
  maxPriceJumpPercent: number;
  /** INR per carat, set by the admin. "0" = not on sale / no sell-back. */
  diamondBuyPricePerCarat: string;
  diamondSellPricePerCarat: string;
}

interface CachedSnapshot extends PriceSnapshot {
  is_stale: boolean;
  _fetchedAtMs: number;
}

export interface PriceBroadcast {
  gold: (PriceSnapshot & { is_stale: boolean }) | null;
  silver: (PriceSnapshot & { is_stale: boolean }) | null;
  usdt: (PriceSnapshot & { is_stale: boolean }) | null;
  /** Admin-set price per carat; null while no buy price is configured. */
  diamond: (PriceSnapshot & { is_stale: boolean }) | null;
  broadcast_at: string;
}

// ── Module-level state ────────────────────────────────────────────────────────
let ioServer: Server | null = null;
let provider: PriceProvider | null = null;
let settings: PriceSettings | null = null;
let cache: {
  gold:     CachedSnapshot | null;
  silver:   CachedSnapshot | null;
  usdt:     CachedSnapshot | null;
} = { gold: null, silver: null, usdt: null };
let lastBroadcastAt = 0;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let started = false;

// ── Helpers ───────────────────────────────────────────────────────────────────
async function loadSettings(): Promise<PriceSettings> {
  const res = await pool.query<{ key: string; value: unknown }>(
    "SELECT key, value FROM settings WHERE grp = 'price'"
  );

  const map: Record<string, unknown> = {};
  for (const row of res.rows) map[row.key] = row.value;

  const n = (k: string, d: number) => {
    const v = map[k];
    return v != null ? Number(v) : d;
  };
  const s = (k: string, d: string) => {
    const v = map[k];
    return v != null ? String(v) : d;
  };

  return {
    fetchIntervalSeconds: n("price.fetch_interval_seconds", 60),
    broadcastIntervalSeconds: n("price.broadcast_interval_seconds", 3),
    staleThresholdMinutes: n("price.stale_threshold_minutes", 5),
    marketAdjustmentPercent: s("price.market_adjustment_percent", "0"),
    buySpreadPercent: s("price.buy_spread_percent", "2"),
    sellSpreadPercent: s("price.sell_spread_percent", "2"),
    maxPriceJumpPercent: n("price.max_price_jump_percent", 5),
    diamondBuyPricePerCarat: s("price.diamond_buy_price_per_carat", "0"),
    diamondSellPricePerCarat: s("price.diamond_sell_price_per_carat", "0"),
  };
}

function toSnapshot(
  metal: Metal,
  tick: PriceTick,
  s: PriceSettings
): CachedSnapshot {
  // USDT: use the direct USDT→INR quote; all other metals: derive from USD/oz.
  const raw = tick.inrPerUnitDirect
    ? toDecimal(tick.inrPerUnitDirect)
    : convertUsdOzToInrGram(tick.spotUsdPerOz, tick.usdInr);

  const buy = calcBuyPrice(raw, s.marketAdjustmentPercent, s.buySpreadPercent);
  const sell = calcSellPrice(raw, s.marketAdjustmentPercent, s.sellSpreadPercent);
  const now = Date.now();

  return {
    metal,
    inr_per_gram_raw: raw.toFixed(4),
    buy_price: buy.toFixed(4),
    sell_price: sell.toFixed(4),
    fetched_at: new Date(now).toISOString(),
    source: tick.source,
    is_stale: false,
    _fetchedAtMs: now,
  };
}

function isStale(snap: CachedSnapshot, staleMinutes: number): boolean {
  return Date.now() - snap._fetchedAtMs > staleMinutes * 60 * 1000;
}

function publicSnapshot(
  snap: CachedSnapshot,
  staleMinutes: number
): PriceSnapshot & { is_stale: boolean } {
  return {
    metal: snap.metal,
    inr_per_gram_raw: snap.inr_per_gram_raw,
    buy_price: snap.buy_price,
    sell_price: snap.sell_price,
    fetched_at: snap.fetched_at,
    source: snap.source,
    is_stale: isStale(snap, staleMinutes),
  };
}

/**
 * Diamond has no market feed: the admin sets INR-per-carat buy and sell prices
 * in settings. The snapshot is rebuilt from settings on every read, so it is
 * never stale. Returns null until a positive buy price is configured.
 */
function diamondSnapshot(): (PriceSnapshot & { is_stale: boolean }) | null {
  if (!settings) return null;
  let buy, sell;
  try {
    buy = toDecimal(settings.diamondBuyPricePerCarat);
    sell = toDecimal(settings.diamondSellPricePerCarat);
  } catch {
    return null;
  }
  if (!buy.isFinite() || buy.lte(0)) return null;
  if (!sell.isFinite() || sell.lt(0)) sell = toDecimal("0");
  return {
    metal: "diamond",
    inr_per_gram_raw: buy.toFixed(4),
    buy_price: buy.toFixed(4),
    sell_price: sell.toFixed(4),
    fetched_at: new Date().toISOString(),
    source: "admin",
    is_stale: false,
  };
}

function buildBroadcast(): PriceBroadcast {
  const staleMin = settings?.staleThresholdMinutes ?? 5;
  return {
    gold:     cache.gold     ? publicSnapshot(cache.gold,     staleMin) : null,
    silver:   cache.silver   ? publicSnapshot(cache.silver,   staleMin) : null,
    usdt:     cache.usdt     ? publicSnapshot(cache.usdt,     staleMin) : null,
    diamond:  diamondSnapshot(),
    broadcast_at: new Date().toISOString(),
  };
}

function maybeBroadcast() {
  if (!ioServer || !settings) return;
  const now = Date.now();
  if (now - lastBroadcastAt >= settings.broadcastIntervalSeconds * 1000) {
    lastBroadcastAt = now;
    ioServer.emit("price", buildBroadcast());
  }
}

async function storePriceRow(tick: PriceTick, snap: CachedSnapshot) {
  try {
    await pool.query(
      `INSERT INTO prices (metal, source, spot_usd_per_oz, usd_inr, inr_per_gram, fetched_at, source_timestamp)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        snap.metal,
        tick.source,
        tick.spotUsdPerOz,
        tick.usdInr,
        snap.inr_per_gram_raw,
        new Date(snap._fetchedAtMs),
        tick.sourceTimestamp,
      ]
    );
  } catch (err) {
    logger.warn({ err }, "failed to store price row");
  }
}

async function storeFxRow(tick: PriceTick) {
  try {
    await pool.query(
      `INSERT INTO fx_rates (pair, rate, fetched_at, source_timestamp)
       VALUES ($1, $2, $3, $4)`,
      ["USD/INR", tick.usdInr, new Date(), tick.sourceTimestamp]
    );
  } catch (err) {
    logger.warn({ err }, "failed to store fx rate row");
  }
}

/**
 * Attempt to fetch, validate and cache a single asset.
 * Failures are logged per-asset and leave the previous cache entry intact.
 * This prevents one failing endpoint (e.g. the UniRate metals 1,000/day cap)
 * from nulling every other asset that is perfectly healthy.
 */
async function tickAsset(
  metal: "gold" | "silver" | "usdt",
  fetchFn: () => Promise<import("../../prices/types").PriceTick>,
  s: PriceSettings
): Promise<void> {
  try {
    const tick = await fetchFn();
    const snap = toSnapshot(metal, tick, s);

    // Jump guard — reject ticks that move too far (keeps prior cache on spike)
    const prev = cache[metal];
    if (prev) {
      assertNoPriceJump(
        toDecimal(prev.inr_per_gram_raw),
        toDecimal(snap.inr_per_gram_raw),
        s.maxPriceJumpPercent
      );
    }

    cache[metal] = snap;
    await storePriceRow(tick, snap);
    if (metal === "gold") await storeFxRow(tick);
  } catch (err) {
    if (err instanceof PriceJumpError) {
      logger.error({ err, metal }, "price jump rejected — keeping previous cache");
    } else {
      logger.warn({ err, metal }, "asset fetch failed — keeping previous cache");
    }
  }
}

async function priceTick() {
  if (!provider || !settings) return;

  // Fetch each asset independently so one failure (e.g. UniRate metals quota
  // exhausted) never zeros out the other three healthy assets.
  await Promise.all([
    tickAsset("gold",     () => provider!.fetchGold(),     settings!),
    tickAsset("silver",   () => provider!.fetchSilver(),   settings!),
    tickAsset("usdt",     () => provider!.fetchUsdt(),     settings!),
  ]);

  const successes = (["gold", "silver", "usdt"] as const)
    .filter((m) => cache[m] != null);

  if (successes.length > 0) {
    logger.debug(
      Object.fromEntries(successes.map((m) => [m, cache[m]!.buy_price])),
      "prices updated"
    );
  }

  // Always broadcast after the tick so the stale flag updates for any failed asset
  maybeBroadcast();
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function startPriceService(io: Server): Promise<void> {
  if (started) return;
  started = true;
  ioServer = io;

  try {
    settings = await loadSettings();
  } catch (err) {
    // Let the caller retry: without this reset a failed first start (e.g. the
    // database not being ready yet) would leave prices dead until a restart.
    started = false;
    throw err;
  }
  provider = config.UNIRATE_API_KEY
    ? config.UNIRATE_PRO
      ? new UniRateProvider(config.UNIRATE_API_KEY)
      : new HybridProvider(config.UNIRATE_API_KEY)
    : config.GOLDAPI_KEY
    ? new GoldApiProvider(config.GOLDAPI_KEY)
    : new FakeProvider();

  logger.info({ provider: provider.name }, "price service started");

  // First tick immediately, then schedule
  await priceTick();

  const schedule = () => {
    pollTimer = setTimeout(async () => {
      await priceTick();
      schedule();
    }, settings!.fetchIntervalSeconds * 1000);
  };
  schedule();
}

export function stopPriceService(): void {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  started = false;
}

export function getLatestPrices(): PriceBroadcast {
  return buildBroadcast();
}

/** Reload settings from DB (called after admin updates a price setting). */
export async function reloadPriceSettings(): Promise<void> {
  settings = await loadSettings();
  logger.info("price settings reloaded");
}
