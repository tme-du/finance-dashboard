import type { QueryClient } from "@tanstack/react-query";
import type { AdvisorAction } from "../services/api";

// Transaction changes ripple into every aggregate view — mirrors the
// invalidation list of useUpdateTransaction in hooks/useTransactions.ts.
const TRANSACTION_KEYS: string[][] = [
  ["transactions"],
  ["tx-summary"],
  ["budgets"],
  ["calendar"],
  ["calendar-month"],
  ["spending-trends"],
  ["recurring"],
  ["recurring-summary"],
];

// Tool-name fragment -> react-query keys that become stale when the advisor
// writes through that tool. Matched case-insensitively against the tool name.
const TOOL_KEY_MAP: { test: RegExp; keys: string[][] }[] = [
  { test: /budget/, keys: [["budgets"]] },
  { test: /goal/, keys: [["goals"]] },
  { test: /bill/, keys: [["bills"]] },
  { test: /transaction|recategor|categor|merchant/, keys: TRANSACTION_KEYS },
  { test: /account/, keys: [["accounts"]] },
  { test: /net_?worth|snapshot/, keys: [["networth"]] },
  { test: /sync/, keys: [["plaid", "sync-status"]] },
];

// These touch broad swaths of data; refresh the whole cache.
const INVALIDATE_ALL = /trigger_sync|take_net_worth_snapshot/;

/**
 * After an advisor chat response, invalidate the query keys affected by the
 * actions it performed so open pages reflect the changes immediately.
 * Read-only lookups and non-"done" actions never trigger a refresh.
 */
export function invalidateAfterAdvisorActions(
  qc: QueryClient,
  actions: AdvisorAction[] | undefined,
) {
  const applied = (actions ?? []).filter((a) => a.status === "done" && !a.read);
  if (applied.length === 0) return;

  if (applied.some((a) => INVALIDATE_ALL.test(a.tool.toLowerCase()))) {
    qc.invalidateQueries();
    return;
  }

  const keys = new Map<string, string[]>();
  for (const action of applied) {
    const tool = action.tool.toLowerCase();
    let matched = false;
    for (const { test, keys: toolKeys } of TOOL_KEY_MAP) {
      if (test.test(tool)) {
        matched = true;
        for (const key of toolKeys) keys.set(JSON.stringify(key), key);
      }
    }
    // Unknown write tool: refresh everything rather than risk stale pages.
    if (!matched) {
      qc.invalidateQueries();
      return;
    }
  }

  for (const key of keys.values()) {
    qc.invalidateQueries({ queryKey: key });
  }
}
