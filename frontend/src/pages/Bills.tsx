import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { Bill, Subscription } from "../services/api";
import { createBill } from "../services/api";
import { useBills, useCreateBill, useUpdateBill, useDeleteBill } from "../hooks/useBills";
import { useSubscriptions } from "../hooks/useSubscriptions";
import { fmtCurrency } from "../lib/format";
import { getCategoryStyle } from "../lib/categories";
import { useResponsive } from "../hooks/useIsMobile";
import {
  Page,
  PageHeader,
  Card,
  SectionHeader,
  StatTile,
  ListRow,
  Avatar,
  Badge,
  EmptyState,
  Button,
  LinkButton,
  Tabs,
  TextInput,
  Field,
} from "../components/ui";
import { Icon } from "../components/icons";
import { HideRecurringButton } from "../components/HideRecurring";
import { AddToBillsButton } from "../components/AddToBills";

const LEGACY_STORAGE_KEY = "command-center-bills";

interface LegacyBill {
  id: string;
  name: string;
  amount: number | null;
}

/** "MONTHLY" / "FOOD_AND_DRINK" → "Monthly" / "Food and drink"; mixed-case text is left alone. */
const pretty = (s: string) => {
  if (!s) return s;
  if (s !== s.toUpperCase()) return s;
  const t = s.replace(/_/g, " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** Up to two initials for the row avatar. */
const initials = (name: string) => {
  const words = name.replace(/[^A-Za-z0-9 ]/g, " ").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "•";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
};

const colHeader: CSSProperties = {
  fontSize: 11,
  fontWeight: 500,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--muted)",
};

function StateLine({ children, tone, action }: { children: ReactNode; tone?: "neg"; action?: ReactNode }) {
  return (
    <div style={{ padding: "28px 16px", textAlign: "center", fontSize: 13, color: tone === "neg" ? "var(--neg)" : "var(--muted)" }}>
      {children}
      {action && <> {action}</>}
    </div>
  );
}

export default function Bills() {
  const [tab, setTab] = useState<"bills" | "subscriptions">("bills");
  const { isMobile, m } = useResponsive();
  const billsQuery = useBills();
  const createMut = useCreateBill();
  const updateMut = useUpdateBill();
  const deleteMut = useDeleteBill();

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState("");
  const [newAmount, setNewAmount] = useState("");
  const [migrating, setMigrating] = useState(false);

  const bills = billsQuery.data ?? [];
  const migrationRef = useRef(false);

  // One-time migration: if the API has no bills but localStorage does,
  // push the local bills to the API and clear the localStorage key.
  useEffect(() => {
    if (migrationRef.current) return;
    if (!billsQuery.isSuccess || (billsQuery.data ?? []).length > 0) {
      // API already has bills — drop any stale local copy.
      if (billsQuery.isSuccess) localStorage.removeItem(LEGACY_STORAGE_KEY);
      return;
    }
    let legacy: LegacyBill[] = [];
    try {
      const saved = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (saved) legacy = JSON.parse(saved);
    } catch {
      legacy = [];
    }
    if (!Array.isArray(legacy) || legacy.length === 0) return;

    migrationRef.current = true;
    setMigrating(true);
    Promise.all(
      legacy.map((b) =>
        createBill({ name: String(b.name), amount: b.amount ?? null })
      )
    )
      .then(() => {
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      })
      .finally(() => {
        setMigrating(false);
        billsQuery.refetch();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [billsQuery.isSuccess, billsQuery.data]);

  const total = bills.reduce((sum, b) => sum + (b.amount ?? 0), 0);
  const filledCount = bills.filter((b) => b.amount != null).length;

  const startEdit = (bill: Bill) => {
    setEditingId(bill.id);
    setEditName(bill.name);
    setEditAmount(bill.amount != null ? String(bill.amount) : "");
  };

  const saveEdit = () => {
    if (editingId == null) return;
    const current = bills.find((b) => b.id === editingId);
    updateMut.mutate({
      id: editingId,
      data: {
        name: editName.trim() || current?.name,
        amount: editAmount.trim() ? parseFloat(editAmount) : null,
      },
    });
    setEditingId(null);
  };

  const cancelEdit = () => setEditingId(null);

  const removeBill = (id: number) => {
    deleteMut.mutate(id);
    if (editingId === id) setEditingId(null);
  };

  const addBill = () => {
    if (!newName.trim()) return;
    createMut.mutate({
      name: newName.trim(),
      amount: newAmount.trim() ? parseFloat(newAmount) : null,
    });
    setNewName("");
    setNewAmount("");
    setShowAdd(false);
  };

  const editKeys = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") saveEdit();
    if (e.key === "Escape") cancelEdit();
  };

  const subtitle =
    tab === "bills"
      ? `${bills.length} bill${bills.length !== 1 ? "s" : ""} · ${filledCount} with amounts`
      : "Recurring charges detected from your transactions";

  return (
    <Page maxWidth={1040}>
      <PageHeader
        title="Bills"
        subtitle={subtitle}
        actions={
          tab === "bills" ? (
            <Button
              variant={showAdd ? "secondary" : "primary"}
              icon={showAdd ? "close" : "plus"}
              onClick={() => setShowAdd(!showAdd)}
            >
              {showAdd ? "Cancel" : "Add bill"}
            </Button>
          ) : undefined
        }
      />
      <Tabs
        options={[
          { value: "bills", label: "Bills" },
          { value: "subscriptions", label: "Subscriptions" },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === "subscriptions" ? (
        <SubscriptionsTab isMobile={isMobile} />
      ) : (
        <>
          {/* Add bill form */}
          {showAdd && (
            <Card>
              <SectionHeader title="New bill" />
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: m("minmax(0, 1fr)", "minmax(0, 1fr) 160px auto"),
                  gap: 12,
                  alignItems: "end",
                }}
              >
                <Field label="Bill name">
                  <TextInput
                    placeholder="e.g. Electricity"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && addBill()}
                    autoFocus
                  />
                </Field>
                <Field label="Amount">
                  <MoneyInput
                    value={newAmount}
                    onChange={setNewAmount}
                    onKeyDown={(e) => e.key === "Enter" && addBill()}
                  />
                </Field>
                <Button variant="primary" onClick={addBill} disabled={!newName.trim()} style={isMobile ? undefined : { height: 42 }} full={isMobile}>
                  Save bill
                </Button>
              </div>
            </Card>
          )}

          {/* Bills list */}
          <Card>
            <SectionHeader title="Monthly bills" subtitle={bills.length > 0 ? m("Tap a bill to edit it", "Click a bill to edit it") : undefined} />

            <div>
              {(billsQuery.isLoading || migrating) && (
                <StateLine>{migrating ? "Migrating local bills…" : "Loading bills…"}</StateLine>
              )}

              {billsQuery.isError && (
                <StateLine
                  tone="neg"
                  action={<LinkButton onClick={() => billsQuery.refetch()} style={{ padding: 0 }}>Retry</LinkButton>}
                >
                  Failed to load bills.
                </StateLine>
              )}

              {billsQuery.isSuccess && !migrating && bills.length === 0 && (
                <EmptyState
                  icon="bill"
                  title="No bills yet"
                  body="Use Add bill to track your first one and see your monthly total."
                />
              )}

              {bills.map((bill) =>
                editingId === bill.id ? (
                  <div
                    key={bill.id}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 12,
                      padding: 14,
                      margin: "6px 0",
                      borderRadius: "var(--radius-md)",
                      background: "var(--surface-2)",
                    }}
                  >
                    <div style={{ display: "grid", gridTemplateColumns: m("minmax(0, 1fr)", "minmax(0, 1fr) 160px"), gap: 12 }}>
                      <Field label="Bill name">
                        <TextInput
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          onKeyDown={editKeys}
                          autoFocus
                          style={{ background: "var(--surface)" }}
                        />
                      </Field>
                      <Field label="Amount">
                        <MoneyInput value={editAmount} onChange={setEditAmount} onKeyDown={editKeys} inputStyle={{ background: "var(--surface)" }} />
                      </Field>
                    </div>
                    <div style={{ display: "flex", gap: 8, justifyContent: "space-between", flexWrap: "wrap" }}>
                      <Button variant="danger" icon="trash" onClick={() => removeBill(bill.id)}>
                        Delete
                      </Button>
                      <div style={{ display: "flex", gap: 8 }}>
                        <Button variant="ghost" onClick={cancelEdit}>
                          Cancel
                        </Button>
                        <Button variant="primary" onClick={saveEdit}>
                          Save
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <ListRow
                    key={bill.id}
                    onClick={() => startEdit(bill)}
                    leading={<Avatar text={initials(bill.name)} />}
                    title={bill.name}
                    subtitle={bill.amount != null ? "Monthly" : "No amount set"}
                    value={fmtCurrency(bill.amount)}
                    valueColor={bill.amount != null ? "var(--text)" : "var(--muted)"}
                    trailing={
                      <span aria-hidden="true" style={{ color: "var(--faint)", display: "flex", flexShrink: 0 }}>
                        <Icon name="edit" size={15} />
                      </span>
                    }
                  />
                )
              )}
            </div>

            {/* Monthly total */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 12,
                padding: "14px 16px",
                borderRadius: "var(--radius-md)",
                background: "var(--surface-2)",
              }}
            >
              <span style={{ fontSize: 14, fontWeight: 500, color: "var(--muted)" }}>Monthly total</span>
              <span style={{ fontSize: m(22, 24), fontWeight: 700, letterSpacing: "-0.01em", whiteSpace: "nowrap" }}>
                {fmtCurrency(total)}
              </span>
            </div>
          </Card>
        </>
      )}
    </Page>
  );
}

