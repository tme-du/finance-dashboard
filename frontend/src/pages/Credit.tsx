import { useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from "recharts";
import {
  useCredit,
  useUploadCreditDocuments,
  useAddCreditScore,
  useDeleteCreditScore,
  useSetCreditDecision,
  useAddCreditDispute,
  useUpdateCreditDispute,
  useDeleteCreditDispute,
  useRegenerateCreditPlaybook,
} from "../hooks/useCredit";
import { creditDocumentUrl, creditLetterUrl, creditPlaybookPrintUrl, type Bureau, type CreditAccount, type CreditData, type CreditDispute, type CreditPlaybookSection } from "../services/api";
import { fmtCurrency } from "../lib/format";
import { useResponsive } from "../hooks/useIsMobile";
import { Page, PageHeader, Card, SectionHeader, Stat, Badge, Button, Select, TextInput, Field, Tabs, ListRow, EmptyState, LinkButton, type Tone } from "../components/ui";
import { Disclosure } from "../components/records";
import { Icon } from "../components/icons";

// ── Helpers ────────────────────────────────────────────────────────

type TabId = "overview" | "accounts" | "negative" | "inquiries" | "disputes" | "changes";
const TAB_IDS: TabId[] = ["overview", "accounts", "negative", "inquiries", "disputes", "changes"];

const muted: CSSProperties = { fontSize: 12, color: "var(--muted)" };
const linkStyle: CSSProperties = { color: "var(--accent)", fontSize: 13, overflowWrap: "anywhere" };
const money = (n: number | null | undefined) => fmtCurrency(n, { decimals: 0 });
const todayIso = () => new Date().toLocaleDateString("en-CA");

const fmtDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
/** "2030-06" → "Jun 2030" */
const fmtMonth = (ym: string | null) => (ym ? new Date(`${ym}-15T12:00:00`).toLocaleDateString("en-US", { year: "numeric", month: "short" }) : "—");
function monthsUntil(ym: string): number {
  const now = new Date();
  return (Number(ym.slice(0, 4)) - now.getFullYear()) * 12 + Number(ym.slice(5, 7)) - (now.getMonth() + 1);
}
function untilLabel(ym: string): string {
  const n = monthsUntil(ym);
  if (n <= 0) return "due to drop off now";
  const years = Math.floor(n / 12);
  const months = n % 12;
  return [years ? `${years} yr` : "", months ? `${months} mo` : ""].filter(Boolean).join(" ") + " left";
}
function daysUntil(iso: string): number {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  return Math.round((new Date(`${iso}T12:00:00`).getTime() - today.getTime()) / 86_400_000);
}
const pct = (ratio: number) => `${Math.round(ratio * 100)}%`;
const utilTone = (ratio: number): Tone => (ratio <= 0.1 ? "pos" : ratio <= 0.3 ? "info" : ratio <= 0.5 ? "warn" : "neg");

const CODE_COLOR: Record<string, string> = { OK: "var(--pos)", "30": "var(--warn)", "60": "var(--warn)", "90": "var(--neg)", "120": "var(--neg)", CO: "var(--neg)", RPO: "var(--neg)", COL: "var(--neg)" };

/** One small square per reported month, oldest to newest. */
function PaymentStrip({ account: a }: { account: CreditAccount }) {
  if (!a.recent.length) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ display: "flex", gap: 2, flexWrap: "wrap" }} role="img" aria-label={`Payment history, last ${a.recent.length} reported months`}>
        {a.recent.map((code, i) => (
          <span key={i} title={code === "X" ? "No data" : code} style={{ width: 9, height: 16, borderRadius: 2, background: CODE_COLOR[code] ?? "var(--surface-3)", opacity: code === "OK" ? 0.75 : 1 }} />
        ))}
      </div>
      <span style={{ fontSize: 11, color: "var(--faint)" }}>Last {a.recent.length} reported months{a.recentEnd ? `, ending ${fmtMonth(a.recentEnd)}` : ""} · green on time, amber 30–60 days late, red 90+ or charged off</span>
    </div>
  );
}

function BureauChips({ account: a }: { account: CreditAccount }) {
  return (
    <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
      {(Object.keys(a.bureaus) as Bureau[]).map((b) => <Badge key={b} tone="neutral">{b}</Badge>)}
    </span>
  );
}

// ── Overview ───────────────────────────────────────────────────────

