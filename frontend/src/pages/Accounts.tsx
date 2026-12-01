import { useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AreaChart,
  Area,
  CartesianGrid,
  XAxis,
  YAxis,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import { useNetworthCurrent, useNetworthHistory } from "../hooks/useNetworth";
import { useTransactions, useTransactionSummary } from "../hooks/useTransactions";
import ConnectAccount from "../components/ConnectAccount";
import { useNavigate } from "react-router-dom";
import {
  createManualAccount,
  updateManualAccount,
  getAccounts,
  ManualAccountCreate,
  ManualAccountUpdate,
} from "../services/api";
import { getMonthRange, parseServerDate, parseLocalDate } from "../lib/format";
import { getCategoryStyle } from "../lib/categories";
import { useResponsive } from "../hooks/useIsMobile";
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  ListRow,
  Page,
  PageHeader,
  SectionHeader,
  Select,
  Stat,
  StatTile,
  TextInput,
  amountColor,
} from "../components/ui";
import { Icon } from "../components/icons";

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
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 }).format(n);

/** Signed whole-dollar amount using a real minus sign. */
const fmtSigned = (n: number) => (n < 0 ? `−${fmt(Math.abs(n))}` : fmt(n));

function timeAgo(dateStr: string | null | undefined): string {
  if (!dateStr) return "";
  const diff = Date.now() - parseServerDate(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

/** "depository" → "Depository", "credit_card" → "Credit card". */
function humanize(s: string | null | undefined): string {
  if (!s) return "";
  const t = s.replace(/_/g, " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Up to two initials from a name ("Chase Bank" → "CB"). */
function initials(s: string): string {
  const words = s.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/** Sync state text: "Updated 2h ago" for manual, "Synced 2h ago" for Plaid. */
function syncText(isManual: boolean, lastUpdated: string | null | undefined): string {
  const ago = timeAgo(lastUpdated);
  if (isManual) return ago ? `Updated ${ago}` : "Updated just now";
  return ago ? `Synced ${ago}` : "Synced";
}

const LIABILITY_TYPES = ["loan", "credit"];

const ACCOUNT_TYPE_OPTIONS = [
  { label: "Checking", type: "depository", subtype: "checking" },
  { label: "Savings", type: "depository", subtype: "savings" },
  { label: "Cash", type: "depository", subtype: "cash" },
  { label: "HSA", type: "depository", subtype: "hsa" },
  { label: "Investment", type: "investment", subtype: "brokerage" },
  { label: "401k", type: "investment", subtype: "401k" },
  { label: "IRA", type: "investment", subtype: "ira" },
  { label: "Roth IRA", type: "investment", subtype: "roth" },
  { label: "Crypto", type: "investment", subtype: "crypto" },
  { label: "Real estate", type: "investment", subtype: "real_estate" },
  { label: "Student loan", type: "loan", subtype: "student" },
  { label: "Auto loan", type: "loan", subtype: "auto" },
  { label: "Mortgage", type: "loan", subtype: "mortgage" },
  { label: "Personal loan", type: "loan", subtype: "personal" },
  { label: "Credit card", type: "credit", subtype: "credit_card" },
  { label: "Other", type: "other", subtype: "other" },
];

const chartTooltipStyle = {
  backgroundColor: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: 12,
  fontSize: 12,
  color: "var(--text)",
  boxShadow: "var(--shadow-pop)",
};

export default function Accounts() {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [updateBalanceId, setUpdateBalanceId] = useState<number | null>(null);
  // Mobile only: list view vs. full-width detail view.
  const [mobileDetail, setMobileDetail] = useState(false);
  const listScrollRef = useRef(0);
  const { isMobile, m } = useResponsive();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const scrollContainer = (): HTMLElement | null =>
    (document.querySelector("main") as HTMLElement | null) ?? document.scrollingElement as HTMLElement | null;

  // Mobile: open the detail view, remembering the list scroll position.
  const openMobileDetail = () => {
    if (!isMobile) return;
    const el = scrollContainer();
    if (!mobileDetail) listScrollRef.current = el?.scrollTop ?? 0;
    setMobileDetail(true);
    requestAnimationFrame(() => scrollContainer()?.scrollTo(0, 0));
  };

  // Mobile: back to the account list, restoring its scroll position.
  const backToList = () => {
    setMobileDetail(false);
    setShowAddForm(false);
    setUpdateBalanceId(null);
    const top = listScrollRef.current;
    requestAnimationFrame(() => scrollContainer()?.scrollTo(0, top));
  };
  const { start_date, end_date } = getMonthRange();

  const networth = useNetworthCurrent();
  const history = useNetworthHistory("30d");

  // Account details carry the is_business flag and institution name
  // (breakdown rows do not).
  const accountsDetail = useQuery({
    queryKey: ["accounts"],
    queryFn: getAccounts,
  });
  const businessIds = new Set(
    (accountsDetail.data ?? []).filter((a) => a.is_business).map((a) => a.id),
  );
  const institutionById = new Map(
    (accountsDetail.data ?? []).map((a) => [a.id, a.institution_name] as const),
  );
  const notesById = new Map(
    (accountsDetail.data ?? []).map((a) => [a.id, a.notes] as const),
  );

  const nw = networth.data;
  const allAccounts = [
    ...(nw?.breakdown.assets ?? []).map((a) => ({ ...a, kind: "asset" as const })),
    ...(nw?.breakdown.liabilities ?? []).map((l) => ({ ...l, kind: "liability" as const })),
  ];

  const selected = allAccounts.find((a) => a.account_id === selectedId) || allAccounts[0];
  const effectiveId = selected?.account_id;

  // Keyed off the effective selection (falls back to the first account),
  // so the detail panel never shows whole-portfolio data.
  const transactions = useTransactions(
    { account_id: effectiveId, limit: 5 },
    effectiveId != null
  );

  const accountSummary = useTransactionSummary(
    start_date,
    end_date,
    effectiveId,
    effectiveId != null
  );

  const sparkData = (history.data ?? []).map((s) => ({
    date: new Date(s.date).toLocaleDateString("en-US", { month: "short", day: "numeric" }),
    value: s.net_worth,
  }));

  // Institution name, ignoring the placeholder used for manual accounts.
  const institutionOf = (id: number): string | null => {
    const inst = institutionById.get(id);
    return inst && inst !== "Manual Entry" ? inst : null;
  };

  const openAddForm = () => {
    setShowAddForm(true);
    setUpdateBalanceId(null);
    openMobileDetail();
  };

  // Empty state
  if (networth.isSuccess && allAccounts.length === 0 && !showAddForm) {
    return (
      <Page maxWidth={560} style={{ paddingTop: m(40, 60) }}>
        <Card>
          <EmptyState
            icon="wallet"
            title="No accounts linked yet"
            body="Connect a bank account or add one manually to start tracking your finances."
            action={
              <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap", marginTop: 6, width: m("100%", undefined) }}>
                <Button variant="primary" icon="plus" onClick={() => navigate("/settings")} full={isMobile}>
                  Connect account
                </Button>
                <Button variant="secondary" onClick={openAddForm} full={isMobile}>
                  Add manual account
                </Button>
              </div>
            }
          />
        </Card>
      </Page>
    );
  }

  const renderRow = (
    a: (typeof allAccounts)[number],
    isLast: boolean,
  ) => {
    const isManual = a.source === "manual";
    const inst = institutionOf(a.account_id);
    const meta = [inst, humanize(a.type), syncText(isManual, a.last_updated)].filter(Boolean).join(" · ");
    return (
      <ListRow
        key={a.account_id}
        leading={<Avatar text={initials(inst ?? a.name)} />}
        title={
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span style={{ overflowWrap: "anywhere" }}>{a.name}</span>
            {isManual && <Badge tone="warn">Manual</Badge>}
            {businessIds.has(a.account_id) && <Badge tone="info">Business</Badge>}
          </span>
        }
        subtitle={meta}
        value={fmt(Math.abs(a.balance))}
        valueColor={a.kind === "liability" ? "var(--neg)" : "var(--text)"}
        trailing={isMobile ? <span style={{ color: "var(--faint)", display: "flex" }}><Icon name="chevron" size={16} /></span> : undefined}
        selected={!isMobile && effectiveId === a.account_id}
        divider={!isLast}
        onClick={() => {
          setSelectedId(a.account_id);
          setShowAddForm(false);
          setUpdateBalanceId(null);
          openMobileDetail();
        }}
      />
    );
  };

  const assets = allAccounts.filter((a) => a.kind === "asset");
  const liabilities = allAccounts.filter((a) => a.kind === "liability");

  const listPanel = networth.isLoading ? (
    <Card>
      <div style={{ padding: "32px 0", textAlign: "center", color: "var(--muted)", fontSize: 13 }}>Loading accounts…</div>
    </Card>
  ) : networth.isError ? (
    <Card>
      <div style={{ padding: "32px 0", textAlign: "center", color: "var(--neg)", fontSize: 13 }}>Couldn't load accounts</div>
    </Card>
  ) : (
    <>
      <Card style={{ gap: 4 }}>
        <SectionHeader
          title="Assets"
          action={<span style={{ fontSize: 15, fontWeight: 600, whiteSpace: "nowrap" }}>{nw ? fmt(nw.total_assets) : "—"}</span>}
        />
        {assets.length === 0 ? (
          <div style={{ padding: "12px 0", color: "var(--muted)", fontSize: 13 }}>No asset accounts</div>
        ) : (
          assets.map((a, i) => renderRow(a, i === assets.length - 1))
        )}
      </Card>
      <Card style={{ gap: 4 }}>
        <SectionHeader
          title="Liabilities"
          action={<span style={{ fontSize: 15, fontWeight: 600, whiteSpace: "nowrap", color: "var(--neg)" }}>{nw ? fmt(nw.total_liabilities) : "—"}</span>}
        />
        {liabilities.length === 0 ? (
          <div style={{ padding: "12px 0", color: "var(--muted)", fontSize: 13 }}>No liabilities</div>
        ) : (
          liabilities.map((a, i) => renderRow(a, i === liabilities.length - 1))
        )}
      </Card>
    </>
  );

  let detailPanel: ReactNode;
  if (showAddForm) {
    detailPanel = (
      <AddManualAccountForm
        onClose={() => { setShowAddForm(false); if (isMobile) backToList(); }}
        onSuccess={() => {
          setShowAddForm(false);
          if (isMobile) backToList();
          queryClient.invalidateQueries();
        }}
      />
    );
  } else if (updateBalanceId !== null) {
    detailPanel = (
      <UpdateBalanceForm
        accountId={updateBalanceId}
        account={selected}
        onClose={() => setUpdateBalanceId(null)}
        onSuccess={() => {
          setUpdateBalanceId(null);
          queryClient.invalidateQueries();
        }}
      />
    );
  } else if (selected) {
    const isManual = selected.source === "manual";
    const inst = institutionOf(selected.account_id);
    const txItems = transactions.data?.items ?? [];
    detailPanel = (
      <Card padding={m(16, 22)} style={{ gap: m(18, 20) }}>
        {/* Header: avatar, name, institution · type, source badge, update action */}
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
          <Avatar text={initials(inst ?? selected.name)} size={44} />
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontSize: m(17, 18), fontWeight: 600, overflowWrap: "anywhere" }}>{selected.name}</span>
              <Badge tone={isManual ? "warn" : "accent"}>{isManual ? "Manual" : "Plaid"}</Badge>
              {businessIds.has(selected.account_id) && <Badge tone="info">Business</Badge>}
            </div>
            <span style={{ fontSize: 13, color: "var(--muted)" }}>
              {[inst, humanize(selected.type)].filter(Boolean).join(" · ")}
            </span>
          </div>
          {isManual && (
            <Button
              variant="secondary"
              icon="edit"
              onClick={() => setUpdateBalanceId(selected.account_id)}
              full={isMobile}
            >
              Update balance
            </Button>
          )}
        </div>

        {/* Big balance */}
        <Stat
          label={selected.kind === "asset" ? "Balance" : "Balance owed"}
          value={fmt(Math.abs(selected.balance))}
          tone={selected.kind === "liability" ? "neg" : undefined}
          size="xl"
          sub={syncText(isManual, selected.last_updated)}
          style={{ gap: 6 }}
        />

        {notesById.get(selected.account_id) && (
          <div style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: 12, borderRadius: "var(--radius-md)", background: "var(--surface-2)" }}>
            <Icon name="edit" size={16} style={{ color: "var(--muted)", marginTop: 2 }} />
            <span style={{ fontSize: 14, overflowWrap: "anywhere" }}>{notesById.get(selected.account_id)}</span>
          </div>
        )}

        {/* Month-to-date summary */}
        {accountSummary.data && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: m(8, 10) }}>
            <StatTile label="MTD in" value={fmt(accountSummary.data.total_income)} tone="pos" />
            <StatTile label="MTD out" value={fmt(accountSummary.data.total_spending)} />
            <StatTile
              label="MTD net"
              value={fmtSigned(accountSummary.data.net)}
              tone={accountSummary.data.net > 0 ? "pos" : undefined}
            />
          </div>
        )}

        {/* Net worth chart — history endpoint is portfolio-wide,
            so label it honestly instead of implying per-account data */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <SectionHeader
            title="Net worth"
            subtitle="All accounts, not just this one"
            action={<Badge>30 days</Badge>}
          />
          {history.isLoading ? (
            <div style={{ height: 140, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--muted)", fontSize: 13 }}>
              Loading history…
            </div>
          ) : sparkData.length > 0 ? (
            <ResponsiveContainer width="100%" height={m(170, 180)}>
              <AreaChart data={sparkData} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis
                  dataKey="date"
                  tick={{ fill: "var(--muted)", fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                  minTickGap={m(24, 32)}
                />
                <YAxis
                  tick={{ fill: "var(--muted)", fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => fmtCompact(v)}
                  width={48}
                  domain={["auto", "auto"]}
                />
                <Tooltip
                  cursor={{ stroke: "var(--border-strong)", strokeDasharray: "4 4" }}
                  contentStyle={chartTooltipStyle}
                  labelStyle={{ color: "var(--muted)", marginBottom: 2 }}
                  itemStyle={{ color: "var(--text)" }}
                  formatter={(value: number) => [fmt(value), "Net worth"]}
                />
                <Area
                  type="monotone"
                  dataKey="value"
                  stroke="var(--accent)"
                  strokeWidth={2.25}
                  fill="var(--accent-soft)"
                  fillOpacity={1}
                  dot={false}
                  activeDot={{ r: 4, fill: "var(--accent)", stroke: "var(--surface)", strokeWidth: 2 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div style={{ height: 140, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--muted)", fontSize: 13 }}>
              No history yet
            </div>
          )}
        </div>

        {/* Recent transactions for account */}
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <SectionHeader title="Recent transactions" />
          {transactions.isLoading ? (
            <div style={{ padding: "20px 0", color: "var(--muted)", fontSize: 13, textAlign: "center" }}>Loading transactions…</div>
          ) : transactions.isError ? (
            <div style={{ padding: "20px 0", color: "var(--neg)", fontSize: 13, textAlign: "center" }}>Couldn't load transactions</div>
          ) : txItems.length === 0 ? (
            <div style={{ padding: "20px 0", color: "var(--muted)", fontSize: 13, textAlign: "center" }}>No transactions</div>
          ) : (
            txItems.map((t, i) => {
              const label = t.merchant_name || t.name;
              // Plaid convention: positive amount = money out.
              const isOut = t.amount > 0;
              return (
                <ListRow
                  key={t.id}
                  leading={<Avatar text={initials(label)} size={36} />}
                  title={label}
                  subtitle={
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      {parseLocalDate(t.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                      {t.category && <CategoryPill category={t.category} />}
                    </span>
                  }
                  value={`${isOut ? "−" : "+"}${fmtDecimal(Math.abs(t.amount))}`}
                  valueColor={amountColor(isOut ? -1 : 1)}
                  divider={i < txItems.length - 1}
                />
              );
            })
          )}
        </div>
      </Card>
    );
  } else {
    detailPanel = (
      <Card>
        <div style={{ padding: "32px 0", textAlign: "center", color: "var(--muted)", fontSize: 13 }}>
          {networth.isLoading ? "Loading…" : "Select an account"}
        </div>
      </Card>
    );
  }

  const subtitle = nw
    ? `${fmt(nw.total_assets)} in assets · ${fmt(nw.total_liabilities)} in liabilities`
    : undefined;

  // ── Phone: list → detail ──
  if (isMobile) {
    if (mobileDetail) {
      return (
        <Page>
          <div>
            <button
              onClick={backToList}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                minHeight: 44,
                padding: "0 8px 0 0",
                fontSize: 15,
                fontWeight: 500,
                color: "var(--accent)",
                background: "transparent",
                border: "none",
                cursor: "pointer",
              }}
            >
              <Icon name="back" size={20} />
              Accounts
            </button>
          </div>
          {detailPanel}
        </Page>
      );
    }
    return (
      <Page>
        <PageHeader title="Accounts" subtitle={subtitle} />
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Button variant="secondary" onClick={openAddForm} full>
              Add manual
            </Button>
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <ConnectAccount />
          </div>
        </div>
        {listPanel}
      </Page>
    );
  }

  // ── Desktop: list left, detail right ──
  return (
    <Page>
      <PageHeader
        title="Accounts"
        subtitle={subtitle}
        actions={
          <>
            <Button variant="secondary" onClick={openAddForm}>
              Add manual account
            </Button>
            <ConnectAccount />
          </>
        }
      />
      <div style={{ display: "grid", gridTemplateColumns: "340px minmax(0, 1fr)", gap: 18, alignItems: "start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 18, minWidth: 0 }}>{listPanel}</div>
        <div style={{ minWidth: 0 }}>{detailPanel}</div>
      </div>
    </Page>
  );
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
      {humanize(category)}
    </span>
  );
}

function FormActions({
  onCancel,
  onSubmit,
  pending,
  submitLabel,
  pendingLabel,
}: {
  onCancel: () => void;
  onSubmit: () => void;
  pending: boolean;
  submitLabel: string;
  pendingLabel: string;
}) {
  const { isMobile } = useResponsive();
  return (
    <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 4 }}>
      <div style={{ flex: isMobile ? 1 : undefined }}>
        <Button variant="secondary" onClick={onCancel} full={isMobile}>Cancel</Button>
      </div>
      <div style={{ flex: isMobile ? 1 : undefined }}>
        <Button variant="primary" onClick={onSubmit} disabled={pending} full={isMobile}>
          {pending ? pendingLabel : submitLabel}
        </Button>
      </div>
    </div>
  );
}

function AddManualAccountForm({
  onClose,
  onSuccess,
}: {
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { m } = useResponsive();
  const [name, setName] = useState("");
  const [typeIndex, setTypeIndex] = useState(0);
  const [institution, setInstitution] = useState("");
  const [balanceStr, setBalanceStr] = useState("");
  const [interestRate, setInterestRate] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");

  const selectedType = ACCOUNT_TYPE_OPTIONS[typeIndex];
  const isLiability = LIABILITY_TYPES.includes(selectedType.type);

  const create = useMutation({
    mutationFn: createManualAccount,
    onSuccess: () => onSuccess(),
    onError: (err: any) => {
      setError(err.response?.data?.detail || "Failed to create account");
    },
  });

  const handleSubmit = () => {
    setError("");
    if (!name.trim()) { setError("Name is required"); return; }
    const bal = parseFloat(balanceStr);
    if (isNaN(bal)) { setError("Balance must be a valid number"); return; }

    const finalBalance = isLiability ? -Math.abs(bal) : Math.abs(bal);

    const data: ManualAccountCreate = {
      name: name.trim(),
      type: selectedType.type,
      subtype: selectedType.subtype,
      balance: finalBalance,
      institution_name: institution.trim() || "Manual Entry",
      interest_rate: interestRate ? parseFloat(interestRate) : undefined,
      notes: notes.trim() || undefined,
    };
    create.mutate(data);
  };

  return (
    <Card padding={m(16, 22)} style={{ gap: 16 }}>
      <SectionHeader title="Add manual account" subtitle="Track a loan, property or account Plaid can't connect" icon="wallet" />
      <div style={{ display: "grid", gridTemplateColumns: m("1fr", "repeat(2, minmax(0, 1fr))"), gap: 14 }}>
        <Field label="Name">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Federal Student Loan" />
        </Field>
        <Field label="Type">
          <Select value={typeIndex} onChange={(e) => setTypeIndex(Number(e.target.value))}>
            {ACCOUNT_TYPE_OPTIONS.map((opt, i) => (
              <option key={i} value={i}>{opt.label}</option>
            ))}
          </Select>
        </Field>
        <Field label="Institution">
          <TextInput value={institution} onChange={(e) => setInstitution(e.target.value)} placeholder="e.g. Navient" />
        </Field>
        <Field
          label="Balance"
          hint={isLiability ? "Enter as positive — will be stored as negative (liability)" : "Positive value = asset"}
        >
          <TextInput
            inputMode="decimal"
            value={balanceStr}
            onChange={(e) => setBalanceStr(e.target.value)}
            placeholder={isLiability ? "e.g. 24500.00" : "e.g. 12000.00"}
            style={{ color: isLiability ? "var(--neg)" : "var(--text)" }}
          />
        </Field>
        <Field label="Interest rate % (optional)">
          <TextInput inputMode="decimal" value={interestRate} onChange={(e) => setInterestRate(e.target.value)} placeholder="e.g. 5.05" />
        </Field>
        <Field label="Notes (optional)">
          <TextInput value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Subsidized federal loan" />
        </Field>
      </div>

      {error && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--neg)", background: "var(--neg-soft)", padding: "10px 12px", borderRadius: "var(--radius-md)" }}>
          <Icon name="alert" size={16} />
          {error}
        </div>
      )}

      <FormActions
        onCancel={onClose}
        onSubmit={handleSubmit}
        pending={create.isPending}
        submitLabel="Add account"
        pendingLabel="Adding…"
      />
    </Card>
  );
}

function UpdateBalanceForm({
  accountId,
  account,
  onClose,
  onSuccess,
}: {
  accountId: number;
  account: { name: string; balance: number; kind: string } | undefined;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { m } = useResponsive();
  const [balanceStr, setBalanceStr] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  const update = useMutation({
    mutationFn: (data: ManualAccountUpdate) => updateManualAccount(accountId, data),
    onSuccess: () => onSuccess(),
    onError: (err: any) => {
      setError(err.response?.data?.detail || "Failed to update balance");
    },
  });

  const isLiability = account?.kind === "liability";

  const handleSubmit = () => {
    setError("");
    const bal = parseFloat(balanceStr);
    if (isNaN(bal)) { setError("Balance must be a valid number"); return; }

    // Same normalization as the create form: enter as positive,
    // stored negative for liabilities.
    const finalBalance = isLiability ? -Math.abs(bal) : Math.abs(bal);

    const data: ManualAccountUpdate = {
      balance: finalBalance,
      notes: note.trim() || undefined,
    };
    update.mutate(data);
  };

  return (
    <Card padding={m(16, 22)} style={{ gap: 16 }}>
      <SectionHeader
        title={account?.name || "Update balance"}
        subtitle={
          <>
            Update balance · Current{" "}
            <span style={{ color: isLiability ? "var(--neg)" : "var(--text)", fontWeight: 600 }}>
              {account ? fmtDecimal(Math.abs(account.balance)) : "—"}
            </span>
          </>
        }
        icon="edit"
      />
      <div style={{ display: "grid", gridTemplateColumns: m("1fr", "repeat(2, minmax(0, 1fr))"), gap: 14 }}>
        <Field
          label="New balance"
          hint={isLiability ? "Enter as positive — will be stored as negative (liability)" : "Positive value = asset"}
        >
          <TextInput
            inputMode="decimal"
            value={balanceStr}
            onChange={(e) => setBalanceStr(e.target.value)}
            placeholder="e.g. 23800.00"
            style={{ color: isLiability ? "var(--neg)" : "var(--text)" }}
          />
        </Field>
        <Field label="Note (optional)">
          <TextInput value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Made $700 payment" />
        </Field>
      </div>

      {error && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--neg)", background: "var(--neg-soft)", padding: "10px 12px", borderRadius: "var(--radius-md)" }}>
          <Icon name="alert" size={16} />
          {error}
        </div>
      )}

      <FormActions
        onCancel={onClose}
        onSubmit={handleSubmit}
        pending={update.isPending}
        submitLabel="Save"
        pendingLabel="Saving…"
      />
    </Card>
  );
}
