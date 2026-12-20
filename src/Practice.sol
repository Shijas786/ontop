// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {FHE, euint64, ebool, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IFaucet {
    function mint(address to, uint256 value) external;
    function approve(address spender, uint256 amount) external returns (bool);
}

interface ITestWrapper {
    function wrap(address to, uint256 amount) external;
    function confidentialTransfer(address to, euint64 amount) external returns (euint64);
}

ITestWrapper constant TEST_USD = ITestWrapper(0xbD875FBC6048461f703691793049Da082CeF9e78);

/// @dev One-use source of test dollars. Never pulls funds from a user.
contract PracticeBalance is ZamaBscConfig {
    address private immutable lab = msg.sender;

    constructor(uint256 dollars) {
        IFaucet faucet = IFaucet(0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC);
        faucet.mint(address(this), dollars * 1e6);
        faucet.approve(address(TEST_USD), dollars * 1e6);
        TEST_USD.wrap(address(this), dollars * 1e6);
    }

    function send(euint64 amount) external returns (euint64) {
        require(msg.sender == lab);
        FHE.allowTransient(amount, address(TEST_USD));
        euint64 actual = TEST_USD.confidentialTransfer(msg.sender, amount);
        FHE.allowTransient(actual, msg.sender);
        return actual;
    }
}

/// @notice Single-player BSC testnet exercise, not a multi-party receipt.
/// The same player owns all inputs and gets the mock payout.
contract Practice is ZamaBscConfig, ReentrancyGuard {
    struct Round {
        euint64 floor;
        euint64 quote;
        euint64 funded;
        ebool eligible;
        euint64 requested;
        euint64 received;
        euint64 paid;
        ebool verdict;
    }

    mapping(address => Round) public rounds;

    event Locked(address indexed player, ebool eligible);
    event Played(address indexed player, ebool verdict);

    constructor() {
        require(block.chainid == 97 || block.chainid == 31337);
    }

    function lock(externalEuint64 minimum, externalEuint64 offer, bytes calldata proof) external nonReentrant {
        delete rounds[msg.sender];
        Round storage j = rounds[msg.sender];
        j.floor = _save(FHE.fromExternal(minimum, proof));
        j.quote = _save(FHE.fromExternal(offer, proof));
        j.funded = _fund(100, j.quote);
        ebool policy = FHE.and(FHE.gt(j.floor, 0), FHE.ge(j.quote, j.floor));
        j.eligible = _publish(FHE.and(policy, FHE.eq(j.funded, j.quote)));
        emit Locked(msg.sender, j.eligible);
    }

    function acceptAndTip(externalEuint64 tip, bytes calldata proof, bytes calldata eligibilityProof, bool lowBalance)
        external
        nonReentrant
    {
        Round storage j = rounds[msg.sender];
        require(ebool.unwrap(j.eligible) != 0 && ebool.unwrap(j.verdict) == 0);
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(j.eligible);
        FHE.checkSignatures(handles, abi.encode(true), eligibilityProof);
        j.requested = _save(FHE.fromExternal(tip, proof));
        j.received = _fund(lowBalance ? 1 : 50, j.requested);
        euint64 due = FHE.add(j.funded, j.received);
        FHE.allowTransient(due, address(TEST_USD));
        j.paid = _save(TEST_USD.confidentialTransfer(msg.sender, due));
        ebool fullTip = FHE.and(FHE.gt(j.requested, 0), FHE.eq(j.received, j.requested));
        j.verdict = _publish(FHE.and(fullTip, FHE.eq(j.paid, due)));
        emit Played(msg.sender, j.verdict);
    }

    function _fund(uint256 dollars, euint64 amount) private returns (euint64) {
        PracticeBalance balance = new PracticeBalance(dollars);
        FHE.allowTransient(amount, address(balance));
        return _save(balance.send(amount));
    }

    function _save(euint64 value) private returns (euint64) {
        FHE.allowThis(value);
        FHE.allow(value, msg.sender);
        return value;
    }

    function _publish(ebool value) private returns (ebool) {
        FHE.allowThis(value);
        return FHE.makePubliclyDecryptable(value);
    }
}
