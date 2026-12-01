import { useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import {
  useCompanyRegister,
  useToggleCompanyItem,
  useUploadCompanyDocuments,
  useAssignCompanyUpload,
} from "../hooks/useCompanies";
import {
  companyDocumentUrl,
  filingPacketPrintUrl,
  type FilingPacket,
  type CompanyAction,
  type CompanyDeadline,
  type CompanyEntity,
  type CompanyRegister,
  type CompanyStanding,
  type CompanyUpload,
} from "../services/api";
import { useResponsive } from "../hooks/useIsMobile";
import { Page, PageHeader, Card, SectionHeader, Stat, Badge, Button, Select, EmptyState, ListRow, LinkButton, Tabs, type Tone } from "../components/ui";
import { Icon } from "../components/icons";
import { Checkbox, Disclosure } from "../components/records";

// ── Helpers ────────────────────────────────────────────────────────

const SEVERITY_ORDER = { urgent: 0, high: 1, medium: 2, low: 3 } as const;
const SEVERITY_TONE: Record<CompanyAction["severity"], Tone> = { urgent: "neg", high: "warn", medium: "info", low: "neutral" };
const STANDING: Record<CompanyStanding, { label: string; tone: Tone }> = {
  good: { label: "Good standing", tone: "pos" },
  bad: { label: "Not in good standing", tone: "neg" },
  unknown: { label: "Unknown", tone: "neutral" },
};

const noon = (iso: string) => new Date(`${iso}T12:00:00`);
const fmtDate = (iso: string) => noon(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
function daysUntil(iso: string): number {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  return Math.round((noon(iso).getTime() - today.getTime()) / 86_400_000);
}
const isDone = (d: CompanyDeadline) => d.status.startsWith("done");
const safeUrl = (url: string) => (url.startsWith("https://") ? url : undefined);

const muted: CSSProperties = { fontSize: 12, color: "var(--muted)" };
const linkStyle: CSSProperties = { color: "var(--accent)", fontSize: 13, overflowWrap: "anywhere" };

function entityName(reg: CompanyRegister, id: string): string {
  if (id === "owner") return `${reg.owner} (personal)`;
  if (id === "all") return "All companies";
  return reg.entities.find((e) => e.id === id)?.name ?? id;
}

// ── Upload ─────────────────────────────────────────────────────────

function UploadCard({ reg }: { reg: CompanyRegister }) {
  const upload = useUploadCompanyDocuments();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const send = (files: FileList | null) => {
    if (files && files.length) upload.mutate(Array.from(files));
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    send(e.dataTransfer.files);
  };

  return (
    <Card>
      <SectionHeader title="Add documents" subtitle="The agent reads each one, files it under the right company and ticks the matching record" icon="upload" />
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
        <span style={{ color: "var(--accent)", fontWeight: 600 }}>Drop documents here</span> or click to choose
        <div style={{ ...muted, marginTop: 4 }}>{upload.isPending ? "Uploading…" : "PDF or photo, up to 25 MB"}</div>
      </div>
      {upload.isError && <div style={{ fontSize: 13, color: "var(--neg)" }}>Upload failed. Check that the file is under 25 MB and try again.</div>}
      {reg.uploads.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column" }}>
          {reg.uploads.map((u, i) => <UploadRow key={u.id} upload={u} reg={reg} divider={i > 0} />)}
        </div>
      )}
    </Card>
  );
}

function UploadRow({ upload: u, reg, divider }: { upload: CompanyUpload; reg: CompanyRegister; divider: boolean }) {
  const assign = useAssignCompanyUpload();
  const [entityId, setEntityId] = useState(u.suggestedEntity ?? reg.entities[0]?.id ?? "");
  const [label, setLabel] = useState("");
  const entity = reg.entities.find((e) => e.id === entityId);
  const filedUnder = reg.entities.find((e) => e.id === u.entityId)?.name;
  const tone: Tone = u.status === "filed" ? "pos" : u.status === "needs review" ? "warn" : "neutral";

  return (
    <div style={{ display: "flex", gap: 12, alignItems: "flex-start", padding: "12px 0", borderTop: divider ? "1px solid var(--border)" : "none" }}>
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4, fontSize: 14 }}>
        <a href={companyDocumentUrl(u.path)} target="_blank" rel="noopener noreferrer" style={{ ...linkStyle, fontSize: 14, fontWeight: 600 }}>
          {u.path.split("/").pop()}
        </a>
        {u.status === "queued" && <span style={muted}>Waiting to be read…</span>}
        {u.status === "reading" && <span style={muted}>The agent is reading this document (about a minute)…</span>}
        {u.summary && <span>{u.summary}</span>}
        {u.status === "filed" && (
          <span style={muted}>
            Filed under {filedUnder}
            {u.ticked ? ` · ticked “${u.ticked}”` : " · no record ticked"}
            {u.filedBy ? " · by you" : ""}
          </span>
        )}
        {u.concerns && <span style={{ fontSize: 13, color: "var(--warn)" }}>Check: {u.concerns}</span>}
        {u.facts && u.facts.length > 0 && (
          <Disclosure summary="What the agent read">
            <FactTable rows={u.facts.map(([k, v]) => [k, v, ""])} />
          </Disclosure>
        )}
        {u.status === "needs review" && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
            <Select value={entityId} onChange={(e) => { setEntityId(e.target.value); setLabel(""); }} style={{ width: "auto", height: 36 }} aria-label="Company">
              {reg.entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </Select>
            <Select value={label} onChange={(e) => setLabel(e.target.value)} style={{ width: "auto", maxWidth: "100%", height: 36 }} aria-label="Record">
              <option value="">Just file it (tick nothing)</option>
              {entity?.documents.map(([t, onFile]) => <option key={t} value={t}>{t}{onFile ? " (already on file)" : ""}</option>)}
            </Select>
            <Button size="sm" variant="primary" disabled={assign.isPending || !entityId} onClick={() => assign.mutate({ id: u.id, entityId, label })}>
              File it
            </Button>
          </div>
        )}
      </div>
      <Badge tone={tone}>{u.status}</Badge>
    </div>
  );
}

