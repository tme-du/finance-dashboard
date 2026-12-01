import { useState, type ReactNode } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useAssets, useCreateAsset, useUpdateAsset, useDeleteAsset, useAddValuation, useDeleteValuation } from "../hooks/useAssets";
import { useGoals } from "../hooks/useGoals";
import { useNetworthCurrent } from "../hooks/useNetworth";
import type { AssetInput, AssetItem, AssetStatus, AssetType } from "../services/api";
import { useResponsive } from "../hooks/useIsMobile";
import { toLocalYMD } from "../lib/format";
import {
  Page,
  PageHeader,
  Card,
  SectionHeader,
  Stat,
  Badge,
  Button,
  EmptyState,
  ProgressBar,
  Field,
  TextInput,
  TextArea,
  Select,
  Segmented,
  Modal,
  LinkButton,
} from "../components/ui";
import { Icon } from "../components/icons";

// ── Helpers ────────────────────────────────────────────────────────

const fmt = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);
const fmtCompact = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 1, notation: "compact" }).format(n);
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${fmt(Math.abs(n))}`;

const noon = (ymd: string) => new Date(`${ymd}T12:00:00`);
const fmtDate = (ymd: string) => noon(ymd).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const fmtMonth = (ymd: string) => noon(ymd).toLocaleDateString("en-US", { month: "short", year: "numeric" });

const TYPE_LABEL: Record<AssetType, string> = {
  real_estate: "Real estate",
  land: "Land",
  business: "Business",
  other: "Other",
};
// Property and land get a full address; business/other keep a free-text location.
const HAS_ADDRESS: Record<AssetType, boolean> = { real_estate: true, land: true, business: false, other: false };

const US_STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME",
  "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI",
  "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
];

/** Short place for cards: "Magnolia, TX", else the free-text location. */
const placeLabel = (a: AssetItem) =>
  HAS_ADDRESS[a.asset_type] && (a.city || a.state) ? [a.city, a.state].filter(Boolean).join(", ") : a.location;

const mapsUrl = (address: string) => `https://maps.apple.com/?q=${encodeURIComponent(address)}`;

const SOURCE_LABEL = { purchase: "Purchase price", appraisal: "Appraisal", estimate: "Estimate" } as const;

/** "in 4 months" / "this month" / "2 months ago" for a target date. */
function untilLabel(ymd: string): string {
  const now = new Date();
  const d = noon(ymd);
  const months = (d.getFullYear() - now.getFullYear()) * 12 + (d.getMonth() - now.getMonth());
  if (months === 0) return "this month";
  if (months > 0) return `in ${months} ${months === 1 ? "month" : "months"}`;
  return `${-months} ${months === -1 ? "month" : "months"} ago`;
}

const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(/[$,\s]/g, "")));

// ── Page ───────────────────────────────────────────────────────────

type Editing = { mode: "new" } | { mode: "edit"; asset: AssetItem } | { mode: "purchase"; asset: AssetItem };

