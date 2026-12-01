import { useState, useEffect, useMemo } from "react";
import {
  XAxis,
  YAxis,
  ResponsiveContainer,
  CartesianGrid,
  Area,
  AreaChart,
  Tooltip,
  ReferenceDot,
} from "recharts";
import { useQuery } from "@tanstack/react-query";
import { useNetworthCurrent, useNetworthHistory, useSnapshot, useMilestones } from "../hooks/useNetworth";
import { getTransactions } from "../services/api";
import { useNavigate } from "react-router-dom";
import { useMinWidth, useResponsive } from "../hooks/useIsMobile";
import {
  Page,
  PageHeader,
  Card,
  SectionHeader,
  ListRow,
  Avatar,
  Badge,
  Button,
  Chip,
  Segmented,
  ProgressBar,
  EmptyState,
  StatTile,
} from "../components/ui";
import { Icon } from "../components/icons";

const fmt = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(n);

const MINUS = "−";

const axisFmt = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
});
const fmtAxis = (v: number) => axisFmt.format(v);

const PERIODS = ["7d", "30d", "90d", "1y", "all"] as const;
type Period = (typeof PERIODS)[number];

const PERIOD_LABELS: Record<Period, string> = {
  "7d": "7D",
  "30d": "30D",
  "90d": "90D",
  "1y": "1Y",
  all: "All",
};

const PERIOD_LONG: Record<Period, string> = {
  "7d": "7 days",
  "30d": "30 days",
  "90d": "90 days",
  "1y": "1 year",
  all: "All time",
};

/** True when the viewport is wide enough for the main column + side rail. */
function initials(name: string) {
  const words = name.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase() || "?";
}

// ── Chart annotations ──────────────────────────────────────────────

type EventType = "payday" | "housing" | "transfer";

interface ChartEvent {
  type: EventType;
  name: string;
  amount: number; // raw tx amount (negative = money in)
  dateKey: string; // formatted date matching the chart's x-axis keys
  value: number; // net worth value at that date
}

const EVENT_COLORS: Record<EventType, string> = {
  payday: "var(--pos)",
  housing: "var(--warn)",
  transfer: "var(--muted)",
};

const EVENT_LABELS: Record<EventType, string> = {
  payday: "Payday",
  housing: "Housing",
  transfer: "Transfer",
};

// Same formatting the chart uses for its x-axis keys
const toDateKey = (d: string) =>
  new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" });

function classifyEvent(category: string | null, amount: number): EventType | null {
  const cat = (category ?? "").toUpperCase();
  if (cat === "INCOME") return "payday";
  if (cat === "HOUSING" && amount > 500) return "housing";
  if (cat === "TRANSFER" && Math.abs(amount) >= 500) return "transfer";
  if (amount < -1000) return "payday";
  return null;
}

function eventTooltipLine(ev: ChartEvent): { text: string; color: string } {
  const abs = fmt(Math.abs(ev.amount));
  if (ev.type === "payday") {
    return { text: `Payday: ${ev.name} +${abs}`, color: "var(--pos)" };
  }
  if (ev.type === "housing") {
    return { text: `Rent: ${ev.name} ${MINUS}${abs}`, color: "var(--warn)" };
  }
  return { text: `Transfer: ${abs} moved`, color: "var(--muted)" };
}

function AnnotatedTooltip({
  active,
  payload,
  label,
  eventsByDate,
}: {
  active?: boolean;
  payload?: { value?: number | string }[];
  label?: string;
  eventsByDate: Map<string, ChartEvent[]>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const dayEvents = (label && eventsByDate.get(label)) || [];
  return (
    <div
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 12,
        boxShadow: "var(--shadow-pop)",
        fontSize: 13,
        padding: "10px 12px",
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <span style={{ color: "var(--muted)", fontSize: 12 }}>{label}</span>
      <span style={{ color: "var(--text)", fontWeight: 600 }}>{fmt(Number(payload[0].value ?? 0))}</span>
      {dayEvents.map((ev, i) => {
        const line = eventTooltipLine(ev);
        return (
          <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--text)", fontSize: 12 }}>
            <span style={{ width: 7, height: 7, borderRadius: 999, background: line.color, flexShrink: 0 }} />
            {line.text}
          </span>
        );
      })}
    </div>
  );
}

