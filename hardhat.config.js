// Konfigurasi Hardhat untuk PharmaTrace.
// Hardhat dipakai untuk: compile smart contract, menjalankan unit test di jaringan
// simulasi lokal, dan deploy kontrak ke jaringan Hyperledger Besu QBFT.
import "dotenv/config"; // membaca variabel dari file .env (tidak ikut di-commit)
import { defineConfig, configVariable } from "hardhat/config";
import hardhatEthers from "@nomicfoundation/hardhat-ethers";
import hardhatMocha from "@nomicfoundation/hardhat-mocha";
import hardhatEthersChaiMatchers from "@nomicfoundation/hardhat-ethers-chai-matchers";
import hardhatNetworkHelpers from "@nomicfoundation/hardhat-network-helpers";

export default defineConfig({
  plugins: [
    hardhatEthers,
    hardhatMocha,
    hardhatEthersChaiMatchers,
    hardhatNetworkHelpers,
  ],

  solidity: {
    version: "0.8.28",
    settings: {
      optimizer: { enabled: true, runs: 200 },
      // "paris" dipilih agar bytecode tidak memakai opcode baru (mis. PUSH0)
      // yang mungkin belum diaktifkan di genesis Besu. Disamakan di Tahap 3.
      evmVersion: "paris",
    },
  },

  paths: {
    // Folder tes mengikuti struktur proyek (tests/, bukan test/ bawaan Hardhat)
    tests: { mocha: "./tests" },
  },

  networks: {
    // Jaringan privat Hyperledger Besu QBFT (dijalankan via Docker Compose di blockchain/).
    // Nilai diambil dari .env saat jaringan ini dipakai, jadi compile/test lokal
    // tetap jalan walaupun .env belum diisi.
    besu: {
      type: "http",
      chainType: "l1",
      url: configVariable("BESU_RPC_URL"),
      accounts: [configVariable("DEPLOYER_PRIVATE_KEY")],
    },
  },
});
