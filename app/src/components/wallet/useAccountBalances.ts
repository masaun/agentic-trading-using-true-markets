"use client";

import { useCallback, useEffect, useState } from "react";
import type { TokenBalance } from "@/components/types";
import { REFRESH } from "@/components/useQuotes";
import { api, useWallet } from "./WalletContext";

const load = (url: string) => api<{ balances: TokenBalance[] }>(url).then((r) => r.balances);

/** The True Markets gateway wallets' balances and the connected browser wallet's, reloaded every minute and after a deposit or withdrawal.
 *  `gateway` and `connected` stay undefined until first loaded; a failed refresh keeps the last values and sets `err`. */
export function useAccountBalances() {
  const { fundsVersion } = useWallet();
  const [gateway, setGateway] = useState<TokenBalance[]>();
  const [connected, setConnected] = useState<TokenBalance[]>();
  const [err, setErr] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stale = false;
    const run = () => {
      const errors: string[] = [];
      const part = (url: string, set: (b: TokenBalance[]) => void) =>
        load(url).then((b) => { if (!stale) set(b); }, (e: Error) => { errors.push(e.message); });
      Promise.all([part("/api/balances", setGateway), part("/api/balances/connected", setConnected)])
        .then(() => { if (!stale) setErr(errors[0] ?? ""); });
    };
    run();
    const id = setInterval(run, REFRESH);
    return () => { stale = true; clearInterval(id); };
  }, [fundsVersion, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // Exchange and unrecognised venues are not True Markets wallets.
  const gatewayRows = gateway?.filter((b) => b.wallet !== "other");
  return { gateway: gatewayRows, connected, err, retry };
}