/** Amount input with a "$" adornment. */
function MoneyInput({
  value,
  onChange,
  onKeyDown,
  inputStyle,
}: {
  value: string;
  onChange: (v: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  inputStyle?: CSSProperties;
}) {
  return (
    <div style={{ position: "relative", minWidth: 0 }}>
      <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", fontSize: 14, color: "var(--muted)", pointerEvents: "none" }}>$</span>
      <TextInput
        type="number"
        step="0.01"
        inputMode="decimal"
        placeholder="0.00"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        style={{ paddingLeft: 26, ...inputStyle }}
      />
    </div>
  );
}

// ── Subscriptions tab ───────────────────────────────────────────────

function SubscriptionsTab({ isMobile = false }: { isMobile?: boolean }) {
  const subsQuery = useSubscriptions();
  const [expandedName, setExpandedName] = useState<string | null>(null);

  const data = subsQuery.data;
  const subs = data?.subscriptions ?? []; // rendered in delivered order
  const totals = data?.totals;

  const GRID_COLUMNS = "minmax(0, 2.2fr) minmax(0, 0.8fr) minmax(0, 0.9fr) minmax(0, 0.9fr) minmax(0, 1fr) 16px";

  const fmtDate = (d: string) => {
    const parsed = new Date(d);
    return isNaN(parsed.getTime())
      ? d
      : parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  };

  return (
    <>
      {/* Totals */}
      {totals ? (
        <Card>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: isMobile ? "repeat(2, minmax(0, 1fr))" : "repeat(5, minmax(0, 1fr))",
              gap: 8,
            }}
          >
            <div style={{ gridColumn: isMobile ? "1 / -1" : undefined, minWidth: 0 }}>
              <StatTile label="Monthly" value={fmtCurrency(totals.monthly)} />
            </div>
            <StatTile label="Annual" value={fmtCurrency(totals.annual)} />
            <StatTile label="Active" value={String(totals.count)} />
            <StatTile label="Price increases" value={String(totals.price_increases)} tone={totals.price_increases > 0 ? "warn" : undefined} />
            <div style={{ minWidth: 0 }}>
              <StatTile label="New" value={String(totals.new_count)} tone={totals.new_count > 0 ? "pos" : undefined} />
            </div>
          </div>
        </Card>
      ) : (
        subsQuery.isLoading && (
          <div style={{ fontSize: 13, color: "var(--muted)" }}>Scanning transactions…</div>
        )
      )}

      <Card padding={isMobile ? "8px 16px" : "8px 18px"} style={{ gap: 0 }}>
        {/* Table header (hidden on mobile — rows become two-line blocks) */}
        {!isMobile && subs.length > 0 && !subsQuery.isLoading && !subsQuery.isError && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: GRID_COLUMNS,
              gap: 12,
              padding: "10px 0",
              borderBottom: "1px solid var(--border)",
              ...colHeader,
            }}
          >
            <span>Name</span>
            <span>Cadence</span>
            <span style={{ textAlign: "right" }}>Amount</span>
            <span style={{ textAlign: "right" }}>Monthly est.</span>
            <span>Last charged</span>
            <span></span>
          </div>
        )}

        {subsQuery.isLoading ? (
          <StateLine>Detecting subscriptions…</StateLine>
        ) : subsQuery.isError ? (
          <StateLine
            tone="neg"
            action={<LinkButton onClick={() => subsQuery.refetch()} style={{ padding: 0 }}>Retry</LinkButton>}
          >
            Failed to load subscriptions.
          </StateLine>
        ) : subs.length === 0 ? (
          <EmptyState icon="refresh" title="No subscriptions yet" body="No recurring subscriptions have been detected in your transactions yet." />
        ) : (
          subs.map((s, i) => (
            <SubscriptionRow
              key={s.name}
              sub={s}
              last={i === subs.length - 1}
              gridColumns={GRID_COLUMNS}
              isMobile={isMobile}
              expanded={expandedName === s.name}
              onToggle={() => setExpandedName(expandedName === s.name ? null : s.name)}
              fmtDate={fmtDate}
            />
          ))
        )}
      </Card>
    </>
  );
}

