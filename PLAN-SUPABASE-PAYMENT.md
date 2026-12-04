# Status Pembayaran dan Rilis Urbann Attier

## Status saat ini — 4 Desember 2026

- Domain `urbannattier.com` sudah aktif. Website live masih memakai versi sebelum perubahan checkout DOKU terbaru.
- Pengujian DOKU Sandbox berhasil: halaman checkout terbuka, notifikasi diterima Supabase, status pembayaran tersimpan, dan event pembelian diterima GA4.
- Pesanan uji `UA-261204-199033DD` sudah dibatalkan setelah pengujian. Catatan pembayaran tetap `paid`; jangan diproses atau dikirim.
- Perubahan checkout/admin dan fungsi `get-doku-payment-status` masih ada di salinan lokal. Website dan fungsi status baru belum di-deploy.
- Akun DOKU Production sebelumnya masih dalam peninjauan. Jangan gunakan kredensial Sandbox untuk menerima pembayaran sungguhan.

## Pekerjaan sebelum pengujian lokal lengkap

1. Selesaikan peninjauan kode checkout, dashboard admin, dan konfirmasi status setelah pelanggan kembali dari DOKU.
2. Jalankan website dari server lokal untuk memeriksa tampilan. Untuk menguji status pembayaran end-to-end tanpa menerbitkan website, fungsi status dan notifikasi harus berjalan pada lingkungan yang bisa diakses alur Sandbox.
3. Uji Sandbox dari awal, termasuk status berhasil, menunggu, dan gagal/kedaluwarsa. Pastikan pesanan uji dibatalkan sesudahnya dan tidak dikirim.

## Syarat sebelum menerima pembayaran sungguhan

1. Tunggu akun DOKU disetujui dan kanal pembayaran Production diaktifkan.
2. Ambil Production Client ID dan Secret Key dari DOKU, lalu simpan hanya di Supabase Edge Function Secrets. Atur `DOKU_ENVIRONMENT=production`; jangan memasukkan rahasia ke file frontend atau GitHub.
3. Atur Payment Notification URL Production untuk setiap kanal yang aktif. Endpoint website adalah `https://gezqgavjxonrpovcbdhe.supabase.co/functions/v1/doku-notification`.
4. Pastikan fungsi `create-doku-payment`, `doku-notification`, `get-doku-payment-status`, serta migrasi yang diperlukan tersedia pada project Supabase yang benar.
5. Setelah pengujian lokal lolos dan akun Production siap, tinjau perubahan lokal, commit/push ke GitHub, lalu terbitkan website. Perubahan checkout jangan dipublikasikan selama backend masih mengarah ke Sandbox.
6. Konfirmasi berat pengiriman dengan kebijakan ekspedisi; sistem saat ini menghitung 500 gram per potong dan tarif diverifikasi ulang di server.
7. Tinjau pembatasan penyalahgunaan endpoint pembayaran sebelum membuka pembayaran Production untuk umum.

## Email promo

- Domain `urbannattier.com` sudah aktif. Periksa status verifikasinya di Resend sebelum menggunakan alamat pengirim domain.
- Simpan `RESEND_API_KEY` dan `PROMO_FROM_EMAIL` hanya di Supabase Edge Function Secrets. Pastikan migrasi kampanye email sudah diterapkan dan fungsi `promo-email` dideploy sebelum pengiriman.
- Uji kirim ke alamat sendiri dan periksa tautan berhenti berlangganan sebelum mengirim kampanye lebih luas.

## Pengembangan lanjutan

- Pelacakan resi otomatis memerlukan dukungan API tracking dari ekspedisi.
- WhatsApp otomatis memerlukan WhatsApp Business Platform/API; tautan `wa.me` saat ini menyiapkan pesan untuk dikirim admin.

## Catatan keamanan

- DOKU Secret Key, Supabase Service Role Key, API key RajaOngkir, dan API key Resend hanya disimpan sebagai secret server. Jangan mengirimkannya di chat.
- Pesanan hanya dianggap lunas setelah notifikasi resmi diverifikasi server. Halaman kembali dari DOKU bukan bukti pembayaran.
- Pesanan uji Sandbox dapat tercatat sebagai lunas di laporan DOKU/GA4, meskipun tidak ada uang sungguhan yang diterima.
