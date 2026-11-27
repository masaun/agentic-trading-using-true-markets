// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";

/// @title TrueMarketsWalletRegistry
/// @notice Records which True Markets wallets belong to which connected (browser) wallet.
/// @dev A link needs two proofs:
///      1. the connected wallet sends the transaction itself (`msg.sender`), and
///      2. the app's attestor signs (EIP-712) that True Markets created these wallets for that address.
///      The second one is needed because the True Markets wallets cannot call this contract to speak for themselves:
///      without it, anyone could claim someone else's wallet.
///      The registry only stores addresses. It never holds funds and grants no control over either wallet.
contract TrueMarketsWalletRegistry is Ownable2Step, EIP712 {
    /// @param evmWallet True Markets EVM wallet.
    /// @param linkedAt Block timestamp of the link; zero when there is no link.
    /// @param solanaWallet True Markets Solana wallet (32-byte public key); zero when there is none.
    struct Link {
        address evmWallet;
        uint64 linkedAt;
        bytes32 solanaWallet;
    }

    bytes32 public constant LINK_TYPEHASH =
        keccak256("LinkWallet(address connectedWallet,address evmWallet,bytes32 solanaWallet,uint256 deadline)");

    /// @notice Key whose signature approves new links.
    address public attestor;

    /// @notice The connected wallet a True Markets EVM wallet is linked to; zero when it is not linked.
    mapping(address evmWallet => address connectedWallet) public connectedWalletOf;

    mapping(address connectedWallet => Link) private _links;

    event WalletLinked(address indexed connectedWallet, address indexed evmWallet, bytes32 solanaWallet);
    event WalletUnlinked(address indexed connectedWallet, address indexed evmWallet);
    event AttestorChanged(address indexed previousAttestor, address indexed newAttestor);

    error ZeroAddress();
    error AttestationExpired(uint256 deadline);
    error InvalidAttestation();
    error AlreadyLinked(address connectedWallet);
    error WalletTaken(address evmWallet);
    error NotLinked(address connectedWallet);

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
