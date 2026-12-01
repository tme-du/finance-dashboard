// Business side of the Taxes page: profit per company, how much to set aside,
// estimated-payment dates and which bank accounts belong to which company.
import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import { useCompanyRegister, useCompanyTaxes, useSetCompanyTaxRate, useSetAccountCompany } from "../hooks/useCompanies";
import { fmtCurrency } from "../lib/format";
import { useResponsive } from "../hooks/useIsMobile";
import { Card, SectionHeader, Stat, Badge, Select, EmptyState, ListRow } from "./ui";

const muted: CSSProperties = { fontSize: 12, color: "var(--muted)" };
const linkStyle: CSSProperties = { color: "var(--accent)", fontSize: 13, overflowWrap: "anywhere" };
const noon = (iso: string) => new Date(`${iso}T12:00:00`);
const fmtDate = (iso: string) => noon(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
function daysUntil(iso: string): number {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  return Math.round((noon(iso).getTime() - today.getTime()) / 86_400_000);
}

const SOURCE_LABEL = { bank: "From tagged bank accounts", homewick: "From Homewick's own records", none: "No figures yet" } as const;

export default function BusinessTaxes() {
  const { data: reg } = useCompanyRegister();
  const { data: t, isLoading, isError } = useCompanyTaxes();
  const setRate = useSetCompanyTaxRate();
  const setCompany = useSetAccountCompany();
  const { m } = useResponsive();

  if (isLoading || isError || !t || !reg) {
    return <Card><EmptyState icon="bill" title={isLoading ? "Working out the estimate…" : "Couldn’t load the tax estimate"} /></Card>;
  }
  const allAccounts = [...t.companies.flatMap((c) => c.accounts), ...t.unassigned.accounts];
  const rows = [...t.companies, ...(t.unassigned.accounts.length ? [{ id: "", name: "Business accounts with no company", source: "bank" as const, ...t.unassigned }] : [])];
  const pct = Math.round(t.income_tax_rate * 100);

  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: m("minmax(0, 1fr)", "repeat(3, minmax(0, 1fr))"), gap: m("10px", "14px") }}>
        <Card><Stat label={`Business profit, ${t.year} so far`} value={fmtCurrency(t.net_profit)} sub={`Through ${fmtDate(t.as_of)}`} tone={t.net_profit < 0 ? "neg" : undefined} /></Card>
        <Card><Stat label="Estimated tax on that profit" value={fmtCurrency(t.total)} sub={`${fmtCurrency(t.se_tax)} self-employment + ${fmtCurrency(t.income_tax)} income tax`} /></Card>
        <Card><Stat label="Next estimated payment due" value={t.next_due ? fmtDate(t.next_due.due) : "—"} sub={t.next_due ? `${t.next_due.label}, covering ${t.next_due.period}` : undefined} /></Card>
      </div>

      <Card>
        <SectionHeader title="Profit by company" subtitle="Income minus expenses this year" icon="building" />
        <div>
          {rows.map((c, i) => (
            <ListRow
              key={c.id || "unassigned"}
              title={c.name}
              subtitle={`${SOURCE_LABEL[c.source]} · ${fmtCurrency(c.income)} in, ${fmtCurrency(c.expenses)} out`}
              value={fmtCurrency(c.net)}
              valueColor={c.net < 0 ? "var(--neg)" : undefined}
              divider={i < rows.length - 1}
            />
          ))}
        </div>
      </Card>

      <div style={{ display: "grid", gridTemplateColumns: m("minmax(0, 1fr)", "minmax(0, 1fr) minmax(0, 1fr)"), gap: m("16px", "18px"), alignItems: "start" }}>
        <Card>
          <SectionHeader title="How much to set aside" subtitle="A planning figure, not a tax return" icon="target" />
          <span style={{ fontSize: 14, lineHeight: 1.5 }}>
            Set aside about <b>{fmtCurrency(t.set_aside_per_1000)}</b> of every additional $1,000 of profit. That is self-employment tax (15.3% on 92.35% of profit) plus income tax at the rate below.
          </span>
          <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
            <span style={{ color: "var(--muted)" }}>Your federal income tax rate</span>
            <Select
              value={String(pct)}
              disabled={setRate.isPending}
              onChange={(e) => setRate.mutate(Number(e.target.value) / 100)}
              style={{ width: "auto", height: 36 }}
              aria-label="Federal income tax rate"
            >
              {[...new Set([10, 12, 22, 24, 32, 35, 37, pct])].sort((a, b) => a - b).map((r) => <option key={r} value={r}>{r}%</option>)}
            </Select>
          </label>
          <span style={{ ...muted, lineHeight: 1.5 }}>
            This cannot see your other income, paycheck withholding, deductions or credits, so the real figure may be lower or higher. Texas has no state income tax. Use your top federal bracket if you are unsure, and have a CPA confirm before paying.
          </span>
        </Card>
        <Card>
          <SectionHeader title={`Estimated payment dates, ${t.year}`} subtitle="Form 1040-ES, paid by you personally" icon="calendar" />
          <div>
            {t.installments.map((q, i) => (
              <ListRow
                key={q.label}
                title={`${q.label} · ${fmtDate(q.due)}`}
                subtitle={`Covers ${q.period}`}
                trailing={<Badge tone={q.past ? "neutral" : "info"}>{q.past ? "passed" : `in ${daysUntil(q.due)} days`}</Badge>}
                divider={i < t.installments.length - 1}
              />
            ))}
          </div>
        </Card>
      </div>

      <Card>
        <SectionHeader title="Business bank accounts" subtitle="Tag each one to a company so its income and spending count toward that company" icon="wallet" />
        {allAccounts.length === 0 ? (
          <span style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>
            No account is marked as business yet. Mark one in <Link to="/settings" style={linkStyle}>Settings</Link>, then choose its company here.
            Until then, Homewick’s figures come from its own booking records and include only cleaner pay as an expense.
          </span>
        ) : (
          <div>
            {allAccounts.map((a, i) => (
              <ListRow
                key={a.id}
                title={a.name}
                subtitle={fmtCurrency(a.balance)}
                trailing={
                  <Select
                    value={a.company_id ?? ""}
                    disabled={setCompany.isPending}
                    onChange={(e) => setCompany.mutate({ id: a.id, company_id: e.target.value || null })}
                    style={{ width: "auto", height: 36 }}
                    aria-label={`Company for ${a.name}`}
                  >
                    <option value="">No company</option>
                    {reg.entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                  </Select>
                }
                divider={i < allAccounts.length - 1}
              />
            ))}
          </div>
        )}
      </Card>
    </>
  );
}
