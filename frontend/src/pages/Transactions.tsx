import { Fragment, useState, useEffect, type CSSProperties, type ReactNode } from "react";

import { useQuery } from "@tanstack/react-query";
import { useTransactions, useUpdateTransaction, useRecurringTransactions } from "../hooks/useTransactions";
import { useNetworthCurrent } from "../hooks/useNetworth";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { Transaction, RecurringItem } from "../services/api";
import { HideRecurringButton } from "../components/HideRecurring";
import { AddToBillsButton } from "../components/AddToBills";
import { guessPayee, useAddOwnAccount } from "../hooks/useOwnAccounts";
import { getAccounts } from "../services/api";
import { CATEGORIES, getCategoryStyle } from "../lib/categories";
import { useMinWidth, useResponsive } from "../hooks/useIsMobile";
import {
  Page,
  PageHeader,
  Card,
  SectionHeader,
  Badge,
  Button,
  Chip,
  Segmented,
  Tabs,
  TextInput,
  Select,
  Field,
  EmptyState,
  StatTile,
  Modal,
  type Tone,
} from "../components/ui";
import { Icon } from "../components/icons";
import { dayLabel, parseLocalDate, toLocalYMD } from "../lib/format";

const fmt = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);

const MINUS = "−";

const CONFIDENCE_TONES: Record<string, Tone> = {
  HIGH: "pos",
  MEDIUM: "warn",
  LOW: "neg",
};

const SUBSCRIPTION_CATEGORIES = new Set(["SUBSCRIPTIONS"]);

