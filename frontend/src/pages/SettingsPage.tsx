import { useState, useEffect, type CSSProperties, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  syncAccounts,
  deleteAccount,
  recategorizeTransactions,
  updateManualAccount,
  getTransactions,
  getNetworthHistory,
  getAccounts,
} from "../services/api";
import type { Transaction } from "../services/api";
import { useNetworthCurrent, useSchedulerStatus, useSnapshot } from "../hooks/useNetworth";
import { useSetAccountBusiness } from "../hooks/useBusiness";
import { useHiddenRecurring, useUnhideRecurring } from "../hooks/useHiddenRecurring";
import { useAddOwnAccount, useOwnAccounts, useRemoveOwnAccount } from "../hooks/useOwnAccounts";
import { useDigestHistory, useDigestDetail, useGenerateDigest } from "../hooks/useDigest";
import ConnectAccount from "../components/ConnectAccount";
import { useResponsive } from "../hooks/useIsMobile";
import {
  Page, PageHeader, Card, SectionHeader, ListRow, Avatar, Badge, StatusDot, EmptyState,
  Button, TextInput, Field, Switch,
} from "../components/ui";
import { Icon, type IconName } from "../components/icons";

type SettingsTab =
  | "accounts"
  | "profile"
  | "sync"
  | "ai"
  | "notifications"
  | "digest"
  | "export"
  | "danger";

const NAV_ITEMS: { id: SettingsTab; label: string; icon: IconName; danger?: boolean }[] = [
  { id: "accounts", label: "Connected accounts", icon: "wallet" },
  { id: "profile", label: "Profile", icon: "home" },
  { id: "sync", label: "Sync settings", icon: "refresh" },
  { id: "ai", label: "AI Advisor", icon: "spark" },
  { id: "notifications", label: "Notifications", icon: "bell" },
  { id: "digest", label: "Digest history", icon: "list" },
  { id: "export", label: "Export data", icon: "send" },
  { id: "danger", label: "Danger zone", icon: "alert", danger: true },
];

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

const sentence = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : s);

function ErrorBanner({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 10,
        padding: "10px 12px",
        borderRadius: "var(--radius-md)",
        background: "var(--neg-soft)",
        color: "var(--neg)",
        fontSize: 13,
        fontWeight: 500,
        overflowWrap: "anywhere",
      }}
    >
      <span style={{ display: "flex", flexShrink: 0, marginTop: 1 }}>
        <Icon name="alert" size={16} />
      </span>
      <span>{children}</span>
    </div>
  );
}

