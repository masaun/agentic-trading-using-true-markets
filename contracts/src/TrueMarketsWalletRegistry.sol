// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";

/// @title TrueMarketsWalletRegistry
/// @notice Records which True Markets wallets belong to which connected (browser) wallet, and the trading policy
///         the connected wallet sets for them.
/// @dev A link needs two proofs:
///      1. the connected wallet sends the transaction itself (`msg.sender`), and
///      2. the app's attestor signs (EIP-712) that True Markets created these wallets for that address.
///      The second one is needed because the True Markets wallets cannot call this contract to speak for themselves:
///      without it, anyone could claim someone else's wallet.
///      The registry never holds funds and grants no control over either wallet. A policy is a record that the app
///      reads and enforces: the contract does not and cannot restrict orders itself.
///      Only the connected wallet can write its policy. Neither the owner nor the attestor can create or change one.
contract TrueMarketsWalletRegistry is Ownable2Step, EIP712 {
    /// @param evmWallet True Markets EVM wallet.
    /// @param linkedAt Block timestamp of the link; zero when there is no link.
    /// @param solanaWallet True Markets Solana wallet (32-byte public key); zero when there is none.
    struct Link {
        address evmWallet;
        uint64 linkedAt;
        bytes32 solanaWallet;
    }

    /// @notice Rules for orders on a True Markets account. Everything here is public.
    /// @param enabled False pauses all orders.
    /// @param sides Allowed sides, as bits: 1 buy, 2 sell.
    /// @param assetClasses Allowed True Markets asset classes, as bits: 1 stock, 2 crypto.
    /// @param anyChain True allows every chain; `chains` is then zero.
    /// @param chains Allowed chains when `anyChain` is false, as bits: 1 solana, 2 base, 4 robinhood, 8 hypercore-spot.
    /// @param maxOrderCents Limit per order in US cents; zero for none.
    /// @param dailyCents Limit per 24 hours in US cents; zero for none.
    /// @param dailyOrders Orders per 24 hours; zero for no limit.
    /// @param allowedSymbols Tickers that may be traded, as left-aligned ASCII; empty for any.
    /// @param blockedSymbols Tickers that may not be traded.
    struct Policy {
        bool enabled;
        uint8 sides;
        uint8 assetClasses;
        bool anyChain;
        uint16 chains;
        uint64 maxOrderCents;
        uint64 dailyCents;
        uint16 dailyOrders;
        bytes12[] allowedSymbols;
        bytes12[] blockedSymbols;
    }

    /// @dev `updatedAt` is zero when no policy was ever set.
    struct PolicyRecord {
        Policy policy;
        uint64 updatedAt;
    }

    uint256 public constant MAX_SYMBOLS = 50;
    uint256 public constant MAX_DAILY_ORDERS = 100;

    bytes32 public constant LINK_TYPEHASH =
        keccak256("LinkWallet(address connectedWallet,address evmWallet,bytes32 solanaWallet,uint256 deadline)");

    /// @notice Key whose signature approves new links.
    address public attestor;

    /// @notice The connected wallet a True Markets EVM wallet is linked to; zero when it is not linked.
    mapping(address evmWallet => address connectedWallet) public connectedWalletOf;

    mapping(address connectedWallet => Link) private _links;

    mapping(address connectedWallet => mapping(address evmWallet => PolicyRecord)) private _policies;

    event WalletLinked(address indexed connectedWallet, address indexed evmWallet, bytes32 solanaWallet);
    event WalletUnlinked(address indexed connectedWallet, address indexed evmWallet);
    event AttestorChanged(address indexed previousAttestor, address indexed newAttestor);
    event PolicySet(address indexed connectedWallet, address indexed evmWallet);

    error ZeroAddress();
    error AttestationExpired(uint256 deadline);
    error InvalidAttestation();
    error AlreadyLinked(address connectedWallet);
    error WalletTaken(address evmWallet);
    error NotLinked(address connectedWallet);
    error WalletMismatch(address evmWallet);
    error InvalidPolicy();

    /// @param initialOwner Admin: rotates the attestor and revokes wrong links.
    /// @param initialAttestor Address of the app server's signing key.
    constructor(address initialOwner, address initialAttestor)
        Ownable(initialOwner)
        EIP712("TrueMarketsWalletRegistry", "1")
    {
        _setAttestor(initialAttestor);
    }

    /// @notice Links the caller to the True Markets wallets the attestor approved for it.
    /// @param evmWallet True Markets EVM wallet.
    /// @param solanaWallet True Markets Solana wallet, or zero.
    /// @param deadline Last timestamp at which the attestation is accepted.
    /// @param signature Attestor's EIP-712 signature over `linkDigest(msg.sender, ...)`.
    function link(address evmWallet, bytes32 solanaWallet, uint256 deadline, bytes calldata signature) external {
        if (block.timestamp > deadline) revert AttestationExpired(deadline);
        if (evmWallet == address(0)) revert ZeroAddress();
        if (_links[msg.sender].linkedAt != 0) revert AlreadyLinked(msg.sender);
        if (connectedWalletOf[evmWallet] != address(0)) revert WalletTaken(evmWallet);
        bytes32 digest = linkDigest(msg.sender, evmWallet, solanaWallet, deadline);
        if (ECDSA.recover(digest, signature) != attestor) revert InvalidAttestation();

        _links[msg.sender] = Link(evmWallet, uint64(block.timestamp), solanaWallet);
        connectedWalletOf[evmWallet] = msg.sender;
        emit WalletLinked(msg.sender, evmWallet, solanaWallet);
    }

    /// @notice Sets the caller's trading policy for the True Markets account it is linked to, replacing any earlier one.
    /// @param evmWallet True Markets EVM wallet of that account. It must be the one linked to the caller, so that a
    ///        policy cannot land on a different account if the link changed meanwhile.
    /// @param policy The complete policy.
    function setPolicy(address evmWallet, Policy calldata policy) external {
        if (_links[msg.sender].linkedAt == 0) revert NotLinked(msg.sender);
        if (_links[msg.sender].evmWallet != evmWallet) revert WalletMismatch(evmWallet);
        _checkPolicy(policy);

        PolicyRecord storage record = _policies[msg.sender][evmWallet];
        record.policy = policy;
        record.updatedAt = uint64(block.timestamp);
        emit PolicySet(msg.sender, evmWallet);
    }

    /// @notice The policy `connectedWallet` set for a True Markets wallet; `updatedAt` is zero when it set none.
    /// @dev A policy outlives its link: unlinking or revoking does not lift the owner's rules.
    function policyOf(address connectedWallet, address evmWallet)
        external
        view
        returns (Policy memory policy, uint64 updatedAt)
    {
        PolicyRecord storage record = _policies[connectedWallet][evmWallet];
        return (record.policy, record.updatedAt);
    }

    /// @notice Removes the caller's link. Past events stay public.
    function unlink() external {
        _unlink(msg.sender);
    }

    /// @notice Removes a link that should not exist, for example one signed with a leaked attestor key.
    function revoke(address connectedWallet) external onlyOwner {
        _unlink(connectedWallet);
    }

    /// @notice Replaces the attestor. Unused signatures of the previous one stop working.
    function setAttestor(address newAttestor) external onlyOwner {
        _setAttestor(newAttestor);
    }

    /// @notice The True Markets wallets linked to `connectedWallet`; all fields are zero when there is no link.
    function linkOf(address connectedWallet) external view returns (Link memory) {
        return _links[connectedWallet];
    }

    /// @notice The EIP-712 digest the attestor signs.
    function linkDigest(address connectedWallet, address evmWallet, bytes32 solanaWallet, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return
            _hashTypedDataV4(keccak256(abi.encode(LINK_TYPEHASH, connectedWallet, evmWallet, solanaWallet, deadline)));
    }

    /// @dev Refuses values that have no meaning, so that every stored policy can be read back unambiguously.
    function _checkPolicy(Policy calldata policy) private pure {
        if (policy.sides == 0 || policy.sides > 3) revert InvalidPolicy();
        if (policy.assetClasses == 0 || policy.assetClasses > 3) revert InvalidPolicy();
        // "Any chain" has no list; otherwise at least one chain is named. Pausing, not an empty list, stops all orders.
        if (policy.anyChain != (policy.chains == 0)) revert InvalidPolicy();
        if (policy.dailyOrders > MAX_DAILY_ORDERS) revert InvalidPolicy();
        _checkSymbols(policy.allowedSymbols);
        _checkSymbols(policy.blockedSymbols);
    }

    function _checkSymbols(bytes12[] calldata symbols) private pure {
        if (symbols.length > MAX_SYMBOLS) revert InvalidPolicy();
        for (uint256 i; i < symbols.length; i++) {
            if (symbols[i] == bytes12(0)) revert InvalidPolicy();
        }
    }

    function _unlink(address connectedWallet) private {
        if (_links[connectedWallet].linkedAt == 0) revert NotLinked(connectedWallet);
        address evmWallet = _links[connectedWallet].evmWallet;
        delete connectedWalletOf[evmWallet];
        delete _links[connectedWallet];
        emit WalletUnlinked(connectedWallet, evmWallet);
    }

    function _setAttestor(address newAttestor) private {
        if (newAttestor == address(0)) revert ZeroAddress();
        emit AttestorChanged(attestor, newAttestor);
        attestor = newAttestor;
    }
}