function ScoreCard({ credit }: { credit: CreditData }) {
  const add = useAddCreditScore();
  const remove = useDeleteCreditScore();
  const [value, setValue] = useState("");
  const [source, setSource] = useState("Credit Karma");
  const [bureau, setBureau] = useState<Bureau | "">("TransUnion");
  const [date, setDate] = useState(todayIso());
  const n = Number(value);
  const valid = n >= 250 && n <= 900;
  const scores = [...credit.scores].reverse();
  const model = source === "Experian app" || source === "Lender / FICO" ? "FICO" : "VantageScore 3.0";
  const chart = credit.scores.map((s) => ({ date: s.date, value: s.value }));

  return (
    <Card>
      <SectionHeader title="Score history" subtitle="Add one each month, or drop a screenshot into Add a report" icon="trend" />
      {chart.length >= 2 && (
        <div style={{ height: 180 }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chart} margin={{ top: 8, right: 12, bottom: 0, left: -16 }}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis dataKey="date" tick={{ fill: "var(--muted)", fontSize: 12 }} tickFormatter={(d: string) => fmtMonth(d.slice(0, 7))} tickLine={false} axisLine={false} />
              <YAxis domain={["dataMin - 20", "dataMax + 20"]} tick={{ fill: "var(--muted)", fontSize: 12 }} tickLine={false} axisLine={false} allowDecimals={false} />
              <Tooltip
                contentStyle={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, fontSize: 12, color: "var(--text)" }}
                labelFormatter={(d) => fmtDate(String(d))}
                formatter={(v) => [String(v), "Score"]}
              />
              <Line type="monotone" dataKey="value" stroke="var(--accent)" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      {scores.length === 0 && <span style={{ fontSize: 13, color: "var(--muted)" }}>No score recorded yet. Bureau reports don’t include one.</span>}
      <div>
        {scores.slice(0, 6).map((s, i) => (
          <ListRow
            key={s.id}
            title={String(s.value)}
            subtitle={[fmtDate(s.date), s.source, s.bureau, s.model].filter(Boolean).join(" · ")}
            trailing={<Button size="sm" variant="ghost" icon="trash" aria-label="Remove score" onClick={() => remove.mutate(s.id)} />}
            divider={i < Math.min(scores.length, 6) - 1}
            minHeight={44}
          />
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <Field label="Score"><TextInput inputMode="numeric" placeholder="e.g. 580" value={value} onChange={(e) => setValue(e.target.value)} style={{ width: 96 }} /></Field>
        <Field label="From">
          <Select value={source} onChange={(e) => setSource(e.target.value)} style={{ width: "auto" }}>
            {["Credit Karma", "CreditWise", "Credit Sesame", "Experian app", "Lender / FICO", "Other"].map((o) => <option key={o}>{o}</option>)}
          </Select>
        </Field>
        <Field label="Bureau">
          <Select value={bureau} onChange={(e) => setBureau(e.target.value as Bureau | "")} style={{ width: "auto" }}>
            {credit.options.bureaus.map((b) => <option key={b}>{b}</option>)}
            <option value="">Not sure</option>
          </Select>
        </Field>
        <Field label="Date"><TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: 160 }} /></Field>
        <Button disabled={!valid || add.isPending} onClick={() => add.mutate({ date, value: n, source, model, bureau: bureau || null }, { onSuccess: () => setValue("") })}>Add score</Button>
      </div>
      <span style={{ ...muted, lineHeight: 1.5 }}>
        Free apps show VantageScore; most lenders use FICO, which can differ by 20 points or more. Track the same source each month to see the trend.
      </span>
    </Card>
  );
}

function FactorsCard({ credit, go }: { credit: CreditData; go: (t: TabId) => void }) {
  const s = credit.summary;
  const own = s.utilization_own;
  const all = s.utilization_all;
  const row = (title: string, detail: ReactNode, tone: Tone, label: string, tab?: TabId) => (
    <ListRow title={title} subtitle={detail} trailing={<Badge tone={tone}>{label}</Badge>} onClick={tab ? () => go(tab) : undefined} />
  );
  return (
    <Card>
      <SectionHeader title="What’s shaping your credit" subtitle="The factors every scoring model weighs, from your reports" icon="list" />
      <div>
        {row(
          "Payment history",
          `${s.negative_count} negative item${s.negative_count === 1 ? "" : "s"} totalling ${money(s.negative_balance)}; ${s.late_accounts} account${s.late_accounts === 1 ? "" : "s"} with a late payment on record`,
          s.negative_count ? "neg" : s.late_accounts ? "warn" : "pos",
          s.negative_count ? "needs work" : "good",
          "negative",
        )}
        {row(
          "Card utilization",
          own
            ? `${money(own.balance)} of ${money(own.limit)} used on your own open card${own.cards === 1 ? "" : "s"}${all && all.cards !== own.cards ? `; ${pct(all.ratio)} counting cards you’re an authorized user on` : ""}`
            : "No open card with a limit in your own name",
          own ? utilTone(own.ratio) : "neutral",
          own ? pct(own.ratio) : "—",
          "accounts",
        )}
        {row("Age of credit", s.oldest_account ? `Oldest account opened ${fmtMonth(s.oldest_account)}` : "No accounts loaded", "neutral", s.oldest_account ? `${Math.max(0, Math.floor(-monthsUntil(s.oldest_account) / 12))} yrs` : "—")}
        {row("New credit", `${s.hard_inquiries_12m} hard inquir${s.hard_inquiries_12m === 1 ? "y" : "ies"} in the last 12 months`, s.hard_inquiries_12m > 2 ? "warn" : "pos", String(s.hard_inquiries_12m), "inquiries")}
        <ListRow title="Open accounts" subtitle={`${money(s.total_balance)} owed across everything in your name`} trailing={<Badge tone="neutral">{s.open_accounts}</Badge>} onClick={() => go("accounts")} divider={false} />
      </div>
    </Card>
  );
}

function ReportsCard({ credit }: { credit: CreditData }) {
  const upload = useUploadCreditDocuments();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const send = (files: FileList | null) => { if (files && files.length) upload.mutate(Array.from(files)); };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setOver(false); send(e.dataTransfer.files); };
  const missing = credit.options.bureaus.filter((b) => !credit.reports.some((r) => r.bureau === b));
  return (
    <Card>
      <SectionHeader title="Add a report" subtitle="A bureau report PDF from annualcreditreport.com, or a screenshot of a score" icon="upload" />
      <div
        role="button"
        tabIndex={0}
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        style={{ border: `2px dashed ${over ? "var(--accent)" : "var(--border-strong)"}`, background: over ? "var(--accent-soft)" : "var(--surface-2)", borderRadius: "var(--radius-md)", padding: "20px 16px", textAlign: "center", cursor: "pointer", fontSize: 14 }}
      >
        <input ref={input} type="file" multiple hidden accept=".pdf,image/*" onChange={(e) => { send(e.target.files); e.target.value = ""; }} />
        <span style={{ color: "var(--accent)", fontWeight: 600 }}>Drop a report or score screenshot</span> or click to choose
        <div style={{ ...muted, marginTop: 4 }}>{upload.isPending ? "Uploading…" : "Stored on this computer only. A full report takes a few minutes to read"}</div>
      </div>
      {upload.isError && <div style={{ fontSize: 13, color: "var(--neg)" }}>Upload failed. Use a PDF or an image under 25 MB.</div>}
      <div>
        {credit.uploads.filter((u) => u.status !== "loaded").map((u) => (
          <ListRow
            key={u.id}
            title={u.file}
            subtitle={u.status === "failed" ? u.summary : u.status === "reading" ? "The agent is reading this document…" : "Waiting to be read…"}
            trailing={<Badge tone={u.status === "failed" ? "neg" : "neutral"}>{u.status}</Badge>}
            minHeight={44}
          />
        ))}
        {[...credit.reports].reverse().map((r, i, list) => (
          <ListRow
            key={r.id}
            title={<a href={creditDocumentUrl(r.file)} target="_blank" rel="noopener noreferrer" style={{ ...linkStyle, fontSize: 14 }}>{r.bureau} · {fmtDate(r.date)}</a>}
            subtitle={`${r.accounts} accounts`}
            trailing={<Badge tone={r.latest ? "pos" : "neutral"}>{r.latest ? "current" : "older"}</Badge>}
            divider={i < list.length - 1}
            minHeight={44}
          />
        ))}
      </div>
      {missing.length > 0 && credit.reports.length > 0 && (
        <span style={{ ...muted, lineHeight: 1.5 }}>Not loaded yet: {missing.join(", ")}. Each bureau keeps its own file, and they often differ.</span>
      )}
    </Card>
  );
}

function Overview({ credit, go }: { credit: CreditData; go: (t: TabId) => void }) {
  const { m } = useResponsive();
  const own = credit.summary.utilization_own;
  const differing = credit.accounts.filter((a) => a.differences.length).length;
  const undecided = credit.accounts.filter((a) => a.adverse && a.decision.choice === "undecided").length;
  const statements = Object.entries(credit.statements);
  const tips: { text: ReactNode; tab: TabId }[] = [];
  if (own && own.ratio > 0.3) {
    tips.push({ tab: "accounts", text: <>Your own card{own.cards === 1 ? " is" : "s are"} at {pct(own.ratio)} of the limit. Getting the reported balance under {money(own.limit * 0.3)} (30%), ideally under {money(own.limit * 0.1)} (10%), is the quickest thing to improve.</> });
  }
  if (differing) tips.push({ tab: "negative", text: <>{differing} account{differing === 1 ? " is" : "s are"} reported differently by the bureaus. A wrong date or balance is something you can dispute.</> });
  if (undecided) tips.push({ tab: "negative", text: <>{undecided} negative item{undecided === 1 ? " has" : "s have"} no plan yet. Decide what to do with each one.</> });
  if (statements.length) tips.push({ tab: "overview", text: <>A personal statement is on file with {statements.map(([b]) => b).join(", ")}: “{statements[0][1][0]}”. Check it still says what you want lenders to read.</> });

  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: m("minmax(0, 1fr)", "minmax(0, 3fr) minmax(0, 2fr)"), gap: m("16px", "18px"), alignItems: "start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: m("16px", "18px"), minWidth: 0 }}>
          {tips.length > 0 && (
            <Card>
              <SectionHeader title="Worth acting on" icon="alert" />
              <div>
                {tips.map((t, i) => (
                  <ListRow key={i} title={<span style={{ fontWeight: 400, lineHeight: 1.5 }}>{t.text}</span>} trailing={<Icon name="chevron" size={16} />} onClick={() => go(t.tab)} divider={i < tips.length - 1} />
                ))}
              </div>
            </Card>
          )}
          <FactorsCard credit={credit} go={go} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: m("16px", "18px"), minWidth: 0 }}>
          <ScoreCard credit={credit} />
          <ReportsCard credit={credit} />
        </div>
      </div>
    </>
  );
}

