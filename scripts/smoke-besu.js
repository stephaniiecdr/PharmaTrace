// Smoke test PharmaTrace di jaringan Besu QBFT yang sebenarnya (bukan simulasi Hardhat).
// Menjalankan alur lengkap dengan akun tiap peran, uji penolakan akses, lalu membaca
// hasilnya dari node REGULATOR (observer) untuk membuktikan data tersinkron ke node non-validator.
//
// Pemakaian: npm run smoke:besu   (setelah npm run deploy:besu)
// Bukti (tx hash, blok, gasUsed, latensi) disimpan ke docs/evidence/tahap4-besu-smoke.json
import fs from "node:fs";
import path from "node:path";
import { ethers } from "ethers";

const ROOT = process.cwd();
const deployment = JSON.parse(fs.readFileSync(path.join(ROOT, "frontend", "src", "contract", "PharmaTrace.json"), "utf8"));
const accounts = Object.fromEntries(
  JSON.parse(fs.readFileSync(path.join(ROOT, "blockchain", "networkFiles", "accounts.json"), "utf8")).map((a) => [a.role, a])
);

// Setiap organisasi mengirim transaksi lewat node-nya sendiri (sesuai AF3).
const RPC = {
  manufacturer: "http://127.0.0.1:8545", // validator1 Produsen
  distributor: "http://127.0.0.1:8546", // validator2 Distributor
  warehouse: "http://127.0.0.1:8546", // Gudang = client lewat node Distributor
  pharmacy: "http://127.0.0.1:8547", // validator3 Faskes
  auditor: "http://127.0.0.1:8548", // validator4 Auditor
  regulator: "http://127.0.0.1:8549", // node observer Regulator
};
const providers = {};
const providerFor = (url) => {
  if (!providers[url]) {
    providers[url] = new ethers.JsonRpcProvider(url, deployment.chainId, { staticNetwork: true });
    // Default ethers mengecek receipt tiap 4 detik; diperkecil agar latensi yang diukur
    // mendekati waktu finalitas QBFT sebenarnya (blok ~2 detik).
    providers[url].pollingInterval = 200;
  }
  return providers[url];
};
const as = (role) =>
  new ethers.Contract(deployment.address, deployment.abi, new ethers.Wallet(accounts[role].privateKey, providerFor(RPC[role])));

const sha256 = (text) => ethers.sha256(ethers.toUtf8Bytes(text));
const batchId = `BATCH-SMOKE-${Date.now()}`;
const expiry = Math.floor(Date.now() / 1000) + 365 * 24 * 3600;
const steps = [];
const checks = [];
const check = (name, ok, detail = "") => {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`  [${ok ? "PASS" : "FAIL"}] ${name}${detail ? " - " + detail : ""}`);
};

async function send(label, role, fn, ...args) {
  const t0 = Date.now();
  const tx = await as(role)[fn](...args);
  const receipt = await tx.wait();
  const latencyMs = Date.now() - t0;
  const step = { label, role, from: accounts[role].address, rpc: RPC[role], txHash: tx.hash, block: receipt.blockNumber, gasUsed: receipt.gasUsed.toString(), effectiveGasPrice: receipt.gasPrice.toString(), latencyMs, status: receipt.status };
  steps.push(step);
  console.log(`  ${label.padEnd(44)} blok ${String(receipt.blockNumber).padEnd(5)} gas ${String(receipt.gasUsed).padEnd(7)} ${latencyMs} ms  ${tx.hash}`);
  return receipt;
}

async function expectRevert(label, role, fn, args, errorName) {
  const c = as(role);
  try {
    await c[fn].staticCall(...args); // simulasi transaksi oleh akun tsb (tanpa mengirim)
    check(label, false, "tidak ditolak!");
  } catch (e) {
    const parsed = e.data ? c.interface.parseError(e.data) : null;
    check(label, parsed?.name === errorName, `ditolak dengan ${parsed?.name ?? e.shortMessage}`);
  }
}

