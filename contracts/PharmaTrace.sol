// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PharmaTraceAccess} from "./PharmaTraceAccess.sol";

/**
 * @title PharmaTrace
 * @notice Pencatatan & penelusuran distribusi batch obat: Produsen -> Distributor -> (Gudang) -> Apotek/RS.
 *
 * Lima aktivitas (AF3): Issue, Ship, Receive, Handover, Report Anomaly.
 * Dokumen asli (faktur, surat jalan, dll.) tetap OFF-CHAIN; kontrak hanya menyimpan hash SHA-256-nya.
 *
 * State machine status batch:
 *   Issued    --ship (Produsen -> Distributor)-------------------> InTransit
 *   Received  --ship (Distributor -> Gudang / Apotek-RS)---------> InTransit
 *   Received  --handover (Gudang -> Apotek-RS)-------------------> InTransit
 *   InTransit --receive (hanya penerima yang ditunjuk)-----------> Received
 *                                         (jika penerima Apotek/RS) Delivered  [final]
 *
 * Catatan keterbatasan: fungsi `view` tidak dibatasi per role. Di blockchain berbasis EVM
 * seluruh state kontrak dapat dibaca oleh siapa pun yang punya akses ke node, dan `eth_call`
 * tidak ditandatangani sehingga identitas pemanggil dapat dipalsukan. Pembatasan baca yang
 * sesungguhnya ada di level jaringan (hanya node konsorsium di allowlist, RPC hanya localhost).
 */
