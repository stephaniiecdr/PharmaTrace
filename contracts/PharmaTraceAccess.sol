// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/**
 * @title PharmaTraceAccess
 * @notice Role-Based Access Control (RBAC) + tata kelola komite konsorsium PharmaTrace.
 *
 * Pemetaan aktor AF3 -> role:
 *   MANUFACTURER_ROLE : Produsen          (terbit, kirim)
 *   DISTRIBUTOR_ROLE  : Distributor       (terima, kirim)
 *   WAREHOUSE_ROLE    : Gudang            (terima, serah terima / handover)
 *   PHARMACY_ROLE     : Apotek / RS       (terima, lapor anomali)
 *   AUDITOR_ROLE      : Auditor Independen (baca & verifikasi hash, tanpa hak tulis distribusi)
 *   REGULATOR_ROLE    : Regulator         (observer, tanpa hak tulis apa pun)
 *   COMMITTEE_ROLE    : 4 anggota pendiri konsorsium (Produsen, Distributor, Faskes, Auditor)
 *
 * Aturan tata kelola (AF3 slide 6 & 8: "disetujui >= 3 dari 4 anggota pendiri"):
 *   - Role aktor hanya bisa diberikan/dicabut lewat proposal komite yang disetujui 3 dari 4.
 *   - Tidak ada super-admin: DEFAULT_ADMIN_ROLE tidak pernah diberikan kepada siapa pun dan
 *     grantRole / revokeRole / renounceRole bawaan OpenZeppelin dinonaktifkan.
 *   - Keanggotaan komite DITETAPKAN saat deploy dan tidak dapat diubah lewat proposal,
 *     sehingga jumlah anggota selalu 4 dan kuorum 3 dari 4 selalu dapat tercapai.
 *   - Satu akun hanya boleh memegang satu role aktor (pemisahan tugas).
 *
 * PENTING: voting di kontrak ini HANYA mengatur role aplikasi (siapa boleh memanggil fungsi
 * kontrak). Voting ini TIDAK mengubah validator QBFT maupun node allowlist jaringan Besu.
 * Perubahan validator dilakukan di level jaringan (RPC qbft_proposeValidatorVote oleh
 * validator) dan perubahan allowlist dilakukan dengan memperbarui permissions_config.toml
 * di setiap node.
 */