// ── Accounts ───────────────────────────────────────────────────────

function AccountCard({ account: a }: { account: CreditAccount }) {
  const util = a.revolving && a.creditLimit ? a.balance / a.creditLimit : null;
  const lates = a.lates["30"] + a.lates["60"] + a.lates["90"] + a.lates["120"];
  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
          <span style={{ fontSize: 15, fontWeight: 600 }}>{a.creditor}</span>
          <span style={muted}>
            {a.category}{a.responsibility !== "individual" ? ` · ${a.responsibility}` : ""} · opened {fmtMonth(a.opened)}{a.closed ? ` · closed ${fmtMonth(a.closed)}` : ""}
          </span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4, flexShrink: 0 }}>
          <span style={{ fontSize: 15, fontWeight: 600 }}>{money(a.balance)}</span>
          {a.creditLimit ? <span style={muted}>of {money(a.creditLimit)} limit</span> : a.highBalance ? <span style={muted}>from {money(a.highBalance)}</span> : null}
        </div>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <Badge tone={a.adverse ? "neg" : a.isOpen ? "pos" : "neutral"}>{a.adverse ? a.adverseType ?? "negative" : a.isOpen ? "open, in good standing" : "closed, in good standing"}</Badge>
        {util !== null && a.isOpen && <Badge tone={utilTone(util)}>{pct(util)} used</Badge>}
        {lates > 0 && !a.adverse && <Badge tone="warn">{lates} late month{lates === 1 ? "" : "s"}</Badge>}
        <BureauChips account={a} />
      </div>
      <span style={{ fontSize: 13 }}>{a.status}</span>
      <PaymentStrip account={a} />
    </Card>
  );
}

