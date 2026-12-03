import { api } from "./client";
import type { AdminReferralRule, CreateRulePayload } from "../types";

export async function listRules(): Promise<{ data: AdminReferralRule[] }> {
  return api.get<{ data: AdminReferralRule[] }>("/admin/referral-rules");
}

export async function getRule(id: string): Promise<AdminReferralRule> {
  return api.get<AdminReferralRule>(`/admin/referral-rules/${id}`);
}

export async function createRuleVersion(
  payload: CreateRulePayload
): Promise<AdminReferralRule> {
  return api.post<AdminReferralRule>("/admin/referral-rules", payload);
}

export async function deactivateRule(id: string): Promise<AdminReferralRule> {
  return api.post<AdminReferralRule>(`/admin/referral-rules/${id}/deactivate`);
}
