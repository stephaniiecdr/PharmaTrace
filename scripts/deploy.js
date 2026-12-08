// Deploy kontrak PharmaTrace ke jaringan Hyperledger Besu QBFT.
//
// Pemakaian (jaringan Besu harus sudah berjalan: npm run network:start):
//   npm run deploy:besu
//
// - Akun deployer diambil dari DEPLOYER_PRIVATE_KEY di .env (tidak ditulis di kode).
// - Alamat akun per peran diambil dari blockchain/networkFiles/accounts.json (hasil network:setup).
// - Komite = 4 anggota pendiri / organisasi validator AF3: Produsen, Distributor, Faskes (Pharmacy), Auditor.
// - Hasil (alamat kontrak + ABI) ditulis ke frontend/src/contract/PharmaTrace.json untuk dipakai frontend.
// - Bukti docs/evidence/tahap4-deploy.json (ter-commit) hanya ditulis bila SAVE_EVIDENCE=1, supaya
//   deploy di laptop lain tidak menimpa bukti resmi. `hardhat run` tidak meneruskan flag --save ke script.
//     PowerShell: $env:SAVE_EVIDENCE=1; npm run deploy:besu
//     Bash      : SAVE_EVIDENCE=1 npm run deploy:besu
import fs from "node:fs";
import path from "node:path";
import { network } from "hardhat";

const ROOT = process.cwd();
const ACCOUNTS_FILE = path.join(ROOT, "blockchain", "networkFiles", "accounts.json");
const FRONTEND_FILE = path.join(ROOT, "frontend", "src", "contract", "PharmaTrace.json");
const EVIDENCE_FILE = path.join(ROOT, "docs", "evidence", "tahap4-deploy.json");
const EXPECTED_CHAIN_ID = 2026n;

const { ethers, networkName } = await network.getOrCreate();
const chainId = (await ethers.provider.getNetwork()).chainId;
if (chainId !== EXPECTED_CHAIN_ID) {
  throw new Error(`Jaringan '${networkName}' memiliki chainId ${chainId}, bukan ${EXPECTED_CHAIN_ID} (Besu PharmaTrace). Gunakan --network besu.`);
}
if (!fs.existsSync(ACCOUNTS_FILE)) throw new Error("accounts.json tidak ditemukan. Jalankan 'npm run network:setup'.");

const accounts = Object.fromEntries(JSON.parse(fs.readFileSync(ACCOUNTS_FILE, "utf8")).map((a) => [a.role, a.address]));
const [deployer] = await ethers.getSigners();
if (deployer.address !== accounts.admin) {
  console.warn(`Peringatan: deployer ${deployer.address} berbeda dari akun admin di accounts.json (${accounts.admin}).`);
}

const role = (name) => ethers.id(name);
const committee = [accounts.manufacturer, accounts.distributor, accounts.pharmacy, accounts.auditor];
const initialRoles = [
  ["MANUFACTURER_ROLE", accounts.manufacturer],
  ["DISTRIBUTOR_ROLE", accounts.distributor],
  ["WAREHOUSE_ROLE", accounts.warehouse],
  ["PHARMACY_ROLE", accounts.pharmacy],
  ["AUDITOR_ROLE", accounts.auditor],
  ["REGULATOR_ROLE", accounts.regulator],
];

console.log(`Deploy PharmaTrace ke '${networkName}' (chainId ${chainId}) oleh ${deployer.address} ...`);
const contract = await ethers.deployContract("PharmaTrace", [
  committee,
  initialRoles.map(([r]) => role(r)),
  initialRoles.map(([, a]) => a),
]);
const deployTx = contract.deploymentTransaction();
const receipt = await deployTx.wait();
const address = await contract.getAddress();

// Verifikasi hasil deploy langsung dari blockchain.
const onchainCommittee = await contract.getCommittee();
for (const [r, a] of initialRoles) {
  if (!(await contract.hasRole(role(r), a))) throw new Error(`Role ${r} tidak terpasang untuk ${a}`);
}

const artifact = JSON.parse(
  fs.readFileSync(path.join(ROOT, "artifacts", "contracts", "PharmaTrace.sol", "PharmaTrace.json"), "utf8")
);
const deployment = {
  contractName: "PharmaTrace",
  address,
  chainId: Number(chainId),
  network: networkName,
  deployer: deployer.address,
  deployTxHash: deployTx.hash,
  blockNumber: receipt.blockNumber,
  deployedAt: new Date().toISOString(),
  committee: onchainCommittee,
  roles: Object.fromEntries(initialRoles.map(([r, a]) => [r, a])),
  abi: artifact.abi,
};
fs.mkdirSync(path.dirname(FRONTEND_FILE), { recursive: true });
fs.writeFileSync(FRONTEND_FILE, JSON.stringify(deployment, null, 2) + "\n");

const saveEvidence = process.env.SAVE_EVIDENCE === "1";
if (saveEvidence) {
  const { abi, ...evidence } = deployment;
  fs.mkdirSync(path.dirname(EVIDENCE_FILE), { recursive: true });
  fs.writeFileSync(EVIDENCE_FILE, JSON.stringify({ ...evidence, gasUsed: receipt.gasUsed.toString(), effectiveGasPrice: receipt.gasPrice.toString() }, null, 2) + "\n");
}

console.log(`Kontrak   : ${address}`);
console.log(`Tx deploy : ${deployTx.hash} (blok ${receipt.blockNumber}, gasUsed ${receipt.gasUsed}, gasPrice ${receipt.gasPrice})`);
console.log(`Komite    : ${onchainCommittee.join(", ")}`);
console.log(`ABI + alamat ditulis ke ${path.relative(ROOT, FRONTEND_FILE)}`);
console.log(
  saveEvidence
    ? `Bukti deploy ditulis ke ${path.relative(ROOT, EVIDENCE_FILE)}`
    : `Bukti deploy TIDAK ditulis (set SAVE_EVIDENCE=1 untuk menyimpan ke ${path.relative(ROOT, EVIDENCE_FILE)})`
);