export default function Assets() {
  const { isMobile } = useResponsive();
  const assets = useAssets();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const items = assets.data?.items ?? [];
  const planned = items.filter((a) => a.status === "planned");
  const owned = items.filter((a) => a.status === "owned");
  const totals = assets.data?.totals;
  const selected = items.find((a) => a.id === selectedId) ?? null;

  const addButton = (
    <Button variant="primary" icon="plus" onClick={() => setEditing({ mode: "new" })}>
      {isMobile ? "Add" : "Add asset"}
    </Button>
  );

  return (
    <Page>
      <PageHeader title="Assets" subtitle="Property, land and other things you own or plan to buy" actions={addButton} />

      {assets.isLoading ? (
        <Card>
          <div style={{ padding: "20px 0", color: "var(--muted)", fontSize: 13, textAlign: "center" }}>Loading assets…</div>
        </Card>
      ) : assets.isError ? (
        <Card>
          <div style={{ padding: "20px 0", color: "var(--neg)", fontSize: 13, textAlign: "center" }}>Couldn&apos;t load assets</div>
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon="property"
            title="No assets yet"
            body="Add property or land you plan to buy. Set a target price and date, and link a goal to save for the down payment. When you buy it, mark it purchased and it counts toward your net worth."
            action={addButton}
          />
        </Card>
      ) : (
        <>
          {totals && (
            <Card>
              <div style={{ display: "grid", gridTemplateColumns: `repeat(${isMobile ? 2 : 4}, minmax(0, 1fr))`, gap: isMobile ? 16 : 20 }}>
                <Stat label="Owned value" value={fmt(totals.owned_value)} sub={`${totals.owned_count} owned`} />
                <Stat label="Equity" value={fmt(totals.owned_equity)} sub="Value minus loans" />
                <Stat
                  label="Gain since purchase"
                  value={totals.owned_count ? signed(totals.owned_gain) : "—"}
                  tone={totals.owned_count ? (totals.owned_gain >= 0 ? "pos" : "neg") : undefined}
                />
                <Stat label="Planned purchases" value={fmt(totals.planned_cost)} sub={`${totals.planned_count} planned`} />
              </div>
            </Card>
          )}

          {planned.length > 0 && (
            <Section title="Planned purchases" subtitle="Not counted in net worth until you buy them">
              {planned.map((a) => (
                <PlannedCard key={a.id} asset={a} onOpen={() => setSelectedId(a.id)} onPurchase={() => setEditing({ mode: "purchase", asset: a })} />
              ))}
            </Section>
          )}

          {owned.length > 0 && (
            <Section title="Owned" subtitle="Counted in net worth at the latest appraisal">
              {owned.map((a) => (
                <OwnedCard key={a.id} asset={a} onOpen={() => setSelectedId(a.id)} />
              ))}
            </Section>
          )}
        </>
      )}

      {selected && !editing && (
        <AssetDetail
          asset={selected}
          onClose={() => setSelectedId(null)}
          onEdit={() => setEditing({ mode: "edit", asset: selected })}
          onPurchase={() => setEditing({ mode: "purchase", asset: selected })}
        />
      )}
      {editing && <AssetForm editing={editing} onClose={() => setEditing(null)} />}
    </Page>
  );
}

function Section({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  const { isMobile } = useResponsive();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 2, padding: "0 2px" }}>
        <span style={{ fontSize: 16, fontWeight: 600 }}>{title}</span>
        <span style={{ fontSize: 13, color: "var(--muted)" }}>{subtitle}</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "repeat(auto-fill, minmax(340px, 1fr))", gap: 16 }}>
        {children}
      </div>
    </div>
  );
}

// ── Cards ──────────────────────────────────────────────────────────

function CardHead({ asset }: { asset: AssetItem }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
      <span
        aria-hidden="true"
        style={{
          width: 38,
          height: 38,
          borderRadius: 12,
          background: asset.status === "owned" ? "var(--pos-soft)" : "var(--accent-soft)",
          color: asset.status === "owned" ? "var(--pos)" : "var(--accent)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <Icon name={asset.asset_type === "business" ? "briefcase" : "property"} size={18} />
      </span>
      <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ fontSize: 15, fontWeight: 600, overflowWrap: "anywhere" }}>{asset.name}</span>
        <span style={{ fontSize: 12, color: "var(--muted)", overflowWrap: "anywhere" }}>
          {[TYPE_LABEL[asset.asset_type], placeLabel(asset)].filter(Boolean).join(" · ")}
        </span>
      </span>
    </div>
  );
}

const cardButton = {
  display: "flex",
  flexDirection: "column" as const,
  gap: 14,
  width: "100%",
  padding: 0,
  border: "none",
  background: "transparent",
  color: "inherit",
  textAlign: "left" as const,
  cursor: "pointer",
};

