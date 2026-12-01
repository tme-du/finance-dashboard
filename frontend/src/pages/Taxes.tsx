import { useEffect, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  usePersonalTaxes,
  useUpdateTaxYear,
  useAddTaxPayment,
  useDeleteTaxPayment,
  useToggleTaxChecklist,
  useUploadTaxDocuments,
  useAssignTaxUpload,
} from "../hooks/usePersonalTaxes";
import {
  taxDocumentUrl,
  type FilingStatus,
  type PersonalTaxes,
  type TaxEstimate,
  type TaxUpload,
  type TaxYear,
  type TaxYearStatus,
} from "../services/api";
import { fmtCurrency } from "../lib/format";
import { useResponsive } from "../hooks/useIsMobile";
import { Page, PageHeader, Card, SectionHeader, Stat, Badge, Button, Select, TextInput, Field, Segmented, Tabs, ListRow, EmptyState, type Tone } from "../components/ui";
import BusinessTaxes from "../components/BusinessTaxes";
import { Checkbox, Disclosure } from "../components/records";
import { Icon } from "../components/icons";

// ── Helpers ────────────────────────────────────────────────────────

const FILING_LABEL: Record<FilingStatus, string> = { single: "Single", mfj: "Married filing jointly", hoh: "Head of household" };
const STATUSES: TaxYearStatus[] = ["not started", "gathering documents", "filed", "accepted"];
const STATUS_TONE: Record<TaxYearStatus, Tone> = { "not started": "neutral", "gathering documents": "warn", filed: "info", accepted: "pos" };

const muted: CSSProperties = { fontSize: 12, color: "var(--muted)" };
const linkStyle: CSSProperties = { color: "var(--accent)", fontSize: 13, overflowWrap: "anywhere" };

const noon = (iso: string) => new Date(`${iso}T12:00:00`);
const fmtDate = (iso: string) => noon(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
function daysUntil(iso: string): number {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  return Math.round((noon(iso).getTime() - today.getTime()) / 86_400_000);
}
const todayIso = () => new Date().toLocaleDateString("en-CA");

// ── Your numbers ───────────────────────────────────────────────────

function NumbersCard({ y }: { y: TaxYear }) {
  const update = useUpdateTaxYear();
  const [wages, setWages] = useState(String(y.wages || ""));
  const [withheld, setWithheld] = useState(String(y.withheld || ""));
  const [other, setOther] = useState(String(y.otherIncome || ""));
  // Reset the fields when switching year.
  useEffect(() => {
    setWages(String(y.wages || ""));
    setWithheld(String(y.withheld || ""));
    setOther(String(y.otherIncome || ""));
  }, [y.year, y.wages, y.withheld, y.otherIncome]);

  const num = (v: string) => Math.max(0, Number(v.replace(/[$,\s]/g, "")) || 0);
  const dirty = num(wages) !== y.wages || num(withheld) !== y.withheld || num(other) !== y.otherIncome;

  return (
    <Card>
      <SectionHeader title="Your numbers" subtitle="From your latest pay stub, year to date" icon="edit" />
      <Field label="Filing status">
        <Select value={y.filingStatus} onChange={(e) => update.mutate({ year: y.year, filingStatus: e.target.value as FilingStatus })} aria-label="Filing status">
          {(Object.keys(FILING_LABEL) as FilingStatus[]).map((s) => <option key={s} value={s}>{FILING_LABEL[s]}</option>)}
        </Select>
      </Field>
      <Field label="Wages so far this year" hint="Gross pay from all jobs. Leave at 0 if you have no paycheck.">
        <TextInput inputMode="decimal" placeholder="0" value={wages} onChange={(e) => setWages(e.target.value)} />
      </Field>
      <Field label="Federal income tax withheld so far" hint="The “Federal income tax” or “Fed withholding” line, year to date.">
        <TextInput inputMode="decimal" placeholder="0" value={withheld} onChange={(e) => setWithheld(e.target.value)} />
      </Field>
      <Field label="Other taxable income" hint="Interest, unemployment, side income not in the businesses.">
        <TextInput inputMode="decimal" placeholder="0" value={other} onChange={(e) => setOther(e.target.value)} />
      </Field>
      <div>
        <Button
          variant="primary"
          size="sm"
          disabled={!dirty || update.isPending}
          onClick={() => update.mutate({ year: y.year, wages: num(wages), withheld: num(withheld), otherIncome: num(other) })}
        >
          {update.isPending ? "Saving…" : dirty ? "Save and recalculate" : "Saved"}
        </Button>
      </div>
    </Card>
  );
}

function Line({ label, value, strong, sub }: { label: string; value: string; strong?: boolean; sub?: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "7px 0", borderTop: "1px solid var(--border)", fontSize: 14, fontWeight: strong ? 600 : 400 }}>
      <span style={{ display: "flex", flexDirection: "column", color: strong ? "var(--text)" : "var(--muted)" }}>
        {label}
        {sub && <span style={{ fontSize: 12, color: "var(--faint)", fontWeight: 400 }}>{sub}</span>}
      </span>
      <span style={{ whiteSpace: "nowrap" }}>{value}</span>
    </div>
  );
}