function SubscriptionRow({
  sub,
  last,
  gridColumns,
  expanded,
  onToggle,
  fmtDate,
  isMobile = false,
}: {
  sub: Subscription;
  last: boolean;
  gridColumns: string;
  isMobile?: boolean;
  expanded: boolean;
  onToggle: () => void;
  fmtDate: (d: string) => string;
}) {
  const pc = sub.price_change;
  const pctSevere = pc != null && pc.pct > 20;
  // Most recent charges first, keep it light.
  const lastCharges = [...sub.history].slice(-8).reverse();
  const cat = getCategoryStyle(sub.category);

  const chips = (
    <>
      {pc && (
        <Badge tone={pctSevere ? "neg" : "warn"} style={{ whiteSpace: "normal", height: "auto", minHeight: 22, padding: "3px 8px", lineHeight: 1.3, borderRadius: 10 }}>
          <Icon name="trend" size={12} />
          {fmtCurrency(pc.from)} to {fmtCurrency(pc.to)} ({pc.pct >= 0 ? "+" : "−"}{Math.abs(pc.pct)}%)
        </Badge>
      )}
      {sub.is_new && <Badge tone="pos">New</Badge>}
    </>
  );

  const chevron = (
    <span
      aria-hidden="true"
      style={{
        color: "var(--faint)",
        display: "flex",
        flexShrink: 0,
        transform: expanded ? "rotate(180deg)" : "none",
        transition: "transform 0.15s ease",
      }}
    >
      <Icon name="down" size={16} />
    </span>
  );

  const rowButton: CSSProperties = {
    width: "100%",
    border: "none",
    background: "transparent",
    color: "inherit",
    textAlign: "left",
    cursor: "pointer",
    font: "inherit",
  };

  return (
    <div style={{ borderBottom: last ? "none" : "1px solid var(--border)" }}>
      {isMobile ? (
        <button
          onClick={onToggle}
          aria-expanded={expanded}
          style={{ ...rowButton, padding: "12px 0", minHeight: 58, display: "flex", gap: 12, alignItems: "flex-start" }}
        >
          <Avatar text={initials(sub.name)} />
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
              <span style={{ fontSize: 15, fontWeight: 500, minWidth: 0, overflowWrap: "anywhere" }}>{sub.name}</span>
              <span style={{ fontSize: 15, fontWeight: 600, whiteSpace: "nowrap", flexShrink: 0 }}>{fmtCurrency(sub.current_amount)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13, color: "var(--muted)" }}>
              <span style={{ minWidth: 0 }}>
                {pretty(sub.cadence)} · {fmtDate(sub.last_charged)}
              </span>
              <span style={{ whiteSpace: "nowrap", flexShrink: 0 }}>{fmtCurrency(sub.monthly_cost_estimate)}/mo</span>
            </div>
            {(pc || sub.is_new) && <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 2 }}>{chips}</div>}
          </div>
          <span style={{ alignSelf: "center" }}>{chevron}</span>
        </button>
      ) : (
        <button
          onClick={onToggle}
          aria-expanded={expanded}
          style={{
            ...rowButton,
            padding: "10px 0",
            minHeight: 54,
            display: "grid",
            gridTemplateColumns: gridColumns,
            gap: 12,
            fontSize: 14,
            alignItems: "center",
          }}
        >
          <span style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
            <Avatar text={initials(sub.name)} size={34} />
            <span style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
              <span style={{ fontWeight: 500, overflowWrap: "anywhere" }}>{sub.name}</span>
              {(pc || sub.is_new) && <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{chips}</span>}
            </span>
          </span>
          <span style={{ color: "var(--muted)" }}>{pretty(sub.cadence)}</span>
          <span style={{ fontWeight: 600, textAlign: "right", whiteSpace: "nowrap" }}>{fmtCurrency(sub.current_amount)}</span>
          <span style={{ textAlign: "right", whiteSpace: "nowrap" }}>{fmtCurrency(sub.monthly_cost_estimate)}</span>
          <span style={{ color: "var(--muted)" }}>{fmtDate(sub.last_charged)}</span>
          {chevron}
        </button>
      )}

      {expanded && (
        <div
          style={{
            margin: isMobile ? "0 0 12px" : "0 0 12px 46px",
            padding: 14,
            borderRadius: "var(--radius-md)",
            background: "var(--surface-2)",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <div
            style={{
              display: "grid",
              gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(4, minmax(0, max-content))",
              gap: isMobile ? "10px 16px" : "8px 32px",
              fontSize: 13,
            }}
          >
            <DetailItem label="Category">
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  height: 22,
                  padding: "0 9px",
                  borderRadius: 999,
                  background: cat.bg,
                  color: cat.text,
                  fontSize: 12,
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                }}
              >
                {pretty(sub.category)}
              </span>
            </DetailItem>
            <DetailItem label="First seen">{fmtDate(sub.first_seen)}</DetailItem>
            <DetailItem label="Times charged">{sub.times_charged}</DetailItem>
            <DetailItem label="Annual estimate">{fmtCurrency(sub.annual_cost_estimate)}</DetailItem>
          </div>
          {lastCharges.length === 0 ? (
            <div style={{ fontSize: 13, color: "var(--muted)" }}>No charge history</div>
          ) : (
            <div style={{ maxWidth: isMobile ? undefined : 360 }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Recent charges</div>
              {lastCharges.map((h, i) => (
                <div
                  key={`${h.date}-${i}`}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 13,
                    padding: "6px 0",
                    borderBottom: i < lastCharges.length - 1 ? "1px solid var(--border)" : "none",
                  }}
                >
                  <span style={{ color: "var(--muted)" }}>{fmtDate(h.date)}</span>
                  <span style={{ fontWeight: 500, whiteSpace: "nowrap" }}>{fmtCurrency(h.amount)}</span>
                </div>
              ))}
            </div>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <AddToBillsButton name={sub.name} amount={sub.current_amount} />
            <HideRecurringButton name={sub.name} normalizedName={sub.normalized_name} label="Not a subscription" />
          </div>
        </div>
      )}
    </div>
  );
}

function DetailItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
      <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 500 }}>{label}</span>
      <span style={{ fontWeight: 500 }}>{children}</span>
    </div>
  );
}
