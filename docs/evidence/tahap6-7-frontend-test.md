# Bukti Tahap 6–7 Frontend

## Status saat ini

Pemeriksaan `npm run build` berhasil, `npm audit` melaporkan 0 kerentanan, helper SHA-256
menghasilkan hash yang benar untuk input uji `abc`, dan smoke test browser menampilkan instruksi
deployment ketika `PharmaTrace.json` tidak ada. Skenario integrasi transaksi MetaMask belum
dijalankan: deployment lokal `PharmaTrace.json` dan data jaringan
(`blockchain/networkFiles/node-info.json`) belum tersedia pada workspace saat implementasi.
Jangan menafsirkan daftar di bawah sebagai pengujian yang sudah lulus.

## Skenario integrasi yang menunggu jaringan

| Skenario | Hasil | Tx hash / bukti |
|---|---|---|
| Manufacturer issue → ship → Distributor receive | Belum dijalankan | — |
| Distributor ship langsung ke Pharmacy | Belum dijalankan | — |
| Jalur Distributor → Warehouse → Pharmacy | Belum dijalankan | — |
| Pharmacy receive mengubah status ke Delivered | Belum dijalankan | — |
| Penerimaan kurang menghasilkan anomali otomatis | Belum dijalankan | — |
| Pharmacy melaporkan anomali manual | Belum dijalankan | — |
| Role tanpa hak tulis ditolak dengan pesan jelas | Belum dijalankan | — |
| Penerima salah, transaksi ulang, dan input tidak valid ditolak | Belum dijalankan | — |
| File asli cocok dan file yang diubah tidak cocok | Belum dijalankan | — |
| Membaca daftar/detail tanpa MetaMask | Belum dijalankan | — |
