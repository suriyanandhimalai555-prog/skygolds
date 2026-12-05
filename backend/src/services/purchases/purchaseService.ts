/**
 * Purchase service — buying and investing with wallet money.
 *
 * Members first add money to their wallet (an admin-approved deposit), then
 * spend it here. A purchase is instant; there is no admin step.
 *
 *   Buy page     → coins and bars: a fixed weight × quantity.
 *                  price = weight × quantity × live buy rate.
 *   Invest page  → gold / silver / USDT by rupee amount, plus Diamond VIP
 *                  (admin-priced per carat, with its own minimum).
 *                  units = floor6(amount / live buy rate).
 *
 * createPurchase() runs everything in ONE PostgreSQL transaction:
 *   1. Read the server-side price cache; refuse a missing or stale price
 *   2. Lock holdings + wallet rows of the buyer and every upline ancestor,
 *      in ascending user_id order (deadlock-safe)
 *   3. Assert the wallet covers the price
 *   4. INSERT the purchase row (deposits, kind = 'purchase', with locked_until)
 *   5. wallet_ledger debit + wallet_balances
 *   6. metal_ledger credit + holdings
 *   7. Referral engine — commissions are earned on purchases, not on top-ups
 *   8. Notification + audit_log
 *
 * The browser never sends a price, a total, or a balance.
 */
import Decimal from "decimal.js";
import { tx } from "../../db/tx";
import { AppError } from "../../middleware/errorHandler";
import { getLatestPrices } from "../prices/priceService";
import {
  getSettingNumber,
  getSettingDecimal,
  getSettingValue,
} from "../../queries/settings";
import { findLatestPriceId } from "../../queries/adminDeposits";
import {
  createPurchase as insertPurchase,
  listDepositsByUser,
  countDepositsByUser,
  getLockedUnitsByMetal,
} from "../../queries/deposits";
import {
  ensureAndLockHolding,
  ensureAndLockWalletBalance,
  insertMetalLedger,
  updateHolding,
  insertWalletLedger,
  updateWalletBalance,
} from "../../queries/ledger";
import { getAncestorChain, getActiveReferralRule } from "../../queries/referrals";
import { getUserHoldings, getUserWalletBalance } from "../../queries/users";
import { runReferralEngine } from "../referrals/referralEngine";
import { notifyPurchaseCompleted } from "../notifications/notificationService";
import { toDecimal, calcGrams, formatGrams, formatINR, formatINRDisplay } from "../../lib/money";
import type { DepositRow, Metal, PurchaseProduct } from "../../types";

// ── Catalogue ─────────────────────────────────────────────────────────────────

/** Fixed-weight products sold on the Buy page. */
const PIECE_PRODUCTS = {
  gold_coin:   { metal: "gold",   weightsKey: "purchase.gold_coin_weights" },
  silver_coin: { metal: "silver", weightsKey: "purchase.silver_coin_weights" },
  gold_bar:    { metal: "gold",   weightsKey: "purchase.gold_bar_weights" },
  silver_bar:  { metal: "silver", weightsKey: "purchase.silver_bar_weights" },
} as const satisfies Record<string, { metal: Metal; weightsKey: string }>;

type PieceProduct = keyof typeof PIECE_PRODUCTS;
const isPieceProduct = (p: PurchaseProduct): p is PieceProduct => p in PIECE_PRODUCTS;

/** Assets that can be bought by rupee amount on the Invest page. */
export const INVESTMENT_ASSETS = ["gold", "silver", "usdt", "diamond"] as const satisfies readonly Metal[];

const WEIGHT_RE = /^\d+(\.\d{1,6})?$/;

/** Read a weights setting; drops anything that is not a positive decimal string. */
async function getWeights(key: string): Promise<string[]> {
  const raw = await getSettingValue(key);
  if (!Array.isArray(raw)) return [];
  return raw
    .map((w) => String(w))
    .filter((w) => WEIGHT_RE.test(w) && toDecimal(w).gt(0))
    .sort((a, b) => toDecimal(a).cmp(toDecimal(b)));
}

