import { useState, type ReactNode } from "react";
import { useNetworthCurrent, useNetworthMonthly, useWealthScore } from "../hooks/useNetworth";
import { useTransactions, useTransactionSummary, useRecurringSummary, useUpcomingPayments } from "../hooks/useTransactions";
import { useGoals } from "../hooks/useGoals";
import { useBudgetSummary } from "../hooks/useBudgets";
import { useWeeklyDigest, useMarkDigestRead, useDismissDigest } from "../hooks/useDigest";
import { useAIInsights } from "../hooks/useAI";
import ConnectAccount from "../components/ConnectAccount";
import { useNavigate } from "react-router-dom";
import type { WeeklyDigest } from "../services/api";
import { getMonthRange, parseLocalDate } from "../lib/format";
import { getCategoryStyle } from "../lib/categories";
import { useMinWidth, useResponsive } from "../hooks/useIsMobile";
import {
  Page,
  PageHeader,
  Card,
  SectionHeader,
  LinkButton,
  ListRow,
  Avatar,
  Badge,
  ProgressBar,
  Button,
  Chip,
  TextInput,
  Modal,
  type Tone,
} from "../components/ui";
import CompaniesAlert from "../components/CompaniesAlert";
import CreditAlert from "../components/CreditAlert";
import OverviewGlance from "../components/OverviewGlance";
import { Icon } from "../components/icons";
import { HideRecurringButton } from "../components/HideRecurring";
import { NetWorthHeroCard, CompositionCard, GroupedAccountsCard } from "../components/NetWorthOverview";

// ── Helpers ────────────────────────────────────────────────────────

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

const fmtCompact = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
    notation: "compact",
  }).format(n);

/** "SUBSCRIPTIONS" / "on_track" → "Subscriptions" / "On track". */
const sentence = (s: string) => {
  const t = s.replace(/_/g, " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const initials = (name: string) =>
  name
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("") || "?";

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
};

const scoreTone = (score: number): Tone => (score >= 75 ? "pos" : score >= 50 ? "warn" : "neg");

const UPCOMING_LIMIT = 6;

const ADVISOR_SUGGESTIONS = [
  "How am I doing this month?",
  "Where can I cut spending?",
  "Am I on track for my goals?",
];

function SectionLoading({ label }: { label: string }) {
  return (
    <div style={{ padding: "20px 0", color: "var(--muted)", fontSize: 13, textAlign: "center" }}>
      Loading {label}…
    </div>
  );
}

function SectionError({ label }: { label: string }) {
  return (
    <div style={{ padding: "20px 0", color: "var(--neg)", fontSize: 13, textAlign: "center" }}>
      Couldn&apos;t load {label}
    </div>
  );
}

function Muted({ children }: { children: ReactNode }) {
  return <div style={{ padding: "16px 0", color: "var(--muted)", fontSize: 13, textAlign: "center" }}>{children}</div>;
}

function CategoryPill({ category }: { category: string }) {
  const c = getCategoryStyle(category);
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        height: 20,
        padding: "0 8px",
        borderRadius: 999,
        background: c.bg,
        color: c.text,
        fontSize: 12,
        fontWeight: 500,
        whiteSpace: "nowrap",
      }}
    >
      {sentence(category)}
    </span>
  );
}

/** True when the viewport is at least `px` wide (for the in-between desktop widths). */
// ── Main Dashboard ─────────────────────────────────────────────────

