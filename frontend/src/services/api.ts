import axios from "axios";

const API_BASE = `${import.meta.env.VITE_API_BASE ?? "http://localhost:8101"}/api/v1`;

const api = axios.create({
  baseURL: API_BASE,
  headers: {
    "Content-Type": "application/json",
  },
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const message =
      error.response?.data?.detail ||
      error.response?.data?.message ||
      error.message ||
      "An unexpected error occurred";

    console.error("[API Error]", message);
    return Promise.reject(error);
  }
);

export default api;

// ── Types ──────────────────────────────────────────────────────────

export interface Account {
  account_id: number;
  name: string;
  type: string;
  balance: number;
  source?: string;
  last_updated?: string | null;
  last_synced?: string | null;
  group?: AccountGroup | null;
}

/** How the home page splits money: matches account_group() on the backend. */
export type AccountGroup = "cash" | "investments" | "property" | "credit" | "loans";

export interface NetWorthMonth {
  month: string; // "2026-10"
  date: string; // month end, or today for the current month
  is_current: boolean;
  estimated: boolean;
  cash: number;
  investments: number;
  property: number;
  credit: number;
  loans: number;
  assets: number;
  liabilities: number;
  net_worth: number;
}

export interface NetWorthMonthly {
  history_start: string;
  investments_tracked_from: string | null;
  months: NetWorthMonth[];
}

export interface AccountDetail {
  id: number;
  name: string;
  official_name: string | null;
  type: string;
  subtype: string | null;
  current_balance: number | null;
  available_balance: number | null;
  currency: string;
  institution_name: string | null;
  last_synced: string | null;
  created_at: string;
  source: string;
  last_updated: string | null;
  notes: string | null;
  interest_rate: number | null;
  min_payment: number | null;
  is_business: boolean;
  company_id: string | null;
}

export interface ManualAccountCreate {
  name: string;
  type: string;
  subtype?: string;
  balance: number;
  institution_name?: string;
  interest_rate?: number;
  min_payment?: number;
  notes?: string;
}

export interface ManualAccountUpdate {
  balance?: number;
  name?: string;
  institution_name?: string;
  interest_rate?: number;
  min_payment?: number;
  notes?: string;
}

export interface AccountSummary {
  total_assets: number;
  total_liabilities: number;
  net_worth: number;
  account_count: number;
}

export interface NetWorthCurrent {
  total_assets: number;
  total_liabilities: number;
  net_worth: number;
  breakdown: {
    assets: Account[];
    liabilities: Account[];
    /** Owned property, land and other real-world assets (see /assets). */
    properties?: PropertyEntry[];
  };
}

export interface PropertyEntry {
  asset_id: number;
  name: string;
  type: AssetType;
  balance: number;
  last_updated: string | null;
  group: "property";
}

export interface NetWorthSnapshot {
  id: number;
  date: string;
  total_assets: number;
  total_liabilities: number;
  net_worth: number;
  created_at: string;
}

export interface Transaction {
  id: number;
  account_id: number;
  amount: number;
  date: string;
  name: string;
  merchant_name: string | null;
  category: string | null;
  subcategory: string | null;
  pending: boolean;
  notes: string | null;
  tags: string | null;
  plaid_category: string | null;
  created_at: string;
}

export interface TransactionPage {
  items: Transaction[];
  total: number;
  page: number;
  limit: number;
  pages: number;
  // Money totals across the entire filtered set, not just this page
  total_in: number;
  total_out: number;
  net: number;
}

export interface TransactionSummary {
  start_date: string;
  end_date: string;
  total_income: number;
  total_spending: number;
  net: number;
  transaction_count: number;
}

export interface Goal {
  id: number;
  name: string;
  description: string | null;
  goal_type: string;
  target_amount: number;
  current_amount: number;
  target_date: string | null;
  status: string;
  progress_pct: number;
  linked_account_id: number | null;
  linked_account_name: string | null;
  auto_tracked: boolean;
  created_at: string;
  updated_at: string;
}

export interface BudgetItem {
  id: number;
  category: string;
  monthly_limit: number;
  is_active: boolean;
  spent_this_month: number;
  remaining: number;
  percent_used: number;
  status: "ON_TRACK" | "WARNING" | "EXCEEDED";
  transaction_count: number;
  days_remaining_in_month: number;
  projected_spending: number;
  created_at: string;
  updated_at: string;
}

export interface BudgetSummary {
  month: string;
  total_budgeted: number;
  total_spent: number;
  total_remaining: number;
  categories_on_track: number;
  categories_warning: number;
  categories_exceeded: number;
  unbudgeted_spending: number;
  unbudgeted_categories: { category: string; spent: number }[];
  budgets: BudgetItem[];
}

// ── API Functions ──────────────────────────────────────────────────

// Net Worth
export const getNetworthCurrent = () =>
  api.get<NetWorthCurrent>("/networth/current").then((r) => r.data);

export const getNetworthHistory = (period: "7d" | "30d" | "90d" | "1y" | "all") =>
  api.get<NetWorthSnapshot[]>("/networth/history", { params: { period } }).then((r) => r.data);

export const getNetworthMonthly = (months = 24) =>
  api.get<NetWorthMonthly>("/networth/monthly", { params: { months } }).then((r) => r.data);

export const takeSnapshot = () =>
  api.post<NetWorthSnapshot>("/networth/snapshot").then((r) => r.data);

export interface SchedulerStatus {
  enabled: boolean;
  next_run: string | null;
  last_run: string | null;
  total_snapshots: number;
}

export const getSchedulerStatus = () =>
  api.get<SchedulerStatus>("/networth/scheduler-status").then((r) => r.data);

// Net Worth Milestones
export interface Milestone {
  label: string;
  target: number;
  reached: boolean;
  reached_date: string | null;
  progress_pct: number;
}

