/** Time ranges of the price chart: what the buttons show and what is asked of the Market Data API. */
export const PERIODS = [
  { id: "1h", label: "1h", past: "past hour", every: "1-minute", window: "1h", resolution: "1m", step: 60, points: 61 },
  { id: "24h", label: "24h", past: "past 24 hours", every: "5-minute", window: "24h", resolution: "5m", step: 300, points: 289 },
  { id: "week", label: "Week", past: "past week", every: "Hourly", window: "7d", resolution: "1h", step: 3600, points: 169 },
  { id: "month", label: "Month", past: "past month", every: "4-hour", window: "30d", resolution: "4h", step: 14400, points: 181 },
  { id: "year", label: "Year", past: "past year", every: "Daily", window: "365d", resolution: "1d", step: 86400, points: 366 },
] as const;

export type Period = (typeof PERIODS)[number];
export type PeriodId = Period["id"];

export const DEFAULT_PERIOD: PeriodId = "year";

export const periodOf = (id: string | null): Period =>
  PERIODS.find((p) => p.id === id) ?? PERIODS.find((p) => p.id === DEFAULT_PERIOD)!;