/** "SUBSCRIPTIONS" → "Subscriptions" (display only; data stays as-is). */
function sentence(s: string) {
  if (!s) return s;
  const lower = s.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function formatShortDate(dateStr: string) {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function highlightMatch(text: string, query: string) {
  if (!query || !text) return text;
  try {
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(${escaped})`, "gi");
    const parts = text.split(regex);
    return parts.map((part, i) =>
      part.toLowerCase() === query.toLowerCase() ? (
        <mark
          key={i}
          style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)", padding: "0 2px", borderRadius: 4 }}
        >
          {part}
        </mark>
      ) : (
        part
      )
    );
  } catch {
    return text;
  }
}

/** Soft tinted category pill (no border). */
function CategoryPill({ category, children, size = "md" }: { category: string; children?: ReactNode; size?: "sm" | "md" }) {
  const s = getCategoryStyle(category);
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        height: size === "sm" ? 20 : 22,
        padding: "0 8px",
        borderRadius: "var(--radius-pill)",
        background: s.bg,
        color: s.text,
        fontSize: 12,
        fontWeight: 500,
        whiteSpace: "nowrap",
      }}
    >
      {sentence(category)}
      {children}
    </span>
  );
}

/** Signed amount: inflows "+$x" in --pos, outflows "−$x" in plain text. */
function Amount({ inflow, value, style }: { inflow: boolean; value: number; style?: CSSProperties }) {
  return (
    <span style={{ fontWeight: 600, whiteSpace: "nowrap", color: inflow ? "var(--pos)" : "var(--text)", ...style }}>
      {inflow ? "+" : MINUS}
      {fmt(Math.abs(value))}
    </span>
  );
}

type DatePreset = "all" | "today" | "yesterday" | "7d" | "30d" | "month" | "lastmonth" | "custom";

const DATE_PRESETS: { value: DatePreset; label: string }[] = [
  { value: "all", label: "Any date" },
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "month", label: "This month" },
  { value: "lastmonth", label: "Last month" },
  { value: "custom", label: "Custom range…" },
];

/** Preset → inclusive local YYYY-MM-DD range (empty for "any date"). */
function presetRange(preset: DatePreset): { start?: string; end?: string } {
  const now = new Date();
  const y = now.getFullYear();
  const mo = now.getMonth();
  const d = now.getDate();
  const day = (offset: number) => toLocalYMD(new Date(y, mo, d - offset));
  switch (preset) {
    case "today":
      return { start: day(0), end: day(0) };
    case "yesterday":
      return { start: day(1), end: day(1) };
    case "7d":
      return { start: day(6), end: day(0) };
    case "30d":
      return { start: day(29), end: day(0) };
    case "month":
      return { start: toLocalYMD(new Date(y, mo, 1)), end: day(0) };
    case "lastmonth":
      return { start: toLocalYMD(new Date(y, mo - 1, 1)), end: toLocalYMD(new Date(y, mo, 0)) };
    default:
      return {};
  }
}

/** True when the viewport is wide enough for the full table + side panel. */
const thStyle: CSSProperties = {
  fontSize: 12,
  fontWeight: 500,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--muted)",
};

export default function Transactions() {
  const [tab, setTab] = useState<"transactions" | "recurring">("transactions");
  const [filter, setFilter] = useState<"all" | "income" | "expenses">("all");
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  // Seed search from ?search= (e.g. the Cmd+K palette), then own it locally
  const [searchParams, setSearchParams] = useSearchParams();
  const initialSearch = searchParams.get("search") ?? "";
  const [searchInput, setSearchInput] = useState(initialSearch);
  const [search, setSearch] = useState(initialSearch);
  const [page, setPage] = useState(1);
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const dateRange =
    datePreset === "custom"
      ? { start: customStart || undefined, end: customEnd || undefined }
      : presetRange(datePreset);

  useEffect(() => {
    if (searchParams.has("search")) {
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounce search by 300ms
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editNotes, setEditNotes] = useState("");
  const [editTags, setEditTags] = useState("");
  const [showCategoryDropdown, setShowCategoryDropdown] = useState(false);
  const navigate = useNavigate();
  const { isMobile, m } = useResponsive();
  const wide = useMinWidth(1400);

  const { data: accounts = [] } = useQuery({
    queryKey: ["accounts"],
    queryFn: getAccounts,
  });

  const networth = useNetworthCurrent();
  const updateTx = useUpdateTransaction();

  const transactions = useTransactions({
    page,
    limit: 50,
    ...(search ? { search } : {}),
    ...(categoryFilter ? { category: categoryFilter } : {}),
    ...(selectedAccountId ? { account_id: selectedAccountId } : {}),
    ...(dateRange.start ? { start_date: dateRange.start } : {}),
    ...(dateRange.end ? { end_date: dateRange.end } : {}),
    ...(filter !== "all" ? { flow: filter === "income" ? ("income" as const) : ("expense" as const) } : {}),
  });

  const recurring = useRecurringTransactions();

  const items = transactions.data?.items ?? [];

  const activeCategories = CATEGORIES.filter((c) => c !== "INCOME");

  const selected = items.find((t) => t.id === selectedId);

  const accountName = (id: number) =>
    accounts.find((a) => a.id === id)?.name ?? `#${id}`;

  const handleSelect = (t: Transaction) => {
    setSelectedId(t.id);
    setEditNotes(t.notes || "");
    setEditTags(t.tags || "");
    setShowCategoryDropdown(false);
    updateTx.reset();
    if (isMobile) document.querySelector("main")?.scrollTo({ top: 0 });
  };

  const handleSaveNotes = () => {
    if (!selectedId || !selected) return;
    if (editNotes === (selected.notes || "")) return; // unchanged — don't save
    updateTx.mutate({ id: selectedId, data: { notes: editNotes } });
  };

  const handleSaveTags = () => {
    if (!selectedId || !selected) return;
    if (editTags === (selected.tags || "")) return; // unchanged — don't save
    updateTx.mutate({ id: selectedId, data: { tags: editTags } });
  };

  const handleCategoryChange = (newCategory: string) => {
    if (!selectedId) return;
    updateTx.mutate({ id: selectedId, data: { category: newCategory } });
    setShowCategoryDropdown(false);
  };

  // Empty state
  const hasAccounts = networth.data &&
    (networth.data.breakdown.assets.length > 0 || networth.data.breakdown.liabilities.length > 0);

  if (networth.isSuccess && !hasAccounts) {
    return (
      <Page maxWidth={640}>
        <PageHeader title="Activity" />
        <Card>
          <EmptyState
            icon="wallet"
            title="No accounts linked"
            body="Connect a bank account in Settings to start tracking your finances."
            action={
              <Button variant="primary" onClick={() => navigate("/settings")}>
                Go to Settings
              </Button>
            }
          />
        </Card>
      </Page>
    );
  }

  // Detail panel content — right column on desktop, full-width view on mobile
  const detailContent = selected ? (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <span style={{ fontSize: m(16, 15), fontWeight: 600, overflowWrap: "anywhere" }}>
          {selected.merchant_name || selected.name}
        </span>
        <Amount
          inflow={selected.amount <= 0}
          value={selected.amount}
          style={{ fontSize: m(30, 26), fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.15 }}
        />
      </div>

      <div style={{ display: "flex", flexDirection: "column" }}>
        <DetailRow
          label="Date"
          value={parseLocalDate(selected.date).toLocaleDateString("en-US", { weekday: "short", month: "long", day: "numeric", year: "numeric" })}
        />
        <DetailRow label="Account" value={accountName(selected.account_id)} />
        <DetailRow
          label="Status"
          value={selected.pending ? <Badge tone="warn">Pending</Badge> : <Badge tone="pos">Cleared</Badge>}
        />
        <div style={{ position: "relative", padding: "10px 0", borderBottom: "1px solid var(--border)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <span style={{ fontSize: 13, color: "var(--muted)" }}>Category</span>
            <button
              onClick={() => setShowCategoryDropdown(!showCategoryDropdown)}
              aria-expanded={showCategoryDropdown}
              style={{
                display: "inline-flex",
                alignItems: "center",
                minHeight: m(44, 32),
                padding: 0,
                background: "transparent",
                border: "none",
                cursor: "pointer",
                color: "var(--text)",
              }}
            >
              {selected.category ? (
                <CategoryPill category={selected.category}>
                  <Icon name="down" size={13} />
                </CategoryPill>
              ) : (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 13, fontWeight: 500, color: "var(--accent)" }}>
                  Set category <Icon name="down" size={13} />
                </span>
              )}
            </button>
          </div>
          {showCategoryDropdown && (
            <div
              role="listbox"
              style={{
                position: "absolute",
                top: "100%",
                right: 0,
                zIndex: 10,
                marginTop: 4,
                padding: 6,
                background: "var(--surface)",
                border: "1px solid var(--border)",
                borderRadius: "var(--radius-md)",
                boxShadow: "var(--shadow-pop)",
                maxHeight: m(300, 260),
                overflowY: "auto",
                width: m("100%", "200px"),
                display: "flex",
                flexDirection: "column",
                gap: 2,
              }}
            >
              {CATEGORIES.map((cat) => {
                const isCurrent = selected.category?.toUpperCase() === cat;
                return (
                  <button
                    key={cat}
                    role="option"
                    aria-selected={isCurrent}
                    onClick={() => handleCategoryChange(cat)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      minHeight: m(44, 34),
                      padding: "0 8px",
                      background: isCurrent ? "var(--surface-2)" : "transparent",
                      border: "none",
                      borderRadius: "var(--radius-sm)",
                      cursor: "pointer",
                      color: "var(--text)",
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-2)")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = isCurrent ? "var(--surface-2)" : "transparent")}
                  >
                    <CategoryPill category={cat} />
                    {isCurrent && <Icon name="check" size={15} />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {selected.amount > 0 && (
        <AddToBillsButton
          key={selected.id}
          name={selected.merchant_name || selected.name}
          amount={selected.amount}
          onCategorizeAsBill={selected.category === "BILLS" ? undefined : () => handleCategoryChange("BILLS")}
        />
      )}

      {selected.category === "PEOPLE" && <OwnAccountPrompt name={selected.name} />}

      <Field label="Notes">
        <TextInput
          type="text"
          value={editNotes}
          onChange={(e) => setEditNotes(e.target.value)}
          onBlur={handleSaveNotes}
          placeholder="Add notes…"
        />
      </Field>

      <Field label="Tags">
        <TextInput
          type="text"
          value={editTags}
          onChange={(e) => setEditTags(e.target.value)}
          onBlur={handleSaveTags}
          placeholder="Add tags…"
        />
      </Field>

      {updateTx.isPending && <span style={{ fontSize: 13, color: "var(--muted)" }}>Saving…</span>}
      {updateTx.isSuccess && (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--pos)" }}>
          <Icon name="check" size={15} /> Saved
        </span>
      )}
    </div>
  ) : (
    <EmptyState icon="list" title="Select a transaction" body="Details, category, notes and tags appear here." />
  );

  const filtersActive = !!(
    selectedAccountId || categoryFilter || search || filter !== "all" || dateRange.start || dateRange.end
  );

  // Filter bar
  const filterBar = (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div style={{ position: "relative", flex: m("1 1 100%", "0 1 260px"), minWidth: 0 }}>
          <span
            style={{
              position: "absolute",
              left: 12,
              top: "50%",
              transform: "translateY(-50%)",
              color: "var(--muted)",
              display: "flex",
              pointerEvents: "none",
            }}
          >
            <Icon name="search" size={16} />
          </span>
          <TextInput
            type="text"
            placeholder="Search transactions…"
            aria-label="Search transactions"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            style={{ paddingLeft: 36, height: m(44, 40) }}
          />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flex: m("1 1 100%", "0 1 220px"), minWidth: 0 }}>
          <Select
            aria-label="Account"
            value={selectedAccountId ?? ""}
            onChange={(e) => {
              setSelectedAccountId(e.target.value ? Number(e.target.value) : null);
              setPage(1);
            }}
            style={{ height: m(44, 40), color: selectedAccountId ? "var(--text)" : "var(--muted)" }}
          >
            <option value="">All accounts</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
          {selectedAccountId && (
            <Button
              variant="ghost"
              size="sm"
              icon="close"
              aria-label="Clear account filter"
              onClick={() => {
                setSelectedAccountId(null);
                setPage(1);
              }}
              style={{ flexShrink: 0, height: m(44, 36) }}
            >
              Clear
            </Button>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flex: m("1 1 100%", "0 1 180px"), minWidth: 0 }}>
          <Select
            aria-label="Date range"
            value={datePreset}
            onChange={(e) => {
              setDatePreset(e.target.value as DatePreset);
              setPage(1);
            }}
            style={{ height: m(44, 40), color: datePreset !== "all" ? "var(--text)" : "var(--muted)" }}
          >
            {DATE_PRESETS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </Select>
        </div>
        {datePreset === "custom" && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, flex: m("1 1 100%", "0 1 auto"), minWidth: 0 }}>
            <TextInput
              type="date"
              aria-label="From date"
              value={customStart}
              max={customEnd || undefined}
              onChange={(e) => {
                setCustomStart(e.target.value);
                setPage(1);
              }}
              style={{ height: m(44, 40), flex: 1, minWidth: 0 }}
            />
            <span style={{ fontSize: 13, color: "var(--muted)" }}>to</span>
            <TextInput
              type="date"
              aria-label="To date"
              value={customEnd}
              min={customStart || undefined}
              onChange={(e) => {
                setCustomEnd(e.target.value);
                setPage(1);
              }}
              style={{ height: m(44, 40), flex: 1, minWidth: 0 }}
            />
          </div>
        )}
        <div style={isMobile ? { width: "100%" } : { marginLeft: "auto" }}>
          <Segmented
            full={isMobile}
            value={categoryFilter ? ("" as "all") : filter}
            onChange={(f) => {
              setFilter(f);
              setCategoryFilter(null);
              setPage(1);
            }}
            options={[
              { value: "all", label: "All" },
              { value: "income", label: "Income" },
              { value: "expenses", label: "Expenses" },
            ]}
          />
        </div>
      </div>

      {activeCategories.length > 0 && (
        <div
          className="no-scrollbar"
          style={{
            display: "flex",
            flexWrap: "nowrap",
            gap: 6,
            overflowX: "auto",
            WebkitOverflowScrolling: "touch",
            ...(isMobile ? { margin: "0 -16px", padding: "0 16px" } : {}),
          }}
        >
          {activeCategories.map((cat) => {
            const style = getCategoryStyle(cat);
            const isActive = categoryFilter === cat;
            return (
              <Chip
                key={cat}
                active={isActive}
                onClick={() => {
                  setCategoryFilter(isActive ? null : cat);
                  setFilter("all");
                  setPage(1);
                }}
                style={isActive ? { background: style.bg, color: style.text } : undefined}
              >
                {sentence(cat)}
              </Chip>
            );
          })}
        </div>
      )}
    </div>
  );

  const totalCount = transactions.data?.total ?? items.length;

  // Transaction list (table on desktop, two-line rows on phone)
  // Narrow desktops (< 1400px) drop the Account and Status columns; account
  // shows in the detail sheet and "Pending" moves next to the description.
  const desktopCols = wide
    ? "minmax(0,1fr) 130px 120px 110px 84px"
    : "minmax(0,1fr) 130px 110px";

  const renderRow = (t: Transaction, idx: number) => {
    const inflow = t.amount <= 0;
    const isLast = idx === items.length - 1;
    if (isMobile) {
      return (
        <button
          key={t.id}
          onClick={() => handleSelect(t)}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
            width: "100%",
            minHeight: 60,
            padding: "12px 0",
            background: "transparent",
            border: "none",
            borderBottom: isLast ? "none" : "1px solid var(--border)",
            textAlign: "left",
            color: "inherit",
            cursor: "pointer",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, width: "100%" }}>
            <span style={{ fontSize: 15, fontWeight: 500, minWidth: 0, overflowWrap: "anywhere" }}>
              {search ? highlightMatch(t.merchant_name || t.name, search) : (t.merchant_name || t.name)}
            </span>
            <Amount inflow={inflow} value={t.amount} style={{ fontSize: 15, flexShrink: 0 }} />
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "4px 6px",
              fontSize: 13,
              color: "var(--muted)",
            }}
          >
            <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{accountName(t.account_id)}</span>
            {t.category && <CategoryPill category={t.category} size="sm" />}
            {t.pending && <Badge tone="warn" style={{ height: 20 }}>Pending</Badge>}
          </div>
        </button>
      );
    }
    const isSel = selectedId === t.id;
    return (
      <button
        key={t.id}
        onClick={() => handleSelect(t)}
        aria-pressed={isSel}
        style={{
          display: "grid",
          gridTemplateColumns: desktopCols,
          gap: 10,
          alignItems: "center",
          width: "100%",
          minHeight: 48,
          padding: "0 18px",
          background: isSel ? "var(--accent-soft)" : "transparent",
          border: "none",
          borderBottom: isLast ? "none" : "1px solid var(--border)",
          textAlign: "left",
          color: "inherit",
          cursor: "pointer",
        }}
        onMouseEnter={(e) => { if (!isSel) e.currentTarget.style.background = "var(--surface-2)"; }}
        onMouseLeave={(e) => { if (!isSel) e.currentTarget.style.background = "transparent"; }}
      >
        <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <span style={{ fontSize: 14, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {search ? highlightMatch(t.merchant_name || t.name, search) : (t.merchant_name || t.name)}
          </span>
          {!wide && t.pending && <Badge tone="warn">Pending</Badge>}
        </span>
        {wide && (
          <span style={{ fontSize: 13, color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {accountName(t.account_id)}
          </span>
        )}
        <span style={{ minWidth: 0 }}>{t.category && <CategoryPill category={t.category} />}</span>
        <Amount inflow={inflow} value={t.amount} style={{ fontSize: 14, textAlign: "right" }} />
        {wide && (
          <span style={{ textAlign: "right" }}>
            {t.pending ? (
              <Badge tone="warn">Pending</Badge>
            ) : (
              <span style={{ fontSize: 13, color: "var(--muted)" }}>Cleared</span>
            )}
          </span>
        )}
      </button>
    );
  };

  const listContent = (
    <>
      {!isMobile && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: desktopCols,
            gap: 10,
            alignItems: "center",
            height: 36,
            padding: "0 18px",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <span style={thStyle}>Description</span>
          {wide && <span style={thStyle}>Account</span>}
          <span style={thStyle}>Category</span>
          <span style={{ ...thStyle, textAlign: "right" }}>Amount</span>
          {wide && <span style={{ ...thStyle, textAlign: "right" }}>Status</span>}
        </div>
      )}

      {transactions.isLoading && (
        <div style={{ padding: "40px 16px", textAlign: "center", color: "var(--muted)", fontSize: 13 }}>
          Loading transactions…
        </div>
      )}

      {transactions.isError && (
        <EmptyState icon="alert" title="Couldn't load transactions" body="Try again in a moment." />
      )}

      {!transactions.isLoading && !transactions.isError && items.map((t, idx) => {
        const header = idx === 0 || items[idx - 1].date !== t.date ? <DayHeader date={t.date} /> : null;
        return (
          <Fragment key={t.id}>
            {header}
            {renderRow(t, idx)}
          </Fragment>
        );
      })}

      {!transactions.isLoading && !transactions.isError && items.length === 0 && (
        <EmptyState
          icon="search"
          title="No transactions found"
          body={search ? `Nothing matches “${search}”.` : filtersActive ? "Try clearing a filter." : undefined}
        />
      )}

      {/* Fuzzy match indicator — only when results didn't come from an
          exact substring (or amount) match, mirroring the API's fallback */}
      {(() => {
        if (!search || items.length === 0) return null;
        const q = search.trim().toLowerCase();
        const isAmountSearch = q !== "" && !isNaN(Number(q.replace(/[$,]/g, "")));
        const hasExactMatch = items.some(
          (t) =>
            (t.name || "").toLowerCase().includes(q) ||
            (t.merchant_name || "").toLowerCase().includes(q) ||
            (t.category || "").toLowerCase().includes(q)
        );
        if (isAmountSearch || hasExactMatch) return null;
        return (
          <div style={{ padding: m("8px 0 0", "8px 18px 0"), textAlign: "right" }}>
            <Badge tone="neutral">Fuzzy match</Badge>
          </div>
        );
      })()}

      {transactions.data && transactions.data.pages > 1 && (
        <div
          style={{
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            gap: 12,
            padding: m("12px 0 0", "12px 18px"),
            borderTop: "1px solid var(--border)",
          }}
        >
          <Button
            size="sm"
            icon="back"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1}
          >
            Prev
          </Button>
          <span style={{ fontSize: 13, color: "var(--muted)", whiteSpace: "nowrap" }}>
            Page {page} of {transactions.data.pages}
          </span>
          <Button
            size="sm"
            onClick={() => setPage((p) => Math.min(transactions.data!.pages, p + 1))}
            disabled={page >= transactions.data.pages}
          >
            Next <Icon name="chevron" size={15} />
          </Button>
        </div>
      )}
    </>
  );

  // Totals across the entire filtered set (all pages)
  const totalsBar = (() => {
    const totalIn = transactions.data?.total_in ?? 0;
    const totalOut = transactions.data?.total_out ?? 0;
    const net = transactions.data?.net ?? 0;
    return (
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: m("flex-start", "center"),
          gap: m(8, 16),
          flexDirection: m("column", "row"),
          padding: m("12px 0 0", "12px 18px"),
          borderTop: "1px solid var(--border)",
          fontSize: 13,
          color: "var(--muted)",
        }}
      >
        <span>
          {totalCount} transaction{totalCount !== 1 ? "s" : ""}
          {filtersActive ? " (filtered)" : ""}
        </span>
        <div style={{ display: "flex", gap: m(14, 20), flexWrap: "wrap" }}>
          <span>
            In <span style={{ color: "var(--pos)", fontWeight: 600 }}>{fmt(totalIn)}</span>
          </span>
          <span>
            Out <span style={{ color: "var(--text)", fontWeight: 600 }}>{fmt(totalOut)}</span>
          </span>
          <span>
            Net{" "}
            <span style={{ color: net >= 0 ? "var(--pos)" : "var(--text)", fontWeight: 600 }}>
              {net < 0 ? MINUS : ""}
              {fmt(Math.abs(net))}
            </span>
          </span>
        </div>
      </div>
    );
  })();

  const categorySummary = categoryFilter && (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: "6px 12px",
        padding: m("0 0 12px", "12px 18px"),
        borderBottom: "1px solid var(--border)",
        fontSize: 13,
      }}
    >
      <span style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "var(--muted)" }}>
        <CategoryPill category={categoryFilter} />
        {totalCount} transaction{totalCount !== 1 ? "s" : ""}
      </span>
      <span style={{ color: "var(--muted)" }}>
        Total{" "}
        <span style={{ fontWeight: 600, color: (transactions.data?.net ?? 0) < 0 ? "var(--text)" : "var(--pos)" }}>
          {fmt(Math.abs(transactions.data?.net ?? 0))}
        </span>
      </span>
    </div>
  );

  return (
    <Page>
      <PageHeader title="Activity" subtitle="Transactions and recurring payments across your accounts" />

      <Tabs
        value={tab}
        onChange={(v) => setTab(v)}
        options={[
          { value: "transactions", label: "Transactions" },
          { value: "recurring", label: "Recurring" },
        ]}
      />

      {tab === "transactions" ? (
        isMobile ? (
          selected ? (
            /* Mobile: selected transaction replaces the list, with a back button */
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <Button
                variant="ghost"
                icon="back"
                onClick={() => {
                  setSelectedId(null);
                  setShowCategoryDropdown(false);
                }}
                style={{ alignSelf: "flex-start", padding: "0 8px 0 4px", color: "var(--accent)" }}
              >
                Back to transactions
              </Button>
              <Card>{detailContent}</Card>
            </div>
          ) : (
            <>
              {filterBar}
              <Card style={{ gap: 0 }}>
                {categorySummary}
                {listContent}
                {totalsBar}
              </Card>
            </>
          )
        ) : (
          <>
            {filterBar}
            <div style={{ display: "grid", gridTemplateColumns: wide ? "minmax(0,1fr) 300px" : "minmax(0,1fr)", gap: 18, alignItems: "start" }}>
              <Card padding={0} style={{ gap: 0, overflow: "hidden" }}>
                {categorySummary}
                {listContent}
                {totalsBar}
              </Card>
              {wide && (
                <Card style={{ position: "sticky", top: 0 }}>
                  <SectionHeader title="Details" />
                  {detailContent}
                </Card>
              )}
            </div>
            {/* Narrow desktop: details open in a dialog instead of a side column */}
            {!wide && selected && (
              <Modal
                title="Transaction details"
                width={420}
                onClose={() => {
                  setSelectedId(null);
                  setShowCategoryDropdown(false);
                }}
              >
                {detailContent}
              </Modal>
            )}
          </>
        )
      ) : (
        <RecurringTab recurring={recurring} />
      )}
    </Page>
  );
}

