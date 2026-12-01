import type { IconName } from "./icons";

export interface NavItem {
  to: string;
  label: string;
  icon: IconName;
}

export const NAV_ITEMS: NavItem[] = [
  { to: "/", label: "Overview", icon: "home" },
  { to: "/accounts", label: "Accounts", icon: "wallet" },
  { to: "/transactions", label: "Activity", icon: "list" },
  { to: "/advisor", label: "AI Advisor", icon: "spark" },
  { to: "/networth", label: "Net worth", icon: "trend" },
  { to: "/assets", label: "Assets", icon: "property" },
  { to: "/bills", label: "Bills", icon: "bill" },
  { to: "/goals", label: "Goals", icon: "target" },
  { to: "/calendar", label: "Calendar", icon: "calendar" },
  { to: "/business", label: "Business", icon: "briefcase" },
  { to: "/companies", label: "Companies", icon: "building" },
  { to: "/taxes", label: "Taxes", icon: "percent" },
  { to: "/credit", label: "Credit", icon: "gauge" },
  { to: "/settings", label: "Settings", icon: "settings" },
];
