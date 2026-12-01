import { useState, useCallback, useEffect, useRef } from "react";
import { usePlaidLink as usePlaidLinkLib } from "react-plaid-link";
import type {
  PlaidLinkError,
  PlaidLinkOnEventMetadata,
  PlaidLinkOnExitMetadata,
} from "react-plaid-link";
import { useQueryClient } from "@tanstack/react-query";
import api from "../services/api";
import { syncAccounts } from "../services/api";

export type PlaidStatus =
  | "starting"
  | "exchanging"
  | "syncing"
  | "connected"
  | null;

interface UsePlaidLinkReturn {
  open: () => void;
  loading: boolean;
  error: string | null;
  success: string | null;
  status: PlaidStatus;
  clearMessages: () => void;
}

export function usePlaidLink(): UsePlaidLinkReturn {
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [status, setStatus] = useState<PlaidStatus>(null);
  const pendingOpen = useRef(false);
  // Last ERROR event from Link — onExit's error can be null after "Try again"/"Exit"
  const lastLinkError = useRef<PlaidLinkOnEventMetadata | null>(null);
  const queryClient = useQueryClient();

  const clearMessages = useCallback(() => {
    setError(null);
    setSuccess(null);
    setStatus(null);
  }, []);

  const onSuccess = useCallback(
    async (publicToken: string, metadata: any) => {
      setLoading(true);
      setError(null);

      try {
        // Step 1: Exchange token (also fetches 90 days of transactions + snapshot)
        setStatus("exchanging");
        const res = await api.post("/plaid/exchange-token", {
          public_token: publicToken,
          institution_id: metadata.institution?.institution_id ?? "",
        });

        // Step 2: Sync accounts (fetches latest balances)
        setStatus("syncing");
        try {
          await syncAccounts();
        } catch {
          // Sync is best-effort — exchange already pulled data
        }

        // Step 3: Done
        setStatus("connected");
        setSuccess(
          `Connected ${res.data.institution} — ${res.data.accounts_linked} account(s) linked`
        );

        // Invalidate all data queries
        queryClient.invalidateQueries({ queryKey: ["accounts"] });
        queryClient.invalidateQueries({ queryKey: ["networth"] });
        queryClient.invalidateQueries({ queryKey: ["transactions"] });
        queryClient.invalidateQueries({ queryKey: ["tx-summary"] });
        queryClient.invalidateQueries({ queryKey: ["goals"] });
      } catch (err: any) {
        const msg =
          err.response?.data?.detail || err.message || "Failed to link account";
        setError(msg);
        setStatus(null);
      } finally {
        setLoading(false);
        setLinkToken(null);
      }
    },
    [queryClient]
  );

  const onEvent = useCallback(
    (eventName: string, metadata: PlaidLinkOnEventMetadata) => {
      if (eventName === "ERROR" && metadata.error_code) {
        lastLinkError.current = metadata;
      }
    },
    []
  );

  const onExit = useCallback(
    (err: PlaidLinkError | null, metadata: PlaidLinkOnExitMetadata) => {
      const evt = lastLinkError.current;
      lastLinkError.current = null;
      const code = err?.error_code || evt?.error_code;
      if (code) {
        const institution =
          metadata.institution?.name || evt?.institution_name || "Unknown bank";
        const message = err?.error_message || evt?.error_message || "";
        const requestId = metadata.request_id || evt?.request_id;
        console.error("[Plaid Link] exit error", { err, evt, metadata });
        setError(
          `Plaid error ${code} — ${institution}` +
            (message ? ` — ${message}` : "") +
            (requestId ? ` (request_id: ${requestId})` : "")
        );
      }
      setLinkToken(null);
      setLoading(false);
      setStatus(null);
      pendingOpen.current = false;
    },
    []
  );

  const { open, ready } = usePlaidLinkLib({
    token: linkToken,
    onSuccess,
    onExit,
    onEvent,
  });

  // Auto-open Plaid Link once the token is set and library is ready
  useEffect(() => {
    if (linkToken && ready && pendingOpen.current) {
      pendingOpen.current = false;
      setLoading(false);
      setStatus(null);
      open();
    }
  }, [linkToken, ready, open]);

  const startLink = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSuccess(null);
    setStatus("starting");
    pendingOpen.current = true;
    try {
      const res = await api.post("/plaid/link-token");
      setLinkToken(res.data.link_token);
    } catch (err: any) {
      const msg =
        err.response?.data?.detail ||
        err.message ||
        "Failed to create link token";
      setError(
        msg.includes("Network Error")
          ? "Backend offline — start the server on port 8101"
          : `Could not initialize — ${msg}`
      );
      setLoading(false);
      setStatus(null);
      pendingOpen.current = false;
    }
  }, []);

  return {
    open: startLink,
    loading,
    error,
    success,
    status,
    clearMessages,
  };
}
