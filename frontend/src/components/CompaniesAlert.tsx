import { useNavigate } from "react-router-dom";
import { useCompanyRegister } from "../hooks/useCompanies";
import { Icon } from "./icons";

const DAY = 86_400_000;

function daysUntil(iso: string): number {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  return Math.round((new Date(`${iso}T12:00:00`).getTime() - today.getTime()) / DAY);
}

/**
 * One-line warning on the Overview page when a company needs attention:
 * not in good standing, a filing overdue, or one due within 30 days.
 * Renders nothing when all is well (or the register can't be read).
 */
export default function CompaniesAlert() {
  const { data: reg } = useCompanyRegister();
  const navigate = useNavigate();
  if (!reg) return null;

  const open = reg.deadlines.filter((d) => !d.status.startsWith("done"));
  const notGood = reg.entities.filter((e) => e.standing === "bad");
  const overdue = open.filter((d) => daysUntil(d.due) < 0).length;
  const soon = open.filter((d) => daysUntil(d.due) >= 0 && daysUntil(d.due) <= 30).length;
  if (!notGood.length && !overdue && !soon) return null;

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const parts = [
    notGood.length ? `${notGood.map((e) => e.name).join(", ")} ${notGood.length === 1 ? "is" : "are"} not in good standing` : "",
    overdue ? `${plural(overdue, "filing")} overdue` : "",
    soon ? `${plural(soon, "deadline")} within 30 days` : "",
  ].filter(Boolean);
  const urgent = notGood.length > 0 || overdue > 0;
  const tone = urgent ? "neg" : "warn";

  return (
    <button
      onClick={() => navigate(overdue || soon ? "/companies?tab=deadlines" : "/companies")}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        width: "100%",
        padding: "12px 14px",
        borderRadius: "var(--radius-md)",
        border: "none",
        background: `var(--${tone}-soft)`,
        color: `var(--${tone})`,
        fontSize: 13,
        fontWeight: 500,
        textAlign: "left",
        cursor: "pointer",
      }}
    >
      <Icon name="alert" size={16} />
      <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>Companies: {parts.join(" · ")}</span>
      <Icon name="chevron" size={16} />
    </button>
  );
}
