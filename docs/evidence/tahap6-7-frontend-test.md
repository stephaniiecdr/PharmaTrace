# Bukti Tahap 6–7 Frontend

## Tahap 6 — pemeriksaan tanpa jaringan

Pemeriksaan `npm run build` berhasil, `npm audit` melaporkan 0 kerentanan, helper SHA-256
menghasilkan hash yang benar untuk input uji `abc`, dan smoke test browser menampilkan instruksi
deployment ketika `PharmaTrace.json` tidak ada.

## Tahap 7 — uji integrasi MetaMask di Besu (8 Desember 2026)

### Lingkungan

| Item | Nilai |
|---|---|
| Jaringan | Hyperledger Besu QBFT lokal, chainId 2026, RPC `http://127.0.0.1:8545` |
| Kontrak | `0xb42738Cf252985CA22d399d705F4B88935ce6ff7` (deploy blok 1185, lihat `tahap4-deploy.json`) |
| Frontend | `npm run dev` (Vite) di `http://127.0.0.1:5173`, kode pada commit `890e685` |
| Wallet | MetaMask di Chrome, satu akun per role diimpor dari `accounts.json` |
| `npm run network:check` | Awal uji: 23/23 PASS. Di tengah uji: 21/23 (validator3 dan validator4 masing-masing 3 peer, blok tetap final dan sinkron di 5 node). Akhir uji: 23/23 PASS (blok #31972). |

Hash dokumen dihitung di browser (SHA-256) dari file teks uji. Semua tx hash, nomor blok, dan
status di bawah dicocokkan ulang langsung ke node Besu (`eth_getTransactionReceipt`, `getBatch`,
`getBatchHistory`, `getAnomalies`). Batch smoke test lama (`BATCH-SMOKE-...`) tidak diubah.

### Hasil skenario

| No | Skenario | Hasil | Tx hash / bukti |
|---|---|---|---|
| 1 | Manufacturer issue → ship → Distributor receive | Lulus | `UI-TEST-001`. Issue: `0xf16115bbc9721989d4b612f11adfe8ac5da637a2a77cd80017dd06a5dd022e12` (blok 30284). Ship ke Distributor: `0xb3c54eb62f3cdb66083fc66764d9ca03afb2a9ac98191faa7c7e9168a4a73deb` (blok 30353). Receive 100 tanpa dokumen (hash 0): `0xef85e90215ec261f93638492838612887561635c62e16ca9844eb02a79eb1e53` (blok 30454). |
| 2 | Distributor ship langsung ke Pharmacy | Lulus | `UI-TEST-001`: `0x19d1b3ef4aefeef5c36f794dda8a4401f6d823eeb8410c53e17fd605343bd9da` (blok 30544), status menjadi Dalam pengiriman ke Apotek. |
| 3 | Jalur Distributor → Warehouse → Pharmacy | Lulus | `UI-TEST-002` (50 unit). Issue `0xba398768c1ad64545073008cd0a6d1bdda5f65c1f3d02ebc2ff481d78fc7bd63` (31733); ship ke Distributor `0xea3a6bd12f03f6235ab6ace16b6d6523bd010ddbf3fa9555e5204ada352170ce` (31762); receive Distributor `0xb82c8e11d9f345817cd5e81f153b3b2c1b0663b311200d9d5e1cd4700281f2fb` (31872); ship ke Warehouse `0xe779999de8aa34dc6f1c19adca410d2974c7bd33d354bfcab9c5d25082609666` (31886); receive Warehouse `0x61d13ed486c3bbb4b5b6765d12f2f8d327ebef3610392a8ae7b9d578e1176d38` (31907); handover ke Pharmacy `0x7f294714bee29210876f14ef7d9b068b350f49edc6acda2e1e4b6f2d928a53e9` (31920); receive Pharmacy `0x4384c7c55b942ab431d71643327151c7b54d276f56a6733830d0834970a37ce5` (31945). Akhir: Delivered, 50/50, 0 anomali, 7 aktivitas. |
| 4 | Pharmacy receive mengubah status ke Delivered | Lulus | `UI-TEST-001`: `0xede90818558ad4dd7cbc611ba57e7a630073ff24d3a93bc789285528d84f0b0f` (blok 30685) → status 4 (Delivered). Juga `UI-TEST-002` blok 31945. |
| 5 | Penerimaan kurang menghasilkan anomali otomatis | Lulus | Tx yang sama dengan no. 4: receive 95 dari 100. Event `AnomalyReported` dengan `automatic = true`, deskripsi "Selisih jumlah: dikirim 100, diterima 95". |
| 6 | Pharmacy melaporkan anomali manual | Lulus | `UI-TEST-001`: `0x4fee9b6abc00488d76141a9dafe281729b1d49625f8eea36a6f65cf9544d404a` (blok 30734), deskripsi "1 karton penyok saat diterima", bukti `0x788fabb4…b031cbc6`, `automatic = false`. |
| 7 | Role tanpa hak tulis ditolak dengan pesan jelas | Lulus (tampilan) | Akun Auditor `0x8874…3eEab`: halaman Aktivitas menampilkan "Mode baca saja – Auditor tidak memiliki izin untuk aktivitas distribusi." tanpa form. Akun Regulator `0x3881…E6FFf`: dilaporkan penguji berperilaku sama (tanpa tangkapan layar). Penolakan di level kontrak untuk role ini diuji oleh unit test (`npm test`), tidak dicoba lewat UI karena form tidak tersedia. |
| 8 | Penerima salah, transaksi ulang, dan input tidak valid ditolak | Lulus | Penerima salah: Distributor ship `UI-TEST-001` ke alamat Produsen → "Alamat penerima 0x22503D570cb7B9a094563Ac7903e8fa007f2063b tidak memiliki role yang sesuai." Transaksi ulang: issue `UI-TEST-001` lagi → 'Batch "UI-TEST-001" sudah pernah diterbitkan. Gunakan ID batch yang unik.' Keduanya ditolak saat `eth_estimateGas`, MetaMask tidak meminta tanda tangan, tidak ada tx. Input tidak valid: tanggal kedaluwarsa 31/12/2007 ditolak di UI ("Tanggal kedaluwarsa harus berada di masa depan.") sebelum MetaMask dipanggil. |
| 9 | File asli cocok dan file yang diubah tidak cocok | Lulus | Batch `UI-TEST-001`. File asli → "Hash cocok", `0xe4f5707213dd42ac969e48850515825ceca096ef306fdd43518c8af71a811968`, aktivitas Penerbitan batch. File yang satu angkanya diubah → "Tidak cocok", `0x41cfe6e8feaa65cb7c4dbd715c86c9c7e29c06a90cf037a3c8ddc584d152ce13`. Tanpa transaksi. |
| 10 | Membaca daftar/detail tanpa MetaMask | Lulus | Browser tanpa wallet: daftar batch menampilkan status, jumlah, dan pemegang; detail `BATCH-SMOKE-1796119233625` menampilkan 9 aktivitas dan 2 anomali. |

### Bug yang ditemukan dan diperbaiki selama Tahap 6–7

| Commit | Masalah | Dampak sebelum diperbaiki |
|---|---|---|
| `45ddf43` | Daftar batch menyalin hasil `getBatch` dengan spread (`...`), sehingga field bernama dari ethers v6 hilang. | Tabel batch kosong/0, dropdown batch untuk kirim/terima/serah terima/anomali selalu kosong, penerimaan gagal dengan `TypeError`. |
| `231a035` | chainId ditulis `0x7e2` (2018), seharusnya `0x7ea` (2026). Provider juga menyimpan chainId lama setelah pindah jaringan. Pesan `InvalidStatus` hanya menampilkan angka. | Tombol pindah ke jaringan PharmaTrace tidak pernah berhasil dari jaringan lain. |
| `890e685` | Kode error 4902 (jaringan belum dikenal) dibaca dari `error.code`, padahal ethers v6 menyimpannya di `error.error.code`. Pesan `could not coalesce error` diterjemahkan sebagai "ditolak kontrak". | Jaringan 2026 tidak pernah ditambahkan otomatis ke MetaMask; muncul pesan palsu "Transaksi ditolak kontrak". |

### Catatan

- **MetaMask error 4100.** Setelah jaringan 2026 ditambahkan ke situs yang izinnya dibuat saat
  MetaMask berada di jaringan lain, `eth_sendTransaction` ditolak dengan "The requested account
  and/or method has not been authorized by the user" (4100), padahal `eth_estimateGas` berhasil.
  Solusinya di MetaMask: putuskan situs `127.0.0.1:5173`, lalu hubungkan ulang dengan akun dan
  jaringan PharmaTrace Local dicentang. Ini pengaturan izin MetaMask, bukan bug kode.
- **Form ter-reset setelah pesan error.** Setiap notifikasi menggambar ulang halaman sehingga isian
  form hilang. Tidak diperbaiki karena menyangkut arsitektur render; dicatat sebagai perbaikan
  lanjutan.
- Peringatan konsol `MaxListenersExceededWarning` dan `ObjectMultiplex - orphaned data` berasal
  dari skrip ekstensi MetaMask, bukan dari aplikasi.
