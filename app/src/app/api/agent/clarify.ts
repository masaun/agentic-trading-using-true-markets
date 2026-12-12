/**
 * Where funds come from, and where they go.
 *
 * Three places can send or receive funds, and "withdraw", "deposit", "move" and "lend" name none of them on their own:
 *   - the True Markets (gateway) wallet,
 *   - the connected wallet (the user's browser wallet),
 *   - Aave V4 on Base (the Coinbase Stocks market).
 * This reads such a prompt without the LLM, works out both ends, and either
 *   - asks the user (with one button per possible answer) when an end, the asset or the amount is not clear,
 *   - explains that the Agent cannot make that move, or
 *   - hands back the exact `lend` command, so that the model never has to guess.
 */
import { loadMarkets, loadPosition } from "../lending/aave";
import { ETH_MARKET, holdings } from "../lending/service";
import type { StoredUser } from "../truemarkets/store";
import type { AskOption } from "./types";

export type Place = "truemarkets" | "wallet" | "aave";
type Verb = "withdraw" | "deposit" | "move" | "lend";

export interface Route {
  verb: Verb;
  from?: Place;
  to?: Place;
  /** Upper case. Absent for "funds", "money", "everything". */
  symbol?: string;
  /** A number as the user wrote it (without commas), or "all". */
  amount?: string;
  /** The amount was written in dollars, so it can only mean USDC. */
  dollars?: boolean;
}

export const PLACE: Record<Place, string> = { truemarkets: "your True Markets wallet", wallet: "your connected wallet", aave: "Aave V4" };
/** How a place is written in a prompt the Agent can read back. */
const SAY: Record<Place, string> = { truemarkets: "my True Markets wallet", wallet: "my connected wallet", aave: "Aave" };

