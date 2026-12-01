import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { addOwnAccount, getOwnAccounts, removeOwnAccount } from "../services/api";

// Own-account changes recategorize transfers, which ripples into every
// spending total and the recurring views.
function invalidateAll(queryClient: QueryClient) {
  for (const key of [
    "own-accounts", "transactions", "tx-summary", "budgets", "calendar", "calendar-month",
    "spending-trends", "recurring", "recurring-summary", "upcoming-payments", "subscriptions",
  ]) {
    queryClient.invalidateQueries({ queryKey: [key] });
  }
}

export function useOwnAccounts() {
  return useQuery({
    queryKey: ["own-accounts"],
    queryFn: getOwnAccounts,
  });
}

export function useAddOwnAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (keyword: string) => addOwnAccount(keyword),
    onSuccess: () => invalidateAll(queryClient),
  });
}

export function useRemoveOwnAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => removeOwnAccount(id),
    onSuccess: () => invalidateAll(queryClient),
  });
}

/** Best guess at the payee in a P2P transfer name:
 *  "Zelle payment to Funmi Otusajo JPM99d1kens4" → "Funmi Otusajo". */
export function guessPayee(name: string): string {
  const s = name
    .replace(/^(zelle payment to|cash app\s*\*|venmo\s*\*?|apple cash sent money?)\s*/i, "")
    .split("*")[0];
  const words: string[] = [];
  for (const w of s.trim().split(/\s+/)) {
    if (/\d/.test(w) || words.length === 3) break;
    words.push(w);
  }
  return words.join(" ");
}