export interface NextMilestone {
  label: string;
  target: number;
  remaining: number;
  progress_pct: number;
}

export interface MilestonesResponse {
  current_net_worth: number;
  milestones: Milestone[];
  next_milestone: NextMilestone | null;
}

export const getMilestones = () =>
  api.get<MilestonesResponse>("/networth/milestones").then((r) => r.data);

// Wealth Score
export interface WealthScoreComponent {
  name: string;
  score: number;
  max: number;
  weighted: number;
  detail: string;
}

export interface WealthScoreResponse {
  score: number;
  grade: string;
  components: WealthScoreComponent[];
  ai_summary: string;
}

export const getWealthScore = () =>
  api.get<WealthScoreResponse>("/networth/wealth-score").then((r) => r.data);

// Transactions
export interface TransactionParams {
  page?: number;
  limit?: number;
  account_id?: number;
  category?: string;
  start_date?: string;
  end_date?: string;
  search?: string;
  flow?: "income" | "expense";
}

export const getTransactions = (params?: TransactionParams) =>
  api.get<TransactionPage>("/transactions", { params }).then((r) => r.data);

export const getTransactionSummary = (start_date: string, end_date: string, account_id?: number) =>
  api.get<TransactionSummary>("/transactions/summary", {
    params: { start_date, end_date, ...(account_id ? { account_id } : {}) },
  }).then((r) => r.data);

export const updateTransaction = (id: number, data: { notes?: string; tags?: string; category?: string }) =>
  api.patch<Transaction>(`/transactions/${id}`, data).then((r) => r.data);

export const recategorizeTransactions = () =>
  api.post<{ updated: number; total: number }>("/transactions/recategorize").then((r) => r.data);

// Calendar / Monthly P&L
export interface CalendarMonth {
  year: number;
  month: number;
  label: string;
  total_income: number;
  total_spending: number;
  net: number;
  transaction_count: number;
}

export interface CalendarResponse {
  months: CalendarMonth[];
}

export interface CalendarCategoryItem {
  category: string;
  amount: number;
  is_income: boolean;
  transaction_count: number;
}

export interface CalendarTopTx {
  id: number;
  name: string;
  amount: number;
  date: string;
  category: string;
}

export interface CalendarTransferTx extends CalendarTopTx {
  direction: "in" | "out";
}

export interface CalendarMonthDetail {
  year: number;
  month: number;
  label: string;
  total_income: number;
  total_spending: number;
  net: number;
  transaction_count: number;
  categories: CalendarCategoryItem[];
  top_expenses: CalendarTopTx[];
  top_income: CalendarTopTx[];
  // Internal transfers — money moved between own accounts; excluded
  // from income/spending
  transfers: {
    total_moved: number;
    transaction_count: number;
    top: CalendarTransferTx[];
  };
}

export const getCalendar = () =>
  api.get<CalendarResponse>("/transactions/calendar").then((r) => r.data);

export const getCalendarMonth = (year: number, month: number) =>
  api.get<CalendarMonthDetail>(`/transactions/calendar/${year}/${month}`).then((r) => r.data);

// Recurring Transactions
export interface RecurringItem {
  name: string;
  normalized_name: string;
  frequency: "MONTHLY" | "WEEKLY" | "BIWEEKLY" | "ANNUAL";
  confidence: "HIGH" | "MEDIUM" | "LOW";
  avg_amount: number;
  is_income: boolean;
  last_date: string;
  next_expected: string;
  transaction_count: number;
  category: string;
  account_id: number;
}

export interface RecurringSummary {
  total_monthly_recurring_expenses: number;
  total_monthly_recurring_income: number;
  monthly_net_recurring: number;
  subscription_count: number;
  bill_count: number;
  income_count: number;
}

export interface RecurringResponse {
  recurring: RecurringItem[];
  summary: RecurringSummary;
}

export interface RecurringSummaryResponse extends RecurringSummary {
  top_names: string[];
}

export const getRecurringTransactions = () =>
  api.get<RecurringResponse>("/transactions/recurring").then((r) => r.data);

export const getRecurringSummary = () =>
  api.get<RecurringSummaryResponse>("/transactions/recurring/summary").then((r) => r.data);

// Upcoming Payments
export interface UpcomingPayment {
  name: string;
  normalized_name: string;
  expected_date: string;
  days_until: number;
  amount: number;
  category: string;
  frequency: string;
  confidence: string;
  account_id: number;
  account_name: string;
  is_income: boolean;
}

export interface CashFlowDay {
  date: string;
  balance_start: number;
  payments_due: { name: string; amount: number }[];
  balance_end: number;
}

export interface UpcomingResponse {
  upcoming: UpcomingPayment[];
  cash_flow_projection: CashFlowDay[];
  total_due_next_30_days: number;
  lowest_projected_balance: number;
  lowest_balance_date: string;
  danger_threshold: number;
  danger_detected: boolean;
  starting_balance: number;
}

export const getUpcomingPayments = () =>
  api.get<UpcomingResponse>("/transactions/upcoming").then((r) => r.data);

// Merchants removed from recurring/upcoming detection
export interface HiddenRecurring {
  id: number;
  normalized_name: string;
  name: string;
}

export const getHiddenRecurring = () =>
  api.get<HiddenRecurring[]>("/transactions/recurring/hidden").then((r) => r.data);

export const hideRecurring = (normalized_name: string, name: string) =>
  api.post<HiddenRecurring>("/transactions/recurring/hidden", { normalized_name, name }).then((r) => r.data);

export const unhideRecurring = (id: number) =>
  api.delete(`/transactions/recurring/hidden/${id}`);

// Payee names that are the user's own accounts — Zelle/Cash App to them is a
// transfer, not money sent to people.
export interface OwnAccount {
  id: number;
  keyword: string;
}

