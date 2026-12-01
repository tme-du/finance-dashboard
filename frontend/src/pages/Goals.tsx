import { useState, useRef, useEffect } from "react";
import type { CSSProperties, ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useGoals, useCreateGoal, useUpdateGoal, useDeleteGoal } from "../hooks/useGoals";
import { useBudgetSummary, useCreateBudget, useUpdateBudget, useDeleteBudget } from "../hooks/useBudgets";
import { useBudgetCoach, useGenerateBudgetCoach } from "../hooks/useBudgetCoach";
import { useNetworthCurrent } from "../hooks/useNetworth";
import { useNavigate } from "react-router-dom";
import {
  XAxis, YAxis, Tooltip, ResponsiveContainer,
  ReferenceLine, Area, ComposedChart, CartesianGrid,
} from "recharts";
import type { Goal, BudgetItem, RetirementProjection, AccountDetail } from "../services/api";
import { getRetirementProjection, getRetirementAIAnalysis, getAccountSummary, getAccounts } from "../services/api";
import { CATEGORIES, getCategoryStyle } from "../lib/categories";
import { useResponsive, useIsMobile } from "../hooks/useIsMobile";
import {
  Page,
  PageHeader,
  Card,
  SectionHeader,
  Stat,
  StatTile,
  Badge,
  ProgressBar,
  EmptyState,
  Button,
  LinkButton,
  Tabs,
  TextInput,
  Select,
  TextArea,
  Field,
  type Tone,
} from "../components/ui";
import { Icon, type IconName } from "../components/icons";

const fmt = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(n);

/** Signed currency with a real minus sign. */
const fmtSigned = (n: number) => (n < 0 ? `−${fmt(Math.abs(n))}` : fmt(n));

