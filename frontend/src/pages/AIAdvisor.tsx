import { useState, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import { useQueryClient } from "@tanstack/react-query";
import {
  sendAIChat,
  sendInsightChat,
  getChatHistory,
  clearChatHistory,
  analyzeScenario,
  applyInsightAction,
  type AdvisorAction,
  type AIInsight,
  type ScenarioResponse,
} from "../services/api";
import { useAIInsights, useTaxInsights } from "../hooks/useAI";
import { useMonthlyReview } from "../hooks/useMonthlyReview";
import { invalidateAfterAdvisorActions } from "../lib/advisorActions";
import { useResponsive } from "../hooks/useIsMobile";
import {
  Page,
  Card,
  SectionHeader,
  LinkButton,
  StatTile,
  ListRow,
  Badge,
  StatusDot,
  ProgressBar,
  EmptyState,
  Button,
  Chip,
  Tabs,
  TextInput,
  Modal,
  amountColor,
  type Tone,
} from "../components/ui";
import { Icon } from "../components/icons";

interface Message {
  id: number;
  role: "ai" | "user";
  text: string;
  timestamp: string;
  actions?: AdvisorAction[];
}

// Insight category tag → label + tone
const TAG_META: Record<string, { label: string; tone: Tone }> = {
  ALERT: { label: "Alert", tone: "neg" },
  WARN: { label: "Warning", tone: "warn" },
  GOOD: { label: "Good", tone: "pos" },
  INFO: { label: "Info", tone: "info" },
};
const TAG_FALLBACK: { label: string; tone: Tone } = { label: "Note", tone: "neutral" };
const tagMeta = (tag: string) => TAG_META[tag] ?? { ...TAG_FALLBACK, label: sentence(tag) || TAG_FALLBACK.label };

// Priority → label + tone (high = neg, medium = warn, low = neutral)
const PRIORITY_META: Record<string, { label: string; tone: Tone }> = {
  HIGH: { label: "High", tone: "neg" },
  MEDIUM: { label: "Medium", tone: "warn" },
  LOW: { label: "Low", tone: "neutral" },
};
const priorityMeta = (p: string) => PRIORITY_META[p] ?? { label: sentence(p), tone: "neutral" as Tone };

const KEY_NUMBER_TONES: Record<string, Tone> = {
  positive: "pos",
  negative: "neg",
  neutral: "neutral",
};

type TabType = "insights" | "scenarios" | "tax" | "review";

const TAB_LABELS: Record<TabType, string> = {
  insights: "Insights",
  scenarios: "Scenarios",
  tax: "Tax",
  review: "Monthly review",
};

// Acronyms kept upper-case when sentence-casing ALL-CAPS strings from the API
const ACRONYMS = new Set(["AI", "IRA", "HSA", "FSA", "IRS", "SEP", "MTD", "YTD", "P&L", "401K", "403B", "529", "1099", "W-2", "W2", "AGI", "USD", "US", "ETF", "LLC"]);

/** "PROCEED WITH CAUTION" → "Proceed with caution". Mixed-case input is returned untouched. */
function sentence(s: string): string {
  if (!s) return s;
  if (s !== s.toUpperCase() || !/[A-Z]{2}/.test(s)) return s;
  const words = s.replace(/_/g, " ").split(/(\s+)/);
  return words
    .map((w, i) => {
      if (/^\s+$/.test(w)) return w;
      const bare = w.replace(/[^A-Z0-9&-]/g, "");
      if (ACRONYMS.has(bare)) return w;
      const lower = w.toLowerCase();
      return i === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
    })
    .join("");
}

const fmtFull = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(n);

/** Signed money with a real minus sign: "+$1,200" / "−$1,200". */
const fmtSigned = (n: number, fmt: (v: number) => string = fmtFull) =>
  `${n >= 0 ? "+" : "−"}${fmt(Math.abs(n))}`;

// "2026-09" -> "September 2026"
const monthLabelToText = (label: string) => {
  const [y, m] = label.split("-").map(Number);
  if (!y || !m) return label;
  return new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
};

// Label of the month before the current one, e.g. "2026-08"
const previousMonthLabel = () => {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
};

// "immediate" → "Immediate", "year_5" → "5 years"
const horizonLabel = (key: string) => {
  const m = /^year_(\d+)$/.exec(key);
  if (m) return `${m[1]} ${m[1] === "1" ? "year" : "years"}`;
  const t = key.replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const PRESET_SCENARIOS = [
  { label: "Buy a house", scenario: "What if I buy a $400K house with 20% down?" },
  { label: "Buy a car", scenario: "What if I buy a $35K car with a 5-year loan?" },
  { label: "Start a business", scenario: "What if I invest $50K to start a small business?" },
  { label: "Take a pay cut", scenario: "What if I take a $15K annual pay cut for my dream job?" },
  { label: "Have a child", scenario: "What if we have a child? (estimate $15K first year, then $12K/year)" },
  { label: "Pay off all debt", scenario: "What if I aggressively pay off all my debt as fast as possible?" },
  { label: "Take time off", scenario: "What if I quit my job and take 3 months off?" },
  { label: "Lump sum invest", scenario: "What if I invest $20K as a lump sum in index funds?" },
];

const VERDICT_TONES: Record<string, Tone> = {
  GREEN: "pos",
  LIGHT_GREEN: "pos",
  WARN: "warn",
  RED: "neg",
  DARK_RED: "neg",
};

const SUGGESTED_PROMPTS = [
  "How is my net worth trending?",
  "Where am I overspending?",
  "Am I on track for my goals?",
  "What should I pay off first?",
  "How much can I save this month?",
  "Set up a food budget for me",
  "Recategorize a merchant",
];

const ACTION_RECEIPT: Record<AdvisorAction["status"], { tone: Tone; icon: "check" | "alert" | "spark" }> = {
  done: { tone: "pos", icon: "check" },
  error: { tone: "neg", icon: "alert" },
  needs_confirmation: { tone: "warn", icon: "alert" },
};

/** Advisor replies use **bold** for emphasis; render it instead of showing asterisks. */
const renderInlineMarkdown = (text: string): ReactNode =>
  text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
      <strong key={i} style={{ fontWeight: 600 }}>{part.slice(2, -2)}</strong>
    ) : (
      part
    ),
  );

/** Saved message time: "12:33 PM" today, otherwise "Oct 30, 12:33 PM". */
const savedTs = (iso: string) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
  if (d.toDateString() === new Date().toDateString()) return time;
  const day = d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}),
  });
  return `${day}, ${time}`;
};

const COMPOSER_MAX_HEIGHT = 168;

// Recent turns sent to the model as context; older ones stay on screen only.
const HISTORY_CONTEXT_LIMIT = 30;

const ts = () =>
  new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });

// Local keyframes for the spinner / typing dots (respecting reduced motion).
const ADVISOR_CSS = `
@keyframes aiadv-spin { to { transform: rotate(360deg); } }
@keyframes aiadv-pulse { 0%, 80%, 100% { opacity: 0.25; transform: translateY(0); } 40% { opacity: 1; transform: translateY(-2px); } }
.aiadv-spinner { width: 14px; height: 14px; border-radius: 999px; border: 2px solid var(--border-strong); border-top-color: var(--accent); animation: aiadv-spin 0.8s linear infinite; flex-shrink: 0; }
.aiadv-dot { width: 6px; height: 6px; border-radius: 999px; background: var(--muted); animation: aiadv-pulse 1.2s ease-in-out infinite; }
.aiadv-dot:nth-child(2) { animation-delay: 0.15s; }
.aiadv-dot:nth-child(3) { animation-delay: 0.3s; }
.aiadv-insight:hover { background: var(--surface-2); }
.aiadv-insight[data-selected="true"], .aiadv-insight[data-selected="true"]:hover { background: var(--accent-soft); }
@media (prefers-reduced-motion: reduce) { .aiadv-spinner, .aiadv-dot { animation-duration: 2.4s; } }
`;

