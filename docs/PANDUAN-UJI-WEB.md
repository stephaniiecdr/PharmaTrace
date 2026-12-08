# Panduan Uji Web PharmaTrace (dari awal sampai akhir)

Skrip uji manual untuk frontend + MetaMask di jaringan Besu lokal. Semua dokumen yang dibutuhkan
ada di [`docs/dokumen-uji/`](dokumen-uji/). Perkiraan waktu: 25–30 menit.

Cara pakai: kerjakan berurutan, centang kolom **Hasil**, lalu salin tx hash dari kartu progres
transaksi (atau dari MetaMask → Activity) ke kolom **Bukti**. Alur ini juga bisa langsung dipakai
sebagai naskah rekaman video demo.

---

## 0. Persiapan

| # | Aksi | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| 0.1 | Buka Docker Desktop, tunggu *Engine running* | Docker siap | ☐ |
| 0.2 | Di folder proyek: `npm run network:start`, tunggu ±30 detik | 5 container berjalan | ☐ |
| 0.3 | `npm run network:check` | `Ringkasan: 23/23 cek PASS` | ☐ |
| 0.4 | Pastikan `frontend/src/contract/PharmaTrace.json` ada. Jika belum: `npm run deploy:besu` | File berisi alamat kontrak | ☐ |
| 0.5 | `cd frontend`, lalu `npm install` (sekali saja) dan `npm run dev` | Vite menampilkan `http://127.0.0.1:5173` | ☐ |
| 0.6 | MetaMask: jaringan **PharmaTrace Local** (RPC `http://127.0.0.1:8545`, Chain ID `2026`, simbol `ETH`) | Jaringan tersedia | ☐ |
| 0.7 | Impor akun dari `blockchain/networkFiles/accounts.json`: `manufacturer`, `distributor`, `warehouse`, `pharmacy`, `auditor`, `regulator`. Beri nama sesuai peran. | Tiap akun bersaldo 1000 ETH | ☐ |

> Jika transaksi ditolak dengan error **4100** ("not been authorized"): di MetaMask, putuskan situs
> `127.0.0.1:5173`, lalu hubungkan ulang dengan semua akun dan jaringan PharmaTrace Local dicentang.

---

## A. Tampilan tanpa wallet (baca saja)

| # | Aksi | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| A.1 | Buka `http://127.0.0.1:5173` (Ctrl+F5) | Halaman Ringkasan: logo, ilustrasi paket berjalan antar 4 stasiun, panel Status batch, Batch terbaru | ☐ |
| A.2 | Klik menu **Batch** | Daftar batch tampil tanpa perlu MetaMask | ☐ |
| A.3 | Klik **Catat aktivitas** | Diminta menghubungkan MetaMask, tidak ada form | ☐ |

## B. Produsen: terbitkan dan kirim batch

Ganti akun MetaMask ke **Produsen**, lalu klik **Hubungkan MetaMask**.

| # | Aksi | Hasil yang diharapkan | Hasil | Bukti (tx hash) |
|---|---|---|---|---|
| B.1 | Lihat pojok kanan atas | Alamat `0x2250...` dengan label **Produsen** (titik biru) | ☐ | |
| B.2 | Catat aktivitas → tombol **Terbitkan batch** | Form ID batch, nama produk, jumlah, kedaluwarsa, dokumen. Panel kanan menjelaskan apa yang terjadi setelah transaksi | ☐ | |
| B.3 | *(uji negatif)* Isi tanggal kedaluwarsa di masa lalu, lalu klik Terbitkan | Pesan "Tanggal kedaluwarsa harus berada di masa depan.", MetaMask tidak terbuka, isian form tetap ada | ☐ | |
| B.4 | Isi `DEMO-001`, `Paracetamol 500 mg Tablet`, `1000`, `30/06/2028`, file `01-penerbitan-CoA-DEMO-001.pdf`, lalu klik Terbitkan dan setujui di MetaMask | Kartu progres: Tanda tangan → Menunggu blok final → **Tercatat di blockchain**. Terbuka detail batch dengan status **Diterbitkan** | ☐ | |
| B.5 | *(uji negatif)* Terbitkan `DEMO-001` sekali lagi (file apa saja) | Pesan 'Batch "DEMO-001" sudah pernah diterbitkan...', tidak ada transaksi | ☐ | |
| B.6 | *(uji negatif)* Tombol **Kirim batch**, pilih `DEMO-001`, ketik alamat **Gudang** secara manual sebagai penerima | Pesan "Alamat penerima ... tidak memiliki role yang sesuai." (Produsen hanya boleh mengirim ke Distributor) | ☐ | |
| B.7 | Kirim batch `DEMO-001` ke **Distributor** (pilih dari daftar), file `02-surat-jalan-produsen-ke-distributor.pdf` | Status **Dalam pengiriman**. Di Perjalanan batch, garis ke Distributor bergerak dengan label "Sedang dikirim" | ☐ | |

## C. Distributor: terima dan teruskan ke gudang

Ganti akun MetaMask ke **Distributor**. Halaman otomatis mengikuti akun baru.