export default function NetWorth() {
  const [period, setPeriod] = useState<string>("30d");
  const [snapshotMsg, setSnapshotMsg] = useState<string | null>(null);
  const navigate = useNavigate();
  const { isMobile, m } = useResponsive();
  const wide = useMinWidth(1280);
  const chartHeight = m(220, 300);

  const networth = useNetworthCurrent();
  const history = useNetworthHistory(period as "7d" | "30d" | "90d" | "1y" | "all");
  const snapshot = useSnapshot();
  const milestones = useMilestones();

  useEffect(() => {
    if (snapshot.isSuccess) {
      setSnapshotMsg("Snapshot saved");
      const t = setTimeout(() => setSnapshotMsg(null), 2000);
      return () => clearTimeout(t);
    }
  }, [snapshot.isSuccess]);

  const nw = networth.data;
  const chartData = (history.data ?? []).map((s) => ({
    date: new Date(s.date).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    }),
    value: s.net_worth,
  }));

  // ── Annotations: significant transactions over the chart window ──
  const [annotationsOn, setAnnotationsOn] = useState(true);
  const windowStart =
    history.data && history.data.length > 0 ? history.data[0].date.slice(0, 10) : null;
  const today = new Date().toISOString().slice(0, 10);

  const eventsQuery = useQuery({
    queryKey: ["networth-annotations", windowStart, today],
    queryFn: () =>
      getTransactions({ limit: 200, start_date: windowStart!, end_date: today }),
    enabled: !!windowStart,
    staleTime: 60_000,
  });

  const { chartEvents, eventsByDate } = useMemo(() => {
    const byDate = new Map<string, ChartEvent[]>();
    const valueByDate = new Map<string, number>();
    for (const p of chartData) valueByDate.set(p.date, p.value);

    const candidates: ChartEvent[] = [];
    for (const tx of eventsQuery.data?.items ?? []) {
      const type = classifyEvent(tx.category, tx.amount);
      if (!type) continue;
      const dateKey = toDateKey(tx.date);
      const value = valueByDate.get(dateKey);
      if (value === undefined) continue; // date not on the chart
      candidates.push({
        type,
        name: tx.merchant_name || tx.name,
        amount: tx.amount,
        dateKey,
        value,
      });
    }

    // Keep the chart clean: top 12 by magnitude
    candidates.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
    const kept = candidates.slice(0, 12);
    for (const ev of kept) {
      const arr = byDate.get(ev.dateKey);
      if (arr) arr.push(ev);
      else byDate.set(ev.dateKey, [ev]);
    }
    return { chartEvents: kept, eventsByDate: byDate };
    // chartData is rebuilt each render; depend on its source instead
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventsQuery.data, history.data]);

  const change =
    history.data && history.data.length >= 2
      ? history.data[history.data.length - 1].net_worth - history.data[0].net_worth
      : null;

  const changePct =
    history.data && history.data.length >= 2 && history.data[0].net_worth !== 0
      ? ((history.data[history.data.length - 1].net_worth - history.data[0].net_worth) /
          Math.abs(history.data[0].net_worth)) *
        100
      : null;

  const hasAccounts = nw && (nw.breakdown.assets.length > 0 || nw.breakdown.liabilities.length > 0);

  // Empty state
  if (networth.isSuccess && !hasAccounts) {
    return (
      <Page maxWidth={640}>
        <PageHeader title="Net worth" />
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

  const periodKey = (PERIODS as readonly string[]).includes(period) ? (period as Period) : "30d";

  const loadingText = (text: string) => (
    <div style={{ padding: "16px 0", color: "var(--muted)", fontSize: 13, textAlign: "center" }}>{text}</div>
  );

  // ── Hero ──
  const hero = (
    <Card padding={m(20, 22)} style={{ gap: 16 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 16,
          flexDirection: m("column", "row"),
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
          <span style={{ fontSize: 13, fontWeight: 500, color: "var(--muted)" }}>Total net worth</span>
          {networth.isLoading ? (
            <span style={{ fontSize: 20, color: "var(--muted)" }}>Loading…</span>
          ) : networth.isError ? (
            <span style={{ fontSize: 15, color: "var(--neg)" }}>Couldn't load net worth</span>
          ) : (
            <>
              <span
                style={{
                  fontSize: m(38, 44),
                  fontWeight: 700,
                  letterSpacing: "-0.02em",
                  lineHeight: 1.1,
                  whiteSpace: "nowrap",
                }}
              >
                {nw ? fmt(nw.net_worth) : "—"}
              </span>
              {change !== null && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <Badge tone={change >= 0 ? "pos" : "neg"}>
                    {change >= 0 ? "+" : MINUS}
                    {fmt(Math.abs(change))}
                    {changePct !== null && ` (${changePct >= 0 ? "+" : MINUS}${Math.abs(changePct).toFixed(1)}%)`}
                  </Badge>
                  <span style={{ fontSize: 13, color: "var(--muted)" }}>{PERIOD_LONG[periodKey]}</span>
                </div>
              )}
            </>
          )}
        </div>
        <div style={isMobile ? { width: "100%" } : undefined}>
          <Segmented
            full={isMobile}
            value={periodKey}
            onChange={(p) => setPeriod(p)}
            options={PERIODS.map((p) => ({ value: p, label: PERIOD_LABELS[p] }))}
          />
        </div>
      </div>

      {/* Chart */}
      <div style={{ margin: m("0 -6px", "0 -4px") }}>
        {history.isLoading ? (
          <div style={{ height: chartHeight, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--muted)", fontSize: 13 }}>
            Loading chart…
          </div>
        ) : history.isError ? (
          <div style={{ height: chartHeight, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--neg)", fontSize: 13 }}>
            Couldn't load chart data
          </div>
        ) : chartData.length > 0 ? (
          <ResponsiveContainer width="100%" height={chartHeight}>
            <AreaChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis
                dataKey="date"
                tick={{ fill: "var(--muted)", fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                minTickGap={m(24, 16)}
                tickMargin={8}
              />
              <YAxis
                tick={{ fill: "var(--muted)", fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v: number) => fmtAxis(v)}
                allowDecimals={false}
                width={m(44, 52)}
                domain={["auto", "auto"]}
              />
              <Tooltip
                cursor={{ stroke: "var(--border-strong)", strokeDasharray: "4 4" }}
                content={<AnnotatedTooltip eventsByDate={annotationsOn ? eventsByDate : new Map()} />}
              />
              <Area
                type="monotone"
                dataKey="value"
                stroke="var(--accent)"
                strokeWidth={2.5}
                fill="var(--accent-soft)"
                fillOpacity={1}
                dot={false}
                activeDot={{ r: 4, fill: "var(--accent)", stroke: "var(--surface)", strokeWidth: 2 }}
              />
              {annotationsOn &&
                chartEvents.map((ev, i) => (
                  <ReferenceDot
                    key={`${ev.dateKey}-${ev.type}-${i}`}
                    x={ev.dateKey}
                    y={ev.value}
                    r={4}
                    fill={EVENT_COLORS[ev.type]}
                    stroke="var(--surface)"
                    strokeWidth={2}
                    isFront
                  />
                ))}
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <div style={{ height: chartHeight, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <EmptyState icon="trend" title="No history yet" body="Take a snapshot to start tracking your net worth over time." />
          </div>
        )}
      </div>

      {chartData.length === 1 && (
        <span style={{ fontSize: 13, color: "var(--muted)" }}>
          Only one snapshot in this period so far. The chart fills in as more snapshots are taken.
        </span>
      )}

      {/* Annotation legend + toggle */}
      {chartData.length > 0 && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap", opacity: annotationsOn ? 1 : 0.45 }}>
            {(Object.keys(EVENT_LABELS) as EventType[]).map((t) => (
              <span key={t} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--muted)" }}>
                <span style={{ width: 8, height: 8, borderRadius: 999, background: EVENT_COLORS[t] }} />
                {EVENT_LABELS[t]}
              </span>
            ))}
          </div>
          <Chip active={annotationsOn} onClick={() => setAnnotationsOn((v) => !v)}>
            Annotations {annotationsOn ? "on" : "off"}
          </Chip>
        </div>
      )}

      {/* Totals */}
      <div style={{ display: "grid", gridTemplateColumns: m("1fr 1fr", "repeat(3, minmax(0, 1fr))"), gap: 10 }}>
        <StatTile label="Assets" value={nw ? fmt(nw.total_assets) : "—"} />
        <StatTile label="Liabilities" value={nw ? fmt(nw.total_liabilities) : "—"} tone="neg" />
        {!isMobile && (
          <StatTile
            label="Change"
            value={change !== null ? `${change >= 0 ? "+" : MINUS}${fmt(Math.abs(change))}` : "—"}
            tone={change !== null && change > 0 ? "pos" : undefined}
          />
        )}
      </div>
    </Card>
  );

  // ── Breakdown ──
  const assetsCard = (
    <Card>
      <SectionHeader
        title="Assets"
        action={<span style={{ fontSize: 15, fontWeight: 600, whiteSpace: "nowrap" }}>{nw ? fmt(nw.total_assets) : "—"}</span>}
      />
      <div style={{ display: "flex", flexDirection: "column" }}>
        {networth.isLoading
          ? loadingText("Loading…")
          : [
              ...(nw?.breakdown.assets ?? []),
              // Owned property and land count toward assets too (negative ids keep keys unique)
              ...(nw?.breakdown.properties ?? []).map((p) => ({ account_id: -p.asset_id, name: p.name, type: "property", balance: p.balance })),
            ].map((a, i, arr) => {
              const pct = nw && nw.total_assets > 0 ? (a.balance / nw.total_assets) * 100 : 0;
              return (
                <div key={a.account_id} style={{ borderBottom: i === arr.length - 1 ? "none" : "1px solid var(--border)", paddingBottom: 10 }}>
                  <ListRow
                    divider={false}
                    leading={<Avatar text={initials(a.name)} />}
                    title={a.name}
                    subtitle={`${pct.toFixed(0)}% of assets`}
                    value={fmt(a.balance)}
                  />
                  <div style={{ paddingLeft: 50 }}>
                    <ProgressBar value={pct / 100} tone={a.type === "investment" ? "violet" : a.type === "property" ? "pos" : "accent"} height={4} />
                  </div>
                </div>
              );
            })}
      </div>
    </Card>
  );

  const liabilitiesList = nw?.breakdown.liabilities ?? [];
  const liabilitiesCard = (
    <Card>
      <SectionHeader
        title="Liabilities"
        action={
          <span style={{ fontSize: 15, fontWeight: 600, whiteSpace: "nowrap", color: "var(--neg)" }}>
            {nw ? fmt(nw.total_liabilities) : "—"}
          </span>
        }
      />
      <div style={{ display: "flex", flexDirection: "column" }}>
        {networth.isLoading ? (
          loadingText("Loading…")
        ) : liabilitiesList.length === 0 ? (
          loadingText("No liabilities")
        ) : (
          liabilitiesList.map((l, i) => {
            const pct = nw && nw.total_liabilities > 0 ? (Math.abs(l.balance) / nw.total_liabilities) * 100 : 0;
            return (
              <div key={l.account_id} style={{ borderBottom: i === liabilitiesList.length - 1 ? "none" : "1px solid var(--border)", paddingBottom: 10 }}>
                <ListRow
                  divider={false}
                  leading={<Avatar text={initials(l.name)} />}
                  title={l.name}
                  subtitle={`${pct.toFixed(0)}% of liabilities`}
                  value={fmt(Math.abs(l.balance))}
                  valueColor="var(--neg)"
                />
                <div style={{ paddingLeft: 50 }}>
                  <ProgressBar value={pct / 100} tone="neg" height={4} />
                </div>
              </div>
            );
          })
        )}
      </div>
    </Card>
  );

  // ── Milestones ──
  const milestonesCard = (
    <Card>
      <SectionHeader title="Milestones" icon="target" />
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {milestones.isLoading ? (
          loadingText("Loading…")
        ) : milestones.data ? (
          milestones.data.milestones.map((ms) => {
            const isNext = milestones.data!.next_milestone?.target === ms.target;
            return (
              <div
                key={ms.target}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                  ...(isNext
                    ? { padding: 12, margin: "0 -4px", borderRadius: "var(--radius-md)", background: "var(--accent-soft)" }
                    : {}),
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 14, fontWeight: 500, minWidth: 0 }}>
                    {ms.reached && (
                      <span style={{ color: "var(--pos)", display: "flex" }}>
                        <Icon name="check" size={15} />
                      </span>
                    )}
                    {ms.label}
                    {isNext && <Badge tone="accent">Next</Badge>}
                  </span>
                  <span style={{ fontSize: 13, whiteSpace: "nowrap", color: ms.reached ? "var(--muted)" : "var(--text)", fontWeight: ms.reached ? 400 : 500 }}>
                    {ms.reached && ms.reached_date
                      ? new Date(ms.reached_date).toLocaleDateString("en-US", { month: "short", year: "numeric" })
                      : isNext
                      ? `${fmt(milestones.data!.next_milestone!.remaining)} to go`
                      : `${ms.progress_pct}%`}
                  </span>
                </div>
                <ProgressBar value={ms.progress_pct / 100} tone={ms.reached ? "pos" : isNext ? "accent" : "neutral"} />
              </div>
            );
          })
        ) : (
          loadingText("No data")
        )}
      </div>
    </Card>
  );

  // ── Snapshots ──
  const snapshotsCard = (
    <Card>
      <SectionHeader title="Snapshots" icon="calendar" />
      <div style={{ display: "flex", flexDirection: "column" }}>
        {history.isLoading ? (
          loadingText("Loading…")
        ) : (history.data ?? []).length === 0 ? (
          loadingText("No snapshots yet")
        ) : (
          (history.data ?? [])
            .slice(-5)
            .reverse()
            .map((s, i, arr) => (
              <ListRow
                key={s.id}
                minHeight={m(48, 40)}
                divider={i !== arr.length - 1}
                title={
                  <span style={{ fontWeight: 400, color: "var(--muted)" }}>
                    {new Date(s.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                  </span>
                }
                value={fmt(s.net_worth)}
              />
            ))
        )}
      </div>
      <Button
        variant="primary"
        icon="plus"
        full
        size={m("lg", "md")}
        onClick={() => snapshot.mutate()}
        disabled={snapshot.isPending}
      >
        {snapshot.isPending ? "Taking snapshot…" : "Take snapshot"}
      </Button>
      {snapshotMsg && (
        <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, fontSize: 13, color: "var(--pos)" }}>
          <Icon name="check" size={15} /> {snapshotMsg}
        </span>
      )}
      {snapshot.isError && (
        <span style={{ fontSize: 13, color: "var(--neg)", textAlign: "center" }}>Couldn't take snapshot</span>
      )}
    </Card>
  );

  if (!isMobile && !wide) {
    // Narrow desktop: one main column, side cards in a 2-up row below
    return (
      <Page>
        <PageHeader title="Net worth" subtitle="Everything you own minus everything you owe" />
        {hero}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 18, alignItems: "start" }}>
          {assetsCard}
          {liabilitiesCard}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 18, alignItems: "start" }}>
          {milestonesCard}
          {snapshotsCard}
        </div>
      </Page>
    );
  }

  return (
    <Page>
      <PageHeader title="Net worth" subtitle="Everything you own minus everything you owe" />
      <div
        style={{
          display: "grid",
          gridTemplateColumns: m("1fr", "minmax(0, 1fr) 320px"),
          gap: m(16, 18),
          alignItems: "start",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: m(16, 18), minWidth: 0 }}>
          {hero}
          <div style={{ display: "grid", gridTemplateColumns: m("1fr", "1fr 1fr"), gap: m(16, 18), alignItems: "start" }}>
            {assetsCard}
            {liabilitiesCard}
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: m(16, 18), minWidth: 0 }}>
          {milestonesCard}
          {snapshotsCard}
        </div>
      </div>
    </Page>
  );
}
