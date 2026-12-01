import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getNetworthCurrent, getNetworthHistory, getNetworthMonthly, takeSnapshot, getSchedulerStatus, getMilestones, getWealthScore } from "../services/api";

export function useNetworthCurrent() {
  return useQuery({
    queryKey: ["networth", "current"],
    queryFn: getNetworthCurrent,
  });
}

export function useNetworthHistory(period: "7d" | "30d" | "90d" | "1y" | "all") {
  return useQuery({
    queryKey: ["networth", "history", period],
    queryFn: () => getNetworthHistory(period),
  });
}

export function useNetworthMonthly() {
  return useQuery({
    queryKey: ["networth", "monthly"],
    queryFn: () => getNetworthMonthly(24),
  });
}

export function useSnapshot() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: takeSnapshot,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["networth"] });
    },
  });
}

export function useSchedulerStatus() {
  return useQuery({
    queryKey: ["networth", "scheduler-status"],
    queryFn: getSchedulerStatus,
  });
}

export function useMilestones() {
  return useQuery({
    queryKey: ["networth", "milestones"],
    queryFn: getMilestones,
  });
}

export function useWealthScore() {
  return useQuery({
    queryKey: ["networth", "wealth-score"],
    queryFn: getWealthScore,
  });
}
