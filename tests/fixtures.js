// Fixture bersama untuk pengujian PharmaTrace di jaringan simulasi Hardhat.
// `loadFixture` menjalankan deploy sekali, lalu mengembalikan blockchain ke snapshot
// yang sama untuk setiap tes sehingga tes saling independen dan cepat.
import { network } from "hardhat";

export const { ethers, networkHelpers } = await network.getOrCreate();

// Hash dokumen contoh (di aplikasi nyata = SHA-256 file yang dihitung di browser).
export const docHash = (label) => ethers.sha256(ethers.toUtf8Bytes(label));

export const Status = { None: 0n, Issued: 1n, InTransit: 2n, Received: 3n, Delivered: 4n };
export const ActivityType = { Issue: 0n, Ship: 1n, Receive: 2n, Handover: 3n, Anomaly: 4n };

export const BATCH = "BATCH-001";
export const PRODUCT = "Paracetamol 500mg";
export const QTY = 1000n;

export async function deployPharmaTrace() {
  const [deployer, manufacturer, distributor, warehouse, pharmacy, auditor, regulator, outsider, distributor2, pharmacy2, newcomer] =
    await ethers.getSigners();

  // Komite = 4 anggota pendiri / organisasi validator AF3: Produsen, Distributor, Faskes, Auditor.
  const committee = [manufacturer.address, distributor.address, pharmacy.address, auditor.address];

  const Factory = await ethers.getContractFactory("PharmaTrace");
  const roleIds = {
    MANUFACTURER: ethers.id("MANUFACTURER_ROLE"),
    DISTRIBUTOR: ethers.id("DISTRIBUTOR_ROLE"),
    WAREHOUSE: ethers.id("WAREHOUSE_ROLE"),
    PHARMACY: ethers.id("PHARMACY_ROLE"),
    AUDITOR: ethers.id("AUDITOR_ROLE"),
    REGULATOR: ethers.id("REGULATOR_ROLE"),
    COMMITTEE: ethers.id("COMMITTEE_ROLE"),
    DEFAULT_ADMIN: ethers.ZeroHash,
  };
  const initial = [
    [roleIds.MANUFACTURER, manufacturer],
    [roleIds.DISTRIBUTOR, distributor],
    [roleIds.DISTRIBUTOR, distributor2],
    [roleIds.WAREHOUSE, warehouse],
    [roleIds.PHARMACY, pharmacy],
    [roleIds.PHARMACY, pharmacy2],
    [roleIds.AUDITOR, auditor],
    [roleIds.REGULATOR, regulator],
  ];
  const contract = await Factory.connect(deployer).deploy(
    committee,
    initial.map(([r]) => r),
    initial.map(([, s]) => s.address)
  );
  await contract.waitForDeployment();

  const latest = await networkHelpers.time.latest();
  const expiry = BigInt(latest + 365 * 24 * 60 * 60); // kedaluwarsa 1 tahun lagi

  return {
    contract, Factory, roleIds, committee, expiry,
    deployer, manufacturer, distributor, warehouse, pharmacy, auditor, regulator, outsider, distributor2, pharmacy2, newcomer,
  };
}

// Fixture lanjutan: batch sudah diterbitkan oleh produsen.
export async function issuedFixture() {
  const f = await deployPharmaTrace();
  await f.contract.connect(f.manufacturer).issueBatch(BATCH, PRODUCT, QTY, f.expiry, docHash("coa-batch-001.pdf"));
  return f;
}

// Fixture lanjutan: batch sudah dikirim produsen dan diterima distributor.
export async function atDistributorFixture() {
  const f = await issuedFixture();
  await f.contract.connect(f.manufacturer).shipBatch(BATCH, f.distributor.address, docHash("do-m-d.pdf"));
  await f.contract.connect(f.distributor).receiveBatch(BATCH, QTY, docHash("grn-d.pdf"));
  return f;
}

// Fixture lanjutan: batch sudah sampai di gudang.
export async function atWarehouseFixture() {
  const f = await atDistributorFixture();
  await f.contract.connect(f.distributor).shipBatch(BATCH, f.warehouse.address, docHash("do-d-w.pdf"));
  await f.contract.connect(f.warehouse).receiveBatch(BATCH, QTY, docHash("grn-w.pdf"));
  return f;
}
