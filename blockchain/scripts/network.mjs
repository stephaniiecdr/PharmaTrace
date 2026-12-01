// PharmaTrace - pengelola jaringan Hyperledger Besu QBFT (4 validator + 1 observer regulator).
//
// Pemakaian (dari root proyek):
//   npm run network:setup   -> buat genesis QBFT, kunci 5 node, allowlist, akun demo
//   npm run network:start   -> jalankan 5 node via Docker Compose
//   npm run network:stop    -> hentikan & hapus container (data ledger TETAP disimpan)
//   npm run network:reset   -> hapus container, data ledger, kunci, dan genesis (mulai dari nol)
//
// Semua file hasil generate disimpan di blockchain/networkFiles/ yang di-ignore Git,
// karena berisi private key node dan private key akun demo.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Wallet, SigningKey, computeAddress } from "ethers";

const BESU_IMAGE = "hyperledger/besu:26.10.2";
const BLOCKCHAIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT_DIR = path.resolve(BLOCKCHAIN_DIR, "..");
const CONFIG_TEMPLATE = path.join(BLOCKCHAIN_DIR, "config", "qbftConfigFile.json");
const NETWORK_FILES = path.join(BLOCKCHAIN_DIR, "networkFiles");
const COMPOSE_FILE = path.join(BLOCKCHAIN_DIR, "docker-compose.yml");
const P2P_PORT = 30303;

// Peta node sesuai AF3 (slide 8, 9, 11). IP & port harus sama dengan docker-compose.yml.
const NODES = [
  { name: "validator1", org: "Produsen (Manufacturer)", role: "validator", ip: "172.30.70.11", rpcPort: 8545 },
  { name: "validator2", org: "Distributor", role: "validator", ip: "172.30.70.12", rpcPort: 8546 },
  { name: "validator3", org: "Faskes (perwakilan Apotek/RS)", role: "validator", ip: "172.30.70.13", rpcPort: 8547 },
  { name: "validator4", org: "Auditor Independen", role: "validator", ip: "172.30.70.14", rpcPort: 8548 },
  { name: "regulator", org: "Regulator (observer, baca saja)", role: "observer", ip: "172.30.70.15", rpcPort: 8549 },
];

// Akun (wallet) demo per peran untuk transaksi smart contract (dipakai mulai Tahap 4).
// Akun berbeda dari kunci node: kunci node = identitas server di jaringan P2P,
// akun = identitas pengguna yang menandatangani transaksi.
const ROLE_ACCOUNTS = ["admin", "manufacturer", "distributor", "warehouse", "pharmacy", "auditor", "regulator"];

function run(cmd, args, { allowFail = false } = {}) {
  const res = spawnSync(cmd, args, { encoding: "utf8" });
  if (res.error) throw res.error;
  if (res.status !== 0 && !allowFail) {
    throw new Error(`Perintah gagal: ${cmd} ${args.join(" ")}\n${res.stdout}\n${res.stderr}`);
  }
  return res;
}

function compose(args) {
  const res = spawnSync("docker", ["compose", "-f", COMPOSE_FILE, ...args], { stdio: "inherit" });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}

