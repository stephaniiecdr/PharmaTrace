# PharmaTrace Frontend

Frontend lokal untuk membaca data PharmaTrace dan mengirim transaksi melalui MetaMask.
Frontend menggunakan Vite, JavaScript, dan ethers v6; dokumen asli tetap berada di perangkat
pengguna dan hanya hash SHA-256 yang diteruskan ke kontrak.

## Menjalankan

1. Ikuti [SETUP.md](./SETUP.md) sampai jaringan Besu lokal aktif dan kontrak berhasil di-deploy.
2. Dari folder `frontend/`, jalankan:

   ```powershell
   npm install
   npm run dev
   ```

3. Buka URL lokal yang dicetak Vite, lalu sambungkan MetaMask ke chain `2026`.

Deployment menghasilkan `frontend/src/contract/PharmaTrace.json`. File ini berisi alamat,
ABI, dan metadata akun per role untuk deployment lokal; file tersebut di-ignore Git dan harus
dibuat ulang di setiap laptop. Bila file belum ada, UI menampilkan instruksi untuk menjalankan
`npm run deploy:besu`.

## Batasan keamanan dan sistem

- Pembatasan aktivitas berdasarkan role di UI hanya membantu pengalaman pengguna. Smart contract
  tetap menjadi otoritas izin dan validasi.
- Semua transaksi ditandatangani MetaMask. Frontend tidak meminta atau menyimpan private key.
- File pendukung tidak diunggah; hash dihitung di browser menggunakan Web Crypto.
- PharmaTrace tidak membuktikan keaslian fisik obat, memeriksa mutu/suhu, atau menggantikan BPOM.