function AccountsTab({ credit }: { credit: CreditData }) {
  const { m } = useResponsive();
  const grid = { display: "grid", gridTemplateColumns: m("minmax(0, 1fr)", "minmax(0, 1fr) minmax(0, 1fr)"), gap: m("16px", "18px"), alignItems: "start" } as const;
  const open = credit.accounts.filter((a) => a.isOpen);
  const closed = credit.accounts.filter((a) => !a.isOpen);
  return (
    <>
      <SectionHeader title={`Open accounts (${open.length})`} subtitle="Matched across the bureaus you’ve loaded" />
      <div style={grid}>{open.map((a) => <AccountCard key={a.key} account={a} />)}</div>
      <Disclosure summary={`Closed accounts (${closed.length})`}>
        <div style={grid}>{closed.map((a) => <AccountCard key={a.key} account={a} />)}</div>
      </Disclosure>
    </>
  );
}

// ── Negative items ─────────────────────────────────────────────────

// ── The agent's written plan for a negative item ────────────────────

function PlanSection({ section }: { section: CreditPlaybookSection }) {
  const label = (text: string | null) => (text ? <b>{text}. </b> : null);
  let body: ReactNode;
  if (section.kind === "script") {
    body = section.items.map((item, i) => (
      <div key={i} style={{ borderLeft: "3px solid var(--accent)", padding: "4px 0 4px 12px", display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)" }}>{item.label ?? "Say"}</span>
        <span style={{ fontSize: 14, lineHeight: 1.5 }}>{item.text}</span>
      </div>
    ));
  } else if (section.kind === "numbers") {
    body = section.items.map((item, i) => (
      <div key={i} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 3fr)", gap: 12, padding: "8px 0", borderTop: i ? "1px solid var(--border)" : "none", fontSize: 13 }}>
        <span style={{ fontWeight: 600 }}>{item.label}</span>
        <span style={{ lineHeight: 1.5 }}>{item.text}</span>
      </div>
    ));
  } else if (section.kind === "text") {
    body = section.items.map((item, i) => <p key={i} style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>{label(item.label)}{item.text}</p>);
  } else {
    const ordered = section.kind === "steps";
    body = section.items.map((item, i) => (
      <div key={i} style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 14, lineHeight: 1.5 }}>
        <span style={{ color: "var(--muted)", flexShrink: 0, minWidth: 16, fontVariantNumeric: "tabular-nums" }}>{ordered ? `${i + 1}.` : "☐"}</span>
        <span>{label(item.label)}{item.text}</span>
      </div>
    ));
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <span style={{ fontSize: 12, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--muted)" }}>{section.heading}</span>
      {body}
    </div>
  );
}