function PlannedCard({ asset, onOpen, onPurchase }: { asset: AssetItem; onOpen: () => void; onPurchase: () => void }) {
  const g = asset.goal;
  return (
    <Card style={{ gap: 14 }}>
      <button onClick={onOpen} style={cardButton}>
        <CardHead asset={asset} />
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
          <Stat label="Target price" value={asset.target_price != null ? fmt(asset.target_price) : "—"} />
          {asset.target_date && (
            <span style={{ fontSize: 13, color: "var(--muted)", textAlign: "right" }}>
              Buy by {fmtMonth(asset.target_date)}
              <br />
              <span style={{ color: "var(--text)", fontWeight: 500 }}>{untilLabel(asset.target_date)}</span>
            </span>
          )}
        </div>
        {g ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13 }}>
              <span style={{ color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Saving: {g.name}</span>
              <span style={{ whiteSpace: "nowrap" }}>
                <b>{fmt(g.current_amount)}</b>
                <span style={{ color: "var(--muted)" }}> / {fmt(g.target_amount)}</span>
              </span>
            </div>
            <ProgressBar value={Math.min(g.progress_pct, 100) / 100} tone="accent" />
          </div>
        ) : (
          <span style={{ fontSize: 13, color: "var(--muted)" }}>No savings goal linked</span>
        )}
      </button>
      <Button icon="check" onClick={onPurchase} full>
        Mark as purchased
      </Button>
    </Card>
  );
}

function OwnedCard({ asset, onOpen }: { asset: AssetItem; onOpen: () => void }) {
  const value = asset.current_value ?? 0;
  const gainPct = asset.gain != null && asset.purchase_price ? (asset.gain / asset.purchase_price) * 100 : null;
  return (
    <Card style={{ gap: 14 }}>
      <button onClick={onOpen} style={cardButton}>
        <CardHead asset={asset} />
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
          <Stat label="Value" value={fmt(value)} size="lg" />
          {asset.gain != null && (
            <span style={{ fontSize: 13, fontWeight: 600, color: asset.gain >= 0 ? "var(--pos)" : "var(--neg)", textAlign: "right" }}>
              {signed(asset.gain)}
              {gainPct !== null && ` (${Math.abs(gainPct).toFixed(1)}%)`}
              <br />
              <span style={{ color: "var(--muted)", fontWeight: 400 }}>since purchase</span>
            </span>
          )}
        </div>
        {asset.loan && <EquityBar asset={asset} />}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12, color: "var(--muted)" }}>
            {asset.last_valued ? `Valued ${fmtDate(asset.last_valued)}` : "No valuation yet"}
          </span>
          {asset.value_stale && <Badge tone="warn">Needs a new appraisal</Badge>}
        </div>
      </button>
    </Card>
  );
}

function EquityBar({ asset }: { asset: AssetItem }) {
  const value = asset.current_value ?? 0;
  const loan = asset.loan?.balance ?? 0;
  const equity = asset.equity ?? 0;
  const equityShare = value > 0 ? Math.max(equity, 0) / value : 0;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", height: 8, borderRadius: 999, overflow: "hidden", background: "var(--neg-soft)" }}>
        <span style={{ width: `${equityShare * 100}%`, background: "var(--pos)" }} />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 12 }}>
        <span>
          <span style={{ color: "var(--muted)" }}>Equity </span>
          <b style={{ color: equity >= 0 ? "var(--pos)" : "var(--neg)" }}>{fmt(equity)}</b>
        </span>
        <span>
          <span style={{ color: "var(--muted)" }}>Owed </span>
          <b style={{ color: "var(--neg)" }}>{fmt(loan)}</b>
        </span>
      </div>
    </div>
  );
}

// ── Detail ─────────────────────────────────────────────────────────