contract PharmaTrace is PharmaTraceAccess {
    enum Status { None, Issued, InTransit, Received, Delivered }
    enum ActivityType { Issue, Ship, Receive, Handover, Anomaly }

    struct Batch {
        string batchId;
        string productName;
        uint256 quantity; // jumlah unit saat diterbitkan
        uint256 currentQuantity; // jumlah unit aktual pada pemegang terakhir
        uint256 pendingQuantity; // jumlah unit yang sedang dikirim (0 jika tidak dalam pengiriman)
        uint64 expiryDate;
        uint64 createdAt;
        address manufacturer;
        address currentHolder;
        address pendingRecipient; // penerima yang ditunjuk saat InTransit
        Status status;
    }

    struct Activity {
        ActivityType activityType;
        address actor; // penanda tangan transaksi (identitas digital aktor)
        address counterparty; // penerima (ship/handover) atau pengirim (receive)
        uint256 quantity;
        bytes32 documentHash; // SHA-256 dokumen off-chain (0 jika tidak ada)
        uint64 timestamp;
    }

    struct Anomaly {
        address reporter;
        string description;
        bytes32 evidenceHash;
        uint64 timestamp;
        bool automatic; // true = dicatat otomatis oleh kontrak (selisih jumlah)
    }

    uint256 public constant MAX_BATCH_ID_LENGTH = 64;
    uint256 public constant MAX_PRODUCT_NAME_LENGTH = 100;
    uint256 public constant MAX_DESCRIPTION_LENGTH = 280;

    mapping(bytes32 => Batch) private _batches;
    mapping(bytes32 => Activity[]) private _history;
    mapping(bytes32 => Anomaly[]) private _anomalies;
    mapping(bytes32 => mapping(bytes32 => bool)) private _documentRecorded;
    string[] private _batchIds;

    error InvalidInput(string field);
    error BatchAlreadyExists(string batchId);
    error BatchNotFound(string batchId);
    error InvalidStatus(Status current);
    error NotCurrentHolder(address caller, address holder);
    error NotPendingRecipient(address caller, address expected);
    error InvalidRecipient(address recipient);
    error InvalidQuantity(uint256 received, uint256 sent);
    error UnauthorizedActor(address caller);
    error NotInvolvedInBatch(address caller);

    event BatchIssued(bytes32 indexed batchKey, string batchId, address indexed manufacturer, uint256 quantity, bytes32 documentHash);
    event BatchShipped(bytes32 indexed batchKey, address indexed from, address indexed to, uint256 quantity, bytes32 documentHash);
    event BatchHandedOver(bytes32 indexed batchKey, address indexed from, address indexed to, uint256 quantity, bytes32 documentHash);
    event BatchReceived(bytes32 indexed batchKey, address indexed receiver, address indexed from, uint256 receivedQuantity, uint256 sentQuantity, Status newStatus);
    event AnomalyReported(bytes32 indexed batchKey, address indexed reporter, string description, bytes32 evidenceHash, bool automatic);

    constructor(address[4] memory committee, bytes32[] memory roles, address[] memory accounts)
        PharmaTraceAccess(committee, roles, accounts)
    {}

    // ------------------------------------------------------------------
    // 1. Issue Batch (Produsen)
    // ------------------------------------------------------------------

    function issueBatch(
        string calldata batchId,
        string calldata productName,
        uint256 quantity,
        uint64 expiryDate,
        bytes32 documentHash
    ) external onlyRole(MANUFACTURER_ROLE) {
        _requireLength(batchId, MAX_BATCH_ID_LENGTH, "batchId");
        _requireLength(productName, MAX_PRODUCT_NAME_LENGTH, "productName");
        if (quantity == 0) revert InvalidInput("quantity");
        if (expiryDate <= block.timestamp) revert InvalidInput("expiryDate");
        if (documentHash == bytes32(0)) revert InvalidInput("documentHash");

        bytes32 key = batchKey(batchId);
        Batch storage b = _batches[key];
        if (b.status != Status.None) revert BatchAlreadyExists(batchId);

        b.batchId = batchId;
        b.productName = productName;
        b.quantity = quantity;
        b.currentQuantity = quantity;
        b.expiryDate = expiryDate;
        b.createdAt = uint64(block.timestamp);
        b.manufacturer = msg.sender;
        b.currentHolder = msg.sender;
        b.status = Status.Issued;
        _batchIds.push(batchId);

        _record(key, ActivityType.Issue, address(0), quantity, documentHash);
        emit BatchIssued(key, batchId, msg.sender, quantity, documentHash);
    }

    // ------------------------------------------------------------------
    // 2. Ship Batch (Produsen -> Distributor, Distributor -> Gudang / Apotek-RS)
    // ------------------------------------------------------------------

    function shipBatch(string calldata batchId, address recipient, bytes32 documentHash) external {
        bytes32 key = batchKey(batchId);
        Batch storage b = _getExisting(key, batchId);

        if (hasRole(MANUFACTURER_ROLE, msg.sender)) {
            if (b.status != Status.Issued) revert InvalidStatus(b.status);
            if (!hasRole(DISTRIBUTOR_ROLE, recipient)) revert InvalidRecipient(recipient);
        } else if (hasRole(DISTRIBUTOR_ROLE, msg.sender)) {
            if (b.status != Status.Received) revert InvalidStatus(b.status);
            if (!hasRole(WAREHOUSE_ROLE, recipient) && !hasRole(PHARMACY_ROLE, recipient)) {
                revert InvalidRecipient(recipient);
            }
        } else {
            revert UnauthorizedActor(msg.sender);
        }

        _dispatch(key, b, recipient, documentHash, ActivityType.Ship);
        emit BatchShipped(key, msg.sender, recipient, b.pendingQuantity, documentHash);
    }

    // ------------------------------------------------------------------
    // 4. Handover (Gudang -> Apotek/RS)
    // ------------------------------------------------------------------

    function handoverBatch(string calldata batchId, address pharmacy, bytes32 documentHash)
        external
        onlyRole(WAREHOUSE_ROLE)
    {
        bytes32 key = batchKey(batchId);
        Batch storage b = _getExisting(key, batchId);
        if (b.status != Status.Received) revert InvalidStatus(b.status);
        if (!hasRole(PHARMACY_ROLE, pharmacy)) revert InvalidRecipient(pharmacy);

        _dispatch(key, b, pharmacy, documentHash, ActivityType.Handover);
        emit BatchHandedOver(key, msg.sender, pharmacy, b.pendingQuantity, documentHash);
    }

    /// @dev Logika bersama Ship & Handover: pengirim harus pemegang batch; batch berpindah utuh.
    function _dispatch(bytes32 key, Batch storage b, address recipient, bytes32 documentHash, ActivityType activityType)
        private
    {
        if (b.currentHolder != msg.sender) revert NotCurrentHolder(msg.sender, b.currentHolder);
        if (documentHash == bytes32(0)) revert InvalidInput("documentHash");

        b.status = Status.InTransit;
        b.pendingRecipient = recipient;
        b.pendingQuantity = b.currentQuantity;

        _record(key, activityType, recipient, b.pendingQuantity, documentHash);
    }

    // ------------------------------------------------------------------
    // 3. Receive Batch (hanya penerima yang ditunjuk - konfirmasi dua pihak)
    // ------------------------------------------------------------------

    /// @param documentHash hash bukti terima (opsional, boleh 0).
    function receiveBatch(string calldata batchId, uint256 receivedQuantity, bytes32 documentHash) external {
        bytes32 key = batchKey(batchId);
        Batch storage b = _getExisting(key, batchId);
        if (b.status != Status.InTransit) revert InvalidStatus(b.status);
        if (msg.sender != b.pendingRecipient) revert NotPendingRecipient(msg.sender, b.pendingRecipient);
        // Penerima harus masih memegang role penerima (role bisa dicabut komite saat batch di jalan).
        bool isPharmacy = hasRole(PHARMACY_ROLE, msg.sender);
        if (!isPharmacy && !hasRole(DISTRIBUTOR_ROLE, msg.sender) && !hasRole(WAREHOUSE_ROLE, msg.sender)) {
            revert UnauthorizedActor(msg.sender);
        }

        uint256 sent = b.pendingQuantity;
        if (receivedQuantity == 0 || receivedQuantity > sent) revert InvalidQuantity(receivedQuantity, sent);

        address from = b.currentHolder;
        b.currentHolder = msg.sender;
        b.currentQuantity = receivedQuantity;
        b.pendingQuantity = 0;
        b.pendingRecipient = address(0);
        b.status = isPharmacy ? Status.Delivered : Status.Received;

        _record(key, ActivityType.Receive, from, receivedQuantity, documentHash);
        emit BatchReceived(key, msg.sender, from, receivedQuantity, sent, b.status);

        if (receivedQuantity < sent) {
            string memory description = string.concat(
                "Selisih jumlah: dikirim ",
                _toString(sent),
                ", diterima ",
                _toString(receivedQuantity)
            );
            _addAnomaly(key, description, documentHash, true);
        }
    }

    // ------------------------------------------------------------------
    // 5. Report Anomaly (Apotek/RS yang memegang / akan menerima batch)
    // ------------------------------------------------------------------

    /// @param evidenceHash hash dokumen/foto bukti (opsional, boleh 0).
    function reportAnomaly(string calldata batchId, string calldata description, bytes32 evidenceHash)
        external
        onlyRole(PHARMACY_ROLE)
    {
        bytes32 key = batchKey(batchId);
        Batch storage b = _getExisting(key, batchId);
        if (msg.sender != b.currentHolder && msg.sender != b.pendingRecipient) revert NotInvolvedInBatch(msg.sender);
        _requireLength(description, MAX_DESCRIPTION_LENGTH, "description");

        _addAnomaly(key, description, evidenceHash, false);
    }

    function _addAnomaly(bytes32 key, string memory description, bytes32 evidenceHash, bool automatic) private {
        _anomalies[key].push(
            Anomaly({
                reporter: msg.sender,
                description: description,
                evidenceHash: evidenceHash,
                timestamp: uint64(block.timestamp),
                automatic: automatic
            })
        );
        _record(key, ActivityType.Anomaly, address(0), 0, evidenceHash);
        emit AnomalyReported(key, msg.sender, description, evidenceHash, automatic);
    }

    // ------------------------------------------------------------------
    // Utilitas internal
    // ------------------------------------------------------------------

    function _record(bytes32 key, ActivityType activityType, address counterparty, uint256 quantity, bytes32 documentHash)
        private
    {
        _history[key].push(
            Activity({
                activityType: activityType,
                actor: msg.sender,
                counterparty: counterparty,
                quantity: quantity,
                documentHash: documentHash,
                timestamp: uint64(block.timestamp)
            })
        );
        if (documentHash != bytes32(0)) _documentRecorded[key][documentHash] = true;
    }

    function _getExisting(bytes32 key, string calldata batchId) private view returns (Batch storage b) {
        b = _batches[key];
        if (b.status == Status.None) revert BatchNotFound(batchId);
    }

    /// @dev Angka -> teks desimal. Tidak memakai OpenZeppelin Strings karena versi 5.6 memakai
    ///      opcode MCOPY (EVM Cancun), sedangkan genesis Besu proyek ini memakai fork London.
    function _toString(uint256 value) private pure returns (string memory) {
        if (value == 0) return "0";
        uint256 digits;
        for (uint256 v = value; v != 0; v /= 10) digits++;
        bytes memory buffer = new bytes(digits);
        while (value != 0) {
            digits--;
            buffer[digits] = bytes1(uint8(48 + (value % 10)));
            value /= 10;
        }
        return string(buffer);
    }

    function _requireLength(string calldata value, uint256 maxLength, string memory field) private pure {
        uint256 len = bytes(value).length;
        if (len == 0 || len > maxLength) revert InvalidInput(field);
    }

    // ------------------------------------------------------------------
    // Fungsi baca (penelusuran & verifikasi)
    // ------------------------------------------------------------------

    function batchKey(string calldata batchId) public pure returns (bytes32) {
        return keccak256(bytes(batchId));
    }

    function batchExists(string calldata batchId) external view returns (bool) {
        return _batches[batchKey(batchId)].status != Status.None;
    }

    function getBatch(string calldata batchId) external view returns (Batch memory) {
        bytes32 key = batchKey(batchId);
        return _getExisting(key, batchId);
    }

    function getBatchHistory(string calldata batchId) external view returns (Activity[] memory) {
        bytes32 key = batchKey(batchId);
        _getExisting(key, batchId);
        return _history[key];
    }

    function getAnomalies(string calldata batchId) external view returns (Anomaly[] memory) {
        bytes32 key = batchKey(batchId);
        _getExisting(key, batchId);
        return _anomalies[key];
    }

    /// @notice Auditor/regulator mencocokkan hash dokumen off-chain dengan catatan on-chain.
    function isDocumentRecorded(string calldata batchId, bytes32 documentHash) external view returns (bool) {
        return _documentRecorded[batchKey(batchId)][documentHash];
    }

    function batchCount() external view returns (uint256) {
        return _batchIds.length;
    }

    function getAllBatchIds() external view returns (string[] memory) {
        return _batchIds;
    }
}
