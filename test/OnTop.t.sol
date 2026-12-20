// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {OnTop, IConfidentialUSD} from "../src/OnTop.sol";

// Exercises the wrapper's all-or-zero semantics without depending on an RPC.
contract TestUSD is ZamaBscConfig, IConfidentialUSD {
    mapping(address => euint64) public balance;
    bool public stall;

    function seed(address who, uint64 amount) external {
        balance[who] = FHE.asEuint64(amount);
        FHE.allowThis(balance[who]);
        FHE.allow(balance[who], who);
    }

    function setStall(bool value) external {
        stall = value;
    }

    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64) {
        return _move(from, to, amount);
    }

    function confidentialTransfer(address to, euint64 amount) external returns (euint64) {
        return _move(msg.sender, to, stall ? FHE.asEuint64(0) : amount);
    }

    function _move(address from, address to, euint64 amount) private returns (euint64 moved) {
        moved = FHE.select(FHE.ge(balance[from], amount), amount, FHE.asEuint64(0));
        balance[from] = FHE.sub(balance[from], moved);
        balance[to] = FHE.add(balance[to], moved);
        FHE.allowThis(balance[from]);
        FHE.allowThis(balance[to]);
        FHE.allow(balance[from], from);
        FHE.allow(balance[to], to);
        FHE.allowThis(moved);
        FHE.allow(moved, from);
        FHE.allow(moved, to);
    }
}

