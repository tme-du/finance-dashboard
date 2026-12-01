import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  CartesianGrid,
  ResponsiveContainer,
} from "recharts";
import type { ReactNode } from "react";
import { useBusinessSummary, useBusinessContractors, useBusinessPnl } from "../hooks/useBusiness";
import { fmtCurrency } from "../lib/format";
import type { BusinessContractor } from "../services/api";
import { useResponsive } from "../hooks/useIsMobile";
import { Page, PageHeader, Card, SectionHeader, Stat, StatTile, ListRow, Avatar, Badge, EmptyState, type Tone } from "../components/ui";
import { Icon } from "../components/icons";

// Business summary/contractor figures arrive in CENTS; /business/pnl is dollars.
const fromCents = (cents: number) => cents / 100;

const NEEDS_1099_THRESHOLD = 2000; // $2,000 — 1099-NEC threshold for payments made in 2026 and later (was $600)
const THRESHOLD_LABEL = `$${NEEDS_1099_THRESHOLD.toLocaleString("en-US")}`;
const NEAR_1099_RATIO = 0.75; // warn once a contractor is within 25% of the threshold

function monthLabel(month: string): string {
  // "2026-03" → "Mar"
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return month;
  return new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "short" });
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

// ── Shared bits ────────────────────────────────────────────────────

function SectionLoading({ label }: { label: string }) {
  return <div style={{ padding: "20px 0", color: "var(--muted)", fontSize: 13, textAlign: "center" }}>Loading {label}…</div>;
}

function SectionError({ label }: { label: string }) {
  return <div style={{ padding: "20px 0", color: "var(--neg)", fontSize: 13, textAlign: "center" }}>Couldn’t load {label}.</div>;
}

function EmptyNote({ children }: { children: ReactNode }) {
  return <div style={{ padding: "20px 12px", color: "var(--muted)", fontSize: 13, textAlign: "center", lineHeight: 1.6 }}>{children}</div>;
}

function SubHeading({ children }: { children: ReactNode }) {
  return <div style={{ fontSize: 13, fontWeight: 600, color: "var(--muted)", marginTop: 4 }}>{children}</div>;
}

const tooltipStyle: React.CSSProperties = {
  backgroundColor: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: 12,
  fontSize: 12,
  color: "var(--text)",
  boxShadow: "var(--shadow-pop)",
};
const tooltipLabelStyle: React.CSSProperties = { color: "var(--muted)", marginBottom: 4 };
const axisTick = { fill: "var(--muted)", fontSize: 12 };
const legendStyle: React.CSSProperties = { fontSize: 12, color: "var(--muted)", paddingTop: 4 };

const statusRow = (tone: Tone) => <Avatar icon={tone === "neg" ? "close" : tone === "pos" ? "check" : "alert"} tone={tone} size={34} />;

// ── Main Page ──────────────────────────────────────────────────────