// ── Sections ───────────────────────────────────────────────────────

function ActionCard({ action: a, reg }: { action: CompanyAction; reg: CompanyRegister }) {
  const toggle = useToggleCompanyItem();
  return (
    <Card style={{ opacity: a.done ? 0.55 : 1 }}>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
        <Checkbox checked={a.done} onChange={() => toggle.mutate({ kind: "actions", id: a.id })} label={`Mark done: ${a.title}`} />
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
              <span style={{ fontSize: 15, fontWeight: 600, textDecoration: a.done ? "line-through" : "none" }}>{a.title}</span>
              <span style={muted}>{entityName(reg, a.entity)}</span>
            </div>
            <Badge tone={a.done ? "pos" : SEVERITY_TONE[a.severity]}>{a.done ? `done ${a.doneOn ?? ""}` : a.severity}</Badge>
          </div>
          <span style={{ fontSize: 14, lineHeight: 1.5 }}>{a.why}</span>
          <Disclosure summary="Steps" defaultOpen={a.severity === "urgent" && !a.done}>
            <ol style={{ margin: 0, paddingLeft: 20, fontSize: 14, lineHeight: 1.5, display: "flex", flexDirection: "column", gap: 4, listStyle: "decimal" }}>
              {a.steps.map((s) => <li key={s}>{s}</li>)}
            </ol>
            {a.verified && <div style={{ ...muted, marginTop: 8 }}>{a.verified}</div>}
            {a.links.length > 0 && (
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 6 }}>
                {a.links.map(([text, url]) => <a key={url} href={safeUrl(url)} target="_blank" rel="noopener noreferrer" style={linkStyle}>{text}</a>)}
              </div>
            )}
          </Disclosure>
        </div>
      </div>
    </Card>
  );
}

function OwnershipTree({ reg }: { reg: CompanyRegister }) {
  const node = (e: CompanyEntity, level: number): ReactNode => (
    <div key={e.id} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ marginLeft: level * 24, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "8px 12px", background: "var(--surface-2)", borderRadius: "var(--radius-md)", width: "fit-content", maxWidth: "100%" }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>{e.name}</span>
        <span style={muted}>{e.state} · {e.role}</span>
        <Badge tone={STANDING[e.standing].tone}>{STANDING[e.standing].label}</Badge>
      </div>
      {reg.entities.filter((c) => c.parent === e.id).map((c) => node(c, level + 1))}
    </div>
  );
  return (
    <Card>
      <SectionHeader title="Ownership" subtitle="Who owns what, per the records on file" icon="link" />
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", background: "var(--surface-2)", borderRadius: "var(--radius-md)", width: "fit-content" }}>
          <span style={{ fontSize: 14, fontWeight: 600 }}>{reg.owner}</span>
          <span style={muted}>owner</span>
        </div>
        {reg.entities.filter((e) => e.parent === "owner").map((e) => node(e, 1))}
      </div>
    </Card>
  );
}