/** "FOOD" / "DEBT_PAYOFF" → "Food" / "Debt payoff"; mixed-case text is left alone. */
const pretty = (s: string) => {
  if (!s) return s;
  if (s !== s.toUpperCase()) return s;
  const t = s.replace(/_/g, " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const TYPE_TONE: Record<string, Tone> = {
  savings: "pos",
  debt_payoff: "neg",
  investment: "violet",
  emergency_fund: "info",
};

const TYPE_LABELS: Record<string, string> = {
  savings: "Savings",
  debt_payoff: "Debt payoff",
  investment: "Investment",
  emergency_fund: "Emergency fund",
};

function getStatusLabel(goal: Goal): { label: string; tone: Tone } {
  if (goal.status === "completed") return { label: "Completed", tone: "pos" };
  if (goal.status === "paused") return { label: "Paused", tone: "neutral" };
  if (goal.progress_pct >= 75) return { label: "On track", tone: "pos" };
  if (goal.progress_pct >= 40) return { label: "Behind", tone: "warn" };
  return { label: "At risk", tone: "neg" };
}

const STATUS_TONE: Record<string, Tone> = {
  ON_TRACK: "pos",
  WARNING: "warn",
  EXCEEDED: "neg",
};

type TabKey = "goals" | "budgets" | "retirement";

export default function Goals() {
  const [tab, setTab] = useState<TabKey>("goals");
  const [newGoal, setNewGoal] = useState({ name: "", target_amount: "", target_date: "", goal_type: "savings", linked_account_id: "" });
  const [newBudget, setNewBudget] = useState({ category: "", monthly_limit: "" });
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editLimit, setEditLimit] = useState("");
  const [hoveredBudgetId, setHoveredBudgetId] = useState<number | null>(null);
  const navigate = useNavigate();
  const { isMobile, m } = useResponsive();

  // Retirement state
  const [retInputs, setRetInputs] = useState({
    current_age: "",
    retirement_age: "65",
    current_savings: "",
    monthly_contribution: "",
    expected_return: "7.0",
    monthly_budget: "",
  });
  const [retProjection, setRetProjection] = useState<RetirementProjection | null>(null);
  const [retLoading, setRetLoading] = useState(false);
  const [retError, setRetError] = useState("");
  const [retAI, setRetAI] = useState("");
  const [retAILoading, setRetAILoading] = useState(false);
  const [retSavingsLoaded, setRetSavingsLoaded] = useState(false);
  const retAIRef = useRef<HTMLDivElement>(null!);

  const goals = useGoals();
  const createGoal = useCreateGoal();
  const updateGoalMut = useUpdateGoal();
  const deleteGoalMut = useDeleteGoal();
  const networth = useNetworthCurrent();

  // Accounts for the "Track from account" selects (same key as Accounts page).
  const accountsQuery = useQuery({ queryKey: ["accounts"], queryFn: getAccounts });
  const accounts: AccountDetail[] = accountsQuery.data ?? [];

  // Per-card edit state (Track from account + manual progress)
  const [editingGoalId, setEditingGoalId] = useState<number | null>(null);
  const [editGoalLink, setEditGoalLink] = useState(""); // "" = manual
  const [editGoalAmount, setEditGoalAmount] = useState("");
  const [editGoalError, setEditGoalError] = useState("");

  const startGoalEdit = (g: Goal) => {
    setEditingGoalId(g.id);
    setEditGoalLink(g.linked_account_id != null ? String(g.linked_account_id) : "");
    setEditGoalAmount("");
    setEditGoalError("");
  };

  const saveGoalEdit = (g: Goal) => {
    const newLink = editGoalLink === "" ? null : parseInt(editGoalLink, 10);
    const data: Partial<Goal> = {};
    if (newLink !== (g.linked_account_id ?? null)) data.linked_account_id = newLink;
    // Manual progress only applies when the goal ends up unlinked.
    if (newLink === null && editGoalAmount.trim() !== "") {
      data.current_amount = parseFloat(editGoalAmount);
    }
    if (Object.keys(data).length === 0) {
      setEditingGoalId(null);
      return;
    }
    setEditGoalError("");
    updateGoalMut.mutate(
      { id: g.id, data },
      {
        onSuccess: () => setEditingGoalId(null),
        onError: (err) => {
          const detail = (err as { response?: { data?: { detail?: string } } })
            ?.response?.data?.detail;
          setEditGoalError(detail || "Failed to update goal.");
        },
      },
    );
  };
  const budgetSummary = useBudgetSummary();
  const createBudgetMut = useCreateBudget();
  const updateBudgetMut = useUpdateBudget();
  const deleteBudgetMut = useDeleteBudget();

  const allGoals = goals.data ?? [];
  const activeGoals = allGoals.filter((g) => g.status === "active");
  const completedGoals = allGoals.filter((g) => g.status === "completed");
  const onTrackCount = activeGoals.filter((g) => g.progress_pct >= 75).length;
  const behindCount = activeGoals.filter((g) => g.progress_pct < 75 && g.progress_pct >= 40).length;

  const combinedProgress =
    activeGoals.length > 0
      ? activeGoals.reduce((s, g) => s + g.progress_pct, 0) / activeGoals.length
      : 0;

  const hasAccounts = networth.data &&
    (networth.data.breakdown.assets.length > 0 || networth.data.breakdown.liabilities.length > 0);

  // Budget data
  const bs = budgetSummary.data;
  const budgetsList = bs?.budgets ?? [];
  const existingCategories = new Set(budgetsList.map((b) => b.category));
  const availableCategories = CATEGORIES.filter((c) => !existingCategories.has(c));

  // Keep the new-budget category pinned to a selectable (not-yet-budgeted) option
  useEffect(() => {
    if (availableCategories.length > 0 && !availableCategories.includes(newBudget.category)) {
      setNewBudget((prev) => ({ ...prev, category: availableCategories[0] }));
    }
  }, [availableCategories, newBudget.category]);

  if (networth.isSuccess && !hasAccounts) {
    return (
      <Page maxWidth={520} style={{ paddingTop: m(40, 64) }}>
        <Card>
          <EmptyState
            icon="wallet"
            title="No accounts linked"
            body="Connect a bank account in Settings to start tracking your finances."
            action={
              <Button variant="primary" onClick={() => navigate("/settings")} style={{ marginTop: 6 }}>
                Go to Settings
              </Button>
            }
          />
        </Card>
      </Page>
    );
  }

  const selectTab = (v: TabKey) => {
    setTab(v);
    if (v === "retirement" && !retSavingsLoaded) {
      setRetSavingsLoaded(true);
      getAccountSummary().then((s) => {
        setRetInputs((prev) => ({
          ...prev,
          current_savings: prev.current_savings || String(Math.max(0, s.total_assets)),
        }));
      }).catch(() => {});
    }
  };

  const subtitle =
    tab === "goals"
      ? goals.isLoading
        ? "Loading…"
        : `${activeGoals.length} active · ${completedGoals.length} completed`
      : tab === "budgets"
      ? budgetSummary.isLoading
        ? "Loading…"
        : bs
        ? `${bs.categories_on_track} on track · ${bs.categories_warning} warning · ${bs.categories_exceeded} exceeded`
        : ""
      : retProjection
      ? retProjection.on_track
        ? "On track"
        : "Behind"
      : "Retirement projector";

  const createGoalNow = () => {
    if (!newGoal.name || !newGoal.target_amount) return;
    const data: {
      name: string;
      goal_type: string;
      target_amount: number;
      target_date?: string;
      linked_account_id?: number;
    } = {
      name: newGoal.name,
      goal_type: newGoal.goal_type,
      target_amount: parseFloat(newGoal.target_amount),
    };
    if (newGoal.target_date) data.target_date = newGoal.target_date;
    if (newGoal.linked_account_id) data.linked_account_id = parseInt(newGoal.linked_account_id, 10);
    createGoal.mutate(data, {
      onSuccess: () => {
        setNewGoal({ name: "", target_amount: "", target_date: "", goal_type: "savings", linked_account_id: "" });
      },
    });
  };

  const addBudgetNow = () => {
    if (!newBudget.monthly_limit || !availableCategories.includes(newBudget.category)) return;
    createBudgetMut.mutate(
      { category: newBudget.category, monthly_limit: parseFloat(newBudget.monthly_limit) },
      {
        onSuccess: () => {
          // Category is re-pinned by the effect once the budget list refreshes
          setNewBudget((prev) => ({ ...prev, monthly_limit: "" }));
        },
      }
    );
  };

  const accountOptions = (
    <>
      <option value="">Manual</option>
      {accounts.map((a) => (
        <option key={a.id} value={String(a.id)}>
          {a.name}
        </option>
      ))}
    </>
  );

  return (
    <Page>
      <PageHeader title="Goals" subtitle={subtitle} />
      <Tabs<TabKey>
        options={[
          { value: "goals", label: "Goals" },
          { value: "budgets", label: "Budgets" },
          { value: "retirement", label: "Retirement" },
        ]}
        value={tab}
        onChange={selectTab}
      />

      {tab === "retirement" ? (
        /* ── Retirement tab ─────────────────────────────────────── */
        <RetirementTab
          inputs={retInputs}
          setInputs={setRetInputs}
          projection={retProjection}
          setProjection={setRetProjection}
          loading={retLoading}
          setLoading={setRetLoading}
          error={retError}
          setError={setRetError}
          ai={retAI}
          setAI={setRetAI}
          aiLoading={retAILoading}
          setAILoading={setRetAILoading}
          aiRef={retAIRef}
          navigate={navigate}
          isMobile={isMobile}
        />
      ) : tab === "goals" ? (
        /* ── Goals tab ──────────────────────────────────────────── */
        <div style={{ display: "flex", flexWrap: "wrap", gap: m(16, 18), alignItems: "flex-start" }}>
          <div
            style={{
              flex: "3 1 440px",
              display: "grid",
              gridTemplateColumns: m("minmax(0, 1fr)", "repeat(auto-fill, minmax(min(300px, 100%), 1fr))"),
              gap: m(12, 16),
              minWidth: 0,
            }}
          >
            {goals.isLoading && (
              <Card style={{ gridColumn: "1 / -1" }}>
                <Muted center>Loading goals…</Muted>
              </Card>
            )}

            {goals.isError && (
              <Card style={{ gridColumn: "1 / -1" }}>
                <ErrorText center>Failed to load goals.</ErrorText>
              </Card>
            )}

            {!goals.isLoading && !goals.isError && activeGoals.map((g) => {
              const typeTone = TYPE_TONE[g.goal_type] || "pos";
              const status = getStatusLabel(g);
              const pct = Math.min(g.progress_pct, 100);
              const remaining = g.target_amount - g.current_amount;
              const isConfirming = confirmDeleteId === g.id;
              const isEditingGoal = editingGoalId === g.id;
              const editLinkIsAccount = editGoalLink !== "";
              return (
                <Card key={g.id} style={{ gap: 14 }}>
                  {/* Header: badges + name, edit/delete actions */}
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <Badge tone={typeTone}>{TYPE_LABELS[g.goal_type] || pretty(g.goal_type)}</Badge>
                        <Badge tone={status.tone}>{status.label}</Badge>
                      </div>
                      <span style={{ fontSize: m(16, 15), fontWeight: 600, overflowWrap: "anywhere" }}>{g.name}</span>
                      {g.auto_tracked && (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--muted)", overflowWrap: "anywhere" }}>
                          <Icon name="link" size={13} />
                          Auto · tracks {g.linked_account_name || "account"}
                        </span>
                      )}
                    </div>
                    {!isConfirming && (
                      <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                        <IconButton
                          icon={isEditingGoal ? "close" : "edit"}
                          label={isEditingGoal ? "Cancel edit" : "Edit goal"}
                          onClick={() => (isEditingGoal ? setEditingGoalId(null) : startGoalEdit(g))}
                        />
                        <IconButton icon="trash" label="Delete goal" tone="neg" onClick={() => setConfirmDeleteId(g.id)} />
                      </div>
                    )}
                  </div>

                  {/* Inline delete confirmation */}
                  {isConfirming && (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        flexWrap: "wrap",
                        padding: "10px 12px",
                        borderRadius: "var(--radius-md)",
                        background: "var(--neg-soft)",
                      }}
                    >
                      <span style={{ fontSize: 13, fontWeight: 500, color: "var(--neg)" }}>Delete this goal?</span>
                      <div style={{ display: "flex", gap: 6 }}>
                        <Button size="sm" variant="ghost" onClick={() => setConfirmDeleteId(null)}>
                          Cancel
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => {
                            deleteGoalMut.mutate(g.id, {
                              onSuccess: () => setConfirmDeleteId(null),
                            });
                          }}
                        >
                          Delete
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Progress */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 14, color: "var(--muted)" }}>
                        <span style={{ fontSize: m(20, 22), fontWeight: 700, color: "var(--text)", letterSpacing: "-0.01em" }}>
                          {fmt(g.current_amount)}
                        </span>{" "}
                        of {fmt(g.target_amount)}
                      </span>
                      <span style={{ fontSize: 15, fontWeight: 600 }}>{g.progress_pct.toFixed(0)}%</span>
                    </div>
                    <ProgressBar value={pct / 100} tone={typeTone} height={8} />
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--muted)", gap: 8, flexWrap: "wrap" }}>
                      <span>{fmt(Math.max(remaining, 0))} remaining</span>
                      {g.target_date && (
                        <span>
                          ETA {new Date(g.target_date).toLocaleDateString("en-US", { month: "short", year: "numeric" })}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Inline edit: account linking + manual progress */}
                  {isEditingGoal && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 12, paddingTop: 14, borderTop: "1px solid var(--border)" }}>
                      <Field
                        label="Track from account"
                        hint={editLinkIsAccount ? "Progress syncs from the account balance, so manual updates are off. Choose Manual to edit progress." : undefined}
                      >
                        <Select
                          value={editGoalLink}
                          onChange={(e) => {
                            setEditGoalLink(e.target.value);
                            setEditGoalError("");
                          }}
                        >
                          {accountOptions}
                        </Select>
                      </Field>
                      {!editLinkIsAccount && (
                        <Field label="Update progress">
                          <AffixInput
                            prefix="$"
                            placeholder={`Current: ${fmt(g.current_amount)}`}
                            value={editGoalAmount}
                            onChange={setEditGoalAmount}
                          />
                        </Field>
                      )}
                      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
                        <Button variant="ghost" onClick={() => setEditingGoalId(null)} style={isMobile ? { flex: 1 } : undefined}>
                          Cancel
                        </Button>
                        <Button
                          variant="primary"
                          onClick={() => saveGoalEdit(g)}
                          disabled={updateGoalMut.isPending}
                          style={isMobile ? { flex: 1 } : undefined}
                        >
                          {updateGoalMut.isPending ? "Saving…" : "Save"}
                        </Button>
                      </div>
                      {editGoalError && <ErrorText>{editGoalError}</ErrorText>}
                    </div>
                  )}
                </Card>
              );
            })}

            {!goals.isLoading && !goals.isError && activeGoals.length === 0 && (
              <Card style={{ gridColumn: "1 / -1" }}>
                <EmptyState
                  icon="target"
                  title="No active goals"
                  body="Create a goal to start tracking your progress toward it."
                />
              </Card>
            )}
          </div>

          {/* Side column: summary + add goal */}
          <div style={{ flex: "1 1 280px", display: "flex", flexDirection: "column", gap: m(16, 18), minWidth: 0 }}>
            <Card>
              <SectionHeader title="Summary" />
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <StatTile label="Active" value={String(activeGoals.length)} />
                <StatTile label="On track" value={String(onTrackCount)} tone="pos" />
                <StatTile label="Behind" value={String(behindCount)} tone="warn" />
                <StatTile label="Completed" value={String(completedGoals.length)} tone="pos" />
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 2 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                  <span style={{ color: "var(--muted)", fontWeight: 500 }}>Overall progress</span>
                  <span style={{ fontWeight: 600 }}>{combinedProgress.toFixed(0)}%</span>
                </div>
                <ProgressBar value={Math.min(combinedProgress, 100) / 100} tone="accent" />
              </div>
            </Card>

            <Card>
              <SectionHeader title="Add goal" />
              <Field label="Goal name">
                <TextInput
                  type="text"
                  placeholder="e.g. House down payment"
                  value={newGoal.name}
                  onChange={(e) => setNewGoal({ ...newGoal, name: e.target.value })}
                />
              </Field>
              <Field label="Target amount">
                <AffixInput
                  prefix="$"
                  placeholder="0"
                  value={newGoal.target_amount}
                  onChange={(v) => setNewGoal({ ...newGoal, target_amount: v })}
                />
              </Field>
              <Field label="Target date">
                <TextInput
                  type="date"
                  value={newGoal.target_date}
                  onChange={(e) => setNewGoal({ ...newGoal, target_date: e.target.value })}
                />
              </Field>
              <Field label="Type">
                <Select
                  value={newGoal.goal_type}
                  onChange={(e) => setNewGoal({ ...newGoal, goal_type: e.target.value })}
                >
                  <option value="savings">Savings</option>
                  <option value="debt_payoff">Debt payoff</option>
                  <option value="investment">Investment</option>
                  <option value="emergency_fund">Emergency fund</option>
                </Select>
              </Field>
              <Field label="Track from account">
                <Select
                  value={newGoal.linked_account_id}
                  onChange={(e) => setNewGoal({ ...newGoal, linked_account_id: e.target.value })}
                >
                  {accountOptions}
                </Select>
              </Field>
              <Button
                variant="primary"
                icon="plus"
                full
                onClick={createGoalNow}
                disabled={createGoal.isPending || !newGoal.name || !newGoal.target_amount}
                style={{ marginTop: 4 }}
              >
                {createGoal.isPending ? "Creating…" : "Create goal"}
              </Button>
              {createGoal.isError && <ErrorText>Failed to create goal.</ErrorText>}
            </Card>
          </div>
        </div>
      ) : (
        /* ── Budgets tab ────────────────────────────────────────── */
        <>
          {/* Add budget */}
          <Card>
            <SectionHeader title="Add a budget" />
            <div
              style={{
                display: "grid",
                gridTemplateColumns: m("minmax(0, 1fr) minmax(0, 1fr)", "minmax(160px, 240px) minmax(120px, 180px) auto"),
                gap: 12,
                alignItems: "end",
              }}
            >
              <Field label="Category">
                <Select
                  value={newBudget.category}
                  onChange={(e) => setNewBudget({ ...newBudget, category: e.target.value })}
                >
                  {availableCategories.map((c) => (
                    <option key={c} value={c}>{pretty(c)}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Monthly limit">
                <AffixInput
                  prefix="$"
                  placeholder="0"
                  value={newBudget.monthly_limit}
                  onChange={(v) => setNewBudget({ ...newBudget, monthly_limit: v })}
                />
              </Field>
              <Button
                variant="primary"
                icon="plus"
                onClick={addBudgetNow}
                disabled={
                  createBudgetMut.isPending ||
                  !newBudget.monthly_limit ||
                  !availableCategories.includes(newBudget.category)
                }
                style={isMobile ? { gridColumn: "1 / -1" } : { height: 42, justifySelf: "start" }}
              >
                {createBudgetMut.isPending ? "Adding…" : "Add budget"}
              </Button>
            </div>
            {createBudgetMut.isError && <ErrorText>Failed to add budget.</ErrorText>}
          </Card>

          {/* Budgets list */}
          <Card style={{ gap: 0 }}>
            <SectionHeader title="Monthly budgets" subtitle={budgetsList.length > 0 ? m("Tap a limit to change it", "Click a limit to change it") : undefined} />

            {bs && budgetsList.length > 0 && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8, marginTop: 12 }}>
                <StatTile label="Budgeted" value={fmt(bs.total_budgeted)} />
                <StatTile label="Spent" value={fmt(bs.total_spent)} />
                <StatTile label="Remaining" value={fmtSigned(bs.total_remaining)} tone={bs.total_remaining >= 0 ? "pos" : "neg"} />
              </div>
            )}

            {/* Column headers (hidden on mobile — rows stack) */}
            {!isMobile && budgetsList.length > 0 && !budgetSummary.isLoading && !budgetSummary.isError && (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: BUDGET_COLUMNS,
                  gap: 12,
                  padding: "16px 0 8px",
                  borderBottom: "1px solid var(--border)",
                  ...colHeader,
                }}
              >
                <span>Category</span>
                <span style={{ textAlign: "right" }}>Limit</span>
                <span style={{ textAlign: "right" }}>Spent</span>
                <span style={{ textAlign: "right" }}>Remaining</span>
                <span>Status</span>
                <span>Pace</span>
                <span></span>
              </div>
            )}

            {budgetSummary.isLoading ? (
              <Muted center pad>Loading budgets…</Muted>
            ) : budgetSummary.isError ? (
              <ErrorText center pad>Failed to load budgets.</ErrorText>
            ) : budgetsList.length === 0 ? (
              <EmptyState
                icon="wallet"
                title="No budgets yet"
                body="Add a budget above to start tracking spending limits by category."
              />
            ) : (
              budgetsList.map((b, i) => (
                <BudgetRow
                  key={b.id}
                  budget={b}
                  last={i === budgetsList.length - 1}
                  isEditing={editingId === b.id}
                  editLimit={editLimit}
                  isHovered={hoveredBudgetId === b.id}
                  onHover={(h) => setHoveredBudgetId(h ? b.id : null)}
                  onStartEdit={() => {
                    setEditingId(b.id);
                    setEditLimit(String(b.monthly_limit));
                  }}
                  onEditChange={setEditLimit}
                  onSaveEdit={() => {
                    if (!editLimit) return;
                    updateBudgetMut.mutate(
                      { id: b.id, data: { monthly_limit: parseFloat(editLimit) } },
                      { onSuccess: () => setEditingId(null) }
                    );
                  }}
                  onCancelEdit={() => setEditingId(null)}
                  onDelete={() => deleteBudgetMut.mutate(b.id)}
                  isMobile={isMobile}
                />
              ))
            )}

            {/* Unbudgeted spending */}
            {bs && bs.unbudgeted_spending > 0 && (
              <div
                style={{
                  marginTop: 14,
                  padding: "12px 14px",
                  borderRadius: "var(--radius-md)",
                  background: "var(--warn-soft)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                  fontSize: 13,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "baseline" }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 500, color: "var(--warn)" }}>
                    <Icon name="alert" size={15} />
                    Unbudgeted spending
                  </span>
                  <span style={{ fontWeight: 600, color: "var(--warn)", whiteSpace: "nowrap" }}>{fmt(bs.unbudgeted_spending)}</span>
                </div>
                {bs.unbudgeted_categories.length > 0 && (
                  <span style={{ color: "var(--muted)", fontSize: 12, lineHeight: 1.5, overflowWrap: "anywhere" }}>
                    {bs.unbudgeted_categories.map((c) => `${pretty(c.category)} (${fmt(c.spent)})`).join(", ")}
                  </span>
                )}
              </div>
            )}
          </Card>

          {/* AI Budget Coach */}
          <BudgetCoachPanel isMobile={isMobile} />
        </>
      )}
    </Page>
  );
}

