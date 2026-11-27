// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console} from "forge-std/Script.sol";
import {TrueMarketsWalletRegistry} from "../src/TrueMarketsWalletRegistry.sol";

/// @notice Deploys the registry once. Without `--broadcast` it only simulates.
/// @dev Environment, read from `contracts/.env` (git-ignored, loaded by Foundry):
///      `DEPLOYER_PRIVATE_KEY` (pays for the deployment), `REGISTRY_OWNER` (admin address) and
///      `REGISTRY_ATTESTOR` (address of the app server's signing key). The key is never logged.
contract DeployTrueMarketsWalletRegistry is Script {
    uint256 internal constant BASE_MAINNET = 8453;
    uint256 internal constant LOCAL_ANVIL = 31337;

    error WrongChain(uint256 chainId);

    function run() external returns (TrueMarketsWalletRegistry registry) {
        if (block.chainid != BASE_MAINNET && block.chainid != LOCAL_ANVIL) revert WrongChain(block.chainid);
        // `envOr` also returns the default for a malformed value, so one message covers both cases.
        uint256 deployerKey = vm.envOr("DEPLOYER_PRIVATE_KEY", uint256(0));
        require(deployerKey != 0, "Set DEPLOYER_PRIVATE_KEY in contracts/.env: 0x followed by 64 hex characters");
        address owner = vm.envAddress("REGISTRY_OWNER");
        address attestor = vm.envAddress("REGISTRY_ATTESTOR");

        vm.startBroadcast(deployerKey);
        registry = new TrueMarketsWalletRegistry(owner, attestor);
        vm.stopBroadcast();

        console.log("Chain ID:", block.chainid);
        console.log("TrueMarketsWalletRegistry:", address(registry));
        console.log("Deployer:", vm.addr(deployerKey));
        console.log("Owner:", owner);
        console.log("Attestor:", attestor);
    }
}
