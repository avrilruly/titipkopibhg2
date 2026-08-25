# Titip Kopi.BHG

Website order online Titip Kopi.BHG — pilih menu, pesan via WhatsApp, pickup di outlet.

## Struktur

- `index.html` — seluruh tampilan & logika frontend untuk customer (single file, vanilla JS, logo & data menu sudah tertanam)
- `admin.html` — halaman kontrol buka/tutup toko (akses lewat `/admin`)
- `api/index.js` — backend serverless (dipakai saat deploy di **Vercel**)
- `server.js` — backend versi server biasa (dipakai saat deploy di **Railway** / VPS)
- `vercel.json` — konfigurasi routing untuk Vercel (frontend + admin + API jadi satu project)

## Setup lokal

1. `npm install`
2. Copy `.env.example` ke `.env`
3. Isi `ADMIN_PASSWORD`
4. `npm start` (menjalankan `server.js`, lalu buka `http://localhost:3000`)

## Deploy ke Vercel (disarankan — domain `titipkopibhg.vercel.app`)

1. Push folder ini ke GitHub
2. Import project di [vercel.com](https://vercel.com), pilih repo ini
3. Set Environment Variables di Vercel dashboard:
   - `ADMIN_PASSWORD` = password untuk masuk ke halaman `/admin` (wajib diisi, kalau kosong halaman admin tidak akan bisa dipakai)
   - `STORE_OPEN` = `true` (fallback status kalau admin belum pernah klik tombol buka/tutup sama sekali)
   - `STORE_MESSAGE` = pesan opsional fallback
4. **Connect Upstash Redis** (wajib untuk fitur admin buka/tutup):
   - Buka project di Vercel dashboard, tab **Storage**, **Create Database**, pilih **Upstash**, **Redis**, ikuti wizard (gratis)
   - Vercel otomatis menambahkan `KV_REST_API_URL` & `KV_REST_API_TOKEN` ke project, tidak perlu diisi manual
5. Deploy. Karena `vercel.json` sudah mengarahkan `api/index.js` sebagai serverless function dalam **project yang sama**, tidak perlu lagi deploy backend terpisah.
6. Set domain project ke `titipkopibhg.vercel.app` di tab **Domains**.

## Halaman Admin (buka/tutup toko)

Akses di `https://titipkopibhg.vercel.app/admin`

- Masukkan `ADMIN_PASSWORD` yang sudah di-set di Environment Variables
- Klik **Buka Toko** / **Tutup Toko** — perubahan langsung berlaku ke semua pengunjung web (real-time, tersimpan di Redis)
- Toko tidak punya jam tutup otomatis — status sepenuhnya dikontrol manual dari sini. Kalau admin belum pernah klik tombol sama sekali, web mengikuti fallback `STORE_OPEN` di Environment Variables (default: buka)
- Bisa isi pesan custom (misal "Lagi maintenance, balik jam 14.00") yang akan tampil ke customer baik saat toko buka maupun tutup
- Saat toko ditutup manual, form order di web tetap bisa diisi & dikirim — hanya muncul warning bar di atas bahwa toko sedang tutup

## Deploy ke Railway (alternatif, pakai `server.js`)

1. Push ke GitHub
2. Railway auto-detect Node.js
3. Set environment variables di Railway dashboard (sama seperti di atas, termasuk `ADMIN_PASSWORD`)
4. Untuk fitur admin, Railway juga butuh koneksi ke Upstash Redis (bisa pakai Upstash langsung dari [upstash.com](https://upstash.com), tidak harus lewat Vercel Marketplace) — isi `KV_REST_API_URL` & `KV_REST_API_TOKEN` manual di Railway env vars

## Mengubah data menu / harga

Cari blok `MENU DATA` di dalam `index.html` (di tag `<script>` pertama, dekat akhir file). Setiap menu adalah satu baris objek, contoh:

```js
{ id:1, cat:"Kopi", name:'OG Aren Speculoos Latte', img:PLACEHOLDER, origPrice:21000, salePrice:15000, origPriceL:28000, salePriceL:19000 },
```

- `cat` — salah satu dari: `"Kopi"`, `"Frappe"`, `"Non-Kopi"`, `"Food"`
- `origPrice` / `salePrice` — harga coret & harga jual untuk ukuran Reguler
- `origPriceL` / `salePriceL` — harga untuk ukuran Large (hapus kedua field ini kalau menu tidak ada Large)
- `noLarge: true` — alternatif untuk menandai menu tanpa pilihan Large
- `isSoldOut: true` — tandai kalau menu sedang habis (kartu menu jadi abu-abu, tidak bisa diklik)
- `img` — ganti `PLACEHOLDER` dengan URL foto asli menu kalau sudah ada

## Mengganti foto menu

Saat ini semua menu memakai 1 foto placeholder yang sama (`PLACEHOLDER`). Untuk mengganti foto per menu, ubah nilai `img:` pada baris menu terkait menjadi URL foto (disarankan upload ke layanan image hosting seperti ibb.co lalu salin direct link-nya).

## Mengganti nomor WhatsApp / Instagram

Cari blok `STORE_CONFIG` di dalam `index.html`:

```js
const STORE_CONFIG = {
  waNumber: "6289700072046",
  igUsername: "titipkopi.bhg",
  igUrl: "https://instagram.com/titipkopi.bhg",
  brandName: "Titip Kopi.BHG",
};
```

## Format pesan WhatsApp

```
FORMAT ORDER @TITIPKOPI.BHG
Nama: [nama customer]
Lokasi Outlet: Titip Kopi.BHG
Jam Pick-Up: [waktu] [WIB/WITA/WIT]
Menu (sertakan note R/L):
1. [qty]x [nama menu] (R/L) - catatan: [catatan kalau ada]
...

Total: Rp [total]

Mohon konfirmasi pesanan saya. Terima kasih!
```