export const getOwnAccounts = () =>
  api.get<OwnAccount[]>("/transactions/own-accounts").then((r) => r.data);

export const addOwnAccount = (keyword: string) =>
  api.post<OwnAccount & { updated: number }>("/transactions/own-accounts", { keyword }).then((r) => r.data);

export const removeOwnAccount = (id: number) =>
  api.delete<{ updated: number }>(`/transactions/own-accounts/${id}`).then((r) => r.data);

// Spending Trends
export interface TrendMonth {
  month: string;
  month_short: string;
  year: number;
  month_num: number;
  total_spending: number;
  total_income: number;
  net: number;
  by_category: Record<string, number>;
  mom_change_pct?: number;
}

export interface TrendsResponse {
  months: TrendMonth[];
  all_categories: string[];
  period: string;
}

export const getSpendingTrends = (months = 6) =>
  api.get<TrendsResponse>("/transactions/trends", { params: { months } }).then((r) => r.data);

// Accounts
export const getAccounts = () =>
  api.get<AccountDetail[]>("/accounts").then((r) => r.data);

export const getAccountSummary = () =>
  api.get<AccountSummary>("/accounts/summary").then((r) => r.data);

export const getAccount = (id: number) =>
  api.get<AccountDetail>(`/accounts/${id}`).then((r) => r.data);

export const deleteAccount = (id: number) =>
  api.delete(`/accounts/${id}`);

export const createManualAccount = (data: ManualAccountCreate) =>
  api.post<AccountDetail>("/accounts/manual", data).then((r) => r.data);

export const updateManualAccount = (id: number, data: ManualAccountUpdate) =>
  api.patch<AccountDetail>(`/accounts/manual/${id}`, data).then((r) => r.data);

export const setAccountBusiness = (id: number, is_business: boolean) =>
  api.patch<AccountDetail>(`/accounts/${id}`, { is_business }).then((r) => r.data);

// Goals
export const getGoals = (params?: { status?: string; goal_type?: string }) =>
  api.get<Goal[]>("/goals", { params }).then((r) => r.data);

export const createGoal = (data: {
  name: string;
  goal_type: string;
  target_amount: number;
  target_date?: string;
  description?: string;
  linked_account_id?: number | null;
}) => api.post<Goal>("/goals", data).then((r) => r.data);

// `linked_account_id: null` unlinks the goal (back to manual tracking).
// Manual `current_amount` updates on an auto-tracked goal return a 400.
export const updateGoal = (id: number, data: Partial<Goal>) =>
  api.patch<Goal>(`/goals/${id}`, data).then((r) => r.data);

export const deleteGoal = (id: number) =>
  api.delete(`/goals/${id}`);

// Plaid
export const getLinkToken = () =>
  api.post<{ link_token: string }>("/plaid/link-token").then((r) => r.data);

export const exchangeToken = (public_token: string, institution_id: string) =>
  api.post("/plaid/exchange-token", { public_token, institution_id }).then((r) => r.data);

export const syncAccounts = () =>
  api.post<{ accounts_updated: number; transactions_added: number }>("/plaid/sync").then((r) => r.data);

export interface SyncStatus {
  last_synced: string | null;
  syncing: boolean;
  items_needing_relink: string[];
}

export const getSyncStatus = () =>
  api.get<SyncStatus>("/plaid/sync-status").then((r) => r.data);

// Bills
export interface Bill {
  id: number;
  name: string;
  amount: number | null;
}

export const getBills = () =>
  api.get<Bill[]>("/bills").then((r) => r.data);

export const createBill = (data: { name: string; amount: number | null }) =>
  api.post<Bill>("/bills", data).then((r) => r.data);

export const updateBill = (id: number, data: { name?: string; amount?: number | null }) =>
  api.patch<Bill>(`/bills/${id}`, data).then((r) => r.data);

export const deleteBill = (id: number) =>
  api.delete(`/bills/${id}`);

// Subscriptions (auto-detected recurring charges)
export interface SubscriptionPriceChange {
  from: number;
  to: number;
  pct: number;
}

export interface SubscriptionHistoryPoint {
  date: string;
  amount: number;
}

export interface Subscription {
  name: string;
  normalized_name: string;
  category: string;
  cadence: string;
  current_amount: number;
  previous_amount: number;
  price_change: SubscriptionPriceChange | null;
  is_new: boolean;
  first_seen: string;
  last_charged: string;
  times_charged: number;
  monthly_cost_estimate: number;
  annual_cost_estimate: number;
  history: SubscriptionHistoryPoint[];
}

export interface SubscriptionTotals {
  monthly: number;
  annual: number;
  count: number;
  price_increases: number;
  new_count: number;
}

export interface SubscriptionsResponse {
  subscriptions: Subscription[];
  totals: SubscriptionTotals;
}

export const getSubscriptions = () =>
  api.get<SubscriptionsResponse>("/subscriptions").then((r) => r.data);

// AI Advisor
export interface AIKeyNumber {
  label: string;
  value: string;
  type: "positive" | "negative" | "neutral";
}

// One-click fix the advisor suggests alongside an insight. Never
// auto-applied — the user must click the apply button.
export interface InsightAction {
  tool: string;
  params: Record<string, unknown>;
  label: string;
}

export interface AIInsight {
  id: string;
  tag: "ALERT" | "WARN" | "GOOD" | "INFO";
  priority: "HIGH" | "MEDIUM" | "LOW";
  title: string;
  subtitle: string;
  detail: string;
  key_numbers: AIKeyNumber[];
  opening_message: string;
  action?: InsightAction | null;
}

export interface AIInsightsResponse {
  insights: AIInsight[];
  generated_at: string;
}

export interface AIChatResponse {
  response: string;
  tokens_used: number;
}