| # | Aksi | Hasil yang diharapkan | Hasil | Bukti (tx hash) |
|---|---|---|---|---|
| C.1 | Catat aktivitas | Tombol **Kirim batch** dan **Konfirmasi penerimaan (1 batch)** | ☐ | |
| C.2 | Konfirmasi penerimaan → pilih `DEMO-001` | Jumlah diterima otomatis terisi `1000` | ☐ | |
| C.3 | *(uji negatif)* Ubah jumlah menjadi `1200`, lalu kirim | Pesan "Jumlah diterima tidak boleh melebihi 1.000 unit yang dikirim." | ☐ | |
| C.4 | Jumlah `1000`, file `03-berita-acara-terima-distributor.pdf`, lalu konfirmasi | Status **Diterima**. Distributor menjadi pemegang saat ini | ☐ | |
| C.5 | Kirim batch `DEMO-001` ke **Gudang**, file `04-surat-jalan-distributor-ke-gudang.pdf` | Status **Dalam pengiriman** ke Gudang | ☐ | |

## D. Gudang: terima kurang (anomali otomatis) dan serah terima

Ganti akun ke **Gudang**.

| # | Aksi | Hasil yang diharapkan | Hasil | Bukti (tx hash) |
|---|---|---|---|---|
| D.1 | Konfirmasi penerimaan `DEMO-001`, ubah jumlah menjadi **`990`**, file `05-berita-acara-terima-gudang-990.pdf` | Status **Diterima**, jumlah saat ini 990 dari 1.000. Muncul anomali **Otomatis**: "Selisih jumlah: dikirim 1000, diterima 990" | ☐ | |
| D.2 | Tombol **Serah terima ke faskes**, pilih `DEMO-001`, penerima **Apotek / Rumah Sakit**, file `06-berita-acara-serah-terima-gudang-ke-apotek.pdf` | Status **Dalam pengiriman** ke Apotek/RS | ☐ | |

## E. Apotek/RS: terima akhir dan laporkan anomali

Ganti akun ke **Apotek/RS**.

| # | Aksi | Hasil yang diharapkan | Hasil | Bukti (tx hash) |
|---|---|---|---|---|
| E.1 | *(uji negatif)* Di MetaMask, klik **Reject** saat diminta tanda tangan konfirmasi penerimaan | Pesan "Permintaan ditolak di MetaMask.", status batch tidak berubah | ☐ | |
| E.2 | Konfirmasi penerimaan `DEMO-001` jumlah `990`, file `07-berita-acara-terima-apotek.pdf` | Status **Sampai di faskes**. Perjalanan batch: keempat tahap selesai, Apotek/RS "Tujuan akhir" | ☐ | |
| E.3 | Tombol **Laporkan anomali**, `DEMO-001`, deskripsi `5 strip kemasan blister ditemukan sobek`, file `08-bukti-anomali-kemasan-rusak.pdf` | Anomali **Manual** tercatat. Detail batch: 2 anomali (1 otomatis, 1 manual) | ☐ | |

## F. Peran tanpa hak tulis

| # | Aksi | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| F.1 | Ganti akun ke **Auditor**, buka Catat aktivitas | "Mode baca saja", tanpa form | ☐ |
| F.2 | Ganti akun ke **Regulator**, buka Catat aktivitas | "Mode baca saja", tanpa form | ☐ |

## G. Verifikasi dokumen (tanpa transaksi)

| # | Aksi | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| G.1 | Verifikasi dokumen → batch `DEMO-001`, file `01-penerbitan-CoA-DEMO-001.pdf` | Ikon centang hijau **Dokumen cocok**, tercatat pada aktivitas Penerbitan batch. Hash `0xb6bbeff5...131f6764` | ☐ |
| G.2 | Batch `DEMO-001`, file `99-CoA-DEMO-001-DIUBAH.pdf` | Ikon silang merah **Dokumen tidak cocok** | ☐ |
| G.3 | Batch `DEMO-001`, file `05-berita-acara-terima-gudang-990.pdf` | **Dokumen cocok**, tercatat pada aktivitas Penerimaan | ☐ |

## H. Pemeriksaan akhir

| # | Aksi | Hasil yang diharapkan | Hasil |
|---|---|---|---|
| H.1 | Batch → `DEMO-001` → Riwayat distribusi | 8 aktivitas berurutan: Penerbitan, Pengiriman, Penerimaan, Pengiriman, Penerimaan, Serah terima, Penerimaan, Laporan anomali (anomali otomatis D.1 tampil di bagian Anomali) | ☐ |
| H.2 | Ringkasan | Total batch bertambah 1, bar status dan Batch terbaru menampilkan `DEMO-001` | ☐ |
| H.3 | Terminal: `npm run network:check` | Tetap `23/23 cek PASS` | ☐ |

---

## Hasil

| Bagian | Lulus / Gagal | Catatan |
|---|---|---|
| A. Tanpa wallet | | |
| B. Produsen | | |
| C. Distributor | | |
| D. Gudang + anomali otomatis | | |
| E. Apotek/RS + anomali manual | | |
| F. Peran baca saja | | |
| G. Verifikasi dokumen | | |
| H. Pemeriksaan akhir | | |

Tanggal uji: ____________ Penguji: ____________

Ringkasan hasil dan tx hash yang penting bisa ditambahkan ke
[`docs/evidence/tahap6-7-frontend-test.md`](evidence/tahap6-7-frontend-test.md) sebagai bukti Tahap 8.
