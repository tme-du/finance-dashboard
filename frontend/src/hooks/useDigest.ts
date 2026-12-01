import { useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  getWeeklyDigest,
  generateWeeklyDigest,
  getDigestHistory,
  getDigestDetail,
  markDigestRead,
  dismissDigest,
} from "../services/api";

export function useWeeklyDigest(enabled = true) {
  const generate = useGenerateDigest();
  const triggeredRef = useRef(false);

  const query = useQuery({
    queryKey: ["digest", "weekly"],
    queryFn: () => getWeeklyDigest(),
    enabled,
    staleTime: 5 * 60 * 1000, // 5 minutes
  });

  // The GET endpoint is read-only: if there is no digest for the current
  // week it returns null. Generate one (idempotent POST) exactly once,
  // then the invalidation in useGenerateDigest refetches this query.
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

  return query;
}

export function useDigestHistory(limit = 12) {
  return useQuery({
    queryKey: ["digest", "history", limit],
    queryFn: () => getDigestHistory(limit),
  });
}

export function useDigestDetail(id: number | null) {
  return useQuery({
    queryKey: ["digest", "detail", id],
    queryFn: () => getDigestDetail(id!),
    enabled: !!id,
  });
}

export function useGenerateDigest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: generateWeeklyDigest,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["digest"] });
    },
  });
}

export function useMarkDigestRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: markDigestRead,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["digest"] });
    },
  });
}

export function useDismissDigest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: dismissDigest,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["digest"] });
    },
  });
}