// ── Small local helpers ─────────────────────────────────────────────

const BUDGET_COLUMNS = "minmax(0, 1.3fr) minmax(0, 0.9fr) minmax(0, 0.9fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.8fr) 32px";

const colHeader: CSSProperties = {
  fontSize: 11,
  fontWeight: 500,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--muted)",
};

function Muted({ children, center, pad }: { children: ReactNode; center?: boolean; pad?: boolean }) {
  return (
    <div style={{ fontSize: 13, color: "var(--muted)", textAlign: center ? "center" : undefined, padding: pad ? "28px 16px" : center ? "12px 0" : undefined }}>
      {children}
    </div>
  );
}

function ErrorText({ children, center, pad }: { children: ReactNode; center?: boolean; pad?: boolean }) {
  return (
    <div style={{ fontSize: 13, color: "var(--neg)", lineHeight: 1.5, textAlign: center ? "center" : undefined, padding: pad ? "28px 16px" : center ? "12px 0" : undefined }}>
      {children}
    </div>
  );
}

function IconButton({ icon, label, onClick, tone }: { icon: IconName; label: string; onClick: () => void; tone?: "neg" }) {
  const isMobile = useIsMobile();
  const size = isMobile ? 44 : 34;
  return (
    <button
      aria-label={label}
      title={label}
      onClick={onClick}
      style={{
        width: size,
        height: size,
        borderRadius: 10,
        border: "1px solid var(--border)",
        background: "transparent",
        color: tone === "neg" ? "var(--neg)" : "var(--muted)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: "pointer",
        flexShrink: 0,
      }}
      onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-2)")}
      onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
    >
      <Icon name={icon} size={16} />
    </button>
  );
}