const VERBS: [RegExp, Verb][] = [
  [/^(?:withdraw\b|(?:take|pull|cash)\b.*\bout\b)/, "withdraw"],
  [/^(?:deposit|put|add)\b/, "deposit"],
  [/^(?:move|transfer|send)\b/, "move"],
  [/^(?:lend|supply|stake)\b/, "lend"],
];
const POLITE = /^(?:(?:please|pls|hey|ok|okay|can you|could you|i want to|i need to|i would like to|i'd like to|let me|help me)[\s,]+)*/;
const NAME: Record<Place, string> = {
  truemarkets: "true ?markets?(?:'s)?(?:\\s+(?:gateway\\s+)?(?:wallet|account))?|gateway(?:\\s+wallet)?",
  wallet: "(?:connected|browser|external)\\s+wallet|wallet",
  aave: "aave(?:\\s*v?4)?(?:\\s+(?:market|collateral))?|coinbase stocks(?:\\s+market)?|collateral",
};
/** Words that name no particular asset. */
const FILLER = new Set("please pls hey ok okay can you could i want need would like i'd let me help withdraw deposit move transfer send lend supply stake add take pull cash out put my the a some of all everything entire whole max amount balance fund funds money asset assets token tokens stock stocks share shares crypto now back it them as and just".split(" "));

/**
 * Reads a withdrawal, deposit, move or loan. Returns undefined for anything else, including a sentence with words it
 * does not know (another destination, a question, two assets): the LLM reads those.
 */
export function readRoute(prompt: string): Route | undefined {
  let text = prompt.trim().toLowerCase().replace(/[.!?]+$/, "");
  text = text.replace(POLITE, "");
  // Base is the only chain here, so naming it changes nothing. Any other chain is left to the model, and refused there.
  text = text.replace(/\b(?:on|in|via)\s+base(?:\s+(?:network|chain|mainnet))?\b/g, " ");
  const verb = VERBS.find(([re]) => re.test(text))?.[1];
  if (!verb) return undefined;

  // Each place, with the direction of the word before it ("from", "to"), if any.
  const ends: { place: Place; dir?: "from" | "to" }[] = [];
  for (const place of Object.keys(NAME) as Place[]) {
    const re = new RegExp(`(?:\\b(from|out of|off|to|into|onto|in|on|as)\\s+)?(?:(?:my|the)\\s+)?\\b(?:${NAME[place]})\\b`, "g");
    text = text.replace(re, (_m, prep?: string) => {
      ends.push({ place, dir: prep === "from" || prep === "out of" || prep === "off" ? "from" : prep === "to" || prep === "into" || prep === "onto" || prep === "as" ? "to" : undefined });
      return " ";
    });
  }
  // "wallet" alone also matched inside the longer names above, which were removed first only if listed first. Keep one.
  const route: Route = { verb };
  const loose: Place[] = [];
  for (const { place, dir } of ends) {
    if (dir === "from") { if (route.from) return undefined; route.from = place; }
    else if (dir === "to") { if (route.to) return undefined; route.to = place; }
    else loose.push(place);
  }
  // A place with no "from" or "to" in front: "withdraw my NVDAC collateral", "lend in Aave". The verb says which end it is.
  for (const place of loose) {
    const end = verb === "withdraw" || verb === "move" ? "from" : "to";
    if (route[end] && route[end] !== place) return undefined;
    route[end] = place;
  }

  const words = text.split(/\s+/).filter(Boolean);
  const numbers = words.filter((w) => /^\$?(?:\d[\d,]*(?:\.\d+)?|\.\d+)$/.test(w));
  const rest = words.filter((w) => !numbers.includes(w) && !FILLER.has(w.replace(/,$/, "")));
  if (numbers.length > 1 || rest.length > 1 || (rest[0] && !/^[a-z]{2,6}$/.test(rest[0]))) return undefined;
  const all = /\b(?:all|everything|entire|whole|max)\b/.test(text);
  const symbol = rest[0]?.toUpperCase();
  Object.assign(route, {
    symbol: symbol === "USD" ? "USDC" : symbol,
    amount: numbers[0]?.replace(/[$,]/g, "") ?? (all ? "all" : undefined),
    dollars: numbers[0]?.startsWith("$"),
  });
  return implied(route);
}

/**
 * Fills in an end that the verb or the other end settles. Only one place can ever be on the other side:
 * Aave takes funds from the connected wallet and pays out to it, and a withdrawal goes to the user's own wallet.
 * Everything else stays unknown, and is asked.
 */
function implied(r: Route): Route {
  const { verb } = r;
  // A withdrawal is always paid to the user's own wallet.
  if (verb === "withdraw") r.to ??= "wallet";
  if (verb === "lend") {
    r.to ??= "aave";
    r.from ??= "wallet";
  }
  // "Withdraw … to Aave" and "Deposit … from Aave" contradict themselves: nothing is implied, and the user is asked.
  const out = verb === "withdraw" || verb === "move";
  const into = verb === "deposit" || verb === "move" || verb === "lend";
  if (into && r.to === "aave") r.from ??= "wallet";
  if (into && r.to === "truemarkets") r.from ??= "wallet";
  if (out && (r.from === "aave" || r.from === "truemarkets")) r.to ??= "wallet";
  // ETH is never in Aave, so with one end named the other is settled: it is held in the two wallets only.
  if (r.symbol === "ETH") {
    if (r.to === "wallet") r.from ??= "truemarkets";
    if (r.from === "wallet") r.to ??= "truemarkets";
    if (verb === "deposit") { r.from ??= "wallet"; r.to ??= "truemarkets"; }
  }
  return r;
}

type Step = "transfer" | "send" | "deposit" | "withdraw";
/** The moves the Agent can quote, by their two ends. */
const ROUTES: { from: Place; to: Place; step: Step; say: (amount: string, symbol: string) => string; what: string }[] = [
  { from: "truemarkets", to: "wallet", step: "transfer", say: (a, s) => `Move ${a} ${s} from ${SAY.truemarkets} to ${SAY.wallet}`, what: "ETH, USDC and bStocks" },
  { from: "wallet", to: "aave", step: "deposit", say: (a, s) => `Lend ${a} ${s} from ${SAY.wallet} to Aave`, what: "bStocks" },
  { from: "aave", to: "wallet", step: "withdraw", say: (a, s) => `Withdraw ${a} ${s} from Aave to ${SAY.wallet}`, what: "bStocks" },
  { from: "wallet", to: "truemarkets", step: "send", say: (a, s) => `Deposit ${a} ${s} from ${SAY.wallet} to ${SAY.truemarkets}`, what: "ETH and USDC" },
];
const OTHER_ASSETS = "For other tokens or other chains, open the wallet menu: Withdraw and Deposit.";
/** Which assets each move can carry. ETH is only ever moved between the two wallets: Aave takes bStocks as collateral. */
const carries = (step: Step, symbol: string, bStock: boolean, usdc: boolean) =>
  step === "transfer" ? bStock || usdc || symbol === "ETH" : step === "send" ? usdc || symbol === "ETH" : bStock;

const qty = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 8 });
const MAX_OPTIONS = 8;

