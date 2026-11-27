// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {DeployTrueMarketsWalletRegistry} from "../script/DeployTrueMarketsWalletRegistry.s.sol";
import {TrueMarketsWalletRegistry} from "../src/TrueMarketsWalletRegistry.sol";

contract DeployTrueMarketsWalletRegistryTest is Test {
    /// @dev One test, because environment variables are shared by all tests running in parallel.
    ///      `setEnv` replaces whatever `.env` holds, for this test run only.
    function test_Run_DeploysWithTheKeyFromTheEnvironment() public {
        DeployTrueMarketsWalletRegistry script = new DeployTrueMarketsWalletRegistry();
        address owner = makeAddr("owner");
        address attestor = makeAddr("attestor");
        (address deployer, uint256 key) = makeAddrAndKey("deployer");
        vm.setEnv("REGISTRY_OWNER", vm.toString(owner));
        vm.setEnv("REGISTRY_ATTESTOR", vm.toString(attestor));

        string[2] memory invalid = ["", "not-a-key"];
        for (uint256 i; i < invalid.length; i++) {
            vm.setEnv("DEPLOYER_PRIVATE_KEY", invalid[i]);
            vm.expectRevert(bytes("Set DEPLOYER_PRIVATE_KEY in contracts/.env: 0x followed by 64 hex characters"));
            script.run();
        }

        vm.setEnv("DEPLOYER_PRIVATE_KEY", vm.toString(bytes32(key)));
        address expected = vm.computeCreateAddress(deployer, vm.getNonce(deployer));
        TrueMarketsWalletRegistry registry = script.run();

        assertEq(address(registry), expected, "not deployed by the key's account");
        assertEq(registry.owner(), owner);
        assertEq(registry.attestor(), attestor);
    }
}
