import { useQuery } from "@tanstack/react-query";
import { getAIInsights, getTaxInsights } from "../services/api";

export function useAIInsights() {
  return useQuery({
    queryKey: ["ai", "insights"],
    queryFn: getAIInsights,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
    retry: 1,
  });
}

export function useTaxInsights(enabled = true) {
  return useQuery({
    queryKey: ["ai", "tax-insights"],
    queryFn: getTaxInsights,
    enabled,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
    retry: 1,
  });
}
