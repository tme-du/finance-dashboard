// Shared UI building blocks for the "Modern Fintech" look.
// Pages compose these instead of hand-rolling card/row/badge styles.
import type {
  ButtonHTMLAttributes,
  CSSProperties,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import { useIsMobile } from "../hooks/useIsMobile";
import { Icon, type IconName } from "./icons";

export type Tone = "neutral" | "accent" | "pos" | "neg" | "warn" | "info" | "violet" | "pink";

export const toneColor: Record<Tone, { fg: string; bg: string }> = {
  neutral: { fg: "var(--muted)", bg: "var(--surface-2)" },
  accent: { fg: "var(--accent)", bg: "var(--accent-soft)" },
  pos: { fg: "var(--pos)", bg: "var(--pos-soft)" },
  neg: { fg: "var(--neg)", bg: "var(--neg-soft)" },
  warn: { fg: "var(--warn)", bg: "var(--warn-soft)" },
  info: { fg: "var(--info)", bg: "var(--info-soft)" },
  violet: { fg: "var(--violet)", bg: "var(--violet-soft)" },
  pink: { fg: "var(--pink)", bg: "var(--pink-soft)" },
};

/** Text color for a signed amount: green in, default out (red only when asked). */
export function amountColor(n: number, opts?: { negRed?: boolean }): string {
  if (n > 0) return "var(--pos)";
  if (n < 0 && opts?.negRed) return "var(--neg)";
  return "var(--text)";
}

// ── Layout ───────────────────────────────────────────────────────────

export function Page({ children, maxWidth = 1280, style }: { children: ReactNode; maxWidth?: number; style?: CSSProperties }) {
  const isMobile = useIsMobile();
  return (
    <div
      style={{
        maxWidth,
        margin: "0 auto",
        padding: isMobile ? "16px 16px 24px" : "24px 28px 32px",
        display: "flex",
        flexDirection: "column",
        gap: isMobile ? 16 : 18,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  const isMobile = useIsMobile();
  return (
    <div style={{ display: "flex", alignItems: isMobile ? "flex-start" : "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
        <h1 style={{ margin: 0, fontSize: isMobile ? 22 : 24, fontWeight: 700, letterSpacing: "-0.01em" }}>{title}</h1>
        {subtitle && <span style={{ fontSize: 13, color: "var(--muted)" }}>{subtitle}</span>}
      </div>
      {actions && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>{actions}</div>}
    </div>
  );
}

export function Card({
  children,
  padding,
  style,
  onClick,
}: {
  children: ReactNode;
  padding?: number | string;
  style?: CSSProperties;
  onClick?: () => void;
}) {
  const isMobile = useIsMobile();
  return (
    <section
      onClick={onClick}
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: isMobile ? "var(--radius-xl)" : "var(--radius-lg)",
        padding: padding ?? (isMobile ? 16 : 18),
        display: "flex",
        flexDirection: "column",
        gap: 12,
        minWidth: 0,
        ...style,
      }}
    >
      {children}
    </section>
  );
}

export function SectionHeader({
  title,
  subtitle,
  action,
  icon,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  icon?: IconName;
}) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, minHeight: 28 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
        {icon && (
          <span
            style={{
              width: 30,
              height: 30,
              borderRadius: 9,
              background: "var(--accent-soft)",
              color: "var(--accent)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Icon name={icon} size={16} />
          </span>
        )}
        <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{title}</h2>
          {subtitle && <span style={{ fontSize: 12, color: "var(--muted)" }}>{subtitle}</span>}
        </div>
      </div>
      {action}
    </div>
  );
}

/** Text-style link button used in section headers ("See all", "Refresh"). */
export function LinkButton({ children, onClick, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      onClick={onClick}
      {...rest}
      style={{
        background: "transparent",
        border: "none",
        padding: "6px 2px",
        color: "var(--accent)",
        fontSize: 13,
        fontWeight: 500,
        cursor: rest.disabled ? "default" : "pointer",
        opacity: rest.disabled ? 0.5 : 1,
        whiteSpace: "nowrap",
        ...rest.style,
      }}
    >
      {children}
    </button>
  );
}

// ── Data display ─────────────────────────────────────────────────────

export function Stat({
  label,
  value,
  sub,
  tone,
  size = "md",
  style,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: Tone;
  size?: "sm" | "md" | "lg" | "xl";
  style?: CSSProperties;
}) {
  const fontSize = { sm: 16, md: 22, lg: 26, xl: 40 }[size];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0, ...style }}>
      <span style={{ fontSize: 13, color: "var(--muted)", fontWeight: 500 }}>{label}</span>
      <span
        style={{
          fontSize,
          fontWeight: 700,
          letterSpacing: size === "xl" ? "-0.02em" : "-0.01em",
          color: tone ? toneColor[tone].fg : "var(--text)",
          whiteSpace: "nowrap",
          lineHeight: 1.15,
        }}
      >
        {value}
      </span>
      {sub && <span style={{ fontSize: 12, color: "var(--muted)" }}>{sub}</span>}
    </div>
  );
}

/** Small filled tile with a stat inside — the 3-up assets/liabilities/cash-flow blocks. */
export function StatTile({ style, ...props }: Parameters<typeof Stat>[0]) {
  return (
    <div style={{ background: "var(--surface-2)", borderRadius: "var(--radius-md)", padding: 12, minWidth: 0, ...style }}>
      <Stat size="sm" {...props} />
    </div>
  );
}

export function ListRow({
  title,
  subtitle,
  value,
  valueColor,
  valueSub,
  leading,
  trailing,
  onClick,
  selected,
  divider = true,
  minHeight,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  value?: ReactNode;
  valueColor?: string;
  valueSub?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  onClick?: () => void;
  selected?: boolean;
  divider?: boolean;
  minHeight?: number;
}) {
  const isMobile = useIsMobile();
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        width: "100%",
        minHeight: minHeight ?? (isMobile ? 58 : 52),
        padding: "8px 0",
        background: selected ? "var(--accent-soft)" : "transparent",
        border: "none",
        borderBottom: divider ? "1px solid var(--border)" : "none",
        textAlign: "left",
        color: "inherit",
        cursor: onClick ? "pointer" : "default",
        borderRadius: selected ? "var(--radius-sm)" : 0,
        paddingLeft: selected ? 8 : 0,
        paddingRight: selected ? 8 : 0,
      }}
    >
      {leading}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ fontSize: isMobile ? 15 : 14, fontWeight: 500, overflowWrap: "anywhere" }}>{title}</span>
        {subtitle && <span style={{ fontSize: isMobile ? 13 : 12, color: "var(--muted)" }}>{subtitle}</span>}
      </div>
      {(value !== undefined || valueSub) && (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}>
          {value !== undefined && (
            <span style={{ fontSize: isMobile ? 15 : 14, fontWeight: 600, whiteSpace: "nowrap", color: valueColor ?? "var(--text)" }}>{value}</span>
          )}
          {valueSub && <span style={{ fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap" }}>{valueSub}</span>}
        </div>
      )}
      {trailing}
    </Tag>
  );
}

