"use client";

export type View = "trade" | "discover" | "portfolio" | "history" | "policy";

const ITEMS: { id: View; label: string; d: string }[] = [
  { id: "trade", label: "Trade", d: "M3 17l6-6 4 4 8-8M15 7h6v6" },
  { id: "discover", label: "Discover", d: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3.5 3.5 3.5 14.5 0 18M12 3c-3.5 3.5-3.5 14.5 0 18" },
  { id: "portfolio", label: "Portfolio", d: "M3 7h18v13H3zM8 7V4h8v3" },
  { id: "history", label: "History", d: "M12 8v5l3 2M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" },
  { id: "policy", label: "Policy", d: "M12 3l8 3v5c0 5-3.4 8.5-8 10-4.6-1.5-8-5-8-10V6zM9 12l2 2 4-4" },
];

export default function Sidebar({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  return (
    <nav className="sidebar" aria-label="Main menu">
      <div className="logo">TM</div>
      {ITEMS.map((i) => (
        <button key={i.id} className={`nav ${view === i.id ? "active" : ""}`} onClick={() => onChange(i.id)} aria-current={view === i.id}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={i.d} /></svg>
          {i.label}
        </button>
      ))}
    </nav>
  );
}