function PlanBlock({ account: a }: { account: CreditAccount }) {
  const regenerate = useRegenerateCreditPlaybook();
  const p = a.playbook;
  if (!p) return null;
  const box: CSSProperties = { background: "var(--surface-2)", borderRadius: "var(--radius-md)", padding: 14, display: "flex", flexDirection: "column", gap: 14 };

  if (p.status === "generating") {
    return <div style={{ ...box, color: "var(--info)", fontSize: 13, fontWeight: 500 }} role="status">The agent is writing your plan for “{p.choice}”. This takes about a minute.</div>;
  }
  if (p.status === "failed" || !p.doc) {
    return (
      <div style={{ ...box, flexDirection: "row", alignItems: "center", justifyContent: "space-between", fontSize: 13 }}>
        <span style={{ color: "var(--neg)" }}>{p.error ?? "The plan could not be written."}</span>
        <Button size="sm" disabled={regenerate.isPending} onClick={() => regenerate.mutate(a.key)}>Try again</Button>
      </div>
    );
  }
  return (
    <div style={box}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
          <span style={{ fontSize: 14, fontWeight: 600 }}>Your plan: {p.choice}</span>
          <span style={{ fontSize: 14, lineHeight: 1.5 }}>{p.doc.summary}</span>
        </div>
        <Badge tone="accent">written {p.generatedAt}</Badge>
      </div>
      <Disclosure summary="Open the full plan">
        <div style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 6 }}>
          {p.doc.sections.map((section) => <PlanSection key={section.heading} section={section} />)}
          {p.doc.cautions.length > 0 && (
            <div style={{ border: "1px solid var(--warn)", borderRadius: "var(--radius-md)", padding: 12, display: "flex", flexDirection: "column", gap: 6, fontSize: 13, lineHeight: 1.5 }}>
              <span style={{ fontWeight: 600, color: "var(--warn)" }}>Keep in mind</span>
              {p.doc.cautions.map((c) => <span key={c}>• {c}</span>)}
            </div>
          )}
        </div>
      </Disclosure>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <Button size="sm" icon="download" onClick={() => window.open(creditPlaybookPrintUrl(a.key), "_blank", "noopener")}>Print or save as PDF</Button>
        <Button size="sm" variant="ghost" icon="refresh" disabled={regenerate.isPending} onClick={() => regenerate.mutate(a.key)}>Rewrite it</Button>
        <span style={{ ...muted, flex: 1, minWidth: 200 }}>Written by the agent from your reports and notes. General information, not legal advice; it can be wrong.</span>
      </div>
    </div>
  );
}

