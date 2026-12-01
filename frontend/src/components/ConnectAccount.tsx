import { useEffect } from "react";
import { usePlaidLink } from "../hooks/usePlaidLink";
import type { PlaidStatus } from "../hooks/usePlaidLink";
import { useResponsive } from "../hooks/useIsMobile";
import { Avatar, Button, Card, EmptyState, StatusDot, type Tone } from "./ui";
import { Icon } from "./icons";

interface ConnectAccountProps {
  variant?: "default" | "cta";
}

const STATUS_LABELS: Record<NonNullable<PlaidStatus>, { label: string; tone: Tone }> = {
  starting: { label: "Starting Plaid Link…", tone: "neutral" },
  exchanging: { label: "Exchanging token…", tone: "neutral" },
  syncing: { label: "Syncing accounts…", tone: "accent" },
  connected: { label: "Connected", tone: "pos" },
};

function StatusLine({ status }: { status: PlaidStatus }) {
  if (!status) return null;
  const s = STATUS_LABELS[status];
  return (
    <div style={{ marginTop: 6 }}>
      <StatusDot tone={s.tone}>{s.label}</StatusDot>
    </div>
  );
}

export default function ConnectAccount({
  variant = "default",
}: ConnectAccountProps) {
  const { open, loading, error, success, status, clearMessages } = usePlaidLink();
  const { isMobile } = useResponsive();

  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(clearMessages, 5000);
    return () => clearTimeout(timer);
  }, [success, clearMessages]);

  if (variant === "cta") {
    return (
      <div style={{ maxWidth: 440, margin: "0 auto", width: "100%" }}>
        <Card>
          <EmptyState
            icon="wallet"
            title="No accounts linked yet"
            body="Connect a bank account to start tracking balances, transactions, and net worth."
            action={
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 6 }}>
                <Button variant="primary" icon="plus" onClick={open} disabled={loading}>
                  {loading ? "Starting…" : "Connect bank account"}
                </Button>
                <StatusLine status={status} />
              </div>
            }
          />
        </Card>
        <Toast error={error} success={success} onDismiss={clearMessages} />
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: isMobile ? "stretch" : "flex-start", width: isMobile ? "100%" : undefined }}>
      <Button variant="primary" icon="plus" onClick={open} disabled={loading} full={isMobile}>
        {loading ? "Connecting…" : "Connect account"}
      </Button>
      <StatusLine status={status} />
      <Toast error={error} success={success} onDismiss={clearMessages} />
    </div>
  );
}

function Toast({
  error,
  success,
  onDismiss,
}: {
  error: string | null;
  success: string | null;
  onDismiss: () => void;
}) {
  const { m, isMobile } = useResponsive();
  if (!error && !success) return null;

  const isError = !!error;
  return (
    <div
      role={isError ? "alert" : "status"}
      style={{
        position: "fixed",
        // On mobile, span the width and sit above the bottom tab bar.
        bottom: m("calc(65px + env(safe-area-inset-bottom))", "24px"),
        right: m("12px", "24px"),
        left: m("12px", undefined),
        maxWidth: m("none", "min(480px, calc(100vw - 48px))"),
        zIndex: 70,
        display: "flex",
        alignItems: "flex-start",
        gap: 12,
        padding: "12px 12px 12px 14px",
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: "var(--radius-lg)",
        boxShadow: "var(--shadow-pop)",
        color: "var(--text)",
        textAlign: "left",
      }}
    >
      <Avatar icon={isError ? "alert" : "check"} tone={isError ? "neg" : "pos"} size={32} />
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2, paddingTop: 1 }}>
        <span style={{ fontSize: 14, fontWeight: 600, color: isError ? "var(--neg)" : "var(--text)" }}>
          {isError ? "Couldn't connect account" : "Account connected"}
        </span>
        <span style={{ fontSize: 13, color: "var(--muted)", overflowWrap: "anywhere" }}>
          {(error || success || "")}
        </span>
      </div>
      <button
        onClick={onDismiss}
        aria-label="Dismiss"
        style={{
          width: isMobile ? 44 : 32,
          height: isMobile ? 44 : 32,
          margin: isMobile ? "-6px -4px -6px 0" : 0,
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "var(--muted)",
          background: "transparent",
          border: "none",
          borderRadius: 10,
          cursor: "pointer",
        }}
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}