function WorkingCard({ e, taxes }: { e: TaxEstimate; taxes: PersonalTaxes }) {
  const sources = taxes.business.filter((b) => b.net !== 0).map((b) => b.name).join(", ");
  return (
    <Card>
      <SectionHeader title="How it’s worked out" subtitle={`You are in the ${Math.round(e.marginal_rate * 100)}% bracket`} icon="list" />
      <div>
        <Line label="Wages" value={fmtCurrency(e.wages)} />
        <Line label="Other income" value={fmtCurrency(e.other_income)} />
        <Line label="Business profit" value={fmtCurrency(e.business_net)} sub={sources || "No business profit recorded"} />
        <Line label="Less half of self-employment tax" value={`−${fmtCurrency(e.se_tax / 2)}`} />
        <Line label="Adjusted gross income" value={fmtCurrency(e.agi)} strong />
        <Line label="Less standard deduction" value={`−${fmtCurrency(e.standard_deduction)}`} />
        <Line label="Less business income deduction (20%)" value={`−${fmtCurrency(e.qbi_deduction)}`} />
        <Line label="Taxable income" value={fmtCurrency(e.taxable_income)} strong />
        <Line label="Income tax" value={fmtCurrency(e.income_tax)} />
        <Line label="Self-employment tax" value={fmtCurrency(e.se_tax)} sub="Social Security and Medicare on business profit" />
        <Line label="Estimated total tax" value={fmtCurrency(e.total_tax)} strong />
      </div>
      <span style={{ ...muted, lineHeight: 1.5 }}>
        A planning estimate using the standard deduction, with no dependents, credits or itemized deductions. Business profit comes from the{" "}
        <Link to="/taxes?tab=business" style={{ ...linkStyle, fontSize: 12 }}>Business tab</Link>. Have a CPA confirm before you pay or file.
      </span>
    </Card>
  );
}

// ── Payments ───────────────────────────────────────────────────────

