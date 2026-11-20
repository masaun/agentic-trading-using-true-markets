"use client";

export type View = "trade" | "portfolio" | "history";

const ITEMS: { id: View; label: string; d: string }[] = [
  { id: "trade", label: "Trade", d: "M3 17l6-6 4 4 8-8M15 7h6v6" },
  { id: "portfolio", label: "Portfolio", d: "M3 7h18v13H3zM8 7V4h8v3" },
  { id: "history", label: "History", d: "M12 8v5l3 2M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" },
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
