// Pengecekan jaringan PharmaTrace (Besu QBFT): validator, observer, sinkronisasi, permissioning.
// Pemakaian: npm run network:check            (tampilkan hasil)
//            npm run network:check -- --save  (simpan bukti ke docs/evidence/)
import { loadNodes, rpc, toNum, hex, makeChecker, saveEvidence } from "./lib.mjs";

const nodes = loadNodes();
const validators = nodes.filter((n) => n.role === "validator");
const observer = nodes.find((n) => n.role === "observer");
const v1 = validators[0];
const { check, results, allPassed } = makeChecker();
const lower = (a) => a.toLowerCase();

console.log("\n== 1. Status tiap node ==");
const status = [];
for (const n of nodes) {
  const [bn, peers, chainId, syncing] = await Promise.all([
    rpc(n.rpcPort, "eth_blockNumber"),
    rpc(n.rpcPort, "net_peerCount"),
    rpc(n.rpcPort, "eth_chainId"),
    rpc(n.rpcPort, "eth_syncing"),
  ]);
  const row = {
    node: n.name, org: n.org, role: n.role, address: n.address, rpc: n.rpcPort,
    block: toNum(bn.result), peers: toNum(peers.result), chainId: toNum(chainId.result),
    syncing: syncing.result ?? syncing.error,
  };
  status.push(row);
}
console.table(status.map(({ address, ...r }) => r));
for (const s of status) {
  check(`${s.node} merespons RPC & chainId 2026`, s.block !== null && s.chainId === 2026, `block ${s.block}`);
  check(`${s.node} terhubung ke 4 peer lain`, s.peers === 4, `peers=${s.peers}`);
}

console.log("\n== 2. Daftar validator QBFT (dibaca dari setiap node) ==");
const expected = validators.map((v) => lower(v.address)).sort();
const validatorLists = {};
for (const n of nodes) {
  const r = await rpc(n.rpcPort, "qbft_getValidatorsByBlockNumber", ["latest"]);
  validatorLists[n.name] = r.result ?? r.error;
  const got = (r.result ?? []).map(lower).sort();
  check(`${n.name}: validator = 4 alamat V1..V4`, JSON.stringify(got) === JSON.stringify(expected), `${got.length} validator`);
}
check(
  "Alamat node regulator TIDAK termasuk validator",
  !Object.values(validatorLists).flat().map(String).map(lower).includes(lower(observer.address)),
  observer.address
);
console.log("  Validator:", validators.map((v) => `${v.name}=${v.address}`).join(", "));

console.log("\n== 3. Siapa yang membuat blok (qbft_getSignerMetrics) ==");
const head = Math.min(...status.map((s) => s.block ?? 0));
const from = Math.max(1, head - 99);
const metrics = await rpc(v1.rpcPort, "qbft_getSignerMetrics", [hex(from), hex(head)]);
const metricRows = (metrics.result ?? []).map((m) => {
  const node = nodes.find((n) => lower(n.address) === lower(m.address));
  return { node: node?.name ?? "?", address: m.address, proposedBlockCount: toNum(m.proposedBlockCount), lastProposedBlock: toNum(m.lastProposedBlockNumber) };
});
console.log(`  Rentang blok ${from}..${head}`);
console.table(metricRows);
check("Keempat validator bergiliran membuat blok", validators.every((v) => metricRows.some((m) => m.node === v.name && m.proposedBlockCount > 0)));
check("Regulator tidak pernah membuat blok", !metricRows.some((m) => m.node === observer.name));

console.log("\n== 4. Sinkronisasi: hash blok yang sama di semua node ==");
const hashes = {};
for (const n of nodes) {
  const r = await rpc(n.rpcPort, "eth_getBlockByNumber", [hex(head), false]);
  hashes[n.name] = r.result?.hash ?? r.error;
}
console.log(`  Blok #${head}:`);
for (const [k, v] of Object.entries(hashes)) console.log(`    ${k.padEnd(11)} ${v}`);
check(`Kelima node (termasuk regulator) punya hash blok #${head} yang sama`, new Set(Object.values(hashes)).size === 1);

console.log("\n== 5. Permissioning (node allowlist) ==");
const allow = await rpc(v1.rpcPort, "perm_getNodesAllowlist");
const allowList = allow.result ?? [];
console.log(`  Allowlist di validator1: ${allowList.length} enode`);
check("Allowlist berisi tepat 5 node konsorsium", allowList.length === 5 && nodes.every((n) => allowList.some((e) => e.startsWith(n.enode.split("@")[0]))));
const peers = await rpc(v1.rpcPort, "admin_peers");
const peerIds = (peers.result ?? []).map((p) => p.enode?.split("@")[0]);
check("Semua peer validator1 ada di allowlist", peerIds.length > 0 && peerIds.every((id) => allowList.some((e) => e.startsWith(id))), `${peerIds.length} peer`);

console.log("\n== 6. Node regulator bersifat observer (baca saja di level RPC) ==");
const readOk = await rpc(observer.rpcPort, "eth_getBalance", [validators[0].address, "latest"]);
check("Regulator dapat membaca ledger (eth_getBalance)", !readOk.error);
const adminDenied = await rpc(observer.rpcPort, "admin_peers");
check("API ADMIN dinonaktifkan di node regulator", Boolean(adminDenied.error), adminDenied.error ?? "masih aktif!");

console.log(`\nRingkasan: ${results.filter((r) => r.ok).length}/${results.length} cek PASS`);
if (process.argv.includes("--save")) {
  const file = saveEvidence("tahap3-network-check.json", {
    timestamp: new Date().toISOString(), headBlock: head, status, validatorLists, signerMetrics: metricRows, blockHashes: hashes,
    nodesAllowlist: allowList, checks: results,
  });
  console.log(`Bukti disimpan ke ${file}`);
}
process.exit(allPassed() ? 0 : 1);
