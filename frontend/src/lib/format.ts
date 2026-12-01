// Shared formatting helpers.

export function fmtCurrency(
  value: number | null | undefined,
  opts?: { decimals?: number }
): string {
  if (value === null || value === undefined) return "—";
  const decimals = opts?.decimals ?? 2;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

// First day of the current month → today, as LOCAL-timezone YYYY-MM-DD strings.
// (Do not use toISOString here — it shifts to UTC and can move the date by a day.)
export function toLocalYMD(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function getMonthRange(): { start_date: string; end_date: string } {
  const now = new Date();
  return {
    start_date: toLocalYMD(new Date(now.getFullYear(), now.getMonth(), 1)),
    end_date: toLocalYMD(now),
  };
}

// The backend stores naive UTC timestamps ("2026-11-02T05:40:00"); without a
// zone marker the browser would read them as local time. Treat them as UTC.
export function parseServerDate(iso: string): Date {
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);
}

// Transaction dates are calendar days ("2026-10-31"). new Date("2026-10-31")
// parses as UTC midnight, which shows as Oct 30 in US time; parse as local.
export function parseLocalDate(ymd: string): Date {
  const [y, m, d] = ymd.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** "Today", "Yesterday", "Thu, Oct 30", or "Thu, Oct 30, 2025" outside this year. */
export function dayLabel(ymd: string): string {
  const date = parseLocalDate(ymd);
  const today = new Date();
  const diff = Math.round(
    (new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - date.getTime()) / 86_400_000,
  );
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}),
  });
}
