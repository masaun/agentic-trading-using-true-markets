// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {TrueMarketsWalletRegistry} from "../src/TrueMarketsWalletRegistry.sol";

contract TrueMarketsWalletRegistryTest is Test {
    TrueMarketsWalletRegistry internal registry;

    address internal owner = makeAddr("owner");
    address internal attestor;
    uint256 internal attestorKey;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal aliceEvm = makeAddr("aliceTrueMarketsEvm");
    address internal bobEvm = makeAddr("bobTrueMarketsEvm");
    bytes32 internal constant SOLANA = keccak256("solana");

    function setUp() public {
        (attestor, attestorKey) = makeAddrAndKey("attestor");
        registry = new TrueMarketsWalletRegistry(owner, attestor);
        vm.warp(1_790_000_000);
    }

    function _sign(uint256 key, address connected, address evm, bytes32 sol, uint256 deadline)
        internal
        view
        returns (bytes memory)
    {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, registry.linkDigest(connected, evm, sol, deadline));
        return abi.encodePacked(r, s, v);
    }

    function _link(address connected, address evm) internal {
        uint256 deadline = block.timestamp + 10 minutes;
        bytes memory sig = _sign(attestorKey, connected, evm, SOLANA, deadline);
        vm.prank(connected);
        registry.link(evm, SOLANA, deadline, sig);
    }

    // ---------------------------------------------------------------- deployment

    function test_Constructor_SetsOwnerAndAttestor() public view {
        assertEq(registry.owner(), owner);
        assertEq(registry.attestor(), attestor);
    }

    function test_Constructor_RevertsOnZeroAttestor() public {
        vm.expectRevert(TrueMarketsWalletRegistry.ZeroAddress.selector);
        new TrueMarketsWalletRegistry(owner, address(0));
    }

    function test_LinkDigest_MatchesEip712() public view {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("TrueMarketsWalletRegistry"),
                keccak256("1"),
                block.chainid,
                address(registry)
            )
        );
        bytes32 structHash = keccak256(abi.encode(registry.LINK_TYPEHASH(), alice, aliceEvm, SOLANA, uint256(1)));
        assertEq(
            registry.linkDigest(alice, aliceEvm, SOLANA, 1), keccak256(abi.encodePacked("\x19\x01", domain, structHash))
        );
    }

    // ---------------------------------------------------------------- link

    function test_Link_StoresBothDirectionsAndEmits() public {
        vm.expectEmit(true, true, true, true, address(registry));
        emit TrueMarketsWalletRegistry.WalletLinked(alice, aliceEvm, SOLANA);
        _link(alice, aliceEvm);

        TrueMarketsWalletRegistry.Link memory l = registry.linkOf(alice);
        assertEq(l.evmWallet, aliceEvm);
        assertEq(l.solanaWallet, SOLANA);
        assertEq(l.linkedAt, block.timestamp);
        assertEq(registry.connectedWalletOf(aliceEvm), alice);
    }

    function test_Link_AcceptsNoSolanaWalletAtTheDeadline() public {
        bytes memory sig = _sign(attestorKey, alice, aliceEvm, bytes32(0), block.timestamp);
        vm.prank(alice);
        registry.link(aliceEvm, bytes32(0), block.timestamp, sig);
        assertEq(registry.linkOf(alice).evmWallet, aliceEvm);
    }

    function test_Link_RevertsAfterDeadline() public {
        uint256 deadline = block.timestamp - 1;
        bytes memory sig = _sign(attestorKey, alice, aliceEvm, SOLANA, deadline);
        vm.expectRevert(abi.encodeWithSelector(TrueMarketsWalletRegistry.AttestationExpired.selector, deadline));
        vm.prank(alice);
        registry.link(aliceEvm, SOLANA, deadline, sig);
    }

    function test_Link_RevertsOnZeroWallet() public {
        bytes memory sig = _sign(attestorKey, alice, address(0), SOLANA, block.timestamp);
        vm.expectRevert(TrueMarketsWalletRegistry.ZeroAddress.selector);
        vm.prank(alice);
        registry.link(address(0), SOLANA, block.timestamp, sig);
    }

    function test_Link_RevertsOnWrongSigner() public {
        (, uint256 otherKey) = makeAddrAndKey("other");
        bytes memory sig = _sign(otherKey, alice, aliceEvm, SOLANA, block.timestamp);
        vm.expectRevert(TrueMarketsWalletRegistry.InvalidAttestation.selector);
        vm.prank(alice);
        registry.link(aliceEvm, SOLANA, block.timestamp, sig);
    }

    function test_Link_RevertsWhenAnotherCallerReusesTheSignature() public {
        bytes memory sig = _sign(attestorKey, alice, aliceEvm, SOLANA, block.timestamp);
        vm.expectRevert(TrueMarketsWalletRegistry.InvalidAttestation.selector);
        vm.prank(bob);
        registry.link(aliceEvm, SOLANA, block.timestamp, sig);
    }

    function test_Link_RevertsOnChangedArguments() public {
        uint256 deadline = block.timestamp + 60;
        bytes memory sig = _sign(attestorKey, alice, aliceEvm, SOLANA, deadline);
        vm.startPrank(alice);
        vm.expectRevert(TrueMarketsWalletRegistry.InvalidAttestation.selector);
        registry.link(bobEvm, SOLANA, deadline, sig);
        vm.expectRevert(TrueMarketsWalletRegistry.InvalidAttestation.selector);
        registry.link(aliceEvm, bytes32(0), deadline, sig);
        vm.expectRevert(TrueMarketsWalletRegistry.InvalidAttestation.selector);
        registry.link(aliceEvm, SOLANA, deadline + 1, sig);
        vm.stopPrank();
    }

    function test_Link_RevertsOnMalformedSignature() public {
        vm.expectRevert(abi.encodeWithSelector(ECDSA.ECDSAInvalidSignatureLength.selector, uint256(3)));
        vm.prank(alice);
        registry.link(aliceEvm, SOLANA, block.timestamp, hex"010203");
    }

    function test_Link_SignatureIsBoundToThisContractAndChain() public {
        bytes memory sig = _sign(attestorKey, alice, aliceEvm, SOLANA, block.timestamp);

        TrueMarketsWalletRegistry other = new TrueMarketsWalletRegistry(owner, attestor);
        vm.expectRevert(TrueMarketsWalletRegistry.InvalidAttestation.selector);
        vm.prank(alice);
        other.link(aliceEvm, SOLANA, block.timestamp, sig);

        vm.chainId(block.chainid + 1);
        vm.expectRevert(TrueMarketsWalletRegistry.InvalidAttestation.selector);
        vm.prank(alice);
        registry.link(aliceEvm, SOLANA, block.timestamp, sig);
    }

    function test_Link_RevertsWhenCallerIsAlreadyLinked() public {
        _link(alice, aliceEvm);
        vm.expectRevert(abi.encodeWithSelector(TrueMarketsWalletRegistry.AlreadyLinked.selector, alice));
        this.linkExternal(alice, bobEvm);
    }

    function test_Link_RevertsWhenWalletBelongsToSomeoneElse() public {
        _link(alice, aliceEvm);
        vm.expectRevert(abi.encodeWithSelector(TrueMarketsWalletRegistry.WalletTaken.selector, aliceEvm));
        this.linkExternal(bob, aliceEvm);
    }

    /// @dev Lets `expectRevert` wrap signing and linking in one call.
    function linkExternal(address connected, address evm) external {
        _link(connected, evm);
    }

    function testFuzz_Link(address connected, address evm, bytes32 sol, uint32 ttl) public {
        vm.assume(evm != address(0));
        uint256 deadline = block.timestamp + ttl;
        bytes memory sig = _sign(attestorKey, connected, evm, sol, deadline);
        vm.prank(connected);
        registry.link(evm, sol, deadline, sig);
        assertEq(registry.linkOf(connected).evmWallet, evm);
        assertEq(registry.linkOf(connected).solanaWallet, sol);
        assertEq(registry.connectedWalletOf(evm), connected);
    }

    // ---------------------------------------------------------------- unlink & revoke

    function test_Unlink_ClearsBothDirectionsAndAllowsRelinking() public {
        _link(alice, aliceEvm);
        vm.expectEmit(true, true, true, true, address(registry));
        emit TrueMarketsWalletRegistry.WalletUnlinked(alice, aliceEvm);
        vm.prank(alice);
        registry.unlink();

        assertEq(registry.linkOf(alice).evmWallet, address(0));
        assertEq(registry.linkOf(alice).linkedAt, 0);
        assertEq(registry.connectedWalletOf(aliceEvm), address(0));

        _link(alice, bobEvm);
        assertEq(registry.linkOf(alice).evmWallet, bobEvm);
    }

    function test_Unlink_RevertsWithoutALink() public {
        vm.expectRevert(abi.encodeWithSelector(TrueMarketsWalletRegistry.NotLinked.selector, alice));
        vm.prank(alice);
        registry.unlink();
    }

    function test_Revoke_ByOwnerFreesTheWallet() public {
        _link(bob, aliceEvm);
        vm.prank(owner);
        registry.revoke(bob);
        _link(alice, aliceEvm);
        assertEq(registry.connectedWalletOf(aliceEvm), alice);
    }

    function test_Revoke_RevertsForOthers() public {
        _link(alice, aliceEvm);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        vm.prank(bob);
        registry.revoke(alice);
    }

    // ---------------------------------------------------------------- admin

    function test_SetAttestor_InvalidatesOldSignatures() public {
        bytes memory sig = _sign(attestorKey, alice, aliceEvm, SOLANA, block.timestamp);
        address next = makeAddr("nextAttestor");
        vm.expectEmit(true, true, true, true, address(registry));
        emit TrueMarketsWalletRegistry.AttestorChanged(attestor, next);
        vm.prank(owner);
        registry.setAttestor(next);

        vm.expectRevert(TrueMarketsWalletRegistry.InvalidAttestation.selector);
        vm.prank(alice);
        registry.link(aliceEvm, SOLANA, block.timestamp, sig);
    }

    function test_SetAttestor_RevertsForOthersAndZero() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        vm.prank(bob);
        registry.setAttestor(bob);

        vm.expectRevert(TrueMarketsWalletRegistry.ZeroAddress.selector);
        vm.prank(owner);
        registry.setAttestor(address(0));
    }

    function test_Ownership_NeedsTwoSteps() public {
        vm.prank(owner);
        registry.transferOwnership(bob);
        assertEq(registry.owner(), owner);
        vm.prank(bob);
        registry.acceptOwnership();
        assertEq(registry.owner(), bob);
    }
}
