// Small building blocks shared by the record-keeping pages (Companies, Taxes).
import { useState, type ReactNode } from "react";
import { Icon } from "./icons";

export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <button
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      style={{
        width: 22,
        height: 22,
        marginTop: 1,
        flexShrink: 0,
        borderRadius: 7,
        border: checked ? "1px solid transparent" : "1.5px solid var(--border-strong)",
        background: checked ? "var(--pos)" : "transparent",
        color: "var(--bg)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: "pointer",
        padding: 0,
      }}
    >
      {checked && <Icon name="check" size={14} strokeWidth={3} />}
    </button>
  );
}

export function Disclosure({ summary, children, defaultOpen = false }: { summary: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        style={{ background: "transparent", border: "none", padding: "4px 0", color: "var(--accent)", fontSize: 13, fontWeight: 500, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4 }}
      >
        <Icon name={open ? "down" : "chevron"} size={14} />
        {summary}
      </button>
      {open && <div style={{ marginTop: 6 }}>{children}</div>}
    </div>
  );
}
