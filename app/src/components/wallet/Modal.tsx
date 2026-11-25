"use client";

import { useEffect, useId } from "react";

/** `locked` keeps the dialog open while a wallet or transfer request is in flight. */
export default function Modal({ title, locked, onClose, children }: { title: string; locked?: boolean; onClose: () => void; children: React.ReactNode }) {
  const id = useId();
  const close = () => { if (!locked) onClose(); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !locked) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [locked, onClose]);
  return (
    <div className="modal-bg" onClick={close}>
      <div className="modal wallet-modal" role="dialog" aria-modal="true" aria-labelledby={id} onClick={(e) => e.stopPropagation()}>
        <div className="asset-title">
          <h2 id={id}>{title}</h2>
          <button type="button" className="close" aria-label="Close" disabled={locked} onClick={close}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}
