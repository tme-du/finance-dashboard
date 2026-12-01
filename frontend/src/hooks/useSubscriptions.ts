import { useQuery } from "@tanstack/react-query";
import { getSubscriptions } from "../services/api";

export function useSubscriptions(enabled = true) {
  return useQuery({
    queryKey: ["subscriptions"],
    queryFn: getSubscriptions,
    enabled,
  });
}