async function getInvestmentLimits(metal: Metal): Promise<{ min: Decimal; max: Decimal }> {
  const [min, max] = await Promise.all([
    getSettingDecimal(`deposit.min_amount_${metal}_inr`, "0"),
    getSettingDecimal(`deposit.max_amount_${metal}_inr`, "0"),
  ]);
  return { min, max };
}

// ── Config (what the Buy and Invest pages render) ─────────────────────────────

export interface PurchaseConfig {
  wallet_balance_inr: string;
  lock_in_days: number;
  max_quantity: number;
  products: { product: PieceProduct; metal: Metal; weights: string[] }[];
  investments: { metal: Metal; min_inr: string; max_inr: string; vip: boolean }[];
  prices: Record<(typeof INVESTMENT_ASSETS)[number], { buy_price: string; is_stale: boolean } | null>;
  holdings: { metal: Metal; units: string; locked_units: string; next_unlock_at: string | null }[];
}

export async function getPurchaseConfig(userId: string): Promise<PurchaseConfig> {
  const pieceKeys = Object.keys(PIECE_PRODUCTS) as PieceProduct[];
  const [balance, lockInDays, maxQuantity, weights, limits, holdings, locked] = await Promise.all([
    getUserWalletBalance(userId),
    getSettingNumber("purchase.lock_in_days", 0),
    getSettingNumber("purchase.max_quantity", 1),
    Promise.all(pieceKeys.map((p) => getWeights(PIECE_PRODUCTS[p].weightsKey))),
    Promise.all(INVESTMENT_ASSETS.map((m) => getInvestmentLimits(m))),
    getUserHoldings(userId),
    getLockedUnitsByMetal(userId),
  ]);

  const lp = getLatestPrices();
  const price = (m: (typeof INVESTMENT_ASSETS)[number]) => {
    const snap = lp[m];
    return snap ? { buy_price: snap.buy_price, is_stale: snap.is_stale } : null;
  };

  return {
    wallet_balance_inr: balance ?? "0.00",
    lock_in_days: lockInDays,
    max_quantity: maxQuantity,
    products: pieceKeys.map((p, i) => ({
      product: p,
      metal: PIECE_PRODUCTS[p].metal,
      weights: weights[i],
    })),
    investments: INVESTMENT_ASSETS.map((m, i) => ({
      metal: m,
      min_inr: limits[i].min.toFixed(),
      max_inr: limits[i].max.toFixed(),
      vip: m === "diamond",
    })),
    prices: { gold: price("gold"), silver: price("silver"), usdt: price("usdt"), diamond: price("diamond") },
    holdings: INVESTMENT_ASSETS.map((m) => {
      const lock = locked.find((l) => l.metal === m);
      return {
        metal: m,
        units: holdings.find((h) => h.metal === m)?.grams ?? "0.000000",
        locked_units: lock ? formatGrams(lock.locked) : "0.000000",
        next_unlock_at: lock?.next_unlock_at ?? null,
      };
    }),
  };
}

// ── Purchase ──────────────────────────────────────────────────────────────────

export type PurchaseInput =
  | { userId: string; product: PieceProduct; unitWeight: string; quantity: number; ip?: string }
  | { userId: string; product: "investment"; metal: Metal; amountInr: string; ip?: string };

