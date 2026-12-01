import { NavLink } from "react-router-dom";
import { useTheme } from "../context/ThemeContext";
import { Icon } from "./icons";
import { NAV_ITEMS } from "./navItems";
import { SyncCard } from "./SyncStatus";

export function BrandMark({ size = 34 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.32),
        background: "var(--accent)",
        color: "var(--on-accent)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontWeight: 700,
        fontSize: Math.round(size * 0.36),
        flexShrink: 0,
      }}
    >
      M&amp;C
    </span>
  );
}

export default function Sidebar() {
  const { theme, toggle } = useTheme();
  return (
    <aside
      style={{
        width: 232,
        flexShrink: 0,
        height: "100%",
        background: "var(--surface)",
        borderRight: "1px solid var(--border)",
        padding: "20px 14px 16px",
        display: "flex",
        flexDirection: "column",
        gap: 22,
        overflowY: "auto",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "0 8px" }}>
        <BrandMark />
        <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
          <span style={{ fontSize: 15, fontWeight: 700 }}>Mabaje &amp; Co</span>
          <span style={{ fontSize: 12, color: "var(--muted)" }}>Command Center</span>
        </div>
      </div>

      <nav aria-label="Primary" style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === "/"}
            style={({ isActive }) => ({
              display: "flex",
              alignItems: "center",
              gap: 12,
              height: 40,
              padding: "0 12px",
              borderRadius: 11,
              textDecoration: "none",
              fontSize: 14,
              fontWeight: 500,
              color: isActive ? "var(--text)" : "var(--muted)",
              background: isActive ? "var(--accent-soft)" : "transparent",
            })}
          >
            {({ isActive }) => (
              <>
                <Icon name={item.icon} size={18} style={{ color: isActive ? "var(--accent)" : "currentColor" }} />
                {item.label}
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
        <SyncCard />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 4px" }}>
          <button
            onClick={toggle}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              height: 34,
              padding: "0 8px",
              borderRadius: 9,
              border: "none",
              background: "transparent",
              color: "var(--muted)",
              fontSize: 13,
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            <Icon name={theme === "dark" ? "moon" : "sun"} size={16} />
            {theme === "dark" ? "Dark" : "Light"}
          </button>
          <span
            title="Command palette"
            style={{ fontSize: 11, color: "var(--faint)", border: "1px solid var(--border)", borderRadius: 6, padding: "2px 6px" }}
          >
            ⌘K
          </span>
        </div>
      </div>
    </aside>
  );
}
