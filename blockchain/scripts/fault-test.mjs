// Uji toleransi kesalahan QBFT (n = 4 validator, f = 1, kuorum = 3).
//   Fase A: 4/4 validator hidup                 -> blok bertambah (baseline)
//   Fase B: validator4 (Auditor) dimatikan      -> 3/4 hidup, kuorum terpenuhi -> blok TETAP bertambah
//   Fase C: validator3 (Faskes) ikut dimatikan  -> 2/4 hidup, kuorum TIDAK terpenuhi -> blok BERHENTI
//   Fase D: kedua validator dinyalakan lagi     -> jaringan pulih, semua node kembali sinkron
// Pemakaian: npm run network:fault-test [-- --save]
import { spawnSync } from "node:child_process";
import { loadNodes, rpc, hex, toNum, sleep, blockNumber, makeChecker, saveEvidence } from "./lib.mjs";

const WINDOW_MS = 30000;
const nodes = loadNodes();
const byName = Object.fromEntries(nodes.map((n) => [n.name, n]));
const v1 = byName.validator1;
const regulator = byName.regulator;
const { check, results, allPassed } = makeChecker();
const phases = [];

const docker = (action, name) => {
  const r = spawnSync("docker", [action, `pharmatrace-${name}`], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  console.log(`  docker ${action} pharmatrace-${name}  (${new Date().toLocaleTimeString()})`);
};

async function measure(label, alive) {
  const start = await blockNumber(v1.rpcPort);
  const t0 = Date.now();
  await sleep(WINDOW_MS);
  const end = await blockNumber(v1.rpcPort);
  const regEnd = await blockNumber(regulator.rpcPort);
  const produced = end - start;
  let proposers = [];
  if (produced > 0) {
    const m = await rpc(v1.rpcPort, "qbft_getSignerMetrics", [hex(start + 1), hex(end)]);
    proposers = (m.result ?? []).map((x) => ({
      node: nodes.find((n) => n.address.toLowerCase() === x.address.toLowerCase())?.name,
      blocks: toNum(x.proposedBlockCount),
    }));
  }
  const phase = { label, validatorsAlive: alive, windowSec: (Date.now() - t0) / 1000, startBlock: start, endBlock: end, blocksProduced: produced, regulatorBlock: regEnd, proposers };
  phases.push(phase);
  console.log(`  ${label}: blok ${start} -> ${end} (${produced} blok dalam ${phase.windowSec.toFixed(0)} dtk), regulator di blok ${regEnd}`);
  if (proposers.length) console.log("  Pembuat blok:", proposers.map((p) => `${p.node}=${p.blocks}`).join(", "));
  return phase;
}

async function sameHead() {
  const heads = await Promise.all(nodes.map((n) => blockNumber(n.rpcPort)));
  const h = Math.min(...heads);
  const hashes = await Promise.all(nodes.map((n) => rpc(n.rpcPort, "eth_getBlockByNumber", [hex(h), false]).then((r) => r.result?.hash)));
  return { height: h, heads: Object.fromEntries(nodes.map((n, i) => [n.name, heads[i]])), identical: new Set(hashes).size === 1 && !!hashes[0] };
}

try {
  console.log("\n== Fase A: 4/4 validator hidup ==");
  const a = await measure("Fase A (4/4)", 4);
  check("Fase A: blok bertambah dengan 4 validator", a.blocksProduced > 0);

  console.log("\n== Fase B: matikan validator4 (Auditor) -> 3/4 hidup ==");
  docker("stop", "validator4");
  const b = await measure("Fase B (3/4)", 3);
  check("Fase B: jaringan TETAP membuat blok dengan 3/4 validator (f=1 ditoleransi)", b.blocksProduced > 0, `${b.blocksProduced} blok`);
  check("Fase B: validator4 yang mati tidak membuat blok", !b.proposers.some((p) => p.node === "validator4" && p.blocks > 0));
  check("Fase B: regulator tetap sinkron", Math.abs(b.regulatorBlock - b.endBlock) <= 1, `regulator=${b.regulatorBlock}, v1=${b.endBlock}`);

  console.log("\n== Fase C: matikan juga validator3 (Faskes) -> 2/4 hidup ==");
  docker("stop", "validator3");
  await sleep(5000); // beri waktu blok yang sedang diproses selesai
  const c = await measure("Fase C (2/4)", 2);
  check("Fase C: blok BERHENTI karena kuorum 3 dari 4 tidak terpenuhi", c.blocksProduced === 0, `${c.blocksProduced} blok`);
} finally {
  console.log("\n== Fase D: nyalakan kembali validator3 & validator4 ==");
  for (const n of ["validator3", "validator4"]) {
    try { docker("start", n); } catch (e) { console.error(e.message); }
  }
}

const before = await blockNumber(v1.rpcPort);
const t0 = Date.now();
let recovered = null;
while (Date.now() - t0 < 240000) {
  await sleep(5000);
  const now = await blockNumber(v1.rpcPort);
  if (now !== null && now > before + 2) {
    recovered = (Date.now() - t0) / 1000;
    break;
  }
}
await sleep(10000);
const sync = await sameHead();
phases.push({ label: "Fase D (4/4, pemulihan)", validatorsAlive: 4, recoverySec: recovered, ...sync });
console.log(`  Blok kembali bertambah setelah ~${recovered ?? "?"} dtk. Head per node:`, sync.heads);
check("Fase D: jaringan pulih dan kembali membuat blok", recovered !== null, `~${recovered} dtk`);
check("Fase D: kelima node kembali memiliki hash blok yang sama", sync.identical, `blok #${sync.height}`);

console.log(`\nRingkasan: ${results.filter((r) => r.ok).length}/${results.length} cek PASS`);
if (process.argv.includes("--save")) {
  console.log("Bukti disimpan ke " + saveEvidence("tahap3-fault-test.json", { timestamp: new Date().toISOString(), qbft: { n: 4, f: 1, quorum: 3 }, phases, checks: results }));
}
process.exit(allPassed() ? 0 : 1);