export default function Dashboard() {
  const { start_date, end_date } = getMonthRange();
  const navigate = useNavigate();
  const { isMobile, m } = useResponsive();
  const [advisorQ, setAdvisorQ] = useState("");
  const wide = useMinWidth(1280);
  // Section grids: three columns on wide screens, two on laptops, one on phones.
  const sectionColumns = isMobile ? "minmax(0, 1fr)" : wide ? "repeat(3, minmax(0, 1fr))" : "repeat(2, minmax(0, 1fr))";

  const networth = useNetworthCurrent();
  const monthly = useNetworthMonthly();
  const transactions = useTransactions({ limit: 8 });
  const cashFlow = useTransactionSummary(start_date, end_date);
  const goals = useGoals();
  const budgetSummary = useBudgetSummary();
  const recurringSummary = useRecurringSummary();
  const upcomingPayments = useUpcomingPayments();
  const wealthScore = useWealthScore();
  const digest = useWeeklyDigest();
  const markRead = useMarkDigestRead();
  const dismissMutation = useDismissDigest();
  const [scoreExpanded, setScoreExpanded] = useState(false);
  const [digestModalOpen, setDigestModalOpen] = useState(false);
  const insightsQuery = useAIInsights();
  const aiInsights = insightsQuery.data?.insights ?? [];

  const nw = networth.data;
  const cf = cashFlow.data;
  const cashFlowValue = cf ? cf.total_income - cf.total_spending : null;
  const activeGoals = (goals.data ?? []).filter((g) => g.status === "active");

  const hasAccounts = nw && (nw.breakdown.assets.length > 0 || nw.breakdown.liabilities.length > 0);

  const todayLabel = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });

  const askAdvisor = (q: string) => {
    const t = q.trim();
    if (!t) return;
    navigate(`/advisor?q=${encodeURIComponent(t)}`);
    setAdvisorQ("");
  };

  // Empty state: no accounts
  if (networth.isSuccess && !hasAccounts) {
    return (
      <Page>
        <PageHeader title={greeting()} subtitle={todayLabel} />
        <Card padding={m(16, 24)}>
          <ConnectAccount variant="cta" />
        </Card>
      </Page>
    );
  }

  // ── Net worth, composition and grouped accounts ──
  const heroCard = (
    <NetWorthHeroCard
      current={nw}
      monthly={monthly.data}
      loading={networth.isLoading}
      error={networth.isError}
      cashFlow={{ value: cashFlowValue, loading: cashFlow.isLoading, error: cashFlow.isError }}
    />
  );
  const compositionCard = <CompositionCard current={nw} loading={networth.isLoading} />;
  const accountsCard = (
    <GroupedAccountsCard
      current={nw}
      monthly={monthly.data}
      loading={networth.isLoading}
      error={networth.isError}
      onSeeAll={() => navigate("/accounts")}
    />
  );

  // ── Recent activity ──
  const txItems = transactions.data?.items ?? [];
  const activityCard = (
    <Card style={{ gap: 4 }}>
      <SectionHeader
        title="Recent activity"
        subtitle={transactions.data ? `${transactions.data.total} total` : undefined}
        action={<LinkButton onClick={() => navigate("/transactions")}>See all</LinkButton>}
      />
      {transactions.isLoading ? (
        <SectionLoading label="transactions" />
      ) : transactions.isError ? (
        <SectionError label="transactions" />
      ) : txItems.length === 0 ? (
        <Muted>No transactions yet. Connect an account to get started.</Muted>
      ) : (
        <div>
          {txItems.map((t, i) => {
            const name = t.merchant_name || t.name;
            return (
              <ListRow
                key={t.id}
                leading={<Avatar text={initials(name)} />}
                title={name}
                subtitle={
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    {parseLocalDate(t.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                    {t.category && <CategoryPill category={t.category} />}
                    {t.pending && <span>Pending</span>}
                  </span>
                }
                value={t.amount > 0 ? `−${fmtDecimal(Math.abs(t.amount))}` : `+${fmtDecimal(Math.abs(t.amount))}`}
                valueColor={t.amount > 0 ? "var(--text)" : "var(--pos)"}
                divider={i < txItems.length - 1}
              />
            );
          })}
        </div>
      )}
    </Card>
  );

  // ── Upcoming this week ──
  const thisWeek = (upcomingPayments.data?.upcoming ?? []).filter((u) => u.days_until <= 7);
  const upcomingCard =
    hasAccounts && (thisWeek.length > 0 || !isMobile) ? (
      <Card style={{ gap: 4 }}>
        <SectionHeader
          title="Upcoming this week"
          subtitle={`${thisWeek.length} ${thisWeek.length === 1 ? "item" : "items"}`}
          action={<LinkButton onClick={() => navigate("/calendar")}>Calendar</LinkButton>}
        />
        {thisWeek.length === 0 ? (
          <Muted>{upcomingPayments.isLoading ? "Loading upcoming payments…" : "Nothing due in the next 7 days"}</Muted>
        ) : (
          <div>
            {thisWeek.slice(0, UPCOMING_LIMIT).map((u, i) => {
              const d = new Date(u.expected_date + "T00:00:00");
              return (
                <ListRow
                  key={`${u.name}-${i}`}
                  leading={<DateChip date={d} />}
                  title={u.name}
                  subtitle={d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}
                  value={u.is_income ? `+${fmtDecimal(Math.abs(u.amount))}` : `−${fmtDecimal(Math.abs(u.amount))}`}
                  valueColor={u.is_income ? "var(--pos)" : "var(--text)"}
                  trailing={<HideRecurringButton name={u.name} normalizedName={u.normalized_name} />}
                  divider={i < Math.min(thisWeek.length, UPCOMING_LIMIT) - 1}
                />
              );
            })}
            {thisWeek.length > UPCOMING_LIMIT && (
              <LinkButton onClick={() => navigate("/calendar")} style={{ marginTop: 6 }}>
                +{thisWeek.length - UPCOMING_LIMIT} more in Calendar
              </LinkButton>
            )}
          </div>
        )}
      </Card>
    ) : null;

  // ── AI Advisor ──
  const insightTag: Record<string, { label: string; tone: Tone }> = {
    ALERT: { label: "Alert", tone: "warn" },
    WARN: { label: "Heads up", tone: "warn" },
    GOOD: { label: "Good", tone: "pos" },
    INFO: { label: "Info", tone: "info" },
  };

  const advisorCard = (
    <Card style={{ gap: 14 }}>
      <SectionHeader
        icon="spark"
        title="AI Advisor"
        subtitle={hasAccounts && aiInsights.length > 0 ? `${aiInsights.length} new insights` : "Ask anything about your money"}
        action={<LinkButton onClick={() => navigate("/advisor")}>Open</LinkButton>}
      />
      {insightsQuery.isLoading ? (
        <Muted>Generating insights…</Muted>
      ) : insightsQuery.isError ? (
        <div style={{ padding: "8px 0", color: "var(--neg)", fontSize: 13 }}>Insights unavailable</div>
      ) : hasAccounts && aiInsights.length > 0 ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {aiInsights.map((insight, i) => {
            const t = insightTag[insight.tag] || insightTag.INFO;
            return (
              <div
                key={insight.id || i}
                style={{
                  display: "flex",
                  gap: 10,
                  alignItems: "flex-start",
                  padding: "10px 12px",
                  background: "var(--surface-2)",
                  borderRadius: "var(--radius-md)",
                  fontSize: 13,
                  lineHeight: 1.5,
                }}
              >
                <Badge tone={t.tone} style={{ flexShrink: 0, marginTop: 1 }}>{t.label}</Badge>
                <span style={{ minWidth: 0 }}>{insight.subtitle}</span>
              </div>
            );
          })}
        </div>
      ) : hasAccounts ? (
        <Muted>No insights right now. Check back later.</Muted>
      ) : (
        <Muted>Connect an account to get personalized insights.</Muted>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <TextInput
          type="text"
          placeholder="Ask about your finances…"
          aria-label="Ask the AI Advisor"
          value={advisorQ}
          onChange={(e) => setAdvisorQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") askAdvisor(advisorQ);
          }}
          style={{ height: m(44, 42), flex: 1, minWidth: 0 }}
        />
        <Button
          variant="primary"
          icon="send"
          aria-label="Ask"
          disabled={!advisorQ.trim()}
          onClick={() => askAdvisor(advisorQ)}
          style={{ width: m(44, 42), height: m(44, 42), padding: 0, flexShrink: 0 }}
        />
      </div>
      <div
        className="no-scrollbar"
        style={{ display: "flex", gap: 8, ...(isMobile ? { overflowX: "auto", margin: "0 -16px", padding: "0 16px" } : { flexWrap: "wrap" }) }}
      >
        {ADVISOR_SUGGESTIONS.map((s) => (
          <Chip key={s} onClick={() => askAdvisor(s)}>
            {s}
          </Chip>
        ))}
      </div>
    </Card>
  );

  // ── Wealth score ──
  const wealthCard = hasAccounts ? (
    <Card style={{ gap: 14 }}>
      <SectionHeader
        icon="target"
        title="Wealth score"
        action={
          wealthScore.data ? (
            <LinkButton onClick={() => setScoreExpanded(!scoreExpanded)} aria-expanded={scoreExpanded}>
              {scoreExpanded ? "Hide details" : "Details"}
            </LinkButton>
          ) : undefined
        }
      />
      {wealthScore.isLoading ? (
        <Muted>Calculating…</Muted>
      ) : wealthScore.isError ? (
        <SectionError label="score" />
      ) : wealthScore.data ? (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span style={{ fontSize: 40, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1 }}>{wealthScore.data.score}</span>
            <Badge tone={scoreTone(wealthScore.data.score)} style={{ height: 26, fontSize: 14, padding: "0 10px" }}>
              {wealthScore.data.grade}
            </Badge>
            <span style={{ fontSize: 13, color: "var(--muted)" }}>out of 100</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {wealthScore.data.components.map((c) => (
              <div key={c.name} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 13 }}>
                  <span style={{ color: "var(--muted)", fontWeight: 500, minWidth: 0 }}>{c.name}</span>
                  <span style={{ fontWeight: 600, color: `var(--${scoreTone(c.score)})`, whiteSpace: "nowrap" }}>{c.score}%</span>
                </div>
                <ProgressBar value={c.score / 100} tone={scoreTone(c.score)} />
              </div>
            ))}
          </div>
          {scoreExpanded && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              {wealthScore.data.components.map((c) => (
                <div key={c.name} style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>
                  <span style={{ color: "var(--text)", fontWeight: 500 }}>{c.name}:</span> {c.detail}{" "}
                  <span style={{ color: "var(--faint)" }}>
                    ({c.weighted}/{c.max} pts)
                  </span>
                </div>
              ))}
              {wealthScore.data.ai_summary && (
                <div
                  style={{
                    marginTop: 4,
                    padding: 12,
                    background: "var(--accent-soft)",
                    borderRadius: "var(--radius-md)",
                    fontSize: 13,
                    lineHeight: 1.5,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--accent)", fontWeight: 600, marginBottom: 4 }}>
                    <Icon name="spark" size={14} /> AI insight
                  </div>
                  {wealthScore.data.ai_summary}
                </div>
              )}
            </div>
          )}
        </>
      ) : null}
    </Card>
  ) : null;

  // ── Recurring ──
  const rs = recurringSummary.data;
  const recurringCard =
    hasAccounts && rs && rs.subscription_count + rs.bill_count > 0 ? (
      <Card style={{ gap: 10 }}>
        <SectionHeader
          icon="refresh"
          title="Recurring"
          subtitle={`${rs.subscription_count + rs.bill_count} items · ${fmtCompact(rs.total_monthly_recurring_expenses)}/mo`}
          action={<LinkButton onClick={() => navigate("/transactions")}>View</LinkButton>}
        />
        <button
          onClick={() => navigate("/transactions")}
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 6,
            background: "transparent",
            border: "none",
            padding: 0,
            textAlign: "left",
            cursor: "pointer",
            color: "inherit",
          }}
        >
          {rs.top_names.slice(0, 4).map((n) => (
            <Badge key={n} style={{ color: "var(--text)", fontWeight: 500, height: 28, padding: "0 10px", maxWidth: "100%" }}>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis" }} title={n}>
                {n}
              </span>
            </Badge>
          ))}
          {rs.top_names.length > 4 && (
            <Badge style={{ fontWeight: 500, height: 28, padding: "0 10px" }}>+{rs.top_names.length - 4} more</Badge>
          )}
        </button>
      </Card>
    ) : null;

  // ── Weekly digest ──
  const digestCard =
    hasAccounts && digest.data && !digest.data.dismissed_at ? (
      <DigestCard
        digest={digest.data}
        onReadFull={() => {
          setDigestModalOpen(true);
          if (!digest.data!.is_read) markRead.mutate(digest.data!.id);
        }}
        onDismiss={() => dismissMutation.mutate(digest.data!.id)}
      />
    ) : null;

  // ── Goals ──
  const goalsCard = (
    <Card style={{ gap: 12 }}>
      <SectionHeader
        title="Goals"
        subtitle={`${activeGoals.length} active`}
        action={<LinkButton onClick={() => navigate("/goals")}>See all</LinkButton>}
      />
      {goals.isLoading ? (
        <SectionLoading label="goals" />
      ) : goals.isError ? (
        <SectionError label="goals" />
      ) : activeGoals.length === 0 ? (
        <Muted>
          No active goals.{" "}
          <LinkButton onClick={() => navigate("/goals")} style={{ padding: 0 }}>
            Add one in Goals
          </LinkButton>
        </Muted>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {activeGoals.map((g) => {
            const tone: Tone = g.goal_type === "debt_payoff" ? "neg" : g.goal_type === "investment" ? "violet" : "accent";
            return (
              <div key={g.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, fontSize: 13 }}>
                  <span style={{ fontWeight: 500, minWidth: 0, overflowWrap: "anywhere" }}>{g.name}</span>
                  <span style={{ whiteSpace: "nowrap", flexShrink: 0 }}>
                    <span style={{ fontWeight: 600 }}>{fmt(g.current_amount)}</span>
                    <span style={{ color: "var(--muted)" }}> / {fmt(g.target_amount)}</span>
                  </span>
                </div>
                <ProgressBar value={Math.min(g.progress_pct, 100) / 100} tone={tone} />
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );

  // ── Budgets ──
  const bs = budgetSummary.data;
  const budgetTone = (s: string): Tone => (s === "EXCEEDED" ? "neg" : s === "WARNING" ? "warn" : "pos");
  const budgetsCard = (
    <Card style={{ gap: 12 }}>
      <SectionHeader
        title="Budgets"
        subtitle={bs?.month || "This month"}
        action={<LinkButton onClick={() => navigate("/goals")}>Manage</LinkButton>}
      />
      {bs && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <Badge tone="pos">On track {bs.categories_on_track}</Badge>
          <Badge tone="warn">Warning {bs.categories_warning}</Badge>
          <Badge tone="neg">Exceeded {bs.categories_exceeded}</Badge>
        </div>
      )}
      {budgetSummary.isLoading ? (
        <SectionLoading label="budgets" />
      ) : budgetSummary.isError ? (
        <SectionError label="budgets" />
      ) : (bs?.budgets ?? []).length === 0 ? (
        <Muted>
          No budgets set.{" "}
          <LinkButton onClick={() => navigate("/goals")} style={{ padding: 0 }}>
            Add one in Goals
          </LinkButton>
        </Muted>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {(bs?.budgets ?? []).map((b) => {
            const tone = budgetTone(b.status);
            return (
              <div key={b.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, fontSize: 13 }}>
                  <span style={{ fontWeight: 500, minWidth: 0, overflowWrap: "anywhere" }}>{sentence(b.category)}</span>
                  <span style={{ display: "flex", gap: 8, alignItems: "center", whiteSpace: "nowrap", flexShrink: 0 }}>
                    <span>
                      <span style={{ fontWeight: 600, color: b.status === "EXCEEDED" ? "var(--neg)" : "var(--text)" }}>
                        {fmt(b.spent_this_month)}
                      </span>
                      <span style={{ color: "var(--muted)" }}> / {fmt(b.monthly_limit)}</span>
                    </span>
                    {b.status !== "ON_TRACK" && <Badge tone={tone}>{sentence(b.status)}</Badge>}
                  </span>
                </div>
                <ProgressBar value={Math.min(b.percent_used, 100) / 100} tone={tone} />
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );

  return (
    <Page>
      <PageHeader title={greeting()} subtitle={todayLabel} />
      {/* What needs attention, then the big picture, then each area in turn. */}
      <CompaniesAlert />
      <CreditAlert />

      <div style={{ display: "grid", gridTemplateColumns: wide ? "minmax(0, 2fr) minmax(0, 1fr)" : "minmax(0, 1fr)", gap: 16, alignItems: "start" }}>
        {heroCard}
        {compositionCard}
      </div>

      <SectionLabel>At a glance</SectionLabel>
      <OverviewGlance columns={wide ? 4 : 2} />

      <SectionLabel>This month</SectionLabel>
      <div style={{ display: "grid", gridTemplateColumns: sectionColumns, gap: 16, alignItems: "start" }}>
        {activityCard}
        <Column>
          {upcomingCard}
          {recurringCard}
        </Column>
        {budgetsCard}
      </div>

      <SectionLabel>Accounts and goals</SectionLabel>
      <div style={{ display: "grid", gridTemplateColumns: sectionColumns, gap: 16, alignItems: "start" }}>
        {accountsCard}
        {goalsCard}
        {wealthCard}
      </div>

      <SectionLabel>Insights</SectionLabel>
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))", gap: 16, alignItems: "start" }}>
        {advisorCard}
        {digestCard}
      </div>

      {/* Digest modal */}
      {digestModalOpen && digest.data && <DigestModal digest={digest.data} onClose={() => setDigestModalOpen(false)} />}
    </Page>
  );
}

// ── Sub-components ─────────────────────────────────────────────────

/** Small heading that separates the sections of the page. */
function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <h2 style={{ margin: "6px 0 -4px", fontSize: 12, fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--muted)" }}>
      {children}
    </h2>
  );
}

function Column({ children }: { children: ReactNode }) {
  return <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>{children}</div>;
}

function DateChip({ date }: { date: Date }) {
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
      <span style={{ fontSize: 10, color: "var(--muted)", fontWeight: 500 }}>
        {date.toLocaleDateString("en-US", { month: "short" })}
      </span>
      <span style={{ fontSize: 14, fontWeight: 700 }}>{date.getDate()}</span>
    </span>
  );
}

// ── Weekly Digest Components ──────────────────────────────────────

function DigestMetric({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "4px 12px", fontSize: 13, flexWrap: "wrap" }}>
      <span style={{ color: "var(--muted)" }}>{label}</span>
      <span style={{ textAlign: "right" }}>{children}</span>
    </div>
  );
}

const priorityTone = (p: string): Tone => (p === "HIGH" ? "neg" : p === "MEDIUM" ? "warn" : "pos");

function DigestCard({
  digest,
  onReadFull,
  onDismiss,
}: {
  digest: WeeklyDigest;
  onReadFull: () => void;
  onDismiss: () => void;
}) {
  const s = digest.sections;
  const weekRange = digest.week_label.replace("Week of ", "");
  const nwUp = s.net_worth.change >= 0;
  const spendDown = s.spending.vs_weekly_avg <= 0;

  return (
    <Card style={{ gap: 12 }}>
      <SectionHeader
        icon="bell"
        title="Weekly digest"
        subtitle={`Week of ${weekRange}`}
        action={!digest.is_read ? <Badge tone="accent">New</Badge> : undefined}
      />
      <div style={{ fontSize: 14, lineHeight: 1.5, fontWeight: 500 }}>{s.headline}</div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: 10, borderTop: "1px solid var(--border)" }}>
        <DigestMetric label="Net worth">
          <span style={{ color: nwUp ? "var(--pos)" : "var(--neg)", fontWeight: 600 }}>
            {nwUp ? "+" : "−"}${Math.abs(s.net_worth.change).toLocaleString()}
          </span>
          <span style={{ color: "var(--muted)", marginLeft: 6 }}>
            {s.net_worth.change_pct >= 0 ? "+" : ""}
            {s.net_worth.change_pct}%
          </span>
          <span style={{ marginLeft: 8, fontWeight: 600 }}>${s.net_worth.current.toLocaleString()}</span>
        </DigestMetric>
        <DigestMetric label="Spending">
          <span style={{ fontWeight: 600 }}>${s.spending.total.toLocaleString()}</span>
          <span style={{ color: spendDown ? "var(--pos)" : "var(--neg)", marginLeft: 6 }}>
            {spendDown ? "−" : "+"}${Math.abs(s.spending.vs_weekly_avg).toLocaleString()} vs avg
          </span>
        </DigestMetric>
        {s.goals.highlight_goal && (
          <DigestMetric label="Goals">
            <span style={{ fontWeight: 500 }}>{s.goals.highlight_goal}</span>
            {s.goals.progress_change !== 0 && (
              <span style={{ color: "var(--pos)", marginLeft: 6 }}>+{s.goals.progress_change}% this week</span>
            )}
          </DigestMetric>
        )}
      </div>

      <div style={{ padding: 12, background: "var(--surface-2)", borderRadius: "var(--radius-md)", fontSize: 13, lineHeight: 1.5 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
          <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 500 }}>This week&apos;s action</span>
          <Badge tone={priorityTone(s.action_item.priority)}>{sentence(s.action_item.priority)}</Badge>
        </div>
        <div style={{ fontWeight: 600, marginBottom: 2 }}>{s.action_item.title}</div>
        <div style={{ color: "var(--muted)" }}>{s.action_item.detail}</div>
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        <Button variant="primary" onClick={onReadFull} style={{ flex: 1 }}>
          Read full digest
        </Button>
        <Button variant="ghost" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </Card>
  );
}