function DeadlinesCard({ reg }: { reg: CompanyRegister }) {
  const toggle = useToggleCompanyItem();
  const rows = [...reg.deadlines].sort((a, b) => a.due.localeCompare(b.due));
  return (
    <Card>
      <SectionHeader title="Deadlines" subtitle="Filings and tax dates across all companies" icon="calendar" />
      {rows.length === 0 && <EmptyState title="No deadlines tracked" icon="calendar" />}
      <div style={{ display: "flex", flexDirection: "column" }}>
        {rows.map((d, i) => {
          const n = daysUntil(d.due);
          const done = isDone(d);
          const tone: Tone = done ? "pos" : n < 0 ? "neg" : n <= 30 ? "warn" : "neutral";
          const label = done ? "done" : n < 0 ? `overdue ${-n} days` : n <= 90 ? `in ${n} days` : "open";
          return (
            <div key={d.id} style={{ display: "flex", gap: 12, alignItems: "flex-start", padding: "12px 0", borderTop: i > 0 ? "1px solid var(--border)" : "none", opacity: done ? 0.55 : 1 }}>
              <Checkbox checked={done} onChange={() => toggle.mutate({ kind: "deadlines", id: d.id })} label={`Mark done: ${d.what}`} />
              <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={{ fontSize: 14, fontWeight: 500 }}>{d.what}</span>
                <span style={muted}>{entityName(reg, d.entity)} · {d.amount}</span>
                {d.verified && <span style={{ ...muted, color: "var(--faint)" }}>{d.verified}</span>}
              </div>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4, flexShrink: 0 }}>
                <span style={{ fontSize: 14, fontWeight: 600, whiteSpace: "nowrap" }}>{fmtDate(d.due)}</span>
                <Badge tone={tone}>{label}</Badge>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function FactTable({ rows }: { rows: [string, string, string][] }) {
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      {rows.map(([k, v, source]) => (
        <div key={k} style={{ display: "grid", gridTemplateColumns: "minmax(0, 2fr) minmax(0, 3fr)", gap: 12, padding: "8px 0", borderTop: "1px solid var(--border)", fontSize: 13 }}>
          <span style={{ color: "var(--muted)" }}>{k}</span>
          <span style={{ display: "flex", flexDirection: "column", gap: 2, overflowWrap: "anywhere" }}>
            {v}
            {source && <span style={{ fontSize: 12, color: "var(--faint)" }}>{source}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

function CompanyCard({ entity: e, files }: { entity: CompanyEntity; files: string[] }) {
  const onFile = e.documents.filter(([, ok]) => ok).length;
  const source = safeUrl(e.standingSource);
  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
          <span style={{ fontSize: 16, fontWeight: 600 }}>{e.name}</span>
          <span style={muted}>{e.role} · {e.state}</span>
        </div>
        <Badge tone={STANDING[e.standing].tone}>{STANDING[e.standing].label}</Badge>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ fontSize: 14 }}>{e.standingLabel}</span>
        <span style={muted}>
          Checked {fmtDate(e.standingChecked)}
          {source && <> · <a href={source} target="_blank" rel="noopener noreferrer" style={{ ...linkStyle, fontSize: 12 }}>official record</a></>}
        </span>
      </div>
      <FactTable rows={e.facts} />
      <Disclosure summary={`Records (${onFile} of ${e.documents.length} on file)`}>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
          {e.documents.map(([label, ok]) => (
            <span key={label} style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
              <span style={{ color: ok ? "var(--pos)" : "var(--neg)", display: "flex", marginTop: 2 }}><Icon name={ok ? "check" : "close"} size={14} strokeWidth={2.6} /></span>
              {label}
            </span>
          ))}
          {files.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 6, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
              {files.map((f) => <a key={f} href={companyDocumentUrl(`${e.id}/${f}`)} target="_blank" rel="noopener noreferrer" style={linkStyle}>{f}</a>)}
            </div>
          )}
        </div>
      </Disclosure>
    </Card>
  );
}

// ── Tabs ───────────────────────────────────────────────────────────

type TabId = "overview" | "todo" | "deadlines" | "filings" | "companies" | "documents";
const TAB_IDS: TabId[] = ["overview", "todo", "deadlines", "filings", "companies", "documents"];

function deadlineBadge(d: CompanyDeadline): { tone: Tone; label: string } {
  const n = daysUntil(d.due);
  if (isDone(d)) return { tone: "pos", label: "done" };
  if (n < 0) return { tone: "neg", label: `overdue ${-n} days` };
  if (n <= 90) return { tone: n <= 30 ? "warn" : "neutral", label: `in ${n} days` };
  return { tone: "neutral", label: "open" };
}

/** The short version: what to do next, what is due next, and how each company stands. */
function Overview({ reg, actions, go }: { reg: CompanyRegister; actions: CompanyAction[]; go: (tab: TabId) => void }) {
  const { m } = useResponsive();
  const open = actions.filter((a) => !a.done);
  const upcoming = reg.deadlines.filter((d) => !isDone(d)).sort((a, b) => a.due.localeCompare(b.due));
  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: m("minmax(0, 1fr)", "minmax(0, 3fr) minmax(0, 2fr)"), gap: m("16px", "18px"), alignItems: "start" }}>
        <Card>
          <SectionHeader title="Do next" subtitle="Your most urgent open items" icon="alert" action={<LinkButton onClick={() => go("todo")}>All {open.length} items</LinkButton>} />
          {open.length === 0 && <EmptyState title="Nothing open" icon="check" />}
          <div>
            {open.slice(0, 4).map((a, i, list) => (
              <ListRow
                key={a.id}
                title={a.title}
                subtitle={entityName(reg, a.entity)}
                trailing={<Badge tone={SEVERITY_TONE[a.severity]}>{a.severity}</Badge>}
                onClick={() => go("todo")}
                divider={i < list.length - 1}
              />
            ))}
          </div>
        </Card>
        <Card>
          <SectionHeader title="Due next" subtitle="Filings and tax dates" icon="calendar" action={<LinkButton onClick={() => go("deadlines")}>All deadlines</LinkButton>} />
          {upcoming.length === 0 && <EmptyState title="Nothing due" icon="check" />}
          <div>
            {upcoming.slice(0, 4).map((d, i, list) => {
              const b = deadlineBadge(d);
              return (
                <ListRow
                  key={d.id}
                  title={fmtDate(d.due)}
                  subtitle={`${entityName(reg, d.entity)} · ${d.what}`}
                  trailing={<Badge tone={b.tone}>{b.label}</Badge>}
                  onClick={() => go("deadlines")}
                  divider={i < list.length - 1}
                />
              );
            })}
          </div>
        </Card>
      </div>
      <Card>
        <SectionHeader title="Your companies" subtitle="Standing per the state's own records" icon="building" action={<LinkButton onClick={() => go("companies")}>Details</LinkButton>} />
        <div>
          {reg.entities.map((e, i) => (
            <ListRow
              key={e.id}
              title={e.name}
              subtitle={`${e.state} · ${e.role} · ${e.documents.filter(([, ok]) => ok).length} of ${e.documents.length} records on file`}
              trailing={<Badge tone={STANDING[e.standing].tone}>{STANDING[e.standing].label}</Badge>}
              onClick={() => go("companies")}
              divider={i < reg.entities.length - 1}
            />
          ))}
        </div>
      </Card>
    </>
  );
}

function TodoTab({ reg, actions }: { reg: CompanyRegister; actions: CompanyAction[] }) {
  const open = actions.filter((a) => !a.done);
  const done = actions.filter((a) => a.done);
  return (
    <>
      <span style={muted}>Most urgent first. Ticking a box records what you reported; the agent confirms it against state records on its next check.</span>
      {open.length === 0 && <Card><EmptyState title="Nothing open" body="Every action item is ticked." icon="check" /></Card>}
      {open.map((a) => <ActionCard key={a.id} action={a} reg={reg} />)}
      {done.length > 0 && (
        <Disclosure summary={`Completed (${done.length})`}>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {done.map((a) => <ActionCard key={a.id} action={a} reg={reg} />)}
          </div>
        </Disclosure>
      )}
    </>
  );
}

function FileLinks({ folder, files }: { folder: string; files: string[] }) {
  if (files.length === 0) return <span style={muted}>No documents on file.</span>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {files.map((f) => <a key={f} href={companyDocumentUrl(`${folder}/${f}`)} target="_blank" rel="noopener noreferrer" style={linkStyle}>{f}</a>)}
    </div>
  );
}

function DocumentsTab({ reg }: { reg: CompanyRegister }) {
  const { m } = useResponsive();
  const archived = reg.archived ?? [];
  return (
    <>
      <UploadCard reg={reg} />
      <div style={{ display: "grid", gridTemplateColumns: m("minmax(0, 1fr)", "minmax(0, 1fr) minmax(0, 1fr)"), gap: m("16px", "18px"), alignItems: "start" }}>
        {reg.entities.map((e) => {
          const missing = e.documents.filter(([, ok]) => !ok);
          return (
            <Card key={e.id}>
              <SectionHeader title={e.name} subtitle={`${e.documents.length - missing.length} of ${e.documents.length} records on file`} />
              <FileLinks folder={e.id} files={reg.files[e.id] ?? []} />
              {missing.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13, paddingTop: 10, borderTop: "1px solid var(--border)" }}>
                  <span style={{ ...muted, fontWeight: 600 }}>Still missing</span>
                  {missing.map(([label]) => (
                    <span key={label} style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                      <span style={{ color: "var(--neg)", display: "flex", marginTop: 2 }}><Icon name="close" size={14} strokeWidth={2.6} /></span>
                      {label}
                    </span>
                  ))}
                </div>
              )}
            </Card>
          );
        })}
      </div>
      {archived.length > 0 && (
        <Card>
          <SectionHeader title="Closed-out companies" subtitle="No longer tracked or checked. Records kept in case a notice arrives" />
          {archived.map((e) => (
            <Disclosure key={e.id} summary={`${e.name} (${e.state}) · ${e.standingLabel}`}>
              <FileLinks folder={e.id} files={reg.files[e.id] ?? []} />
            </Disclosure>
          ))}
        </Card>
      )}
    </>
  );
}