/** Rounded square with initials or an icon, used at the start of list rows. */
export function Avatar({ text, icon, tone = "neutral", size = 38 }: { text?: string; icon?: IconName; tone?: Tone; size?: number }) {
  const c = tone === "neutral" ? { fg: "var(--text)", bg: "var(--surface-2)" } : toneColor[tone];
  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.32),
        background: c.bg,
        color: c.fg,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: Math.round(size * 0.34),
        fontWeight: 700,
        flexShrink: 0,
      }}
    >
      {icon ? <Icon name={icon} size={Math.round(size * 0.47)} /> : text}
    </span>
  );
}

export function Badge({ children, tone = "neutral", style }: { children: ReactNode; tone?: Tone; style?: CSSProperties }) {
  const c = toneColor[tone];
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        height: 22,
        padding: "0 8px",
        borderRadius: "var(--radius-pill)",
        background: c.bg,
        color: c.fg,
        fontSize: 12,
        fontWeight: 600,
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      {children}
    </span>
  );
}

/** Status dot + label, e.g. "Synced", "Relink needed". */
export function StatusDot({ tone = "pos", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 500, color: toneColor[tone].fg }}>
      <span style={{ width: 7, height: 7, borderRadius: 999, background: toneColor[tone].fg }} />
      {children}
    </span>
  );
}

