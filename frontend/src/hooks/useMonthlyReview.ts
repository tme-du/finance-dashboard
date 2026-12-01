import { useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getMonthlyReview, generateMonthlyReview } from "../services/api";

export function useMonthlyReview(enabled = true) {
  const generate = useGenerateMonthlyReview();
  const triggeredRef = useRef(false);

  const query = useQuery({
    queryKey: ["ai", "monthly-review"],
    queryFn: () => getMonthlyReview(),
    enabled,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
    retry: 1,
  });

  // The GET endpoint is read-only: if there is no review for the previous
  // month it returns null. Generate one (idempotent POST) exactly once,
  // then the invalidation in useGenerateMonthlyReview refetches this query.
  useEffect(() => {
    if (
      enabled &&
      query.isSuccess &&
      query.data === null &&
      !triggeredRef.current &&
      !generate.isPending
    ) {
      triggeredRef.current = true;
      generate.mutate();
    }
  }, [enabled, query.isSuccess, query.data, generate]);

  return { query, generate };
}

export function useGenerateMonthlyReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: generateMonthlyReview,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ai", "monthly-review"] });
    },
  });
}
