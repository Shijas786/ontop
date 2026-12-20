// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IConfidentialUSD {
    function confidentialTransferFrom(address from, address to, euint64 value) external returns (euint64);
    function confidentialTransfer(address to, euint64 value) external returns (euint64);
}

/// @notice One attested delivery per ID. The only supported asset is the
/// all-or-zero cUSDCMock wrapper on BSC testnet. Amounts are in millionths.
contract OnTop is ZamaBscConfig, ReentrancyGuard {
    enum Stage {
        Empty,
        Open,
        Funded,
        Accepted,
        Pending,
        Verified,
        Withheld,
        Refunded,
        NoTip
    }

    struct Job {
        address platform;
        address courier;
        address customer;
        uint48 deadline;
        Stage stage;
        euint64 floor;
        euint64 quote;
        euint64 funded;
        ebool eligible;
        euint64 requested;
        euint64 received;
        euint64 paid;
        ebool verdict;
        euint64 returned;
    }

    IConfidentialUSD public constant token = IConfidentialUSD(0xbD875FBC6048461f703691793049Da082CeF9e78);
    address public immutable cooperative;
    mapping(bytes32 => Job) private jobs;

    event Opened(bytes32 indexed id, address indexed courier, address platform, address customer, uint48 deadline);
    event Offered(bytes32 indexed id, ebool eligible);
    event Accepted(bytes32 indexed id);
    event Settlement(bytes32 indexed id, ebool verdict);
    event Decision(bytes32 indexed id, ebool verdict, bool verified);
    event BaseOnly(bytes32 indexed id);
    event Refund(bytes32 indexed id);

    error Unauthorized();
    error WrongStage();
    error InvalidTerms();
    error Expired();

    constructor() {
        cooperative = msg.sender;
    }

    function job(bytes32 id) external view returns (Job memory) {
        return jobs[id];
    }

    // The cooperative commits the all-in minimum (including guaranteed
    // supplements) before the platform can submit its one binding offer.
    function open(
        bytes32 id,
        address platform,
        address courier,
        address customer,
        uint48 deadline,
        externalEuint64 minimum,
        bytes calldata proof
    ) external {
        if (msg.sender != cooperative) revert Unauthorized();
        Job storage j = jobs[id];
        if (j.stage != Stage.Empty) revert WrongStage();
        if (
            id == 0 || deadline <= block.timestamp || platform == courier || customer == courier || customer == platform
                || !_valid(platform) || !_valid(courier) || !_valid(customer)
        ) revert InvalidTerms();
        j.platform = platform;
        j.courier = courier;
        j.customer = customer;
        j.deadline = deadline;
        j.stage = Stage.Open;
        j.floor = _input(minimum, proof);
        FHE.allow(j.floor, courier);
        emit Opened(id, courier, platform, customer, deadline);
    }

    function offer(bytes32 id, externalEuint64 amount, bytes calldata proof) external nonReentrant {
        Job storage j = _active(id, Stage.Open);
        if (msg.sender != j.platform) revert Unauthorized();
        j.stage = Stage.Funded;
        j.quote = _input(amount, proof);
        j.funded = _collect(j.quote);
        FHE.allow(j.quote, j.courier);
        FHE.allow(j.funded, j.courier);
        ebool policy = FHE.and(FHE.gt(j.floor, 0), FHE.ge(j.quote, j.floor));
        j.eligible = _publish(FHE.and(policy, FHE.eq(j.funded, j.quote)));
        emit Offered(id, j.eligible);
    }

    function accept(bytes32 id, bytes calldata proof) external {
        Job storage j = _active(id, Stage.Funded);
        if (msg.sender != j.courier) revert Unauthorized();
        _verify(j.eligible, true, proof);
        j.stage = Stage.Accepted;
        emit Accepted(id);
    }

    function refund(bytes32 id) external nonReentrant {
        Job storage j = jobs[id];
        if (j.stage != Stage.Funded) revert WrongStage();
        if (msg.sender != j.courier && block.timestamp < j.deadline) revert Unauthorized();
        j.stage = Stage.Refunded;
        j.returned = _send(j.platform, j.funded);
        emit Refund(id);
    }

    function recoverRefund(bytes32 id) external nonReentrant {
        Job storage j = jobs[id];
        if (j.stage != Stage.Refunded) revert WrongStage();
        if (msg.sender != j.platform) revert Unauthorized();
        j.returned = FHE.add(j.returned, _send(j.platform, FHE.sub(j.funded, j.returned)));
        FHE.allowThis(j.returned);
        FHE.allow(j.returned, j.platform);
        emit Refund(id);
    }

    function tip(bytes32 id, externalEuint64 amount, bytes calldata proof) external nonReentrant {
        Job storage j = _active(id, Stage.Accepted);
        if (msg.sender != j.customer) revert Unauthorized();
        j.requested = _input(amount, proof);
        euint64 total = FHE.add(j.quote, j.requested);
        // Never debit a tip that cannot be paid out in uint64.
        euint64 safe = FHE.select(FHE.ge(total, j.quote), j.requested, FHE.asEuint64(0));
        j.received = _collect(safe);
        FHE.allow(j.received, j.customer);
        _settle(id, j, false);
    }

    // No cooperation from the customer is required for base pay.
    function release(bytes32 id) external nonReentrant {
        Job storage j = jobs[id];
        if (j.stage != Stage.Accepted || block.timestamp < j.deadline) revert WrongStage();
        j.stage = Stage.NoTip;
        j.paid = _send(j.courier, j.funded);
        FHE.allow(j.paid, j.courier);
        emit BaseOnly(id);
    }

    function finalize(bytes32 id, bool verified, bytes calldata proof) external {
        Job storage j = jobs[id];
        if (j.stage != Stage.Pending) revert WrongStage();
        _verify(j.verdict, verified, proof);
        j.stage = verified ? Stage.Verified : Stage.Withheld;
        emit Decision(id, j.verdict, verified);
    }

    // Delayed proofs are not transfer failures. Only retry after a signed
    // negative decision, and only ever send the encrypted unpaid balance.
    function recover(bytes32 id) external nonReentrant {
        Job storage j = jobs[id];
        if (msg.sender != j.courier) revert Unauthorized();
        if (j.stage != Stage.Withheld && j.stage != Stage.NoTip) revert WrongStage();
        if (j.stage == Stage.NoTip) {
            j.paid = FHE.add(j.paid, _send(j.courier, FHE.sub(j.funded, j.paid)));
            FHE.allowThis(j.paid);
            FHE.allow(j.paid, j.courier);
            emit BaseOnly(id);
        } else {
            _settle(id, j, true);
        }
    }

    function _settle(bytes32 id, Job storage j, bool retry) private {
        euint64 due = FHE.add(j.funded, j.received);
        euint64 moved = _send(j.courier, retry ? FHE.sub(due, j.paid) : due);
        j.paid = retry ? FHE.add(j.paid, moved) : moved;
        FHE.allowThis(j.paid);
        FHE.allow(j.paid, j.courier);
        ebool tipMatches = FHE.and(FHE.gt(j.requested, 0), FHE.eq(j.requested, j.received));
        ebool payoutMatches = FHE.eq(j.paid, due);
        j.verdict = _publish(FHE.and(j.eligible, FHE.and(tipMatches, payoutMatches)));
        j.stage = Stage.Pending;
        emit Settlement(id, j.verdict);
    }

    function _verify(ebool handle, bool value, bytes calldata proof) private {
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(handle);
        FHE.checkSignatures(handles, abi.encode(value), proof);
    }

    function _publish(ebool bit) private returns (ebool) {
        FHE.allowThis(bit);
        return FHE.makePubliclyDecryptable(bit);
    }

    function _input(externalEuint64 handle, bytes calldata proof) private returns (euint64 value) {
        if (proof.length == 0) revert InvalidTerms();
        value = FHE.fromExternal(handle, proof);
        FHE.allowThis(value);
        FHE.allow(value, msg.sender);
    }

    function _collect(euint64 value) private returns (euint64 actual) {
        FHE.allowTransient(value, address(token));
        actual = token.confidentialTransferFrom(msg.sender, address(this), value);
        FHE.allowThis(actual);
    }

    function _send(address to, euint64 value) private returns (euint64 actual) {
        FHE.allowTransient(value, address(token));
        actual = token.confidentialTransfer(to, value);
        FHE.allowThis(actual);
    }

    function _active(bytes32 id, Stage stage) private view returns (Job storage j) {
        j = jobs[id];
        if (j.stage != stage) revert WrongStage();
        if (block.timestamp >= j.deadline) revert Expired();
    }

    function _valid(address who) private view returns (bool) {
        return who != address(0) && who != address(this) && who != cooperative && who != address(token);
    }
}
