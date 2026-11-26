"use client";

import { useCallback, useEffect, useState } from "react";
import type { FundsOverview } from "@/components/types";
import DepositForm from "./DepositForm";
import Modal from "./Modal";
import WithdrawForm from "./WithdrawForm";
import { api, useWallet, type FundsTab } from "./WalletContext";

export default function FundsModal({ tab, onTab, onClose }: { tab: FundsTab; onTab: (t: FundsTab) => void; onClose: () => void }) {
  const { fundsVersion } = useWallet();
  const [overview, setOverview] = useState<FundsOverview | null>(null);
  const [err, setErr] = useState("");
  const [locked, setLocked] = useState(false);

  const load = useCallback(() => {
    setErr("");
    api<FundsOverview>("/api/funds").then(setOverview).catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load, fundsVersion]);

  return (
    <Modal title={tab === "deposit" ? "Deposit funds" : "Withdraw funds"} locked={locked} onClose={onClose}>
      <div className="tabs">
        {([["deposit", "Deposit"], ["withdraw", "Withdraw"]] as const).map(([id, label]) => (
          <button key={id} type="button" className={`btn ${tab === id ? "" : "ghost"}`} aria-pressed={tab === id} disabled={locked} onClick={() => onTab(id)}>{label}</button>
        ))}
      </div>
      {overview?.simulated && <div className="note">⚠ Simulation mode: nothing is sent on-chain and no tokens leave your wallet.</div>}
      {err && (
        <>
          <div className="err" role="alert">{err}</div>
          <button className="btn ghost" onClick={load}>Retry</button>
        </>
      )}
      {!overview ? (
        !err && <div className="empty">Loading…</div>
      ) : tab === "deposit" ? (
        <DepositForm overview={overview} onBusy={setLocked} />
      ) : (
        <WithdrawForm overview={overview} onBusy={setLocked} />
      )}
    </Modal>
  );
}
