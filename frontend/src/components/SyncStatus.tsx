import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getSyncStatus } from "../services/api";
import { relativeTime } from "../hooks/useSyncWatcher";
import { StatusDot } from "./ui";

/** Plaid environment from /health (PRODUCTION, SANDBOX, OFFLINE). */
export function usePlaidEnv() {
  const [plaidEnv, setPlaidEnv] = useState<string | null>(null);
  useEffect(() => {
    fetch(`${import.meta.env.VITE_API_BASE ?? "http://localhost:8101"}/health`)
      .then((r) => r.json())
      .then((d) => setPlaidEnv(d.plaid_env || "unknown"))
      .catch(() => setPlaidEnv("offline"));
  }, []);
  return plaidEnv;
}

export function useSyncStatusQuery() {
  // Polling + post-sync refresh live in useSyncWatcher (mounted by Layout).
  return useQuery({
    queryKey: ["plaid", "sync-status"],
    queryFn: getSyncStatus,
    staleTime: 15_000,
  });
}

/** Compact sync indicator: "Synced 2m ago", "Syncing…", "Relink needed". */
export function SyncIndicator({ short }: { short?: boolean }) {
  const { data, isError } = useSyncStatusQuery();
  if (isError) return <StatusDot tone="neg">Offline</StatusDot>;
  if (!data) return <StatusDot tone="neutral">Checking…</StatusDot>;
  if (data.items_needing_relink.length > 0) return <StatusDot tone="warn">Relink needed</StatusDot>;
  if (data.syncing) return <StatusDot tone="warn">Syncing…</StatusDot>;
  if (short) return <StatusDot tone="pos">Synced</StatusDot>;
  return (
    <StatusDot tone="pos">
      {data.last_synced ? `Synced ${relativeTime(data.last_synced).toLowerCase()}` : "Never synced"}
    </StatusDot>
  );
}

/** Card with Plaid environment, last sync and relink warnings. */
export function SyncCard() {
  const { data } = useSyncStatusQuery();
  const plaidEnv = usePlaidEnv();
  const relink = data?.items_needing_relink ?? [];
  return (
    <div style={{ padding: 12, borderRadius: "var(--radius-md)", background: "var(--surface-2)", display: "flex", flexDirection: "column", gap: 4 }}>
      <span style={{ fontSize: 12, color: "var(--muted)" }}>
        Plaid · {plaidEnv ? plaidEnv.charAt(0).toUpperCase() + plaidEnv.slice(1) : "…"}
      </span>
      <SyncIndicator />
      {relink.length > 0 && <span style={{ fontSize: 12, color: "var(--warn)" }}>{relink.join(", ")}</span>}
    </div>
  );
}
