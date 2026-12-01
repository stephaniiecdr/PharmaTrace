// Pengujian RBAC & tata kelola komite (voting 3 dari 4).
import { expect } from "chai";
import { ethers, networkHelpers, deployPharmaTrace, issuedFixture, docHash, BATCH, QTY } from "./fixtures.js";

const { loadFixture } = networkHelpers;

describe("PharmaTraceAccess - RBAC & komite", function () {
  describe("Deploy & role awal", function () {
    it("mencatat 4 anggota komite pendiri", async function () {
      const { contract, committee, roleIds } = await loadFixture(deployPharmaTrace);
      expect(await contract.getCommittee()).to.deep.equal(committee);
      for (const m of committee) expect(await contract.hasRole(roleIds.COMMITTEE, m)).to.equal(true);
    });

    it("memberi tepat satu role aktor ke setiap akun awal", async function () {
      const { contract, roleIds, manufacturer, distributor, warehouse, pharmacy, auditor, regulator, outsider } =
        await loadFixture(deployPharmaTrace);
      expect(await contract.getActorRole(manufacturer.address)).to.equal(roleIds.MANUFACTURER);
      expect(await contract.getActorRole(distributor.address)).to.equal(roleIds.DISTRIBUTOR);
      expect(await contract.getActorRole(warehouse.address)).to.equal(roleIds.WAREHOUSE);
      expect(await contract.getActorRole(pharmacy.address)).to.equal(roleIds.PHARMACY);
      expect(await contract.getActorRole(auditor.address)).to.equal(roleIds.AUDITOR);
      expect(await contract.getActorRole(regulator.address)).to.equal(roleIds.REGULATOR);
      expect(await contract.getActorRole(outsider.address)).to.equal(ethers.ZeroHash);
    });

    it("tidak ada super-admin: deployer tidak memegang role apa pun", async function () {
      const { contract, roleIds, deployer, committee } = await loadFixture(deployPharmaTrace);
      expect(await contract.hasRole(roleIds.DEFAULT_ADMIN, deployer.address)).to.equal(false);
      expect(await contract.getActorRole(deployer.address)).to.equal(ethers.ZeroHash);
      for (const m of committee) expect(await contract.hasRole(roleIds.DEFAULT_ADMIN, m)).to.equal(false);
    });

    it("menolak konfigurasi komite / role awal yang tidak valid", async function () {
      const { Factory, roleIds, manufacturer, distributor, pharmacy, auditor, outsider } = await loadFixture(deployPharmaTrace);
      const c = [manufacturer.address, distributor.address, pharmacy.address, auditor.address];
      await expect(Factory.deploy([manufacturer.address, manufacturer.address, pharmacy.address, auditor.address], [], []))
        .to.be.revertedWithCustomError(Factory, "DuplicateCommitteeMember");
      await expect(Factory.deploy([ethers.ZeroAddress, distributor.address, pharmacy.address, auditor.address], [], []))
        .to.be.revertedWithCustomError(Factory, "InvalidAddress");
      await expect(Factory.deploy(c, [roleIds.AUDITOR], []))
        .to.be.revertedWithCustomError(Factory, "ArrayLengthMismatch");
      await expect(Factory.deploy(c, [roleIds.COMMITTEE], [outsider.address]))
        .to.be.revertedWithCustomError(Factory, "RoleNotManageable");
      await expect(Factory.deploy(c, [roleIds.DISTRIBUTOR, roleIds.WAREHOUSE], [outsider.address, outsider.address]))
        .to.be.revertedWithCustomError(Factory, "AccountAlreadyHasActorRole");
    });
  });

  describe("Manajemen role langsung dinonaktifkan", function () {
    it("grantRole / revokeRole / renounceRole selalu ditolak, termasuk oleh anggota komite", async function () {
      const { contract, roleIds, manufacturer, distributor, outsider } = await loadFixture(deployPharmaTrace);
      await expect(contract.connect(manufacturer).grantRole(roleIds.DISTRIBUTOR, outsider.address))
        .to.be.revertedWithCustomError(contract, "DirectRoleManagementDisabled");
      await expect(contract.connect(manufacturer).revokeRole(roleIds.DISTRIBUTOR, distributor.address))
        .to.be.revertedWithCustomError(contract, "DirectRoleManagementDisabled");
      await expect(contract.connect(manufacturer).renounceRole(roleIds.COMMITTEE, manufacturer.address))
        .to.be.revertedWithCustomError(contract, "DirectRoleManagementDisabled");
    });
  });

  describe("Voting komite 3 dari 4", function () {
    it("role baru baru berlaku setelah 3 persetujuan", async function () {
      const { contract, roleIds, manufacturer, distributor, pharmacy, newcomer } = await loadFixture(deployPharmaTrace);

      await expect(contract.connect(manufacturer).proposeRoleChange(roleIds.WAREHOUSE, newcomer.address, true))
        .to.emit(contract, "RoleChangeProposed").withArgs(0n, roleIds.WAREHOUSE, newcomer.address, true, manufacturer.address)
        .and.to.emit(contract, "RoleChangeApproved").withArgs(0n, manufacturer.address, 1);

      await contract.connect(distributor).approveProposal(0);
      expect(await contract.hasRole(roleIds.WAREHOUSE, newcomer.address)).to.equal(false); // baru 2/4

      await expect(contract.connect(pharmacy).approveProposal(0))
        .to.emit(contract, "RoleChangeExecuted").withArgs(0n, roleIds.WAREHOUSE, newcomer.address, true);
      expect(await contract.hasRole(roleIds.WAREHOUSE, newcomer.address)).to.equal(true);
      expect(await contract.getActorRole(newcomer.address)).to.equal(roleIds.WAREHOUSE);

      const p = await contract.getProposal(0);
      expect(p.approvals).to.equal(3n);
      expect(p.executed).to.equal(true);
    });

    it("pencabutan role lewat voting langsung memblokir aktivitas akun tersebut", async function () {
      const { contract, roleIds, manufacturer, distributor, pharmacy, auditor } = await loadFixture(issuedFixture);
      await contract.connect(distributor).proposeRoleChange(roleIds.MANUFACTURER, manufacturer.address, false);
      await contract.connect(pharmacy).approveProposal(0);
      await contract.connect(auditor).approveProposal(0);

      expect(await contract.hasRole(roleIds.MANUFACTURER, manufacturer.address)).to.equal(false);
      expect(await contract.getActorRole(manufacturer.address)).to.equal(ethers.ZeroHash);
      // Produsen yang dicabut tidak bisa lagi mengirim maupun menerbitkan batch.
      await expect(contract.connect(manufacturer).shipBatch(BATCH, distributor.address, docHash("x")))
        .to.be.revertedWithCustomError(contract, "UnauthorizedActor");
      // ...tetapi tetap anggota komite (keanggotaan komite tidak bisa dicabut lewat proposal).
      expect(await contract.hasRole(roleIds.COMMITTEE, manufacturer.address)).to.equal(true);
    });

    it("hanya anggota komite yang boleh mengusulkan dan menyetujui", async function () {
      const { contract, roleIds, manufacturer, regulator, warehouse, newcomer } = await loadFixture(deployPharmaTrace);
      await expect(contract.connect(regulator).proposeRoleChange(roleIds.WAREHOUSE, newcomer.address, true))
        .to.be.revertedWithCustomError(contract, "AccessControlUnauthorizedAccount")
        .withArgs(regulator.address, roleIds.COMMITTEE);
      await contract.connect(manufacturer).proposeRoleChange(roleIds.WAREHOUSE, newcomer.address, true);
      await expect(contract.connect(warehouse).approveProposal(0))
        .to.be.revertedWithCustomError(contract, "AccessControlUnauthorizedAccount");
    });

    it("menolak persetujuan ganda, proposal yang sudah dieksekusi, dan proposal yang tidak ada", async function () {
      const { contract, roleIds, manufacturer, distributor, pharmacy, auditor, newcomer } = await loadFixture(deployPharmaTrace);
      await contract.connect(manufacturer).proposeRoleChange(roleIds.WAREHOUSE, newcomer.address, true);
      await expect(contract.connect(manufacturer).approveProposal(0))
        .to.be.revertedWithCustomError(contract, "AlreadyApproved").withArgs(0n, manufacturer.address);
      await contract.connect(distributor).approveProposal(0);
      await contract.connect(pharmacy).approveProposal(0);
      await expect(contract.connect(auditor).approveProposal(0))
        .to.be.revertedWithCustomError(contract, "ProposalAlreadyExecuted").withArgs(0n);
      await expect(contract.connect(auditor).approveProposal(99))
        .to.be.revertedWithCustomError(contract, "ProposalNotFound").withArgs(99n);
    });

    it("COMMITTEE_ROLE dan DEFAULT_ADMIN_ROLE tidak dapat diusulkan (kuorum komite terlindungi)", async function () {
      const { contract, roleIds, manufacturer, distributor, newcomer } = await loadFixture(deployPharmaTrace);
      for (const role of [roleIds.COMMITTEE, roleIds.DEFAULT_ADMIN]) {
        await expect(contract.connect(manufacturer).proposeRoleChange(role, newcomer.address, true))
          .to.be.revertedWithCustomError(contract, "RoleNotManageable").withArgs(role);
        await expect(contract.connect(manufacturer).proposeRoleChange(role, distributor.address, false))
          .to.be.revertedWithCustomError(contract, "RoleNotManageable").withArgs(role);
      }
      expect(await contract.getCommittee()).to.have.length(4);
    });

    it("menolak alamat nol, akun yang sudah punya role aktor, dan pencabutan role yang tidak dimiliki", async function () {
      const { contract, roleIds, manufacturer, distributor, newcomer } = await loadFixture(deployPharmaTrace);
      await expect(contract.connect(manufacturer).proposeRoleChange(roleIds.WAREHOUSE, ethers.ZeroAddress, true))
        .to.be.revertedWithCustomError(contract, "InvalidAddress");
      await expect(contract.connect(manufacturer).proposeRoleChange(roleIds.WAREHOUSE, distributor.address, true))
        .to.be.revertedWithCustomError(contract, "AccountAlreadyHasActorRole").withArgs(distributor.address, roleIds.DISTRIBUTOR);
      await expect(contract.connect(manufacturer).proposeRoleChange(roleIds.WAREHOUSE, newcomer.address, false))
        .to.be.revertedWithCustomError(contract, "AccountDoesNotHaveRole").withArgs(newcomer.address, roleIds.WAREHOUSE);
    });

    it("memvalidasi ulang saat eksekusi: proposal kedua untuk akun yang sama gagal", async function () {
      const { contract, roleIds, manufacturer, distributor, pharmacy, auditor, newcomer } = await loadFixture(deployPharmaTrace);
      await contract.connect(manufacturer).proposeRoleChange(roleIds.WAREHOUSE, newcomer.address, true); // id 0
      await contract.connect(manufacturer).proposeRoleChange(roleIds.DISTRIBUTOR, newcomer.address, true); // id 1
      await contract.connect(distributor).approveProposal(0);
      await contract.connect(pharmacy).approveProposal(0); // id 0 dieksekusi -> newcomer = WAREHOUSE
      await contract.connect(distributor).approveProposal(1);
      await expect(contract.connect(auditor).approveProposal(1))
        .to.be.revertedWithCustomError(contract, "AccountAlreadyHasActorRole");
      expect(await contract.hasRole(roleIds.DISTRIBUTOR, newcomer.address)).to.equal(false);
    });

    it("akun yang dicabut dapat diberi role baru lewat voting berikutnya", async function () {
      const { contract, roleIds, manufacturer, distributor, pharmacy, auditor, distributor2 } = await loadFixture(deployPharmaTrace);
      await contract.connect(manufacturer).proposeRoleChange(roleIds.DISTRIBUTOR, distributor2.address, false);
      await contract.connect(distributor).approveProposal(0);
      await contract.connect(pharmacy).approveProposal(0);
      await contract.connect(manufacturer).proposeRoleChange(roleIds.WAREHOUSE, distributor2.address, true);
      await contract.connect(pharmacy).approveProposal(1);
      await contract.connect(auditor).approveProposal(1);
      expect(await contract.getActorRole(distributor2.address)).to.equal(roleIds.WAREHOUSE);
    });
  });

  describe("Regulator & auditor tanpa hak tulis distribusi", function () {
    it("regulator ditolak di kelima aktivitas", async function () {
      const { contract, roleIds, regulator, distributor, pharmacy, expiry } = await loadFixture(issuedFixture);
      const r = contract.connect(regulator);
      await expect(r.issueBatch("BATCH-R", "X", 1, expiry, docHash("x")))
        .to.be.revertedWithCustomError(contract, "AccessControlUnauthorizedAccount").withArgs(regulator.address, roleIds.MANUFACTURER);
      await expect(r.shipBatch(BATCH, distributor.address, docHash("x"))).to.be.revertedWithCustomError(contract, "UnauthorizedActor");
      await expect(r.receiveBatch(BATCH, QTY, docHash("x"))).to.be.revertedWithCustomError(contract, "InvalidStatus");
      await expect(r.handoverBatch(BATCH, pharmacy.address, docHash("x")))
        .to.be.revertedWithCustomError(contract, "AccessControlUnauthorizedAccount").withArgs(regulator.address, roleIds.WAREHOUSE);
      await expect(r.reportAnomaly(BATCH, "palsu", docHash("x")))
        .to.be.revertedWithCustomError(contract, "AccessControlUnauthorizedAccount").withArgs(regulator.address, roleIds.PHARMACY);
    });

    it("regulator dan auditor tetap dapat membaca batch, riwayat, dan verifikasi hash", async function () {
      const { contract, regulator, auditor } = await loadFixture(issuedFixture);
      for (const reader of [regulator, auditor]) {
        const c = contract.connect(reader);
        expect((await c.getBatch(BATCH)).batchId).to.equal(BATCH);
        expect(await c.getBatchHistory(BATCH)).to.have.length(1);
        expect(await c.isDocumentRecorded(BATCH, docHash("coa-batch-001.pdf"))).to.equal(true);
      }
    });
  });
});
