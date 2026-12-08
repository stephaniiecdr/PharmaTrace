# Dokumen Uji PharmaTrace

Dokumen PDF **fiktif** untuk menguji dan mendemokan alur PharmaTrace lewat frontend + MetaMask.
Nama perusahaan dan datanya karangan. Yang dicatat di blockchain hanya **hash SHA-256** file,
filenya sendiri tidak diunggah ke mana pun.

## Skenario: batch `DEMO-001` (Produsen → Distributor → Gudang → Apotek/RS)

Isi form di halaman **Catat aktivitas** dengan akun MetaMask sesuai peran:

| # | Akun MetaMask | Aktivitas | Isian | File yang dilampirkan |
|---|---|---|---|---|
| 1 | Produsen (`manufacturer`) | Terbitkan batch | ID `DEMO-001`, produk `Paracetamol 500 mg Tablet`, jumlah `1000`, kedaluwarsa `30/06/2028` | `01-penerbitan-CoA-DEMO-001.pdf` |
| 2 | Produsen | Kirim batch | Penerima: Distributor | `02-surat-jalan-produsen-ke-distributor.pdf` |
| 3 | Distributor (`distributor`) | Konfirmasi penerimaan | Jumlah `1000` | `03-berita-acara-terima-distributor.pdf` (opsional) |
| 4 | Distributor | Kirim batch | Penerima: Gudang | `04-surat-jalan-distributor-ke-gudang.pdf` |
| 5 | Gudang (`warehouse`) | Konfirmasi penerimaan | Jumlah **`990`**, sehingga muncul **anomali otomatis** (selisih 10) | `05-berita-acara-terima-gudang-990.pdf` (opsional) |
| 6 | Gudang | Serah terima ke faskes | Penerima: Apotek / Rumah Sakit | `06-berita-acara-serah-terima-gudang-ke-apotek.pdf` |
| 7 | Apotek/RS (`pharmacy`) | Konfirmasi penerimaan | Jumlah `990`, status menjadi **Sampai di faskes** | `07-berita-acara-terima-apotek.pdf` (opsional) |
| 8 | Apotek/RS | Laporkan anomali | Deskripsi: `5 strip kemasan blister ditemukan sobek` | `08-bukti-anomali-kemasan-rusak.pdf` (opsional) |

Setelah langkah 8, buka **Batch → DEMO-001** untuk melihat perjalanan batch, riwayat 8 aktivitas,
dan 2 anomali (1 otomatis, 1 manual).

## Uji verifikasi dokumen (halaman Verifikasi dokumen, tanpa MetaMask)

| File | Batch | Hasil yang diharapkan |
|---|---|---|
| `01-penerbitan-CoA-DEMO-001.pdf` | `DEMO-001` | **Dokumen cocok** (tercatat pada aktivitas Penerbitan batch) |
| `99-CoA-DEMO-001-DIUBAH.pdf` | `DEMO-001` | **Dokumen tidak cocok**. Isinya sama dengan CoA asli, hanya jumlahnya diubah dari 1.000 menjadi 1.500 unit |

## Uji penolakan (opsional)

- Akun Distributor mencoba **Konfirmasi penerimaan** sebelum Produsen mengirim: batch tidak muncul di pilihan, dan kontrak menolak transaksi.
- Akun Regulator atau Auditor membuka **Catat aktivitas**: tampil mode baca saja.
- Konfirmasi penerimaan dengan jumlah lebih besar dari yang dikirim: ditolak oleh form dan kontrak.

## Catatan

- ID batch harus unik. Jika `DEMO-001` sudah pernah dipakai di jaringan kamu, gunakan `DEMO-002` dan seterusnya.
  File yang sama boleh dipakai lagi untuk batch lain.
- Hash SHA-256 file (untuk dicocokkan dengan riwayat di detail batch):

| File | SHA-256 |
|---|---|
| `01-penerbitan-CoA-DEMO-001.pdf` | `b6bbeff5e89a213fa7c0da9fd9e2adf0c625fddcad99240706d51781131f6764` |
| `02-surat-jalan-produsen-ke-distributor.pdf` | `da26821256b655181b8bef84c625cc40766d0894d4561dc894fec35214565061` |
| `03-berita-acara-terima-distributor.pdf` | `bbbb108f4fc9d6551f91cf0f97f40b1d87c2786e6265300e3553760e7895a925` |
| `04-surat-jalan-distributor-ke-gudang.pdf` | `371fbf1b1398d15ae9a0a7d77801a665167bf930ae395b34c789ee5e016cb235` |
| `05-berita-acara-terima-gudang-990.pdf` | `4f84fabee70a2b35fcff5d35fda4cbcaad33c1799e6b9511df187036ecaa1af2` |
| `06-berita-acara-serah-terima-gudang-ke-apotek.pdf` | `e27ae389d2f76350f64f268e591c181e5683f9a4cdfd7f44952f2e3e10c3bc8e` |
| `07-berita-acara-terima-apotek.pdf` | `03ed702f126fcff16e10b0ccfad0291c8ed37bc6d190422f7d45a54d73b7a5e2` |
| `08-bukti-anomali-kemasan-rusak.pdf` | `0c79c47a63c925b19f94c0d98d78a6ff586e025a4f9405aa6db9dc6cc275aefa` |
| `99-CoA-DEMO-001-DIUBAH.pdf` | `c0e5baab8fcc329308a8c05841ff84472774de9f2eeb3a6e03e265e2b42d9dd8` |