contract OnTopTest is TestFhevm {
    OnTop esc;
    TestUSD usd;
    address platform = makeAddr("platform");
    address courier = makeAddr("courier");
    address customer = makeAddr("customer");
    bytes32 constant ID = keccak256("job-41");
    uint48 deadline;

    function setUp() public override {
        esc = new OnTop();
        usd = TestUSD(address(esc.token()));
        deployCodeTo("OnTop.t.sol:TestUSD", address(usd));
        usd.seed(platform, 100);
        usd.seed(customer, 29);
        deadline = uint48(block.timestamp + 1 days);
        (externalEuint64 qty, bytes memory proof) = encryptUint64(12, address(esc), address(this));
        esc.open(ID, platform, courier, customer, deadline, qty, proof);
    }

    function _offer(uint64 value) private {
        (externalEuint64 qty, bytes memory proof) = encryptUint64(value, address(esc), platform);
        vm.prank(platform);
        esc.offer(ID, qty, proof);
    }

    function _accept() private {
        _offer(14);
        (bool valid, bytes memory proof) = decryptPublicWithSignatures(esc.job(ID).eligible);
        assertTrue(valid);
        vm.prank(courier);
        esc.accept(ID, proof);
    }

    function _tip(uint64 value) private {
        (externalEuint64 qty, bytes memory proof) = encryptUint64(value, address(esc), customer);
        vm.prank(customer);
        esc.tip(ID, qty, proof);
    }

    function _confirm(bool expected) private {
        OnTop.Job memory j = esc.job(ID);
        assertEq(uint8(j.stage), uint8(OnTop.Stage.Pending));
        (bool valid, bytes memory proof) = decryptPublicWithSignatures(j.verdict);
        assertEq(valid, expected);
        esc.finalize(ID, valid, proof);
        assertEq(uint8(esc.job(ID).stage), uint8(expected ? OnTop.Stage.Verified : OnTop.Stage.Withheld));
        vm.expectRevert(OnTop.WrongStage.selector);
        esc.finalize(ID, valid, proof);
    }

    function testFullTip() public {
        _accept();
        _tip(3);
        _confirm(true);
        OnTop.Job memory j = esc.job(ID);
        assertEq(decrypt(j.quote, address(esc), "courier"), 14);
        assertEq(decrypt(j.paid, address(esc), "courier"), 17);
        assertEq(decrypt(usd.balance(courier), address(usd), "courier"), 17);
        assertEq(decrypt(j.received, address(esc), "customer"), 3);
        vm.expectRevert();
        esc.release(ID);
    }

    function testNoSalaryAccess() public {
        _accept();
        _tip(3);
        OnTop.Job memory j = esc.job(ID);
        vm.expectRevert();
        this.read(j.paid, "customer");
        vm.expectRevert();
        this.read(j.quote, "customer");
        vm.expectRevert();
        this.read(j.paid, "platform");
    }

    function read(euint64 handle, string calldata who) external returns (uint64) {
        return decrypt(handle, address(esc), who);
    }

    function testNotEnoughForTip() public {
        usd.seed(customer, 1);
        _accept();
        _tip(3);
        _confirm(false);
        assertEq(decrypt(esc.job(ID).received, address(esc), "customer"), 0);
        assertEq(decrypt(usd.balance(courier), address(usd), "courier"), 14);
        vm.prank(courier);
        esc.recover(ID);
        _confirm(false);
        assertEq(decrypt(usd.balance(courier), address(usd), "courier"), 14);
    }

    function testNoTipReceiptForZero() public {
        _accept();
        _tip(0);
        _confirm(false);
    }

    function testOverflowDoesNotDebit() public {
        usd.seed(customer, type(uint64).max);
        _accept();
        _tip(type(uint64).max);
        _confirm(false);
        assertEq(decrypt(usd.balance(customer), address(usd), "customer"), type(uint64).max);
        assertEq(decrypt(usd.balance(courier), address(usd), "courier"), 14);
    }

    function testCanOnlyRecoverUnpaid() public {
        _accept();
        usd.setStall(true);
        _tip(3);
        vm.prank(courier);
        vm.expectRevert(OnTop.WrongStage.selector);
        esc.recover(ID);
        _confirm(false);
        usd.setStall(false);
        vm.prank(courier);
        esc.recover(ID);
        _confirm(true);
        assertEq(decrypt(usd.balance(courier), address(usd), "courier"), 17);
    }

    function testBelowPolicy() public {
        _offer(11);
        (bool valid, bytes memory proof) = decryptPublicWithSignatures(esc.job(ID).eligible);
        assertFalse(valid);
        vm.startPrank(courier);
        vm.expectRevert();
        esc.accept(ID, proof);
        esc.refund(ID);
        vm.stopPrank();
        assertEq(decrypt(usd.balance(platform), address(usd), "platform"), 100);
    }

    function testRefundRecovery() public {
        _offer(11);
        usd.setStall(true);
        vm.warp(deadline);
        esc.refund(ID);
        usd.setStall(false);
        vm.startPrank(platform);
        esc.recoverRefund(ID);
        esc.recoverRefund(ID);
        vm.stopPrank();
        assertEq(decrypt(usd.balance(platform), address(usd), "platform"), 100);
    }

    function testUnfundedOffer() public {
        _offer(101);
        assertFalse(decryptPublic(esc.job(ID).eligible));
    }

    function testBaseWithoutCustomer() public {
        _accept();
        vm.warp(deadline);
        esc.release(ID);
        assertEq(decrypt(usd.balance(courier), address(usd), "courier"), 14);
        vm.expectRevert();
        esc.release(ID);
    }

    function testCannotReplaceOfferOrTipEarly() public {
        _offer(14);
        vm.startPrank(platform);
        vm.expectRevert(OnTop.WrongStage.selector);
        esc.offer(ID, externalEuint64.wrap(0), "");
        vm.stopPrank();
        vm.prank(customer);
        vm.expectRevert(OnTop.WrongStage.selector);
        esc.tip(ID, externalEuint64.wrap(0), "");
    }

    function testWrongCustomerAndForgedReceipt() public {
        _accept();
        vm.expectRevert(OnTop.Unauthorized.selector);
        esc.tip(ID, externalEuint64.wrap(0), "");
        _tip(3);
        (, bytes memory proof) = decryptPublicWithSignatures(esc.job(ID).eligible);
        vm.expectRevert();
        esc.finalize(ID, true, proof);
        _confirm(true);
    }
}
