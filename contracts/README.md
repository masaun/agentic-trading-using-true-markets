# True Markets Wallet Registry

A Solidity contract on **Base mainnet** that records which True Markets wallets belong to a connected (browser) wallet. When a user creates a True Markets wallet in the [app](../app/README.md#wallet-link-on-base), their connected wallet sends one transaction that stores the link.

**Deployment status: not deployed yet.** After deploying, record the address here and set it in the app.

| Network | Chain ID | Address |
| --- | --- | --- |
| Base mainnet | 8453 | — |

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
```

A link needs two proofs:

| Proof | Shows that | Enforced by |
| --- | --- | --- |
| The connected wallet sends the transaction | Its owner agrees to the link | `msg.sender` |
| The app's **attestor** signs the four values below | True Markets created these wallets for that address | EIP-712 signature check |

Signed data: `LinkWallet(address connectedWallet,address evmWallet,bytes32 solanaWallet,uint256 deadline)`, domain `TrueMarketsWalletRegistry` version `1`, bound to the chain ID and contract address. The app's approvals expire after 10 minutes.

## Contract

[TrueMarketsWalletRegistry.sol](src/TrueMarketsWalletRegistry.sol), built on OpenZeppelin `Ownable2Step`, `EIP712` and `ECDSA`. It is not upgradeable, holds no funds and grants no control over any wallet.

| Function | Who | Effect |
| --- | --- | --- |
| `link(evmWallet, solanaWallet, deadline, signature)` | Connected wallet | Stores the link (about 100,000 gas) |
| `unlink()` | Connected wallet | Removes its link, after which it can link again |
| `linkOf(connectedWallet)` | Anyone | `(evmWallet, linkedAt, solanaWallet)`; zeros if not linked |
| `connectedWalletOf(evmWallet)` | Anyone | Reverse lookup of a True Markets EVM wallet |
| `linkDigest(...)` | Anyone | The EIP-712 digest the attestor signs |
| `setAttestor(newAttestor)` | Owner | Rotates the signing key; unused old approvals stop working |
| `revoke(connectedWallet)` | Owner | Removes a wrong link |
| `transferOwnership` / `acceptOwnership` | Owner / new owner | Two-step handover |

Rules: one link per connected wallet, and one connected wallet per True Markets EVM wallet. `solanaWallet` is the 32-byte public key (zero if none); it has no reverse lookup. Events: `WalletLinked`, `WalletUnlinked`, `AttestorChanged`.

## Setup and tests

Requires [Foundry](https://getfoundry.sh). Dependencies live in `lib/` (git-ignored):

```bash
cd contracts
git clone --depth 1 --branch v1.16.2 https://github.com/foundry-rs/forge-std lib/forge-std
git clone --depth 1 --branch v5.6.1 https://github.com/OpenZeppelin/openzeppelin-contracts lib/openzeppelin-contracts
forge test
```

## Deploy to Base mainnet

Deployment is a one-time, manual step: the app never deploys a contract. It costs real ETH (a simulation on 2026-11-26 estimated 1.6M gas, about 0.00002 ETH at that moment's gas price, before Base's L1 data fee).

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
   forge script script/DeployTrueMarketsWalletRegistry.s.sol --rpc-url base

   forge script script/DeployTrueMarketsWalletRegistry.s.sol --rpc-url base --broadcast --verify
   ```

4. Check the owner and attestor on-chain:

   ```bash
   cast call <REGISTRY> "owner()(address)" --rpc-url https://mainnet.base.org
   cast call <REGISTRY> "attestor()(address)" --rpc-url https://mainnet.base.org
   ```

5. Add to `app/.env.local` and restart the app:

   ```bash
   WALLET_REGISTRY_ADDRESS=<REGISTRY>
   WALLET_REGISTRY_ATTESTOR_PRIVATE_KEY=<ATTESTOR_PRIVATE_KEY>
   BASE_RPC_URL=<your Base RPC>   # optional; the public endpoint is rate limited
   ```

The script refuses chains other than Base mainnet (8453) and local Anvil (31337). Foundry writes deployment records to `broadcast/`, which is git-ignored, so keep the address in the table above.

## Security and privacy

- **The deployer key is stored in plain text** in `contracts/.env`. Git ignores the file, but anyone or any program that can read it can spend the account's funds. Use a dedicated key with only a little ETH, never the owner's or attestor's, and delete the value after deploying. A variable of the same name already set in your shell takes precedence over `.env`.
- **The record is public and permanent.** It ties the user's address to their True Markets wallets, and therefore to their deposits and trades on-chain. `unlink()` clears the current state but not past events or calldata. The app says so before creating a wallet, and the user can reject the transaction.
- **Trust.** The contract proves the connected wallet's consent; that the True Markets wallets are really theirs rests on the attestor. Whoever holds the attestor key can approve false links for their own transactions, including claiming someone else's True Markets wallet. If it leaks, call `setAttestor` and `revoke` the bad links.
- The owner can change the attestor and remove links, but cannot create or edit one directly. An owner who sets their own attestor can approve links, so protect that key too.
- The contract has not been audited.

## What has been tested

On 2026-11-26: the Foundry tests (including a fuzz test), a simulated deployment against Base mainnet, and a browser run of the app on a local fork of Base with a test wallet and a stand-in for the True Markets API (link after creation, rejection then retry, wrong attestor, Simulation mode, registry off; the app has since dropped Simulation mode). Not tested: a real deployment, a real wallet extension or live True Markets accounts.
