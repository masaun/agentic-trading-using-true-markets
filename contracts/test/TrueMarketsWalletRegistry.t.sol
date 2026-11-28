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

    // ---------------------------------------------------------------- policy

    function _policy() internal pure returns (TrueMarketsWalletRegistry.Policy memory p) {
        bytes12[] memory allowed = new bytes12[](2);
        allowed[0] = bytes12("SPY");
        allowed[1] = bytes12("AAPL");
        bytes12[] memory blocked = new bytes12[](1);
        blocked[0] = bytes12("TSLA");
        p = TrueMarketsWalletRegistry.Policy({
            enabled: true,
            sides: 1,
            assetClasses: 3,
            anyChain: false,
            chains: 6,
            maxOrderCents: 10_000,
            dailyCents: 50_000,
            dailyOrders: 5,
            allowedSymbols: allowed,
            blockedSymbols: blocked
        });
    }

    function _assertStored(address connected, address evm, TrueMarketsWalletRegistry.Policy memory expected)
        internal
        view
    {
        (TrueMarketsWalletRegistry.Policy memory stored, uint64 updatedAt) = registry.policyOf(connected, evm);
        assertEq(updatedAt, block.timestamp);
        assertEq(keccak256(abi.encode(stored)), keccak256(abi.encode(expected)));
    }

    function _set(address connected, address evm, TrueMarketsWalletRegistry.Policy memory p) internal {
        vm.prank(connected);
        registry.setPolicy(evm, p);
    }

    function test_SetPolicy_StoresForThePairAndEmits() public {
        _link(alice, aliceEvm);
        vm.expectEmit(true, true, true, true, address(registry));
        emit TrueMarketsWalletRegistry.PolicySet(alice, aliceEvm);
        _set(alice, aliceEvm, _policy());
        _assertStored(alice, aliceEvm, _policy());

        (, uint64 otherPair) = registry.policyOf(alice, bobEvm);
        (, uint64 otherWallet) = registry.policyOf(bob, aliceEvm);
        assertEq(otherPair, 0);
        assertEq(otherWallet, 0);
    }

    function test_PolicyOf_IsEmptyUntilSet() public view {
        (TrueMarketsWalletRegistry.Policy memory p, uint64 updatedAt) = registry.policyOf(alice, aliceEvm);
        assertEq(updatedAt, 0);
        assertFalse(p.enabled);
        assertEq(p.allowedSymbols.length, 0);
    }

    function test_SetPolicy_ReplacesEverything() public {
        _link(alice, aliceEvm);
        _set(alice, aliceEvm, _policy());
        vm.warp(block.timestamp + 1 days);

        TrueMarketsWalletRegistry.Policy memory next = _policy();
        next.enabled = false;
        next.anyChain = true;
        next.chains = 0;
        next.maxOrderCents = 0;
        next.allowedSymbols = new bytes12[](0);
        next.blockedSymbols = new bytes12[](0);
        _set(alice, aliceEvm, next);
        _assertStored(alice, aliceEvm, next);
    }

    function test_SetPolicy_RevertsWithoutALink() public {
        vm.expectRevert(abi.encodeWithSelector(TrueMarketsWalletRegistry.NotLinked.selector, alice));
        _set(alice, aliceEvm, _policy());
    }

    function test_SetPolicy_RevertsForAnotherTradingWallet() public {
        _link(alice, aliceEvm);
        vm.expectRevert(abi.encodeWithSelector(TrueMarketsWalletRegistry.WalletMismatch.selector, bobEvm));
        _set(alice, bobEvm, _policy());
    }

    /// @dev Writes are keyed by the sender, so nobody else can reach Alice's record.
    function test_SetPolicy_OthersCannotChangeSomeonesPolicy() public {
        _link(alice, aliceEvm);
        _set(alice, aliceEvm, _policy());

        TrueMarketsWalletRegistry.Policy memory loose = _policy();
        loose.maxOrderCents = 0;
        address[3] memory others = [bob, owner, attestor];
        for (uint256 i; i < others.length; i++) {
            vm.expectRevert(abi.encodeWithSelector(TrueMarketsWalletRegistry.NotLinked.selector, others[i]));
            _set(others[i], aliceEvm, loose);
        }
        _assertStored(alice, aliceEvm, _policy());
    }

    function test_Policy_SurvivesUnlinkAndRevokeButCannotBeChanged() public {
        _link(alice, aliceEvm);
        _set(alice, aliceEvm, _policy());
        vm.prank(alice);
        registry.unlink();
        _assertStored(alice, aliceEvm, _policy());
        vm.expectRevert(abi.encodeWithSelector(TrueMarketsWalletRegistry.NotLinked.selector, alice));
        _set(alice, aliceEvm, _policy());

        _link(alice, aliceEvm);
        vm.prank(owner);
        registry.revoke(alice);
        _assertStored(alice, aliceEvm, _policy());
    }

    function _expectInvalid(TrueMarketsWalletRegistry.Policy memory p) internal {
        vm.expectRevert(TrueMarketsWalletRegistry.InvalidPolicy.selector);
        _set(alice, aliceEvm, p);
    }

    function test_SetPolicy_RevertsOnMeaninglessValues() public {
        _link(alice, aliceEvm);
        TrueMarketsWalletRegistry.Policy memory p = _policy();
        p.sides = 0;
        _expectInvalid(p);
        p.sides = 4;
        _expectInvalid(p);
        p = _policy();
        p.assetClasses = 0;
        _expectInvalid(p);
        p.assetClasses = 4;
        _expectInvalid(p);
        p = _policy();
        p.chains = 0;
        _expectInvalid(p);
        p = _policy();
        p.anyChain = true;
        _expectInvalid(p);
        p = _policy();
        p.dailyOrders = 101;
        _expectInvalid(p);
        p = _policy();
        p.allowedSymbols = new bytes12[](1);
        _expectInvalid(p);
        p = _policy();
        p.blockedSymbols = new bytes12[](1);
        _expectInvalid(p);
    }

    function test_SetPolicy_AcceptsFiftySymbolsAndNoMore() public {
        _link(alice, aliceEvm);
        TrueMarketsWalletRegistry.Policy memory p = _policy();
        p.allowedSymbols = _symbols(50);
        p.blockedSymbols = _symbols(50);
        _set(alice, aliceEvm, p);
        _assertStored(alice, aliceEvm, p);

        p.allowedSymbols = _symbols(51);
        _expectInvalid(p);
    }

    function _symbols(uint256 n) internal pure returns (bytes12[] memory list) {
        list = new bytes12[](n);
        for (uint256 i; i < n; i++) {
            list[i] = bytes12(uint96(i + 1));
        }
    }

    function testFuzz_SetPolicy_RoundTrips(bool enabled, uint64 perOrder, uint64 daily, uint8 count, uint16 chains)
        public
    {
        _link(alice, aliceEvm);
        TrueMarketsWalletRegistry.Policy memory p = _policy();
        p.enabled = enabled;
        p.maxOrderCents = perOrder;
        p.dailyCents = daily;
        p.dailyOrders = uint16(bound(count, 0, 100));
        p.anyChain = chains == 0;
        p.chains = chains;
        _set(alice, aliceEvm, p);
        _assertStored(alice, aliceEvm, p);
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