// ── Filings ────────────────────────────────────────────────────────

function PacketCard({ packet: p, reg }: { packet: FilingPacket; reg: CompanyRegister }) {
  const blockers = p.blockers ?? [];
  const url = safeUrl(p.url);
  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
          <span style={{ fontSize: 15, fontWeight: 600 }}>{p.title}</span>
          <span style={muted}>{entityName(reg, p.entity)} · {p.agency} · {p.form}</span>
        </div>
        <Badge tone={blockers.length ? "warn" : "pos"}>{blockers.length ? "needs info" : "ready to file"}</Badge>
      </div>
      {blockers.length > 0 && (
        <div style={{ padding: "10px 12px", borderRadius: "var(--radius-md)", background: "var(--warn-soft)", color: "var(--warn)", fontSize: 13, display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ fontWeight: 600 }}>Before this can be filed</span>
          {blockers.map((b) => <span key={b}>• {b}</span>)}
        </div>
      )}
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 13 }}>
        <span><span style={{ color: "var(--muted)" }}>Fee:</span> {p.fee}</span>
        {url && <a href={url} target="_blank" rel="noopener noreferrer" style={linkStyle}>Where to file</a>}
      </div>
      <Disclosure summary={`Values to enter (${p.fields.length}) and steps`}>
        <FactTable rows={p.fields} />
        {p.attachments && p.attachments.length > 0 && (
          <div style={{ fontSize: 13, marginTop: 10 }}>
            <span style={{ ...muted, fontWeight: 600 }}>Attach</span>
            {p.attachments.map((a) => <div key={a}>• {a}</div>)}
          </div>
        )}
        <ol style={{ margin: "10px 0 0", paddingLeft: 20, fontSize: 14, lineHeight: 1.5, display: "flex", flexDirection: "column", gap: 4, listStyle: "decimal" }}>
          {p.steps.map((step) => <li key={step}>{step}</li>)}
        </ol>
        {p.verified && <div style={{ ...muted, marginTop: 8 }}>{p.verified}</div>}
      </Disclosure>
      <div>
        <Button size="sm" icon="download" onClick={() => window.open(filingPacketPrintUrl(p.id), "_blank", "noopener")}>Print or save as PDF</Button>
      </div>
    </Card>
  );
}