// ── Recurring Tab ─────────────────────────────────────────────────

function RecurringTab({ recurring }: { recurring: ReturnType<typeof useRecurringTransactions> }) {
  const items: RecurringItem[] = recurring.data?.recurring ?? [];
  const summary = recurring.data?.summary;
  const { isMobile } = useResponsive();

  const subscriptions = items.filter((r) => !r.is_income && SUBSCRIPTION_CATEGORIES.has(r.category));
  const bills = items.filter((r) => !r.is_income && !SUBSCRIPTION_CATEGORIES.has(r.category));
  const income = items.filter((r) => r.is_income);

  const subTotal = subscriptions.reduce((s, r) => s + r.avg_amount, 0);
  const billTotal = bills.reduce((s, r) => s + r.avg_amount, 0);
  const incomeTotal = income.reduce((s, r) => s + r.avg_amount, 0);

  if (recurring.isLoading) {
    return (
      <Card>
        <div style={{ padding: "40px 16px", textAlign: "center", color: "var(--muted)", fontSize: 13 }}>
          Detecting recurring transactions…
        </div>
      </Card>
    );
  }

  if (recurring.isError) {
    return (
      <Card>
        <EmptyState icon="alert" title="Couldn't detect recurring transactions" body="Try again in a moment." />
      </Card>
    );
  }

  if (items.length === 0) {
    return (
      <Card>
        <EmptyState
          icon="refresh"
          title="No recurring transactions detected yet"
          body="Connect accounts and sync to find subscriptions, bills and paychecks."
        />
      </Card>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: isMobile ? 16 : 18 }}>
      {/* Summary */}
      {summary && (
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(2, minmax(0, 240px))", gap: 12 }}>
          <StatTile
            label="Monthly cost"
            value={`${MINUS}${fmt(summary.total_monthly_recurring_expenses)}`}
          />
          <StatTile
            label="Monthly income"
            value={`+${fmt(summary.total_monthly_recurring_income)}`}
            tone="pos"
          />
        </div>
      )}

      {subscriptions.length > 0 && (
        <RecurringSection title="Subscriptions" items={subscriptions} count={subscriptions.length} total={subTotal} />
      )}
      {bills.length > 0 && (
        <RecurringSection title="Bills & payments" items={bills} count={bills.length} total={billTotal} />
      )}
      {income.length > 0 && (
        <RecurringSection title="Income" items={income} count={income.length} total={incomeTotal} isIncome />
      )}
    </div>
  );
}

