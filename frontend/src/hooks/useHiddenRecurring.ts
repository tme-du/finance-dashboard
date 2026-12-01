import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { getHiddenRecurring, hideRecurring, unhideRecurring } from "../services/api";

// Hiding a merchant changes every view built on recurring detection.
function invalidateRecurring(queryClient: QueryClient) {
  for (const key of ["hidden-recurring", "recurring", "recurring-summary", "upcoming-payments", "subscriptions"]) {
    queryClient.invalidateQueries({ queryKey: [key] });
  }
}

export function useHiddenRecurring() {
  return useQuery({
    queryKey: ["hidden-recurring"],
    queryFn: getHiddenRecurring,
  });
}

export function useHideRecurring() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ normalizedName, name }: { normalizedName: string; name: string }) =>
      hideRecurring(normalizedName, name),
    onSuccess: () => invalidateRecurring(queryClient),
  });
}

export function useUnhideRecurring() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => unhideRecurring(id),
    onSuccess: () => invalidateRecurring(queryClient),
  });
}
