import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getSyncStatus } from "../services/api";
import { parseServerDate } from "../lib/format";

/**
 * Polls Plaid sync status and refreshes every query when a sync finishes.
 * Mounted once by Layout so it runs on both desktop and mobile shells.
 */
export function useSyncWatcher() {
  const queryClient = useQueryClient();

  const syncStatus = useQuery({
    queryKey: ["plaid", "sync-status"],
    queryFn: getSyncStatus,
    refetchInterval: 30_000,
    staleTime: 15_000,
  });

  // When a poll observes the sync finishing (true -> false), refresh all
  // queries so every page picks up the post-sync data.
  const prevSyncingRef = useRef<boolean | null>(null);
  useEffect(() => {
    const syncing = syncStatus.data?.syncing;
    if (syncing === undefined) return;
    if (prevSyncingRef.current === true && syncing === false) {
      queryClient.invalidateQueries();
    }
    prevSyncingRef.current = syncing;
  }, [syncStatus.data?.syncing, queryClient]);

  return syncStatus;
}

export const relativeTime = (iso: string) => {
  const diffSec = Math.floor((Date.now() - parseServerDate(iso).getTime()) / 1000);
  if (diffSec < 60) return "JUST NOW";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}M AGO`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}H AGO`;
  return `${Math.floor(diffSec / 86400)}D AGO`;
};