function PaymentsCard({ y, taxes }: { y: TaxYear; taxes: PersonalTaxes }) {
  const add = useAddTaxPayment();
  const remove = useDeleteTaxPayment();
  const [date, setDate] = useState(todayIso());
  const [amount, setAmount] = useState("");
  const value = Number(amount.replace(/[$,\s]/g, "")) || 0;
  const isCurrent = y.year === taxes.current_year;

  return (
    <Card>
      <SectionHeader title="Estimated payments made" subtitle={`Form 1040-ES payments for ${y.year}. Recording one here does not pay anything`} icon="check" />
      {y.payments.length === 0 && <span style={{ fontSize: 13, color: "var(--muted)" }}>None recorded.</span>}
      <div>
        {y.payments.map((p, i) => (
          <ListRow
            key={p.id}
            title={fmtDate(p.date)}
            subtitle={p.note || undefined}
            value={fmtCurrency(p.amount)}
            trailing={<Button size="sm" variant="ghost" icon="trash" aria-label="Remove payment" onClick={() => remove.mutate({ year: y.year, id: p.id })} />}
            divider={i < y.payments.length - 1}
          />
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <Field label="Date paid"><TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: 160 }} /></Field>
        <Field label="Amount"><TextInput inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: 130 }} /></Field>
        <Button
          size="md"
          disabled={!value || !date || add.isPending}
          onClick={() => add.mutate({ year: y.year, date, amount: value, note: "" }, { onSuccess: () => setAmount("") })}
        >
          Add payment
        </Button>
      </div>
      {isCurrent && (
        <div>
          {taxes.installments.map((q, i) => (
            <ListRow
              key={q.label}
              title={`${q.label} due ${fmtDate(q.due)}`}
              subtitle={`Covers ${q.period}`}
              trailing={<Badge tone={q.past ? "neutral" : "info"}>{q.past ? "passed" : `in ${daysUntil(q.due)} days`}</Badge>}
              divider={i < taxes.installments.length - 1}
              minHeight={44}
            />
          ))}
        </div>
      )}
    </Card>
  );
}

// ── Documents ──────────────────────────────────────────────────────

function UploadRow({ u, taxes, divider }: { u: TaxUpload; taxes: PersonalTaxes; divider: boolean }) {
  const assign = useAssignTaxUpload();
  const [year, setYear] = useState(u.suggestedYear ?? taxes.current_year);
  const [label, setLabel] = useState("");
  const checklist = taxes.years.find((y) => y.year === year)?.checklist ?? [];
  const tone: Tone = u.status === "filed" ? "pos" : u.status === "needs review" ? "warn" : "neutral";
  return (
    <div style={{ display: "flex", gap: 12, alignItems: "flex-start", padding: "12px 0", borderTop: divider ? "1px solid var(--border)" : "none" }}>
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4, fontSize: 14 }}>
        <a href={taxDocumentUrl(u.path)} target="_blank" rel="noopener noreferrer" style={{ ...linkStyle, fontSize: 14, fontWeight: 600 }}>{u.path.split("/").pop()}</a>
        {u.status === "queued" && <span style={muted}>Waiting to be read…</span>}
        {u.status === "reading" && <span style={muted}>The agent is reading this document (about a minute)…</span>}
        {u.summary && <span>{u.summary}</span>}
        {u.status === "filed" && <span style={muted}>Filed under {u.year}{u.ticked ? ` · ticked “${u.ticked}”` : ""}{u.filedBy ? " · by you" : ""}</span>}
        {u.concerns && <span style={{ fontSize: 13, color: "var(--warn)" }}>Check: {u.concerns}</span>}
        {u.figures && u.figures.length > 0 && (
          <Disclosure summary="Figures the agent read" defaultOpen={u.status === "filed"}>
            <div>{u.figures.map(([k, v]) => <Line key={k} label={k} value={v} />)}</div>
          </Disclosure>
        )}
        {u.status === "needs review" && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
            <Select value={String(year)} onChange={(e) => { setYear(Number(e.target.value)); setLabel(""); }} style={{ width: "auto", height: 36 }} aria-label="Tax year">
              {taxes.years.map((y) => <option key={y.year} value={y.year}>{y.year}</option>)}
            </Select>
            <Select value={label} onChange={(e) => setLabel(e.target.value)} style={{ width: "auto", maxWidth: "100%", height: 36 }} aria-label="Checklist item">
              <option value="">Just file it (tick nothing)</option>
              {checklist.map((c) => <option key={c.id} value={c.label}>{c.label}</option>)}
            </Select>
            <Button size="sm" variant="primary" disabled={assign.isPending} onClick={() => assign.mutate({ id: u.id, year, label })}>File it</Button>
          </div>
        )}
      </div>
      <Badge tone={tone}>{u.status}</Badge>
    </div>
  );
}