/** Muted status line with a small spinner — "Generating insights…". */
function LoadingLine({ text, center, style }: { text: string; center?: boolean; style?: CSSProperties }) {
  return (
    <div
      role="status"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: center ? "center" : "flex-start",
        gap: 10,
        fontSize: 13,
        color: "var(--muted)",
        textAlign: center ? "center" : undefined,
        ...style,
      }}
    >
      <span className="aiadv-spinner" aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}

/** Small round spark avatar used beside assistant messages. */
function SparkAvatar({ size = 28 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: 999,
        background: "var(--accent-soft)",
        color: "var(--accent)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <Icon name="spark" size={Math.round(size * 0.55)} />
    </span>
  );
}

/** Section label inside a card ("Assumptions", "Quick scenarios"). */
function Label({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div style={{ fontSize: 13, fontWeight: 500, color: "var(--muted)", ...style }}>{children}</div>;
}

export default function AIAdvisor() {
  const queryClient = useQueryClient();
  const { isMobile, m } = useResponsive();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuestion = searchParams.get("q");
  const sentInitialRef = useRef(false);
  const askParam = searchParams.get("ask");
  const sentAskRef = useRef(false);

  const [activeTab, setActiveTab] = useState<TabType>("insights");
  const [selectedInsight, setSelectedInsight] = useState<AIInsight | null>(null);
  const [selectedInsightIdx, setSelectedInsightIdx] = useState<number | null>(null);
  // Mobile only: the horizontal insight strip above the chat can be folded away
  const [insightStripOpen, setInsightStripOpen] = useState(true);

  // Insights via shared react-query cache (also used by Dashboard)
  const insightsQuery = useAIInsights();
  const insights = insightsQuery.data?.insights ?? [];
  const insightsLoading = insightsQuery.isPending || insightsQuery.isFetching;

  // Scenario state
  const [scenarioInput, setScenarioInput] = useState("");
  const [scenarioLoading, setScenarioLoading] = useState(false);
  const [scenarioResult, setScenarioResult] = useState<ScenarioResponse | null>(null);
  const [scenarioError, setScenarioError] = useState<string | null>(null);

  // Tax insights — only fetched while the TAX tab is active
  const taxQuery = useTaxInsights(activeTab === "tax");

  // Monthly review — fetched on page load (also powers the READY pill on the
  // INSIGHTS tab); auto-generates once via the hook when the GET returns null.
  const { query: reviewQuery, generate: reviewGenerate } = useMonthlyReview();
  const review = reviewQuery.data ?? null;
  const reviewReady = review !== null && review.month_label === previousMonthLabel();

  // Separate chat histories
  const welcomeMessage = (): Message => ({
    id: 1,
    role: "ai",
    text: "Welcome to the AI Advisor. I have access to your live financial data including accounts, transactions, goals, and net worth history. Ask me anything about your finances.",
    timestamp: ts(),
  });
  const [generalMessages, setGeneralMessages] = useState<Message[]>(() => [welcomeMessage()]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [insightMessages, setInsightMessages] = useState<Message[]>([]);

  const [input, setInput] = useState("");
  const composerRef = useRef<HTMLTextAreaElement>(null);

  // Grow the composer with its content, up to COMPOSER_MAX_HEIGHT, then scroll.
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, COMPOSER_MAX_HEIGHT)}px`;
  }, [input]);
  const [chatLoading, setChatLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(2);

  // Load the saved conversation once. Saved ids are offset so they never
  // collide with ids handed out locally (welcome = 1, nextId from 2).
  useEffect(() => {
    let cancelled = false;
    getChatHistory()
      .then((saved) => {
        if (cancelled || saved.length === 0) return;
        const loaded: Message[] = saved.map((m) => ({
          id: 1_000_000 + m.id,
          role: m.role === "assistant" ? "ai" : "user",
          text: m.text,
          timestamp: savedTs(m.created_at),
          ...(m.actions.length > 0 ? { actions: m.actions } : {}),
        }));
        jumpToEndRef.current = true;
        // Keep anything sent while the history was loading.
        setGeneralMessages((prev) => [prev[0], ...loaded, ...prev.slice(1)]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handleClearChat = async () => {
    setClearing(true);
    try {
      await clearChatHistory();
      setGeneralMessages([welcomeMessage()]);
      setConfirmClear(false);
    } finally {
      setClearing(false);
    }
  };

  // Current messages based on mode
  const messages = selectedInsight ? insightMessages : generalMessages;
  const setMessages = selectedInsight ? setInsightMessages : setGeneralMessages;

  // Auto-scroll to bottom on new messages; jump (no animation) when the
  // saved history first loads so a long conversation opens at the latest turn.
  const jumpToEndRef = useRef(false);
  useEffect(() => {
    const behavior = jumpToEndRef.current ? "auto" : "smooth";
    jumpToEndRef.current = false;
    messagesEndRef.current?.scrollIntoView({ behavior, block: "end" });
  }, [generalMessages, insightMessages, selectedInsight]);

  // Auto-send question from Dashboard "ASK ADVISOR" input
  useEffect(() => {
    if (initialQuestion && !sentInitialRef.current) {
      sentInitialRef.current = true;
      setActiveTab("insights");
      // Clear the URL param so refreshing doesn't re-send
      searchParams.delete("q");
      setSearchParams(searchParams, { replace: true });
      // Slight delay to let the component fully mount
      setTimeout(() => handleSend(initialQuestion), 300);
    }
  }, [initialQuestion]);

  // Auto-submit /advisor?ask=<text> into the general advisor chat exactly
  // once (e.g. from the command palette), then strip the param.
  useEffect(() => {
    if (askParam && !sentAskRef.current) {
      sentAskRef.current = true;
      setActiveTab("insights");
      setSelectedInsight(null);
      setSelectedInsightIdx(null);
      searchParams.delete("ask");
      setSearchParams(searchParams, { replace: true });
      // Slight delay to let the component fully mount
      setTimeout(() => handleSend(askParam), 300);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askParam]);

  // Per-insight one-click fix state, keyed by insight id.
  const [applyState, setApplyState] = useState<
    Record<string, { status: "pending" | "done" | "error"; summary?: string; detail?: string | null }>
  >({});

  const handleApplyAction = async (insight: AIInsight, key: string) => {
    const action = insight.action;
    if (!action) return;
    const current = applyState[key];
    if (current?.status === "pending" || current?.status === "done") return;
    setApplyState((prev) => ({ ...prev, [key]: { status: "pending" } }));
    try {
      const res = await applyInsightAction({ tool: action.tool, params: action.params });
      if (res.status === "done") {
        setApplyState((prev) => ({ ...prev, [key]: { status: "done", summary: res.summary } }));
        // Refresh the pages this fix touched (single synthetic action record).
        invalidateAfterAdvisorActions(queryClient, [
          { tool: res.tool, summary: res.summary, status: "done", detail: res.detail },
        ]);
      } else {
        setApplyState((prev) => ({ ...prev, [key]: { status: "error", detail: res.detail } }));
      }
    } catch (err) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ?? null;
      setApplyState((prev) => ({ ...prev, [key]: { status: "error", detail } }));
    }
  };

  const refreshInsights = () => {
    // Clear selection when refreshing
    setSelectedInsight(null);
    setSelectedInsightIdx(null);
    setInsightMessages([]);
    setApplyState({});
    insightsQuery.refetch();
  };

  const handleSelectInsight = (insight: AIInsight, idx: number) => {
    if (selectedInsightIdx === idx) return; // already selected
    setSelectedInsight(insight);
    setSelectedInsightIdx(idx);
    // Pre-seed chat with opening message
    setInsightMessages([
      {
        id: nextId.current++,
        role: "ai",
        text: insight.opening_message,
        timestamp: ts(),
      },
    ]);
    setInput("");
  };

  const handleBack = () => {
    setSelectedInsight(null);
    setSelectedInsightIdx(null);
    setInsightMessages([]);
    setInput("");
  };

  const handleSend = async (text?: string) => {
    const msg = text || input;
    if (!msg.trim() || chatLoading) return;

    const userMsg: Message = {
      id: nextId.current++,
      role: "user",
      text: msg,
      timestamp: ts(),
    };

    // Add to the correct history
    if (selectedInsight) {
      setInsightMessages((prev) => [...prev, userMsg]);
    } else {
      setGeneralMessages((prev) => [...prev, userMsg]);
    }
    setInput("");
    setChatLoading(true);

    // Build history from existing messages (excluding welcome message for general chat)
    const currentMessages = selectedInsight ? insightMessages : generalMessages;
    const history = currentMessages
      .filter((m) => selectedInsight ? true : m.id > 1)
      .slice(-HISTORY_CONTEXT_LIMIT)
      .map((m) => ({
        role: m.role === "ai" ? "assistant" : "user",
        content: m.text,
      }));

    try {
      let replyText: string;
      let actions: AdvisorAction[] = [];
      if (selectedInsight) {
        const data = await sendInsightChat(
          selectedInsight.id,
          selectedInsight.title,
          selectedInsight.detail,
          msg,
          history,
        );
        replyText = data.response;
      } else {
        const data = await sendAIChat(msg, history);
        replyText = data.reply;
        actions = data.actions ?? [];
      }
      const aiMsg: Message = {
        id: nextId.current++,
        role: "ai",
        text: replyText,
        timestamp: ts(),
        ...(actions.length > 0 ? { actions } : {}),
      };
      if (selectedInsight) {
        setInsightMessages((prev) => [...prev, aiMsg]);
      } else {
        setGeneralMessages((prev) => [...prev, aiMsg]);
        // Pages showing budgets/goals/bills/etc. should reflect any writes
        // the advisor just made.
        invalidateAfterAdvisorActions(queryClient, actions);
      }
    } catch {
      const errMsg: Message = {
        id: nextId.current++,
        role: "ai",
        text: "Sorry, I was unable to process that request. Please try again.",
        timestamp: ts(),
      };
      if (selectedInsight) {
        setInsightMessages((prev) => [...prev, errMsg]);
      } else {
        setGeneralMessages((prev) => [...prev, errMsg]);
      }
    } finally {
      setChatLoading(false);
    }
  };

  // ── Scenario handlers ──────────────────────────────────────────────

  const handleRunScenario = async (text?: string) => {
    const scenario = text || scenarioInput;
    if (!scenario.trim() || scenarioLoading) return;

    setScenarioLoading(true);
    setScenarioError(null);
    setScenarioResult(null);

    try {
      const result = await analyzeScenario(scenario);
      setScenarioResult(result);
    } catch {
      setScenarioError("Failed to analyze scenario. Please try again.");
    } finally {
      setScenarioLoading(false);
    }
  };

  const handleFollowUp = (question: string) => {
    // Switch to insights tab chat with the question pre-filled
    setActiveTab("insights");
    setSelectedInsight(null);
    setSelectedInsightIdx(null);
    setInput(question);
  };

  const buildChartData = () => {
    if (!scenarioResult) return [];
    const { impacts } = scenarioResult;
    const points: { label: string; withScenario: number; baseline: number }[] = [];

    const immediate = impacts.immediate;

    // Derive current NW: year_1 projected - year_1 change from today = current NW
    const derivedNW = impacts.year_1
      ? (impacts.year_1.projected_net_worth || 0) - (impacts.year_1.net_worth_change_from_today || 0)
      : 0;

    // Baseline is a flat "current net worth" reference line — we don't have a
    // no-scenario growth projection from the API, so don't pretend we do.
    points.push({ label: "Now", withScenario: derivedNW + (immediate?.net_worth_change || 0), baseline: derivedNW });

    const horizonMap: Record<string, string> = { year_1: "1 Year", year_5: "5 Years", year_10: "10 Years" };
    for (const [key, label] of Object.entries(horizonMap)) {
      const impact = impacts[key];
      if (impact) {
        points.push({
          label,
          withScenario: impact.projected_net_worth || 0,
          baseline: derivedNW,
        });
      }
    }

    return points;
  };

  const fmtDollar = (v: number) => {
    if (Math.abs(v) >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
    if (Math.abs(v) >= 1_000) return `$${(v / 1_000).toFixed(0)}k`;
    return `$${v.toFixed(0)}`;
  };

  // ── Shared pieces ──────────────────────────────────────────────────

  // Status receipts shown above an assistant reply that performed tool calls.
  // Read-only lookups collapse into a single muted line; writes render as
  // status-toned badges.
  const renderActions = (actions: AdvisorAction[]) => {
    const reads = actions.filter((a) => a.read);
    const writes = actions.filter((a) => !a.read);

    return (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 6, marginBottom: 6, maxWidth: "100%" }}>
        {reads.length > 0 && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--muted)" }}>
            <Icon name="search" size={13} />
            Looked up {reads.length} {reads.length === 1 ? "query" : "queries"}
          </span>
        )}
        {writes.map((action, i) => {
          const r = ACTION_RECEIPT[action.status] ?? ACTION_RECEIPT.error;
          return (
            <div key={i} style={{ display: "flex", flexDirection: "column", gap: 3, maxWidth: "100%" }}>
              <Badge
                tone={r.tone}
                style={{ height: "auto", minHeight: 24, padding: "4px 10px", whiteSpace: "normal", lineHeight: 1.4, fontWeight: 500, overflowWrap: "anywhere" }}
              >
                <Icon name={r.icon} size={13} />
                <span>
                  {action.summary}
                  {action.status === "needs_confirmation" && " · Confirm in chat"}
                </span>
              </Badge>
              {action.status === "error" && action.detail && (
                <span style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.45, paddingLeft: 4 }}>{action.detail}</span>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const renderMessage = (msg: Message) => {
    const isAI = msg.role === "ai";
    return (
      <div
        key={msg.id}
        style={{
          display: "flex",
          gap: 8,
          alignItems: "flex-end",
          justifyContent: isAI ? "flex-start" : "flex-end",
          marginBottom: 14,
        }}
      >
        {isAI && <SparkAvatar size={m(26, 28)} />}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: isAI ? "flex-start" : "flex-end",
            maxWidth: m("84%", "76%"),
            minWidth: 0,
          }}
        >
          {isAI && msg.actions && msg.actions.length > 0 && renderActions(msg.actions)}
          <div
            style={{
              background: isAI ? "var(--surface-2)" : "var(--accent)",
              color: isAI ? "var(--text)" : "var(--on-accent)",
              borderRadius: isAI ? "4px 18px 18px 18px" : "18px 18px 4px 18px",
              padding: "10px 14px",
              fontSize: m(15, 14),
              lineHeight: 1.55,
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
            }}
          >
            {isAI ? renderInlineMarkdown(msg.text) : msg.text}
          </div>
          <span style={{ fontSize: 11, color: "var(--faint)", marginTop: 4, padding: "0 4px" }}>
            {isAI ? "Advisor" : "You"} · {msg.timestamp}
          </span>
        </div>
      </div>
    );
  };

  const renderTyping = () => (
    <div style={{ display: "flex", gap: 8, alignItems: "flex-end", marginBottom: 14 }} role="status" aria-label="Advisor is thinking">
      <SparkAvatar size={m(26, 28)} />
      <div
        style={{
          background: "var(--surface-2)",
          borderRadius: "4px 18px 18px 18px",
          padding: "12px 14px",
          display: "flex",
          alignItems: "center",
          gap: 10,
        }}
      >
        <span style={{ display: "flex", gap: 4 }} aria-hidden="true">
          <span className="aiadv-dot" />
          <span className="aiadv-dot" />
          <span className="aiadv-dot" />
        </span>
        <span style={{ fontSize: 13, color: "var(--muted)" }}>Thinking…</span>
      </div>
    </div>
  );

  // Rounded input + round accent send button, pinned at the bottom of the chat column.
  const renderComposer = (placeholder: string) => (
    <div
      style={{
        padding: m("10px 12px 12px", "12px 16px 16px"),
        borderTop: "1px solid var(--border)",
        display: "flex",
        gap: 8,
        alignItems: "flex-end",
        flexShrink: 0,
        background: "var(--surface)",
      }}
    >
      <textarea
        ref={composerRef}
        rows={1}
        aria-label={placeholder}
        placeholder={placeholder}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          // Desktop: Enter sends, Shift+Enter adds a line. Phone: Return adds a
          // line and the send button sends. Never send mid-IME composition.
          if (e.key === "Enter" && !e.shiftKey && !isMobile && !e.nativeEvent.isComposing) {
            e.preventDefault();
            handleSend();
          }
        }}
        disabled={chatLoading}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 44,
          maxHeight: COMPOSER_MAX_HEIGHT,
          borderRadius: 14,
          border: "1px solid var(--border)",
          background: "var(--surface-2)",
          color: "var(--text)",
          fontSize: 15,
          lineHeight: 1.45,
          padding: "11px 14px",
          outline: "none",
          resize: "none",
          overflowY: "auto",
          display: "block",
        }}
      />
      <button
        onClick={() => handleSend()}
        disabled={chatLoading || !input.trim()}
        aria-label={chatLoading ? "Sending…" : "Send"}
        title="Send"
        style={{
          width: 44,
          height: 44,
          borderRadius: 999,
          border: "none",
          background: "var(--accent)",
          color: "var(--on-accent)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
          cursor: chatLoading || !input.trim() ? "default" : "pointer",
          opacity: chatLoading || !input.trim() ? 0.5 : 1,
          transition: "opacity 0.15s",
        }}
      >
        {chatLoading ? <span className="aiadv-spinner" style={{ borderColor: "var(--on-accent)", borderTopColor: "transparent" }} /> : <Icon name="send" size={18} />}
      </button>
    </div>
  );

  // One-click fix button (or its receipt) under an insight.
  const renderApplyAction = (insight: AIInsight, idx: number) => {
    const action = insight.action;
    if (!action) return null;
    const applyKey = insight.id || String(idx);
    const state = applyState[applyKey];
    if (state?.status === "done") {
      return (
        <Badge tone="pos" style={{ height: "auto", minHeight: 24, padding: "4px 10px", whiteSpace: "normal", lineHeight: 1.4, alignSelf: "flex-start", maxWidth: "100%" }}>
          <Icon name="check" size={13} />
          <span>{state.summary}</span>
        </Badge>
      );
    }
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start", maxWidth: "100%" }}>
        <Button
          size="sm"
          variant={state?.status === "error" ? "danger" : "secondary"}
          icon={state?.status === "error" ? "refresh" : state?.status === "pending" ? undefined : "check"}
          onClick={(e) => {
            e.stopPropagation();
            handleApplyAction(insight, applyKey);
          }}
          disabled={state?.status === "pending"}
          title={state?.status === "error" && state.detail ? state.detail : undefined}
          style={{ maxWidth: "100%", whiteSpace: "normal", textAlign: "left", height: "auto", minHeight: m(36, 32), padding: "6px 12px" }}
        >
          {state?.status === "pending" ? (
            <>
              <span className="aiadv-spinner" aria-hidden="true" />
              Applying…
            </>
          ) : state?.status === "error" ? (
            "Failed, retry"
          ) : (
            sentence(action.label)
          )}
        </Button>
        {state?.status === "error" && state.detail && (
          <span style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.4 }}>{state.detail}</span>
        )}
      </div>
    );
  };

  const insightBadges = (insight: AIInsight) => {
    const p = priorityMeta(insight.priority);
    const t = tagMeta(insight.tag);
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <Badge tone={p.tone}>{p.label}</Badge>
        <StatusDot tone={t.tone}>
          <span style={{ fontSize: 12 }}>{t.label}</span>
        </StatusDot>
      </div>
    );
  };

  // ── Chat views ─────────────────────────────────────────────────────

  const renderGeneralChat = () => (
    <>
      {/* Chat header */}
      <div
        style={{
          padding: m("10px 16px", "14px 18px"),
          borderBottom: "1px solid var(--border)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 10,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: 1 }}>
          <SparkAvatar size={m(32, 34)} />
          <div style={{ display: "flex", flexDirection: "column", minWidth: 0, overflow: "hidden" }}>
            <span style={{ fontSize: 15, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              Ask your advisor
            </span>
            <span style={{ fontSize: 12, color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {isMobile ? "Powered by Claude" : "Powered by Claude · Reads your live data"}
            </span>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          {reviewReady && (
            <Chip active tone="pos" onClick={() => setActiveTab("review")} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span style={{ width: 7, height: 7, borderRadius: 999, background: "var(--pos)" }} />
              {isMobile ? "Review ready" : "Monthly review ready"}
            </Chip>
          )}
          {generalMessages.length > 1 && (
            <Button
              size="sm"
              variant="ghost"
              icon="plus"
              aria-label="New chat"
              title="New chat"
              onClick={() => setConfirmClear(true)}
              disabled={chatLoading}
            >
              {isMobile ? null : "New chat"}
            </Button>
          )}
        </div>
      </div>
      {confirmClear && (
        <Modal
          title="Start a new chat?"
          width={420}
          onClose={() => setConfirmClear(false)}
          footer={
            <>
              <Button onClick={() => setConfirmClear(false)}>Cancel</Button>
              <Button variant="danger" icon="trash" onClick={handleClearChat} disabled={clearing}>
                {clearing ? "Clearing…" : "Clear conversation"}
              </Button>
            </>
          }
        >
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
            This deletes the saved conversation on all your devices. Budgets, goals and bills the advisor changed stay as
            they are.
          </p>
        </Modal>
      )}

      {/* Messages */}
      <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: m("16px 14px 8px", "18px 18px 8px") }}>
        {generalMessages.map(renderMessage)}
        {chatLoading && renderTyping()}
        <div ref={messagesEndRef} />
      </div>

      {/* Suggested prompts */}
      <div
        className="no-scrollbar"
        style={{
          padding: m("6px 12px 8px", "6px 16px 10px"),
          display: "flex",
          gap: 8,
          flexWrap: "nowrap",
          overflowX: "auto",
          WebkitOverflowScrolling: "touch",
          flexShrink: 0,
        }}
      >
        {SUGGESTED_PROMPTS.map((prompt) => (
          <Chip
            key={prompt}
            onClick={() => handleSend(prompt)}
            style={{ opacity: chatLoading ? 0.5 : 1, cursor: chatLoading ? "default" : "pointer", background: "var(--surface)" }}
          >
            {prompt}
          </Chip>
        ))}
      </div>

      {renderComposer("Ask about your finances…")}
    </>
  );

  const renderInsightDetail = () => {
    if (!selectedInsight) return null;
    const keyNumbers = selectedInsight.key_numbers ?? [];

    return (
      <>
        {/* Back button */}
        <div
          style={{
            padding: m("4px 8px", "8px 10px"),
            borderBottom: "1px solid var(--border)",
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexShrink: 0,
          }}
        >
          <Button variant="ghost" size={m("md", "sm") as "md" | "sm"} icon="back" onClick={handleBack} style={{ color: "var(--muted)", paddingLeft: 8 }}>
            All insights
          </Button>
        </div>

        {/* Scrollable content area */}
        <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: m("16px 14px 8px", "18px 18px 8px") }}>
          {insightBadges(selectedInsight)}

          <h2 style={{ margin: "10px 0 4px", fontSize: m(19, 18), fontWeight: 600, lineHeight: 1.3 }}>{selectedInsight.title}</h2>
          {selectedInsight.subtitle && (
            <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 10 }}>{selectedInsight.subtitle}</div>
          )}

          <div style={{ fontSize: m(15, 14), color: "var(--text)", lineHeight: 1.6, marginBottom: 16 }}>{selectedInsight.detail}</div>

          {selectedInsight.action && <div style={{ marginBottom: 16 }}>{renderApplyAction(selectedInsight, selectedInsightIdx ?? 0)}</div>}

          {/* Key numbers */}
          {keyNumbers.length > 0 && (
            <div
              style={{
                background: "var(--surface-2)",
                borderRadius: 16,
                padding: m("12px 14px", "14px 16px"),
                marginBottom: 20,
                display: "flex",
                flexDirection: "column",
                gap: 12,
              }}
            >
              <span style={{ fontSize: 14, fontWeight: 600 }}>Key numbers</span>
              {keyNumbers.map((kn, i) => {
                const tone = KEY_NUMBER_TONES[kn.type] ?? "neutral";
                return (
                  <div key={i} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
                      <span style={{ fontSize: 13, color: "var(--muted)", minWidth: 0 }}>{kn.label}</span>
                      <span
                        style={{
                          fontSize: 15,
                          fontWeight: 600,
                          whiteSpace: "nowrap",
                          color: tone === "neutral" ? "var(--text)" : tone === "pos" ? "var(--pos)" : "var(--neg)",
                        }}
                      >
                        {kn.value}
                      </span>
                    </div>
                    <ProgressBar value={0.6} tone={tone} height={5} />
                  </div>
                );
              })}
            </div>
          )}

          {/* Focused conversation */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "4px 0 14px" }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>Focused conversation</span>
            <span style={{ flex: 1, height: 1, background: "var(--border)" }} />
          </div>

          {insightMessages.map(renderMessage)}
          {chatLoading && renderTyping()}
          <div ref={messagesEndRef} />
        </div>

        {renderComposer("Ask a follow-up question…")}
      </>
    );
  };

  // ── Insight lists ──────────────────────────────────────────────────

  const insightsHeaderTitle = (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      Insights
      {!insightsLoading && insights.length > 0 && <Badge tone="accent">{insights.length}</Badge>}
    </span>
  );

  const renderInsightStates = (compact: boolean) => {
    if (insightsLoading) {
      return <LoadingLine text="Generating insights…" style={{ padding: compact ? "6px 0 12px" : "20px 12px" }} />;
    }
    if (insightsQuery.isError) {
      return (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: compact ? "4px 0 12px" : "16px 12px", flexWrap: "wrap" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--neg)" }}>
            <Icon name="alert" size={15} />
            Failed to load insights
          </span>
          <Button size="sm" icon="refresh" onClick={refreshInsights}>
            Retry
          </Button>
        </div>
      );
    }
    if (insights.length === 0) {
      return <div style={{ fontSize: 13, color: "var(--muted)", padding: compact ? "4px 0 12px" : "20px 12px" }}>No insights available</div>;
    }
    return null;
  };

  // Mobile: the desktop insights sidebar becomes a horizontally scrollable
  // strip of compact cards above the chat. Tapping a card opens its detail.
  const renderMobileInsightStrip = () => {
    const state = insightStripOpen ? renderInsightStates(true) : null;
    return (
      <div style={{ flexShrink: 0, borderBottom: "1px solid var(--border)", background: "var(--bg)", padding: "0 16px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, minHeight: 48 }}>
          <button
            onClick={() => setInsightStripOpen((v) => !v)}
            aria-expanded={insightStripOpen}
            style={{
              background: "transparent",
              border: "none",
              padding: "10px 0",
              minHeight: 44,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 8,
              minWidth: 0,
              color: "var(--text)",
              fontSize: 15,
              fontWeight: 600,
              textAlign: "left",
            }}
          >
            <span
              style={{
                display: "flex",
                color: "var(--muted)",
                transform: insightStripOpen ? "rotate(0deg)" : "rotate(-90deg)",
                transition: "transform 0.15s",
              }}
            >
              <Icon name="down" size={16} />
            </span>
            {insightsHeaderTitle}
          </button>
          {!insightsLoading && (
            <LinkButton onClick={refreshInsights} style={{ minHeight: 44, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Icon name="refresh" size={14} />
              Refresh
            </LinkButton>
          )}
        </div>

        {insightStripOpen &&
          (state ?? (
            <div
              className="no-scrollbar"
              style={{
                display: "flex",
                gap: 10,
                overflowX: "auto",
                padding: "2px 16px 14px",
                margin: "0 -16px",
                scrollSnapType: "x proximity",
                scrollPaddingLeft: 16,
              }}
            >
              {insights.map((insight, idx) => (
                <div
                  key={insight.id || idx}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleSelectInsight(insight, idx)}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && handleSelectInsight(insight, idx)}
                  style={{
                    flex: "0 0 auto",
                    width: "min(260px, 74vw)",
                    padding: 14,
                    borderRadius: 18,
                    border: "1px solid var(--border)",
                    background: "var(--surface)",
                    cursor: "pointer",
                    scrollSnapAlign: "start",
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  {insightBadges(insight)}
                  <div
                    style={{
                      fontSize: 15,
                      fontWeight: 600,
                      lineHeight: 1.35,
                      display: "-webkit-box",
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: "vertical",
                      overflow: "hidden",
                    }}
                  >
                    {insight.title}
                  </div>
                  {insight.subtitle && (
                    <div style={{ fontSize: 13, color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {insight.subtitle}
                    </div>
                  )}
                  {insight.action && <div style={{ marginTop: 4 }}>{renderApplyAction(insight, idx)}</div>}
                </div>
              ))}
            </div>
          ))}
      </div>
    );
  };

  const renderDesktopInsightList = () => {
    const state = renderInsightStates(false);
    return (
      <Card padding={0} style={{ width: "clamp(250px, 30%, 320px)", flexShrink: 0, gap: 0, overflow: "hidden" }}>
        <div style={{ padding: "14px 16px 10px", borderBottom: "1px solid var(--border)" }}>
          <SectionHeader
            icon="spark"
            title={insightsHeaderTitle}
            subtitle="Tap one to dig in"
            action={
              !insightsLoading ? (
                <LinkButton onClick={refreshInsights} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Icon name="refresh" size={14} />
                  Refresh
                </LinkButton>
              ) : undefined
            }
          />
        </div>
        <div style={{ flex: 1, overflow: "auto", padding: 8, display: "flex", flexDirection: "column", gap: 4 }}>
          {state ??
            insights.map((insight, idx) => {
              const selected = selectedInsightIdx === idx;
              return (
                <div
                  key={insight.id || idx}
                  className="aiadv-insight"
                  data-selected={selected}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selected}
                  onClick={() => handleSelectInsight(insight, idx)}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && handleSelectInsight(insight, idx)}
                  style={{
                    padding: 12,
                    borderRadius: 14,
                    cursor: "pointer",
                    transition: "background 0.15s",
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                    boxShadow: selected ? "inset 0 0 0 1px var(--accent)" : "none",
                  }}
                >
                  {insightBadges(insight)}
                  <div style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.4, color: "var(--text)" }}>{insight.title}</div>
                  {insight.subtitle && <div style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.4 }}>{insight.subtitle}</div>}
                  {insight.action && <div style={{ marginTop: 2 }}>{renderApplyAction(insight, idx)}</div>}
                </div>
              );
            })}
        </div>
      </Card>
    );
  };

  // ── Scenarios ──────────────────────────────────────────────────────

  const renderScenarios = () => {
    const chartData = buildChartData();
    const verdictTone: Tone = scenarioResult ? VERDICT_TONES[scenarioResult.verdict_color] ?? "neutral" : "neutral";

    return (
      <Page maxWidth={920}>
        <Card>
          <SectionHeader
            icon="trend"
            title="Scenario planner"
            subtitle={`Describe a financial "what if" and Claude will project the impact on your real numbers.`}
          />

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <Label>Quick scenarios</Label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {PRESET_SCENARIOS.map((p) => (
                <Chip
                  key={p.label}
                  active={scenarioInput === p.scenario && (scenarioLoading || !!scenarioResult)}
                  onClick={() => {
                    if (scenarioLoading) return;
                    setScenarioInput(p.scenario);
                    handleRunScenario(p.scenario);
                  }}
                  style={{ opacity: scenarioLoading ? 0.5 : 1, cursor: scenarioLoading ? "not-allowed" : "pointer" }}
                >
                  {p.label}
                </Chip>
              ))}
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <Label>Or describe your own</Label>
            <div style={{ display: "flex", gap: 8 }}>
              <TextInput
                type="text"
                aria-label="Describe a scenario"
                value={scenarioInput}
                onChange={(e) => setScenarioInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleRunScenario()}
                placeholder="What if I buy a $400K house with 20% down?"
                disabled={scenarioLoading}
                style={{ flex: 1, minWidth: 0, height: 44, borderRadius: 14 }}
              />
              <Button
                variant="primary"
                icon={scenarioLoading ? undefined : "spark"}
                onClick={() => handleRunScenario()}
                disabled={scenarioLoading || !scenarioInput.trim()}
                style={{ height: 44, flexShrink: 0 }}
              >
                {scenarioLoading ? "Analyzing…" : "Analyze"}
              </Button>
            </div>
          </div>
        </Card>

        {scenarioLoading && <LoadingLine center text="Running scenario analysis…" style={{ padding: "32px 16px" }} />}

        {scenarioError && (
          <div
            role="alert"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "12px 14px",
              fontSize: 13,
              color: "var(--neg)",
              background: "var(--neg-soft)",
              borderRadius: "var(--radius-md)",
            }}
          >
            <Icon name="alert" size={16} />
            {scenarioError}
          </div>
        )}

        {scenarioResult && !scenarioLoading && (
          <>
            {/* Scenario + verdict */}
            <Card>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0, flex: "1 1 280px" }}>
                  <Label>Scenario</Label>
                  <span style={{ fontSize: m(16, 17), fontWeight: 600, lineHeight: 1.4 }}>{scenarioResult.scenario}</span>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: m("flex-start", "flex-end") }}>
                  <Label>Verdict</Label>
                  <Badge tone={verdictTone} style={{ height: 26, padding: "0 12px", fontSize: 13 }}>
                    {sentence(scenarioResult.verdict)}
                  </Badge>
                </div>
              </div>

              {scenarioResult.assumptions.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
                  <Label>Assumptions</Label>
                  {scenarioResult.assumptions.map((a, i) => (
                    <div key={i} style={{ display: "flex", gap: 10, fontSize: 14, lineHeight: 1.55 }}>
                      <span style={{ width: 6, height: 6, borderRadius: 999, background: "var(--faint)", marginTop: 8, flexShrink: 0 }} />
                      <span>{a}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            {/* Impact timeline */}
            <Card>
              <SectionHeader title="Impact timeline" subtitle="Net worth change by horizon" />
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: m("repeat(2, minmax(0, 1fr))", "repeat(auto-fill, minmax(160px, 1fr))"),
                  gap: 10,
                }}
              >
                {Object.entries(scenarioResult.impacts).map(([key, impact]) => {
                  const val = impact.net_worth_change ?? impact.net_worth_change_from_today ?? 0;
                  return (
                    <StatTile
                      key={key}
                      label={horizonLabel(key)}
                      value={<span style={{ color: amountColor(val) }}>{fmtSigned(val, fmtDollar)}</span>}
                      sub={impact.projected_net_worth != null ? `Projected ${fmtDollar(impact.projected_net_worth)}` : undefined}
                    />
                  );
                })}
              </div>

              {chartData.length > 1 && (
                <div style={{ marginTop: 4 }}>
                  <ResponsiveContainer width="100%" height={m(200, 240)}>
                    <LineChart data={chartData} margin={m({ top: 10, right: 8, bottom: 0, left: 0 }, { top: 10, right: 16, bottom: 4, left: 4 })}>
                      <CartesianGrid stroke="var(--border)" vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: "var(--muted)", fontSize: 12 }} axisLine={false} tickLine={false} />
                      <YAxis
                        width={m(48, 56)}
                        tickFormatter={(v: number) => fmtDollar(v)}
                        tick={{ fill: "var(--muted)", fontSize: 12 }}
                        axisLine={false}
                        tickLine={false}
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
                        labelStyle={{ color: "var(--muted)", marginBottom: 4 }}
                        itemStyle={{ color: "var(--text)" }}
                        formatter={(v: number) => [`$${v.toLocaleString()}`, ""]}
                      />
                      <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: "var(--muted)", paddingTop: 6 }} />
                      <Line
                        type="monotone"
                        dataKey="withScenario"
                        name="With scenario"
                        stroke="var(--accent)"
                        strokeWidth={2.5}
                        dot={{ fill: "var(--accent)", stroke: "var(--surface)", strokeWidth: 2, r: 4 }}
                        activeDot={{ r: 5 }}
                      />
                      <Line
                        type="monotone"
                        dataKey="baseline"
                        name="Current net worth"
                        stroke="var(--muted)"
                        strokeWidth={2}
                        strokeDasharray="6 4"
                        dot={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>

            {/* AI analysis + key question */}
            <Card>
              <SectionHeader icon="spark" title="AI analysis" />
              <div
                style={{
                  fontSize: m(15, 14),
                  lineHeight: 1.6,
                  padding: "12px 14px",
                  background: "var(--surface-2)",
                  borderRadius: 14,
                  whiteSpace: "pre-wrap",
                }}
              >
                {scenarioResult.ai_analysis}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <Label>Key question</Label>
                <span style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.5 }}>{scenarioResult.key_question}</span>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Button
                  variant="primary"
                  icon="spark"
                  onClick={() => handleFollowUp(`Regarding the scenario "${scenarioResult.scenario}": ${scenarioResult.key_question}`)}
                  style={{ flex: m("1 1 auto", undefined) }}
                >
                  Ask follow-up
                </Button>
                <Button
                  icon="plus"
                  onClick={() => {
                    setScenarioResult(null);
                    setScenarioInput("");
                    setScenarioError(null);
                  }}
                  style={{ flex: m("1 1 auto", undefined) }}
                >
                  New scenario
                </Button>
              </div>
            </Card>
          </>
        )}
      </Page>
    );
  };

  // ── Tax ────────────────────────────────────────────────────────────

  const renderTax = () => {
    const taxData = taxQuery.data;

    if (taxQuery.isLoading) {
      return <LoadingLine center text="Analyzing tax optimization opportunities…" style={{ flex: 1, padding: "48px 16px" }} />;
    }

    if (taxQuery.isError) {
      return (
        <EmptyState
          icon="alert"
          title="Couldn't load tax insights"
          body="Something went wrong. Please try again."
          action={
            <Button icon="refresh" onClick={() => taxQuery.refetch()}>
              Retry
            </Button>
          }
        />
      );
    }

    if (!taxData) return null;

    const summary = taxData.estimated_tax_summary;
    const updatedAt = taxData.generated_at
      ? new Date(taxData.generated_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
      : "";

    return (
      <Page maxWidth={920}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: m(18, 20), fontWeight: 600 }}>Tax optimization · {taxData.tax_year}</h2>
            {updatedAt && <span style={{ fontSize: 13, color: "var(--muted)" }}>Last updated {updatedAt}</span>}
          </div>
          <Button
            size="sm"
            icon={taxQuery.isFetching ? undefined : "refresh"}
            onClick={() => taxQuery.refetch()}
            disabled={taxQuery.isFetching}
            style={{ flexShrink: 0 }}
          >
            {taxQuery.isFetching ? "Refreshing…" : "Refresh"}
          </Button>
        </div>

        {summary && (
          <Card>
            <SectionHeader icon="bill" title="Estimated tax summary" />
            <div style={{ display: "grid", gridTemplateColumns: m("repeat(2, minmax(0, 1fr))", "repeat(3, minmax(0, 1fr))"), gap: 10 }}>
              <StatTile
                label="Annual income (est)"
                value={summary.estimated_annual_income != null ? `$${summary.estimated_annual_income.toLocaleString()}` : "—"}
              />
              <StatTile
                label="Federal tax (est)"
                value={summary.estimated_federal_tax != null ? `$${summary.estimated_federal_tax.toLocaleString()}` : "—"}
              />
              <StatTile label="Effective rate" value={`${summary.estimated_effective_rate?.toFixed(1) ?? "—"}%`} />
            </div>
            {summary.disclaimer && <span style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.5 }}>{summary.disclaimer}</span>}
          </Card>
        )}

        {taxData.insights.map((insight, idx) => {
          const p = priorityMeta(insight.priority);
          return (
            <Card key={idx}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 13, color: "var(--muted)", fontWeight: 500, minWidth: 0 }}>{sentence(insight.category)}</span>
                <Badge tone={p.tone}>{p.label} priority</Badge>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span style={{ fontSize: 16, fontWeight: 600, lineHeight: 1.35 }}>{insight.title}</span>
                <span style={{ fontSize: 14, color: "var(--muted)", lineHeight: 1.55 }}>{insight.detail}</span>
              </div>
              {insight.estimated_savings != null && (
                <Badge tone="pos" style={{ alignSelf: "flex-start", height: 26, padding: "0 10px", fontSize: 13 }}>
                  Estimated savings ~${insight.estimated_savings.toLocaleString()}
                </Badge>
              )}
              {insight.action && (
                <div
                  style={{
                    display: "flex",
                    gap: 10,
                    alignItems: "flex-start",
                    padding: "10px 12px",
                    background: "var(--surface-2)",
                    borderRadius: 12,
                    fontSize: 13,
                    lineHeight: 1.5,
                  }}
                >
                  <span style={{ color: "var(--accent)", display: "flex", marginTop: 1 }}>
                    <Icon name="target" size={16} />
                  </span>
                  <span>
                    <span style={{ fontWeight: 600 }}>Next step: </span>
                    {sentence(insight.action)}
                  </span>
                </div>
              )}
            </Card>
          );
        })}

        <div style={{ fontSize: 12, color: "var(--faint)", lineHeight: 1.5, padding: "4px 2px" }}>
          This is not professional tax advice. Consult a CPA or tax professional for personalized guidance.
        </div>
      </Page>
    );
  };

  // ── Monthly review ─────────────────────────────────────────────────

  const renderMonthlyReview = () => {
    const generating = review === null && reviewGenerate.isPending;

    if (reviewQuery.isLoading || generating || (review === null && !reviewQuery.isError && !reviewGenerate.isError)) {
      return <LoadingLine center text="Reviewing last month's spending…" style={{ flex: 1, padding: "48px 16px" }} />;
    }

    if (reviewQuery.isError || (review === null && reviewGenerate.isError)) {
      return (
        <EmptyState
          icon="alert"
          title="Couldn't load the monthly review"
          body="Something went wrong. Please try again."
          action={
            <Button
              icon="refresh"
              onClick={() => {
                if (reviewQuery.isError) reviewQuery.refetch();
                else reviewGenerate.mutate();
              }}
            >
              Retry
            </Button>
          }
        />
      );
    }

    if (!review) return null;

    const { stats, review: rev } = review.content;
    const allZero = stats.total_income === 0 && stats.total_spending === 0 && stats.net === 0;
    const rowDivider = (i: number, n: number): CSSProperties => ({
      padding: "12px 0",
      borderBottom: i < n - 1 ? "1px solid var(--border)" : "none",
      display: "flex",
      flexDirection: "column",
      gap: 4,
    });
    const rowHead: CSSProperties = { display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 };

    return (
      <Page maxWidth={880}>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <h2 style={{ margin: 0, fontSize: m(18, 20), fontWeight: 600 }}>{monthLabelToText(review.month_label)} review</h2>
          <span style={{ fontSize: 13, color: "var(--muted)" }}>
            Generated {new Date(review.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
          </span>
        </div>

        <Card>
          <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
            <SparkAvatar size={34} />
            <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
              <span style={{ fontSize: m(17, 18), fontWeight: 600, lineHeight: 1.4 }}>{rev.headline}</span>
              <span style={{ fontSize: 14, color: "var(--muted)", lineHeight: 1.6 }}>{rev.summary}</span>
            </div>
          </div>

          {allZero && (
            <div
              style={{
                display: "flex",
                gap: 8,
                alignItems: "flex-start",
                fontSize: 13,
                color: "var(--info)",
                background: "var(--info-soft)",
                borderRadius: 12,
                padding: "10px 12px",
                lineHeight: 1.5,
              }}
            >
              <span style={{ display: "flex", marginTop: 1 }}>
                <Icon name="alert" size={15} />
              </span>
              No transactions were recorded for this month. The numbers below are real zeros, not estimates.
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: m(8, 10) }}>
            <StatTile label="Income" value={fmtFull(stats.total_income)} tone="pos" />
            <StatTile label="Spending" value={fmtFull(stats.total_spending)} />
            <StatTile label="Net" value={<span style={{ color: amountColor(stats.net) }}>{fmtSigned(stats.net)}</span>} />
          </div>
        </Card>

        {rev.overspending.length > 0 && (
          <Card>
            <SectionHeader title="Overspending" action={<Badge tone="neg">{rev.overspending.length}</Badge>} />
            <div>
              {rev.overspending.map((o, i) => (
                <div key={i} style={rowDivider(i, rev.overspending.length)}>
                  <div style={rowHead}>
                    <span style={{ fontSize: 15, fontWeight: 500, minWidth: 0, overflowWrap: "anywhere" }}>{sentence(o.category)}</span>
                    <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", flexShrink: 0 }}>
                      <span style={{ fontSize: 15, fontWeight: 600, color: "var(--neg)", whiteSpace: "nowrap" }}>{fmtFull(o.spent)}</span>
                      <span style={{ fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap" }}>{fmtSigned(o.vs_prior)} vs prior</span>
                    </span>
                  </div>
                  <span style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>{o.advice}</span>
                </div>
              ))}
            </div>
          </Card>
        )}

        {rev.cut_backs.length > 0 && (
          <Card>
            <SectionHeader title="Where to cut back" />
            <div>
              {rev.cut_backs.map((c, i) => (
                <div key={i} style={rowDivider(i, rev.cut_backs.length)}>
                  <div style={rowHead}>
                    <span style={{ fontSize: 15, fontWeight: 500, minWidth: 0, overflowWrap: "anywhere" }}>{sentence(c.area)}</span>
                    <Badge tone="pos">Save ~{fmtFull(c.monthly_savings_estimate)}/mo</Badge>
                  </div>
                  <span style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>{c.how}</span>
                </div>
              ))}
            </div>
          </Card>
        )}

        {rev.repeated_charges.length > 0 && (
          <Card>
            <SectionHeader title="Repeated charges" />
            {isMobile ? (
              <div>
                {rev.repeated_charges.map((r, i) => (
                  <ListRow
                    key={i}
                    title={r.name}
                    subtitle={r.note || undefined}
                    value={fmtFull(r.total)}
                    valueSub={`×${r.count}`}
                    divider={i < rev.repeated_charges.length - 1}
                  />
                ))}
              </div>
            ) : (
              <div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "200px 70px 100px 1fr",
                    gap: 12,
                    padding: "0 0 8px",
                    borderBottom: "1px solid var(--border)",
                    fontSize: 11,
                    fontWeight: 500,
                    textTransform: "uppercase",
                    letterSpacing: "0.04em",
                    color: "var(--muted)",
                  }}
                >
                  <span>Name</span>
                  <span>Count</span>
                  <span style={{ textAlign: "right" }}>Total</span>
                  <span>Note</span>
                </div>
                {rev.repeated_charges.map((r, i) => (
                  <div
                    key={i}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "200px 70px 100px 1fr",
                      gap: 12,
                      padding: "10px 0",
                      borderBottom: i < rev.repeated_charges.length - 1 ? "1px solid var(--border)" : "none",
                      fontSize: 14,
                      alignItems: "baseline",
                    }}
                  >
                    <span style={{ fontWeight: 500, overflowWrap: "anywhere" }}>{r.name}</span>
                    <span>
                      <Badge>×{r.count}</Badge>
                    </span>
                    <span style={{ fontWeight: 600, textAlign: "right", whiteSpace: "nowrap" }}>{fmtFull(r.total)}</span>
                    <span style={{ color: "var(--muted)", fontSize: 13, lineHeight: 1.5 }}>{r.note}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        )}

        {rev.possible_duplicates.length > 0 && (
          <Card>
            <SectionHeader title="Possible duplicate charges" action={<Badge tone="neg">{rev.possible_duplicates.length}</Badge>} />
            <div>
              {rev.possible_duplicates.map((d, i) => (
                <div key={i} style={rowDivider(i, rev.possible_duplicates.length)}>
                  <div style={rowHead}>
                    <span style={{ fontSize: 15, fontWeight: 500, minWidth: 0, overflowWrap: "anywhere" }}>{d.name}</span>
                    <span style={{ fontSize: 15, fontWeight: 600, color: "var(--neg)", whiteSpace: "nowrap" }}>{fmtFull(d.amount)}</span>
                  </div>
                  <span style={{ fontSize: 12, color: "var(--muted)" }}>{d.dates.join(" · ")}</span>
                  <span style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>{d.note}</span>
                </div>
              ))}
            </div>
          </Card>
        )}

        {rev.wins.length > 0 && (
          <Card>
            <SectionHeader title="Wins" />
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {rev.wins.map((w, i) => (
                <div key={i} style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 14, lineHeight: 1.55 }}>
                  <span
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 999,
                      background: "var(--pos-soft)",
                      color: "var(--pos)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <Icon name="check" size={13} strokeWidth={2.4} />
                  </span>
                  <span>{w}</span>
                </div>
              ))}
            </div>
          </Card>
        )}
      </Page>
    );
  };

  // ── Layout ─────────────────────────────────────────────────────────

  const tabOptions = (["insights", "scenarios", "tax", "review"] as TabType[]).map((tab) => ({
    value: tab,
    label: isMobile && tab === "review" ? "Review" : TAB_LABELS[tab],
  }));

  const scrollPane: CSSProperties = { flex: 1, minHeight: 0, overflow: "auto", display: "flex", flexDirection: "column" };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
        overflowWrap: "break-word",
        background: "var(--bg)",
      }}
    >
      <style>{ADVISOR_CSS}</style>

      {/* Sub-tabs */}
      <div style={{ padding: m("0 16px", "12px 28px 0"), flexShrink: 0, background: "var(--bg)" }}>
        <Tabs options={tabOptions} value={activeTab} onChange={setActiveTab} />
      </div>

      {/* Tab content */}
      {activeTab === "insights" && isMobile ? (
        <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, overflow: "hidden" }}>
          {!selectedInsight && renderMobileInsightStrip()}
          <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", background: "var(--bg)" }}>
            {selectedInsight ? renderInsightDetail() : renderGeneralChat()}
          </div>
        </div>
      ) : activeTab === "insights" ? (
        <div style={{ display: "flex", flex: 1, minHeight: 0, gap: 16, padding: "16px 28px 24px" }}>
          {renderDesktopInsightList()}
          <Card padding={0} style={{ flex: 1, gap: 0, overflow: "hidden" }}>
            {selectedInsight ? renderInsightDetail() : renderGeneralChat()}
          </Card>
        </div>
      ) : activeTab === "scenarios" ? (
        <div style={scrollPane}>{renderScenarios()}</div>
      ) : activeTab === "tax" ? (
        <div style={scrollPane}>{renderTax()}</div>
      ) : (
        <div style={scrollPane}>{renderMonthlyReview()}</div>
      )}
    </div>
  );
}