function AssetDetail({
  asset,
  onClose,
  onEdit,
  onPurchase,
}: {
  asset: AssetItem;
  onClose: () => void;
  onEdit: () => void;
  onPurchase: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const del = useDeleteAsset();
  const delValuation = useDeleteValuation();
  const owned = asset.status === "owned";

  if (adding) return <ValuationForm asset={asset} onClose={() => setAdding(false)} />;

  if (confirmDelete) {
    return (
      <Modal
        title={`Delete ${asset.name}?`}
        onClose={() => setConfirmDelete(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={del.isPending}
              onClick={() => del.mutate(asset.id, { onSuccess: onClose })}
            >
              {del.isPending ? "Deleting…" : "Delete"}
            </Button>
          </>
        }
      >
        <p style={{ fontSize: 14, color: "var(--muted)" }}>
          This removes the asset and its value history{owned ? ", and takes it out of your net worth" : ""}. It can&apos;t be undone. A
          linked loan or goal is not deleted.
        </p>
      </Modal>
    );
  }

  return (
    <Modal
      title={asset.name}
      onClose={onClose}
      width={600}
      footer={
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, width: "100%", flexWrap: "wrap" }}>
          <Button variant="ghost" icon="trash" onClick={() => setConfirmDelete(true)}>
            Delete
          </Button>
          <div style={{ display: "flex", gap: 8 }}>
            <Button icon="edit" onClick={onEdit}>
              Edit
            </Button>
            {owned ? (
              <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>
                Add appraisal
              </Button>
            ) : (
              <Button variant="primary" icon="check" onClick={onPurchase}>
                Mark as purchased
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        <CardHead asset={asset} />

        {asset.address && (
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
            <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
              <span style={{ fontSize: 13, color: "var(--muted)" }}>Address</span>
              <span style={{ fontSize: 14, overflowWrap: "anywhere" }}>
                {[asset.address_line1, asset.address_line2].filter(Boolean).join(", ")}
                {asset.address_line1 && <br />}
                {[asset.city, [asset.state, asset.postal_code].filter(Boolean).join(" ")].filter(Boolean).join(", ")}
              </span>
            </span>
            <a
              href={mapsUrl(asset.address)}
              target="_blank"
              rel="noreferrer"
              style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 500, whiteSpace: "nowrap", textDecoration: "none" }}
            >
              <Icon name="link" size={14} />
              Open in Maps
            </a>
          </div>
        )}

        {owned ? (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 12 }}>
              <Stat label="Value" value={fmtCompact(asset.current_value ?? 0)} size="sm" />
              <Stat
                label="Since purchase"
                value={asset.gain != null ? `${asset.gain >= 0 ? "+" : "−"}${fmtCompact(Math.abs(asset.gain))}` : "—"}
                tone={asset.gain != null ? (asset.gain >= 0 ? "pos" : "neg") : undefined}
                size="sm"
              />
              <Stat label="Equity" value={fmtCompact(asset.equity ?? 0)} size="sm" />
            </div>
            {asset.loan && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span style={{ fontSize: 13, color: "var(--muted)" }}>Loan: {asset.loan.name}</span>
                <EquityBar asset={asset} />
              </div>
            )}
            {asset.value_stale && (
              <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: "var(--warn)" }}>
                <Icon name="alert" size={16} />
                Last valued over a year ago. Add a new appraisal to keep net worth accurate.
              </div>
            )}
            {asset.valuations.length >= 2 && <ValueChart asset={asset} />}
            <div style={{ display: "flex", flexDirection: "column" }}>
              <SectionHeader title="Value history" />
              {[...asset.valuations].reverse().map((v, i, arr) => (
                <div
                  key={v.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                    padding: "10px 0",
                    borderBottom: i < arr.length - 1 ? "1px solid var(--border)" : "none",
                  }}
                >
                  <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={{ fontSize: 14, fontWeight: 500 }}>{SOURCE_LABEL[v.source]}</span>
                    <span style={{ fontSize: 12, color: "var(--muted)", overflowWrap: "anywhere" }}>
                      {fmtDate(v.date)}
                      {v.note ? ` · ${v.note}` : ""}
                    </span>
                  </span>
                  <span style={{ fontSize: 14, fontWeight: 600 }}>{fmt(v.value)}</span>
                  {v.source !== "purchase" && (
                    <button
                      aria-label="Delete valuation"
                      onClick={() => delValuation.mutate({ id: asset.id, valuationId: v.id })}
                      style={{ border: "none", background: "transparent", color: "var(--muted)", cursor: "pointer", padding: 6 }}
                    >
                      <Icon name="trash" size={16} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
              <Stat label="Target price" value={asset.target_price != null ? fmt(asset.target_price) : "—"} size="sm" />
              <Stat
                label="Buy by"
                value={asset.target_date ? fmtMonth(asset.target_date) : "—"}
                sub={asset.target_date ? untilLabel(asset.target_date) : undefined}
                size="sm"
              />
            </div>
            {asset.goal ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span style={{ fontSize: 13, color: "var(--muted)" }}>
                  Saving with goal <b style={{ color: "var(--text)" }}>{asset.goal.name}</b>: {fmt(asset.goal.current_amount)} of{" "}
                  {fmt(asset.goal.target_amount)}
                </span>
                <ProgressBar value={Math.min(asset.goal.progress_pct, 100) / 100} tone="accent" />
              </div>
            ) : (
              <span style={{ fontSize: 13, color: "var(--muted)" }}>
                No savings goal linked. Create one in Goals, then pick it with Edit.
              </span>
            )}
          </>
        )}

        {asset.notes && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 13, color: "var(--muted)" }}>Notes</span>
            <span style={{ fontSize: 14, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{asset.notes}</span>
          </div>
        )}
      </div>
    </Modal>
  );
}

