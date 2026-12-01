import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getBudgetCoach, generateBudgetCoach } from "../services/api";

export function useBudgetCoach(enabled = true) {
  return useQuery({
    queryKey: ["budgets", "coach"],
    queryFn: getBudgetCoach,
    enabled,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
    retry: 1,
  });
}

export function useGenerateBudgetCoach() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: generateBudgetCoach,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["budgets", "coach"] });
    },
  });
}
