# True Markets Wallet Registry

A Solidity contract on **Base mainnet** that records which True Markets wallets belong to a connected (browser) wallet, and the [trading policy](#trading-policy) that wallet sets for them. When a user creates a True Markets wallet in the [app](../app/README.md#wallet-link-on-base), their connected wallet sends one transaction that stores the link, and saving on the app's [Policy page](../app/README.md#trading-policy) sends another. The app [accepts no order](../app/README.md#where-the-link-is-checked) until the link is recorded, and its [chat stays locked](../app/README.md#chat-lock) until a policy is saved too.

## Table of contents

- [Deployed contract](#deployed-contract)
- [How a link is made](#how-a-link-is-made)
- [Trading policy](#trading-policy)
- [Contract](#contract)
- [Setup and tests](#setup-and-tests)
- [Deploy to Base mainnet](#deploy-to-base-mainnet)
- [Security and privacy](#security-and-privacy)
- [What has been tested](#what-has-been-tested)
- [Reference](#reference)

## Deployed contract

**Deployed on Base mainnet**, with its source verified on BaseScan. To use it, [set the address in the app](#deploy-to-base-mainnet) (step 5).

| Contract | Network | Chain ID | Address (BaseScan) |
| --- | --- | --- | --- |
| `TrueMarketsWalletRegistry` | Base mainnet | 8453 | [`0x8bbf5d5bD4E0AFEC1dDf8F5e6b4146E0Ff196083`](https://basescan.org/address/0x8bbf5d5bD4E0AFEC1dDf8F5e6b4146E0Ff196083#code) |

## How a link is made

```mermaid
sequenceDiagram
  participant U as Connected wallet
  participant A as App (browser)
  participant S as Next.js server
  participant T as True Markets
  participant R as Registry (Base)
  A->>S: POST /api/account (Create True Markets wallet)
  S->>T: Create user
  T-->>S: EVM + Solana wallets
  A->>S: POST /api/registry
  S->>R: linkOf(owner), dry run of link()
  S-->>A: link() call data with the server's EIP-712 approval
  A->>U: Confirm transaction
  U->>R: link(evmWallet, solanaWallet, deadline, signature)
  R-->>R: Verify, store, emit WalletLinked
  A->>S: GET /api/registry (after confirmation)
  S->>R: linkOf(owner)
  S-->>A: linked (the server records the registry address)
  Note over A,R: Quotes, signatures and chat prompts need linkOf to show this link. The chat also needs a saved policy
```

A link needs two proofs:

| Proof | Shows that | Enforced by |
| --- | --- | --- |
| The connected wallet sends the transaction | Its owner agrees to the link | `msg.sender` |
| The app's **attestor** signs the four values below | True Markets created these wallets for that address | EIP-712 signature check |

Signed data: `LinkWallet(address connectedWallet,address evmWallet,bytes32 solanaWallet,uint256 deadline)`, domain `TrueMarketsWalletRegistry` version `1`, bound to the chain ID and contract address. The app's approvals expire after 10 minutes.

## Trading policy

The Policy page sends `setPolicy()` from the connected wallet, after the server validates the policy and dry-runs the call; the server then reads it back with `policyOf()`. The sequence and how the app enforces it: [app/README.md](../app/README.md#saving-and-reading).

A policy is stored under **(connected wallet, True Markets EVM wallet)**. The contract only keeps it: the app reads it and enforces it, and the contract cannot restrict orders itself.

| Property | How |
| --- | --- |
| Only the connected wallet can write it | Records are keyed by `msg.sender`. Neither the owner nor the attestor can create or change one |
| Tied to an attested True Markets wallet | `setPolicy` requires the caller's current link to name that `evmWallet` |
| Outlives the link | `unlink()` and `revoke()` leave the policy readable. It can be changed again only after relinking |
| Replaced as a whole | Each call overwrites every field and sets `updatedAt` to the block time |
| Readable by anyone | `policyOf` returns zeros (`updatedAt == 0`) when no policy was set |

| Field | Type | Meaning | Accepted |
| --- | --- | --- | --- |
| `enabled` | `bool` | False pauses all orders | Any |
| `sides` | `uint8` | Bits: 1 buy, 2 sell | 1 to 3 |
| `assetClasses` | `uint8` | Bits: 1 stock, 2 crypto | 1 to 3 |
| `anyChain` | `bool` | Every chain is allowed | True only with `chains == 0` |
| `chains` | `uint16` | Bits: 1 solana, 2 base, 4 robinhood, 8 hypercore-spot | Non-zero unless `anyChain`. The app ignores unknown bits, so they allow nothing |
| `maxOrderCents` | `uint64` | Limit per order, US cents | 0 = none |
| `dailyCents` | `uint64` | Limit per 24 hours, US cents | 0 = none |
| `dailyOrders` | `uint16` | Orders per 24 hours | 0 (none) to 100 |
| `allowedSymbols` | `bytes12[]` | Left-aligned ASCII tickers; empty = any | Up to 50, none zero |
| `blockedSymbols` | `bytes12[]` | Tickers that may not be traded | Up to 50, none zero |

Gas of `setPolicy`, measured on a local chain (the wallet also pays Base's L1 data fee):

| Tickers (allowed + blocked) | First save | Saving the same values again |
| --- | --- | --- |
| None | about 82,000 | about 42,000 |
| 5 + 5 | about 222,000 | about 63,000 |
| 50 + 50 | about 1,113,000 | about 226,000 |

## Contract

[TrueMarketsWalletRegistry.sol](src/TrueMarketsWalletRegistry.sol), built on OpenZeppelin `Ownable2Step`, `EIP712` and `ECDSA`. It is not upgradeable, holds no funds and grants no control over any wallet.

| Function | Who | Effect |
| --- | --- | --- |
| `link(evmWallet, solanaWallet, deadline, signature)` | Connected wallet | Stores the link (about 100,000 gas) |
| `unlink()` | Connected wallet | Removes its link, after which it can link again |
| `linkOf(connectedWallet)` | Anyone | `(evmWallet, linkedAt, solanaWallet)`; zeros if not linked |
| `connectedWalletOf(evmWallet)` | Anyone | Reverse lookup of a True Markets EVM wallet |
| `setPolicy(evmWallet, policy)` | Connected wallet, linked to `evmWallet` | Stores its [trading policy](#trading-policy) |
| `policyOf(connectedWallet, evmWallet)` | Anyone | `(policy, updatedAt)`; `updatedAt` is zero if never set |
| `linkDigest(...)` | Anyone | The EIP-712 digest the attestor signs |
| `setAttestor(newAttestor)` | Owner | Rotates the signing key; unused old approvals stop working |
| `revoke(connectedWallet)` | Owner | Removes a wrong link |
| `transferOwnership` / `acceptOwnership` | Owner / new owner | Two-step handover |

Rules: one link per connected wallet, and one connected wallet per True Markets EVM wallet. `solanaWallet` is the 32-byte public key (zero if none); it has no reverse lookup. Events: `WalletLinked`, `WalletUnlinked`, `PolicySet`, `AttestorChanged`. Errors for policies: `NotLinked`, `WalletMismatch`, `InvalidPolicy`.

## Setup and tests

Requires [Foundry](https://getfoundry.sh). Dependencies live in `lib/` (git-ignored):

```bash
cd contracts
git clone --depth 1 --branch v1.16.2 https://github.com/foundry-rs/forge-std lib/forge-std
git clone --depth 1 --branch v5.6.1 https://github.com/OpenZeppelin/openzeppelin-contracts lib/openzeppelin-contracts
forge test
```

## Deploy to Base mainnet

The registry [is already deployed](#deployed-contract): to use it, only step 5 applies. Follow every step to deploy your own. Deployment is a one-time, manual step: the app never deploys a contract. It costs real ETH: Foundry measures about 2.1M gas for this version. Check the cost the simulation prints before broadcasting.

1. Prepare three keys:

   | Key | Purpose | Where it lives |
   | --- | --- | --- |
   | Deployer | Pays for the deployment; needs a little ETH on Base | `DEPLOYER_PRIVATE_KEY` in `contracts/.env` |
   | Owner | Admin of the registry | Hardware wallet or multisig |
   | Attestor | Signs link approvals; **holds no funds** | Create with `cast wallet new`; the private key goes only into the app server's environment |

2. Create `.env` (an existing one is kept), restrict who can read it, and fill it in:

   ```bash
   cp -n .env.example .env
   chmod 600 .env
   ```

   | Variable | Value |
   | --- | --- |
   | `DEPLOYER_PRIVATE_KEY` | The deployer's private key: `0x` followed by 64 hex characters |
   | `REGISTRY_OWNER` | Owner address |
   | `REGISTRY_ATTESTOR` | Attestor **address** |
   | `BASE_RPC_URL` | Base mainnet RPC |
   | `ETHERSCAN_API_KEY` | Needed for `--verify` only |

3. Simulate, check the printed chain ID and the deployer, owner and attestor addresses, then broadcast and verify on Basescan. No `--account` or `--sender` is needed:

   ```bash
   # Simulation only
   forge script script/DeployTrueMarketsWalletRegistry.s.sol --rpc-url base

   # Actual deployment
   forge script script/DeployTrueMarketsWalletRegistry.s.sol --rpc-url base --broadcast --verify
   ```

4. Check the owner and attestor on-chain:

   ```bash
   cast call <REGISTRY> "owner()(address)" --rpc-url https://mainnet.base.org
   cast call <REGISTRY> "attestor()(address)" --rpc-url https://mainnet.base.org
   ```

5. Add to `app/.env.local` and restart the app. From then on, policies are saved to and read from the contract:

   ```bash
   WALLET_REGISTRY_ADDRESS=<REGISTRY>
   WALLET_REGISTRY_ATTESTOR_PRIVATE_KEY=<ATTESTOR_PRIVATE_KEY>
   BASE_RPC_URL=<your Base RPC>   # optional; the public endpoint is rate limited. Orders are checked against it
   ```

The script refuses chains other than Base mainnet (8453) and local Anvil (31337). Foundry writes deployment records to `broadcast/`, which is git-ignored, so record a new address in the [Deployed contract](#deployed-contract) table. A dry run (`forge script` without `--broadcast`) prints an address but deploys nothing.

## Security and privacy

- **The deployer key is stored in plain text** in `contracts/.env`. Git ignores the file, but anyone or any program that can read it can spend the account's funds. Use a dedicated key with only a little ETH, never the owner's or attestor's, and delete the value after deploying. A variable of the same name already set in your shell takes precedence over `.env`.
- **The record is public and permanent.** It ties the user's address to their True Markets wallets, and therefore to their deposits and trades on-chain. `unlink()` clears the current state but not past events or calldata. The app says so before creating a wallet, and the user can reject the transaction, but then cannot trade in the app.
- **Policies are public too**, including limits and ticker lists. Every earlier version stays in past calldata. The Policy page says so before saving.
- **A policy is only as binding as the app.** Anyone holding the signer key and API key can trade without reading it.
- **Trust.** The contract proves the connected wallet's consent; that the True Markets wallets are really theirs rests on the attestor. Whoever holds the attestor key can approve false links for their own transactions, including claiming someone else's True Markets wallet. If it leaks, call `setAttestor` and `revoke` the bad links.
- The owner can change the attestor and remove links, but cannot create or edit one directly. An owner who sets their own attestor can approve links, so protect that key too. Neither can write a policy.
- The contract has not been audited.

## What has been tested

On 2026-11-27: the Foundry tests (including fuzz tests of links and policies), and the app against a local chain with Base's chain ID: linking, saving and reading policies through a test wallet in a browser, direct contract writes, and an unreadable or wrong-network RPC. On 2026-11-26, before policies were added: a simulated deployment against Base mainnet and a browser run on a local fork of Base. Not tested in those runs: a real deployment, a real wallet extension or live True Markets accounts. On 2026-11-29, read calls to the [deployed contract](#deployed-contract) answered on Base mainnet; no link or policy transaction was tested against it.

## Reference

| Resource | Relevant to |
| --- | --- |
| [Foundry](https://getfoundry.sh) | Building, testing, deploying and verifying the contract |
| [forge-std](https://github.com/foundry-rs/forge-std) | Test and script library |
| [OpenZeppelin Contracts 5.x](https://docs.openzeppelin.com/contracts/5.x/) ([source](https://github.com/OpenZeppelin/openzeppelin-contracts)) | Base library of the registry |
| [`Ownable2Step`](https://docs.openzeppelin.com/contracts/5.x/api/access#Ownable2Step) | Two-step ownership handover |
| [`EIP712` and `ECDSA`](https://docs.openzeppelin.com/contracts/5.x/api/utils/cryptography) | Checking the attestor's signature |
| [EIP-712: Typed structured data hashing and signing](https://eips.ethereum.org/EIPS/eip-712) | The `LinkWallet` approval |
| [Solidity 0.8.30](https://docs.soliditylang.org/en/v0.8.30/) | Compiler version set in [foundry.toml](foundry.toml) |
| [Base documentation](https://docs.base.org) | The network the contract is deployed on |
| [Etherscan API](https://docs.etherscan.io) | Source verification on BaseScan (`ETHERSCAN_API_KEY`) |
