import { useState, type ReactNode } from "react";
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Account, AccountGroup, NetWorthCurrent, NetWorthMonth, NetWorthMonthly } from "../services/api";
import { relativeTime } from "../hooks/useSyncWatcher";
import { useResponsive } from "../hooks/useIsMobile";
import { Card, SectionHeader, LinkButton, Segmented, StatTile } from "./ui";
import { Icon } from "./icons";

// Home page net worth views: stacked monthly chart, asset/debt composition
// and accounts grouped by type. Groups come from account_group() on the backend.

const fmt = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);

const fmtCompact = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 1,
    notation: "compact",
  }).format(n);

const signed = (n: number, f: (v: number) => string = fmt) => `${n >= 0 ? "+" : "−"}${f(Math.abs(n))}`;

export const GROUPS: Record<AccountGroup, { label: string; color: string; liability: boolean }> = {
  cash: { label: "Cash", color: "var(--info)", liability: false },
  investments: { label: "Investments", color: "var(--violet)", liability: false },
  property: { label: "Property", color: "var(--pos)", liability: false },
  credit: { label: "Credit cards", color: "var(--neg)", liability: true },
  loans: { label: "Loans", color: "var(--warn)", liability: true },
};
const ASSET_GROUPS: AccountGroup[] = ["cash", "investments", "property"];
const LIABILITY_GROUPS: AccountGroup[] = ["credit", "loans"];
const GROUP_ORDER: AccountGroup[] = [...ASSET_GROUPS, ...LIABILITY_GROUPS];

/** Accounts plus owned assets (property, land…) as one list of rows. Assets get
 *  negative ids so React keys never collide with account ids. */
function netWorthRows(current: NetWorthCurrent): Account[] {
  const properties: Account[] = (current.breakdown.properties ?? []).map((p) => ({
    account_id: -p.asset_id,
    name: p.name,
    type: p.type,
    balance: p.balance,
    source: "asset",
    last_updated: p.last_updated,
    group: "property",
  }));
  return [...current.breakdown.assets, ...properties, ...current.breakdown.liabilities];
}

