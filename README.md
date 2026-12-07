# AI Marketing Engine

Aplikasi Android untuk analisis dan pengelolaan pemasaran. Integrasi Shopee ditempatkan di backend agar Partner Key dan token toko tidak pernah disimpan di APK.

## Build APK
GitHub Actions menjalankan validasi dan membangun APK debug. APK tersedia sebagai artifact workflow.

## Backend Shopee Open Platform
Backend Node.js berada di folder `backend/` dan disiapkan untuk deployment melalui Render Blueprint `render.yaml`. Fitur backend: health check, pembuatan URL otorisasi toko, callback OAuth dengan state sekali pakai, penyimpanan access/refresh token terenkripsi AES-256-GCM di PostgreSQL, refresh token, daftar toko terhubung, dan pengambilan katalog produk.

Endpoint:
- `GET /health`
- `GET /api/shopee/connect` (Bearer APP_API_KEY)
- `GET /api/shopee/callback` (callback publik, diverifikasi dengan state)
- `GET /api/shopee/shops` (Bearer APP_API_KEY)
- `GET /api/shopee/products?shop_id=...&offset=0&page_size=50` (Bearer APP_API_KEY)

## Langkah aktivasi
Deploy Blueprint dari `render.yaml`, kemudian isi `SHOPEE_PARTNER_ID`, `SHOPEE_PARTNER_KEY`, dan `SHOPEE_REDIRECT_URL` sebagai environment secrets. Daftarkan URL callback HTTPS yang sama di Shopee Open Platform. Render menghasilkan `APP_API_KEY` dan `TOKEN_ENCRYPTION_KEY`; simpan keduanya sebagai secret dan jangan pernah memasukkannya ke APK/frontend.

Integrasi live belum aktif sebelum deployment, kredensial resmi, callback terdaftar, otorisasi toko, izin API, dan tes langsung berhasil. Endpoint pengelolaan iklan belum dibuat/diaktifkan; implementasinya menunggu scope dan endpoint iklan yang disetujui Shopee dan akan dibatasi oleh izin toko.

## Keamanan
Jangan mengirim Partner Key, access token, refresh token, OTP, cookie, atau password melalui chat. Jangan pernah menyimpan kredensial Shopee di APK atau frontend.