function UploadCard({ taxes }: { taxes: PersonalTaxes }) {
  const upload = useUploadTaxDocuments();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const send = (files: FileList | null) => { if (files && files.length) upload.mutate(Array.from(files)); };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setOver(false); send(e.dataTransfer.files); };
  return (
    <Card>
      <SectionHeader title="Add tax documents" subtitle="Any year. The agent works out the year, files it and reads the key figures" icon="upload" />
      <div
        role="button"
        tabIndex={0}
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        style={{
          border: `2px dashed ${over ? "var(--accent)" : "var(--border-strong)"}`,
          background: over ? "var(--accent-soft)" : "var(--surface-2)",
          borderRadius: "var(--radius-md)",
          padding: "22px 16px",
          textAlign: "center",
          cursor: "pointer",
          fontSize: 14,
        }}
      >
        <input ref={input} type="file" multiple hidden onChange={(e) => { send(e.target.files); e.target.value = ""; }} />
        <span style={{ color: "var(--accent)", fontWeight: 600 }}>Drop returns, W-2s and 1099s here</span> or click to choose
        <div style={{ ...muted, marginTop: 4 }}>{upload.isPending ? "Uploading…" : "PDF or photo, up to 25 MB. Stored on this computer only"}</div>
      </div>
      {upload.isError && <div style={{ fontSize: 13, color: "var(--neg)" }}>Upload failed. Check that the file is under 25 MB and try again.</div>}
      {taxes.uploads.length > 0 && <div>{taxes.uploads.map((u, i) => <UploadRow key={u.id} u={u} taxes={taxes} divider={i > 0} />)}</div>}
    </Card>
  );
}

function ChecklistCard({ y, files }: { y: TaxYear; files: string[] }) {
  const toggle = useToggleTaxChecklist();
  const got = y.checklist.filter((c) => c.received).length;
  return (
    <Card>
      <SectionHeader title={`${y.year} documents`} subtitle={`${got} of ${y.checklist.length} in hand. Tick off anything that does not apply to you`} icon="bill" />
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {y.checklist.map((c) => (
          <div key={c.id} style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 14, opacity: c.received ? 0.6 : 1 }}>
            <Checkbox checked={c.received} onChange={() => toggle.mutate({ year: y.year, id: c.id })} label={c.label} />
            <span>{c.label}</span>
          </div>
        ))}
      </div>
      {files.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingTop: 10, borderTop: "1px solid var(--border)" }}>
          <span style={{ ...muted, fontWeight: 600 }}>On file</span>
          {files.map((f) => <a key={f} href={taxDocumentUrl(`${y.year}/${f}`)} target="_blank" rel="noopener noreferrer" style={linkStyle}>{f}</a>)}
        </div>
      )}
    </Card>
  );
}

// ── Main Page ──────────────────────────────────────────────────────