function RecurringSection({
  title, items, count, total, isIncome,
}: {
  title: string; items: RecurringItem[]; count: number; total: number; isIncome?: boolean;
}) {
  const { isMobile } = useResponsive();
  const wide = useMinWidth(1400);
  // Narrow desktops fold Frequency and Last into the name cell's subtitle.
  const cols = wide
    ? "minmax(0,1fr) 100px 100px 120px 80px 80px 130px 68px"
    : "minmax(0,1fr) 100px 110px 70px 130px 68px";
  const summaryText = (
    <span style={{ fontSize: 13, color: "var(--muted)", whiteSpace: "nowrap" }}>
      {count} {count === 1 ? "item" : "items"} ·{" "}
      <span style={{ fontWeight: 600, color: isIncome ? "var(--pos)" : "var(--text)" }}>
        {isIncome ? "+" : ""}
        {fmt(total)}/mo
      </span>
    </span>
  );

  return (
    <Card padding={isMobile ? undefined : 0} style={{ gap: 0, overflow: "hidden" }}>
      <div style={{ padding: isMobile ? "0 0 8px" : "16px 18px 12px" }}>
        <SectionHeader title={title} action={summaryText} />
      </div>

      {!isMobile && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: cols,
            gap: 12,
            alignItems: "center",
            height: 36,
            padding: "0 18px",
            borderTop: "1px solid var(--border)",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <span style={thStyle}>Name</span>
          {wide && <span style={thStyle}>Frequency</span>}
          <span style={thStyle}>Confidence</span>
          <span style={{ ...thStyle, textAlign: "right" }}>Amount</span>
          {wide && <span style={{ ...thStyle, textAlign: "right" }}>Last</span>}
          <span style={{ ...thStyle, textAlign: "right" }}>Next</span>
          <span style={{ ...thStyle, textAlign: "right" }}>Category</span>
          <span />
        </div>
      )}

      {items.map((r, idx) => {
        const confTone = CONFIDENCE_TONES[r.confidence] ?? "neutral";
        const isLast = idx === items.length - 1;
        if (isMobile) {
          return (
            <div
              key={`${r.normalized_name}-${idx}`}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 6,
                minHeight: 60,
                padding: "12px 0",
                borderTop: "1px solid var(--border)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
                <span style={{ flex: 1, fontSize: 15, fontWeight: 500, minWidth: 0, overflowWrap: "anywhere" }}>{r.name}</span>
                <Amount inflow={!!isIncome} value={r.avg_amount} style={{ fontSize: 15, flexShrink: 0 }} />
                <span style={{ alignSelf: "center", display: "flex", margin: "-6px -8px -6px 0" }}>
                  {!isIncome && <AddToBillsButton iconOnly name={r.name} amount={r.avg_amount} />}
                  <HideRecurringButton name={r.name} normalizedName={r.normalized_name} />
                </span>
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "4px 6px",
                  fontSize: 13,
                  color: "var(--muted)",
                }}
              >
                <span>{sentence(r.frequency)}</span>
                <span aria-hidden="true">·</span>
                <span style={{ whiteSpace: "nowrap" }}>
                  Next <span style={{ color: "var(--text)", fontWeight: 500 }}>{formatShortDate(r.next_expected)}</span>
                </span>
                <CategoryPill category={r.category} size="sm" />
                <Badge tone={confTone} style={{ height: 20 }}>{sentence(r.confidence)}</Badge>
              </div>
            </div>
          );
        }
        return (
          <div
            key={`${r.normalized_name}-${idx}`}
            style={{
              display: "grid",
              gridTemplateColumns: cols,
              gap: 12,
              alignItems: "center",
              minHeight: 48,
              padding: "0 18px",
              borderBottom: isLast ? "none" : "1px solid var(--border)",
            }}
          >
            {wide ? (
              <span style={{ fontSize: 14, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.name}</span>
            ) : (
              <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0, padding: "6px 0" }}>
                <span style={{ fontSize: 14, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.name}</span>
                <span style={{ fontSize: 12, color: "var(--muted)" }}>
                  {sentence(r.frequency)} · last {formatShortDate(r.last_date)}
                </span>
              </span>
            )}
            {wide && <span style={{ fontSize: 13, color: "var(--muted)" }}>{sentence(r.frequency)}</span>}
            <span>
              <Badge tone={confTone}>{sentence(r.confidence)}</Badge>
            </span>
            <Amount inflow={!!isIncome} value={r.avg_amount} style={{ fontSize: 14, textAlign: "right" }} />
            {wide && (
              <span style={{ fontSize: 13, textAlign: "right", color: "var(--muted)" }}>
                {formatShortDate(r.last_date)}
              </span>
            )}
            <span style={{ fontSize: 13, textAlign: "right", fontWeight: 500 }}>
              {formatShortDate(r.next_expected)}
            </span>
            <span style={{ textAlign: "right" }}>
              <CategoryPill category={r.category} />
            </span>
            <span style={{ display: "flex", justifyContent: "flex-end", gap: 4 }}>
              {!isIncome && <AddToBillsButton iconOnly name={r.name} amount={r.avg_amount} />}
              <HideRecurringButton name={r.name} normalizedName={r.normalized_name} />
            </span>
          </div>
        );
      })}
    </Card>
  );
}