// An action the advisor took (or attempted) while answering a general chat
// message. `read: true` marks read-only lookups; everything else is a write.
export interface AdvisorAction {
  tool: string;
  summary: string;
  status: "done" | "error" | "needs_confirmation";
  detail: string | null;
  read?: boolean;
}

export interface AdvisorChatResponse {
  reply: string;
  actions: AdvisorAction[];
  tokens_used?: number;
}

export const getAIInsights = () =>
  api.post<AIInsightsResponse>("/ai/insights").then((r) => r.data);

export interface InsightApplyResult {
  tool: string;
  summary: string;
  status: "done" | "error";
  detail: string | null;
}

export const applyInsightAction = (data: { tool: string; params: Record<string, unknown> }) =>
  api.post<InsightApplyResult>("/ai/insights/apply", data).then((r) => r.data);

export const sendAIChat = (message: string, history: { role: string; content: string }[]) =>
  api.post<AdvisorChatResponse>("/ai/chat", { message, history }).then((r) => {
    // Tolerate the legacy response shape ({response} instead of {reply})
    // so the chat never renders an empty bubble if the shapes drift
    const raw = r.data as AdvisorChatResponse & { response?: string };
    return {
      ...raw,
      reply: raw.reply ?? raw.response ?? "",
      actions: raw.actions ?? [],
    };
  });

// Saved main-chat conversation (persisted server-side by /ai/chat)
export interface SavedChatMessage {
  id: number;
  role: "user" | "assistant";
  text: string;
  actions: AdvisorAction[];
  created_at: string;
}

export const getChatHistory = () =>
  api.get<SavedChatMessage[]>("/ai/chat/history").then((r) => r.data);

export const clearChatHistory = () => api.delete("/ai/chat/history");

export const sendInsightChat = (
  insight_id: string,
  insight_title: string,
  insight_detail: string,
  message: string,
  history: { role: string; content: string }[],
) =>
  api
    .post<AIChatResponse>("/ai/insight-chat", {
      insight_id,
      insight_title,
      insight_detail,
      message,
      history,
    })
    .then((r) => r.data);

// Budgets
export const getBudgets = () =>
  api.get<BudgetItem[]>("/budgets").then((r) => r.data);

export const getBudgetSummary = () =>
  api.get<BudgetSummary>("/budgets/summary").then((r) => r.data);

export const createBudget = (data: { category: string; monthly_limit: number }) =>
  api.post<BudgetItem>("/budgets", data).then((r) => r.data);

export const updateBudget = (id: number, data: { monthly_limit?: number; is_active?: boolean }) =>
  api.patch<BudgetItem>(`/budgets/${id}`, data).then((r) => r.data);

export const deleteBudget = (id: number) =>
  api.delete(`/budgets/${id}`);

// Retirement Projector
export interface RetirementProjectionRequest {
  current_age: number;
  retirement_age: number;
  current_savings: number;
  monthly_contribution: number;
  expected_annual_return: number;
  retirement_monthly_expense: number;
}

export interface RetirementProjectionPoint {
  age: number;
  year: number;
  balance: number;
}

export interface RetirementProjection {
  total_at_retirement: number;
  required_nest_egg: number;
  on_track: boolean;
  shortfall: number;
  current_monthly_contribution: number;
  needed_monthly_contribution: number;
  contribution_gap: number;
  years_to_retirement: number;
  yearly_projection: RetirementProjectionPoint[];
}

export interface RetirementAIAnalysis {
  analysis: string;
  tokens_used: number;
}

export const getRetirementProjection = (data: RetirementProjectionRequest) =>
  api.post<RetirementProjection>("/retirement/project", data).then((r) => r.data);

// Scenario Planner
export interface ScenarioImpact {
  net_worth_change?: number;
  monthly_cash_flow_change?: number;
  projected_net_worth?: number;
  net_worth_change_from_today?: number;
  equity_built?: number;
  description: string;
}

export interface ScenarioResponse {
  scenario: string;
  assumptions: string[];
  impacts: Record<string, ScenarioImpact>;
  verdict: string;
  verdict_color: string;
  ai_analysis: string;
  key_question: string;
  tokens_used: number;
}

export const analyzeScenario = (scenario: string, time_horizons: number[] = [1, 5, 10]) =>
  api.post<ScenarioResponse>("/ai/scenario", { scenario, time_horizons }).then((r) => r.data);

// Tax Insights
export interface TaxInsight {
  category: string;
  title: string;
  detail: string;
  estimated_savings: number | null;
  priority: "HIGH" | "MEDIUM" | "LOW";
  action: string;
}

export interface TaxSummary {
  estimated_annual_income: number;
  estimated_federal_tax: number;
  estimated_effective_rate: number;
  disclaimer: string;
}

export interface TaxInsightsResponse {
  tax_year: number;
  generated_at: string;
  insights: TaxInsight[];
  estimated_tax_summary: TaxSummary;
  tokens_used: number;
}

export const getTaxInsights = () =>
  api.get<TaxInsightsResponse>("/ai/tax-insights").then((r) => r.data);

export const getRetirementAIAnalysis = (data: {
  current_age: number;
  retirement_age: number;
  current_savings: number;
  monthly_contribution: number;
  expected_annual_return: number;
  retirement_monthly_expense: number;
  total_at_retirement: number;
  required_nest_egg: number;
  on_track: boolean;
  shortfall: number;
  current_monthly_contribution_result: number;
  needed_monthly_contribution: number;
  contribution_gap: number;
}) => api.post<RetirementAIAnalysis>("/retirement/ai-analysis", data).then((r) => r.data);

