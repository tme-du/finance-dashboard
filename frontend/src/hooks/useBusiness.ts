import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  getBusinessSummary,
  getBusinessContractors,
  getBusinessPnl,
  setAccountBusiness,
} from "../services/api";

const STALE_TIME = 2 * 60 * 1000; // 2 min
const REFETCH_INTERVAL = 5 * 60 * 1000; // 5 min

export function useBusinessSummary() {
  return useQuery({
    queryKey: ["business", "summary"],
    queryFn: getBusinessSummary,
    staleTime: STALE_TIME,
    refetchInterval: REFETCH_INTERVAL,
  });
}

export function useBusinessContractors() {
  return useQuery({
    queryKey: ["business", "contractors"],
    queryFn: getBusinessContractors,
    staleTime: STALE_TIME,
    refetchInterval: REFETCH_INTERVAL,
  });
}

export function useBusinessPnl() {
  return useQuery({
    queryKey: ["business", "pnl"],
    queryFn: getBusinessPnl,
    staleTime: STALE_TIME,
    refetchInterval: REFETCH_INTERVAL,
  });
}

export function useSetAccountBusiness() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, is_business }: { id: number; is_business: boolean }) =>
      setAccountBusiness(id, is_business),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
      queryClient.invalidateQueries({ queryKey: ["business", "pnl"] });
    },
  });
}
