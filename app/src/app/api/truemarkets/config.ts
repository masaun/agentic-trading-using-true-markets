/** Connection settings for True Markets. The app trades on mainnet only, with real funds. */
const PRODUCTION = "https://api.truemarkets.co";
const CREDENTIALS = ["TM_ORGANIZATION_ID", "TM_API_KEY_ID", "TM_API_PRIVATE_KEY"] as const;

export function gatewayUrl(): string {
  const url = process.env.TM_BASE_URL || PRODUCTION;
  // UAT is True Markets' sandbox: paper balances and no real settlement.
  if (/\buat\b/i.test(new URL(url).hostname)) {
    throw new Error("TM_BASE_URL points to the True Markets UAT sandbox. This app uses production only: remove TM_BASE_URL.");
  }
  return url;
}

/** Names of the required settings that are empty. Public data works without them; accounts and orders do not. */
export const missingCredentials = (): string[] => CREDENTIALS.filter((name) => !process.env[name]);
