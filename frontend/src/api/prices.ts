import { api } from "./client";
import type { PriceBroadcast, SettingRow } from "../types";

export function getLatestPrices(): Promise<PriceBroadcast> {
  return api.get<PriceBroadcast>("/prices");
}

export function getSettings(grp?: string): Promise<{ data: SettingRow[] }> {
  const q = grp ? `?grp=${encodeURIComponent(grp)}` : "";
  return api.get<{ data: SettingRow[] }>(`/admin/settings${q}`);
}

export function updateSetting(key: string, value: unknown): Promise<{ key: string; value: unknown }> {
  return api.patch<{ key: string; value: unknown }>(`/admin/settings/${encodeURIComponent(key)}`, {
    value,
  });
}

export function getSettingsHistory(
  key?: string,
  limit = 50
): Promise<{ data: unknown[]; page: { limit: number; offset: number; total: number } }> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (key) params.set("key", key);
  return api.get(`/admin/settings/history?${params.toString()}`);
}
