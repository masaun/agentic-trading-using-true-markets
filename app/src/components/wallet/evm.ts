/** Calls to a browser wallet through its EIP-1193 provider. */
import { encodeFunctionData, erc20Abi, formatUnits, getAddress, isAddressEqual, numberToHex, parseUnits, stringToHex, type Address, type Hex } from "viem";
import type { DepositAsset, EvmChain } from "@/components/types";
import type { Eip1193Provider } from "./eip6963";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function walletError(e: any): string {
  if (e?.code === 4001) return "Request rejected in your wallet.";
  if (e?.code === -32002) return "Your wallet already has a request open. Open the wallet to continue.";
  return e?.data?.message ?? e?.shortMessage ?? e?.message ?? "The wallet request failed.";
}

/** The account the wallet is currently using. Prompts the user to connect if needed. */
export async function requestAccount(provider: Eip1193Provider): Promise<Address> {
  const accounts: string[] = await provider.request({ method: "eth_requestAccounts" });
  if (!accounts?.[0]) throw new Error("The wallet did not share an account.");
  return getAddress(accounts[0]);
}

export const chainId = async (provider: Eip1193Provider) => Number(await provider.request({ method: "eth_chainId" }));

export function signMessage(provider: Eip1193Provider, address: Address, message: string): Promise<Hex> {
  return provider.request({ method: "personal_sign", params: [stringToHex(message), address] });
}

export async function switchChain(provider: Eip1193Provider, chain: EvmChain) {
  if ((await chainId(provider)) === chain.id) return;
  const params = [{ chainId: numberToHex(chain.id) }];
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params });
  } catch (e: any) {
    // 4902: the wallet does not know the chain yet.
    if (e?.code !== 4902 && e?.data?.originalError?.code !== 4902) throw e;
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [{ ...params[0], chainName: chain.name, nativeCurrency: chain.nativeCurrency, rpcUrls: chain.rpcUrls, blockExplorerUrls: chain.explorer ? [chain.explorer] : undefined }],
    });
    await provider.request({ method: "wallet_switchEthereumChain", params });
  }
  if ((await chainId(provider)) !== chain.id) throw new Error(`Switch your wallet to ${chain.name} and try again.`);
}

/** Token balance of `owner` on the wallet's current chain. */
export async function walletBalance(provider: Eip1193Provider, asset: DepositAsset, owner: Address): Promise<bigint> {
  const result: Hex = asset.token
    ? await provider.request({ method: "eth_call", params: [{ to: asset.token, data: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [owner] }) }, "latest"] })
    : await provider.request({ method: "eth_getBalance", params: [owner, "latest"] });
  return result === "0x" ? 0n : BigInt(result);
}

export function parseAmount(amount: string, decimals: number): bigint {
  if (!/^\d+(\.\d+)?$/.test(amount)) throw new Error("Enter an amount such as 25 or 0.5.");
  if ((amount.split(".")[1]?.length ?? 0) > decimals) throw new Error(`This asset has at most ${decimals} decimal places.`);
  const units = parseUnits(amount, decimals);
  if (units <= 0n) throw new Error("The amount must be greater than zero.");
  return units;
}

/** Sends `amount` of the asset from the signed-in wallet to the True Markets wallet. Resolves with the tx hash. */
export async function sendDeposit(provider: Eip1193Provider, { asset, owner, to, amount }: { asset: DepositAsset; owner: Address; to: Address; amount: string }): Promise<Hex> {
  const units = parseAmount(amount, asset.decimals);
  const active = await requestAccount(provider);
  if (!isAddressEqual(active, owner)) throw new Error(`Switch your wallet to the account you signed in with (${owner}).`);
  await switchChain(provider, asset.evm);
  const held = await walletBalance(provider, asset, owner);
  if (units > held) throw new Error(`Your wallet holds ${formatUnits(held, asset.decimals)} ${asset.symbol} on ${asset.evm.name}.`);
  const tx = asset.token
    ? { from: owner, to: asset.token, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, units] }), value: "0x0" }
    : { from: owner, to, value: numberToHex(units) };
  return provider.request({ method: "eth_sendTransaction", params: [tx] });
}

/** Asks the signed-in wallet to send a contract call on `chain`. Resolves with the tx hash. */
export async function sendCall(provider: Eip1193Provider, { chain, owner, to, data, value = "0x0" }: { chain: EvmChain; owner: Address; to: Address; data: Hex; value?: Hex }): Promise<Hex> {
  const active = await requestAccount(provider);
  if (!isAddressEqual(active, owner)) throw new Error(`Switch your wallet to the account you signed in with (${owner}).`);
  await switchChain(provider, chain);
  return provider.request({ method: "eth_sendTransaction", params: [{ from: owner, to, data, value }] });
}

/** Waits up to two minutes for the receipt. "pending" means it has not been mined yet, not that it failed. */
export async function waitForReceipt(provider: Eip1193Provider, chain: EvmChain, hash: Hex): Promise<"success" | "reverted" | "pending"> {
  for (let i = 0; i < 60; i++) {
    await sleep(2000);
    try {
      // After a chain switch the wallet would be asked about the wrong chain.
      if ((await chainId(provider)) !== chain.id) continue;
      const receipt = await provider.request({ method: "eth_getTransactionReceipt", params: [hash] });
      if (receipt) return Number(receipt.status) === 1 ? "success" : "reverted";
    } catch {
      /* a failed poll says nothing about the transaction: try again */
    }
  }
  return "pending";
}
