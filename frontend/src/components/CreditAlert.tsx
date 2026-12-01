import { useNavigate } from "react-router-dom";
import { useCredit } from "../hooks/useCredit";
import { Icon } from "./icons";

const DAY = 86_400_000;

/**
 * One-line notice on the Overview page when the latest credit report shows
 * something new (account, hard inquiry, address) or a dispute answer is overdue.
 * Renders nothing otherwise.
 */
export default function CreditAlert() {
  const { data: credit } = useCredit();
  const navigate = useNavigate();
  if (!credit) return null;

  const fresh = credit.changes.flatMap((c) => c.notes).filter((n) => n.type.startsWith("new"));
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const overdue = credit.disputes.filter(
    (d) => d.status === "sent" && d.answerDue && new Date(`${d.answerDue}T12:00:00`).getTime() < today.getTime() - DAY / 2,
  ).length;
  if (!fresh.length && !overdue) return null;

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const parts = [
    fresh.length ? `${plural(fresh.length, "new item")} on your latest report` : "",
    overdue ? `${plural(overdue, "dispute answer")} overdue` : "",
  ].filter(Boolean);

  return (
    <button
      onClick={() => navigate(overdue ? "/credit?tab=disputes" : "/credit?tab=changes")}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        width: "100%",
        padding: "12px 14px",
        borderRadius: "var(--radius-md)",
        border: "none",
        background: "var(--warn-soft)",
        color: "var(--warn)",
        fontSize: 13,
        fontWeight: 500,
        textAlign: "left",
        cursor: "pointer",
      }}
    >
      <Icon name="alert" size={16} />
      <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>Credit: {parts.join(" · ")}</span>
      <Icon name="chevron" size={16} />
    </button>
  );
}