console.log(`\nKontrak ${deployment.address} di chainId ${deployment.chainId}, batch uji: ${batchId}\n`);
console.log("== Alur lengkap ==");
await send("1. Issue (Produsen)", "manufacturer", "issueBatch", batchId, "Paracetamol 500mg", 1000, expiry, sha256("coa.pdf"));
await send("2. Ship Produsen -> Distributor", "manufacturer", "shipBatch", batchId, accounts.distributor.address, sha256("do-1.pdf"));
await send("3. Receive (Distributor)", "distributor", "receiveBatch", batchId, 1000, sha256("grn-1.pdf"));
await send("4. Ship Distributor -> Gudang", "distributor", "shipBatch", batchId, accounts.warehouse.address, sha256("do-2.pdf"));
await send("5. Receive 990 (Gudang) -> anomali otomatis", "warehouse", "receiveBatch", batchId, 990, sha256("grn-2.pdf"));
await send("6. Handover Gudang -> Apotek/RS", "warehouse", "handoverBatch", batchId, accounts.pharmacy.address, sha256("handover.pdf"));
await send("7. Receive akhir (Apotek/RS)", "pharmacy", "receiveBatch", batchId, 990, sha256("receipt.pdf"));
await send("8. Report Anomaly (Apotek/RS)", "pharmacy", "reportAnomaly", batchId, "Segel 2 karton rusak", sha256("foto.jpg"));

console.log("\n== Penolakan akses & urutan (simulasi oleh akun terkait) ==");
await expectRevert("Regulator tidak bisa menerbitkan batch", "regulator", "issueBatch", ["BATCH-X", "X", 1, expiry, sha256("x")], "AccessControlUnauthorizedAccount");
await expectRevert("Regulator tidak bisa melaporkan anomali", "regulator", "reportAnomaly", [batchId, "x", ethers.ZeroHash], "AccessControlUnauthorizedAccount");
await expectRevert("Auditor tidak bisa mengirim batch", "auditor", "shipBatch", [batchId, accounts.pharmacy.address, sha256("x")], "UnauthorizedActor");
await expectRevert("Batch Delivered tidak bisa dikirim ulang", "distributor", "shipBatch", [batchId, accounts.pharmacy.address, sha256("x")], "InvalidStatus");
await expectRevert("Penerimaan ganda ditolak", "pharmacy", "receiveBatch", [batchId, 990, sha256("x")], "InvalidStatus");

console.log("\n== Dibaca dari node REGULATOR (observer, port 8549) ==");
const reader = as("regulator");
const batch = await reader.getBatch(batchId);
const history = await reader.getBatchHistory(batchId);
const anomalies = await reader.getAnomalies(batchId);
const types = ["Issue", "Ship", "Receive", "Handover", "Anomaly"];
const statuses = ["None", "Issued", "InTransit", "Received", "Delivered"];
console.log(`  Status: ${statuses[Number(batch.status)]}, pemegang: ${batch.currentHolder}, jumlah awal ${batch.quantity}, aktual ${batch.currentQuantity}`);
console.log(`  Riwayat: ${history.map((h) => types[Number(h.activityType)]).join(" -> ")}`);
anomalies.forEach((a, i) => console.log(`  Anomali ${i + 1}: [${a.automatic ? "otomatis" : "manual"}] ${a.description}`));
check("Status akhir Delivered dan pemegang = Apotek/RS", Number(batch.status) === 4 && batch.currentHolder === accounts.pharmacy.address);
check("Riwayat 9 aktivitas tercatat berurutan", history.length === 9);
check("2 anomali (1 otomatis selisih jumlah, 1 manual)", anomalies.length === 2 && anomalies[0].automatic && !anomalies[1].automatic);
check("Hash dokumen asli terverifikasi", await reader.isDocumentRecorded(batchId, sha256("handover.pdf")));
check("Hash dokumen yang diubah ditolak", !(await reader.isDocumentRecorded(batchId, sha256("handover-EDIT.pdf"))));

const latencies = steps.map((s) => s.latencyMs);
const summary = {
  transactions: steps.length,
  avgLatencyMs: Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length),
  minLatencyMs: Math.min(...latencies),
  maxLatencyMs: Math.max(...latencies),
};
console.log(`\nLatensi submit -> final: rata-rata ${summary.avgLatencyMs} ms (min ${summary.minLatencyMs}, max ${summary.maxLatencyMs})`);
console.log(`Ringkasan: ${checks.filter((c) => c.ok).length}/${checks.length} cek PASS`);

const evidenceFile = path.join(ROOT, "docs", "evidence", "tahap4-besu-smoke.json");
fs.writeFileSync(evidenceFile, JSON.stringify({ timestamp: new Date().toISOString(), contract: deployment.address, chainId: deployment.chainId, batchId, steps, summary, checks }, null, 2) + "\n");
console.log(`Bukti disimpan ke ${path.relative(ROOT, evidenceFile)}`);
process.exit(checks.every((c) => c.ok) ? 0 : 1);
