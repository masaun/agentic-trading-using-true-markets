"use client";

import { useEffect, useState } from "react";
import type { TokenBalance } from "./types";
import { api, useWallet } from "./wallet/WalletContext";

export interface Position {
  qty: number;
  /** USD; absent when no price is known. */
  value?: number;
}

/** The connected account's token balances, added up per upper-case symbol across chains and venues. */
export function useHoldings() {
  const { account, fundsVersion } = useWallet();
  const userId = account?.userId;
  const [state, setState] = useState<{ userId: string; positions?: Map<string, Position> } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let off = false;
    api<{ balances: TokenBalance[] }>("/api/balances").then(
      ({ balances }) => {
        if (off) return;
        const positions = new Map<string, Position>();
        for (const b of balances) {
          const key = b.symbol.toUpperCase();
          const old = positions.get(key);
          const value = b.value === undefined ? old?.value : (old?.value ?? 0) + b.value;
          positions.set(key, { qty: (old?.qty ?? 0) + Number(b.total), value });
        }
        setState({ userId, positions });
      },
      // A failed reload keeps what is on screen.
      () => { if (!off) setState((old) => (old?.userId === userId ? old : { userId })); },
    );
    return () => { off = true; };
  }, [userId, fundsVersion]);

  // Never show another account's holdings.
  const current = userId && state?.userId === userId ? state : null;
  return { connected: !!userId, positions: current?.positions, failed: !!current && !current.positions };
}