/** Label/description on the left, control on the right (stacks on phones when `stack`). */
function SettingRow({
  label,
  description,
  control,
  stack,
  divider = true,
}: {
  label: ReactNode;
  description?: ReactNode;
  control: ReactNode;
  stack?: boolean;
  divider?: boolean;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: stack ? "column" : "row",
        alignItems: stack ? "stretch" : "center",
        justifyContent: "space-between",
        gap: stack ? 10 : 16,
        padding: "12px 0",
        minHeight: 52,
        borderBottom: divider ? "1px solid var(--border)" : "none",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
        <span style={{ fontSize: 14, fontWeight: 500 }}>{label}</span>
        {description && <span style={{ fontSize: 13, color: "var(--muted)" }}>{description}</span>}
      </div>
      <div style={{ flexShrink: 0, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>{control}</div>
    </div>
  );
}

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<SettingsTab>("accounts");
  const [confirmUnlink, setConfirmUnlink] = useState<number | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { isMobile, m } = useResponsive();

  const networth = useNetworthCurrent();

  // Account details carry the is_business flag (breakdown rows do not).
  const accountsDetail = useQuery({
    queryKey: ["accounts"],
    queryFn: getAccounts,
  });
  const setBusiness = useSetAccountBusiness();
  const businessIds = new Set(
    (accountsDetail.data ?? []).filter((a) => a.is_business).map((a) => a.id),
  );

  const sync = useMutation({
    mutationFn: syncAccounts,
    onSuccess: () => {
      queryClient.invalidateQueries();
    },
  });

  const unlink = useMutation({
    mutationFn: deleteAccount,
    onSuccess: () => {
      setConfirmUnlink(null);
      queryClient.invalidateQueries();
    },
  });

  const allAccounts = [
    ...(networth.data?.breakdown.assets ?? []).map((a) => ({ ...a, kind: "asset" as const })),
    ...(networth.data?.breakdown.liabilities ?? []).map((l) => ({ ...l, kind: "liability" as const })),
  ];

  // ── Section menu ────────────────────────────────────────────────
  const nav = isMobile ? (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 8 }}>
      {NAV_ITEMS.map((item) => {
        const active = activeTab === item.id;
        const fg = item.danger ? "var(--neg)" : active ? "var(--accent)" : "var(--text)";
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            aria-current={active ? "page" : undefined}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              minHeight: 48,
              minWidth: 0,
              padding: "8px 12px",
              borderRadius: 14,
              border: `1px solid ${active ? (item.danger ? "var(--neg)" : "var(--accent)") : "var(--border)"}`,
              background: active ? (item.danger ? "var(--neg-soft)" : "var(--accent-soft)") : "var(--surface)",
              color: fg,
              fontSize: 13,
              fontWeight: 500,
              textAlign: "left",
              cursor: "pointer",
            }}
          >
            <span style={{ display: "flex", flexShrink: 0, color: item.danger ? "var(--neg)" : active ? "var(--accent)" : "var(--muted)" }}>
              <Icon name={item.icon} size={16} />
            </span>
            <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{item.label}</span>
          </button>
        );
      })}
    </div>
  ) : (
    <Card padding={8} style={{ gap: 2, position: "sticky", top: 0 }}>
      {NAV_ITEMS.map((item) => {
        const active = activeTab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            aria-current={active ? "page" : undefined}
            onMouseEnter={(e) => {
              if (!active) e.currentTarget.style.background = "var(--surface-2)";
            }}
            onMouseLeave={(e) => {
              if (!active) e.currentTarget.style.background = "transparent";
            }}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              height: 40,
              padding: "0 12px",
              borderRadius: 10,
              border: "none",
              background: active ? (item.danger ? "var(--neg-soft)" : "var(--accent-soft)") : "transparent",
              color: item.danger ? "var(--neg)" : active ? "var(--accent)" : "var(--text)",
              fontSize: 14,
              fontWeight: active ? 600 : 500,
              textAlign: "left",
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
          >
            <span style={{ display: "flex", color: item.danger ? "var(--neg)" : active ? "var(--accent)" : "var(--muted)" }}>
              <Icon name={item.icon} size={17} />
            </span>
            {item.label}
          </button>
        );
      })}
    </Card>
  );

  const content = (
    <div style={{ display: "flex", flexDirection: "column", gap: m(16, 18), minWidth: 0 }}>
      {activeTab === "accounts" && (
        <Card>
          <SectionHeader
            icon="wallet"
            title="Connected accounts"
            subtitle={`${allAccounts.length} account${allAccounts.length === 1 ? "" : "s"}`}
            action={isMobile ? undefined : <ConnectAccount />}
          />
          {isMobile && <ConnectAccount />}
          {updateError && <ErrorBanner>{updateError}</ErrorBanner>}
          <div>
            {allAccounts.map((account, idx) => {
              const isManual = account.source === "manual";
              const isBiz = businessIds.has(account.account_id);
              const pendingThis = setBusiness.isPending && setBusiness.variables?.id === account.account_id;
              const last = idx === allAccounts.length - 1;

              const actions = (
                <>
                  <Button
                    size="sm"
                    icon={isBiz ? "check" : "briefcase"}
                    onClick={() => setBusiness.mutate({ id: account.account_id, is_business: !isBiz })}
                    disabled={pendingThis}
                    title={
                      isBiz
                        ? "Counted in Homewick business P&L — click to unmark"
                        : "Mark this account as a business account for Homewick P&L"
                    }
                    style={{
                      ...(isBiz ? { background: "var(--accent-soft)", color: "var(--accent)", borderColor: "transparent" } : {}),
                      ...(isMobile ? { flex: "1 1 auto" } : {}),
                    }}
                  >
                    {pendingThis ? "Saving…" : isBiz ? "Business" : "Mark business"}
                  </Button>
                  {isManual ? (
                    <Button
                      size="sm"
                      icon="edit"
                      style={isMobile ? { flex: "1 1 auto" } : undefined}
                      onClick={() => {
                        const isLiabilityAccount = account.kind === "liability";
                        const newBal = prompt(
                          isLiabilityAccount
                            ? "Enter new balance (positive number — stored as amount owed):"
                            : "Enter new balance:",
                          String(Math.abs(account.balance)),
                        );
                        if (newBal !== null && !isNaN(parseFloat(newBal))) {
                          const parsed = parseFloat(newBal);
                          // Same sign convention as account creation:
                          // liabilities are stored negative.
                          const balance = isLiabilityAccount ? -Math.abs(parsed) : Math.abs(parsed);
                          setUpdateError(null);
                          updateManualAccount(account.account_id, { balance })
                            .then(() => {
                              queryClient.invalidateQueries();
                            })
                            .catch(() => {
                              setUpdateError(`Failed to update the balance for ${account.name}. Please try again.`);
                            });
                        }
                      }}
                    >
                      Update
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      icon="refresh"
                      style={isMobile ? { flex: "1 1 auto" } : undefined}
                      onClick={() => sync.mutate()}
                      disabled={sync.isPending}
                    >
                      {sync.isPending ? "Syncing…" : "Sync"}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="danger"
                    style={isMobile ? { flex: "1 1 auto" } : undefined}
                    onClick={() => setConfirmUnlink(account.account_id)}
                  >
                    {isManual ? "Delete" : "Unlink"}
                  </Button>
                </>
              );

              const row = (
                <ListRow
                  divider={false}
                  leading={<Avatar text={initials(account.name)} />}
                  title={
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      {account.name}
                      <Badge tone={isManual ? "warn" : "accent"}>{isManual ? "Manual" : "Plaid"}</Badge>
                    </span>
                  }
                  subtitle={
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span>
                        {sentence(account.type)} · {sentence(account.kind)}
                      </span>
                      <StatusDot tone={isManual || sync.isPending ? "warn" : "pos"}>
                        <span style={{ fontSize: 12 }}>{isManual ? "Manual balance" : sync.isPending ? "Syncing…" : "Linked"}</span>
                      </StatusDot>
                    </span>
                  }
                />
              );

              return (
                <div key={account.account_id} style={{ borderBottom: last ? "none" : "1px solid var(--border)", paddingBottom: 12 }}>
                  {row}
                  {/* Actions sit under the name so long account names never get squeezed */}
                  <div style={{ display: "flex", gap: isMobile ? 8 : 6, flexWrap: "wrap", paddingLeft: isMobile ? 0 : 50 }}>{actions}</div>
                  {confirmUnlink === account.account_id && (
                    <div
                      style={{
                        margin: isMobile ? "10px 0 0" : "0 0 12px",
                        padding: "10px 12px",
                        borderRadius: "var(--radius-md)",
                        background: "var(--neg-soft)",
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        flexWrap: "wrap",
                      }}
                    >
                      <span style={{ color: "var(--neg)", fontSize: 13, fontWeight: 500, flex: isMobile ? "1 1 100%" : "1 1 auto" }}>
                        {isManual ? "Delete" : "Unlink"} {account.name}?
                      </span>
                      <Button size="sm" variant="secondary" onClick={() => setConfirmUnlink(null)} style={isMobile ? { flex: 1 } : undefined}>
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => unlink.mutate(account.account_id)}
                        disabled={unlink.isPending}
                        style={{ background: "var(--neg)", color: "var(--on-accent)", ...(isMobile ? { flex: 1 } : {}) }}
                      >
                        {unlink.isPending ? "Removing…" : `Yes, ${isManual ? "delete" : "unlink"}`}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {allAccounts.length === 0 && <EmptyState icon="wallet" title="No accounts connected" body="Connect a bank to start tracking balances." />}
        </Card>
      )}

      {activeTab === "sync" && <SyncSettingsTab sync={sync} queryClient={queryClient} />}

      {activeTab === "profile" && (
        <Card>
          <SectionHeader icon="user" title="Profile" subtitle="Stored in this browser" />
          <div>
            <InputRow label="Display name" defaultValue="Mabaje Family" storageKey="cc-setting-display-name" />
            <InputRow label="Currency" defaultValue="USD" storageKey="cc-setting-currency" />
            <InputRow label="Timezone" defaultValue="America/New_York" storageKey="cc-setting-timezone" divider={false} />
          </div>
        </Card>
      )}

      {activeTab === "ai" && (
        <Card>
          <SectionHeader icon="spark" title="AI Advisor settings" />
          <div>
            <ToggleRow label="Enable AI insights" defaultOn storageKey="cc-setting-ai-insights" />
            <ToggleRow label="Spending alerts" defaultOn storageKey="cc-setting-spending-alerts" />
            <ToggleRow label="Goal progress notifications" defaultOn storageKey="cc-setting-goal-progress" />
            <ToggleRow label="Investment suggestions" defaultOn={false} storageKey="cc-setting-investment-suggestions" divider={false} />
          </div>
        </Card>
      )}

      {activeTab === "notifications" && (
        <>
          <Card>
            <SectionHeader icon="bell" title="Notifications" />
            <div>
              <ToggleRow label="Large transaction alerts" defaultOn storageKey="cc-setting-large-tx-alerts" />
              <ToggleRow label="Low balance warnings" defaultOn storageKey="cc-setting-low-balance-warnings" />
              <ToggleRow label="Goal milestone alerts" defaultOn storageKey="cc-setting-goal-milestone-alerts" />
              <ToggleRow label="Weekly summary" defaultOn={false} storageKey="cc-setting-weekly-summary" divider={false} />
            </div>
          </Card>

          {/* Weekly Digest Email Preference */}
          <Card>
            <SectionHeader icon="send" title="Weekly digest email" subtitle="Receive your Monday morning financial summary by email." />
            <div>
              <InputRow label="Email" defaultValue="" storageKey="cc-setting-digest-email" type="email" placeholder="you@example.com" />
              <ToggleRow label="Enable weekly digest email" defaultOn={false} storageKey="cc-setting-digest-email-enabled" divider={false} />
            </div>
            <span style={{ fontSize: 12, color: "var(--faint)" }}>
              Email delivery is coming soon — this preference is stored locally in this browser.
            </span>
          </Card>
        </>
      )}

      {activeTab === "digest" && <DigestHistoryTab />}

      {activeTab === "export" && <ExportTab />}

      {activeTab === "danger" && (
        <Card style={{ borderColor: "var(--neg-soft)" }}>
          <SectionHeader
            title={<span style={{ color: "var(--neg)" }}>Danger zone</span>}
            subtitle="These actions can’t be undone."
          />
          <div>
            <SettingRow
              stack={isMobile}
              label="Disconnect all accounts"
              description={
                <>
                  This will remove all linked bank accounts and their data.
                  <br />
                  <span style={{ color: "var(--faint)", fontSize: 12 }}>
                    No backend support yet — unlink accounts individually from Connected accounts.
                  </span>
                </>
              }
              control={
                <>
                  <Badge tone="warn">Not wired</Badge>
                  <Button variant="danger" disabled style={{ cursor: "not-allowed", ...(isMobile ? { flex: 1 } : {}) }}>
                    Disconnect all
                  </Button>
                </>
              }
            />
            <SettingRow
              stack={isMobile}
              divider={false}
              label="Reset database"
              description={
                <>
                  Permanently delete all data including accounts, transactions, goals, and snapshots.
                  <br />
                  <span style={{ color: "var(--faint)", fontSize: 12 }}>No backend support yet.</span>
                </>
              }
              control={
                <>
                  <Badge tone="warn">Not wired</Badge>
                  <Button variant="danger" disabled style={{ cursor: "not-allowed", ...(isMobile ? { flex: 1 } : {}) }}>
                    Reset all data
                  </Button>
                </>
              }
            />
          </div>
        </Card>
      )}
    </div>
  );

  return (
    <Page>
      <PageHeader title="Settings" subtitle="Accounts, sync, notifications and data" />
      {isMobile ? (
        <>
          {nav}
          {content}
        </>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "220px minmax(0, 1fr)", gap: 18, alignItems: "start" }}>
          {nav}
          {content}
        </div>
      )}
    </Page>
  );
}

function SyncSettingsTab({ sync, queryClient }: { sync: ReturnType<typeof useMutation<{ accounts_updated: number; transactions_added: number }>>; queryClient: ReturnType<typeof useQueryClient> }) {
  const schedulerStatus = useSchedulerStatus();
  const snapshot = useSnapshot();
  const [snapshotSaved, setSnapshotSaved] = useState(false);
  const [recatResult, setRecatResult] = useState<{ updated: number; total: number } | null>(null);
  const { isMobile } = useResponsive();

  const recategorize = useMutation({
    mutationFn: recategorizeTransactions,
    onSuccess: (data) => {
      setRecatResult(data);
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });

  useEffect(() => {
    if (snapshotSaved) {
      const timer = setTimeout(() => setSnapshotSaved(false), 2000);
      return () => clearTimeout(timer);
    }
  }, [snapshotSaved]);

  const formatDate = (iso: string | null) => {
    if (!iso) return "—";
    const d = new Date(iso);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
      + " · "
      + d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
  };

  const kv = (label: string, value: ReactNode, last = false) => (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 12,
        padding: "10px 0",
        borderBottom: last ? "none" : "1px solid var(--border)",
        fontSize: 14,
      }}
    >
      <span style={{ color: "var(--muted)" }}>{label}</span>
      <span style={{ fontWeight: 500, textAlign: "right" }}>{value}</span>
    </div>
  );

  return (
    <>
      <Card>
        <SectionHeader icon="refresh" title="Sync settings" />
        <div>
          <ToggleRow label="Auto-sync on launch" defaultOn storageKey="cc-setting-autosync-on-launch" />
          <ToggleRow label="Sync transactions daily" defaultOn storageKey="cc-setting-sync-daily" />
          <ToggleRow label="Sync notifications" defaultOn={false} storageKey="cc-setting-sync-notifications" divider={false} />
        </div>
      </Card>

      {/* Auto Net Worth Snapshot section */}
      <Card>
        <SectionHeader icon="trend" title="Auto net worth snapshot" subtitle="Takes a daily snapshot at midnight to build your history chart." />

        {schedulerStatus.data && (
          <div>
            {kv(
              "Status",
              <StatusDot tone={schedulerStatus.data.enabled ? "pos" : "neg"}>{schedulerStatus.data.enabled ? "Active" : "Inactive"}</StatusDot>,
            )}
            {kv("Next run", formatDate(schedulerStatus.data.next_run))}
            {schedulerStatus.data.last_run && kv("Last run", formatDate(schedulerStatus.data.last_run))}
            {kv("Snapshots", `${schedulerStatus.data.total_snapshots} total`, true)}
          </div>
        )}

        <div>
          <Button
            icon={snapshotSaved ? "check" : "plus"}
            full={isMobile}
            onClick={() => {
              snapshot.mutate(undefined, {
                onSuccess: () => setSnapshotSaved(true),
              });
            }}
            disabled={snapshot.isPending}
            style={snapshotSaved ? { color: "var(--pos)" } : undefined}
          >
            {snapshot.isPending ? "Saving…" : snapshotSaved ? "Snapshot saved" : "Take snapshot now"}
          </Button>
        </div>
      </Card>

      <Card>
        <SectionHeader icon="settings" title="Maintenance" />
        <SettingRow
          stack={isMobile}
          label="Sync all accounts"
          description="Pull the latest balances and transactions from every linked bank."
          control={
            <Button variant="primary" icon="refresh" onClick={() => sync.mutate()} disabled={sync.isPending} full={isMobile}>
              {sync.isPending ? "Syncing…" : "Sync all now"}
            </Button>
          }
        />
        <SettingRow
          stack={isMobile}
          divider={false}
          label="Recategorize transactions"
          description={
            recatResult ? (
              <span style={{ color: "var(--pos)" }}>
                Updated {recatResult.updated} of {recatResult.total} transactions
              </span>
            ) : (
              "Re-run the category rules over every transaction."
            )
          }
          control={
            <Button
              icon="refresh"
              full={isMobile}
              onClick={() => {
                setRecatResult(null);
                recategorize.mutate();
              }}
              disabled={recategorize.isPending}
            >
              {recategorize.isPending ? "Recategorizing…" : "Recategorize all"}
            </Button>
          }
        />
      </Card>

      <OwnAccountsCard />
      <HiddenRecurringCard />
    </>
  );
}

function OwnAccountsCard() {
  const own = useOwnAccounts();
  const add = useAddOwnAccount();
  const remove = useRemoveOwnAccount();
  const [draft, setDraft] = useState("");
  const items = own.data ?? [];

  const submit = () => {
    const keyword = draft.trim();
    if (keyword.length < 2) return;
    add.mutate(keyword, { onSuccess: () => setDraft("") });
  };

  return (
    <Card>
      <SectionHeader
        icon="wallet"
        title="My own accounts"
        subtitle="Zelle, Cash App or wires to these names are transfers between your accounts, not money sent to people."
      />
      <div style={{ display: "flex", gap: 8 }}>
        <TextInput
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          placeholder="Name as it appears, e.g. Navy"
          style={{ flex: 1, minWidth: 0 }}
        />
        <Button icon="plus" onClick={submit} disabled={add.isPending || draft.trim().length < 2}>
          Add
        </Button>
      </div>
      {add.isError && <span style={{ fontSize: 13, color: "var(--neg)" }}>Couldn't add it. Try again.</span>}
      {items.length > 0 && (
        <div>
          {items.map((k, i) => (
            <ListRow
              key={k.id}
              title={k.keyword.replace(/\b\w/g, (c) => c.toUpperCase())}
              trailing={
                <Button
                  size="sm"
                  variant="ghost"
                  icon="trash"
                  aria-label={`Remove ${k.keyword}`}
                  disabled={remove.isPending && remove.variables === k.id}
                  onClick={() => remove.mutate(k.id)}
                />
              }
              divider={i < items.length - 1}
            />
          ))}
        </div>
      )}
    </Card>
  );
}

function HiddenRecurringCard() {
  const hidden = useHiddenRecurring();
  const unhide = useUnhideRecurring();
  const items = hidden.data ?? [];

  return (
    <Card>
      <SectionHeader
        icon="trash"
        title="Removed from recurring"
        subtitle="Merchants you removed from upcoming payments, recurring and subscriptions."
      />
      {hidden.isLoading ? (
        <span style={{ fontSize: 13, color: "var(--muted)" }}>Loading…</span>
      ) : items.length === 0 ? (
        <span style={{ fontSize: 13, color: "var(--muted)" }}>Nothing removed. Use the trash icon on any upcoming or recurring item.</span>
      ) : (
        <div>
          {items.map((h, i) => (
            <ListRow
              key={h.id}
              title={h.name}
              trailing={
                <Button
                  size="sm"
                  icon="refresh"
                  disabled={unhide.isPending && unhide.variables === h.id}
                  onClick={() => unhide.mutate(h.id)}
                >
                  Restore
                </Button>
              }
              divider={i < items.length - 1}
            />
          ))}
        </div>
      )}
    </Card>
  );
}

function ExportTab() {
  const [exporting, setExporting] = useState<"transactions" | "networth" | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const { isMobile } = useResponsive();

  const downloadCsv = (filename: string, rows: (string | number | boolean | null)[][]) => {
    const escapeCell = (v: string | number | boolean | null) => {
      const s = v == null ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = rows.map((r) => r.map(escapeCell).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const today = () => new Date().toISOString().slice(0, 10);

  const exportTransactions = async () => {
    setExporting("transactions");
    setExportError(null);
    try {
      const all: Transaction[] = [];
      let page = 1;
      for (;;) {
        const res = await getTransactions({ page, limit: 500 });
        all.push(...res.items);
        if (page >= res.pages || res.items.length === 0) break;
        page += 1;
      }
      downloadCsv(`transactions-${today()}.csv`, [
        ["id", "date", "name", "merchant_name", "amount", "category", "subcategory", "pending", "account_id", "notes", "tags"],
        ...all.map((t) => [
          t.id,
          t.date,
          t.name,
          t.merchant_name,
          t.amount,
          t.category,
          t.subcategory,
          t.pending,
          t.account_id,
          t.notes,
          t.tags,
        ]),
      ]);
    } catch {
      setExportError("Transaction export failed. Check that the backend is running and try again.");
    } finally {
      setExporting(null);
    }
  };

  const exportNetWorth = async () => {
    setExporting("networth");
    setExportError(null);
    try {
      const history = await getNetworthHistory("all");
      downloadCsv(`networth-${today()}.csv`, [
        ["date", "total_assets", "total_liabilities", "net_worth"],
        ...history.map((s) => [s.date, s.total_assets, s.total_liabilities, s.net_worth]),
      ]);
    } catch {
      setExportError("Net worth export failed. Check that the backend is running and try again.");
    } finally {
      setExporting(null);
    }
  };

  return (
    <Card>
      <SectionHeader icon="download" title="Export data" subtitle="Export your financial data in CSV format." />
      <div>
        <SettingRow
          stack={isMobile}
          label="Transactions"
          description="Every transaction with category, notes and tags."
          control={
            <Button onClick={exportTransactions} disabled={exporting !== null} full={isMobile}>
              {exporting === "transactions" ? "Exporting…" : "Export transactions"}
            </Button>
          }
        />
        <SettingRow
          stack={isMobile}
          divider={false}
          label="Net worth history"
          description="Daily snapshots of assets, liabilities and net worth."
          control={
            <Button onClick={exportNetWorth} disabled={exporting !== null} full={isMobile}>
              {exporting === "networth" ? "Exporting…" : "Export net worth"}
            </Button>
          }
        />
      </div>
      {exportError && <ErrorBanner>{exportError}</ErrorBanner>}
    </Card>
  );
}

function ToggleRow({
  label,
  description,
  defaultOn,
  storageKey,
  divider = true,
}: {
  label: string;
  description?: string;
  defaultOn: boolean;
  storageKey: string;
  divider?: boolean;
}) {
  const [on, setOn] = useState<boolean>(() => {
    const saved = localStorage.getItem(storageKey);
    return saved === null ? defaultOn : saved === "true";
  });
  return (
    <SettingRow
      label={label}
      description={description}
      divider={divider}
      control={
        <Switch
          label={label}
          checked={on}
          onChange={(next) => {
            localStorage.setItem(storageKey, String(next));
            setOn(next);
          }}
        />
      }
    />
  );
}

function DigestHistoryTab() {
  const digestHistory = useDigestHistory(12);
  const generateDigest = useGenerateDigest();
  const [selectedDigestId, setSelectedDigestId] = useState<number | null>(null);
  const digestDetail = useDigestDetail(selectedDigestId);
  const { isMobile } = useResponsive();

  const rows = digestHistory.data ?? [];

  return (
    <>
      <Card>
        <SectionHeader
          icon="list"
          title="Digest history"
          subtitle="Your weekly financial summaries"
          action={
            <Button size="sm" icon="spark" onClick={() => generateDigest.mutate()} disabled={generateDigest.isPending}>
              {generateDigest.isPending ? "Generating…" : "Generate now"}
            </Button>
          }
        />

        {digestHistory.isLoading ? (
          <div style={{ padding: "20px 0", color: "var(--muted)", fontSize: 13, textAlign: "center" }}>Loading digest history…</div>
        ) : digestHistory.isError ? (
          <div style={{ padding: "20px 0", color: "var(--neg)", fontSize: 13, textAlign: "center" }}>Couldn’t load digest history.</div>
        ) : rows.length === 0 ? (
          <EmptyState icon="list" title="No digests yet" body="Generate your first one to see it here." />
        ) : (
          <div>
            {rows.map((d, i) => (
              <ListRow
                key={d.id}
                onClick={() => setSelectedDigestId(selectedDigestId === d.id ? null : d.id)}
                selected={selectedDigestId === d.id}
                divider={i < rows.length - 1}
                leading={<Avatar icon="bell" tone={d.is_read ? "neutral" : "accent"} size={34} />}
                title={
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    {d.week_label}
                    {!d.is_read && <Badge tone="accent">New</Badge>}
                  </span>
                }
                subtitle={d.headline || "—"}
                valueSub={
                  d.generated_at
                    ? new Date(d.generated_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })
                    : "—"
                }
              />
            ))}
          </div>
        )}
      </Card>

      {/* Expanded digest detail */}
      {selectedDigestId && digestDetail.data && (
        <Card>
          <SectionHeader icon="spark" title={digestDetail.data.week_label} subtitle="Weekly digest" />
          <div style={{ fontSize: 15, lineHeight: 1.5 }}>{digestDetail.data.sections.headline}</div>

          <div>
            <DigestDetailRow label="Net worth">
              <span style={{ color: digestDetail.data.sections.net_worth.change >= 0 ? "var(--pos)" : "var(--neg)", fontWeight: 600 }}>
                {digestDetail.data.sections.net_worth.change >= 0 ? "+" : ""}${digestDetail.data.sections.net_worth.change.toLocaleString()}
                {" "}({digestDetail.data.sections.net_worth.change_pct >= 0 ? "+" : ""}{digestDetail.data.sections.net_worth.change_pct}%)
              </span>
              {" "}— now ${digestDetail.data.sections.net_worth.current.toLocaleString()}
            </DigestDetailRow>

            <DigestDetailRow label="Spending">
              ${digestDetail.data.sections.spending.total.toLocaleString()} total
              {" "}({digestDetail.data.sections.spending.vs_weekly_avg <= 0 ? "" : "+"}
              ${digestDetail.data.sections.spending.vs_weekly_avg.toLocaleString()} vs avg)
            </DigestDetailRow>

            <DigestDetailRow label="Biggest transaction">
              {digestDetail.data.sections.biggest_transaction.name} — ${digestDetail.data.sections.biggest_transaction.amount.toLocaleString()}
            </DigestDetailRow>

            <DigestDetailRow label="Goals" last>
              {digestDetail.data.sections.goals.summary}
            </DigestDetailRow>
          </div>

          <div
            style={{
              padding: isMobile ? 14 : 16,
              borderRadius: "var(--radius-md)",
              background: "var(--accent-soft)",
              display: "flex",
              flexDirection: "column",
              gap: 4,
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12, fontWeight: 600, color: "var(--accent)" }}>
              <Icon name="target" size={14} />
              Action item · {sentence(digestDetail.data.sections.action_item.priority)} priority
            </span>
            <span style={{ fontSize: 14, fontWeight: 600 }}>{digestDetail.data.sections.action_item.title}</span>
            <span style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>{digestDetail.data.sections.action_item.detail}</span>
          </div>
        </Card>
      )}
    </>
  );
}

function DigestDetailRow({ label, children, last }: { label: string; children: ReactNode; last?: boolean }) {
  const { isMobile } = useResponsive();
  const style: CSSProperties = {
    display: "flex",
    gap: isMobile ? 2 : 16,
    padding: "10px 0",
    borderBottom: last ? "none" : "1px solid var(--border)",
    fontSize: 14,
    alignItems: "baseline",
    flexDirection: isMobile ? "column" : "row",
  };
  return (
    <div style={style}>
      <span style={{ color: "var(--muted)", minWidth: 150, fontSize: 13, fontWeight: 500 }}>{label}</span>
      <span style={{ overflowWrap: "anywhere" }}>{children}</span>
    </div>
  );
}

function InputRow({
  label,
  defaultValue,
  storageKey,
  type = "text",
  placeholder,
  divider = true,
}: {
  label: string;
  defaultValue: string;
  storageKey: string;
  type?: string;
  placeholder?: string;
  divider?: boolean;
}) {
  const [value, setValue] = useState<string>(() => localStorage.getItem(storageKey) ?? defaultValue);
  const { isMobile } = useResponsive();
  const input = (
    <TextInput
      type={type}
      value={value}
      placeholder={placeholder}
      aria-label={isMobile ? undefined : label}
      onChange={(e) => {
        setValue(e.target.value);
        localStorage.setItem(storageKey, e.target.value);
      }}
      style={isMobile ? { height: 44 } : { width: 280 }}
    />
  );
  if (isMobile) {
    return (
      <div style={{ padding: "12px 0", borderBottom: divider ? "1px solid var(--border)" : "none" }}>
        <Field label={label}>{input}</Field>
      </div>
    );
  }
  return <SettingRow label={label} control={input} divider={divider} />;
}