/** Thin progress bar. `value` is 0–1. */
export function ProgressBar({ value, tone = "accent", height = 6 }: { value: number; tone?: Tone; height?: number }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div style={{ height, borderRadius: 999, background: "var(--surface-2)", overflow: "hidden" }}>
      <div style={{ width: `${pct}%`, height: "100%", borderRadius: 999, background: toneColor[tone].fg }} />
    </div>
  );
}

export function EmptyState({ title, body, action, icon }: { title: ReactNode; body?: ReactNode; action?: ReactNode; icon?: IconName }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: 10, padding: "32px 16px" }}>
      {icon && <Avatar icon={icon} tone="accent" size={44} />}
      <span style={{ fontSize: 15, fontWeight: 600 }}>{title}</span>
      {body && <span style={{ fontSize: 13, color: "var(--muted)", maxWidth: 360 }}>{body}</span>}
      {action}
    </div>
  );
}

// ── Controls ─────────────────────────────────────────────────────────

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

export function Button({
  variant = "secondary",
  size = "md",
  icon,
  full,
  children,
  style,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  icon?: IconName;
  full?: boolean;
}) {
  const isMobile = useIsMobile();
  const height = { sm: isMobile ? 36 : 32, md: isMobile ? 44 : 38, lg: 48 }[size];
  const v: Record<ButtonVariant, CSSProperties> = {
    primary: { background: "var(--accent)", color: "var(--on-accent)", border: "1px solid transparent" },
    secondary: { background: "var(--surface)", color: "var(--text)", border: "1px solid var(--border)" },
    ghost: { background: "transparent", color: "var(--text)", border: "1px solid transparent" },
    danger: { background: "var(--neg-soft)", color: "var(--neg)", border: "1px solid transparent" },
  };
  return (
    <button
      {...rest}
      style={{
        height,
        padding: size === "sm" ? "0 12px" : "0 16px",
        borderRadius: size === "sm" ? 10 : "var(--radius-md)",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        fontSize: size === "sm" ? 13 : 14,
        fontWeight: 600,
        whiteSpace: "nowrap",
        cursor: rest.disabled ? "default" : "pointer",
        opacity: rest.disabled ? 0.55 : 1,
        width: full ? "100%" : undefined,
        ...v[variant],
        ...style,
      }}
    >
      {icon && <Icon name={icon} size={size === "sm" ? 15 : 17} />}
      {children}
    </button>
  );
}

/** Rounded chip — filters, suggestions, toggles. */
export function Chip({
  children,
  active,
  onClick,
  tone,
  style,
}: {
  children: ReactNode;
  active?: boolean;
  onClick?: () => void;
  tone?: Tone;
  style?: CSSProperties;
}) {
  const isMobile = useIsMobile();
  const c = tone ? toneColor[tone] : null;
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      style={{
        height: isMobile ? 36 : 32,
        padding: "0 12px",
        borderRadius: "var(--radius-pill)",
        border: `1px solid ${active ? "transparent" : "var(--border)"}`,
        background: active ? (c ? c.bg : "var(--accent-soft)") : "transparent",
        color: active ? (c ? c.fg : "var(--accent)") : "var(--text)",
        fontSize: 13,
        fontWeight: 500,
        whiteSpace: "nowrap",
        cursor: "pointer",
        flexShrink: 0,
        ...style,
      }}
    >
      {children}
    </button>
  );
}