// Weekly Digest
export interface DigestSections {
  headline: string;
  net_worth: {
    change: number;
    change_pct: number;
    current: number;
    narrative: string;
  };
  spending: {
    total: number;
    vs_weekly_avg: number;
    on_budget: number;
    over_budget: number;
    over_budget_category: string | null;
    over_budget_amount: number;
    narrative: string;
  };
  biggest_transaction: {
    name: string;
    amount: number;
    date: string | null;
    narrative: string;
  };
  goals: {
    summary: string;
    highlight_goal: string | null;
    progress_change: number;
  };
  action_item: {
    title: string;
    detail: string;
    priority: "HIGH" | "MEDIUM" | "LOW";
  };
}

export interface WeeklyDigest {
  id: number;
  week_label: string;
  generated_at: string | null;
  is_read: boolean;
  dismissed_at: string | null;
  sections: DigestSections;
}

export interface DigestHistoryItem {
  id: number;
  week_label: string;
  generated_at: string | null;
  is_read: boolean;
  headline: string;
}

export const getWeeklyDigest = () =>
  api.get<WeeklyDigest | null>("/ai/weekly-digest").then((r) => r.data);

export const generateWeeklyDigest = () =>
  api.post<WeeklyDigest>("/ai/weekly-digest/generate").then((r) => r.data);

export const getDigestHistory = (limit?: number) =>
  api.get<DigestHistoryItem[]>("/ai/digests", { params: limit ? { limit } : {} }).then((r) => r.data);

export const getDigestDetail = (id: number) =>
  api.get<WeeklyDigest>(`/ai/digests/${id}`).then((r) => r.data);

export const markDigestRead = (id: number) =>
  api.post(`/ai/digests/${id}/read`).then((r) => r.data);

export const dismissDigest = (id: number) =>
  api.post(`/ai/digests/${id}/dismiss`).then((r) => r.data);

// ── AI Budget Coach ────────────────────────────────────────────────
// POST /budgets/coach runs a live Claude call — allow up to 90s.
const AI_GENERATION_TIMEOUT_MS = 90_000;

export interface BudgetCoachAllocation {
  needs_pct: number;
  wants_pct: number;
  savings_pct: number;
  needs_amount: number;
  wants_amount: number;
  savings_amount: number;
  note: string;
}

export interface BudgetCoachCategoryLimit {
  category: string;
  monthly_limit: number;
  rationale: string;
}

export interface BudgetCoachPlanContent {
  summary: string;
  allocation: BudgetCoachAllocation;
  category_limits: BudgetCoachCategoryLimit[];
  weekly_review: string[];
  guilt_free_rules: string[];
  decline_scripts: string[];
}

export interface BudgetCoachPlan {
  id: number;
  monthly_income: number;
  fixed_expenses: number;
  spending_trigger: string;
  content: BudgetCoachPlanContent;
  created_at: string;
}

export interface BudgetCoachResponse {
  plan: BudgetCoachPlan | null;
  defaults: {
    suggested_income: number;
    suggested_fixed_expenses: number;
  };
}

export interface BudgetCoachRequest {
  monthly_income: number;
  fixed_expenses: number;
  spending_trigger: string;
}

export const getBudgetCoach = () =>
  api.get<BudgetCoachResponse>("/budgets/coach").then((r) => r.data);

export const generateBudgetCoach = (data: BudgetCoachRequest) =>
  api
    .post<{ plan: BudgetCoachPlan }>("/budgets/coach", data, {
      timeout: AI_GENERATION_TIMEOUT_MS,
    })
    .then((r) => r.data);

// ── AI Monthly Review ──────────────────────────────────────────────

export interface MonthlyReviewCategoryStat {
  category: string;
  spent: number;
  prior: number;
  delta: number;
}

export interface MonthlyReviewStats {
  total_income: number;
  total_spending: number;
  net: number;
  categories: MonthlyReviewCategoryStat[];
}

export interface MonthlyReviewOverspending {
  category: string;
  spent: number;
  vs_prior: number;
  advice: string;
}

export interface MonthlyReviewCutBack {
  area: string;
  monthly_savings_estimate: number;
  how: string;
}

export interface MonthlyReviewRepeatedCharge {
  name: string;
  count: number;
  total: number;
  note: string;
}

export interface MonthlyReviewPossibleDuplicate {
  name: string;
  amount: number;
  dates: string[];
  note: string;
}

export interface MonthlyReviewContent {
  stats: MonthlyReviewStats;
  review: {
    headline: string;
    summary: string;
    overspending: MonthlyReviewOverspending[];
    cut_backs: MonthlyReviewCutBack[];
    repeated_charges: MonthlyReviewRepeatedCharge[];
    possible_duplicates: MonthlyReviewPossibleDuplicate[];
    wins: string[];
  };
}

export interface MonthlyReview {
  id: number;
  month_label: string; // "2026-09" = month reviewed
  content: MonthlyReviewContent;
  created_at: string;
}

export const getMonthlyReview = () =>
  api.get<MonthlyReview | null>("/ai/monthly-review").then((r) => r.data);

export const generateMonthlyReview = () =>
  api
    .post<MonthlyReview>("/ai/monthly-review/generate", undefined, {
      timeout: AI_GENERATION_TIMEOUT_MS,
    })
    .then((r) => r.data);

// ── Business (Homewick) ────────────────────────────────────────────
// NOTE: /business/summary and /business/contractors send money in CENTS.
// /business/pnl sends DOLLARS (same convention as transactions:
// amount < 0 = money in).

export interface BusinessRevenueMonth {
  month: string; // "2026-03"
  membership_cents: number;
  one_off_cents: number;
}

export interface BusinessSummary {
  available: boolean;
  error?: string;
  mrr_cents: number;
  active_members: number;
  paused_members: number;
  pending_cancellation: number;
  canceled_members: number;
  new_members_this_month: number;
  ytd_revenue_cents: number;
  revenue_by_month: BusinessRevenueMonth[];
  as_of: string;
}