function setup() {
  if (fs.existsSync(NETWORK_FILES)) {
    console.error("blockchain/networkFiles/ sudah ada. Jalankan 'npm run network:reset' dulu jika ingin membuat ulang.");
    process.exit(1);
  }

  // 1. Akun demo per peran + saldo awal di genesis.
  //    Gas price jaringan = 0 (zeroBaseFee), saldo hanya cadangan agar wallet tidak menolak transaksi.
  const accounts = ROLE_ACCOUNTS.map((role) => {
    const w = Wallet.createRandom();
    return { role, address: w.address, privateKey: w.privateKey };
  });
  const template = JSON.parse(fs.readFileSync(CONFIG_TEMPLATE, "utf8"));
  for (const a of accounts) {
    template.genesis.alloc[a.address] = { balance: "0x3635C9ADC5DEA00000" }; // 1000 ETH
  }
  const workDir = path.join(NETWORK_FILES, "_work");
  writeJson(path.join(workDir, "qbftConfigFile.json"), template);

  // 2. Generate genesis QBFT + 4 kunci validator dengan tool resmi Besu.
  //    Catatan: Besu 26.10.2 mencetak "Output directory already exists" setelah selesai
  //    (exit code 1) walaupun hasilnya lengkap, jadi hasil dicek dari file yang terbentuk.
  console.log("Membuat genesis QBFT dan kunci 4 validator dengan Besu...");
  run("docker", [
    "run", "--rm", "-v", `${workDir}:/data`, BESU_IMAGE,
    "operator", "generate-blockchain-config",
    "--config-file=/data/qbftConfigFile.json", "--to=/data/out", "--private-key-file-name=key",
  ], { allowFail: true });
  const outDir = path.join(workDir, "out");
  const keyDirs = fs.existsSync(path.join(outDir, "keys")) ? fs.readdirSync(path.join(outDir, "keys")).sort() : [];
  if (!fs.existsSync(path.join(outDir, "genesis.json")) || keyDirs.length !== 4) {
    throw new Error("Generator Besu tidak menghasilkan genesis.json + 4 kunci validator.");
  }

  // 3. Susun kunci tiap node. Validator memakai kunci dari generator (alamatnya tertanam di
  //    extraData genesis = daftar validator awal). Regulator mendapat kunci baru yang TIDAK
  //    ada di extraData, sehingga ia hanya full node (observer), bukan validator.
  const regulatorKey = new SigningKey(Wallet.createRandom().privateKey);
  const nodeInfo = NODES.map((node, i) => {
    let privateKey;
    if (node.role === "validator") {
      privateKey = fs.readFileSync(path.join(outDir, "keys", keyDirs[i], "key"), "utf8").trim();
    } else {
      privateKey = regulatorKey.privateKey;
    }
    const publicKey = new SigningKey(privateKey).publicKey; // 0x04 + 128 hex
    const enodeId = publicKey.slice(4);
    const address = computeAddress(publicKey);
    const nodeDir = path.join(NETWORK_FILES, "nodes", node.name);
    fs.mkdirSync(nodeDir, { recursive: true });
    fs.writeFileSync(path.join(nodeDir, "key"), privateKey);
    fs.writeFileSync(path.join(nodeDir, "key.pub"), "0x" + enodeId);
    return { ...node, address, enode: `enode://${enodeId}@${node.ip}:${P2P_PORT}` };
  });

  // 4. Genesis, static-nodes (daftar peer tetap), dan allowlist node (permissioning).
  fs.copyFileSync(path.join(outDir, "genesis.json"), path.join(NETWORK_FILES, "genesis.json"));
  const enodes = nodeInfo.map((n) => n.enode);
  writeJson(path.join(NETWORK_FILES, "static-nodes.json"), enodes);
  fs.writeFileSync(
    path.join(NETWORK_FILES, "permissions_config.toml"),
    "# Node allowlist konsorsium PharmaTrace: hanya 5 node ini yang boleh terhubung.\n" +
      `nodes-allowlist=[\n${enodes.map((e) => `  "${e}"`).join(",\n")}\n]\n`
  );
  writeJson(path.join(NETWORK_FILES, "node-info.json"), nodeInfo); // tanpa private key
  writeJson(path.join(NETWORK_FILES, "accounts.json"), accounts); // RAHASIA (di-ignore Git)

  // 5. Hapus folder kerja agar tidak ada salinan ganda private key validator.
  fs.rmSync(workDir, { recursive: true, force: true });

  // 6. Isi DEPLOYER_PRIVATE_KEY di .env dengan akun admin demo yang baru.
  //    .env dibuat dari .env.example bila belum ada; bila sudah ada, HANYA baris
  //    DEPLOYER_PRIVATE_KEY yang diganti (akun lama tidak berlaku lagi setelah genesis baru).
  const envFile = path.join(ROOT_DIR, ".env");
  const admin = accounts.find((a) => a.role === "admin");
  const base = fs.existsSync(envFile) ? fs.readFileSync(envFile, "utf8") : fs.readFileSync(path.join(ROOT_DIR, ".env.example"), "utf8");
  const line = `DEPLOYER_PRIVATE_KEY=${admin.privateKey}`;
  const updated = /^DEPLOYER_PRIVATE_KEY=.*$/m.test(base) ? base.replace(/^DEPLOYER_PRIVATE_KEY=.*$/m, line) : `${base.trimEnd()}\n${line}\n`;
  fs.writeFileSync(envFile, updated);
  console.log(".env: DEPLOYER_PRIVATE_KEY diisi dengan akun admin demo.");

  console.log("\nSetup selesai. Node:");
  for (const n of nodeInfo) console.log(`  ${n.name.padEnd(11)} ${n.role.padEnd(9)} ${n.address}  RPC http://127.0.0.1:${n.rpcPort}  (${n.org})`);
  console.log("\nAkun demo (private key di blockchain/networkFiles/accounts.json):");
  for (const a of accounts) console.log(`  ${a.role.padEnd(13)} ${a.address}`);
}

function requireSetup() {
  if (!fs.existsSync(path.join(NETWORK_FILES, "genesis.json"))) {
    console.error("Jaringan belum di-setup. Jalankan 'npm run network:setup' terlebih dahulu.");
    process.exit(1);
  }
}

const command = process.argv[2];
switch (command) {
  case "setup":
    setup();
    break;
  case "start":
    requireSetup();
    compose(["up", "-d"]);
    break;
  case "stop":
    compose(["down"]);
    break;
  case "reset":
    if (!process.argv.includes("--yes")) {
      console.error("Reset menghapus SELURUH data ledger, kunci node, dan akun demo.\nJalankan ulang dengan: npm run network:reset -- --yes");
      process.exit(1);
    }
    compose(["down", "--volumes"]);
    fs.rmSync(NETWORK_FILES, { recursive: true, force: true });
    console.log("Jaringan direset. Jalankan 'npm run network:setup' lalu 'npm run network:start'.");
    break;
  default:
    console.log("Perintah: setup | start | stop | reset");
    process.exit(command ? 1 : 0);
}
