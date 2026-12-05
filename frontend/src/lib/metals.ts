/**
 * Metal/asset display helpers.
 * Single source of truth for per-asset labels, units, and Tailwind colour classes.
 */
import type { Metal } from "@/types";

/** Human-readable display name */
export function metalLabel(metal: Metal): string {
  switch (metal) {
    case "gold":     return "Gold";
    case "silver":   return "Silver";
    case "usdt":     return "USDT";
    case "diamond":  return "Diamond";
  }
}

/**
 * Quantity unit to show in the UI.
 * Metals are held in grams, USDT in units (tokens), diamond in carats.
 */
export function quantityUnit(metal: Metal): "g" | "units" | "ct" {
  return metal === "usdt" ? "units" : metal === "diamond" ? "ct" : "g";
}

/** Tailwind text-colour class for the metal accent colour */
export function metalColor(metal: Metal): string {
  switch (metal) {
    case "gold":     return "text-gold-400";
    case "silver":   return "text-silver-400";
    case "usdt":     return "text-teal-400";
    case "diamond":  return "text-sky-300";
  }
}

/** Tailwind left-border colour class for price cards */
export function metalBorderColor(metal: Metal): string {
  switch (metal) {
    case "gold":     return "border-l-gold-500";
    case "silver":   return "border-l-silver-400";
    case "usdt":     return "border-l-teal-500";
    case "diamond":  return "border-l-sky-400";
  }
}

/** Small decorative icon string used in price cards */
export function metalIcon(metal: Metal): string {
  switch (metal) {
    case "gold":     return "●";
    case "silver":   return "◌";
    case "usdt":     return "$";
    case "diamond":  return "◆";
  }
}

/** Background + border + accent-text for icon containers (no size/layout classes) */
export function metalBgClass(metal: Metal): string {
  switch (metal) {
    case "gold":     return "bg-gold-500/15 text-gold-300 border border-gold-500/25";
    case "silver":   return "bg-surface-2 text-silver-400 border border-hairline";
    case "usdt":     return "bg-teal-900/40 text-teal-300 border border-teal-600/40";
    case "diamond":  return "bg-sky-900/40 text-sky-300 border border-sky-500/40";
  }
}

/** Full Tailwind class for an inline asset chip/badge (layout + colors) */
export function metalChipClass(metal: Metal): string {
  return `inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${metalBgClass(metal)}`;
}

/** All supported asset types in display order */
export const ALL_METALS: Metal[] = ["gold", "silver", "usdt", "diamond"];
