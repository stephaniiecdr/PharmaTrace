# PharmaTrace

**Blockchain-Based Pharmaceutical Supply Chain Traceability and Verification**

PharmaTrace mencatat dan menelusuri perjalanan distribusi obat **per batch**:
Produsen → Distributor → Gudang → Apotek/Rumah Sakit. Catatan disimpan di blockchain konsorsium
**Hyperledger Besu** dengan konsensus **QBFT**. Setiap aktivitas ditandatangani aktor yang berwenang,
dan dokumen pendukung diverifikasi lewat hash.

Proyek ini adalah implementasi teknis dari rancangan **AF3: Arsitektur Konsensus Blockchain**
untuk UAS mata kuliah Blockchain Technology.

> **Status:** jaringan blockchain dan smart contract **sudah selesai dan teruji**.
> Frontend web + MetaMask **sedang dikerjakan**. Bagian bertanda *(dilengkapi setelah frontend selesai)* akan diisi kemudian.

---

## Daftar Isi

1. [Latar Belakang dan Masalah](#1-latar-belakang-dan-masalah)
2. [Arsitektur Sistem (AF3)](#2-arsitektur-sistem-af3)
3. [Spesifikasi Jaringan dan Konsensus](#3-spesifikasi-jaringan-dan-konsensus)
4. [Smart Contract](#4-smart-contract)
5. [Teknologi](#5-teknologi)
6. [Instalasi dan Deployment](#6-instalasi-dan-deployment)
7. [Cara Penggunaan](#7-cara-penggunaan)
8. [Pengujian dan Bukti](#8-pengujian-dan-bukti)
9. [Struktur Proyek](#9-struktur-proyek)
10. [Pembagian Modul](#10-pembagian-modul)
11. [Keterbatasan](#11-keterbatasan)

---

## 1. Latar Belakang dan Masalah

Riwayat distribusi obat tersebar di banyak organisasi (produsen, distributor, gudang, fasilitas kesehatan)
tanpa catatan bersama yang dipercaya semua pihak. Akibatnya, penelusuran riwayat satu batch lambat,
dan selisih jumlah kirim–terima sulit dibuktikan.

**Yang dilakukan PharmaTrace:**
- Mencatat 5 peristiwa distribusi: **terbit batch, kirim, terima, serah terima (handover), lapor anomali**.
- Setiap catatan berisi ID batch, aktor (alamat penanda tangan transaksi), waktu, dan hash dokumen.
- Penerimaan wajib dikonfirmasi oleh penerima yang ditunjuk (konfirmasi dua pihak). Selisih jumlah
  otomatis tercatat sebagai anomali.
- Catatan yang sudah disepakati validator sulit diubah diam-diam oleh satu pihak.

**Yang tidak dilakukan PharmaTrace:**
- Tidak membuktikan keaslian fisik obat.
- Tidak memeriksa mutu atau suhu penyimpanan (perlu sistem/sensor terpisah).
- Tidak menggantikan BPOM. Sistem ini pelengkap, misalnya untuk barcode 2D BPOM.

---

## 2. Arsitektur Sistem (AF3)

Jaringan menggunakan model **consortium blockchain (permissioned)**: hanya organisasi terverifikasi yang
dapat bergabung, setiap anggota memegang salinan ledger, dan aturan dikelola bersama.

```mermaid
flowchart TB
    subgraph Pengguna["Pengguna (akun MetaMask per peran)"]
        M[Produsen]
        D[Distributor]
        W[Gudang]
        P[Apotek / RS]
        A[Auditor]
        R[Regulator]
    end

    subgraph Konsorsium["Jaringan konsorsium Hyperledger Besu - QBFT (chainId 2026)"]
        V1["validator1<br/>Produsen"]
        V2["validator2<br/>Distributor"]
        V3["validator3<br/>Faskes"]
        V4["validator4<br/>Auditor"]
        OBS["regulator<br/>observer (non-validator)"]
        SC[["Smart contract PharmaTrace<br/>RBAC + 5 aktivitas + riwayat + hash"]]
    end

    OFF[("Dokumen asli<br/>(off-chain, di pemiliknya)")]

    M --> V1
    D --> V2
    W --> V2
    P --> V3
    A --> V4
    R --> OBS
    V1 <--> V2 <--> V3 <--> V4 <--> V1
    OBS -. sinkron blok .-> V1
    Konsorsium --- SC
    OFF -. hanya hash SHA-256 .-> SC
```

### Pemetaan aktor AF3 ke implementasi

| Aktor | Node | Validator QBFT | Role smart contract | Hak tulis |
|---|---|---|---|---|
| Produsen | validator1 | ✅ | `MANUFACTURER_ROLE` | terbit, kirim |
| Distributor | validator2 | ✅ | `DISTRIBUTOR_ROLE` | terima, kirim |
| Gudang | client (lewat node Distributor) | ❌ | `WAREHOUSE_ROLE` | terima, serah terima |
| Apotek / RS (perwakilan Faskes) | validator3 | ✅ | `PHARMACY_ROLE` | terima, lapor anomali |
| Auditor Independen | validator4 | ✅ | `AUDITOR_ROLE` | tidak ada (baca + verifikasi hash) |
| Regulator | regulator (observer) | ❌ | `REGULATOR_ROLE` | tidak ada (baca saja) |

Tata kelola (AF3): pemberian dan pencabutan role memerlukan persetujuan **≥ 3 dari 4 anggota pendiri**
(Produsen, Distributor, Faskes, Auditor). Ini diimplementasikan di smart contract (`COMMITTEE_ROLE`).

### On-chain vs off-chain

| On-chain (smart contract) | Off-chain |
|---|---|
| ID batch, nama produk, jumlah, kedaluwarsa, status, pemegang | Dokumen asli: CoA, surat jalan, faktur, berita acara, foto |
| Riwayat aktivitas: jenis, aktor, lawan transaksi, jumlah, waktu | Data bisnis sensitif |
| **Hash SHA-256** dokumen pendukung | |
| Anomali (deskripsi + hash bukti) | |

Hash dihitung di sisi pengguna dari file lokal. Auditor mencocokkan hash file yang ia terima dengan
catatan on-chain (`isDocumentRecorded`). Perubahan satu karakter saja pada dokumen menghasilkan hash yang berbeda.

---

## 3. Spesifikasi Jaringan dan Konsensus

### Node

| Node | Organisasi | Peran | RPC (hanya localhost) |
|---|---|---|---|
| `validator1` | Produsen | Validator QBFT | `http://127.0.0.1:8545` |
| `validator2` | Distributor | Validator QBFT | `http://127.0.0.1:8546` |
| `validator3` | Faskes (perwakilan Apotek/RS) | Validator QBFT | `http://127.0.0.1:8547` |
| `validator4` | Auditor Independen | Validator QBFT | `http://127.0.0.1:8548` |
| `regulator` | Regulator | Full node observer (bukan validator) | `http://127.0.0.1:8549` |

### Parameter jaringan

| Parameter | Nilai |
|---|---|
| Client | Hyperledger Besu `26.10.2` (Docker image `hyperledger/besu:26.10.2`) |
| Konsensus | **QBFT** |
| Jumlah validator | 4 (n = 4, toleransi f = 1, kuorum 3) |
| Chain ID | `2026` |
| Periode blok | ±2 detik (`blockperiodseconds: 2`) |
| Round timeout | 4 detik (`requesttimeoutseconds: 4`) |
| Fork EVM | London (`londonBlock: 0`), Solidity dikompilasi dengan `evmVersion: paris` |
| Biaya gas | `zeroBaseFee: true`, `min-gas-price = 0` (biaya transaksi mendekati nol) |
| Sync mode | `FULL`: setiap node mengeksekusi dan memverifikasi seluruh blok |
| Sumber daya | 1 GB RAM per container, heap Java maks. 512 MB |

Konfigurasi: [`blockchain/config/qbftConfigFile.json`](blockchain/config/qbftConfigFile.json) dan
[`blockchain/docker-compose.yml`](blockchain/docker-compose.yml).

### QBFT dan hubungannya dengan PBFT

AF3 merancang **PBFT**. Implementasi ini memakai **QBFT** di Hyperledger Besu, yaitu protokol BFT
dari keluarga PBFT dengan asumsi toleransi yang sama, **n ≥ 3f + 1**. QBFT **bukan** implementasi PBFT klasik
(Castro–Liskov).

| Konsep PBFT (AF3) | Padanan di QBFT (Besu) |
|---|---|
| Pre-prepare oleh primary | **Proposal** oleh validator yang mendapat giliran (proposer bergilir) |
| Prepare (3 dari 4) | **Prepare** dari kuorum validator |
| Commit (3 dari 4) → final | **Commit** dari kuorum → blok final (tanpa fork, finalitas langsung) |
| View change | **Round change**, saat proposer gagal atau timeout |

Dengan 4 validator, jaringan tetap berjalan bila 1 validator gagal, dan berhenti dengan aman (tidak membuat blok)
bila 2 validator gagal. Keduanya terbukti pada [uji fault tolerance](#8-pengujian-dan-bukti).

Siapa yang menjadi validator ditentukan oleh `extraData` di genesis (4 alamat validator). Node regulator memakai
kunci yang tidak ada di daftar itu, sehingga ia menyimpan dan memverifikasi blok tetapi tidak dapat membuat
atau menyetujui blok.

### Permissioning dan keamanan jaringan

- **Node allowlist** (`permissions_config.toml`): hanya 5 enode konsorsium yang boleh terhubung.
  File ini di-mount **read-only**, sehingga allowlist tidak dapat diubah lewat RPC.
- **Static peers + discovery dimatikan**: node hanya menghubungi anggota konsorsium.
- **RPC hanya di-bind ke `127.0.0.1`**: tidak bisa diakses dari jaringan luar.
- **Node regulator** hanya membuka API `ETH, NET, WEB3, QBFT` (tanpa `ADMIN`, `TXPOOL`, `PERM`).
- Private key node dan akun demo dibuat lokal oleh `network:setup` dan **tidak pernah masuk repository**.

> **Voting role di smart contract ≠ perubahan validator jaringan.** Persetujuan komite hanya mengubah siapa yang
> boleh memanggil fungsi kontrak. Penambahan/pencabutan validator QBFT dilakukan di level jaringan
> (`qbft_proposeValidatorVote`, disetujui > 50% validator, yaitu 3 dari 4), dan perubahan allowlist dilakukan
> dengan memperbarui `permissions_config.toml` di setiap node.

---

## 4. Smart Contract

| File | Isi |
|---|---|
| [`contracts/PharmaTraceAccess.sol`](contracts/PharmaTraceAccess.sol) | RBAC (6 role aktor + komite) dan voting komite 3 dari 4 |
| [`contracts/PharmaTrace.sol`](contracts/PharmaTrace.sol) | Data batch, 5 aktivitas, state machine status, riwayat, anomali, verifikasi hash |

Solidity `0.8.28`, OpenZeppelin `AccessControl` 5.6. Ukuran bytecode 12.326 byte (±50% dari batas 24 KB).

### Alur status batch

```mermaid
stateDiagram-v2
    [*] --> Issued: issueBatch (Produsen)
    Issued --> InTransit: shipBatch Produsen → Distributor
    InTransit --> Received: receiveBatch (penerima yang ditunjuk)
    Received --> InTransit: shipBatch Distributor → Gudang / Apotek-RS
    Received --> InTransit: handoverBatch Gudang → Apotek-RS
    InTransit --> Delivered: receiveBatch oleh Apotek/RS
    Delivered --> [*]
```

### Lima aktivitas

| Fungsi | Pemanggil | Validasi utama |
|---|---|---|
| `issueBatch(batchId, productName, quantity, expiryDate, documentHash)` | Produsen | ID unik (1–64 karakter), nama 1–100 karakter, jumlah > 0, kedaluwarsa di masa depan, hash wajib |
| `shipBatch(batchId, recipient, documentHash)` | Produsen → Distributor; Distributor → Gudang atau Apotek/RS | Pengirim = pemegang batch, status sesuai urutan, role penerima sesuai, hash wajib |
| `receiveBatch(batchId, receivedQuantity, documentHash)` | Penerima yang ditunjuk | Status `InTransit`, pemanggil = `pendingRecipient`, `0 < jumlah ≤ pendingQuantity`. Jika kurang, **anomali otomatis** dan `currentQuantity` = jumlah aktual |
| `handoverBatch(batchId, pharmacy, documentHash)` | Gudang | Pemegang batch, status `Received`, penerima ber-role Apotek/RS |
| `reportAnomaly(batchId, description, evidenceHash)` | Apotek/RS | Harus pemegang atau penerima tertunda batch tsb, deskripsi 1–280 karakter |

Pencegahan yang diterapkan: kirim sebelum terbit, terima sebelum kirim, terima ganda tanpa pengiriman baru,
aktor tanpa role, urutan tidak sesuai, perubahan status oleh pihak tidak berwenang, dan pengiriman ulang batch
yang sudah `Delivered`. Penolakan memakai **custom error** (misalnya `InvalidStatus`, `NotPendingRecipient`,
`InvalidRecipient`) agar alasannya jelas.

### Tata kelola role (komite)

- `proposeRoleChange(role, account, grant)` dan `approveProposal(id)`: dieksekusi otomatis saat **3 dari 4** anggota komite setuju.
- Hanya 6 role aktor yang dapat dikelola. `COMMITTEE_ROLE` dan `DEFAULT_ADMIN_ROLE` **tidak dapat** diusulkan.
- **Tidak ada super-admin.** Deployer tidak memegang role apa pun, dan `grantRole`/`revokeRole`/`renounceRole`
  bawaan OpenZeppelin dinonaktifkan.
- Keanggotaan komite tetap 4 sejak deploy, sehingga kuorum 3 dari 4 selalu dapat tercapai.
- Satu akun hanya boleh memegang satu role aktor (pemisahan tugas).
- Pencabutan role berlaku langsung, termasuk untuk penerima batch yang sedang dalam perjalanan
  (mitigasi AF3 "cabut akses cepat" saat kunci dicuri).

### Fungsi baca

`getBatch`, `getBatchHistory`, `getAnomalies`, `getAllBatchIds`, `batchCount`, `batchExists`,
`isDocumentRecorded`, `getActorRole`, `getCommittee`, `getProposal`, `proposalCount`, `hasApproved`.

---

## 5. Teknologi

| Komponen | Teknologi | Alasan |
|---|---|---|
| Blockchain | Hyperledger Besu 26.10.2 | Opsi Hyperledger yang diizinkan UAS. Mendukung jaringan privat dengan validator sendiri (model konsorsium AF3) dan kompatibel dengan Ethereum. |
| Konsensus | QBFT | Keluarga BFT seperti PBFT di AF3, tahan 1 dari 4 validator gagal, finalitas langsung |
| Smart contract | Solidity 0.8.28, OpenZeppelin 5.6 | Bahasa smart contract paling banyak referensinya. AccessControl teruji untuk RBAC. |
| Development & testing | Hardhat 3.23, Mocha, Chai, ethers v6 | Compile, unit test di jaringan simulasi, deploy ke Besu |
| Infrastruktur lokal | Docker Desktop + Docker Compose | Menjalankan 5 node dengan satu perintah, mudah dihentikan dan diulang |
| Frontend | Web + ethers.js + MetaMask | *(dilengkapi setelah frontend selesai)* |

Sepolia dan Solana Devnet tidak dipilih karena merupakan jaringan publik (validator tidak dapat ditentukan
sendiri, tidak sesuai model konsorsium). Hyperledger Fabric sangat sesuai konsepnya, tetapi konfigurasinya jauh
lebih kompleks untuk waktu pengerjaan yang tersedia.

---

## 6. Instalasi dan Deployment

**Kebutuhan:** Git, Node.js ≥ 22, Docker Desktop (berjalan), browser dengan ekstensi MetaMask.

```powershell
git clone https://github.com/stephaniiecdr/PharmaTrace.git
cd PharmaTrace
npm install

npm test                  # 50 unit test smart contract

npm run network:setup     # genesis QBFT, kunci 5 node, allowlist, akun demo, .env
npm run network:start     # jalankan 5 node Besu (tunggu ±30 detik)
npm run network:check     # harus: 23/23 cek PASS

npm run deploy:besu       # deploy kontrak, tulis alamat + ABI ke frontend/src/contract/PharmaTrace.json
npm run smoke:besu        # opsional: uji alur lengkap di Besu (10/10 cek PASS)
```

Setiap orang menjalankan jaringan sendiri di laptopnya, sehingga kunci, akun demo, dan alamat kontrak
**berbeda di setiap laptop**. File hasil generate (`.env`, `blockchain/networkFiles/`,
`frontend/src/contract/PharmaTrace.json`) tidak di-commit.

📘 **Panduan lengkap** (pengaturan MetaMask, impor akun demo, perintah harian, reset, pemecahan masalah):
[`docs/SETUP.md`](docs/SETUP.md)

### Perintah yang tersedia

| Perintah | Fungsi |
|---|---|
| `npm run compile` / `npm test` | Compile kontrak / jalankan unit test |
| `npm run network:setup` | Membuat konfigurasi dan kunci jaringan (sekali di awal) |
| `npm run network:start` / `network:stop` | Menyalakan / mematikan 5 node (data ledger tetap tersimpan) |
| `npm run network:check` | Memeriksa validator, observer, sinkronisasi, allowlist |
| `npm run network:permission-test` | Uji node penyusup ditolak allowlist (±45 detik) |
| `npm run network:fault-test` | Uji toleransi validator mati (±3 menit) |
| `npm run network:reset -- --yes` | ⚠️ Menghapus seluruh data ledger, kunci, dan akun (mulai dari nol) |
| `npm run deploy:besu` | Deploy smart contract ke Besu |
| `npm run smoke:besu` | Uji alur distribusi lengkap di Besu |

---

## 7. Cara Penggunaan

*(dilengkapi setelah frontend selesai: menjalankan frontend, koneksi MetaMask, alur penggunaan per peran, dan screenshot)*

Saat ini interaksi dengan smart contract dapat didemonstrasikan lewat `npm run smoke:besu`. Script ini menjalankan
alur lengkap dengan akun tiap peran, dan setiap organisasi mengirim transaksi lewat node-nya sendiri.

---

## 8. Pengujian dan Bukti

Semua angka di bawah berasal dari pengujian yang dijalankan. File bukti mentah ada di [`docs/evidence/`](docs/evidence/).

### Jaringan (Tahap 3)

| Uji | Hasil | Inti temuan |
|---|---|---|
| `network:check` | **23/23 PASS** | 5 node saling terhubung (4 peer masing-masing). Semua node membaca 4 validator yang sama. Keempat validator bergiliran membuat blok, regulator 0 blok. Hash blok identik di kelima node. |
| `network:permission-test` | **4/4 PASS** | Node penyusup (tidak ada di allowlist) mendapat 0 peer dan tetap di blok 0, sementara konsorsium di blok 73 |
| `network:fault-test` | **7/7 PASS** | Lihat tabel di bawah |

| Fase uji fault tolerance | Validator hidup | Blok dibuat dalam 30 detik |
|---|---|---|
| A – normal | 4/4 | 15 |
| B – validator4 dimatikan | 3/4 | **9** (jaringan tetap berjalan, regulator tetap sinkron) |
| C – validator3 ikut dimatikan | 2/4 | **0** (berhenti: kuorum 3 dari 4 tidak terpenuhi) |
| D – kedua validator dinyalakan lagi | 4/4 | Pulih dalam ±75 detik, kelima node kembali sinkron |

Fase B lebih lambat karena saat giliran validator yang mati, validator lain menunggu timeout lalu melakukan
round change. Pemulihan Fase D butuh waktu karena timeout ronde berlipat setiap kali ronde gagal (perilaku normal QBFT).

### Smart contract (Tahap 4)

| Uji | Hasil |
|---|---|
| Unit test Hardhat (`npm test`) | **50/50 lulus**: 15 tes RBAC & komite, 35 tes alur distribusi (berhasil dan gagal) |
| Mutation check (4 bug sengaja disisipkan) | **4/4 tertangkap** oleh tes |
| Smoke test di Besu (`npm run smoke:besu`) | **10/10 PASS**: alur lengkap, 5 uji penolakan akses, data dibaca ulang dari node regulator |

**Kinerja di jaringan Besu QBFT** (8 transaksi alur lengkap, lewat node organisasi masing-masing):

| Aktivitas | Gas terpakai | Latensi sampai final |
|---|---|---|
| Issue batch | 371.861 | 1,36 dtk |
| Ship (Produsen → Distributor) | 201.611 | 2,16 dtk |
| Receive (Distributor) | 183.317 | 1,73 dtk |
| Ship (Distributor → Gudang) | 203.987 | 2,16 dtk |
| Receive + anomali otomatis (Gudang) | 425.145 | 2,13 dtk |
| Handover (Gudang → Apotek/RS) | 201.665 | 1,73 dtk |
| Receive akhir (Apotek/RS) | 180.969 | 1,89 dtk |
| Report anomaly (Apotek/RS) | 227.698 | 2,17 dtk |
| **Rata-rata latensi** | | **1,91 dtk** |

Deploy kontrak: 3.251.853 gas. Harga gas efektif 1 wei (base fee 0), sehingga biaya transaksi praktis nol.

| File bukti | Isi |
|---|---|
| [`tahap3-network-check.json`](docs/evidence/tahap3-network-check.json) | Status node, daftar validator, pembuat blok, hash blok |
| [`tahap3-permission-test.json`](docs/evidence/tahap3-permission-test.json) | Hasil uji node penyusup |
| [`tahap3-fault-test.json`](docs/evidence/tahap3-fault-test.json) | Data tiap fase uji validator mati |
| [`tahap4-unit-tests.txt`](docs/evidence/tahap4-unit-tests.txt) | Output lengkap 50 unit test |
| [`tahap4-deploy.json`](docs/evidence/tahap4-deploy.json) | Data deploy kontrak |
| [`tahap4-besu-smoke.json`](docs/evidence/tahap4-besu-smoke.json) | Tx hash, blok, gas, latensi tiap transaksi |

*(Pengujian integrasi frontend dilengkapi setelah frontend selesai.)*

---

## 9. Struktur Proyek

```
PharmaTrace/
├── blockchain/
│   ├── config/qbftConfigFile.json   # template genesis QBFT
│   ├── docker-compose.yml           # 5 node Besu (4 validator + 1 observer)
│   └── scripts/                     # setup/start/stop/reset, network check, permission & fault test
├── contracts/                       # PharmaTraceAccess.sol, PharmaTrace.sol
├── tests/                           # unit test smart contract (Hardhat + Mocha)
├── scripts/                         # deploy.js, smoke-besu.js
├── frontend/                        # aplikasi web (sedang dikerjakan)
├── docs/
│   ├── SETUP.md                     # panduan setup lengkap
│   └── evidence/                    # bukti hasil pengujian
├── hardhat.config.js
├── package.json
└── .env.example                     # template variabel lingkungan (tanpa nilai rahasia)
```

---

## 10. Pembagian Modul

| Anggota | Modul | Folder |
|---|---|---|
| Anggota 1 – *Stephanie* | Analisis & arsitektur, jaringan Hyperledger Besu QBFT (validator, observer, permissioning), smart contract (RBAC, komite, 5 aktivitas), unit test, script deploy & pengujian jaringan | `blockchain/`, `contracts/`, `tests/`, `scripts/` |
| Anggota 2 – *Cynthia* | Frontend web, integrasi MetaMask & smart contract, tampilan riwayat batch, verifikasi dokumen, dokumentasi penggunaan | `frontend/`, `docs/` |
| Bersama | Pengujian sistem, README, video demo | |

Bukti kontribusi kode dapat dilihat pada riwayat commit masing-masing anggota.

---

## 11. Keterbatasan

1. **Data salah tetap dapat tercatat.** Blockchain menjamin catatan tidak diubah diam-diam, bukan kebenaran data
   yang dimasukkan aktor. Mitigasi: konfirmasi dua pihak dan anomali otomatis untuk selisih jumlah.
2. **Tidak membuktikan keaslian fisik obat.** Pencatatan per batch, bukan per kemasan.
3. **Fungsi baca tidak dibatasi per role di smart contract.** Di blockchain berbasis EVM, seluruh state kontrak
   dapat dibaca oleh siapa pun yang punya akses ke node, dan `eth_call` tidak ditandatangani sehingga identitas
   pemanggil dapat dipalsukan. Perlindungan baca yang sebenarnya ada di level jaringan (hanya node konsorsium,
   RPC hanya localhost). Pembatasan tampilan per role di frontend bukan mekanisme keamanan.
4. **Mitigasi operasional AF3 tidak diimplementasikan di kode:** HSM, MFA, dan audit fisik acak. Yang
   diimplementasikan adalah pencabutan role cepat lewat voting komite.
5. **Keanggotaan komite tetap.** Mengganti anggota komite memerlukan deploy ulang kontrak (konsekuensi dari perlindungan kuorum).
6. **Batch yang pemegangnya dicabut role-nya akan terkunci**, karena tidak ada super-admin untuk memulihkannya (sengaja).
7. **Batch bergerak utuh**, tidak dapat dipecah ke beberapa penerima.
8. **Kontrak tidak dapat di-upgrade.** Deploy ulang menghasilkan alamat baru.
9. **Lingkungan demo:** kelima node berjalan di satu laptop (Docker). Pada penerapan nyata, setiap node dijalankan oleh organisasi masing-masing di infrastrukturnya sendiri.