function FilingsTab({ reg }: { reg: CompanyRegister }) {
  const packets = reg.packets ?? [];
  return (
    <>
      <span style={muted}>
        Each packet is a worksheet the agent prepared from your records: where to file, the fee, and the exact values to enter. You review it and file it yourself; nothing here submits anything.
      </span>
      {packets.length === 0 && <Card><EmptyState title="No filings prepared" body="The agent adds a packet here when a filing is coming up." icon="bill" /></Card>}
      {packets.map((p) => <PacketCard key={p.id} packet={p} reg={reg} />)}
    </>
  );
}

// ── Main Page ──────────────────────────────────────────────────────

export default function Companies() {
  const { data: reg, isLoading, isError } = useCompanyRegister();
  const { isMobile, m } = useResponsive();
  const [params, setParams] = useSearchParams();
  // Business taxes moved to the Taxes page; keep old links working.
  if (params.get("tab") === "taxes") return <Navigate to="/taxes?tab=business" replace />;

  if (isLoading || isError || !reg) {
    return (
      <Page>
        <PageHeader title="Companies" subtitle="Standing, filings and records for your LLCs" />
        <Card>
          <EmptyState
            icon="building"
            title={isLoading ? "Loading companies…" : "Couldn’t load the company register"}
            body={isLoading ? undefined : "The backend could not read llc/data/register.json."}
          />
        </Card>
      </Page>
    );
  }

  const notGood = reg.entities.filter((e) => e.standing !== "good").length;
  const overdue = reg.deadlines.filter((d) => !isDone(d) && daysUntil(d.due) < 0).length;
  const openActions = reg.actions.filter((a) => !a.done).length;
  const next = reg.deadlines.filter((d) => !isDone(d) && daysUntil(d.due) >= 0).sort((a, b) => a.due.localeCompare(b.due))[0];
  const actions = [...reg.actions].sort((a, b) => Number(a.done) - Number(b.done) || SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const statSize = isMobile ? "md" : "lg";

  const requested = params.get("tab") as TabId | null;
  const tab: TabId = requested && TAB_IDS.includes(requested) ? requested : "overview";
  const go = (next: TabId) => setParams(next === "overview" ? {} : { tab: next }, { replace: true });
  const waiting = reg.uploads.filter((u) => u.status !== "filed").length;
  const twoCol = { display: "grid", gridTemplateColumns: m("minmax(0, 1fr)", "minmax(0, 1fr) minmax(0, 1fr)"), gap: m("16px", "18px"), alignItems: "start" } as const;

  return (
    <Page>
      <PageHeader title="Companies" subtitle={`Standing, filings and records for your LLCs · state records last checked ${fmtDate(reg.lastChecked)}`} />

      <div style={{ display: "grid", gridTemplateColumns: m("repeat(2, minmax(0, 1fr))", "repeat(4, minmax(0, 1fr))"), gap: m("10px", "14px") }}>
        <Card><Stat size={statSize} label="Not in good standing" value={notGood} tone={notGood ? "neg" : "pos"} sub={`of ${reg.entities.length} companies`} /></Card>
        <Card><Stat size={statSize} label="Overdue filings" value={overdue} tone={overdue ? "neg" : "pos"} sub="Past their due date" /></Card>
        <Card><Stat size={statSize} label="Open action items" value={openActions} sub="Things you need to do" /></Card>
        <Card><Stat size={statSize} label="Next deadline" value={next ? `${daysUntil(next.due)} days` : "—"} sub={next ? fmtDate(next.due) : "Nothing upcoming"} /></Card>
      </div>

      <Tabs<TabId>
        value={tab}
        onChange={go}
        options={[
          { value: "overview", label: "Overview" },
          { value: "todo", label: `To do (${openActions})` },
          { value: "deadlines", label: "Deadlines" },
          { value: "filings", label: reg.packets?.length ? `Filings (${reg.packets.length})` : "Filings" },
          { value: "companies", label: "Companies" },
          { value: "documents", label: waiting ? `Documents (${waiting})` : "Documents" },
        ]}
      />

      {tab === "overview" && <Overview reg={reg} actions={actions} go={go} />}
      {tab === "todo" && <TodoTab reg={reg} actions={actions} />}
      {tab === "deadlines" && <DeadlinesCard reg={reg} />}
      {tab === "filings" && <FilingsTab reg={reg} />}
      {tab === "companies" && (
        <>
          <OwnershipTree reg={reg} />
          <div style={twoCol}>
            {reg.entities.map((e) => <CompanyCard key={e.id} entity={e} files={reg.files[e.id] ?? []} />)}
          </div>
        </>
      )}
      {tab === "documents" && <DocumentsTab reg={reg} />}

      <span style={{ ...muted, lineHeight: 1.5 }}>
        This page tracks records and deadlines. It is not legal or tax advice, and the agent is not an attorney, CPA or registered agent.
        Items marked “to confirm” have not been checked against an official source.
      </span>
    </Page>
  );
}
