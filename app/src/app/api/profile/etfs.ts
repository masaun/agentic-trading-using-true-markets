import type { Profile } from "@/components/types";

/** Built-in summaries for common ETFs: they rarely have a company-style entry in public sources.
 *  Only long-standing facts belong here (no fees, holdings or prices). */
function etf(name: string, issuer: string, tracks: string, launched: string, website: string, description: string): Profile {
  return {
    name,
    kind: "ETF",
    description,
    website,
    facts: [
      { label: "Issuer", value: issuer },
      { label: "Tracks", value: tracks },
      { label: "Launched", value: launched },
    ],
    source: { label: "Built-in ETF summary" },
  };
}

export const ETFS: Record<string, Profile> = {
  SPY: etf("SPDR S&P 500 ETF Trust", "State Street", "S&P 500 Index", "1993", "https://www.ssga.com",
    "An exchange-traded fund that seeks to match the performance of the S&P 500, an index of large U.S. companies. It was the first ETF listed in the United States and is one of the most heavily traded."),
  QQQ: etf("Invesco QQQ", "Invesco", "Nasdaq-100 Index", "1999", "https://www.invesco.com",
    "An exchange-traded fund that tracks the Nasdaq-100, an index of the largest non-financial companies listed on Nasdaq. It is weighted toward technology and other growth sectors."),
  VOO: etf("Vanguard S&P 500 ETF", "Vanguard", "S&P 500 Index", "2010", "https://investor.vanguard.com",
    "An exchange-traded fund that tracks the S&P 500, giving broad exposure to large U.S. companies across sectors through a single holding."),
  IWM: etf("iShares Russell 2000 ETF", "BlackRock (iShares)", "Russell 2000 Index", "2000", "https://www.ishares.com",
    "An exchange-traded fund that tracks the Russell 2000, an index of about 2,000 small-capitalisation U.S. companies. It is widely used as a gauge of small-cap performance."),
  GLD: etf("SPDR Gold Shares", "World Gold Council (marketed by State Street)", "Price of gold bullion", "2004", "https://www.spdrgoldshares.com",
    "An exchange-traded fund backed by physical gold bullion. Its shares aim to reflect the price of gold, less the trust's expenses, without the holder having to store the metal."),
};