export type Plan =
  /** Nothing is unclear: run this command. */
  | { kind: "run"; command: string[] }
  /** Ask the user. `options` may be empty. */
  | { kind: "ask"; question: string; options: AskOption[] }
  /** The Agent cannot do it. Nothing to wait for. */
  | { kind: "explain"; text: string; options?: AskOption[] };

const ends = (r: Route) => `${r.from ? PLACE[r.from] : "somewhere"} → ${r.to ? PLACE[r.to] : "somewhere"}`;

/** What to do with a prompt that moves funds between the three places. Read-only: it quotes and moves nothing. */
export async function planRoute(user: StoredUser, r: Route): Promise<Plan | undefined> {
  const markets = await loadMarkets();
  const isStock = (s: string) => markets.some((m) => m.symbol.toUpperCase() === s && !/^USDC?$/i.test(m.symbol));
  const bStocks = markets.filter((m) => !/^USDC?$/i.test(m.symbol));
  // An amount in dollars can only be USDC. "Withdraw $5 of NVDAC" is for the model.
  if (r.dollars && r.symbol && r.symbol !== "USDC") return undefined;
  const symbol = r.dollars ? "USDC" : r.symbol;

  // 0. The verb and the ends do not fit each other. Ask, with the moves that do exist.
  const clash = clashing(r);
  if (clash) return choose(user, markets, { ...r, from: undefined, to: undefined }, clash.routes, clash.text);

  // 1. Both ends known: is there such a move?
  if (r.from && r.to) {
    const route = ROUTES.find((x) => x.from === r.from && x.to === r.to);
    if (route) {
      if (symbol && !carries(route.step, symbol, isStock(symbol), symbol === "USDC")) {
        const stocks = bStocks.map((m) => m.symbol.toUpperCase()).join(", ");
        return { kind: "explain", text: symbol === "ETH"
          ? `ETH can't go into or out of Aave: its Coinbase Stocks market takes bStocks (${stocks}) as collateral only. ETH can move between ${PLACE.truemarkets} and ${PLACE.wallet}. Nothing has been moved.`
          : route.step === "transfer" || route.step === "send"
            ? `I can't move ${symbol} ${route.step === "send" ? "into" : "out of"} ${PLACE.truemarkets} here: I move ${route.what}${route.step === "transfer" ? ` (bStocks: ${stocks})` : ""} only. ${OTHER_ASSETS} Nothing has been moved.`
            : `${symbol} is not a bStock that Aave V4 lists on Base (${stocks}). Nothing has been moved.` };
      }
      if (symbol && r.amount) {
        return { kind: "run", command: ["lend", route.step, symbol, r.amount] };
      }
      return choose(user, markets, r, [route]);
    }
    // No direct move between these two: say which two steps get there.
    if (r.from === "truemarkets" && r.to === "aave") {
      return stepwise(user, markets, r, [ROUTES[0]], `I can't move funds from ${PLACE.truemarkets} straight into Aave. It takes two orders: first move them to ${PLACE.wallet}, then lend them from there.`);
    }
    return stepwise(user, markets, r, [ROUTES[2]], `I can't move funds from Aave straight to ${PLACE.truemarkets}. First withdraw them to ${PLACE.wallet}, then deposit them from there into your True Markets wallet.`);
  }

  // 2. An end is unknown. Ask, offering each move that fits what was said.
  const fits = ROUTES.filter((x) => (!r.from || x.from === r.from) && (!r.to || x.to === r.to)
    && (r.verb !== "withdraw" || (x.step !== "deposit" && x.step !== "send"))
    && (r.verb !== "deposit" || x.step === "deposit" || x.step === "send")
    && (r.verb !== "lend" || x.step === "deposit"));
  return choose(user, markets, r, fits);
}