/** Number input with a "$" / "%" adornment inside the field. */
function AffixInput({
  value,
  onChange,
  prefix,
  suffix,
  placeholder,
  autoFocus,
  onKeyDown,
  style,
}: {
  value: string;
  onChange: (v: string) => void;
  prefix?: string;
  suffix?: string;
  placeholder?: string;
  autoFocus?: boolean;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  style?: CSSProperties;
}) {
  const affix: CSSProperties = { position: "absolute", top: "50%", transform: "translateY(-50%)", fontSize: 14, color: "var(--muted)", pointerEvents: "none" };
  return (
    <div style={{ position: "relative", minWidth: 0, ...style }}>
      {prefix && <span style={{ ...affix, left: 12 }}>{prefix}</span>}
      <TextInput
        type="number"
        inputMode="decimal"
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onKeyDown={onKeyDown}
        onChange={(e) => onChange(e.target.value)}
        style={{ paddingLeft: prefix ? 26 : 12, paddingRight: suffix ? 32 : 12 }}
      />
      {suffix && <span style={{ ...affix, right: 12 }}>{suffix}</span>}
    </div>
  );
}

function CategoryPill({ category }: { category: string }) {
  const c = getCategoryStyle(category);
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        height: 24,
        padding: "0 10px",
        borderRadius: 999,
        background: c.bg,
        color: c.text,
        fontSize: 12,
        fontWeight: 600,
        whiteSpace: "nowrap",
        maxWidth: "100%",
        overflow: "hidden",
        textOverflow: "ellipsis",
      }}
    >
      {pretty(category)}
    </span>
  );
}

