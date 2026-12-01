// Uji negatif permissioning: node "penyusup" yang TIDAK ada di allowlist mencoba bergabung.
// Harapan: node konsorsium menolak koneksinya, sehingga penyusup tidak punya peer
// dan tidak menerima blok apa pun (tetap di blok 0).
// Pemakaian: npm run network:permission-test [-- --save]
import { spawnSync } from "node:child_process";
import path from "node:path";
import { BLOCKCHAIN_DIR, loadNodes, rpc, toNum, sleep, makeChecker, saveEvidence } from "./lib.mjs";

const NAME = "pharmatrace-outsider";
const PORT = 8599;
const nodes = loadNodes();
const v1 = nodes[0];
const files = path.join(BLOCKCHAIN_DIR, "networkFiles");
const docker = (args) => spawnSync("docker", args, { encoding: "utf8" });
const { check, results, allPassed } = makeChecker();

docker(["rm", "-f", NAME]);
console.log("Menjalankan node penyusup (kunci baru, tidak ada di allowlist) di jaringan Docker yang sama...");
const started = docker([
  "run", "-d", "--name", NAME, "--network", "pharmatrace_besu-net", "--ip", "172.30.70.99",
  "-p", `127.0.0.1:${PORT}:8545`, "-m", "1g", "-e", "BESU_OPTS=-Xms256m -Xmx512m",
  "-v", `${path.join(files, "genesis.json")}:/config/genesis.json:ro`,
  "-v", `${path.join(files, "static-nodes.json")}:/config/static-nodes.json:ro`,
  "hyperledger/besu:26.10.2",
  "--genesis-file=/config/genesis.json", "--static-nodes-file=/config/static-nodes.json",
  "--discovery-enabled=false", "--p2p-host=172.30.70.99", "--min-gas-price=0", "--sync-mode=FULL",
  "--rpc-http-enabled", "--rpc-http-host=0.0.0.0", "--rpc-http-api=ETH,NET,ADMIN", "--host-allowlist=*",
]);
if (started.status !== 0) {
  console.error(started.stderr);
  process.exit(1);
}

try {
  console.log("Menunggu 40 detik agar penyusup mencoba terhubung ke 5 node konsorsium...");
  await sleep(40000);
  const [peerCount, block, consortiumBlock, v1Peers] = await Promise.all([
    rpc(PORT, "net_peerCount"),
    rpc(PORT, "eth_blockNumber"),
    rpc(v1.rpcPort, "eth_blockNumber"),
    rpc(v1.rpcPort, "admin_peers"),
  ]);
  const outsiderInfo = await rpc(PORT, "admin_nodeInfo");
  const outsiderId = outsiderInfo.result?.id;
  const evidence = {
    outsiderEnodeId: outsiderId,
    outsiderPeerCount: toNum(peerCount.result),
    outsiderBlock: toNum(block.result),
    consortiumBlock: toNum(consortiumBlock.result),
    validator1PeerCount: (v1Peers.result ?? []).length,
  };
  console.table(evidence);
  check("Node penyusup berjalan (RPC merespons)", !block.error && Boolean(outsiderId));
  check("Penyusup tidak mendapat peer sama sekali", evidence.outsiderPeerCount === 0, `peers=${evidence.outsiderPeerCount}`);
  check("Penyusup tidak menerima blok (tetap di blok 0)", evidence.outsiderBlock === 0, `blok penyusup=${evidence.outsiderBlock}, konsorsium=${evidence.consortiumBlock}`);
  check("Penyusup tidak ada di daftar peer validator1", !(v1Peers.result ?? []).some((p) => p.id === outsiderId || p.enode?.includes(outsiderId?.slice(2) ?? "-")));

  const rejectLogs = docker(["logs", "pharmatrace-validator1"]).stdout
    .split("\n").filter((l) => /not permitted|permission|disallowed|not allowed/i.test(l) && /172\.30\.70\.99|outsider/i.test(l) || l.includes(outsiderId?.slice(2, 18) ?? "~~")).slice(-3);
  if (rejectLogs.length) console.log("Log penolakan di validator1:\n" + rejectLogs.map((l) => "  " + l.replace(/\x1b\[[0-9;]*m/g, "")).join("\n"));

  if (process.argv.includes("--save")) {
    console.log("Bukti disimpan ke " + saveEvidence("tahap3-permission-test.json", { timestamp: new Date().toISOString(), ...evidence, checks: results }));
  }
} finally {
  docker(["rm", "-f", NAME]);
  console.log("Node penyusup dihapus.");
}
console.log(`\nRingkasan: ${results.filter((r) => r.ok).length}/${results.length} cek PASS`);
process.exit(allPassed() ? 0 : 1);
