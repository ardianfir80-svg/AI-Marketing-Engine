# AI Marketing Engine
Aplikasi Android WebView untuk analisis iklan Shopee berdasarkan data yang dimasukkan pengguna.

## Build
GitHub Actions membangun APK debug pada setiap push ke `main`. APK tersedia sebagai workflow artifact.

## Catatan
Versi ini adalah prototipe analitik lokal. Belum ada integrasi API Shopee, belum mengubah kampanye, dan tidak membelanjakan saldo iklan. Untuk integrasi langsung diperlukan API/otorisasi resmi.

## Build pipeline
Workflow menggunakan Android SDK platform-tools dan memasang Android 35 serta build-tools 35.0.0 sebelum menjalankan assembleDebug.
