import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";

export interface DashboardData {
  holdings: { metal: string; grams: string; invested_inr: string }[];
  wallet_balance_inr: string;
  total_referral_earnings_inr: string;
  recent_deposits: {
    id: string;
    metal: string;
    amount_inr: string;
    status: string;
    grams_credited: string | null;
    submitted_at: string;
  }[];
}

/** Member overview (balance + holdings). Shared by the shell's balance strip and the dashboard. */
export function useDashboard() {
  return useQuery<DashboardData>({
    queryKey: ["me", "dashboard"],
    queryFn: () => api.get<DashboardData>("/me/dashboard"),
    staleTime: 30_000,
  });
}
