import { useState, useMemo, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend, CartesianGrid,
} from "recharts";
import { useCalendar, useCalendarMonth, useUpcomingPayments, useSpendingTrends } from "../hooks/useTransactions";
import type { CalendarMonth, TrendMonth } from "../services/api";
import { CATEGORIES, getCategoryStyle } from "../lib/categories";
import { useResponsive } from "../hooks/useIsMobile";
import {
  Page, PageHeader, Card, SectionHeader, Stat, StatTile, ListRow, Avatar, Badge, ProgressBar,
  EmptyState, Segmented, Tabs, type Tone,
} from "../components/ui";
import { HideRecurringButton } from "../components/HideRecurring";
import { Icon, type IconName } from "../components/icons";

const fmt = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(n);

const fmtDecimal = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);

/** Signed amount with a real minus sign: "+$1,200" / "−$80". */
const signed = (n: number, f: (n: number) => string = fmt) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${f(Math.abs(n))}`;

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
const MONTH_FULL = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "HOUSING" → "Housing"; leaves mixed-case strings alone. */
const sentence = (s: string) => (s && s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s);
/** "MARCH 2026" → "March 2026"; leaves mixed-case strings alone. */
const titleCase = (s: string) => (s && s === s.toUpperCase() ? s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : s);

const fmtShortDate = (d: string) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" });

function CategoryPill({ category }: { category: string }) {
  const st = getCategoryStyle(category);
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        height: 22,
        padding: "0 8px",
        borderRadius: 999,
        background: st.bg,
        color: st.text,
        fontSize: 12,
        fontWeight: 500,
        whiteSpace: "nowrap",
        maxWidth: "100%",
        overflow: "hidden",
        textOverflow: "ellipsis",
      }}
    >
      {sentence(category)}
    </span>
  );
}

function StateNote({ children, tone }: { children: ReactNode; tone?: "neg" }) {
  return (
    <div style={{ padding: "48px 16px", textAlign: "center", color: tone === "neg" ? "var(--neg)" : "var(--muted)", fontSize: 13 }}>
      {children}
    </div>
  );
}

const thStyle: CSSProperties = {
  fontSize: 12,
  fontWeight: 500,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--muted)",
};

const tooltipStyle: CSSProperties = {
  backgroundColor: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: 12,
  fontSize: 12,
  color: "var(--text)",
  boxShadow: "var(--shadow-pop)",
};
const axisTick = { fill: "var(--muted)", fontSize: 12 };

type Tab = "monthly" | "upcoming" | "trends";

const TAB_LABELS: Record<Tab, string> = {
  monthly: "Monthly P&L",
  upcoming: "Upcoming payments",
  trends: "Trends",
};

export default function Calendar() {
  const [tab, setTab] = useState<Tab>("monthly");

  return (
    <Page>
      <PageHeader title="Calendar" subtitle="Monthly P&L, upcoming payments and spending trends" />
      <Tabs
        options={(["monthly", "upcoming", "trends"] as Tab[]).map((t) => ({ value: t, label: TAB_LABELS[t] }))}
        value={tab}
        onChange={setTab}
      />
      {tab === "monthly" ? <MonthlyPL /> : tab === "upcoming" ? <UpcomingPaymentsTab /> : <TrendsTab />}
    </Page>
  );
}

// ── Upcoming payments tab ─────────────────────────────────────────

function formatDateLabel(dateStr: string, daysUntil: number): string {
  if (daysUntil === 0) return "Today";
  if (daysUntil === 1) return "Tomorrow";
  const d = new Date(dateStr + "T00:00:00");
  const month = d.toLocaleDateString("en-US", { month: "short" });
  const day = d.getDate();
  if (daysUntil <= 7) return `${month} ${day} · in ${daysUntil} days`;
  return `${month} ${day}`;
}

// Color by the server-provided danger threshold: below it is red,
// within 2x of it is amber (warn), above that is green.
function balanceColor(balance: number, dangerThreshold: number): string {
  if (balance >= dangerThreshold * 2) return "var(--pos)";
  if (balance >= dangerThreshold) return "var(--warn)";
  return "var(--neg)";
}
function balanceTone(balance: number, dangerThreshold: number): Tone {
  if (balance >= dangerThreshold * 2) return "pos";
  if (balance >= dangerThreshold) return "warn";
  return "neg";
}

function DateTile({ dateStr }: { dateStr: string }) {
  const d = new Date(dateStr + "T00:00:00");
  return (
    <span
      aria-hidden="true"
      style={{
        width: 38,
        height: 38,
        borderRadius: 12,
        background: "var(--surface-2)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        lineHeight: 1.05,
      }}
    >
      <span style={{ fontSize: 10, fontWeight: 500, color: "var(--muted)" }}>{MONTH_NAMES[d.getMonth()]}</span>
      <span style={{ fontSize: 15, fontWeight: 700 }}>{d.getDate()}</span>
    </span>
  );
}

function UpcomingPaymentsTab() {
  const upcoming = useUpcomingPayments();
  const { isMobile, m: pick } = useResponsive();

  if (upcoming.isLoading) return <StateNote>Loading upcoming payments…</StateNote>;
  if (upcoming.isError) return <StateNote tone="neg">Couldn’t load upcoming payments.</StateNote>;

  const data = upcoming.data;
  if (!data || data.upcoming.length === 0) {
    return (
      <Card>
        <EmptyState
          icon="calendar"
          title="No recurring transactions detected"
          body="Connect accounts and allow about 90 days of history for recurring payments to show up here."
        />
      </Card>
    );
  }

  const totalExpenses = data.upcoming
    .filter((u) => !u.is_income)
    .reduce((s, u) => s + u.amount, 0);
  const totalIncome = data.upcoming
    .filter((u) => u.is_income)
    .reduce((s, u) => s + u.amount, 0);

  // Use the server's cash-flow projection (balance_end per day) instead of
  // recomputing a running balance client-side.
  const threshold = data.danger_threshold;
  const balanceByDate = new Map(
    data.cash_flow_projection.map((d) => [d.date, d.balance_end])
  );
  const rows = data.upcoming.map((u) => ({
    ...u,
    projected_balance: balanceByDate.get(u.expected_date),
  }));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: pick(16, 18) }}>
      {/* Summary */}
      <div style={{ display: "grid", gridTemplateColumns: pick("repeat(2, minmax(0, 1fr))", "repeat(3, minmax(0, 1fr))"), gap: pick(10, 14) }}>
        <Card>
          <Stat size={isMobile ? "md" : "lg"} label="Due in the next 30 days" value={fmtDecimal(Math.abs(totalExpenses))} />
        </Card>
        <Card>
          <Stat size={isMobile ? "md" : "lg"} label="Expected in" value={fmtDecimal(totalIncome)} tone="pos" />
        </Card>
        <Card style={isMobile ? { gridColumn: "1 / -1" } : undefined}>
          <Stat
            size={isMobile ? "md" : "lg"}
            label="Balance today"
            value={fmt(data.starting_balance)}
            tone={balanceTone(data.starting_balance, threshold)}
          />
        </Card>
      </div>

      {/* Danger warning banner */}
      {data.danger_detected && (
        <div
          role="status"
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 10,
            padding: "12px 14px",
            borderRadius: "var(--radius-md)",
            background: "var(--neg-soft)",
            color: "var(--neg)",
            fontSize: 13,
            fontWeight: 500,
          }}
        >
          <span style={{ display: "flex", flexShrink: 0, marginTop: 1 }}>
            <Icon name="alert" size={16} />
          </span>
          <span>
            Cash flow warning: balance drops to {fmt(data.lowest_projected_balance)} on{" "}
            {new Date(data.lowest_balance_date + "T00:00:00").toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
            })}
          </span>
        </div>
      )}

      {/* Payment rows */}
      <Card>
        <SectionHeader
          icon="bill"
          title="Next 30 days"
          subtitle={`${rows.length} expected payment${rows.length === 1 ? "" : "s"}`}
        />
        <div>
          {/* Today marker */}
          <ListRow
            leading={<Avatar icon="calendar" tone="accent" />}
            title="Today"
            subtitle="Starting balance"
            value={fmt(data.starting_balance)}
            valueColor={balanceColor(data.starting_balance, threshold)}
          />
          {rows.map((u, i) => (
            <ListRow
              key={`${u.name}-${u.expected_date}-${i}`}
              leading={<DateTile dateStr={u.expected_date} />}
              title={u.name}
              subtitle={
                <span style={{ display: "inline-flex", alignItems: "center", flexWrap: "wrap", gap: "4px 8px" }}>
                  <span>{formatDateLabel(u.expected_date, u.days_until)}</span>
                  <CategoryPill category={u.category} />
                </span>
              }
              value={`${u.is_income ? "+" : "−"}${fmtDecimal(Math.abs(u.amount))}`}
              valueColor={u.is_income ? "var(--pos)" : "var(--text)"}
              valueSub={
                u.projected_balance !== undefined ? (
                  <span style={{ color: balanceColor(u.projected_balance, threshold) }}>Bal {fmt(u.projected_balance)}</span>
                ) : (
                  "—"
                )
              }
              trailing={<HideRecurringButton name={u.name} normalizedName={u.normalized_name} />}
              divider={i < rows.length - 1}
            />
          ))}
        </div>
      </Card>
    </div>
  );
}

// ── Trends tab ────────────────────────────────────────────────────

const INSIGHT_ICON: Record<string, { icon: IconName; tone: Tone }> = {
  "▲": { icon: "alert", tone: "neg" },
  "▼": { icon: "check", tone: "pos" },
  "→": { icon: "trend", tone: "info" },
};

function TrendsTab() {
  const [period, setPeriod] = useState(6);
  const trends = useSpendingTrends(period);
  const { isMobile, m: pick } = useResponsive();

  const data = trends.data;
  const months = data?.months ?? [];
  const allCats = data?.all_categories ?? [];

  // Generate insights
  const insights = useMemo(() => {
    if (!months || months.length < 2) return [];
    const result: { icon: string; text: string; color: string }[] = [];
    const last = months[months.length - 1];
    const prev = months[months.length - 2];

    // Category averages
    const catAvg: Record<string, number> = {};
    const catValues: Record<string, number[]> = {};
    for (const cat of allCats) {
      const vals = months.map((m) => m.by_category[cat] || 0);
      catAvg[cat] = vals.reduce((a, b) => a + b, 0) / vals.length;
      catValues[cat] = vals;
    }

    // Biggest spike last month vs average
    let biggestSpikeCat = "";
    let biggestSpikePct = 0;
    for (const cat of allCats) {
      const lastVal = last.by_category[cat] || 0;
      const avg = catAvg[cat];
      if (avg > 0 && lastVal > avg) {
        const pct = ((lastVal - avg) / avg) * 100;
        if (pct > biggestSpikePct) {
          biggestSpikePct = pct;
          biggestSpikeCat = cat;
        }
      }
    }
    if (biggestSpikeCat && biggestSpikePct > 20) {
      result.push({
        icon: "▲",
        text: `${sentence(biggestSpikeCat)} up ${Math.round(biggestSpikePct)}% in ${titleCase(last.month_short)} vs average`,
        color: "var(--neg)",
      });
    }

    // Biggest drop
    let biggestDropCat = "";
    let biggestDropPct = 0;
    for (const cat of allCats) {
      const lastVal = last.by_category[cat] || 0;
      const avg = catAvg[cat];
      if (avg > 0 && lastVal < avg) {
        const pct = ((avg - lastVal) / avg) * 100;
        if (pct > biggestDropPct) {
          biggestDropPct = pct;
          biggestDropCat = cat;
        }
      }
    }
    if (biggestDropCat && biggestDropPct > 20) {
      result.push({
        icon: "▼",
        text: `${sentence(biggestDropCat)} down ${Math.round(biggestDropPct)}% in ${titleCase(last.month_short)} — best in ${months.length} months`,
        color: "var(--pos)",
      });
    }

    // Most consistent category (lowest coefficient of variation)
    let mostConsistent = "";
    let lowestCV = Infinity;
    for (const cat of allCats) {
      const vals = catValues[cat];
      const avg = catAvg[cat];
      if (avg < 50) continue; // skip tiny categories
      const variance = vals.reduce((s, v) => s + (v - avg) ** 2, 0) / vals.length;
      const cv = Math.sqrt(variance) / avg;
      if (cv < lowestCV) {
        lowestCV = cv;
        mostConsistent = cat;
      }
    }
    if (mostConsistent && lowestCV < 0.4) {
      const vals = catValues[mostConsistent];
      const min = Math.round(Math.min(...vals));
      const max = Math.round(Math.max(...vals));
      result.push({
        icon: "→",
        text: `${sentence(mostConsistent)} consistent — ${fmt(min)} to ${fmt(max)} every month`,
        color: "var(--text)",
      });
    }

    // Overall spending trend
    if (last.total_spending < prev.total_spending) {
      const drop = Math.round(((prev.total_spending - last.total_spending) / prev.total_spending) * 100);
      if (drop > 5) {
        result.push({
          icon: "▼",
          text: `Total spending down ${drop}% month-over-month`,
          color: "var(--pos)",
        });
      }
    }

    return result.slice(0, 4);
  }, [months, allCats]);

  const periodPicker = (
    <Segmented
      options={[3, 6, 12].map((p) => ({ value: String(p), label: `${p} months` }))}
      value={String(period)}
      onChange={(v) => setPeriod(Number(v))}
    />
  );

  const header = (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: pick("flex-start", "center"), gap: 10, flexDirection: pick("column", "row") }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ fontSize: 17, fontWeight: 600 }}>Spending trends</span>
        {data?.period && <span style={{ fontSize: 13, color: "var(--muted)" }}>{titleCase(data.period)}</span>}
      </div>
      {periodPicker}
    </div>
  );

  if (trends.isLoading) return <StateNote>Loading spending trends…</StateNote>;
  if (trends.isError) return <StateNote tone="neg">Couldn’t load trends.</StateNote>;

  if (months.length < 2) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {header}
        <Card>
          <EmptyState icon="trend" title="Not enough data yet" body="Trends need at least 2 months of transactions." />
        </Card>
      </div>
    );
  }

  const tableRow = (cols: string): CSSProperties => ({
    display: "grid",
    gridTemplateColumns: cols,
    gap: 8,
    alignItems: "center",
    padding: "10px 0",
    borderBottom: "1px solid var(--border)",
    fontSize: 13,
    whiteSpace: "nowrap",
  });

  const overviewCols = `110px repeat(${months.length}, minmax(0, 1fr))`;
  const catCols = pick(`120px repeat(${months.length}, minmax(0, 1fr)) 72px`, `150px repeat(${months.length}, minmax(0, 1fr)) 84px`);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: pick(16, 18) }}>
      {header}

      {/* Monthly overview */}
      <Card>
        <SectionHeader title="Monthly overview" />
        {isMobile ? (
          /* Mobile: one row per month (month / income / spent / net) */
          <div>
            <div style={{ ...tableRow("44px repeat(3, minmax(0, 1fr))"), padding: "0 0 8px" }}>
              <span style={thStyle}>Month</span>
              <span style={{ ...thStyle, textAlign: "right" }}>Income</span>
              <span style={{ ...thStyle, textAlign: "right" }}>Spent</span>
              <span style={{ ...thStyle, textAlign: "right" }}>Net</span>
            </div>
            {months.map((mo, i) => (
              <div key={mo.month} style={{ ...tableRow("44px repeat(3, minmax(0, 1fr))"), borderBottom: i < months.length - 1 ? "1px solid var(--border)" : "none" }}>
                <span style={{ color: "var(--muted)", fontWeight: 500 }}>{titleCase(mo.month_short)}</span>
                <span style={{ color: "var(--pos)", textAlign: "right", fontWeight: 500 }}>{fmt(mo.total_income)}</span>
                <span style={{ textAlign: "right" }}>{fmt(mo.total_spending)}</span>
                <span style={{ color: mo.net >= 0 ? "var(--pos)" : "var(--neg)", textAlign: "right", fontWeight: 600 }}>{signed(mo.net)}</span>
              </div>
            ))}
          </div>
        ) : (
          <div>
            <div style={{ ...tableRow(overviewCols), padding: "0 0 8px" }}>
              <span />
              {months.map((m) => (
                <span key={m.month} style={{ ...thStyle, textAlign: "right" }}>{titleCase(m.month_short)}</span>
              ))}
            </div>
            <div style={tableRow(overviewCols)}>
              <span style={{ color: "var(--muted)", fontWeight: 500 }}>Income</span>
              {months.map((m) => (
                <span key={m.month} style={{ color: "var(--pos)", textAlign: "right", fontWeight: 500 }}>{fmt(m.total_income)}</span>
              ))}
            </div>
            <div style={tableRow(overviewCols)}>
              <span style={{ color: "var(--muted)", fontWeight: 500 }}>Spent</span>
              {months.map((m) => (
                <span key={m.month} style={{ textAlign: "right" }}>{fmt(m.total_spending)}</span>
              ))}
            </div>
            <div style={{ ...tableRow(overviewCols), borderBottom: "none" }}>
              <span style={{ color: "var(--muted)", fontWeight: 500 }}>Net</span>
              {months.map((m) => (
                <span key={m.month} style={{ color: m.net >= 0 ? "var(--pos)" : "var(--neg)", textAlign: "right", fontWeight: 600 }}>
                  {signed(m.net)}
                </span>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Grouped bar chart */}
      <Card>
        <SectionHeader title="Income vs spending" />
        <ResponsiveContainer width="100%" height={pick(200, 240)}>
          <BarChart data={months.map((m) => ({ ...m, month_short: titleCase(m.month_short) }))} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barGap={4}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="month_short" tick={axisTick} axisLine={false} tickLine={false} />
            <YAxis tick={axisTick} axisLine={false} tickLine={false} width={44} tickFormatter={(v: number) => `$${(v / 1000).toFixed(0)}K`} />
            <Tooltip
              cursor={{ fill: "var(--surface-2)" }}
              contentStyle={tooltipStyle}
              labelStyle={{ color: "var(--muted)", marginBottom: 4 }}
              formatter={(value: number, name: string) => [`$${value.toLocaleString()}`, name]}
            />
            <Legend wrapperStyle={{ fontSize: 12, color: "var(--muted)", paddingTop: 4 }} iconType="circle" iconSize={8} />
            <Bar dataKey="total_income" fill="var(--pos)" name="Income" radius={[6, 6, 0, 0]} maxBarSize={24} />
            <Bar dataKey="total_spending" fill="var(--neg)" name="Spending" radius={[6, 6, 0, 0]} maxBarSize={24} />
          </BarChart>
        </ResponsiveContainer>
      </Card>

      {/* Category breakdown table */}
      <Card>
        <SectionHeader title="Category breakdown" subtitle={isMobile ? "Swipe sideways for more months" : undefined} />
        {/* On mobile the table scrolls sideways inside its own box */}
        <div style={isMobile ? { overflowX: "auto", margin: "0 -16px", padding: "0 16px" } : undefined}>
          <div style={isMobile ? { minWidth: `${120 + months.length * 66 + 72}px` } : undefined}>
            <div style={{ ...tableRow(catCols), padding: "0 0 8px" }}>
              <span style={thStyle}>Category</span>
              {months.map((m) => (
                <span key={m.month} style={{ ...thStyle, textAlign: "right" }}>{titleCase(m.month_short)}</span>
              ))}
              <span style={{ ...thStyle, textAlign: "right" }}>Avg</span>
            </div>

            {/* Category rows — priority order. The trends endpoint returns the
                app's own taxonomy (see lib/categories), not Plaid-style names. */}
            {(() => {
              const EXCLUDED_CATEGORIES = ["INCOME", "TRANSFER", "PEOPLE", "FEES"];
              const PRIORITY_CATEGORIES = CATEGORIES.filter(
                (c) => c !== "OTHER" && !EXCLUDED_CATEGORIES.includes(c)
              );

              const catTotal = (cat: string) =>
                months.reduce((s, m) => s + (m.by_category[cat] || 0), 0);

              // Priority cats that have data
              const priorityRows = PRIORITY_CATEGORIES.filter((cat) => catTotal(cat) > 0);

              // "Other" = everything not in priority or excluded, with spend > 0
              const otherCats = allCats.filter(
                (cat) =>
                  !PRIORITY_CATEGORIES.includes(cat) &&
                  !EXCLUDED_CATEGORIES.includes(cat) &&
                  catTotal(cat) > 0
              );

              const renderRow = (label: string, getCatValues: (m: TrendMonth) => number, muted = false) => {
                const values = months.map(getCatValues);
                const avg = values.reduce((a, b) => a + b, 0) / values.length;
                if (avg === 0 && values.every((v) => v === 0)) return null;
                return (
                  <div key={label} style={{ ...tableRow(catCols), opacity: muted ? 0.7 : 1 }}>
                    <span style={{ minWidth: 0 }}>
                      <CategoryPill category={label} />
                    </span>
                    {values.map((v, i) => (
                      <span key={i} style={{ textAlign: "right", color: v === 0 ? "var(--faint)" : "var(--muted)" }}>
                        {v === 0 ? "—" : fmt(v)}
                      </span>
                    ))}
                    <span style={{ textAlign: "right", color: "var(--text)", fontWeight: 600 }}>{fmt(avg)}</span>
                  </div>
                );
              };

              return (
                <>
                  {priorityRows.map((cat) => renderRow(cat, (m) => m.by_category[cat] || 0))}
                  {otherCats.length > 0 &&
                    renderRow(
                      "OTHER",
                      (m) => otherCats.reduce((s, c) => s + (m.by_category[c] || 0), 0),
                      true
                    )}
                </>
              );
            })()}
          </div>
        </div>
      </Card>

      {/* Insights */}
      {insights.length > 0 && (
        <Card>
          <SectionHeader icon="spark" title="Insights" />
          <div>
            {insights.map((ins, i) => {
              const meta = INSIGHT_ICON[ins.icon] ?? { icon: "trend" as IconName, tone: "neutral" as Tone };
              return (
                <ListRow
                  key={i}
                  leading={<Avatar icon={meta.icon} tone={meta.tone} size={34} />}
                  title={<span style={{ color: ins.color }}>{ins.text}</span>}
                  divider={i < insights.length - 1}
                />
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}

// ── Monthly P&L tab ───────────────────────────────────────────────

function MonthlyPL() {
  const calendar = useCalendar();
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [expandedMonth, setExpandedMonth] = useState<{ year: number; month: number } | null>(null);
  const { isMobile, m: pick } = useResponsive();
  const detailRef = useRef<HTMLDivElement>(null);

  // On phones the breakdown renders below all twelve tiles; bring it into view.
  useEffect(() => {
    if (isMobile && expandedMonth) {
      detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [isMobile, expandedMonth]);

  const months = calendar.data?.months ?? [];
  const years = [...new Set(months.map((m) => m.year))].sort((a, b) => b - a);
  // Default to the latest year that actually has data
  const effectiveYear = selectedYear ?? years[0] ?? new Date().getFullYear();
  const yearMonths = months.filter((m) => m.year === effectiveYear);

  const yearIncome = yearMonths.reduce((s, m) => s + m.total_income, 0);
  const yearSpending = yearMonths.reduce((s, m) => s + m.total_spending, 0);
  const yearNet = yearIncome - yearSpending;
  const yearTxCount = yearMonths.reduce((s, m) => s + m.transaction_count, 0);

  if (calendar.isLoading) return <StateNote>Loading calendar data…</StateNote>;
  if (calendar.isError) return <StateNote tone="neg">Couldn’t load calendar data.</StateNote>;

  if (months.length === 0) {
    return (
      <Card>
        <EmptyState icon="calendar" title="No transaction data" body="Connect an account to view your monthly P&L." />
      </Card>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: pick(16, 18) }}>
      {/* Year switcher */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <Segmented
          options={years.map((y) => ({ value: String(y), label: String(y) }))}
          value={String(effectiveYear)}
          onChange={(v) => {
            setSelectedYear(Number(v));
            setExpandedMonth(null);
          }}
        />
        <span style={{ fontSize: 13, color: "var(--muted)" }}>
          {yearTxCount.toLocaleString()} transactions
        </span>
      </div>

      {/* Year summary */}
      <Card>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: pick(8, 14) }}>
          {isMobile ? (
            <>
              <StatTile label="Income" value={fmt(yearIncome)} tone="pos" />
              <StatTile label="Spending" value={fmt(yearSpending)} />
              <StatTile label="Net" value={signed(yearNet)} tone={yearNet >= 0 ? "pos" : "neg"} />
            </>
          ) : (
            <>
              <Stat size="lg" label={`${effectiveYear} income`} value={fmt(yearIncome)} tone="pos" />
              <Stat size="lg" label={`${effectiveYear} spending`} value={fmt(yearSpending)} />
              <Stat size="lg" label={`${effectiveYear} net`} value={signed(yearNet)} tone={yearNet >= 0 ? "pos" : "neg"} />
            </>
          )}
        </div>
      </Card>

      {/* Month cards grid */}
      <div style={{ display: "grid", gridTemplateColumns: pick("repeat(2, minmax(0, 1fr))", "repeat(4, minmax(0, 1fr))"), gap: pick(10, 14) }}>
        {yearMonths.map((m) => (
          <MonthCard
            key={`${m.year}-${m.month}`}
            month={m}
            isExpanded={expandedMonth?.year === m.year && expandedMonth?.month === m.month}
            onToggle={() =>
              setExpandedMonth(
                expandedMonth?.year === m.year && expandedMonth?.month === m.month
                  ? null
                  : { year: m.year, month: m.month }
              )
            }
          />
        ))}
      </div>

      {/* Expanded detail panel */}
      {expandedMonth && (
        <div ref={detailRef} style={isMobile ? { scrollMarginTop: "8px" } : undefined}>
          <MonthDetail year={expandedMonth.year} month={expandedMonth.month} onClose={() => setExpandedMonth(null)} />
        </div>
      )}
    </div>
  );
}

function MonthCard({
  month: m,
  isExpanded,
  onToggle,
}: {
  month: CalendarMonth;
  isExpanded: boolean;
  onToggle: () => void;
}) {
  const netColor = m.net > 0 ? "var(--pos)" : m.net < 0 ? "var(--neg)" : "var(--text)";
  const { isMobile, m: pick } = useResponsive();
  const total = m.total_income + m.total_spending;

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={isExpanded}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        textAlign: "left",
        color: "var(--text)",
        padding: pick("14px", "16px 18px"),
        cursor: "pointer",
        minWidth: 0,
        borderRadius: isMobile ? 18 : "var(--radius-lg)",
        border: `1px solid ${isExpanded ? "var(--accent)" : "var(--border)"}`,
        background: isExpanded ? "var(--accent-soft)" : "var(--surface)",
        transition: "background 0.15s, border-color 0.15s",
      }}
      onMouseEnter={(e) => {
        if (!isExpanded) e.currentTarget.style.background = "var(--surface-2)";
      }}
      onMouseLeave={(e) => {
        if (!isExpanded) e.currentTarget.style.background = "var(--surface)";
      }}
    >
      {/* Month label */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, width: "100%" }}>
        <span style={{ fontSize: 15, fontWeight: 600, color: isExpanded ? "var(--accent)" : "var(--text)" }}>
          {isMobile ? MONTH_NAMES[m.month - 1] : MONTH_FULL[m.month - 1]}
        </span>
        <span style={{ fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap" }}>{m.transaction_count} tx</span>
      </div>

      {/* Net */}
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>Net</span>
        <span style={{ fontSize: pick(18, 22), fontWeight: 700, letterSpacing: "-0.01em", color: netColor, whiteSpace: "nowrap" }}>
          {signed(m.net)}
        </span>
      </div>

      {/* Income / Spending */}
      <div style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 13, width: "100%" }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
          <span style={{ color: "var(--muted)" }}>Income</span>
          <span style={{ color: "var(--pos)", fontWeight: 600, whiteSpace: "nowrap" }}>{fmt(m.total_income)}</span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
          <span style={{ color: "var(--muted)" }}>Spent</span>
          <span style={{ fontWeight: 600, whiteSpace: "nowrap" }}>{fmt(m.total_spending)}</span>
        </div>
      </div>

      {/* Mini bar: income share vs spending share */}
      <div style={{ width: "100%", height: 6, borderRadius: 999, background: "var(--surface-3)", display: "flex", overflow: "hidden", gap: total > 0 ? 2 : 0 }}>
        {total > 0 && (
          <>
            <div style={{ height: "100%", width: `${(m.total_income / total) * 100}%`, background: "var(--pos)", borderRadius: 999 }} />
            <div style={{ height: "100%", flex: 1, background: "var(--faint)", opacity: 0.6, borderRadius: 999 }} />
          </>
        )}
      </div>
    </button>
  );
}

function DetailSubhead({ children }: { children: ReactNode }) {
  return <span style={{ fontSize: 13, fontWeight: 600, color: "var(--muted)", marginBottom: 4 }}>{children}</span>;
}

function MonthDetail({ year, month, onClose }: { year: number; month: number; onClose: () => void }) {
  const detail = useCalendarMonth(year, month);
  const { isMobile, m: pick } = useResponsive();

  if (detail.isLoading) {
    return (
      <Card>
        <StateNote>Loading {MONTH_FULL[month - 1]} {year} details…</StateNote>
      </Card>
    );
  }

  if (detail.isError || !detail.data) {
    return (
      <Card>
        <StateNote tone="neg">Couldn’t load the month details.</StateNote>
      </Card>
    );
  }

  const d = detail.data;
  const expenseCategories = d.categories.filter((c) => !c.is_income);
  const incomeCategories = d.categories.filter((c) => c.is_income);
  const maxCatAmount = Math.max(...expenseCategories.map((c) => c.amount), 1);

  const closeBtn = (
    <button
      type="button"
      onClick={onClose}
      aria-label="Close breakdown"
      style={{
        width: pick(44, 34),
        height: pick(44, 34),
        borderRadius: 10,
        border: "none",
        background: "var(--surface-2)",
        color: "var(--text)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: "pointer",
        flexShrink: 0,
      }}
    >
      <Icon name="close" size={16} />
    </button>
  );

  const column: CSSProperties = { minWidth: 0, display: "flex", flexDirection: "column", gap: 6 };

  return (
    <Card style={{ gap: 18 }}>
      <SectionHeader
        icon="calendar"
        title={`${titleCase(d.label)} breakdown`}
        subtitle={`${d.transaction_count} transactions`}
        action={closeBtn}
      />

      <div style={{ display: "grid", gridTemplateColumns: pick("minmax(0, 1fr)", "repeat(3, minmax(0, 1fr))"), gap: pick(22, 28) }}>
        {/* Col 1: Category breakdown */}
        <div style={column}>
          <DetailSubhead>Spending by category</DetailSubhead>
          {expenseCategories.length === 0 ? (
            <div style={{ fontSize: 13, color: "var(--muted)", padding: "10px 0" }}>No expenses</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {expenseCategories
                .sort((a, b) => b.amount - a.amount)
                .map((c) => (
                  <div key={c.category} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                      <CategoryPill category={c.category} />
                      <span style={{ fontSize: 14, fontWeight: 600, whiteSpace: "nowrap" }}>{fmtDecimal(c.amount)}</span>
                    </div>
                    <ProgressBar value={c.amount / maxCatAmount} />
                    <span style={{ fontSize: 12, color: "var(--muted)" }}>{c.transaction_count} transactions</span>
                  </div>
                ))}
            </div>
          )}

          {incomeCategories.length > 0 && (
            <>
              <div style={{ height: 8 }} />
              <DetailSubhead>Income by category</DetailSubhead>
              {incomeCategories
                .sort((a, b) => b.amount - a.amount)
                .map((c) => (
                  <div key={c.category} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, minHeight: 32 }}>
                    <CategoryPill category={c.category} />
                    <span style={{ fontSize: 14, fontWeight: 600, color: "var(--pos)", whiteSpace: "nowrap" }}>+{fmtDecimal(c.amount)}</span>
                  </div>
                ))}
            </>
          )}
        </div>

        {/* Col 2: Top expenses */}
        <div style={column}>
          <DetailSubhead>Top expenses</DetailSubhead>
          {d.top_expenses.length === 0 ? (
            <div style={{ fontSize: 13, color: "var(--muted)", padding: "10px 0" }}>None</div>
          ) : (
            <div>
              {d.top_expenses.map((t, i) => (
                <ListRow
                  key={t.id}
                  title={t.name}
                  subtitle={`${fmtShortDate(t.date)} · ${sentence(t.category)}`}
                  value={`−${fmtDecimal(t.amount)}`}
                  divider={i < d.top_expenses.length - 1}
                />
              ))}
            </div>
          )}
        </div>

        {/* Col 3: Top income */}
        <div style={column}>
          <DetailSubhead>Top income</DetailSubhead>
          {d.top_income.length === 0 ? (
            <div style={{ fontSize: 13, color: "var(--muted)", padding: "10px 0" }}>None</div>
          ) : (
            <div>
              {d.top_income.map((t, i) => (
                <ListRow
                  key={t.id}
                  title={t.name}
                  subtitle={`${fmtShortDate(t.date)} · ${sentence(t.category)}`}
                  value={`+${fmtDecimal(t.amount)}`}
                  valueColor="var(--pos)"
                  divider={i < d.top_income.length - 1}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Internal transfers — money moved between own accounts, neither
          income nor spending */}
      {d.transfers && d.transfers.transaction_count > 0 && (
        <div style={{ borderTop: "1px solid var(--border)", paddingTop: 14, display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: isMobile ? "flex-start" : "center", gap: "8px 12px", flexDirection: isMobile ? "column" : "row" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 14, fontWeight: 600 }}>Internal transfers</span>
              <span style={{ fontSize: 12, color: "var(--muted)" }}>Not counted as income or spending</span>
            </div>
            <Badge>
              {d.transfers.transaction_count} transactions · {fmtDecimal(d.transfers.total_moved)} moved
            </Badge>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: pick("minmax(0, 1fr)", "repeat(2, minmax(0, 1fr))"), columnGap: 28 }}>
            {d.transfers.top.map((t) => (
              <ListRow
                key={t.id}
                leading={<Avatar icon={t.direction === "out" ? "send" : "back"} size={34} />}
                title={t.name}
                subtitle={`${fmtShortDate(t.date)} · ${t.direction === "out" ? "Money out" : "Money in"}`}
                value={fmtDecimal(t.amount)}
                valueColor="var(--muted)"
              />
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}
