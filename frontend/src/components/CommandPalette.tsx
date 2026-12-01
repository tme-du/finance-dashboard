import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getTransactions, takeSnapshot, syncAccounts, type Transaction } from "../services/api";
import { useTheme } from "../context/ThemeContext";
import { Icon, type IconName } from "./icons";
import { useIsMobile } from "../hooks/useIsMobile";

// ── Static command sources ─────────────────────────────────────────

const PAGES: { label: string; path: string; keywords: string; icon: IconName }[] = [
  { label: "Overview", path: "/", keywords: "overview dashboard home", icon: "home" },
  { label: "Accounts", path: "/accounts", keywords: "accounts banks balances", icon: "wallet" },
  { label: "Transactions", path: "/transactions", keywords: "transactions spending history", icon: "list" },
  { label: "Calendar", path: "/calendar", keywords: "calendar monthly pnl", icon: "calendar" },
  { label: "Net worth", path: "/networth", keywords: "net worth networth snapshots milestones", icon: "trend" },
  { label: "Goals", path: "/goals", keywords: "goals targets savings", icon: "target" },
  { label: "Bills", path: "/bills", keywords: "bills payments due", icon: "bill" },
  { label: "Business", path: "/business", keywords: "business homewick mrr contractors", icon: "briefcase" },
  { label: "Companies", path: "/companies", keywords: "companies llc compliance standing filings deadlines documents registered agent franchise tax", icon: "building" },
  { label: "Taxes", path: "/taxes", keywords: "taxes personal return w-2 1099 withholding estimated payments irs refund", icon: "percent" },
  { label: "Credit", path: "/credit", keywords: "credit score report bureau transunion experian equifax collections charge-off inquiries disputes utilization", icon: "gauge" },
  { label: "AI Advisor", path: "/advisor", keywords: "ai advisor chat insights claude", icon: "spark" },
  { label: "Settings", path: "/settings", keywords: "settings plaid link configuration", icon: "settings" },
];

type ActionId = "sync" | "snapshot" | "theme";

const ACTIONS: { id: ActionId; label: string; keywords: string; icon: IconName }[] = [
  { id: "sync", label: "Sync accounts now", keywords: "sync accounts now plaid refresh pull update", icon: "refresh" },
  { id: "snapshot", label: "Take net worth snapshot", keywords: "take net worth snapshot save record", icon: "trend" },
  { id: "theme", label: "Toggle theme", keywords: "toggle theme dark light mode switch", icon: "moon" },
];

// Substring first, then loose subsequence fallback
function matches(query: string, text: string): boolean {
  const q = query.toLowerCase().trim();
  if (!q) return true;
  const t = text.toLowerCase();
  if (t.includes(q)) return true;
  let i = 0;
  for (const ch of t) {
    if (ch === q[i]) i++;
    if (i >= q.length) return true;
  }
  return false;
}

type ResultItem =
  | { kind: "page"; label: string; path: string; icon: IconName }
  | { kind: "action"; id: ActionId; label: string; icon: IconName }
  | { kind: "tx"; tx: Transaction }
  | { kind: "ask" };

type ActionPhase = { id: ActionId; phase: "running" | "done" | "error" } | null;

const fmtAmt = (amount: number) => {
  const abs = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.abs(amount));
  // Convention: amount < 0 = money in
  return amount < 0 ? `+${abs}` : `−${abs}`;
};

