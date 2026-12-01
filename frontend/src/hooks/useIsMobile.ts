import { useSyncExternalStore } from "react";

// Phone-width breakpoint. Everything at or below this gets the mobile layout.
export const MOBILE_QUERY = "(max-width: 768px)";

function subscribe(onChange: () => void) {
  const mql = window.matchMedia(MOBILE_QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}

const getSnapshot = () => window.matchMedia(MOBILE_QUERY).matches;

export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

/** Pick a value based on viewport: `m(mobileValue, desktopValue)`. */
export function useResponsive() {
  const isMobile = useIsMobile();
  return {
    isMobile,
    m: <T,>(mobile: T, desktop: T): T => (isMobile ? mobile : desktop),
  };
}

/** True when the viewport is at least `px` wide — for in-between desktop layouts. */
export function useMinWidth(px: number): boolean {
  const query = `(min-width: ${px}px)`;
  return useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => true,
  );
}