function NegativeCard({ account: a, credit }: { account: CreditAccount; credit: CreditData }) {
  const decide = useSetCreditDecision();
  const track = useAddCreditDispute();
  const [notes, setNotes] = useState(a.decision.notes);
  const bureaus = Object.keys(a.bureaus) as Bureau[];
  const isCollection = a.category === "collection";
  const open = (url: string) => window.open(url, "_blank", "noopener");
  const draft = (kind: "dispute" | "validation" | "goodwill", sentTo: string, bureau?: Bureau) => {
    open(creditLetterUrl(kind, a.key, bureau));
    track.mutate({ accountKey: a.key, creditor: a.creditor, sentTo, kind, reason: "", sentOn: null });
  };
  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
          <span style={{ fontSize: 15, fontWeight: 600 }}>{a.creditor}</span>
          <span style={muted}>{a.originalCreditor ? `For ${a.originalCreditor} · ` : ""}{a.category}{a.responsibility !== "individual" ? ` · ${a.responsibility}` : ""} · opened {fmtMonth(a.opened)}</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4, flexShrink: 0 }}>
          <span style={{ fontSize: 15, fontWeight: 600 }}>{money(a.balance)}</span>
          <Badge tone={a.balance > 0 ? "neg" : "warn"}>{a.adverseType ?? "negative"}</Badge>
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column" }}>
        {bureaus.map((b) => {
          const v = a.bureaus[b]!;
          return (
            <div key={b} style={{ display: "grid", gridTemplateColumns: "92px minmax(0, 1fr) auto", gap: 10, padding: "8px 0", borderTop: "1px solid var(--border)", fontSize: 13, alignItems: "start" }}>
              <span style={{ color: "var(--muted)" }}>{b}</span>
              <span style={{ overflowWrap: "anywhere" }}>{v.status}<span style={{ color: "var(--faint)" }}> · {money(v.balance)}</span></span>
              <span style={{ whiteSpace: "nowrap", color: "var(--muted)" }}>until {fmtMonth(v.removalDate)}</span>
            </div>
          );
        })}
      </div>

      {a.removalDate && (
        <span style={{ fontSize: 13 }}>
          Falls off your report in <b>{fmtMonth(a.removalDate)}</b> ({untilLabel(a.removalDate)}), whether or not it is paid. Paying it stops collection and looks better to lenders, but does not remove it early.
        </span>
      )}
      {a.differences.map((d) => (
        <span key={d} style={{ fontSize: 13, color: "var(--warn)", display: "flex", gap: 6, alignItems: "flex-start" }}>
          <span style={{ display: "flex", marginTop: 2 }}><Icon name="alert" size={14} /></span>{d}
        </span>
      ))}
      <PaymentStrip account={a} />

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", paddingTop: 10, borderTop: "1px solid var(--border)" }}>
        <Field label="Your plan">
          <Select value={a.decision.choice} disabled={decide.isPending} onChange={(e) => decide.mutate({ key: a.key, choice: e.target.value, notes })} style={{ width: "auto" }}>
            {credit.options.decisions.map((c) => <option key={c}>{c}</option>)}
          </Select>
        </Field>
        <div style={{ flex: 1, minWidth: 180 }}>
          <Field label="Notes">
            <TextInput value={notes} placeholder="Who you spoke to, what was offered…" onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== a.decision.notes && decide.mutate({ key: a.key, choice: a.decision.choice, notes })} />
          </Field>
        </div>
      </div>

      <PlanBlock account={a} />

      <Disclosure summary="Draft a letter">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {bureaus.map((b) => <Button key={b} size="sm" onClick={() => draft("dispute", b, b)}>Dispute with {b}</Button>)}
          {isCollection && <Button size="sm" onClick={() => draft("validation", a.creditor)}>Ask the collector to validate</Button>}
          {!isCollection && <Button size="sm" onClick={() => draft("goodwill", a.creditor)}>Goodwill request to {a.creditor}</Button>}
        </div>
        <div style={{ ...muted, marginTop: 8, lineHeight: 1.5 }}>
          Opens a draft to complete, print and mail yourself, and adds it to the Disputes tab as “drafted”. Dispute only what is actually wrong. A validation letter fits collections; a goodwill request fits a debt you’ve paid or brought current.
        </div>
      </Disclosure>
    </Card>
  );
}

function NegativeTab({ credit }: { credit: CreditData }) {
  const items = credit.accounts.filter((a) => a.adverse).sort((x, y) => (x.removalDate ?? "9999").localeCompare(y.removalDate ?? "9999"));
  if (!items.length) return <Card><EmptyState icon="check" title="No negative items" body="Nothing adverse on the reports you’ve loaded." /></Card>;
  return (
    <>
      <span style={{ ...muted, lineHeight: 1.5 }}>
        Soonest to drop off first. Negative items stay about seven years from the first missed payment. The plan you record is yours to choose; this page tracks it and drafts letters, and does not contact anyone.
        Before paying an old debt, ask a consumer attorney or a nonprofit credit counselor how it affects the time limit for being sued.
      </span>
      {items.map((a) => <NegativeCard key={a.key} account={a} credit={credit} />)}
    </>
  );
}

// ── Inquiries, disputes, changes ───────────────────────────────────

