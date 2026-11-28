/**
 * TrueMarketsWalletRegistry on Base mainnet (contracts/): which True Markets wallets belong to a connected wallet.
 * The server only reads the chain and signs approvals; the connected wallet sends the transaction and pays the fee.
 */
import { base58 } from "@scure/base";
import { BaseError, ContractFunctionRevertedError, createPublicClient, encodeFunctionData, getAddress, http, isAddress, parseAbi, toHex, zeroHash, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base } from "viem/chains";
import { evmChain } from "../truemarkets/chains";
import type { StoredUser } from "../truemarkets/store";
import type { RegistryInfo } from "@/components/types";

const abi = parseAbi([
  "struct Link { address evmWallet; uint64 linkedAt; bytes32 solanaWallet; }",
  "function linkOf(address connectedWallet) view returns (Link)",
  "function link(address evmWallet, bytes32 solanaWallet, uint256 deadline, bytes signature)",
  "error ZeroAddress()",
  "error AttestationExpired(uint256 deadline)",
  "error InvalidAttestation()",
  "error AlreadyLinked(address connectedWallet)",
  "error WalletTaken(address evmWallet)",
]);

/** How long an approval can be used. */
const TTL_SECONDS = 10 * 60;

const REVERTS: Record<string, string> = {
  InvalidAttestation: "The registry refused the server's approval: WALLET_REGISTRY_ATTESTOR_PRIVATE_KEY does not match the contract's attestor.",
  WalletTaken: "This True Markets wallet is already linked to another address on Base.",
  AlreadyLinked: "This address is already linked on Base. Reload to see the record.",
};

export class RegistryError extends Error {}

/** Undefined while the registry is not configured. */
export function registryConfig() {
  const address = process.env.WALLET_REGISTRY_ADDRESS?.trim();
  const key = process.env.WALLET_REGISTRY_ATTESTOR_PRIVATE_KEY?.trim();
  if (!address || !key) return;
  if (!isAddress(address)) throw new RegistryError("WALLET_REGISTRY_ADDRESS is not a valid address.");
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new RegistryError("WALLET_REGISTRY_ATTESTOR_PRIVATE_KEY must be 0x followed by 64 hex characters.");
  return { address: getAddress(address), key: key as Hex };
}

export const baseClient = () => createPublicClient({ chain: base, transport: http(process.env.BASE_RPC_URL || undefined) });

/** The last address seen with code. Only a positive answer is kept, so a later deployment needs no restart. */
let deployedAt: Address | undefined;

/** False while nothing is deployed at the configured address, e.g. one printed by a simulation without `--broadcast`. */
export async function registryDeployed(address: Address) {
  if (deployedAt === address) return true;
  if (!(await baseClient().getCode({ address }))) {
    console.warn(`Wallet registry is off: no contract at WALLET_REGISTRY_ADDRESS ${address} on Base.`);
    return false;
  }
  deployedAt = address;
  return true;
}

/** The True Markets wallets of an account, as the contract stores them. */
export function tradingWallets(user: StoredUser) {
  const evm = user.wallets.find((w) => w.chain_family === "evm")?.address;
  if (!evm || !isAddress(evm, { strict: false })) throw new RegistryError("This account has no True Markets EVM wallet.");
  const solana = user.wallets.find((w) => w.chain_family === "solana")?.address;
  return { evmWallet: getAddress(evm), solanaWallet: solana ? solanaKey(solana) : zeroHash };
}

/** A Solana address is a base58 public key of 32 bytes. */
function solanaKey(address: string): Hex {
  const bytes = base58.decode(address);
  if (bytes.length !== 32) throw new RegistryError("The True Markets Solana address is not a 32-byte key.");
  return toHex(bytes);
}

/**
 * Compares the registry with the account. With `prepare`, an unlinked wallet also gets the transaction to send.
 * `user` must be the account of `owner`, taken from the server's store: the wallets are never read from a request.
 */
export async function registryInfo(config: NonNullable<ReturnType<typeof registryConfig>>, owner: Address, user: StoredUser, prepare: boolean): Promise<RegistryInfo> {
  if (user.externalWallet.toLowerCase() !== owner.toLowerCase()) throw new RegistryError("Only a wallet's own account can be recorded.");
  const { evmWallet, solanaWallet } = tradingWallets(user);
  const client = baseClient();
  const chain = evmChain("base")!;
  const url = `${chain.explorer}/address/${config.address}#readContract`;

  const record = await client.readContract({ address: config.address, abi, functionName: "linkOf", args: [owner] });
  if (record.linkedAt !== 0n) {
    const same = getAddress(record.evmWallet) === evmWallet && record.solanaWallet.toLowerCase() === solanaWallet.toLowerCase();
    return { status: same ? "linked" : "mismatch", url };
  }
  if (!prepare) return { status: "unlinked", url };

  const deadline = BigInt(Math.floor(Date.now() / 1000) + TTL_SECONDS);
  const signature = await privateKeyToAccount(config.key).signTypedData({
    domain: { name: "TrueMarketsWalletRegistry", version: "1", chainId: base.id, verifyingContract: config.address },
    types: {
      LinkWallet: [
        { name: "connectedWallet", type: "address" },
        { name: "evmWallet", type: "address" },
        { name: "solanaWallet", type: "bytes32" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "LinkWallet",
    message: { connectedWallet: owner, evmWallet, solanaWallet, deadline },
  });
  const args = [evmWallet, solanaWallet, deadline, signature] as const;
  // A dry run first, so the user is never asked to pay for a transaction that would revert.
  try {
    await client.simulateContract({ address: config.address, abi, functionName: "link", args, account: owner });
  } catch (e) {
    const revert = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
    const name = revert instanceof ContractFunctionRevertedError ? revert.data?.errorName : undefined;
    if (name && REVERTS[name]) throw new RegistryError(REVERTS[name]);
    throw e;
  }
  return { status: "unlinked", url, link: { chain, to: config.address, data: encodeFunctionData({ abi, functionName: "link", args }) } };
}