export default function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [selected, setSelected] = useState(0);
  const [actionState, setActionState] = useState<ActionPhase>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const closeTimer = useRef<number | null>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { theme, toggle: toggleTheme } = useTheme();
  const isMobile = useIsMobile();

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setDebounced("");
    setSelected(0);
    setActionState(null);
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  // Global Cmd+K / Ctrl+K toggle, Escape closes
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => {
          if (o) {
            // closing: reset state
            setQuery("");
            setDebounced("");
            setSelected(0);
            setActionState(null);
          }
          return !o;
        });
      } else if (e.key === "Escape") {
        close();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [close]);

  // Clear any pending close timer on unmount
  useEffect(() => {
    return () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    };
  }, []);

  // Focus input when opened
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // Debounce query evaluation (250ms)
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(query), 250);
    return () => window.clearTimeout(t);
  }, [query]);

  // Reset selection when results change
  useEffect(() => {
    setSelected(0);
  }, [debounced]);

  const txEnabled = open && debounced.trim().length >= 3;
  const txQuery = useQuery({
    queryKey: ["command-palette", "tx-search", debounced.trim()],
    queryFn: () => getTransactions({ search: debounced.trim(), limit: 6 }),
    enabled: txEnabled,
    staleTime: 30_000,
  });

  // ── Build grouped + flat results ─────────────────────────────────
  const { groups, flat } = useMemo(() => {
    const q = debounced.trim();
    const pageItems: ResultItem[] = PAGES.filter(
      (p) => matches(q, p.label) || matches(q, p.keywords)
    ).map((p) => ({ kind: "page", label: p.label, path: p.path, icon: p.icon }));

    const actionItems: ResultItem[] = ACTIONS.filter(
      (a) => matches(q, a.label) || matches(q, a.keywords)
    ).map((a) => ({ kind: "action", id: a.id, label: a.label, icon: a.icon }));

    const txItems: ResultItem[] =
      txEnabled && txQuery.data
        ? txQuery.data.items.map((tx) => ({ kind: "tx" as const, tx }))
        : [];

    const askItems: ResultItem[] = q.length > 0 ? [{ kind: "ask" }] : [];

    const g: { label: string; items: ResultItem[] }[] = [];
    if (pageItems.length) g.push({ label: "Pages", items: pageItems });
    if (actionItems.length) g.push({ label: "Actions", items: actionItems });
    if (txItems.length) g.push({ label: "Transactions", items: txItems });
    if (askItems.length) g.push({ label: "Ask AI Advisor", items: askItems });

    return { groups: g, flat: g.flatMap((grp) => grp.items) };
  }, [debounced, txEnabled, txQuery.data]);

  const runAction = useCallback(
    async (id: ActionId) => {
      if (id === "theme") {
        toggleTheme();
        close();
        return;
      }
      if (actionState?.phase === "running") return;
      setActionState({ id, phase: "running" });
      try {
        if (id === "sync") {
          await syncAccounts();
        } else {
          await takeSnapshot();
        }
        queryClient.invalidateQueries();
        setActionState({ id, phase: "done" });
        closeTimer.current = window.setTimeout(() => close(), 900);
      } catch {
        setActionState({ id, phase: "error" });
      }
    },
    [actionState, close, queryClient, toggleTheme]
  );

  const execute = useCallback(
    (item: ResultItem) => {
      if (item.kind === "page") {
        navigate(item.path);
        close();
      } else if (item.kind === "action") {
        void runAction(item.id);
      } else if (item.kind === "tx") {
        navigate(`/transactions?search=${encodeURIComponent(debounced.trim())}`);
        close();
      } else {
        navigate(`/advisor?ask=${encodeURIComponent(query.trim())}`);
        close();
      }
    },
    [navigate, close, runAction, debounced, query]
  );

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelected((s) => (flat.length ? (s + 1) % flat.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelected((s) => (flat.length ? (s - 1 + flat.length) % flat.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = flat[selected];
      if (item) execute(item);
    }
  };

  if (!open) return null;

  const actionRowLabel = (item: Extract<ResultItem, { kind: "action" }>) => {
    if (actionState && actionState.id === item.id) {
      if (actionState.phase === "running")
        return item.id === "sync" ? "Syncing…" : "Taking snapshot…";
      if (actionState.phase === "done")
        return item.id === "sync" ? "Sync done" : "Snapshot saved";
      return "Failed — retry?";
    }
    if (item.id === "theme") return theme === "dark" ? "Switch to light theme" : "Switch to dark theme";
    return item.label;
  };

  const kbd: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: 22,
    height: 22,
    padding: "0 6px",
    borderRadius: 6,
    border: "1px solid var(--border)",
    background: "var(--surface-2)",
    color: "var(--muted)",
    fontSize: 11,
    fontWeight: 500,
    fontFamily: "var(--font-sans)",
  };

  const iconChip = (name: IconName, tone: "neutral" | "accent" | "pos" | "neg" | "warn" = "neutral") => {
    const c =
      tone === "accent"
        ? { fg: "var(--accent)", bg: "var(--accent-soft)" }
        : tone === "pos"
        ? { fg: "var(--pos)", bg: "var(--pos-soft)" }
        : tone === "neg"
        ? { fg: "var(--neg)", bg: "var(--neg-soft)" }
        : tone === "warn"
        ? { fg: "var(--warn)", bg: "var(--warn-soft)" }
        : { fg: "var(--muted)", bg: "var(--surface-2)" };
    return (
      <span
        aria-hidden="true"
        style={{
          width: 30,
          height: 30,
          borderRadius: 9,
          background: c.bg,
          color: c.fg,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <Icon name={name} size={16} />
      </span>
    );
  };

  let flatIndex = -1;

  return (
    <div
      onMouseDown={close}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: "var(--overlay)",
        display: "flex",
        justifyContent: "center",
        alignItems: "flex-start",
        padding: isMobile ? "12px 12px 0" : "0 24px",
        paddingTop: isMobile ? "max(12px, env(safe-area-inset-top))" : "18vh",
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onMouseDown={(e) => e.stopPropagation()}
        style={{
          width: 600,
          maxWidth: "100%",
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: isMobile ? "var(--radius-xl)" : "var(--radius-lg)",
          boxShadow: "var(--shadow-pop)",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {/* Input */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "0 16px",
            minHeight: 56,
            borderBottom: "1px solid var(--border)",
          }}
        >
          <span style={{ color: "var(--muted)", display: "flex", flexShrink: 0 }}>
            <Icon name="search" size={18} />
          </span>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder="Search pages, actions and transactions…"
            aria-label="Search commands"
            spellCheck={false}
            style={{
              flex: 1,
              minWidth: 0,
              height: 54,
              background: "transparent",
              border: "none",
              outline: "none",
              boxShadow: "none",
              padding: 0,
              fontSize: isMobile ? 16 : 15,
              color: "var(--text)",
            }}
          />
          {isMobile ? (
            <button
              onClick={close}
              aria-label="Close"
              style={{
                width: 44,
                height: 44,
                marginRight: -10,
                borderRadius: 10,
                border: "none",
                background: "transparent",
                color: "var(--muted)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <Icon name="close" size={18} />
            </button>
          ) : (
            <span style={kbd}>Esc</span>
          )}
        </div>

        {/* Results */}
        <div style={{ maxHeight: isMobile ? "60dvh" : 380, overflowY: "auto", padding: 8 }}>
          {flat.length === 0 && (
            <div style={{ padding: "28px 12px", fontSize: 13, color: "var(--muted)", textAlign: "center" }}>
              {txEnabled && txQuery.isLoading ? "Searching…" : "No results"}
            </div>
          )}
          {groups.map((group, gi) => (
            <div key={group.label} style={{ marginTop: gi === 0 ? 0 : 6 }}>
              <div
                style={{
                  padding: "8px 10px 4px",
                  fontSize: 12,
                  fontWeight: 500,
                  color: "var(--muted)",
                }}
              >
                {group.label}
                {group.label === "Transactions" && txQuery.isFetching ? " · Searching…" : ""}
              </div>
              {group.items.map((item) => {
                flatIndex += 1;
                const idx = flatIndex;
                const isSel = idx === selected;
                const rowBase: React.CSSProperties = {
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  width: "100%",
                  minHeight: isMobile ? 48 : 44,
                  padding: "6px 10px",
                  border: "none",
                  borderRadius: "var(--radius-md)",
                  fontSize: 14,
                  textAlign: "left",
                  color: "var(--text)",
                  cursor: "pointer",
                  background: isSel ? "var(--accent-soft)" : "transparent",
                };
                const key =
                  item.kind === "page"
                    ? `page-${item.path}`
                    : item.kind === "action"
                    ? `action-${item.id}`
                    : item.kind === "tx"
                    ? `tx-${item.tx.id}`
                    : "ask";
                const meta: React.CSSProperties = { fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap", flexShrink: 0 };
                const label: React.CSSProperties = {
                  flex: 1,
                  minWidth: 0,
                  fontWeight: 500,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  color: isSel ? "var(--accent)" : "var(--text)",
                };
                return (
                  <button
                    key={key}
                    type="button"
                    ref={isSel ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
                    onMouseEnter={() => setSelected(idx)}
                    onClick={() => execute(item)}
                    style={rowBase}
                  >
                    {item.kind === "page" && (
                      <>
                        {iconChip(item.icon, isSel ? "accent" : "neutral")}
                        <span style={label}>{item.label}</span>
                        <span style={meta}>{item.path}</span>
                      </>
                    )}
                    {item.kind === "action" && (() => {
                      const st = actionState?.id === item.id ? actionState.phase : null;
                      const tone = st === "done" ? "pos" : st === "error" ? "neg" : st === "running" ? "warn" : isSel ? "accent" : "neutral";
                      const icon: IconName =
                        st === "done" ? "check" : st === "error" ? "alert" : item.id === "theme" ? (theme === "dark" ? "sun" : "moon") : item.icon;
                      return (
                        <>
                          {iconChip(icon, tone)}
                          <span
                            style={{
                              ...label,
                              color:
                                st === "done" ? "var(--pos)" : st === "error" ? "var(--neg)" : st === "running" ? "var(--warn)" : label.color,
                            }}
                          >
                            {actionRowLabel(item)}
                          </span>
                          <span style={meta}>Action</span>
                        </>
                      );
                    })()}
                    {item.kind === "tx" && (
                      <>
                        {iconChip("list", isSel ? "accent" : "neutral")}
                        <span style={{ ...label, display: "flex", flexDirection: "column", gap: 1 }}>
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{item.tx.merchant_name || item.tx.name}</span>
                          <span style={{ fontSize: 12, fontWeight: 400, color: "var(--muted)" }}>
                            {new Date(item.tx.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                          </span>
                        </span>
                        <span
                          style={{
                            fontWeight: 600,
                            color: item.tx.amount < 0 ? "var(--pos)" : "var(--text)",
                            whiteSpace: "nowrap",
                            flexShrink: 0,
                          }}
                        >
                          {fmtAmt(item.tx.amount)}
                        </span>
                      </>
                    )}
                    {item.kind === "ask" && (
                      <>
                        {iconChip("spark", "accent")}
                        <span style={label}>
                          Ask AI Advisor: <span style={{ color: isSel ? "var(--accent)" : "var(--muted)" }}>“{query.trim()}”</span>
                        </span>
                        <span style={meta}>AI</span>
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {/* Footer hints */}
        {!isMobile && (
          <div
            style={{
              display: "flex",
              gap: 16,
              padding: "10px 16px",
              borderTop: "1px solid var(--border)",
              fontSize: 12,
              color: "var(--muted)",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span style={kbd}>↑</span>
              <span style={kbd}>↓</span>
              Navigate
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span style={kbd}>↵</span>
              Select
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span style={kbd}>Esc</span>
              Close
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