function InquiriesTab({ credit }: { credit: CreditData }) {
  return (
    <Card>
      <SectionHeader title="Hard inquiries" subtitle="From applying for credit. They count for about a year and drop off after two" icon="search" />
      {credit.inquiries.length === 0 && <EmptyState title="No hard inquiries" icon="check" />}
      <div>
        {credit.inquiries.map((q, i) => (
          <ListRow
            key={`${q.name}${q.date}`}
            title={q.name}
            subtitle={`${fmtDate(q.date)} · ${q.bureaus.join(", ")}`}
            trailing={<Badge tone={monthsUntil(q.dropsOff.slice(0, 7)) <= 0 ? "pos" : "neutral"}>drops off {fmtMonth(q.dropsOff.slice(0, 7))}</Badge>}
            divider={i < credit.inquiries.length - 1}
          />
        ))}
      </div>
      <span style={{ ...muted, lineHeight: 1.5 }}>Checks by you, by apps like Credit Karma, and by lenders reviewing an existing account are soft inquiries. They don’t affect your score and aren’t listed here.</span>
    </Card>
  );
}

function DisputeRow({ dispute: d, credit, divider }: { dispute: CreditDispute; credit: CreditData; divider: boolean }) {
  const update = useUpdateCreditDispute();
  const remove = useDeleteCreditDispute();
  const [outcome, setOutcome] = useState(d.outcome);
  const waiting = d.status === "sent" && d.answerDue;
  const overdue = waiting && daysUntil(d.answerDue!) < 0;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "12px 0", borderTop: divider ? "1px solid var(--border)" : "none" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
          <span style={{ fontSize: 14, fontWeight: 600 }}>{d.creditor}</span>
          <span style={muted}>{d.kind} letter to {d.sentTo}{d.sentOn ? ` · sent ${fmtDate(d.sentOn)}` : ""}</span>
        </div>
        {waiting ? <Badge tone={overdue ? "neg" : "info"}>{overdue ? `answer overdue ${-daysUntil(d.answerDue!)} days` : `answer due in ${daysUntil(d.answerDue!)} days`}</Badge> : <Badge tone={d.status.includes("corrected") ? "pos" : "neutral"}>{d.status}</Badge>}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <Select value={d.status} onChange={(e) => update.mutate({ id: d.id, status: e.target.value })} style={{ width: "auto", height: 36 }} aria-label="Status">
          {credit.options.dispute_statuses.map((s) => <option key={s}>{s}</option>)}
        </Select>
        <TextInput type="date" value={d.sentOn ?? ""} onChange={(e) => e.target.value && update.mutate({ id: d.id, sentOn: e.target.value })} style={{ width: 160, height: 36 }} aria-label="Date sent" />
        <TextInput value={outcome} placeholder="Outcome or notes" onChange={(e) => setOutcome(e.target.value)} onBlur={() => outcome !== d.outcome && update.mutate({ id: d.id, outcome })} style={{ flex: 1, minWidth: 160, height: 36 }} />
        <Button size="sm" variant="ghost" icon="trash" aria-label="Remove" onClick={() => remove.mutate(d.id)} />
      </div>
    </div>
  );
}

function DisputesTab({ credit, go }: { credit: CreditData; go: (t: TabId) => void }) {
  return (
    <Card>
      <SectionHeader title="Disputes and letters" subtitle="Set the date you mailed a letter and the 30-day answer date is tracked" icon="send" />
      {credit.disputes.length === 0 ? (
        <EmptyState icon="send" title="No letters yet" body="Draft one from a negative item. Nothing is ever sent from this app." action={<LinkButton onClick={() => go("negative")}>Go to negative items</LinkButton>} />
      ) : (
        <div>{[...credit.disputes].reverse().map((d, i) => <DisputeRow key={d.id} dispute={d} credit={credit} divider={i > 0} />)}</div>
      )}
    </Card>
  );
}

function ChangesTab({ credit }: { credit: CreditData }) {
  if (!credit.changes.length) {
    return (
      <Card>
        <EmptyState icon="refresh" title="Nothing to compare yet" body="Upload a newer report from a bureau you’ve already loaded and this tab lists what changed: new accounts, inquiries, addresses, balances and status." />
      </Card>
    );
  }
  return (
    <>
      {credit.changes.map((c) => (
        <Card key={c.bureau}>
          <SectionHeader title={c.bureau} subtitle={`${fmtDate(c.from)} → ${fmtDate(c.to)}`} icon="refresh" />
          {c.notes.length === 0 && <span style={{ fontSize: 13, color: "var(--muted)" }}>No changes.</span>}
          <div>
            {c.notes.map((n, i) => (
              <ListRow key={i} title={<span style={{ fontWeight: 400 }}>{n.text}</span>} trailing={<Badge tone={n.type.startsWith("new") ? "warn" : "neutral"}>{n.type}</Badge>} divider={i < c.notes.length - 1} minHeight={44} />
            ))}
          </div>
        </Card>
      ))}
    </>
  );
}