function DigestFigure({ label, value, color, size = 18 }: { label: string; value: ReactNode; color?: string; size?: number }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
      <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 500 }}>{label}</span>
      <span style={{ fontSize: size, fontWeight: 600, color: color ?? "var(--text)", letterSpacing: size >= 18 ? "-0.01em" : undefined }}>
        {value}
      </span>
    </div>
  );
}

function DigestModal({
  digest,
  onClose,
}: {
  digest: WeeklyDigest;
  onClose: () => void;
}) {
  const s = digest.sections;
  const nwColor = s.net_worth.change >= 0 ? "var(--pos)" : "var(--neg)";
  const figures = { display: "flex", gap: "12px 24px", flexWrap: "wrap" as const, marginBottom: 8 };

  return (
    <Modal
      title={
        <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span>Weekly financial digest</span>
          <span style={{ fontSize: 13, color: "var(--muted)", fontWeight: 400 }}>{digest.week_label}</span>
        </span>
      }
      onClose={onClose}
      width={600}
      footer={
        <>
          {digest.generated_at && (
            <span style={{ fontSize: 12, color: "var(--muted)", marginRight: "auto", alignSelf: "center" }}>
              Generated {new Date(digest.generated_at).toLocaleString()}
            </span>
          )}
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      <div style={{ fontSize: 15, lineHeight: 1.5, fontWeight: 500 }}>{s.headline}</div>

      <DigestSection title="Net worth" tone={s.net_worth.change >= 0 ? "pos" : "neg"}>
        <div style={figures}>
          <DigestFigure
            label="Change"
            color={nwColor}
            value={`${s.net_worth.change >= 0 ? "+" : "−"}$${Math.abs(s.net_worth.change).toLocaleString()}`}
          />
          <DigestFigure label="Percent" color={nwColor} value={`${s.net_worth.change_pct >= 0 ? "+" : ""}${s.net_worth.change_pct}%`} />
          <DigestFigure label="Current" value={`$${s.net_worth.current.toLocaleString()}`} />
        </div>
        <div style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>{s.net_worth.narrative}</div>
      </DigestSection>

      <DigestSection title="Spending" tone="warn">
        <div style={figures}>
          <DigestFigure label="Total" value={`$${s.spending.total.toLocaleString()}`} />
          <DigestFigure
            label="Vs avg"
            color={s.spending.vs_weekly_avg <= 0 ? "var(--pos)" : "var(--neg)"}
            value={`${s.spending.vs_weekly_avg <= 0 ? "" : "+"}$${s.spending.vs_weekly_avg.toLocaleString()}`}
          />
          <DigestFigure label="On budget" color="var(--pos)" value={s.spending.on_budget} />
          <DigestFigure label="Over" color={s.spending.over_budget > 0 ? "var(--neg)" : "var(--pos)"} value={s.spending.over_budget} />
        </div>
        {s.spending.over_budget_category && (
          <div style={{ fontSize: 13, color: "var(--neg)", marginBottom: 4 }}>
            {sentence(s.spending.over_budget_category)}: ${s.spending.over_budget_amount.toLocaleString()} over
          </div>
        )}
        <div style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>{s.spending.narrative}</div>
      </DigestSection>

      <DigestSection title="Biggest transaction" tone="info">
        <div style={figures}>
          <DigestFigure label="Name" size={15} value={s.biggest_transaction.name} />
          <DigestFigure label="Amount" size={15} value={`$${s.biggest_transaction.amount.toLocaleString()}`} />
          {s.biggest_transaction.date && <DigestFigure label="Date" size={15} value={s.biggest_transaction.date} />}
        </div>
        <div style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>{s.biggest_transaction.narrative}</div>
      </DigestSection>

      <DigestSection title="Goals" tone="accent">
        <div style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 4 }}>{s.goals.summary}</div>
        {s.goals.highlight_goal && (
          <div style={{ fontSize: 13, color: "var(--muted)" }}>
            Highlight: {s.goals.highlight_goal}
            {s.goals.progress_change !== 0 && <span style={{ color: "var(--pos)", marginLeft: 6 }}>+{s.goals.progress_change}%</span>}
          </div>
        )}
      </DigestSection>

      <div style={{ padding: 14, background: "var(--surface-2)", borderRadius: "var(--radius-md)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>This week&apos;s action</span>
          <Badge tone={priorityTone(s.action_item.priority)}>{sentence(s.action_item.priority)} priority</Badge>
        </div>
        <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>{s.action_item.title}</div>
        <div style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>{s.action_item.detail}</div>
      </div>
    </Modal>
  );
}

function DigestSection({
  title,
  tone,
  children,
}: {
  title: string;
  tone: Tone;
  children: ReactNode;
}) {
  return (
    <div style={{ paddingTop: 14, borderTop: "1px solid var(--border)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
        <span style={{ width: 8, height: 8, borderRadius: 999, background: `var(--${tone})` }} />
        <span style={{ fontSize: 14, fontWeight: 600 }}>{title}</span>
      </div>
      {children}
    </div>
  );
}