abstract contract PharmaTraceAccess is AccessControl {
    bytes32 public constant MANUFACTURER_ROLE = keccak256("MANUFACTURER_ROLE");
    bytes32 public constant DISTRIBUTOR_ROLE = keccak256("DISTRIBUTOR_ROLE");
    bytes32 public constant WAREHOUSE_ROLE = keccak256("WAREHOUSE_ROLE");
    bytes32 public constant PHARMACY_ROLE = keccak256("PHARMACY_ROLE");
    bytes32 public constant AUDITOR_ROLE = keccak256("AUDITOR_ROLE");
    bytes32 public constant REGULATOR_ROLE = keccak256("REGULATOR_ROLE");
    bytes32 public constant COMMITTEE_ROLE = keccak256("COMMITTEE_ROLE");

    uint8 public constant COMMITTEE_SIZE = 4;
    uint8 public constant APPROVAL_THRESHOLD = 3;

    struct RoleProposal {
        bytes32 role;
        address account;
        bool grant; // true = beri role, false = cabut role
        address proposer;
        uint8 approvals;
        bool executed;
        uint64 createdAt;
    }

    RoleProposal[] private _proposals;
    mapping(uint256 => mapping(address => bool)) private _approvedBy;
    mapping(address => bytes32) private _actorRoleOf;
    address[] private _committee;

    error InvalidAddress();
    error DuplicateCommitteeMember(address member);
    error ArrayLengthMismatch();
    error RoleNotManageable(bytes32 role);
    error AccountAlreadyHasActorRole(address account, bytes32 existingRole);
    error AccountDoesNotHaveRole(address account, bytes32 role);
    error ProposalNotFound(uint256 proposalId);
    error ProposalAlreadyExecuted(uint256 proposalId);
    error AlreadyApproved(uint256 proposalId, address approver);
    error DirectRoleManagementDisabled();

    event RoleChangeProposed(uint256 indexed proposalId, bytes32 indexed role, address indexed account, bool grant, address proposer);
    event RoleChangeApproved(uint256 indexed proposalId, address indexed approver, uint8 approvals);
    event RoleChangeExecuted(uint256 indexed proposalId, bytes32 indexed role, address indexed account, bool grant);

    /**
     * @param committee  4 akun anggota pendiri konsorsium (tetap, tidak dapat diubah).
     * @param roles      role aktor awal (harus salah satu dari 6 role aktor).
     * @param accounts   akun penerima role awal, berpasangan dengan `roles`.
     * Role awal diberikan saat deploy (bootstrap) agar konsorsium bisa langsung beroperasi;
     * perubahan setelahnya wajib lewat voting komite.
     */
    constructor(address[4] memory committee, bytes32[] memory roles, address[] memory accounts) {
        for (uint256 i = 0; i < COMMITTEE_SIZE; i++) {
            address member = committee[i];
            if (member == address(0)) revert InvalidAddress();
            if (hasRole(COMMITTEE_ROLE, member)) revert DuplicateCommitteeMember(member);
            _grantRole(COMMITTEE_ROLE, member);
            _committee.push(member);
        }
        if (roles.length != accounts.length) revert ArrayLengthMismatch();
        for (uint256 i = 0; i < roles.length; i++) {
            _validateRoleChange(roles[i], accounts[i], true);
            _assignActorRole(roles[i], accounts[i]);
        }
    }

    // ------------------------------------------------------------------
    // Tata kelola komite
    // ------------------------------------------------------------------

    /// @notice Anggota komite mengusulkan pemberian/pencabutan role aktor. Pengusul otomatis menyetujui.
    function proposeRoleChange(bytes32 role, address account, bool grant)
        external
        onlyRole(COMMITTEE_ROLE)
        returns (uint256 proposalId)
    {
        _validateRoleChange(role, account, grant);
        proposalId = _proposals.length;
        _proposals.push(
            RoleProposal({
                role: role,
                account: account,
                grant: grant,
                proposer: msg.sender,
                approvals: 0,
                executed: false,
                createdAt: uint64(block.timestamp)
            })
        );
        emit RoleChangeProposed(proposalId, role, account, grant, msg.sender);
        _approve(proposalId);
    }

    /// @notice Anggota komite menyetujui proposal. Dieksekusi otomatis saat mencapai 3 persetujuan.
    function approveProposal(uint256 proposalId) external onlyRole(COMMITTEE_ROLE) {
        if (proposalId >= _proposals.length) revert ProposalNotFound(proposalId);
        _approve(proposalId);
    }

    function _approve(uint256 proposalId) private {
        RoleProposal storage p = _proposals[proposalId];
        if (p.executed) revert ProposalAlreadyExecuted(proposalId);
        if (_approvedBy[proposalId][msg.sender]) revert AlreadyApproved(proposalId, msg.sender);

        _approvedBy[proposalId][msg.sender] = true;
        p.approvals += 1;
        emit RoleChangeApproved(proposalId, msg.sender, p.approvals);

        if (p.approvals >= APPROVAL_THRESHOLD) {
            // Validasi ulang: kondisi bisa berubah sejak proposal dibuat.
            _validateRoleChange(p.role, p.account, p.grant);
            p.executed = true;
            if (p.grant) {
                _assignActorRole(p.role, p.account);
            } else {
                delete _actorRoleOf[p.account];
                _revokeRole(p.role, p.account);
            }
            emit RoleChangeExecuted(proposalId, p.role, p.account, p.grant);
        }
    }

    /// @dev Hanya 6 role aktor yang dapat dikelola. COMMITTEE_ROLE dan DEFAULT_ADMIN_ROLE ditolak.
    function _validateRoleChange(bytes32 role, address account, bool grant) private view {
        if (!isActorRole(role)) revert RoleNotManageable(role);
        if (account == address(0)) revert InvalidAddress();
        if (grant) {
            bytes32 existing = _actorRoleOf[account];
            if (existing != bytes32(0)) revert AccountAlreadyHasActorRole(account, existing);
        } else if (!hasRole(role, account)) {
            revert AccountDoesNotHaveRole(account, role);
        }
    }

    function _assignActorRole(bytes32 role, address account) private {
        _actorRoleOf[account] = role;
        _grantRole(role, account);
    }

    // ------------------------------------------------------------------
    // Nonaktifkan manajemen role langsung bawaan OpenZeppelin
    // ------------------------------------------------------------------

    function grantRole(bytes32, address) public pure override {
        revert DirectRoleManagementDisabled();
    }

    function revokeRole(bytes32, address) public pure override {
        revert DirectRoleManagementDisabled();
    }

    /// @dev Dinonaktifkan agar anggota komite tidak bisa mengurangi kuorum dan
    ///      aktor tidak bisa meninggalkan batch yang sedang ia pegang tanpa keputusan komite.
    function renounceRole(bytes32, address) public pure override {
        revert DirectRoleManagementDisabled();
    }

    // ------------------------------------------------------------------
    // Fungsi baca
    // ------------------------------------------------------------------

    function isActorRole(bytes32 role) public pure returns (bool) {
        return role == MANUFACTURER_ROLE || role == DISTRIBUTOR_ROLE || role == WAREHOUSE_ROLE
            || role == PHARMACY_ROLE || role == AUDITOR_ROLE || role == REGULATOR_ROLE;
    }

    /// @notice Role aktor milik `account` (bytes32(0) jika tidak punya).
    function getActorRole(address account) external view returns (bytes32) {
        return _actorRoleOf[account];
    }

    function getCommittee() external view returns (address[] memory) {
        return _committee;
    }

    function proposalCount() external view returns (uint256) {
        return _proposals.length;
    }

    function getProposal(uint256 proposalId) external view returns (RoleProposal memory) {
        if (proposalId >= _proposals.length) revert ProposalNotFound(proposalId);
        return _proposals[proposalId];
    }

    function hasApproved(uint256 proposalId, address member) external view returns (bool) {
        return _approvedBy[proposalId][member];
    }
}
