// Canonical transaction category taxonomy.
// Must stay in sync with backend app/services/categorization_service.py
// (PLAID_CATEGORY_MAP / CATEGORY_RULES outputs).

export const CATEGORIES: string[] = [
  "INCOME", "HOUSING", "FOOD", "TRANSPORT", "SHOPPING", "SUBSCRIPTIONS",
  "BILLS", "HEALTH", "TRAVEL", "INVESTMENT", "TRANSFER", "PEOPLE", "FEES", "GAMBLING", "OTHER",
];

export interface CategoryStyle {
  bg: string;
  border: string;
  text: string;
}

// Soft tinted pills: tone background, tone text, no border.
const pill = (tone: string): CategoryStyle => ({
  bg: `var(--${tone}-soft)`,
  border: "transparent",
  text: `var(--${tone})`,
});
const neutral: CategoryStyle = { bg: "var(--surface-2)", border: "transparent", text: "var(--muted)" };

export const CATEGORY_COLORS: Record<string, CategoryStyle> = {
  INCOME:        pill("pos"),
  HOUSING:       pill("violet"),
  FOOD:          pill("warn"),
  TRANSPORT:     pill("accent"),
  SHOPPING:      pill("pink"),
  SUBSCRIPTIONS: pill("info"),
  BILLS:         pill("violet"),
  HEALTH:        pill("pink"),
  TRAVEL:        pill("info"),
  INVESTMENT:    pill("pos"),
  TRANSFER:      neutral,
  PEOPLE:        pill("accent"),
  FEES:          pill("neg"),
  GAMBLING:      pill("neg"),
  OTHER:         neutral,
};

export function getCategoryStyle(cat: string): CategoryStyle {
  return CATEGORY_COLORS[cat.toUpperCase()] || CATEGORY_COLORS.OTHER;
}