// ── Main Page ──────────────────────────────────────────────────────

export default function Credit() {
  const { data: credit, isLoading, isError } = useCredit();
  const { isMobile, m } = useResponsive();
  const [params, setParams] = useSearchParams();

  if (isLoading || isError || !credit) {
    return (
      <Page>
        <PageHeader title="Credit" subtitle="Your reports, scores and what to do about them" />
        <Card><EmptyState icon="gauge" title={isLoading ? "Loading credit…" : "Couldn’t load your credit records"} /></Card>
      </Page>
    );
  }

  const requested = params.get("tab") as TabId | null;
  const tab: TabId = requested && TAB_IDS.includes(requested) ? requested : "overview";
  const go = (next: TabId) => setParams(next === "overview" ? {} : { tab: next }, { replace: true });
  const s = credit.summary;
  const latest = credit.scores[credit.scores.length - 1];
  const previous = credit.scores[credit.scores.length - 2];
  const delta = latest && previous ? latest.value - previous.value : null;
  const reading = credit.uploads.some((u) => u.status === "queued" || u.status === "reading");
  const loaded = credit.reports.filter((r) => r.latest);
  const statSize = isMobile ? "md" : "lg";

  return (
    <Page>
      <PageHeader
        title="Credit"
        subtitle={loaded.length ? `From ${loaded.map((r) => `${r.bureau} (${fmtDate(r.date)})`).join(" and ")}` : "Your reports, scores and what to do about them"}
      />

      {reading && (
        <div role="status" style={{ padding: "12px 14px", borderRadius: "var(--radius-md)", background: "var(--info-soft)", color: "var(--info)", fontSize: 13, fontWeight: 500 }}>
          The agent is reading a report. This takes a few minutes; the page updates by itself.
        </div>
      )}

      {credit.reports.length === 0 && !reading ? (
        <ReportsCard credit={credit} />
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: m("repeat(2, minmax(0, 1fr))", "repeat(4, minmax(0, 1fr))"), gap: m("10px", "14px") }}>
            <Card>
              <Stat
                size={statSize}
                label="Latest score"
                value={latest ? latest.value : "—"}
                sub={latest ? `${latest.source ?? "Score"} · ${fmtDate(latest.date)}${delta ? ` · ${delta > 0 ? "+" : ""}${delta}` : ""}` : "Add one on the Overview tab"}
              />
            </Card>
            <Card>
              <Stat
                size={statSize}
                label="Card utilization"
                value={s.utilization_own ? pct(s.utilization_own.ratio) : "—"}
                tone={s.utilization_own ? utilTone(s.utilization_own.ratio) : undefined}
                sub={s.utilization_own ? `${money(s.utilization_own.balance)} of ${money(s.utilization_own.limit)}, your own cards` : "No open card in your name"}
              />
            </Card>
            <Card><Stat size={statSize} label="Negative items" value={s.negative_count} tone={s.negative_count ? "neg" : "pos"} sub={`${money(s.negative_balance)} still owed on them`} /></Card>
            <Card><Stat size={statSize} label="Hard inquiries" value={s.hard_inquiries_12m} sub="In the last 12 months" /></Card>
          </div>

          <Tabs<TabId>
            value={tab}
            onChange={go}
            options={[
              { value: "overview", label: "Overview" },
              { value: "accounts", label: `Accounts (${credit.accounts.length})` },
              { value: "negative", label: `Negative items (${s.negative_count})` },
              { value: "inquiries", label: "Inquiries" },
              { value: "disputes", label: credit.disputes.length ? `Disputes (${credit.disputes.length})` : "Disputes" },
              { value: "changes", label: "Changes" },
            ]}
          />

          {tab === "overview" && <Overview credit={credit} go={go} />}
          {tab === "accounts" && <AccountsTab credit={credit} />}
          {tab === "negative" && <NegativeTab credit={credit} />}
          {tab === "inquiries" && <InquiriesTab credit={credit} />}
          {tab === "disputes" && <DisputesTab credit={credit} go={go} />}
          {tab === "changes" && <ChangesTab credit={credit} />}
        </>
      )}

      <span style={{ ...muted, lineHeight: 1.5 }}>
        This page organizes what your credit reports say. It is not legal or financial advice, does not compute a score, and never contacts a bureau, creditor or collector.
        Accounts are matched across bureaus by opening date, type and amounts, so check a match that looks wrong against the report itself.
      </span>
    </Page>
  );
}
