/**
 * "Withdraw funds" and "Move funds to connected wallet" do not say where the money comes from: the True Markets wallet
 * and Aave V4 can both send to the connected wallet. This reads such a request without the LLM and, when the source,
 * asset or amount is missing, asks the user with the choices their balances allow.
 */
import { loadMarkets, loadPosition } from "../lending/aave";
import { holdings } from "../lending/service";
import type { StoredUser } from "../truemarkets/store";
import type { AskOption } from "./types";

export interface Withdrawal {
  source?: "truemarkets" | "aave";
  /** Upper case. Absent for "funds", "money", "everything". */
  symbol?: string;
  /** A number as the user wrote it (without commas), or "all". */
  amount?: string;
  /** The amount was written in dollars, so it can only mean USDC. */
  dollars?: boolean;
}

const VERB = /^(?:(?:please|pls|hey|ok|okay|can you|could you|i want to|i need to|i would like to|i'd like to|let me|help me)[\s,]+)*(?:withdraw|move|transfer|send|take out|pull out|cash out)\b/;
const FROM_AAVE = /\b(?:(?:from|out of|off)\s+)?(?:(?:my|the)\s+)?(?:aave(?:\s*v4)?(?:\s+collateral)?|collateral(?:\s+(?:from|on)\s+aave(?:\s*v4)?)?)\b/g;
const FROM_TRUE_MARKETS = /\b(?:from|out of|off)\s+(?:(?:my|the)\s+)?(?:true ?markets|gateway)(?:\s+(?:gateway\s+)?(?:wallet|account))?\b/g;
const TO_CONNECTED = /\b(?:in)?to\s+(?:(?:my|the)\s+)?(?:(?:connected|browser|external)\s+wallet|wallet)\b/g;
/** Words that name no particular asset. */
const FILLER = new Set("please pls hey ok okay can you could i want need would like i'd let me help withdraw move transfer send take pull cash out my the a some of all everything entire whole max amount balance fund funds money asset assets token tokens stock stocks share shares crypto now back it them".split(" "));

/**
 * Reads a withdrawal or a move towards the connected wallet. Returns undefined for anything else, including a
 * sentence with words it does not know (another destination, a question, two assets): the LLM reads those.
 */
export function readWithdrawal(prompt: string): Withdrawal | undefined {
  let text = prompt.trim().toLowerCase().replace(/[.!?]+$/, "");
  if (!VERB.test(text)) return undefined;
  const found = (re: RegExp) => {
    const before = text;
    text = text.replace(re, " ");
    return text !== before;
  };
  const toConnected = found(TO_CONNECTED);
  const fromTrueMarkets = found(FROM_TRUE_MARKETS);
  const fromAave = found(FROM_AAVE);
  if (fromTrueMarkets && fromAave) return undefined;

  const words = text.split(/\s+/).filter(Boolean);
  const numbers = words.filter((w) => /^\$?(?:\d[\d,]*(?:\.\d+)?|\.\d+)$/.test(w));
  const rest = words.filter((w) => !numbers.includes(w) && !FILLER.has(w.replace(/,$/, "")));
  if (numbers.length > 1 || rest.length > 1 || (rest[0] && !/^[a-z]{2,6}$/.test(rest[0]))) return undefined;
  const all = /\b(?:all|everything|entire|whole|max)\b/.test(text);
  const symbol = rest[0]?.toUpperCase();
  return {
    source: fromAave ? "aave" : fromTrueMarkets || (toConnected && symbol) ? "truemarkets" : undefined,
    symbol: symbol === "USD" ? "USDC" : symbol,
    amount: numbers[0]?.replace(/[$,]/g, "") ?? (all ? "all" : undefined),
    dollars: numbers[0]?.startsWith("$"),
  };
}

/** Nothing is left to ask: the source, the asset and the amount are all known. */
export const isComplete = (w: Withdrawal) => !!(w.source && w.symbol && w.amount);

const qty = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 8 });
const MAX_OPTIONS = 8;

/**
 * The question for an incomplete withdrawal. Each option is a full order the user can send with one click. Read-only:
 * it quotes and moves nothing. Returns undefined when the named asset is not one the Agent can move, so that the
 * usual path explains why.
 */
export async function askWithdrawal(user: StoredUser, w: Withdrawal): Promise<{ question: string; options: AskOption[] } | undefined> {
  const markets = await loadMarkets();
  if (w.symbol && !markets.some((m) => m.symbol.toUpperCase() === w.symbol)) return undefined;
  const wanted = (symbol: string) => (!w.symbol || symbol === w.symbol) && (!w.dollars || symbol === "USDC");
  const amount = w.amount ?? "all";
  const options: AskOption[] = [];
  let aaveUnread = false;

  if (w.source !== "aave") {
    for (const h of await holdings(user, markets)) {
      const symbol = h.market.symbol.toUpperCase();
      if (h.tm <= 0 || !wanted(symbol)) continue;
      options.push({
        label: `True Markets wallet: ${amount} ${symbol} (holds ${qty(h.tm)})`,
        prompt: `Move ${amount} ${symbol} from my True Markets wallet to my connected wallet`,
      });
    }
  }
  if (w.source !== "truemarkets") {
    const position = await loadPosition(user.externalWallet as `0x${string}`).catch(() => undefined);
    aaveUnread = !position;
    for (const s of position?.supplies ?? []) {
      const symbol = s.symbol.toUpperCase();
      if (s.withdrawable <= 0 || !wanted(symbol)) continue;
      options.push({
        label: `Aave V4: ${amount} ${symbol} (${qty(s.withdrawable)} withdrawable)`,
        prompt: `Withdraw ${amount} ${symbol} from Aave`,
      });
    }
  }

  const what = w.symbol ?? "funds";
  const where = w.source === "aave" ? "Aave V4" : w.source === "truemarkets" ? "your True Markets wallet" : "your True Markets wallet or Aave V4";
  const unread = aaveUnread ? " I could not read your Aave position just now." : "";
  const other = "For other assets, use Withdraw in your wallet menu.";
  if (!options.length) {
    return {
      question: `I found no ${what} that I can withdraw from ${where} on Base.${unread} I can move bStocks and USDC out of your True Markets wallet, and take bStock collateral back from Aave. ${other} Nothing has been moved.`,
      options: [],
    };
  }
  const ask = w.source
    ? `What should I withdraw from ${where}? It arrives in your connected wallet.`
    : `Where should I withdraw ${what} from: your True Markets wallet, or your collateral on Aave V4? Either way it arrives in your connected wallet.`;
  return {
    question: `${ask}${unread} Pick one below, or type the full order with your own amount. ${other} Nothing has been moved.`,
    options: options.slice(0, MAX_OPTIONS),
  };
}
