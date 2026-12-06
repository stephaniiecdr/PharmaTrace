# Panduan Setup PharmaTrace (Lingkungan Pengembangan Lokal)

Panduan ini menyiapkan PharmaTrace dari nol di laptop sendiri: jaringan **Hyperledger Besu QBFT**
(4 validator + 1 observer regulator) di Docker, smart contract **PharmaTrace**, dan **MetaMask**.

> Setiap anggota menjalankan jaringan Besu **di laptopnya sendiri**. RPC node hanya dibuka di
> `127.0.0.1`, jadi jaringan di laptop orang lain tidak bisa diakses. Kunci node, akun demo,
> dan alamat kontrak di laptop kamu akan **berbeda** dari anggota lain, dan itu normal.

---

## 1. Software yang dibutuhkan

| Software | Versi | Cek di terminal |
|---|---|---|
| Git | terbaru | `git --version` |
| Node.js | **22 atau lebih baru** (proyek diuji dengan 24.14) | `node -v` |
| Docker Desktop | terbaru, dengan WSL2 (Windows) | `docker --version` |
| Browser Chrome / Edge / Brave + ekstensi **MetaMask** | terbaru | - |

Laptop sebaiknya punya RAM ≥ 8 GB. Lima node Besu memakai sekitar 2 GB RAM (dibatasi 1 GB per node).

**Docker Desktop harus berjalan** (status *Engine running*) sebelum menjalankan perintah `network:*`.

---

## 2. Clone dan install

```powershell
git clone https://github.com/stephaniiecdr/PharmaTrace.git
cd PharmaTrace
npm install
```

Cek bahwa smart contract bisa di-compile dan seluruh tes lulus (seharusnya `50 passing`):

```powershell
npm run compile
npm test
```

---

## 3. Membuat dan menjalankan jaringan Besu (sekali di awal)

```powershell
npm run network:setup
npm run network:start
```

- `network:setup` membuat genesis QBFT, kunci 5 node, allowlist, 7 akun demo per peran, dan file `.env`.
  Semua hasilnya ada di `blockchain/networkFiles/` dan `.env`. **Keduanya berisi private key dan tidak
  boleh di-commit** (sudah ada di `.gitignore`).
- Download image Besu pertama kali butuh beberapa menit.
- Tunggu sekitar 30 detik setelah `network:start`, lalu periksa jaringannya:

```powershell
npm run network:check
```

Hasil yang benar: `Ringkasan: 23/23 cek PASS`.

---

## 4. Deploy smart contract ke Besu

```powershell
npm run deploy:besu
```

Output menampilkan alamat kontrak, lalu menulis **alamat + ABI** ke
`frontend/src/contract/PharmaTrace.json`. File inilah yang dibaca frontend.
File ini juga di-ignore Git karena berbeda di setiap laptop.

Opsional, untuk memastikan kontrak benar-benar jalan di Besu (alur lengkap, `10/10 cek PASS`):

```powershell
npm run smoke:besu
```

---

## 5. Menyiapkan MetaMask

### 5.1 Tambah jaringan

MetaMask → pilih jaringan → **Add a custom network**:

| Field | Isi |
|---|---|
| Network name | `PharmaTrace Local` (bebas) |
| RPC URL | `http://127.0.0.1:8545` |
| Chain ID | `2026` |
| Currency symbol | `ETH` |
| Block explorer | (kosongkan) |

Port `8545` adalah node validator1 (Produsen). Port lain juga bisa: 8546 Distributor, 8547 Faskes,
8548 Auditor, 8549 Regulator.

### 5.2 Impor akun demo per peran

Buka `blockchain/networkFiles/accounts.json` di laptop kamu sendiri. Untuk setiap peran yang ingin
dipakai, MetaMask → **Add account → Import account** → tempel `privateKey`-nya. Beri nama sesuai peran.

