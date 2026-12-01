// Fungsi bantu bersama untuk script pengecekan jaringan Besu.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const BLOCKCHAIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ROOT_DIR = path.resolve(BLOCKCHAIN_DIR, "..");
export const EVIDENCE_DIR = path.join(ROOT_DIR, "docs", "evidence");

export function loadNodes() {
  const file = path.join(BLOCKCHAIN_DIR, "networkFiles", "node-info.json");
  if (!fs.existsSync(file)) throw new Error("node-info.json tidak ditemukan. Jalankan 'npm run network:setup'.");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

// Panggilan JSON-RPC mentah ke node Besu. Mengembalikan { result } atau { error }.
export async function rpc(port, method, params = []) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(5000),
    });
    const body = await res.json();
    return body.error ? { error: body.error.message } : { result: body.result };
  } catch (e) {
    return { error: `tidak dapat dihubungi (${e.cause?.code ?? e.name})` };
  }
}

export const hex = (n) => "0x" + n.toString(16);
export const toNum = (h) => (h == null ? null : parseInt(h, 16));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function blockNumber(port) {
  const r = await rpc(port, "eth_blockNumber");
  return r.error ? null : toNum(r.result);
}

export function saveEvidence(name, data) {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  const file = path.join(EVIDENCE_DIR, name);
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
  return path.relative(ROOT_DIR, file);
}

// Hasil cek PASS/FAIL sederhana.
export function makeChecker() {
  const results = [];
  return {
    results,
    check(name, ok, detail = "") {
      results.push({ name, ok: Boolean(ok), detail });
      console.log(`  [${ok ? "PASS" : "FAIL"}] ${name}${detail ? " - " + detail : ""}`);
    },
    allPassed: () => results.every((r) => r.ok),
  };
}
