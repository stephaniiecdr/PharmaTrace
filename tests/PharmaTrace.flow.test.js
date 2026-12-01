// Pengujian alur distribusi: Issue, Ship, Receive, Handover, Report Anomaly,
// validasi urutan (state machine), riwayat, anomali otomatis, dan verifikasi hash dokumen.
import { expect } from "chai";
import {
  ethers, networkHelpers, deployPharmaTrace, issuedFixture, atDistributorFixture, atWarehouseFixture,
  docHash, Status, ActivityType, BATCH, PRODUCT, QTY,
} from "./fixtures.js";

const { loadFixture } = networkHelpers;
const key = ethers.id(BATCH); // keccak256(batchId)

describe("PharmaTrace - alur distribusi", function () {
  // ----------------------------------------------------------------
  describe("1. Issue Batch", function () {
    it("Manufacturer menerbitkan batch: data, status, riwayat, dan event tercatat", async function () {
      const { contract, manufacturer, expiry } = await loadFixture(deployPharmaTrace);
      const h = docHash("coa-batch-001.pdf");
      await expect(contract.connect(manufacturer).issueBatch(BATCH, PRODUCT, QTY, expiry, h))
        .to.emit(contract, "BatchIssued").withArgs(key, BATCH, manufacturer.address, QTY, h);

      const b = await contract.getBatch(BATCH);
      expect(b.batchId).to.equal(BATCH);
      expect(b.productName).to.equal(PRODUCT);
      expect(b.quantity).to.equal(QTY);
      expect(b.currentQuantity).to.equal(QTY);
      expect(b.pendingQuantity).to.equal(0n);
      expect(b.expiryDate).to.equal(expiry);
      expect(b.manufacturer).to.equal(manufacturer.address);
      expect(b.currentHolder).to.equal(manufacturer.address);
      expect(b.status).to.equal(Status.Issued);

      const history = await contract.getBatchHistory(BATCH);
      expect(history).to.have.length(1);
      expect(history[0].activityType).to.equal(ActivityType.Issue);
      expect(history[0].actor).to.equal(manufacturer.address);
      expect(history[0].documentHash).to.equal(h);
      expect(history[0].timestamp).to.be.greaterThan(0n);
      expect(await contract.getAllBatchIds()).to.deep.equal([BATCH]);
      expect(await contract.batchCount()).to.equal(1n);
    });

    it("hanya Manufacturer yang boleh menerbitkan batch", async function () {
      const { contract, roleIds, distributor, warehouse, pharmacy, auditor, outsider, expiry } = await loadFixture(deployPharmaTrace);
      for (const s of [distributor, warehouse, pharmacy, auditor, outsider]) {
        await expect(contract.connect(s).issueBatch(BATCH, PRODUCT, QTY, expiry, docHash("x")))
          .to.be.revertedWithCustomError(contract, "AccessControlUnauthorizedAccount").withArgs(s.address, roleIds.MANUFACTURER);
      }
    });

    it("menolak batch ID ganda", async function () {
      const { contract, manufacturer, expiry } = await loadFixture(issuedFixture);
      await expect(contract.connect(manufacturer).issueBatch(BATCH, "Lain", 5, expiry, docHash("y")))
        .to.be.revertedWithCustomError(contract, "BatchAlreadyExists").withArgs(BATCH);
    });

    it("validasi input: ID/nama kosong atau terlalu panjang, jumlah 0, kedaluwarsa lampau, hash kosong", async function () {
      const { contract, manufacturer, expiry } = await loadFixture(deployPharmaTrace);
      const m = contract.connect(manufacturer);
      const now = BigInt(await networkHelpers.time.latest());
      const cases = [
        [["", PRODUCT, QTY, expiry, docHash("x")], "batchId"],
        [["B".repeat(65), PRODUCT, QTY, expiry, docHash("x")], "batchId"],
        [[BATCH, "", QTY, expiry, docHash("x")], "productName"],
        [[BATCH, "P".repeat(101), QTY, expiry, docHash("x")], "productName"],
        [[BATCH, PRODUCT, 0n, expiry, docHash("x")], "quantity"],
        [[BATCH, PRODUCT, QTY, now, docHash("x")], "expiryDate"],
        [[BATCH, PRODUCT, QTY, expiry, ethers.ZeroHash], "documentHash"],
      ];
      for (const [args, field] of cases) {
        await expect(m.issueBatch(...args)).to.be.revertedWithCustomError(contract, "InvalidInput").withArgs(field);
      }
    });
  });

  // ----------------------------------------------------------------
  describe("2. Ship Batch", function () {
    it("tidak bisa mengirim batch yang belum diterbitkan", async function () {
      const { contract, manufacturer, distributor } = await loadFixture(deployPharmaTrace);
      await expect(contract.connect(manufacturer).shipBatch("BATCH-404", distributor.address, docHash("x")))
        .to.be.revertedWithCustomError(contract, "BatchNotFound").withArgs("BATCH-404");
    });

    it("Manufacturer mengirim ke Distributor: status InTransit, pendingQuantity & pendingRecipient tercatat", async function () {
      const { contract, manufacturer, distributor } = await loadFixture(issuedFixture);
      const h = docHash("do-m-d.pdf");
      await expect(contract.connect(manufacturer).shipBatch(BATCH, distributor.address, h))
        .to.emit(contract, "BatchShipped").withArgs(key, manufacturer.address, distributor.address, QTY, h);
      const b = await contract.getBatch(BATCH);
      expect(b.status).to.equal(Status.InTransit);
      expect(b.pendingRecipient).to.equal(distributor.address);
      expect(b.pendingQuantity).to.equal(QTY);
      expect(b.currentHolder).to.equal(manufacturer.address); // berpindah hanya setelah dikonfirmasi penerima
    });

    it("Manufacturer hanya boleh mengirim ke Distributor", async function () {
      const { contract, manufacturer, warehouse, pharmacy, regulator, outsider } = await loadFixture(issuedFixture);
      for (const r of [warehouse, pharmacy, regulator, outsider]) {
        await expect(contract.connect(manufacturer).shipBatch(BATCH, r.address, docHash("x")))
          .to.be.revertedWithCustomError(contract, "InvalidRecipient").withArgs(r.address);
      }
    });

    it("Distributor hanya boleh mengirim ke Warehouse atau Pharmacy/Hospital", async function () {
      const { contract, distributor, distributor2, manufacturer, auditor } = await loadFixture(atDistributorFixture);
      for (const r of [distributor2, manufacturer, auditor]) {
        await expect(contract.connect(distributor).shipBatch(BATCH, r.address, docHash("x")))
          .to.be.revertedWithCustomError(contract, "InvalidRecipient").withArgs(r.address);
      }
    });

    it("menolak pengiriman ganda saat batch masih InTransit", async function () {
      const { contract, manufacturer, distributor } = await loadFixture(issuedFixture);
      await contract.connect(manufacturer).shipBatch(BATCH, distributor.address, docHash("a"));
      await expect(contract.connect(manufacturer).shipBatch(BATCH, distributor.address, docHash("b")))
        .to.be.revertedWithCustomError(contract, "InvalidStatus").withArgs(Status.InTransit);
    });

    it("Distributor tidak bisa mengirim batch yang belum ia terima (urutan salah)", async function () {
      const { contract, distributor, warehouse } = await loadFixture(issuedFixture);
      await expect(contract.connect(distributor).shipBatch(BATCH, warehouse.address, docHash("x")))
        .to.be.revertedWithCustomError(contract, "InvalidStatus").withArgs(Status.Issued);
    });

    it("hanya pemegang batch yang boleh mengirim", async function () {
      const { contract, distributor, distributor2, warehouse } = await loadFixture(atDistributorFixture);
      await expect(contract.connect(distributor2).shipBatch(BATCH, warehouse.address, docHash("x")))
        .to.be.revertedWithCustomError(contract, "NotCurrentHolder").withArgs(distributor2.address, distributor.address);
    });

    it("aktor tanpa role pengirim ditolak dan hash dokumen wajib diisi", async function () {
      const { contract, manufacturer, distributor, auditor, outsider, warehouse } = await loadFixture(issuedFixture);
      for (const s of [auditor, outsider, warehouse]) {
        await expect(contract.connect(s).shipBatch(BATCH, distributor.address, docHash("x")))
          .to.be.revertedWithCustomError(contract, "UnauthorizedActor").withArgs(s.address);
      }
      await expect(contract.connect(manufacturer).shipBatch(BATCH, distributor.address, ethers.ZeroHash))
        .to.be.revertedWithCustomError(contract, "InvalidInput").withArgs("documentHash");
    });
  });

  // ----------------------------------------------------------------
  describe("3. Receive Batch", function () {
    it("tidak bisa menerima batch yang belum dikirim", async function () {
      const { contract, distributor } = await loadFixture(issuedFixture);
      await expect(contract.connect(distributor).receiveBatch(BATCH, QTY, docHash("x")))
        .to.be.revertedWithCustomError(contract, "InvalidStatus").withArgs(Status.Issued);
    });

    it("Distributor menerima batch: pemegang, jumlah, dan status diperbarui", async function () {
      const { contract, manufacturer, distributor } = await loadFixture(issuedFixture);
      await contract.connect(manufacturer).shipBatch(BATCH, distributor.address, docHash("do"));
      await expect(contract.connect(distributor).receiveBatch(BATCH, QTY, docHash("grn")))
        .to.emit(contract, "BatchReceived").withArgs(key, distributor.address, manufacturer.address, QTY, QTY, Status.Received);
      const b = await contract.getBatch(BATCH);
      expect(b.status).to.equal(Status.Received);
      expect(b.currentHolder).to.equal(distributor.address);
      expect(b.currentQuantity).to.equal(QTY);
      expect(b.pendingQuantity).to.equal(0n);
      expect(b.pendingRecipient).to.equal(ethers.ZeroAddress);
      expect(await contract.getAnomalies(BATCH)).to.have.length(0);
    });

    it("hanya penerima yang ditunjuk yang boleh menerima (konfirmasi dua pihak)", async function () {
      const { contract, manufacturer, distributor, distributor2, regulator } = await loadFixture(issuedFixture);
      await contract.connect(manufacturer).shipBatch(BATCH, distributor.address, docHash("do"));
      for (const s of [distributor2, regulator, manufacturer]) {
        await expect(contract.connect(s).receiveBatch(BATCH, QTY, docHash("x")))
          .to.be.revertedWithCustomError(contract, "NotPendingRecipient").withArgs(s.address, distributor.address);
      }
    });

    it("menolak penerimaan berulang tanpa pengiriman baru", async function () {
      const { contract, distributor } = await loadFixture(atDistributorFixture);
      await expect(contract.connect(distributor).receiveBatch(BATCH, QTY, docHash("lagi")))
        .to.be.revertedWithCustomError(contract, "InvalidStatus").withArgs(Status.Received);
    });

    it("jumlah diterima harus > 0 dan tidak melebihi jumlah yang dikirim", async function () {
      const { contract, manufacturer, distributor } = await loadFixture(issuedFixture);
      await contract.connect(manufacturer).shipBatch(BATCH, distributor.address, docHash("do"));
      await expect(contract.connect(distributor).receiveBatch(BATCH, 0, docHash("x")))
        .to.be.revertedWithCustomError(contract, "InvalidQuantity").withArgs(0n, QTY);
      await expect(contract.connect(distributor).receiveBatch(BATCH, QTY + 1n, docHash("x")))
        .to.be.revertedWithCustomError(contract, "InvalidQuantity").withArgs(QTY + 1n, QTY);
    });

    it("jumlah kurang memicu anomali otomatis dan currentQuantity = jumlah aktual", async function () {
      const { contract, manufacturer, distributor } = await loadFixture(issuedFixture);
      await contract.connect(manufacturer).shipBatch(BATCH, distributor.address, docHash("do"));
      await expect(contract.connect(distributor).receiveBatch(BATCH, 950, docHash("grn")))
        .to.emit(contract, "AnomalyReported")
        .withArgs(key, distributor.address, "Selisih jumlah: dikirim 1000, diterima 950", docHash("grn"), true);

      const b = await contract.getBatch(BATCH);
      expect(b.currentQuantity).to.equal(950n);
      expect(b.quantity).to.equal(QTY); // jumlah awal tetap tersimpan
      const anomalies = await contract.getAnomalies(BATCH);
      expect(anomalies).to.have.length(1);
      expect(anomalies[0].automatic).to.equal(true);
      expect(anomalies[0].reporter).to.equal(distributor.address);
    });

    it("pengiriman berikutnya memakai jumlah aktual, dan validasi membandingkan dengan jumlah yang benar-benar dikirim", async function () {
      const { contract, manufacturer, distributor, warehouse } = await loadFixture(issuedFixture);
      await contract.connect(manufacturer).shipBatch(BATCH, distributor.address, docHash("do"));
      await contract.connect(distributor).receiveBatch(BATCH, 950, docHash("grn"));
      await expect(contract.connect(distributor).shipBatch(BATCH, warehouse.address, docHash("do2")))
        .to.emit(contract, "BatchShipped").withArgs(key, distributor.address, warehouse.address, 950n, docHash("do2"));
      expect((await contract.getBatch(BATCH)).pendingQuantity).to.equal(950n);
      // 1000 (jumlah awal) kini ditolak karena yang dikirim hanya 950
      await expect(contract.connect(warehouse).receiveBatch(BATCH, QTY, docHash("x")))
        .to.be.revertedWithCustomError(contract, "InvalidQuantity").withArgs(QTY, 950n);
    });

    it("penerima yang role-nya dicabut komite saat batch di jalan tidak bisa menerima", async function () {
      const { contract, roleIds, manufacturer, distributor, pharmacy, auditor } = await loadFixture(issuedFixture);
      await contract.connect(manufacturer).shipBatch(BATCH, distributor.address, docHash("do"));
      await contract.connect(manufacturer).proposeRoleChange(roleIds.DISTRIBUTOR, distributor.address, false);
      await contract.connect(pharmacy).approveProposal(0);
      await contract.connect(auditor).approveProposal(0);
      await expect(contract.connect(distributor).receiveBatch(BATCH, QTY, docHash("x")))
        .to.be.revertedWithCustomError(contract, "UnauthorizedActor").withArgs(distributor.address);
    });
  });

  // ----------------------------------------------------------------
  describe("4. Handover (Warehouse -> Pharmacy/Hospital)", function () {
    it("Warehouse menerima batch lalu melakukan Handover ke Pharmacy/Hospital", async function () {
      const { contract, warehouse, pharmacy } = await loadFixture(atWarehouseFixture);
      const h = docHash("handover-w-p.pdf");
      await expect(contract.connect(warehouse).handoverBatch(BATCH, pharmacy.address, h))
        .to.emit(contract, "BatchHandedOver").withArgs(key, warehouse.address, pharmacy.address, QTY, h);
      const b = await contract.getBatch(BATCH);
      expect(b.status).to.equal(Status.InTransit);
      expect(b.pendingRecipient).to.equal(pharmacy.address);
    });

    it("hanya Warehouse yang boleh melakukan Handover", async function () {
      const { contract, roleIds, distributor, pharmacy } = await loadFixture(atDistributorFixture);
      await expect(contract.connect(distributor).handoverBatch(BATCH, pharmacy.address, docHash("x")))
        .to.be.revertedWithCustomError(contract, "AccessControlUnauthorizedAccount").withArgs(distributor.address, roleIds.WAREHOUSE);
    });

    it("Handover hanya ke Pharmacy/Hospital, hanya oleh pemegang, dan hanya setelah batch diterima", async function () {
      const f = await loadFixture(atDistributorFixture);
      const { contract, distributor, warehouse, pharmacy, distributor2 } = f;
      // Warehouse belum memegang batch (masih di Distributor)
      await expect(contract.connect(warehouse).handoverBatch(BATCH, pharmacy.address, docHash("x")))
        .to.be.revertedWithCustomError(contract, "NotCurrentHolder").withArgs(warehouse.address, distributor.address);
      // Batch dikirim ke gudang tetapi belum diterima
      await contract.connect(distributor).shipBatch(BATCH, warehouse.address, docHash("do"));
      await expect(contract.connect(warehouse).handoverBatch(BATCH, pharmacy.address, docHash("x")))
        .to.be.revertedWithCustomError(contract, "InvalidStatus").withArgs(Status.InTransit);
      await contract.connect(warehouse).receiveBatch(BATCH, QTY, docHash("grn"));
      // Penerima bukan Pharmacy/Hospital
      await expect(contract.connect(warehouse).handoverBatch(BATCH, distributor2.address, docHash("x")))
        .to.be.revertedWithCustomError(contract, "InvalidRecipient").withArgs(distributor2.address);
    });
  });

  // ----------------------------------------------------------------
  describe("Penerimaan akhir & status Delivered", function () {
    it("Pharmacy/Hospital menerima setelah Handover: status Delivered", async function () {
      const { contract, warehouse, pharmacy } = await loadFixture(atWarehouseFixture);
      await contract.connect(warehouse).handoverBatch(BATCH, pharmacy.address, docHash("ho"));
      await expect(contract.connect(pharmacy).receiveBatch(BATCH, QTY, docHash("receipt-p")))
        .to.emit(contract, "BatchReceived").withArgs(key, pharmacy.address, warehouse.address, QTY, QTY, Status.Delivered);
      const b = await contract.getBatch(BATCH);
      expect(b.status).to.equal(Status.Delivered);
      expect(b.currentHolder).to.equal(pharmacy.address);
    });

    it("Distributor mengirim langsung ke Pharmacy/Hospital: status Delivered", async function () {
      const { contract, distributor, pharmacy } = await loadFixture(atDistributorFixture);
      await contract.connect(distributor).shipBatch(BATCH, pharmacy.address, docHash("do-d-p"));
      await contract.connect(pharmacy).receiveBatch(BATCH, QTY, docHash("receipt-p"));
      expect((await contract.getBatch(BATCH)).status).to.equal(Status.Delivered);
    });

    it("batch yang sudah Delivered tidak dapat dikirim atau di-handover kembali", async function () {
      const { contract, distributor, warehouse, pharmacy, pharmacy2 } = await loadFixture(atDistributorFixture);
      await contract.connect(distributor).shipBatch(BATCH, pharmacy.address, docHash("do"));
      await contract.connect(pharmacy).receiveBatch(BATCH, QTY, docHash("r"));
      // Pharmacy (pemegang) tidak punya hak kirim
      await expect(contract.connect(pharmacy).shipBatch(BATCH, pharmacy2.address, docHash("x")))
        .to.be.revertedWithCustomError(contract, "UnauthorizedActor").withArgs(pharmacy.address);
      // Distributor sebelumnya tidak bisa mengirim ulang
      await expect(contract.connect(distributor).shipBatch(BATCH, pharmacy2.address, docHash("x")))
        .to.be.revertedWithCustomError(contract, "InvalidStatus").withArgs(Status.Delivered);
      await expect(contract.connect(warehouse).handoverBatch(BATCH, pharmacy2.address, docHash("x")))
        .to.be.revertedWithCustomError(contract, "InvalidStatus").withArgs(Status.Delivered);
      await expect(contract.connect(pharmacy).receiveBatch(BATCH, QTY, docHash("x")))
        .to.be.revertedWithCustomError(contract, "InvalidStatus").withArgs(Status.Delivered);
    });
  });

  // ----------------------------------------------------------------
  describe("5. Report Anomaly", function () {
    it("Pharmacy/Hospital pemegang batch melaporkan anomali", async function () {
      const { contract, distributor, pharmacy } = await loadFixture(atDistributorFixture);
      await contract.connect(distributor).shipBatch(BATCH, pharmacy.address, docHash("do"));
      await contract.connect(pharmacy).receiveBatch(BATCH, QTY, docHash("r"));
      const ev = docHash("foto-kemasan-rusak.jpg");
      await expect(contract.connect(pharmacy).reportAnomaly(BATCH, "Segel kemasan rusak pada 3 karton", ev))
        .to.emit(contract, "AnomalyReported").withArgs(key, pharmacy.address, "Segel kemasan rusak pada 3 karton", ev, false);
      const a = await contract.getAnomalies(BATCH);
      expect(a).to.have.length(1);
      expect(a[0].automatic).to.equal(false);
      expect(a[0].evidenceHash).to.equal(ev);
      const history = await contract.getBatchHistory(BATCH);
      expect(history.at(-1).activityType).to.equal(ActivityType.Anomaly);
      expect(await contract.isDocumentRecorded(BATCH, ev)).to.equal(true);
    });

    it("Pharmacy/Hospital yang sedang dituju (InTransit) boleh melapor; bukti boleh kosong", async function () {
      const { contract, distributor, pharmacy } = await loadFixture(atDistributorFixture);
      await contract.connect(distributor).shipBatch(BATCH, pharmacy.address, docHash("do"));
      await expect(contract.connect(pharmacy).reportAnomaly(BATCH, "Pengiriman terlambat 5 hari", ethers.ZeroHash))
        .to.emit(contract, "AnomalyReported").withArgs(key, pharmacy.address, "Pengiriman terlambat 5 hari", ethers.ZeroHash, false);
    });

    it("Pharmacy/Hospital yang tidak terlibat dengan batch ditolak", async function () {
      const { contract, distributor, pharmacy, pharmacy2 } = await loadFixture(atDistributorFixture);
      await contract.connect(distributor).shipBatch(BATCH, pharmacy.address, docHash("do"));
      await expect(contract.connect(pharmacy2).reportAnomaly(BATCH, "spam", ethers.ZeroHash))
        .to.be.revertedWithCustomError(contract, "NotInvolvedInBatch").withArgs(pharmacy2.address);
    });

    it("hanya Pharmacy/Hospital yang boleh melapor anomali secara manual", async function () {
      const { contract, roleIds, manufacturer, distributor, warehouse, auditor, outsider } = await loadFixture(atDistributorFixture);
      for (const s of [manufacturer, distributor, warehouse, auditor, outsider]) {
        await expect(contract.connect(s).reportAnomaly(BATCH, "x", ethers.ZeroHash))
          .to.be.revertedWithCustomError(contract, "AccessControlUnauthorizedAccount").withArgs(s.address, roleIds.PHARMACY);
      }
    });

    it("validasi deskripsi anomali (tidak kosong, maksimal 280 karakter) dan batch harus ada", async function () {
      const { contract, distributor, pharmacy } = await loadFixture(atDistributorFixture);
      await contract.connect(distributor).shipBatch(BATCH, pharmacy.address, docHash("do"));
      await expect(contract.connect(pharmacy).reportAnomaly(BATCH, "", ethers.ZeroHash))
        .to.be.revertedWithCustomError(contract, "InvalidInput").withArgs("description");
      await expect(contract.connect(pharmacy).reportAnomaly(BATCH, "a".repeat(281), ethers.ZeroHash))
        .to.be.revertedWithCustomError(contract, "InvalidInput").withArgs("description");
      await expect(contract.connect(pharmacy).reportAnomaly("BATCH-404", "x", ethers.ZeroHash))
        .to.be.revertedWithCustomError(contract, "BatchNotFound");
    });
  });

  // ----------------------------------------------------------------
  describe("Riwayat & verifikasi (alur lengkap)", function () {
    it("alur penuh Manufacturer -> Distributor -> Warehouse -> Pharmacy tercatat berurutan", async function () {
      const { contract, manufacturer, distributor, warehouse, pharmacy } = await loadFixture(atWarehouseFixture);
      await contract.connect(warehouse).handoverBatch(BATCH, pharmacy.address, docHash("ho"));
      await contract.connect(pharmacy).receiveBatch(BATCH, 990, docHash("receipt-p"));
      await contract.connect(pharmacy).reportAnomaly(BATCH, "10 unit hilang saat serah terima", docHash("ba-selisih.pdf"));

      const h = await contract.getBatchHistory(BATCH);
      const summary = h.map((a) => [a.activityType, a.actor]);
      expect(summary).to.deep.equal([
        [ActivityType.Issue, manufacturer.address],
        [ActivityType.Ship, manufacturer.address],
        [ActivityType.Receive, distributor.address],
        [ActivityType.Ship, distributor.address],
        [ActivityType.Receive, warehouse.address],
        [ActivityType.Handover, warehouse.address],
        [ActivityType.Receive, pharmacy.address],
        [ActivityType.Anomaly, pharmacy.address], // otomatis (selisih 1000 vs 990)
        [ActivityType.Anomaly, pharmacy.address], // manual
      ]);
      // counterparty: pengiriman menunjuk penerima, penerimaan menunjuk pengirim
      expect(h[1].counterparty).to.equal(distributor.address);
      expect(h[2].counterparty).to.equal(manufacturer.address);
      expect(h[5].counterparty).to.equal(pharmacy.address);
      expect(h[6].quantity).to.equal(990n);
      // timestamp tidak pernah mundur
      for (let i = 1; i < h.length; i++) expect(h[i].timestamp >= h[i - 1].timestamp).to.equal(true);

      const anomalies = await contract.getAnomalies(BATCH);
      expect(anomalies.map((a) => a.automatic)).to.deep.equal([true, false]);
      expect((await contract.getBatch(BATCH)).status).to.equal(Status.Delivered);
    });

    it("verifikasi hash: dokumen tercatat = true, dokumen diubah = false", async function () {
      const { contract } = await loadFixture(atWarehouseFixture);
      expect(await contract.isDocumentRecorded(BATCH, docHash("do-d-w.pdf"))).to.equal(true);
      expect(await contract.isDocumentRecorded(BATCH, docHash("do-d-w-PALSU.pdf"))).to.equal(false);
      expect(await contract.isDocumentRecorded("BATCH-404", docHash("do-d-w.pdf"))).to.equal(false);
    });

    it("beberapa batch tercatat terpisah; batch yang tidak ada ditolak saat dibaca", async function () {
      const { contract, manufacturer, expiry } = await loadFixture(issuedFixture);
      await contract.connect(manufacturer).issueBatch("BATCH-002", "Amoxicillin 500mg", 500, expiry, docHash("coa-2"));
      expect(await contract.getAllBatchIds()).to.deep.equal([BATCH, "BATCH-002"]);
      expect(await contract.batchExists("BATCH-002")).to.equal(true);
      expect(await contract.batchExists("BATCH-404")).to.equal(false);
      await expect(contract.getBatch("BATCH-404")).to.be.revertedWithCustomError(contract, "BatchNotFound");
      await expect(contract.getBatchHistory("BATCH-404")).to.be.revertedWithCustomError(contract, "BatchNotFound");
    });

    it("timestamp setiap aktivitas = waktu blok transaksinya", async function () {
      const { contract, manufacturer, distributor } = await loadFixture(issuedFixture);
      const tx = await contract.connect(manufacturer).shipBatch(BATCH, distributor.address, docHash("do"));
      const block = await ethers.provider.getBlock((await tx.wait()).blockNumber);
      const h = await contract.getBatchHistory(BATCH);
      expect(h.at(-1).timestamp).to.equal(BigInt(block.timestamp));
    });
  });
});