export default function Taxes() {
  const { data: taxes, isLoading, isError } = usePersonalTaxes();
  const update = useUpdateTaxYear();
  const { isMobile, m } = useResponsive();
  const [selected, setSelected] = useState<number | null>(null);
  const [params, setParams] = useSearchParams();
  const tab: "personal" | "business" = params.get("tab") === "business" ? "business" : "personal";

  if (isLoading || isError || !taxes) {
    return (
      <Page>
        <PageHeader title="Taxes" subtitle="Your personal return, year by year" />
        <Card><EmptyState icon="percent" title={isLoading ? "Loading taxes…" : "Couldn’t load your tax records"} /></Card>
      </Page>
    );
  }

  const y = taxes.years.find((t) => t.year === (selected ?? taxes.current_year)) ?? taxes.years[0];
  const e = y.estimate;
  const next = taxes.installments.find((q) => !q.past);
  const statSize = isMobile ? "md" : "lg";
  const twoCol = { display: "grid", gridTemplateColumns: m("minmax(0, 1fr)", "minmax(0, 1fr) minmax(0, 1fr)"), gap: m("16px", "18px"), alignItems: "start" } as const;

  return (
    <Page>
      <PageHeader
        title="Taxes"
        subtitle="Your LLCs’ profit is taxed on your own return, so both sides feed one bill"
        actions={
          tab === "personal" ? (
            <Segmented<string>
              value={String(y.year)}
              onChange={(v) => setSelected(Number(v))}
              options={[...taxes.years].reverse().map((t) => ({ value: String(t.year), label: String(t.year) }))}
            />
          ) : undefined
        }
      />

      <Tabs<"personal" | "business">
        value={tab}
        onChange={(v) => setParams(v === "personal" ? {} : { tab: v }, { replace: true })}
        options={[{ value: "personal", label: "Personal" }, { value: "business", label: "Business" }]}
      />

      {tab === "business" && <BusinessTaxes />}
      {tab === "personal" && (
        <>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 13 }}>
        <Badge tone={STATUS_TONE[y.status]}>{y.year} return: {y.status}</Badge>
        <Select value={y.status} onChange={(ev) => update.mutate({ year: y.year, status: ev.target.value as TaxYearStatus })} style={{ width: "auto", height: 34 }} aria-label={`Status of the ${y.year} return`}>
          {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
        {y.year < taxes.current_year && y.status !== "filed" && y.status !== "accepted" && (
          <span style={{ color: "var(--warn)", display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Icon name="alert" size={14} /> The {y.year} return was due in April {y.year + 1}. Upload it, or set the status once it is filed.
          </span>
        )}
      </div>

      {e ? (
        <>
          <div style={{ display: "grid", gridTemplateColumns: m("repeat(2, minmax(0, 1fr))", "repeat(4, minmax(0, 1fr))"), gap: m("10px", "14px") }}>
            <Card><Stat size={statSize} label={`Estimated ${y.year} tax so far`} value={fmtCurrency(e.total_tax)} sub="Income tax plus self-employment tax" /></Card>
            <Card><Stat size={statSize} label="Paid so far" value={fmtCurrency(e.withheld + e.payments)} sub={`${fmtCurrency(e.withheld)} withheld + ${fmtCurrency(e.payments)} paid`} /></Card>
            <Card>
              <Stat
                size={statSize}
                label={e.balance > 0 ? "Still to pay" : "Ahead by"}
                value={fmtCurrency(Math.abs(e.balance))}
                tone={e.balance > 0 ? "warn" : "pos"}
                sub={e.balance > 0 ? (e.balance < 1000 ? "Under $1,000: no underpayment penalty" : "Consider an estimated payment") : "On track for a refund"}
              />
            </Card>
            <Card><Stat size={statSize} label="Next estimated payment" value={next ? noon(next.due).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "—"} sub={next ? `${noon(next.due).getFullYear()} · ${next.label}, in ${daysUntil(next.due)} days` : undefined} /></Card>
          </div>
          <div style={twoCol}>
            <NumbersCard y={y} />
            <WorkingCard e={e} taxes={taxes} />
          </div>
        </>
      ) : (
        <Card>
          <span style={{ fontSize: 14, lineHeight: 1.5 }}>
            {y.year} is a past year, so there is no running estimate. Upload the return you filed and the agent will read out the key figures:
            income, total tax, refund or amount owed, and which businesses were reported on it.
          </span>
        </Card>
      )}

      <UploadCard taxes={taxes} />

      <div style={twoCol}>
        <ChecklistCard y={y} files={taxes.files[String(y.year)] ?? []} />
        <PaymentsCard y={y} taxes={taxes} />
      </div>
        </>
      )}

      <span style={{ ...muted, lineHeight: 1.5 }}>
        This page keeps records and gives a planning estimate. It is not tax advice and does not file or pay anything. 2026 brackets and standard
        deductions are from IRS Rev. Proc. 2025-32.
      </span>
    </Page>
  );
}