export default function Business() {
  const summary = useBusinessSummary();
  const contractors = useBusinessContractors();
  const pnl = useBusinessPnl();
  const { isMobile, m } = useResponsive();

  const s = summary.data;
  const p = pnl.data;

  const businessCash = p?.accounts.reduce((sum, a) => sum + a.balance, 0) ?? 0;

  const revenueChartData = (s?.revenue_by_month ?? []).slice(-6).map((m) => ({
    month: monthLabel(m.month),
    membership: fromCents(m.membership_cents),
    one_off: fromCents(m.one_off_cents),
  }));

  const pnlChartData = (p?.monthly ?? []).slice(-6).map((m) => ({
    month: monthLabel(m.month),
    income: m.income,
    expenses: m.expenses,
  }));

  const dbUnreachable = summary.isSuccess && s !== undefined && !s.available;

  const kpiValue = (loading: boolean, isError: boolean, value: string) => (loading ? "…" : isError ? <span style={{ color: "var(--neg)", fontSize: 15 }}>Error</span> : value);

  return (
    <Page>
      <PageHeader title="Business" subtitle="Homewick membership, contractors and business P&L" />

      {/* ── DB unreachable banner ─────────────────────────────────── */}
      {dbUnreachable && (
        <div
          role="status"
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 10,
            padding: "12px 14px",
            borderRadius: "var(--radius-md)",
            background: "var(--warn-soft)",
            color: "var(--warn)",
            fontSize: 13,
            fontWeight: 500,
            overflowWrap: "anywhere",
          }}
        >
          <span style={{ display: "flex", flexShrink: 0, marginTop: 1 }}>
            <Icon name="alert" size={16} />
          </span>
          <span>
            Homewick database unreachable{s?.error ? ` — ${s.error}` : ""}
          </span>
        </div>
      )}

      {/* ── KPI row ───────────────────────────────────────────────── */}
      <div style={{ display: "grid", gridTemplateColumns: m("repeat(2, minmax(0, 1fr))", "repeat(4, minmax(0, 1fr))"), gap: m("10px", "14px") }}>
        <Card>
          <Stat
            size={isMobile ? "md" : "lg"}
            label="MRR"
            value={kpiValue(summary.isLoading, summary.isError, s && s.available ? fmtCurrency(fromCents(s.mrr_cents)) : "—")}
            sub="Monthly recurring"
          />
        </Card>
        <Card>
          <Stat
            size={isMobile ? "md" : "lg"}
            label="Active members"
            value={kpiValue(summary.isLoading, summary.isError, s && s.available ? String(s.active_members) : "—")}
            sub={
              s && s.available && !summary.isError ? (
                <span style={{ color: s.new_members_this_month > 0 ? "var(--pos)" : "var(--muted)" }}>+{s.new_members_this_month} this month</span>
              ) : undefined
            }
          />
        </Card>
        <Card>
          <Stat
            size={isMobile ? "md" : "lg"}
            label="YTD revenue"
            value={kpiValue(summary.isLoading, summary.isError, s && s.available ? fmtCurrency(fromCents(s.ytd_revenue_cents)) : "—")}
          />
        </Card>
        <Card>
          <Stat
            size={isMobile ? "md" : "lg"}
            label="Business cash"
            value={kpiValue(pnl.isLoading, pnl.isError, p ? (p.has_business_accounts ? fmtCurrency(businessCash) : "—") : "—")}
            sub={p && !p.has_business_accounts && !pnl.isError ? "No account tagged" : undefined}
          />
        </Card>
      </div>

      {/* ── Body: Members + Contractors ───────────────────────────── */}
      <div style={{ display: "grid", gridTemplateColumns: m("minmax(0, 1fr)", "minmax(0, 1fr) minmax(0, 1fr)"), gap: m("16px", "18px"), alignItems: "start" }}>
        {/* Homewick members */}
        <Card>
          <SectionHeader
            icon="home"
            title="Homewick members"
            action={s && s.available ? <Badge tone="pos">{s.active_members} active</Badge> : undefined}
          />
          {summary.isLoading ? (
            <SectionLoading label="members" />
          ) : summary.isError ? (
            <SectionError label="members" />
          ) : s && !s.available ? (
            <EmptyNote>Member data unavailable — Homewick database unreachable.</EmptyNote>
          ) : s ? (
            <>
              <div>
                <ListRow leading={statusRow("pos")} title="Active" value={s.active_members} valueColor="var(--pos)" />
                <ListRow leading={statusRow("warn")} title="Paused" value={s.paused_members} />
                <ListRow leading={statusRow("warn")} title="Pending cancellation" value={s.pending_cancellation} />
                <ListRow leading={statusRow("neg")} title="Canceled" value={s.canceled_members} />
                <ListRow
                  leading={<Avatar icon="plus" tone="accent" size={34} />}
                  title="New this month"
                  value={s.new_members_this_month > 0 ? `+${s.new_members_this_month}` : s.new_members_this_month}
                  valueColor={s.new_members_this_month > 0 ? "var(--pos)" : undefined}
                  divider={false}
                />
              </div>
              <SubHeading>Revenue, last 6 months</SubHeading>
              {revenueChartData.length > 0 ? (
                <ResponsiveContainer width="100%" height={190}>
                  <BarChart data={revenueChartData} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="month" tick={axisTick} axisLine={false} tickLine={false} />
                    <YAxis tick={axisTick} axisLine={false} tickLine={false} tickFormatter={(v: number) => `$${v.toLocaleString()}`} width={56} />
                    <Tooltip
                      cursor={{ fill: "var(--surface-2)" }}
                      contentStyle={tooltipStyle}
                      labelStyle={tooltipLabelStyle}
                      formatter={(value: number, name: string) => [fmtCurrency(value), name]}
                    />
                    <Legend wrapperStyle={legendStyle} iconType="circle" iconSize={8} />
                    <Bar dataKey="membership" stackId="rev" fill="var(--accent)" name="Membership" maxBarSize={36} />
                    <Bar dataKey="one_off" stackId="rev" fill="var(--violet)" name="One-off" radius={[6, 6, 0, 0]} maxBarSize={36} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <EmptyNote>No revenue recorded yet — the chart appears after the first payment.</EmptyNote>
              )}
            </>
          ) : null}
        </Card>

        {/* Contractors / 1099 */}
        <Card>
          <SectionHeader
            icon="briefcase"
            title="Contractors"
            subtitle="1099-NEC tracking"
            action={
              contractors.data?.available ? (
                <Badge tone="neutral">{contractors.data.contractors.filter((c) => c.is_active).length} active</Badge>
              ) : undefined
            }
          />
          {contractors.isLoading ? (
            <SectionLoading label="contractors" />
          ) : contractors.isError ? (
            <SectionError label="contractors" />
          ) : contractors.data && !contractors.data.available ? (
            <EmptyNote>Contractor data unavailable — Homewick database unreachable.</EmptyNote>
          ) : contractors.data ? (
            contractors.data.contractors.length === 0 ? (
              <EmptyState icon="briefcase" title="No contractors yet" />
            ) : (
              <>
                <div>
                  {contractors.data.contractors.map((c) => (
                    <ContractorRow key={c.id} contractor={c} />
                  ))}
                </div>
                {/* Footer */}
                <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 10 }}>
                  <StatTile label="Total YTD contractor pay" value={fmtCurrency(fromCents(contractors.data.total_ytd_paid_cents))} />
                  <StatTile
                    label="1099-NEC needed"
                    value={contractors.data.count_needing_1099}
                    tone={contractors.data.count_needing_1099 > 0 ? "neg" : undefined}
                    sub={`contractor${contractors.data.count_needing_1099 === 1 ? "" : "s"} this year`}
                  />
                </div>
              </>
            )
          ) : null}
        </Card>
      </div>

      {/* ── Business P&L ──────────────────────────────────────────── */}
      <Card>
        <SectionHeader
          icon="trend"
          title="Business P&L"
          action={p?.has_business_accounts ? <Badge>{`${p.accounts.length} account${p.accounts.length === 1 ? "" : "s"} tagged`}</Badge> : undefined}
        />
        {pnl.isLoading ? (
          <SectionLoading label="P&L" />
        ) : pnl.isError ? (
          <SectionError label="P&L" />
        ) : p && !p.has_business_accounts ? (
          <EmptyState
            icon="link"
            title="No business bank account tagged"
            body="Link it with Connect account on the Accounts page, then flag it as Business in Settings."
          />
        ) : p ? (
          <div style={{ display: "grid", gridTemplateColumns: m("minmax(0, 1fr)", "minmax(0, 1fr) minmax(0, 1fr)"), gap: m("20px", "28px") }}>
            {/* Left: MTD stats + chart */}
            <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: m("8px", "10px") }}>
                <StatTile label="MTD in" value={fmtCurrency(p.mtd_income)} tone="pos" />
                <StatTile label="MTD out" value={fmtCurrency(p.mtd_expenses)} />
                <StatTile label="MTD net" value={fmtCurrency(p.mtd_net)} tone={p.mtd_net >= 0 ? "pos" : "neg"} />
              </div>
              <SubHeading>Income vs expenses, last 6 months</SubHeading>
              {pnlChartData.length > 0 ? (
                <ResponsiveContainer width="100%" height={180}>
                  <BarChart data={pnlChartData} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barGap={4}>
                    <CartesianGrid vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="month" tick={axisTick} axisLine={false} tickLine={false} />
                    <YAxis tick={axisTick} axisLine={false} tickLine={false} tickFormatter={(v: number) => `$${v.toLocaleString()}`} width={56} />
                    <Tooltip
                      cursor={{ fill: "var(--surface-2)" }}
                      contentStyle={tooltipStyle}
                      labelStyle={tooltipLabelStyle}
                      formatter={(value: number, name: string) => [fmtCurrency(value), name]}
                    />
                    <Legend wrapperStyle={legendStyle} iconType="circle" iconSize={8} />
                    <Bar dataKey="income" fill="var(--pos)" name="Income" radius={[6, 6, 0, 0]} maxBarSize={22} />
                    <Bar dataKey="expenses" fill="var(--neg)" name="Expenses" radius={[6, 6, 0, 0]} maxBarSize={22} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <EmptyNote>No monthly activity yet.</EmptyNote>
              )}
            </div>

            {/* Right: recent business transactions */}
            <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
              <SubHeading>Recent business transactions</SubHeading>
              {p.recent.length === 0 ? (
                <EmptyNote>No business transactions yet.</EmptyNote>
              ) : (
                <div>
                  {p.recent.map((t, i) => (
                    <ListRow
                      key={t.id}
                      leading={<Avatar text={initials(t.name)} />}
                      title={t.name}
                      subtitle={
                        <>
                          {new Date(t.date + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                          {t.category && ` · ${t.category}`}
                        </>
                      }
                      value={`${t.amount < 0 ? "+" : "−"}${fmtCurrency(Math.abs(t.amount))}`}
                      valueColor={t.amount < 0 ? "var(--pos)" : "var(--text)"}
                      divider={i < p.recent.length - 1}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </Card>
    </Page>
  );
}

// ── Contractor row ─────────────────────────────────────────────────

function ContractorRow({ contractor: c }: { contractor: BusinessContractor }) {
  const ytdPaid = fromCents(c.ytd_paid_cents);
  const near = !c.needs_1099 && ytdPaid >= NEEDS_1099_THRESHOLD * NEAR_1099_RATIO;

  const badge1099 = c.needs_1099 ? (
    <Badge tone="neg">1099 required</Badge>
  ) : (
    <span title={`${fmtCurrency(ytdPaid)} paid toward the ${THRESHOLD_LABEL} 1099-NEC threshold`}>
      <Badge tone={near ? "warn" : "neutral"}>
        {fmtCurrency(ytdPaid, { decimals: 0 })} / {THRESHOLD_LABEL}
      </Badge>
    </span>
  );

  return (
    <ListRow
      leading={<Avatar text={initials(c.name)} />}
      title={c.name}
      subtitle={
        <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: "2px 6px" }}>
          <span style={{ color: c.is_active ? "var(--pos)" : "var(--muted)", fontWeight: 500 }}>{c.is_active ? "Active" : "Inactive"}</span>
          <span>·</span>
          <span>{c.pay_percent !== null ? `${c.pay_percent}%` : "—"} pay</span>
          <span>·</span>
          <span style={{ color: c.unpaid_cents > 0 ? "var(--warn)" : "var(--muted)", whiteSpace: "nowrap" }}>
            {fmtCurrency(fromCents(c.unpaid_cents))} unpaid
          </span>
        </span>
      }
      value={fmtCurrency(ytdPaid)}
      valueSub={
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, marginTop: 2 }}>
          <span>YTD</span>
          {badge1099}
        </span>
      }
    />
  );
}