export async function createPurchase(input: PurchaseInput): Promise<DepositRow> {
  // --- Read config BEFORE entering the tx (read-only, no locking needed) ---
  const [staleThresholdMinutes, lockInDays, maxDepthSetting] = await Promise.all([
    getSettingNumber("price.stale_threshold_minutes", 5),
    getSettingNumber("purchase.lock_in_days", 0),
    getSettingNumber("referral.max_depth", 10),
  ]);

  let metal: Metal;
  let quantity: number | null = null;
  let unitWeight: string | null = null;
  let investAmount: Decimal | null = null;

  if (isPieceProduct(input.product)) {
    const piece = input as Extract<PurchaseInput, { product: PieceProduct }>;
    metal = PIECE_PRODUCTS[piece.product].metal;

    const [weights, maxQuantity] = await Promise.all([
      getWeights(PIECE_PRODUCTS[piece.product].weightsKey),
      getSettingNumber("purchase.max_quantity", 1),
    ]);
    const match = WEIGHT_RE.test(piece.unitWeight)
      ? weights.find((w) => toDecimal(w).eq(toDecimal(piece.unitWeight)))
      : undefined;
    if (!match) {
      throw new AppError(400, "INVALID_WEIGHT", "That size is not available");
    }
    if (!Number.isInteger(piece.quantity) || piece.quantity < 1 || piece.quantity > maxQuantity) {
      throw new AppError(400, "INVALID_QUANTITY", `Quantity must be between 1 and ${maxQuantity}`);
    }
    unitWeight = toDecimal(match).toFixed(6);
    quantity = piece.quantity;
  } else {
    const inv = input as Extract<PurchaseInput, { product: "investment" }>;
    if (!(INVESTMENT_ASSETS as readonly string[]).includes(inv.metal)) {
      throw new AppError(400, "INVALID_ASSET", "That asset is not available");
    }
    metal = inv.metal;
    investAmount = toDecimal(inv.amountInr);

    const { min, max } = await getInvestmentLimits(metal);
    if (investAmount.lt(min)) {
      throw new AppError(400, "AMOUNT_TOO_LOW", `Minimum for ${metal} is ₹${formatINRDisplay(min)}`);
    }
    if (max.gt(0) && investAmount.gt(max)) {
      throw new AppError(400, "AMOUNT_TOO_HIGH", `Maximum for ${metal} is ₹${formatINRDisplay(max)}`);
    }
  }

  // Active referral rule bounds the ancestor walk (same as before: rule depth,
  // capped at 50; global setting when no rule is active).
  const rule = await getActiveReferralRule(new Date());
  const ancestorWalkDepth = rule
    ? Math.min(rule.max_depth, 50)
    : maxDepthSetting > 0 ? maxDepthSetting : 10;

  return tx(async (client) => {
    // ── 1. Price — server-side cache only, read inside the tx ────────────────
    const priceSnap = getLatestPrices()[metal as (typeof INVESTMENT_ASSETS)[number]];
    if (!priceSnap) {
      throw new AppError(503, "PRICE_UNAVAILABLE", `${metal} is not available to buy right now`);
    }
    if (priceSnap.is_stale) {
      throw new AppError(
        503,
        "PRICE_STALE",
        `${metal} price is stale (older than ${staleThresholdMinutes} min). Try again shortly.`
      );
    }
    const rate = toDecimal(priceSnap.buy_price);

    // Coins / bars: the weight is fixed, so the price is derived from it and
    // rounded UP to the paisa (the platform is never short).
    // Investment: the amount is fixed, so units are floored to 6dp (the member
    // is never over-credited).
    let units: Decimal;
    let amount: Decimal;
    if (unitWeight !== null && quantity !== null) {
      units = toDecimal(unitWeight).times(quantity);
      amount = units.times(rate).toDecimalPlaces(2, Decimal.ROUND_UP);
    } else {
      amount = investAmount!;
      units = calcGrams(amount, rate);
    }
    if (units.lte(0) || amount.lte(0)) {
      throw new AppError(422, "AMOUNT_TOO_SMALL", "Amount is too small to buy anything");
    }
    const unitsStr = formatGrams(units);
    const amountStr = formatINR(amount);

    // ── 2. Lock every affected balance row, ascending user_id ────────────────
    const ancestors = await getAncestorChain(input.userId, ancestorWalkDepth);
    const allUserIds = Array.from(
      new Set([input.userId, ...ancestors.map((a) => a.user_id)])
    ).sort();

    let buyerHolding = "0";
    let buyerWallet = "0";
    for (const uid of allUserIds) {
      const holding = await ensureAndLockHolding(client, uid, metal);
      const wallet = await ensureAndLockWalletBalance(client, uid);
      if (uid === input.userId) {
        buyerHolding = holding.grams;
        buyerWallet = wallet.balance_inr;
      }
    }
    // --- All balance rows are now locked; no further locks after this point ---

    // ── 3. Wallet must cover the price ───────────────────────────────────────
    const walletBefore = toDecimal(buyerWallet);
    if (walletBefore.lt(amount)) {
      throw new AppError(
        400,
        "INSUFFICIENT_WALLET_BALANCE",
        `This costs ₹${formatINRDisplay(amount)} but your wallet has ₹${formatINRDisplay(walletBefore)}. Add money to your wallet first.`
      );
    }

    // ── 4. Purchase row ──────────────────────────────────────────────────────
    // Diamond has no stored price rows; the others record which snapshot was used.
    const priceId = metal === "diamond" ? null : await findLatestPriceId(client, metal);
    const purchase = await insertPurchase(client, {
      userId: input.userId,
      product: input.product,
      metal,
      quantity,
      unitWeight,
      amountInr: amountStr,
      rate: rate.toFixed(4),
      units: unitsStr,
      priceId,
      lockInDays,
    });

    // ── 5. Debit the wallet ──────────────────────────────────────────────────
    await insertWalletLedger(client, {
      userId: input.userId,
      entryType: "purchase",
      direction: "debit",
      amountInr: amountStr,
      balanceAfter: formatINR(walletBefore.minus(amount)),
      refType: "deposit",
      refId: purchase.id,
    });
    await updateWalletBalance(client, input.userId, amount.negated().toFixed(2));

    // ── 6. Credit the holding ────────────────────────────────────────────────
    await insertMetalLedger(client, {
      userId: input.userId,
      metal,
      entryType: "purchase",
      direction: "credit",
      grams: unitsStr,
      balanceAfter: formatGrams(toDecimal(buyerHolding).plus(units)),
      refType: "deposit",
      refId: purchase.id,
    });
    await updateHolding(client, input.userId, metal, unitsStr, amountStr);

    // ── 7. Referral engine ───────────────────────────────────────────────────
    await runReferralEngine(client, {
      depositId: purchase.id,
      userId: input.userId,
      metal,
      amountInr: amountStr,
      grams: units,
      rule,
      ancestors,
    });

    // ── 8. Notify + audit ────────────────────────────────────────────────────
    await notifyPurchaseCompleted(client, {
      id: purchase.id,
      user_id: input.userId,
      metal,
      amount_inr: amountStr,
      units: unitsStr,
      lockInDays,
    });

    await client.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, old_value, new_value, ip)
       VALUES ($1, 'purchase', 'deposit', $2, $3::jsonb, $4::jsonb, $5)`,
      [
        input.userId,
        purchase.id,
        JSON.stringify({}),
        JSON.stringify({
          product: input.product,
          metal,
          quantity,
          unit_weight: unitWeight,
          amount_inr: amountStr,
          rate: rate.toFixed(4),
          units: unitsStr,
          locked_until: purchase.locked_until,
        }),
        input.ip ?? null,
      ]
    );

    return purchase;
  });
}

// ── History ───────────────────────────────────────────────────────────────────

export async function listUserPurchases(
  userId: string,
  limit: number,
  offset: number
): Promise<{ data: DepositRow[]; total: number }> {
  const [data, total] = await Promise.all([
    listDepositsByUser(userId, "purchase", limit, offset),
    countDepositsByUser(userId, "purchase"),
  ]);
  return { data, total };
}
