import { useQuery } from "@tanstack/react-query";
import { getPublicConfig } from "../api/config";

/** Public app config. Polls so a maintenance toggle reaches users within ~30s. */
export function usePublicConfig() {
  return useQuery({
    queryKey: ["public", "config"],
    queryFn: getPublicConfig,
    staleTime: 30_000,
    refetchInterval: 30_000,
    retry: false,
  });
}
