// "At a glance" row on the home page: one tile per area of the command center
// that lives on its own page, each linking through.
import { useNavigate } from "react-router-dom";
import { useCompanyRegister } from "../hooks/useCompanies";
import { usePersonalTaxes } from "../hooks/usePersonalTaxes";
import { useCredit } from "../hooks/useCredit";
import { useBusinessSummary } from "../hooks/useBusiness";
import { fmtCurrency } from "../lib/format";
import { useResponsive } from "../hooks/useIsMobile";
import { Card, Stat, type Tone } from "./ui";

const shortDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const isOpen = (status: string) => !status.startsWith("done");

function Tile({ to, label, value, sub, tone }: { to: string; label: string; value: React.ReactNode; sub: string; tone?: Tone }) {
  const navigate = useNavigate();
  return (
    <Card onClick={() => navigate(to)} style={{ cursor: "pointer" }}>
      <Stat label={label} value={value} sub={sub} tone={tone} />
    </Card>
  );
}

export default function OverviewGlance({ columns }: { columns: number }) {
  const companies = useCompanyRegister().data;
  const taxes = usePersonalTaxes().data;
  const credit = useCredit().data;
  const business = useBusinessSummary().data;
  const { m } = useResponsive();

  const today = new Date().toLocaleDateString("en-CA");
  const good = companies?.entities.filter((e) => e.standing === "good").length ?? 0;
  const total = companies?.entities.length ?? 0;
  const openDeadlines = companies?.deadlines.filter((d) => isOpen(d.status)) ?? [];
  const overdue = openDeadlines.filter((d) => d.due < today).length;
  const nextDeadline = openDeadlines.filter((d) => d.due >= today).sort((a, b) => a.due.localeCompare(b.due))[0];

  const estimate = taxes?.years.find((y) => y.year === taxes.current_year)?.estimate;
  const nextPayment = taxes?.installments.find((q) => !q.past);

  const score = credit?.scores[credit.scores.length - 1];
  const utilization = credit?.summary.utilization_own;
  const negatives = credit?.summary.negative_count ?? 0;

  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: m("10px", "16px") }}>
      <Tile
        to="/companies"
        label="Companies in good standing"
        value={companies ? `${good} of ${total}` : "—"}
        tone={companies ? (good === total ? "pos" : "neg") : undefined}
        sub={companies ? [overdue ? `${overdue} filing${overdue === 1 ? "" : "s"} overdue` : "", nextDeadline ? `next due ${shortDate(nextDeadline.due)}` : ""].filter(Boolean).join(" · ") || "Nothing due" : "Not loaded"}
      />
      <Tile
        to="/taxes"
        label={estimate && estimate.balance <= 0 ? "Ahead on this year’s tax" : "Tax still to pay this year"}
        value={estimate ? fmtCurrency(Math.abs(estimate.balance), { decimals: 0 }) : "—"}
        tone={estimate ? (estimate.balance > 0 ? "warn" : "pos") : undefined}
        sub={nextPayment ? `Estimate · next payment ${shortDate(nextPayment.due)}` : "Estimate"}
      />
      <Tile
        to="/credit"
        label={score ? "Credit score" : "Negative credit items"}
        value={credit ? (score ? score.value : negatives) : "—"}
        tone={credit && !score && negatives ? "neg" : undefined}
        sub={credit ? [utilization ? `${Math.round(utilization.ratio * 100)}% card utilization` : "", score ? `${negatives} negative item${negatives === 1 ? "" : "s"}` : "no score added yet"].filter(Boolean).join(" · ") : "Not loaded"}
      />
      <Tile
        to="/business"
        label="Homewick monthly recurring"
        value={business?.available ? fmtCurrency(business.mrr_cents / 100, { decimals: 0 }) : "—"}
        sub={business?.available ? `${business.active_members} active member${business.active_members === 1 ? "" : "s"}` : "Homewick records unavailable"}
      />
    </div>
  );
}