| Peran di file | Role di kontrak | Catatan |
|---|---|---|
| `manufacturer` | Manufacturer | anggota komite |
| `distributor` | Distributor | anggota komite |
| `warehouse` | Warehouse | |
| `pharmacy` | Pharmacy/Hospital | anggota komite (perwakilan Faskes) |
| `auditor` | Independent Auditor | anggota komite |
| `regulator` | Regulator (observer, baca saja) | |
| `admin` | tidak punya role | hanya untuk deploy kontrak |

> Ini **kunci demo lokal** yang dibuat acak oleh `network:setup`, bukan dompet asli dan tidak punya
> nilai uang. Jangan pernah memakai kunci ini di jaringan publik, dan jangan membagikannya.

Untuk berpindah peran saat demo, cukup ganti akun aktif di MetaMask.

---

## 6. Pemakaian sehari-hari

| Kebutuhan | Perintah |
|---|---|
| Menyalakan jaringan | `npm run network:start` (tunggu ±30 detik) |
| Memeriksa jaringan | `npm run network:check` |
| Mematikan jaringan (data **tetap** tersimpan) | `npm run network:stop` |
| Menjalankan unit test kontrak | `npm test` |
| Uji toleransi 1 validator mati (±3 menit) | `npm run network:fault-test` |
| Uji node penyusup ditolak allowlist (±45 detik) | `npm run network:permission-test` |

Setelah `network:stop` lalu `network:start`, nomor blok **melanjutkan**, dan kontrak tetap di alamat yang sama.
Tidak perlu deploy ulang.

### Mulai dari nol (hati-hati)

```powershell
npm run network:reset -- --yes
npm run network:setup
npm run network:start
npm run deploy:besu
```

`network:reset` **menghapus** seluruh data ledger, kunci node, dan akun demo. Setelah reset:
1. Impor ulang akun demo yang **baru** ke MetaMask (akun lama tidak berlaku lagi).
2. Di MetaMask: **Settings → Advanced → Clear activity tab data**, agar nonce transaksi lama terhapus.

---

## 7. Aturan kerja tim (Git)

- Selalu `git pull` sebelum mulai kerja dan sebelum push.
- Pembagian folder:
  - Anggota 1: `blockchain/`, `contracts/`, `tests/`, `scripts/`
  - Anggota 2: `frontend/`
  - README dan `docs/`: bersama, edit bergantian per bagian.
- **Jangan mengubah smart contract tanpa memberi tahu anggota lain.** Perubahan kontrak mengubah ABI dan bisa merusak frontend.
- Pesan commit memakai Conventional Commits, satu kalimat. Contoh: `feat(frontend): add MetaMask connection and role detection`.
- Jangan pernah commit: `.env`, `blockchain/networkFiles/`, `frontend/src/contract/PharmaTrace.json`, private key apa pun.
  Cek dengan `git status` sebelum commit.

---

## 8. Masalah yang sering terjadi

| Gejala | Penyebab & solusi |
|---|---|
| `failed to connect to the docker API` | Docker Desktop belum berjalan. Buka Docker Desktop, tunggu *Engine running*. |
| Docker Desktop crash: `... dockerInference ... The file cannot be accessed by the system` | File socket sisa sesi sebelumnya. Klik **Quit** (jangan *Reset to factory defaults*), hapus file di `%LOCALAPPDATA%\Docker\run\`, buka ulang Docker. Jika gagal: `wsl --shutdown`, lalu coba lagi. |
| `network:check` → `tidak dapat dihubungi` | Jaringan belum dinyalakan atau masih booting. Jalankan `npm run network:start`, tunggu 30 detik. |
| `network:setup` → `networkFiles/ sudah ada` | Setup sudah pernah dilakukan. Langsung `network:start`, atau reset jika memang ingin mulai dari nol. |
| `deploy:besu` → chainId bukan 2026 | `.env` tidak menunjuk ke Besu. Pastikan `BESU_RPC_URL=http://127.0.0.1:8545`. |
| MetaMask: transaksi macet / `nonce too high` | Biasanya setelah reset jaringan. Settings → Advanced → **Clear activity tab data**. |
| Port 8545–8549 sudah dipakai | Ada program lain di port itu. Hentikan programnya, lalu `npm run network:start` lagi. |