export interface BusinessContractor {
  id: string;
  name: string;
  is_active: boolean;
  hired_on: string | null;
  pay_percent: number | null;
  ytd_paid_cents: number;
  unpaid_cents: number;
  last_paid_at: string | null;
  needs_1099: boolean;
}

export interface BusinessContractorsResponse {
  available: boolean;
  error?: string;
  contractors: BusinessContractor[];
  total_ytd_paid_cents: number;
  count_needing_1099: number;
  as_of: string;
}

export interface BusinessPnlAccount {
  id: number;
  name: string;
  balance: number;
}

export interface BusinessPnlMonth {
  month: string;
  income: number;
  expenses: number;
}

export interface BusinessPnlTransaction {
  id: number;
  date: string;
  name: string;
  amount: number; // dollars; amount < 0 = money in
  category: string | null;
}

export interface BusinessPnl {
  has_business_accounts: boolean;
  accounts: BusinessPnlAccount[];
  mtd_income: number;
  mtd_expenses: number;
  mtd_net: number;
  monthly: BusinessPnlMonth[];
  recent: BusinessPnlTransaction[];
}

export const getBusinessSummary = () =>
  api.get<BusinessSummary>("/business/summary").then((r) => r.data);

export const getBusinessContractors = () =>
  api.get<BusinessContractorsResponse>("/business/contractors").then((r) => r.data);

export const getBusinessPnl = () =>
  api.get<BusinessPnl>("/business/pnl").then((r) => r.data);

// ── Companies (LLC compliance) ─────────────────────────────────────
// Backed by plain files under <repo>/llc, maintained by the weekly agent.

export type CompanyStanding = "good" | "bad" | "unknown";

export interface CompanyEntity {
  id: string;
  name: string;
  role: string;
  state: string;
  standing: CompanyStanding;
  standingLabel: string;
  standingChecked: string;
  standingSource: string;
  parent: string; // "owner" or another entity id
  facts: [label: string, value: string, source: string][];
  documents: [label: string, onFile: boolean][];
}

export interface CompanyAction {
  id: string;
  entity: string; // entity id, "owner" or "all"
  severity: "urgent" | "high" | "medium" | "low";
  title: string;
  why: string;
  steps: string[];
  verified: string;
  links: [label: string, url: string][];
  done: boolean;
  doneOn?: string;
}

export interface CompanyDeadline {
  id: string;
  due: string; // YYYY-MM-DD
  entity: string;
  what: string;
  amount: string;
  status: string; // "open" | "overdue" | "done (confirmed)" | "done (reported by owner)"
  verified: string;
}

export interface CompanyUpload {
  id: string;
  file: string;
  path: string; // relative to the documents folder
  uploadedAt: string;
  status: "queued" | "reading" | "filed" | "needs review";
  summary?: string;
  concerns?: string | null;
  facts?: [label: string, value: string][];
  entityId?: string;
  suggestedEntity?: string | null;
  ticked?: string | null;
  filedBy?: string;
}

export interface CompanyRegister {
  owner: string;
  lastChecked: string;
  entities: CompanyEntity[];
  /** Companies the owner has let go: kept for the record, not tracked. */
  archived?: CompanyEntity[];
  actions: CompanyAction[];
  deadlines: CompanyDeadline[];
  packets?: FilingPacket[];
  files: Record<string, string[]>;
  uploads: CompanyUpload[];
}

export const getCompanyRegister = () =>
  api.get<CompanyRegister>("/companies/register").then((r) => r.data);

export const toggleCompanyItem = (kind: "actions" | "deadlines", id: string) =>
  api.post(`/companies/${kind}/${id}/toggle`).then((r) => r.data);

export const uploadCompanyDocument = (file: File) =>
  api
    .post("/companies/upload", file, {
      params: { name: file.name },
      headers: { "Content-Type": "application/octet-stream" },
    })
    .then((r) => r.data);

export const assignCompanyUpload = (id: string, entityId: string, label: string) =>
  api.post(`/companies/uploads/${id}/assign`, { entityId, label: label || null }).then((r) => r.data);

/** URL that opens a filed document (path is relative to the documents folder). */
export const companyDocumentUrl = (path: string) =>
  `${API_BASE}/companies/documents/${path.split("/").map(encodeURIComponent).join("/")}`;

/** A filing the agent prepared: where to file and the exact values to enter. */
export interface FilingPacket {
  id: string;
  entity: string;
  title: string;
  prepared: string;
  agency: string;
  form: string;
  url: string;
  fee: string;
  fields: [label: string, value: string, source: string][];
  attachments?: string[];
  steps: string[];
  blockers?: string[];
  verified: string;
}

export interface CompanyTaxAccount {
  id: number;
  name: string;
  balance: number;
  company_id: string | null;
}

export interface CompanyTaxRow {
  id: string;
  name: string;
  /** Where the figures came from: tagged bank accounts, Homewick's own records, or nothing yet. */
  source: "bank" | "homewick" | "none";
  income: number;
  expenses: number;
  net: number;
  accounts: CompanyTaxAccount[];
}

export interface CompanyTaxInstallment {
  label: string;
  period: string;
  due: string;
  past: boolean;
}

export interface CompanyTaxes {
  year: number;
  as_of: string;
  income_tax_rate: number;
  companies: CompanyTaxRow[];
  unassigned: { income: number; expenses: number; net: number; accounts: CompanyTaxAccount[] };
  net_profit: number;
  se_tax: number;
  income_tax: number;
  total: number;
  set_aside_per_1000: number;
  installments: CompanyTaxInstallment[];
  next_due: CompanyTaxInstallment | null;
}

export const getCompanyTaxes = () => api.get<CompanyTaxes>("/companies/taxes").then((r) => r.data);

export const setCompanyTaxRate = (incomeTaxRate: number) =>
  api.post("/companies/settings", { incomeTaxRate }).then((r) => r.data);