/**
 * Prompts whose verb and ends cannot both be meant.
 * "Withdraw" pays out to the connected wallet; "deposit" and "lend" put funds in; a move has two different ends.
 */
function clashing(r: Route): { routes: typeof ROUTES; text: string } | undefined {
  const { verb, from, to } = r;
  if (from && from === to) return { routes: ROUTES, text: `You named ${PLACE[from]} for both ends.` };
  if (verb === "withdraw" && to && to !== "wallet") return { routes: ROUTES, text: `“Withdraw” pays out to your connected wallet, but you named ${PLACE[to]}. Putting funds into Aave is “lend”, and into your True Markets wallet is “deposit”.` };
  if (verb === "withdraw" && from === "wallet") return { routes: ROUTES, text: `“Withdraw” takes funds out of your True Markets wallet or Aave, not out of your connected wallet. Lending moves funds from it.` };
  if (verb === "deposit" && from === "aave") return { routes: [ROUTES[2]], text: `“Deposit” puts funds in, and funds in Aave can only be withdrawn to your connected wallet.` };
  if (verb === "deposit" && from === "truemarkets" && (!to || to === "wallet")) return { routes: [ROUTES[0]], text: `From your True Markets wallet, funds go to your connected wallet first. Aave takes them only from there, so lending is a second order.` };
  if (verb === "deposit" && to === "wallet") return { routes: [ROUTES[0], ROUTES[2]], text: `“Deposit” puts funds into Aave or your True Markets wallet, not into your connected wallet. Moving funds out to it is a withdrawal.` };
  if (verb === "lend" && from && from !== "wallet") return { routes: [ROUTES[from === "aave" ? 2 : 0]], text: `Lending takes funds from your connected wallet, not from ${PLACE[from]}.` };
  return undefined;
}