function ValueChart({ asset }: { asset: AssetItem }) {
  const { m } = useResponsive();
  const data = asset.valuations.map((v) => ({ label: fmtMonth(v.date), value: v.value, date: fmtDate(v.date) }));
  return (
    <ResponsiveContainer width="100%" height={m(160, 200)}>
      <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke="var(--border)" vertical={false} />
        <XAxis dataKey="label" tick={{ fill: "var(--muted)", fontSize: 12 }} axisLine={false} tickLine={false} />
        <YAxis
          tick={{ fill: "var(--muted)", fontSize: 12 }}
          axisLine={false}
          tickLine={false}
          tickFormatter={(v: number) => fmtCompact(v)}
          width={56}
          domain={["auto", "auto"]}
        />
        <Tooltip
          contentStyle={{
            backgroundColor: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 12,
            fontSize: 12,
            color: "var(--text)",
          }}
          labelFormatter={(_, p) => (p?.[0]?.payload?.date as string) ?? ""}
          formatter={(v: number) => [fmt(v), "Value"]}
        />
        <Line type="monotone" dataKey="value" stroke="var(--pos)" strokeWidth={2.5} dot={{ r: 3, fill: "var(--pos)" }} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

// ── Forms ──────────────────────────────────────────────────────────

function AssetForm({ editing, onClose }: { editing: Editing; onClose: () => void }) {
  const { isMobile } = useResponsive();
  const existing = editing.mode === "new" ? null : editing.asset;
  const purchasing = editing.mode === "purchase";
  const create = useCreateAsset();
  const update = useUpdateAsset();
  const goals = useGoals({ status: "active" });
  const networth = useNetworthCurrent();
  const loans = (networth.data?.breakdown.liabilities ?? []).filter((a) => a.type === "loan" || a.type === "credit");

  const [name, setName] = useState(existing?.name ?? "");
  const [type, setType] = useState<AssetType>(existing?.asset_type ?? "real_estate");
  const [status, setStatus] = useState<AssetStatus>(purchasing ? "owned" : existing?.status ?? "planned");
  const [location, setLocation] = useState(existing?.location ?? "");
  const [line1, setLine1] = useState(existing?.address_line1 ?? "");
  const [line2, setLine2] = useState(existing?.address_line2 ?? "");
  const [city, setCity] = useState(existing?.city ?? "");
  const [usState, setUsState] = useState(existing?.state ?? "TX");
  const [zip, setZip] = useState(existing?.postal_code ?? "");
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const [targetPrice, setTargetPrice] = useState(existing?.target_price?.toString() ?? "");
  const [targetDate, setTargetDate] = useState(existing?.target_date ?? "");
  const [goalId, setGoalId] = useState(existing?.goal?.id?.toString() ?? "");
  const [purchasePrice, setPurchasePrice] = useState(
    (existing?.purchase_price ?? (purchasing ? existing?.target_price : null))?.toString() ?? "",
  );
  const [purchaseDate, setPurchaseDate] = useState(existing?.purchase_date ?? (purchasing ? toLocalYMD(new Date()) : ""));
  const [loanId, setLoanId] = useState(existing?.loan?.account_id?.toString() ?? "");
  const [error, setError] = useState<string | null>(null);

  const owned = status === "owned";
  const saving = create.isPending || update.isPending;

  const submit = () => {
    setError(null);
    if (!name.trim()) return setError("Give it a name.");
    const pp = num(purchasePrice);
    if (owned && (pp == null || Number.isNaN(pp) || !purchaseDate)) return setError("Owned assets need a purchase price and date.");
    const tp = num(targetPrice);
    if (tp != null && Number.isNaN(tp)) return setError("Target price must be a number.");
    const withAddress = HAS_ADDRESS[type];
    if (withAddress && zip.trim() && !/^\d{5}(-\d{4})?$/.test(zip.trim())) return setError("ZIP code should be 5 digits.");

    const data: AssetInput = {
      name: name.trim(),
      asset_type: type,
      status,
      address_line1: withAddress ? line1.trim() || null : null,
      address_line2: withAddress ? line2.trim() || null : null,
      city: withAddress ? city.trim() || null : null,
      state: withAddress && (line1.trim() || city.trim() || zip.trim()) ? usState : null,
      postal_code: withAddress ? zip.trim() || null : null,
      location: withAddress ? null : location.trim() || null,
      notes: notes.trim() || null,
      target_price: tp,
      target_date: targetDate || null,
      goal_id: goalId ? Number(goalId) : null,
      purchase_price: owned ? pp : null,
      purchase_date: owned ? purchaseDate : null,
      loan_account_id: owned && loanId ? Number(loanId) : null,
    };
    const done = { onSuccess: onClose, onError: () => setError("Couldn't save. Check the details and try again.") };
    if (existing) update.mutate({ id: existing.id, data }, done);
    else create.mutate(data, done);
  };

  const twoCol = { display: "grid", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))", gap: 12 };

  return (
    <Modal
      title={purchasing ? `Mark ${existing?.name} as purchased` : existing ? "Edit asset" : "Add asset"}
      onClose={onClose}
      width={560}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} disabled={saving}>
            {saving ? "Saving…" : purchasing ? "Mark purchased" : "Save"}
          </Button>
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {!purchasing && (
          <>
            <Segmented<AssetStatus>
              full
              value={status}
              onChange={setStatus}
              options={[
                { value: "planned", label: "Planning to buy" },
                { value: "owned", label: "Own it" },
              ]}
            />
            <div style={twoCol}>
              <Field label="Name">
                <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Lot on FM 1488" autoFocus={!isMobile} />
              </Field>
              <Field label="Type">
                <Select value={type} onChange={(e) => setType(e.target.value as AssetType)}>
                  {(Object.keys(TYPE_LABEL) as AssetType[]).map((t) => (
                    <option key={t} value={t}>
                      {TYPE_LABEL[t]}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {HAS_ADDRESS[type] ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <Field
                  label="Street address"
                  hint={type === "land" ? "No street address yet? Leave it blank and add the parcel ID in Notes." : undefined}
                >
                  <TextInput value={line1} onChange={(e) => setLine1(e.target.value)} autoComplete="address-line1" placeholder="123 Main St" />
                </Field>
                <Field label="Apt, suite or unit (optional)">
                  <TextInput value={line2} onChange={(e) => setLine2(e.target.value)} autoComplete="address-line2" />
                </Field>
                <div style={{ display: "grid", gridTemplateColumns: isMobile ? "minmax(0, 1fr) 88px" : "minmax(0, 2fr) 96px minmax(0, 1fr)", gap: 12 }}>
                  <Field label="City">
                    <TextInput value={city} onChange={(e) => setCity(e.target.value)} autoComplete="address-level2" />
                  </Field>
                  <Field label="State">
                    <Select value={usState} onChange={(e) => setUsState(e.target.value)} autoComplete="address-level1">
                      {US_STATES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <div style={isMobile ? { gridColumn: "1 / -1" } : undefined}>
                    <Field label="ZIP code">
                      <TextInput
                        value={zip}
                        onChange={(e) => setZip(e.target.value)}
                        inputMode="numeric"
                        autoComplete="postal-code"
                        maxLength={10}
                      />
                    </Field>
                  </div>
                </div>
              </div>
            ) : (
              <Field label="Location" hint="City or where it's based. Optional.">
                <TextInput value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Houston, TX" />
              </Field>
            )}
          </>
        )}

        {owned ? (
          <>
            <div style={twoCol}>
              <Field label="Purchase price">
                <TextInput inputMode="decimal" value={purchasePrice} onChange={(e) => setPurchasePrice(e.target.value)} placeholder="$0" />
              </Field>
              <Field label="Purchase date">
                <TextInput type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} />
              </Field>
            </div>
            <Field
              label="Loan"
              hint={
                loans.length === 0
                  ? "Add the mortgage or land loan as a manual loan account in Accounts, then link it here."
                  : "The mortgage or land loan for this asset, so equity is value minus what you owe."
              }
            >
              <Select value={loanId} onChange={(e) => setLoanId(e.target.value)}>
                <option value="">No loan (paid in cash)</option>
                {loans.map((l) => (
                  <option key={l.account_id} value={l.account_id}>
                    {l.name} · {fmt(Math.abs(l.balance))}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        ) : (
          <>
            <div style={twoCol}>
              <Field label="Target price">
                <TextInput inputMode="decimal" value={targetPrice} onChange={(e) => setTargetPrice(e.target.value)} placeholder="$0" />
              </Field>
              <Field label="Buy by">
                <TextInput type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
              </Field>
            </div>
            <Field label="Savings goal" hint="The goal you're saving toward for the down payment. Optional.">
              <Select value={goalId} onChange={(e) => setGoalId(e.target.value)}>
                <option value="">None</option>
                {(goals.data ?? []).map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        )}

        {purchasing && (
          <span style={{ fontSize: 13, color: "var(--muted)" }}>
            It will count toward your net worth at the purchase price. Add the appraisal from the asset afterwards.
          </span>
        )}

        {!purchasing && (
          <Field label="Notes">
            <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Acreage, zoning, plans…" />
          </Field>
        )}

        {error && <span style={{ fontSize: 13, color: "var(--neg)" }}>{error}</span>}
      </div>
    </Modal>
  );
}

function ValuationForm({ asset, onClose }: { asset: AssetItem; onClose: () => void }) {
  const add = useAddValuation();
  const [value, setValue] = useState("");
  const [date, setDate] = useState(toLocalYMD(new Date()));
  const [source, setSource] = useState<"appraisal" | "estimate">("appraisal");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const v = num(value);
    if (v == null || Number.isNaN(v) || !date) return setError("Enter the value and date.");
    add.mutate(
      { id: asset.id, data: { date, value: v, source, note: note.trim() || null } },
      { onSuccess: onClose, onError: () => setError("Couldn't save. Try again.") },
    );
  };

  return (
    <Modal
      title={`New value for ${asset.name}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} disabled={add.isPending}>
            {add.isPending ? "Saving…" : "Save value"}
          </Button>
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <Segmented<"appraisal" | "estimate">
          full
          value={source}
          onChange={setSource}
          options={[
            { value: "appraisal", label: "Appraisal" },
            { value: "estimate", label: "My estimate" },
          ]}
        />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
          <Field label="Value">
            <TextInput inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="$0" />
          </Field>
          <Field label="Date">
            <TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <Field label="Note" hint="Appraiser or company. Optional.">
          <TextInput value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {asset.current_value != null && (
          <span style={{ fontSize: 13, color: "var(--muted)" }}>
            Current value {fmt(asset.current_value)}
            {asset.last_valued ? ` from ${fmtDate(asset.last_valued)}` : ""}.{" "}
            <LinkButton onClick={() => setValue(String(asset.current_value))} style={{ padding: 0 }}>
              Use it
            </LinkButton>
          </span>
        )}
        {error && <span style={{ fontSize: 13, color: "var(--neg)" }}>{error}</span>}
      </div>
    </Modal>
  );
}