export const setAccountCompany = (id: number, company_id: string | null) =>
  api.patch<AccountDetail>(`/accounts/${id}`, { company_id }).then((r) => r.data);

export const filingPacketPrintUrl = (id: string) => `${API_BASE}/companies/packets/${encodeURIComponent(id)}/print`;

// ── Personal taxes ─────────────────────────────────────────────────
// Backed by plain files under <repo>/personal/taxes (git-ignored).

export type FilingStatus = "single" | "mfj" | "hoh";
export type TaxYearStatus = "not started" | "gathering documents" | "filed" | "accepted";

export interface TaxPayment { id: string; date: string; amount: number; note: string }
export interface TaxChecklistItem { id: string; label: string; received: boolean }

/** Planning estimate: standard deduction, no dependents or credits. */
export interface TaxEstimate {
  wages: number;
  other_income: number;
  business_net: number;
  se_tax: number;
  agi: number;
  standard_deduction: number;
  qbi_deduction: number;
  taxable_income: number;
  income_tax: number;
  marginal_rate: number;
  total_tax: number;
  withheld: number;
  payments: number;
  /** Positive = still owed, negative = refund. */
  balance: number;
}

export interface TaxYear {
  year: number;
  filingStatus: FilingStatus;
  status: TaxYearStatus;
  wages: number;
  withheld: number;
  otherIncome: number;
  payments: TaxPayment[];
  checklist: TaxChecklistItem[];
  estimate: TaxEstimate | null;
}

export interface TaxUpload {
  id: string;
  file: string;
  path: string;
  uploadedAt: string;
  status: "queued" | "reading" | "filed" | "needs review";
  summary?: string;
  docType?: string;
  concerns?: string | null;
  figures?: [label: string, value: string][];
  year?: number;
  suggestedYear?: number | null;
  ticked?: string | null;
  filedBy?: string;
}

export interface PersonalTaxes {
  current_year: number;
  years: TaxYear[];
  installments: CompanyTaxInstallment[];
  business: { name: string; net: number; source: "bank" | "homewick" | "none" }[];
  files: Record<string, string[]>;
  uploads: TaxUpload[];
}

export const getPersonalTaxes = () => api.get<PersonalTaxes>("/taxes").then((r) => r.data);

export const updateTaxYear = (
  year: number,
  body: Partial<Pick<TaxYear, "filingStatus" | "status" | "wages" | "withheld" | "otherIncome">>,
) => api.patch(`/taxes/${year}`, body).then((r) => r.data);

export const addTaxPayment = (year: number, body: { date: string; amount: number; note: string }) =>
  api.post(`/taxes/${year}/payments`, body).then((r) => r.data);

export const deleteTaxPayment = (year: number, id: string) =>
  api.delete(`/taxes/${year}/payments/${id}`).then((r) => r.data);

export const toggleTaxChecklist = (year: number, id: string) =>
  api.post(`/taxes/${year}/checklist/${id}/toggle`).then((r) => r.data);

export const uploadTaxDocument = (file: File) =>
  api
    .post("/taxes/upload", file, { params: { name: file.name }, headers: { "Content-Type": "application/octet-stream" } })
    .then((r) => r.data);

export const assignTaxUpload = (id: string, year: number, label: string) =>
  api.post(`/taxes/uploads/${id}/assign`, { year, label: label || null }).then((r) => r.data);

export const taxDocumentUrl = (path: string) =>
  `${API_BASE}/taxes/documents/${path.split("/").map(encodeURIComponent).join("/")}`;

// ── Credit ─────────────────────────────────────────────────────────
// Backed by plain files under <repo>/personal/credit (git-ignored).

export type Bureau = "TransUnion" | "Experian" | "Equifax";

export interface CreditBureauView {
  creditor: string;
  balance: number;
  status: string;
  removalDate: string | null;
  adverse: boolean;
}

export interface CreditAccount {
  key: string;
  creditor: string;
  numberHint: string | null;
  originalCreditor: string | null;
  category: string;
  revolving: boolean;
  responsibility: string;
  opened: string | null; // YYYY-MM
  closed: string | null;
  isOpen: boolean;
  balance: number;
  creditLimit: number | null;
  highBalance: number | null;
  monthlyPayment: number | null;
  pastDue: number | null;
  status: string;
  adverse: boolean;
  adverseType: string | null;
  lastPayment: string | null;
  updated: string | null;
  /** Month the item is due to drop off the report (latest date any bureau gives). */
  removalDate: string | null;
  lates: Record<"30" | "60" | "90" | "120", number>;
  lastLate: string | null;
  /** Last 24 reported months, oldest first: OK, 30, 60, 90, 120, CO, RPO, COL, X. */
  recent: string[];
  recentEnd: string | null;
  remarks: string | null;
  bureaus: Partial<Record<Bureau, CreditBureauView>>;
  differences: string[];
  decision: { choice: string; notes: string; updated?: string };
  /** The agent's written plan for the chosen approach, when that approach has one. */
  playbook: CreditPlaybook | null;
}

export interface CreditPlaybookSection {
  heading: string;
  kind: "checklist" | "steps" | "script" | "numbers" | "text";
  items: { label: string | null; text: string }[];
}

export interface CreditPlaybook {
  choice: string;
  status: "generating" | "ready" | "failed";
  generatedAt: string | null;
  error?: string;
  doc?: { title: string; summary: string; sections: CreditPlaybookSection[]; cautions: string[] };
}

