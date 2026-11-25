const PATHS = {
  deposit: "M12 4v12M7 11l5 5 5-5M5 20h14",
  withdraw: "M12 16V4M7 9l5-5 5 5M5 20h14",
  copy: "M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3",
  check: "M5 12l5 5 9-10",
  user: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21c0-4 3.6-6 8-6s8 2 8 6",
  portfolio: "M3 8h18v12H3zM8 8V4h8v4",
  history: "M12 8v5l3 2M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5",
  signOut: "M4 4v16M9 12h11M15 7l5 5-5 5",
};

export type IconName = keyof typeof PATHS;

export default function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  );
}