/** Pill-shaped segmented control (period pickers, sub-tabs). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  full,
}: {
  options: { value: T; label: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  full?: boolean;
}) {
  const isMobile = useIsMobile();
  return (
    <div
      role="tablist"
      style={{
        display: full ? "flex" : "inline-flex",
        gap: 2,
        padding: 3,
        borderRadius: 11,
        background: "var(--surface-2)",
        maxWidth: "100%",
        overflowX: "auto",
      }}
      className="no-scrollbar"
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.value)}
            style={{
              flex: full ? 1 : undefined,
              height: isMobile ? 36 : 30,
              padding: "0 12px",
              border: "none",
              borderRadius: 8,
              background: active ? "var(--surface)" : "transparent",
              color: active ? "var(--text)" : "var(--muted)",
              boxShadow: active ? "0 1px 2px rgba(0,0,0,0.12)" : "none",
              fontSize: 13,
              fontWeight: 600,
              whiteSpace: "nowrap",
              cursor: "pointer",
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Underline-style tabs for switching page sections. */
export function Tabs<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const isMobile = useIsMobile();
  return (
    <div role="tablist" className="no-scrollbar" style={{ display: "flex", gap: isMobile ? 18 : 24, borderBottom: "1px solid var(--border)", overflowX: "auto" }}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.value)}
            style={{
              height: 44,
              padding: 0,
              background: "transparent",
              border: "none",
              borderBottom: `2px solid ${active ? "var(--accent)" : "transparent"}`,
              marginBottom: -1,
              color: active ? "var(--text)" : "var(--muted)",
              fontSize: 14,
              fontWeight: 600,
              whiteSpace: "nowrap",
              cursor: "pointer",
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export const inputStyle: CSSProperties = {
  height: 42,
  width: "100%",
  padding: "0 12px",
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--border)",
  background: "var(--surface-2)",
  color: "var(--text)",
  fontSize: 14,
  outline: "none",
};

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} style={{ ...inputStyle, ...props.style }} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} style={{ ...inputStyle, paddingRight: 32, cursor: "pointer", ...props.style }} />;
}

export function TextArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} style={{ ...inputStyle, height: "auto", minHeight: 88, padding: 12, resize: "vertical", ...props.style }} />;
}

/** Label above a control. */
export function Field({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
      <span style={{ fontSize: 13, fontWeight: 500, color: "var(--muted)" }}>{label}</span>
      {children}
      {hint && <span style={{ fontSize: 12, color: "var(--faint)" }}>{hint}</span>}
    </label>
  );
}

/** iOS-style on/off switch. */
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      style={{
        width: 44,
        height: 26,
        borderRadius: 999,
        border: "none",
        padding: 3,
        background: checked ? "var(--accent)" : "var(--surface-3)",
        display: "flex",
        justifyContent: checked ? "flex-end" : "flex-start",
        cursor: "pointer",
        flexShrink: 0,
      }}
    >
      <span style={{ width: 20, height: 20, borderRadius: 999, background: "#FFFFFF", boxShadow: "0 1px 2px rgba(0,0,0,0.25)" }} />
    </button>
  );
}

/** Centered modal dialog; full-width sheet on phones. */
export function Modal({
  title,
  onClose,
  children,
  footer,
  width = 520,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  const isMobile = useIsMobile();
  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 60,
        background: "var(--overlay)",
        display: "flex",
        alignItems: isMobile ? "flex-end" : "center",
        justifyContent: "center",
        padding: isMobile ? 0 : 24,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: isMobile ? "100%" : width,
          maxWidth: "100%",
          maxHeight: isMobile ? "90dvh" : "85vh",
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: isMobile ? "var(--radius-xl) var(--radius-xl) 0 0" : "var(--radius-lg)",
          boxShadow: "var(--shadow-pop)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          paddingBottom: isMobile ? "env(safe-area-inset-bottom)" : 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "14px 18px", borderBottom: "1px solid var(--border)" }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{title}</h2>
          <button
            aria-label="Close"
            onClick={onClose}
            style={{ width: 36, height: 36, borderRadius: 10, border: "none", background: "var(--surface-2)", color: "var(--text)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        <div style={{ padding: 18, overflowY: "auto", display: "flex", flexDirection: "column", gap: 14 }}>{children}</div>
        {footer && <div style={{ padding: "12px 18px", borderTop: "1px solid var(--border)", display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>{footer}</div>}
      </div>
    </div>
  );
}