export interface CreditScore { id: string; date: string; value: number; model: string | null; source: string | null; bureau: Bureau | null }
export interface CreditUtilization { balance: number; limit: number; ratio: number; cards: number }
export interface CreditInquiry { name: string; date: string; bureaus: Bureau[]; dropsOff: string }
export interface CreditDispute {
  id: string;
  accountKey: string;
  creditor: string;
  sentTo: string;
  kind: string;
  reason: string;
  sentOn: string | null;
  status: string;
  answerDue: string | null;
  outcome: string;
}
export interface CreditUpload { id: string; file: string; uploadedAt: string; status: "queued" | "reading" | "loaded" | "failed"; kind?: string; bureau?: Bureau | null; date?: string; summary?: string }

export interface CreditData {
  reports: { id: string; bureau: Bureau; date: string; file: string; accounts: number; latest: boolean }[];
  scores: CreditScore[];
  accounts: CreditAccount[];
  summary: {
    negative_count: number;
    negative_balance: number;
    open_accounts: number;
    total_balance: number;
    utilization_own: CreditUtilization | null;
    utilization_all: CreditUtilization | null;
    oldest_account: string | null;
    hard_inquiries_12m: number;
    late_accounts: number;
  };
  inquiries: CreditInquiry[];
  addresses: Partial<Record<Bureau, { address: string; reported: string | null; current: boolean }[]>>;
  statements: Partial<Record<Bureau, string[]>>;
  changes: { bureau: Bureau; from: string; to: string; notes: { type: string; text: string }[] }[];
  disputes: CreditDispute[];
  uploads: CreditUpload[];
  options: { decisions: string[]; dispute_statuses: string[]; bureaus: Bureau[]; plan_choices: string[] };
}

export const getCredit = () => api.get<CreditData>("/credit").then((r) => r.data);

export const uploadCreditDocument = (file: File) =>
  api.post("/credit/upload", file, { params: { name: file.name }, headers: { "Content-Type": "application/octet-stream" } }).then((r) => r.data);

export const addCreditScore = (body: { date: string; value: number; source: string; model: string; bureau: Bureau | null }) =>
  api.post("/credit/scores", body).then((r) => r.data);
export const deleteCreditScore = (id: string) => api.delete(`/credit/scores/${id}`).then((r) => r.data);

export const setCreditDecision = (key: string, body: { choice: string; notes: string }) =>
  api.put(`/credit/decisions/${encodeURIComponent(key)}`, body).then((r) => r.data);

export const addCreditDispute = (body: { accountKey: string; creditor: string; sentTo: string; kind: string; reason: string; sentOn: string | null }) =>
  api.post("/credit/disputes", body).then((r) => r.data);
export const updateCreditDispute = (id: string, body: { status?: string; sentOn?: string; outcome?: string }) =>
  api.patch(`/credit/disputes/${id}`, body).then((r) => r.data);
export const deleteCreditDispute = (id: string) => api.delete(`/credit/disputes/${id}`).then((r) => r.data);

export const creditDocumentUrl = (file: string) => `${API_BASE}/credit/documents/${encodeURIComponent(file)}`;

/** Printable draft letter about one account. */
export const creditLetterUrl = (kind: "dispute" | "validation" | "goodwill", key: string, bureau?: Bureau) =>
  `${API_BASE}/credit/letters/${kind}/${encodeURIComponent(key)}${bureau ? `?bureau=${bureau}` : ""}`;

export const regenerateCreditPlaybook = (key: string) =>
  api.post(`/credit/playbooks/${encodeURIComponent(key)}`).then((r) => r.data);

export const creditPlaybookPrintUrl = (key: string) => `${API_BASE}/credit/playbooks/${encodeURIComponent(key)}/print`;

// Assets: property, land and other real-world assets

export type AssetType = "real_estate" | "land" | "business" | "other";
export type AssetStatus = "planned" | "owned" | "sold";

export interface AssetValuation {
  id: number;
  date: string;
  value: number;
  source: "purchase" | "appraisal" | "estimate";
  note: string | null;
}

export interface AssetItem {
  id: number;
  name: string;
  asset_type: AssetType;
  status: AssetStatus;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  /** One-line formatted address, or null when none is set. */
  address: string | null;
  location: string | null;
  notes: string | null;
  target_price: number | null;
  target_date: string | null;
  purchase_price: number | null;
  purchase_date: string | null;
  current_value: number | null;
  gain: number | null;
  equity: number | null;
  loan: { account_id: number; name: string; balance: number } | null;
  goal: { id: number; name: string; target_amount: number; current_amount: number; progress_pct: number } | null;
  last_valued: string | null;
  value_stale: boolean;
  valuations: AssetValuation[];
}

export interface AssetsResponse {
  items: AssetItem[];
  totals: {
    owned_value: number;
    owned_equity: number;
    owned_gain: number;
    planned_cost: number;
    owned_count: number;
    planned_count: number;
  };
}

export interface AssetInput {
  name: string;
  asset_type: AssetType;
  status: AssetStatus;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  location?: string | null;
  notes?: string | null;
  target_price?: number | null;
  target_date?: string | null;
  goal_id?: number | null;
  purchase_price?: number | null;
  purchase_date?: string | null;
  loan_account_id?: number | null;
}

export const getAssets = () => api.get<AssetsResponse>("/assets").then((r) => r.data);

export const createAsset = (data: AssetInput) => api.post<AssetItem>("/assets", data).then((r) => r.data);

export const updateAsset = (id: number, data: Partial<AssetInput>) =>
  api.patch<AssetItem>(`/assets/${id}`, data).then((r) => r.data);

export const deleteAsset = (id: number) => api.delete(`/assets/${id}`);

export const addAssetValuation = (id: number, data: { date: string; value: number; source: "appraisal" | "estimate"; note?: string | null }) =>
  api.post<AssetItem>(`/assets/${id}/valuations`, data).then((r) => r.data);

export const deleteAssetValuation = (id: number, valuationId: number) =>
  api.delete<AssetItem>(`/assets/${id}/valuations/${valuationId}`).then((r) => r.data);
