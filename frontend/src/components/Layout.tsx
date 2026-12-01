import { Outlet } from "react-router-dom";
import Sidebar from "./Sidebar";
import { MobileHeader, MobileTabBar } from "./MobileShell";
import { useIsMobile } from "../hooks/useIsMobile";
import { useSyncWatcher } from "../hooks/useSyncWatcher";

export default function Layout() {
  const isMobile = useIsMobile();
  useSyncWatcher();

  if (isMobile) {
    return (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          // dvh tracks iOS Safari's collapsing toolbars
          height: "100dvh",
          background: "var(--bg)",
        }}
      >
        <MobileHeader />
        <main style={{ flex: 1, overflow: "auto", overscrollBehavior: "contain" }}>
          <Outlet />
        </main>
        <MobileTabBar />
      </div>
    );
  }

  return (
    <div style={{ display: "flex", height: "100vh", background: "var(--bg)" }}>
      <Sidebar />
      <main style={{ flex: 1, minWidth: 0, overflow: "auto" }}>
        <Outlet />
      </main>
    </div>
  );
}