const shortDate = (ymd: string) =>
  new Date(`${ymd.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", { month: "short", year: "numeric" });

const monthLabel = (ym: string, withYear = false) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-US", withYear ? { month: "short", year: "numeric" } : { month: "short" });
};

/** Change over the current month; early on (nothing moved yet) the previous month instead. */
function monthChange(monthly: NetWorthMonthly | undefined, key: keyof NetWorthMonth) {
  const ms = monthly?.months ?? [];
  const n = ms.length;
  if (n < 2) return null;
  const at = (i: number) => ms[i][key] as number;
  const thisMonth = at(n - 1) - at(n - 2);
  if (Math.abs(thisMonth) < 0.5 && n >= 3) {
    return { value: at(n - 2) - at(n - 3), base: at(n - 3), label: `in ${monthLabel(ms[n - 2].month)}` };
  }
  return { value: thisMonth, base: at(n - 2), label: "this month" };
}

function ChangeText({ value, invert, suffix }: { value: number | null; invert?: boolean; suffix?: string }) {
  if (value === null) return null;
  // For debt, going down is the good direction.
  const good = invert ? value <= 0 : value >= 0;
  const flat = Math.abs(value) < 0.5;
  return (
    <span style={{ fontSize: 12, fontWeight: 500, color: flat ? "var(--muted)" : good ? "var(--pos)" : "var(--neg)", whiteSpace: "nowrap" }}>
      {flat ? "No change" : signed(value)}
      {suffix && <span style={{ color: "var(--muted)", fontWeight: 400 }}> {suffix}</span>}
    </span>
  );
}

// ── Net worth hero + stacked chart ─────────────────────────────────

type Range = "3m" | "6m" | "1y" | "all";
const RANGE_MONTHS: Record<Range, number> = { "3m": 3, "6m": 6, "1y": 12, all: Infinity };

export function NetWorthHeroCard({
  current,
  monthly,
  loading,
  error,
  cashFlow,
}: {
  current: NetWorthCurrent | undefined;
  monthly: NetWorthMonthly | undefined;
  loading: boolean;
  error: boolean;
  cashFlow: { value: number | null; loading: boolean; error: boolean };
}) {
  const { isMobile, m } = useResponsive();
  const [range, setRange] = useState<Range>("6m");
  const months = monthly?.months ?? [];
  const shown = months.slice(-Math.min(months.length, RANGE_MONTHS[range]));
  const nwChange = monthChange(monthly, "net_worth");
  const change = nwChange?.value ?? null;
  const pct = nwChange && nwChange.base ? (nwChange.value / Math.abs(nwChange.base)) * 100 : null;
  const changeLabel = nwChange?.label ?? "";

  // Debt groups plot below zero.
  const data = shown.map((p) => ({
    label: monthLabel(p.month),
    fullLabel: `${monthLabel(p.month, true)}${p.is_current ? " (so far)" : ""}`,
    cash: p.cash,
    investments: p.investments,
    property: p.property ?? 0,
    credit: -p.credit,
    loans: -p.loans,
    net_worth: p.net_worth,
    estimated: p.estimated,
  }));

  const value = loading ? "…" : current ? fmt(current.net_worth) : "—";
  // Property only appears once something is owned.
  const chartGroups = GROUP_ORDER.filter((g) => g !== "property" || data.some((d) => d.property));

  return (
    <Card padding={m(18, 24)} style={{ gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
          <span style={{ fontSize: 13, color: "var(--muted)", fontWeight: 600, letterSpacing: "0.04em", textTransform: "uppercase" }}>
            Net worth
          </span>
          {error ? (
            <span style={{ color: "var(--neg)", fontSize: 14 }}>Couldn&apos;t load net worth</span>
          ) : (
            <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
              <span style={{ fontSize: m(40, 44), fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.05, whiteSpace: "nowrap" }}>
                {value}
              </span>
              {change !== null && (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 14, fontWeight: 600, color: change >= 0 ? "var(--pos)" : "var(--neg)", whiteSpace: "nowrap" }}>
                  <Icon name="trend" size={14} style={{ transform: change < 0 ? "scaleY(-1)" : undefined }} />
                  {signed(change)}
                  {pct !== null && ` (${Math.abs(pct).toFixed(1)}%)`}
                  <span style={{ color: "var(--muted)", fontWeight: 400 }}>{changeLabel}</span>
                </span>
              )}
            </div>
          )}
        </div>
        {months.length > 3 && (
          <Segmented<Range>
            value={range}
            onChange={setRange}
            options={[
              { value: "3m", label: "3M" },
              { value: "6m", label: "6M" },
              { value: "1y", label: "1Y" },
              { value: "all", label: "All" },
            ]}
          />
        )}
      </div>

      {data.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <ResponsiveContainer width="100%" height={m(190, 240)}>
            <ComposedChart data={data} stackOffset="sign" margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis dataKey="label" tick={{ fill: "var(--muted)", fontSize: 12 }} axisLine={false} tickLine={false} />
              <YAxis
                tick={{ fill: "var(--muted)", fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v: number) => fmtCompact(v)}
                width={m(58, 62)}
              />
              <ReferenceLine y={0} stroke="var(--border-strong)" />
              <Tooltip cursor={{ fill: "var(--surface-2)" }} content={<ChartTooltip />} />
              {chartGroups.map((g) => (
                <Bar
                  key={g}
                  dataKey={g}
                  stackId="nw"
                  fill={GROUPS[g].color}
                  maxBarSize={isMobile ? 34 : 44}
                  isAnimationActive={false}
                />
              ))}
              <Line
                type="monotone"
                dataKey="net_worth"
                stroke="var(--text)"
                strokeWidth={2}
                dot={{ r: 3, fill: "var(--text)", strokeWidth: 0 }}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", fontSize: 12, color: "var(--muted)" }}>
            {chartGroups.map((g) => (
              <LegendDot key={g} color={GROUPS[g].color}>
                {GROUPS[g].label}
              </LegendDot>
            ))}
            <LegendDot color="var(--text)" line>
              Net worth
            </LegendDot>
          </div>
          {months.some((p) => p.estimated) && (
            <span style={{ fontSize: 12, color: "var(--faint)" }}>
              Past months are estimated from your transactions. Investments are tracked from{" "}
              {monthly?.investments_tracked_from ? monthLabel(monthly.investments_tracked_from.slice(0, 7), true) : "now"}.
            </span>
          )}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
        <StatTile label="Assets" value={loading ? "…" : current ? fmtCompact(current.total_assets) : "—"} style={{ overflow: "hidden" }} />
        <StatTile
          label="Liabilities"
          tone="neg"
          value={loading ? "…" : current ? fmtCompact(current.total_liabilities) : "—"}
          style={{ overflow: "hidden" }}
        />
        <StatTile
          label="Cash flow"
          tone={cashFlow.value !== null && cashFlow.value > 0 ? "pos" : undefined}
          value={cashFlow.error ? "Error" : cashFlow.loading ? "…" : cashFlow.value !== null ? signed(cashFlow.value, fmtCompact) : "—"}
          sub="This month"
          style={{ overflow: "hidden" }}
        />
      </div>
    </Card>
  );
}

function LegendDot({ color, line, children }: { color: string; line?: boolean; children: ReactNode }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}>
      <span style={{ width: line ? 14 : 9, height: line ? 2 : 9, borderRadius: line ? 1 : 3, background: color }} />
      {children}
    </span>
  );
}

type TooltipRow = { label: string; fullLabel: string; net_worth: number; estimated: boolean } & Record<AccountGroup, number>;

function ChartTooltip({ active, payload }: { active?: boolean; payload?: { payload: TooltipRow }[] }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 12,
        boxShadow: "var(--shadow-pop)",
        padding: "10px 12px",
        fontSize: 12,
        minWidth: 180,
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <span style={{ color: "var(--muted)" }}>
        {p.fullLabel}
        {p.estimated && " · estimated"}
      </span>
      <Row label="Net worth" value={fmt(p.net_worth)} bold />
      {GROUP_ORDER.map((g) =>
        p[g] !== 0 ? <Row key={g} label={GROUPS[g].label} value={fmt(Math.abs(p[g]))} color={GROUPS[g].color} /> : null,
      )}
    </div>
  );
}

function Row({ label, value, color, bold }: { label: string; value: string; color?: string; bold?: boolean }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--text)" }}>
        {color && <span style={{ width: 8, height: 8, borderRadius: 2, background: color }} />}
        {label}
      </span>
      <span style={{ fontWeight: bold ? 700 : 500 }}>{value}</span>
    </div>
  );
}

// ── Composition: what assets and debt are made of ──────────────────

function groupTotals(current: NetWorthCurrent | undefined) {
  const totals: Record<AccountGroup, number> = { cash: 0, investments: 0, property: 0, credit: 0, loans: 0 };
  if (!current) return totals;
  for (const a of netWorthRows(current)) {
    if (a.group) totals[a.group] += Math.abs(a.balance);
  }
  return totals;
}

export function CompositionCard({ current, loading }: { current: NetWorthCurrent | undefined; loading: boolean }) {
  const totals = groupTotals(current);
  return (
    <Card style={{ gap: 18 }}>
      <SectionHeader title="Summary" subtitle="What your net worth is made of" />
      {loading || !current ? (
        <div style={{ padding: "20px 0", color: "var(--muted)", fontSize: 13, textAlign: "center" }}>Loading…</div>
      ) : (
        <>
          <SplitSection title="Assets" total={current.total_assets} groups={ASSET_GROUPS} totals={totals} />
          <SplitSection title="Liabilities" total={current.total_liabilities} groups={LIABILITY_GROUPS} totals={totals} />
        </>
      )}
    </Card>
  );
}

function SplitSection({
  title,
  total,
  groups,
  totals,
}: {
  title: string;
  total: number;
  groups: AccountGroup[];
  totals: Record<AccountGroup, number>;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
        <span style={{ fontSize: 15, fontWeight: 600 }}>{title}</span>
        <span style={{ fontSize: 15, fontWeight: 600, color: "var(--muted)" }}>{fmt(total)}</span>
      </div>
      <div style={{ display: "flex", gap: 4, height: 10 }}>
        {total > 0 ? (
          groups.map((g) =>
            totals[g] > 0 ? (
              <span
                key={g}
                title={`${GROUPS[g].label} ${fmt(totals[g])}`}
                // Tiny slices keep a sliver so they stay visible.
                style={{ flex: `${Math.max(totals[g] / total, 0.015)} 1 0`, background: GROUPS[g].color, borderRadius: 999 }}
              />
            ) : null,
          )
        ) : (
          <span style={{ flex: 1, background: "var(--surface-2)", borderRadius: 999 }} />
        )}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {groups.filter((g) => g !== "property" || totals[g] > 0).map((g) => (
          <div key={g} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, fontSize: 14 }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <span style={{ width: 8, height: 8, borderRadius: 999, background: GROUPS[g].color }} />
              {GROUPS[g].label}
            </span>
            <span style={{ display: "inline-flex", gap: 10, alignItems: "baseline" }}>
              <span style={{ color: "var(--muted)", fontSize: 13 }}>{fmt(totals[g])}</span>
              <span style={{ fontWeight: 600, minWidth: 40, textAlign: "right" }}>
                {total > 0 ? `${Math.round((totals[g] / total) * 100)}%` : "—"}
              </span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Accounts grouped by type ───────────────────────────────────────

export function GroupedAccountsCard({
  current,
  monthly,
  loading,
  error,
  onSeeAll,
}: {
  current: NetWorthCurrent | undefined;
  monthly: NetWorthMonthly | undefined;
  loading: boolean;
  error: boolean;
  onSeeAll: () => void;
}) {
  const { isMobile } = useResponsive();
  // Phones start collapsed so the page stays short; subtotals still show.
  const [open, setOpen] = useState<Record<AccountGroup, boolean>>(() => ({
    cash: !isMobile,
    investments: false,
    property: !isMobile,
    credit: !isMobile,
    loans: false,
  }));
  const accounts = current ? netWorthRows(current) : [];
  const count = current ? current.breakdown.assets.length + current.breakdown.liabilities.length : 0;

  return (
    <Card style={{ gap: 8 }}>
      <SectionHeader
        title="Accounts"
        subtitle={current ? `${count} linked` : undefined}
        action={<LinkButton onClick={onSeeAll}>See all</LinkButton>}
      />
      {loading ? (
        <div style={{ padding: "20px 0", color: "var(--muted)", fontSize: 13, textAlign: "center" }}>Loading accounts…</div>
      ) : error ? (
        <div style={{ padding: "20px 0", color: "var(--neg)", fontSize: 13, textAlign: "center" }}>Couldn&apos;t load accounts</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {GROUP_ORDER.map((g) => {
            const list = accounts.filter((a) => a.group === g).sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));
            if (list.length === 0) return null;
            return (
              <AccountGroupSection
                key={g}
                group={g}
                accounts={list}
                change={monthChange(monthly, g)}
                open={open[g]}
                onToggle={() => setOpen((o) => ({ ...o, [g]: !o[g] }))}
              />
            );
          })}
        </div>
      )}
    </Card>
  );
}

function AccountGroupSection({
  group,
  accounts,
  change,
  open,
  onToggle,
}: {
  group: AccountGroup;
  accounts: Account[];
  change: ReturnType<typeof monthChange>;
  open: boolean;
  onToggle: () => void;
}) {
  const { isMobile } = useResponsive();
  const meta = GROUPS[group];
  const total = accounts.reduce((s, a) => s + Math.abs(a.balance), 0);
  const withBalance = accounts.filter((a) => Math.abs(a.balance) >= 0.5);
  const empty = accounts.length - withBalance.length;

  return (
    <div style={{ borderRadius: "var(--radius-md)", background: "var(--surface-2)", overflow: "hidden" }}>
      <button
        onClick={onToggle}
        aria-expanded={open}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          width: "100%",
          minHeight: isMobile ? 56 : 50,
          padding: "8px 12px",
          border: "none",
          background: "transparent",
          color: "inherit",
          textAlign: "left",
          cursor: "pointer",
        }}
      >
        <Icon
          name="chevron"
          size={14}
          style={{ color: "var(--muted)", transform: open ? "rotate(90deg)" : undefined, transition: "transform 0.15s", flexShrink: 0 }}
        />
        <span style={{ width: 8, height: 8, borderRadius: 999, background: meta.color, flexShrink: 0 }} />
        <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 1 }}>
          <span style={{ fontSize: 14, fontWeight: 600 }}>{meta.label}</span>
          <ChangeText value={change?.value ?? null} invert={meta.liability} suffix={change?.label} />
        </span>
        <span style={{ fontSize: 15, fontWeight: 600, whiteSpace: "nowrap", color: meta.liability ? "var(--neg)" : "var(--text)" }}>
          {fmt(total)}
        </span>
      </button>
      {open && (
        <div style={{ padding: "0 12px 6px 36px" }}>
          {withBalance.map((a, i) => (
            <div
              key={a.account_id}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                padding: "9px 0",
                borderTop: i === 0 ? "1px solid var(--border)" : undefined,
                borderBottom: i < withBalance.length - 1 || empty > 0 ? "1px solid var(--border)" : undefined,
              }}
            >
              <span style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 1 }}>
                <span style={{ fontSize: 14, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.name}</span>
                <span style={{ fontSize: 12, color: "var(--muted)" }}>{accountMeta(a)}</span>
              </span>
              <span style={{ fontSize: 14, fontWeight: 600, whiteSpace: "nowrap" }}>{fmt(Math.abs(a.balance))}</span>
            </div>
          ))}
          {empty > 0 && (
            <div style={{ padding: "9px 0", fontSize: 12, color: "var(--muted)", borderTop: withBalance.length === 0 ? "1px solid var(--border)" : undefined }}>
              +{empty} {empty === 1 ? "account" : "accounts"} at $0
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function accountMeta(a: Account) {
  if (a.source === "asset") return a.last_updated ? `Valued ${shortDate(a.last_updated)}` : "Asset";
  if (a.source === "manual") return "Manual";
  if (a.last_synced) {
    const r = relativeTime(a.last_synced).toLowerCase();
    return r === "just now" ? "Synced just now" : `Synced ${r}`;
  }
  return "Linked";
}