/** One button per balance that one of the moves can act on. `lead` replaces the usual first sentence. */
async function choose(user: StoredUser, markets: Awaited<ReturnType<typeof loadMarkets>>, r: Route, routes: typeof ROUTES, lead?: string): Promise<Plan | undefined> {
  const symbol = r.dollars ? "USDC" : r.symbol;
  if (symbol && !routes.some((x) => carries(x.step, symbol, markets.some((m) => m.symbol.toUpperCase() === symbol && !/^USDC?$/i.test(m.symbol)), symbol === "USDC"))) {
    return { kind: "explain", text: `I can't move ${symbol} that way. I move ETH, USDC and bStocks between your wallets, and bStocks into and out of Aave. ${OTHER_ASSETS} Nothing has been moved.` };
  }
  const wanted = (s: string) => !symbol || s === symbol;
  const amount = r.amount ?? "all";
  const options: AskOption[] = [];
  let unread = false;

  const stocks = markets.filter((m) => !/^USDC?$/i.test(m.symbol));
  const held = routes.some((x) => x.from !== "aave") ? await holdings(user, [...markets, ETH_MARKET]) : [];
  const position = routes.some((x) => x.from === "aave") ? await loadPosition(user.externalWallet as `0x${string}`).catch(() => undefined) : undefined;
  unread = routes.some((x) => x.from === "aave") && !position;

  for (const x of routes) {
    const fit = (s: string) => carries(x.step, s, stocks.some((m) => m.symbol.toUpperCase() === s), s === "USDC");
    if (x.from === "truemarkets") {
      for (const h of held) {
        const s = h.market.symbol.toUpperCase();
        if (h.tm > 0 && wanted(s) && fit(s) && (!r.dollars || s === "USDC")) options.push({ label: `${PLACE.truemarkets} → ${PLACE.wallet}: ${amount} ${s} (holds ${qty(h.tm)})`, prompt: x.say(amount, s) });
      }
    } else if (x.from === "wallet") {
      for (const h of held) {
        const s = h.market.symbol.toUpperCase();
        if (h.wallet > 0 && wanted(s) && fit(s) && (!r.dollars || s === "USDC")) options.push({ label: `${PLACE.wallet} → ${x.to === "aave" ? "Aave V4" : PLACE.truemarkets}: ${amount} ${s} (holds ${qty(h.wallet)})`, prompt: x.say(amount, s) });
      }
    } else {
      for (const s of position?.supplies ?? []) {
        const sym = s.symbol.toUpperCase();
        if (s.withdrawable > 0 && wanted(sym)) options.push({ label: `Aave V4 → ${PLACE.wallet}: ${amount} ${sym} (${qty(s.withdrawable)} withdrawable)`, prompt: x.say(amount, sym) });
      }
    }
  }

  const what = symbol ?? "funds";
  const unreadNote = unread ? " I could not read your Aave position just now." : "";
  const verbs: Record<Verb, string> = { withdraw: "withdraw", deposit: "deposit", move: "move", lend: "lend" };
  const open = lead ? `${lead} What should I do?` : !r.from && !r.to ? `Where should I ${verbs[r.verb]} ${what} from, and where to?`
    : !r.from ? `Where should I ${verbs[r.verb]} ${what} from? It would go to ${PLACE[r.to!]}.`
    : !r.to ? `Where should I ${verbs[r.verb]} ${what} to? It would come from ${PLACE[r.from]}.`
    : r.symbol ? `How much ${what} should I move (${ends(r)})?` : `Which asset, and how much, should I move (${ends(r)})?`;
  // "Deposit" can also mean sending funds to the True Markets wallet, which only the wallet menu does.
  const depositNote = "";
  if (!options.length) {
    return { kind: "explain", text: `${lead ? `${lead} ` : ""}I found no ${what} to move${lead ? "" : ` (${ends(r)})`}.${unreadNote} I move ETH, USDC and bStocks between ${PLACE.truemarkets} and ${PLACE.wallet}, bStocks from ${PLACE.wallet} into Aave, and bStock collateral from Aave back to ${PLACE.wallet}. ${OTHER_ASSETS} Nothing has been moved.` };
  }
  return {
    kind: "ask",
    question: `${open}${unreadNote} Pick one below, or type the full order with both ends, for example “Move 1 NVDAC from my True Markets wallet to my connected wallet”.${depositNote} For other tokens or chains, use the wallet menu. Nothing has been moved.`,
    options: options.slice(0, MAX_OPTIONS),
  };
}

/** An explanation that ends with the first of the two orders as a button, if the user holds something for it. */
async function stepwise(user: StoredUser, markets: Awaited<ReturnType<typeof loadMarkets>>, r: Route, first: typeof ROUTES, text: string): Promise<Plan | undefined> {
  const plan = await choose(user, markets, r, first);
  return plan?.kind === "ask" ? { kind: "explain", text: `${text} Nothing has been moved. Start with the first order:`, options: plan.options } : { kind: "explain", text: `${text} Nothing has been moved.` };
}