// ── Sub-components ────────────────────────────────────────────────

/** Sticky-free day divider in the Activity list: "Today", "Yesterday", "Thu, Oct 30". */
function DayHeader({ date }: { date: string }) {
  const { isMobile } = useResponsive();
  return (
    <div
      style={{
        padding: isMobile ? "14px 0 6px" : "12px 18px 6px",
        fontSize: 12,
        fontWeight: 600,
        letterSpacing: "0.02em",
        color: "var(--muted)",
        background: isMobile ? "transparent" : "var(--surface-2)",
        borderBottom: "1px solid var(--border)",
      }}
    >
      {dayLabel(date)}
    </div>
  );
}

/** On money sent to a person: offer to mark the payee as the user's own account. */
function OwnAccountPrompt({ name }: { name: string }) {
  const addOwn = useAddOwnAccount();
  const payee = guessPayee(name);
  if (!payee) return null;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        padding: 14,
        borderRadius: "var(--radius-md)",
        background: "var(--surface-2)",
      }}
    >
      <span style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.45 }}>
        Counted as money sent to <strong style={{ color: "var(--text)" }}>{payee}</strong>. If {payee} is one of your own
        accounts, every payment to it becomes a transfer instead.
      </span>
      <Button
        size="sm"
        icon="check"
        disabled={addOwn.isPending}
        onClick={() => addOwn.mutate(payee)}
        style={{ alignSelf: "flex-start" }}
      >
        {addOwn.isPending ? "Updating…" : `${payee} is my own account`}
      </Button>
      {addOwn.isError && <span style={{ fontSize: 13, color: "var(--neg)" }}>Couldn't update. Try again.</span>}
    </div>
  );
}

function DetailRow({
  label, value,
}: {
  label: string; value: ReactNode;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        minHeight: 40,
        padding: "8px 0",
        borderBottom: "1px solid var(--border)",
      }}
    >
      <span style={{ fontSize: 13, color: "var(--muted)" }}>{label}</span>
      <span style={{ fontSize: 14, fontWeight: 500, textAlign: "right", overflowWrap: "anywhere" }}>{value}</span>
    </div>
  );
}