// ── Sub-components ──────────────────────────────────────────────────

function RetirementTab({
  inputs,
  setInputs,
  projection,
  setProjection,
  loading,
  setLoading,
  error,
  setError,
  ai,
  setAI,
  aiLoading,
  setAILoading,
  aiRef,
  navigate,
  isMobile = false,
}: {
  inputs: { current_age: string; retirement_age: string; current_savings: string; monthly_contribution: string; expected_return: string; monthly_budget: string };
  setInputs: React.Dispatch<React.SetStateAction<typeof inputs>>;
  projection: RetirementProjection | null;
  setProjection: (p: RetirementProjection | null) => void;
  loading: boolean;
  setLoading: (b: boolean) => void;
  error: string;
  setError: (s: string) => void;
  ai: string;
  setAI: (s: string) => void;
  aiLoading: boolean;
  setAILoading: (b: boolean) => void;
  aiRef: React.RefObject<HTMLDivElement>;
  navigate: (path: string) => void;
  isMobile?: boolean;
}) {
  const m = <T,>(mobile: T, desktop: T): T => (isMobile ? mobile : desktop);
  const canCalculate =
    inputs.current_age && inputs.retirement_age && inputs.current_savings &&
    inputs.monthly_contribution && inputs.expected_return && inputs.monthly_budget;

  const handleCalculate = async () => {
    if (!canCalculate) return;
    setLoading(true);
    setError("");
    setAI("");
    try {
      const data = {
        current_age: parseInt(inputs.current_age),
        retirement_age: parseInt(inputs.retirement_age),
        current_savings: parseFloat(inputs.current_savings),
        monthly_contribution: parseFloat(inputs.monthly_contribution),
        expected_annual_return: parseFloat(inputs.expected_return) / 100,
        retirement_monthly_expense: parseFloat(inputs.monthly_budget),
      };
      const result = await getRetirementProjection(data);
      setProjection(result);

      // Auto-fetch AI analysis
      setAILoading(true);
      try {
        const aiResult = await getRetirementAIAnalysis({
          ...data,
          total_at_retirement: result.total_at_retirement,
          required_nest_egg: result.required_nest_egg,
          on_track: result.on_track,
          shortfall: result.shortfall,
          current_monthly_contribution_result: result.current_monthly_contribution,
          needed_monthly_contribution: result.needed_monthly_contribution,
          contribution_gap: result.contribution_gap,
        });
        setAI(aiResult.analysis);
        setTimeout(() => aiRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
      } catch {
        setAI("Failed to load AI analysis.");
      } finally {
        setAILoading(false);
      }
    } catch (e: any) {
      setError(e.response?.data?.detail || "Failed to calculate projection.");
    } finally {
      setLoading(false);
    }
  };

  const surplus = projection ? projection.total_at_retirement - projection.required_nest_egg : 0;
  const axisTick = { fill: "var(--muted)", fontSize: 12 };

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: m(16, 18), alignItems: "flex-start" }}>
      {/* Inputs */}
      <Card style={{ flex: "1 1 280px" }}>
        <SectionHeader title="Inputs" subtitle="Your numbers, today" />
        <div style={{ display: "grid", gridTemplateColumns: m("1fr 1fr", "1fr"), gap: 12 }}>
          <RetInput label="Current age" value={inputs.current_age} onChange={(v) => setInputs({ ...inputs, current_age: v })} />
          <RetInput label="Retirement age" value={inputs.retirement_age} onChange={(v) => setInputs({ ...inputs, retirement_age: v })} />
        </div>
        <RetInput label="Current savings" value={inputs.current_savings} onChange={(v) => setInputs({ ...inputs, current_savings: v })} prefix="$" />
        <RetInput label="Monthly contribution" value={inputs.monthly_contribution} onChange={(v) => setInputs({ ...inputs, monthly_contribution: v })} prefix="$" />
        <RetInput label="Expected return" value={inputs.expected_return} onChange={(v) => setInputs({ ...inputs, expected_return: v })} suffix="%" />
        <RetInput label="Monthly budget in retirement" value={inputs.monthly_budget} onChange={(v) => setInputs({ ...inputs, monthly_budget: v })} prefix="$" />

        <Button
          variant="primary"
          full
          onClick={handleCalculate}
          disabled={loading || !canCalculate}
          style={{ marginTop: 4 }}
        >
          {loading ? "Calculating…" : "Calculate"}
        </Button>
        {error && <ErrorText>{error}</ErrorText>}
      </Card>

      <div style={{ flex: "3 1 440px", display: "flex", flexDirection: "column", gap: m(16, 18), minWidth: 0 }}>
        {/* Projection summary */}
        {projection ? (
          <Card style={{ gap: 16 }}>
            <SectionHeader title="Projection summary" />
            <div style={{ display: "flex", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
              <Stat
                label={`At retirement (age ${inputs.retirement_age})`}
                value={fmt(projection.total_at_retirement)}
                size={isMobile ? "lg" : "xl"}
              />
              <Badge tone={projection.on_track ? "pos" : "neg"} style={{ marginBottom: isMobile ? 4 : 8 }}>
                {projection.on_track ? "On track" : "Behind"}
              </Badge>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: m("1fr 1fr", "repeat(3, minmax(0, 1fr))"), gap: 8 }}>
              <StatTile label="Required (4% rule)" value={fmt(projection.required_nest_egg)} />
              <StatTile
                label={surplus >= 0 ? "Surplus" : "Shortfall"}
                value={`${surplus >= 0 ? "+" : "−"}${fmt(Math.abs(surplus))}`}
                tone={surplus >= 0 ? "pos" : "neg"}
              />
              <StatTile label="Years to retirement" value={String(projection.years_to_retirement)} />
            </div>

            {projection.contribution_gap > 0 && (
              <div
                style={{
                  display: "flex",
                  gap: 10,
                  alignItems: "flex-start",
                  padding: "12px 14px",
                  borderRadius: "var(--radius-md)",
                  background: "var(--neg-soft)",
                  fontSize: 13,
                  lineHeight: 1.5,
                }}
              >
                <span style={{ color: "var(--neg)", flexShrink: 0, marginTop: 1 }}>
                  <Icon name="alert" size={16} />
                </span>
                <span>
                  <span style={{ color: "var(--neg)", fontWeight: 500 }}>
                    Increase your monthly contribution by {fmt(projection.contribution_gap)} to get on track.
                  </span>{" "}
                  <span style={{ color: "var(--muted)" }}>
                    You need {fmt(projection.needed_monthly_contribution)}/mo; you're putting in {fmt(projection.current_monthly_contribution)}/mo.
                  </span>
                </span>
              </div>
            )}
          </Card>
        ) : (
          <Card>
            <EmptyState
              icon="trend"
              title="See your retirement projection"
              body="Fill in the inputs and calculate to see your projected balance at retirement and how it compares with what you'll need."
            />
          </Card>
        )}

        {/* Chart */}
        {projection && projection.yearly_projection.length > 0 && (
          <Card>
            <SectionHeader title="Projected balance" subtitle="By age" />
            <div style={{ marginLeft: -8 }}>
              <ResponsiveContainer width="100%" height={m(220, 280)}>
                <ComposedChart data={projection.yearly_projection} margin={{ top: 16, right: m(8, 16), bottom: 0, left: 0 }}>
                  <CartesianGrid stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="age" tick={axisTick} tickLine={false} axisLine={false} />
                  <YAxis
                    tickFormatter={(v) =>
                      Math.abs(v) >= 1_000_000
                        ? `$${(v / 1_000_000).toFixed(1)}M`
                        : `$${Math.round(v / 1000)}k`
                    }
                    tick={axisTick}
                    tickLine={false}
                    axisLine={false}
                    width={m(52, 64)}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "var(--surface)",
                      border: "1px solid var(--border)",
                      borderRadius: 12,
                      fontSize: 13,
                      color: "var(--text)",
                      boxShadow: "var(--shadow-pop)",
                    }}
                    labelStyle={{ color: "var(--muted)", marginBottom: 2 }}
                    itemStyle={{ color: "var(--text)" }}
                    cursor={{ stroke: "var(--border-strong)" }}
                    formatter={(value: number) => [fmt(value), "Balance"]}
                    labelFormatter={(label) => `Age ${label}`}
                  />
                  <ReferenceLine
                    y={projection.required_nest_egg}
                    stroke="var(--muted)"
                    strokeDasharray="6 4"
                    strokeWidth={1.5}
                    label={{
                      value: `Target ${fmt(projection.required_nest_egg)}`,
                      position: "insideTopLeft",
                      fill: "var(--muted)",
                      fontSize: 12,
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="balance"
                    stroke="var(--accent)"
                    strokeWidth={2.5}
                    fill="var(--accent-soft)"
                    fillOpacity={1}
                    dot={false}
                    activeDot={{ r: 4, stroke: "var(--accent)", strokeWidth: 2, fill: "var(--surface)" }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </Card>
        )}

        {/* AI analysis */}
        {(aiLoading || ai) && (
          <div ref={aiRef}>
            <Card>
              <SectionHeader icon="spark" title="AI analysis" />
              <div style={{ fontSize: 14, lineHeight: 1.6, color: "var(--text)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                {aiLoading ? <span style={{ color: "var(--muted)" }}>Advisor is analyzing…</span> : ai}
              </div>
              {ai && !aiLoading && (
                <div>
                  <Button variant="secondary" full={isMobile} onClick={() => navigate("/advisor")}>
                    Ask a follow-up in Advisor
                    <Icon name="chevron" size={16} />
                  </Button>
                </div>
              )}
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}

function RetInput({
  label,
  value,
  onChange,
  prefix,
  suffix,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  prefix?: string;
  suffix?: string;
}) {
  return (
    <Field label={label}>
      <AffixInput value={value} onChange={onChange} prefix={prefix} suffix={suffix} />
    </Field>
  );
}

function BudgetRow({
  budget,
  last,
  isEditing,
  editLimit,
  isHovered,
  onHover,
  onStartEdit,
  onEditChange,
  onSaveEdit,
  onCancelEdit,
  onDelete,
  isMobile = false,
}: {
  budget: BudgetItem;
  last: boolean;
  isEditing: boolean;
  editLimit: string;
  isHovered: boolean;
  onHover: (h: boolean) => void;
  onStartEdit: () => void;
  onEditChange: (v: string) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onDelete: () => void;
  isMobile?: boolean;
}) {
  const tone: Tone = STATUS_TONE[budget.status] || "neutral";
  const pct = Math.min(budget.percent_used, 100);

  const paceText =
    budget.status === "EXCEEDED"
      ? `Over by ${fmt(Math.abs(budget.remaining))}`
      : `${fmt(budget.projected_spending)}/mo projected`;

  const keyHandler = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") onSaveEdit();
    if (e.key === "Escape") onCancelEdit();
  };

  const limitCell = isEditing ? (
    <span style={{ display: "inline-flex", gap: 6, alignItems: "center", justifyContent: "flex-end" }}>
      <AffixInput
        prefix="$"
        value={editLimit}
        onChange={onEditChange}
        onKeyDown={keyHandler}
        autoFocus
        style={{ width: isMobile ? 116 : 104 }}
      />
      <button
        aria-label="Save limit"
        onClick={onSaveEdit}
        style={{
          width: isMobile ? 44 : 34,
          height: isMobile ? 44 : 34,
          borderRadius: 10,
          border: "none",
          background: "var(--accent)",
          color: "var(--on-accent)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: "pointer",
          flexShrink: 0,
        }}
      >
        <Icon name="check" size={16} />
      </button>
    </span>
  ) : (
    <button
      onClick={onStartEdit}
      title="Edit limit"
      style={{
        background: "transparent",
        border: "none",
        padding: isMobile ? "10px 0" : "4px 0",
        color: "var(--text)",
        fontSize: "inherit",
        fontWeight: "inherit",
        cursor: "pointer",
        textDecoration: "underline dotted",
        textDecorationColor: "var(--faint)",
        textUnderlineOffset: 3,
        whiteSpace: "nowrap",
      }}
    >
      {fmt(budget.monthly_limit)}
    </button>
  );

  const deleteBtn = (
    <button
      aria-label={`Delete ${pretty(budget.category)} budget`}
      title="Delete budget"
      onClick={onDelete}
      style={{
        width: isMobile ? 44 : 32,
        height: isMobile ? 44 : 32,
        borderRadius: 10,
        border: "none",
        background: isHovered ? "var(--neg-soft)" : "transparent",
        color: isHovered ? "var(--neg)" : "var(--faint)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: "pointer",
        flexShrink: 0,
      }}
    >
      <Icon name="trash" size={15} />
    </button>
  );

  const remainingColor = budget.remaining >= 0 ? "var(--pos)" : "var(--neg)";

  if (isMobile) {
    // Stacked row: category + spent / limit, then the bar, then remaining · status · pace.
    return (
      <div
        onMouseEnter={() => onHover(true)}
        onMouseLeave={() => onHover(false)}
        style={{
          padding: "12px 0",
          borderBottom: last ? "none" : "1px solid var(--border)",
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <span style={{ minWidth: 0 }}>
            <CategoryPill category={budget.category} />
          </span>
          <span style={{ display: "flex", alignItems: "center", gap: 4, whiteSpace: "nowrap", flexShrink: 0, fontSize: 15, fontWeight: 600 }}>
            <span>{fmt(budget.spent_this_month)}</span>
            <span style={{ color: "var(--muted)", fontWeight: 400 }}>of</span>
            <span style={{ fontWeight: 500 }}>{limitCell}</span>
            {!isEditing && deleteBtn}
          </span>
        </div>
        <ProgressBar value={pct / 100} tone={tone} height={8} />
        <div style={{ display: "flex", alignItems: "center", gap: "6px 10px", fontSize: 13, flexWrap: "wrap" }}>
          <Badge tone={tone}>{pretty(budget.status)}</Badge>
          <span style={{ color: remainingColor, fontWeight: 500, whiteSpace: "nowrap" }}>
            {fmtSigned(budget.remaining)} left
          </span>
          <span style={{ color: "var(--muted)", whiteSpace: "nowrap" }}>{paceText}</span>
        </div>
      </div>
    );
  }

  return (
    <div
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      style={{
        padding: "10px 0",
        minHeight: 52,
        borderBottom: last ? "none" : "1px solid var(--border)",
        display: "grid",
        gridTemplateColumns: BUDGET_COLUMNS,
        gap: 12,
        fontSize: 14,
        alignItems: "center",
      }}
    >
      <span style={{ minWidth: 0 }}>
        <CategoryPill category={budget.category} />
      </span>
      <span style={{ textAlign: "right", fontWeight: 500 }}>{limitCell}</span>
      <span style={{ textAlign: "right", fontWeight: 600, whiteSpace: "nowrap" }}>{fmt(budget.spent_this_month)}</span>
      <span style={{ textAlign: "right", fontWeight: 600, whiteSpace: "nowrap", color: remainingColor }}>
        {fmtSigned(budget.remaining)}
      </span>
      <span>
        <Badge tone={tone}>{pretty(budget.status)}</Badge>
      </span>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
        <ProgressBar value={pct / 100} tone={tone} />
        <span style={{ fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{paceText}</span>
      </div>
      <span style={{ display: "flex", justifyContent: "flex-end" }}>{deleteBtn}</span>
    </div>
  );
}

function BudgetCoachPanel({ isMobile = false }: { isMobile?: boolean }) {
  const m = <T,>(mobile: T, desktop: T): T => (isMobile ? mobile : desktop);
  const coach = useBudgetCoach();
  const generate = useGenerateBudgetCoach();

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ income: "", fixed: "", trigger: "" });
  const prefilledRef = useRef(false);

  const plan = coach.data?.plan ?? null;

  // Pre-fill the form once: from the stored plan inputs when a plan exists,
  // otherwise from the backend-suggested defaults.
  useEffect(() => {
    if (coach.isSuccess && coach.data && !prefilledRef.current) {
      prefilledRef.current = true;
      const p = coach.data.plan;
      if (p) {
        setForm({
          income: String(p.monthly_income),
          fixed: String(p.fixed_expenses),
          trigger: p.spending_trigger,
        });
      } else {
        setForm({
          income: String(coach.data.defaults.suggested_income),
          fixed: String(coach.data.defaults.suggested_fixed_expenses),
          trigger: "",
        });
      }
    }
  }, [coach.isSuccess, coach.data]);

  const canGenerate = form.income !== "" && form.fixed !== "" && form.trigger.trim() !== "";

  const handleGenerate = () => {
    if (!canGenerate || generate.isPending) return;
    generate.mutate(
      {
        monthly_income: parseFloat(form.income),
        fixed_expenses: parseFloat(form.fixed),
        spending_trigger: form.trigger.trim(),
      },
      { onSuccess: () => setShowForm(false) }
    );
  };

  const sectionLabel: CSSProperties = {
    fontSize: 14,
    fontWeight: 600,
    color: "var(--text)",
    margin: "4px 0 0",
  };

  const block: CSSProperties = { display: "flex", flexDirection: "column", gap: 8, maxWidth: 680 };

  const renderForm = () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 560 }}>
      <div style={{ fontSize: 14, color: "var(--muted)", lineHeight: 1.5 }}>
        A budget built for your real life — no shame, no guilt.
      </div>
      <div style={{ display: "grid", gridTemplateColumns: m("minmax(0, 1fr)", "1fr 1fr"), gap: 12 }}>
        <Field label="Monthly income">
          <AffixInput prefix="$" value={form.income} onChange={(v) => setForm({ ...form, income: v })} />
        </Field>
        <Field label="Fixed monthly expenses">
          <AffixInput prefix="$" value={form.fixed} onChange={(v) => setForm({ ...form, fixed: v })} />
        </Field>
      </div>
      <Field label="My biggest spending trigger">
        <TextArea
          value={form.trigger}
          onChange={(e) => setForm({ ...form, trigger: e.target.value })}
          placeholder="Late-night food delivery when I'm stressed"
          rows={2}
          style={{ minHeight: 72 }}
        />
      </Field>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Button
          variant="primary"
          icon="spark"
          onClick={handleGenerate}
          disabled={generate.isPending || !canGenerate}
          full={isMobile}
        >
          {generate.isPending ? "Coaching in progress…" : "Generate my plan"}
        </Button>
        {plan && !generate.isPending && (
          <Button variant="secondary" onClick={() => setShowForm(false)} full={isMobile}>
            Cancel, keep current plan
          </Button>
        )}
      </div>
      {generate.isPending && (
        <div style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>
          Your coach is building a plan around your real numbers. This takes about a minute.
        </div>
      )}
      {generate.isError && !generate.isPending && (
        <ErrorText>
          Failed to generate your plan.{" "}
          <LinkButton onClick={handleGenerate} style={{ padding: 0 }}>Retry</LinkButton>
        </ErrorText>
      )}
    </div>
  );

  const renderPlan = () => {
    if (!plan) return null;
    const alloc = plan.content.allocation;
    const cells: { label: string; pct: number; amount: number; tone?: Tone }[] = [
      { label: "Needs", pct: alloc.needs_pct, amount: alloc.needs_amount },
      { label: "Wants", pct: alloc.wants_pct, amount: alloc.wants_amount, tone: "violet" },
      { label: "Savings", pct: alloc.savings_pct, amount: alloc.savings_amount, tone: "pos" },
    ];

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        {/* Summary */}
        <div style={{ fontSize: 14, color: "var(--text)", lineHeight: 1.6, maxWidth: 680 }}>
          {plan.content.summary}
        </div>

        {/* Allocation */}
        <div style={block}>
          <h3 style={sectionLabel}>Allocation</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8, maxWidth: 560 }}>
            {cells.map((c) => (
              <StatTile key={c.label} label={c.label} value={`${c.pct}%`} sub={`${fmt(c.amount)}/mo`} tone={c.tone} />
            ))}
          </div>
          {alloc.note && (
            <div style={{ fontSize: 13, color: "var(--muted)", maxWidth: 560, lineHeight: 1.5 }}>{alloc.note}</div>
          )}
        </div>

        {/* Category limits */}
        {plan.content.category_limits.length > 0 && (
          <div style={block}>
            <h3 style={sectionLabel}>Category limits</h3>
            <div style={{ background: "var(--surface-2)", borderRadius: "var(--radius-md)", padding: "4px 14px" }}>
              {!isMobile && (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "150px 100px 1fr",
                    gap: 12,
                    padding: "8px 0",
                    borderBottom: "1px solid var(--border)",
                    ...colHeader,
                  }}
                >
                  <span>Category</span>
                  <span style={{ textAlign: "right" }}>Limit</span>
                  <span>Why</span>
                </div>
              )}
              {plan.content.category_limits.map((c, i) => {
                const divider = i < plan.content.category_limits.length - 1 ? "1px solid var(--border)" : "none";
                return isMobile ? (
                  <div key={i} style={{ padding: "10px 0", borderBottom: divider, display: "flex", flexDirection: "column", gap: 4 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <span style={{ minWidth: 0 }}><CategoryPill category={c.category} /></span>
                      <span style={{ fontWeight: 600, fontSize: 15, whiteSpace: "nowrap" }}>{fmt(c.monthly_limit)}</span>
                    </div>
                    <div style={{ color: "var(--muted)", lineHeight: 1.5, fontSize: 13 }}>{c.rationale}</div>
                  </div>
                ) : (
                  <div
                    key={i}
                    style={{
                      padding: "10px 0",
                      borderBottom: divider,
                      display: "grid",
                      gridTemplateColumns: "150px 100px 1fr",
                      gap: 12,
                      fontSize: 13,
                      alignItems: "baseline",
                    }}
                  >
                    <span style={{ minWidth: 0 }}><CategoryPill category={c.category} /></span>
                    <span style={{ fontWeight: 600, fontSize: 14, textAlign: "right", whiteSpace: "nowrap" }}>{fmt(c.monthly_limit)}</span>
                    <span style={{ color: "var(--muted)", lineHeight: 1.5 }}>{c.rationale}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Weekly review ritual */}
        {plan.content.weekly_review.length > 0 && (
          <div style={block}>
            <h3 style={sectionLabel}>Weekly review ritual</h3>
            {plan.content.weekly_review.map((step, i) => (
              <div key={i} style={{ display: "flex", gap: 10, fontSize: 14, lineHeight: 1.5, alignItems: "flex-start" }}>
                <span
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 999,
                    background: "var(--accent-soft)",
                    color: "var(--accent)",
                    fontSize: 12,
                    fontWeight: 600,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                    marginTop: 1,
                  }}
                >
                  {i + 1}
                </span>
                <span>{step}</span>
              </div>
            ))}
          </div>
        )}

        {/* Guilt-free rules */}
        {plan.content.guilt_free_rules.length > 0 && (
          <div style={block}>
            <h3 style={sectionLabel}>Guilt-free rules</h3>
            {plan.content.guilt_free_rules.map((rule, i) => (
              <div key={i} style={{ display: "flex", gap: 10, fontSize: 14, lineHeight: 1.5, alignItems: "flex-start" }}>
                <span style={{ color: "var(--pos)", flexShrink: 0, marginTop: 2 }}>
                  <Icon name="check" size={16} />
                </span>
                <span>{rule}</span>
              </div>
            ))}
          </div>
        )}

        {/* Decline scripts */}
        {plan.content.decline_scripts.length > 0 && (
          <div style={block}>
            <h3 style={sectionLabel}>How to say no</h3>
            {plan.content.decline_scripts.map((script, i) => (
              <div
                key={i}
                style={{
                  fontSize: 14,
                  fontStyle: "italic",
                  lineHeight: 1.5,
                  padding: "10px 14px",
                  borderRadius: "var(--radius-md)",
                  background: "var(--surface-2)",
                }}
              >
                “{script}”
              </div>
            ))}
          </div>
        )}

        {/* Footer */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, paddingTop: 14, borderTop: "1px solid var(--border)", flexWrap: "wrap" }}>
          <span style={{ fontSize: 13, color: "var(--muted)" }}>
            Generated{" "}
            {new Date(plan.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
          </span>
          <Button
            variant="secondary"
            size="sm"
            icon="refresh"
            onClick={() => {
              setForm({
                income: String(plan.monthly_income),
                fixed: String(plan.fixed_expenses),
                trigger: plan.spending_trigger,
              });
              setShowForm(true);
            }}
          >
            Update plan
          </Button>
        </div>
      </div>
    );
  };

  return (
    <Card style={{ gap: 16 }}>
      <SectionHeader icon="spark" title="Shame-free budget" subtitle="AI coach" />

      {coach.isLoading ? (
        <Muted center pad>Loading your coach…</Muted>
      ) : coach.isError ? (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10, padding: "20px 0" }}>
          <ErrorText center>Failed to load the budget coach.</ErrorText>
          <Button size="sm" variant="secondary" icon="refresh" onClick={() => coach.refetch()}>
            Retry
          </Button>
        </div>
      ) : plan && !showForm ? (
        renderPlan()
      ) : (
        renderForm()
      )}
    </Card>
  );
}
