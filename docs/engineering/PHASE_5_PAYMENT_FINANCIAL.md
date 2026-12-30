# Fase 5 — Payment, Transaction & Financial Management

## Cakupan yang diimplementasikan
- Domain payment aditif di atas Fase 1–4: `Payment`, `PaymentMethod`, `PaymentSubmission`, `PaymentStatusHistory`, `Refund`, `RefundStatusHistory`, `FinancePolicy`.
- Snapshot nominal transaksi (`amountIdr`, `currency`) diambil dari server (booking/service snapshot) saat payment dibuat; client tidak boleh mengirim nominal/status/ownership.
- Booking create (`POST /api/bookings`) otomatis membuat `Payment` PENDING + history + audit dalam transaksi yang sama.
- Pembatalan booking: payment unpaid (`PENDING/REJECTED/FAILED`) dipindah ke `CANCELLED`; payment terverifikasi (`VERIFIED/PAID/PARTIALLY_REFUNDED`) dengan sisa refundable menolak cancel (`409 Pembayaran terverifikasi harus direfund penuh sebelum booking dibatalkan`); payment `REFUNDED` tidak diubah. Pengajuan pending ditolak saat cancel.
- Manual payment submission CUSTOMER (metode aktif, referensi unik per metode, bukti bila diwajibkan, idempotency key per payment). Verifikasi/reject oleh FAT dengan audit.
- Refund workflow: request (CUSTOMER owner/FAT) → approve/reject (peran dari `FinancePolicy`, fail-closed bila belum dikonfigurasi, self-approval ditolak) → process/complete (FAT). Partial/full didukung; total refund aktif tidak boleh melebihi `amountIdr`.
- Reporting agregat FAT/MANAGEMENT: gross billed, verified/paid, outstanding, rejected, refunded completed, pending refund.
- Web: workspace FAT (transaksi/verifikasi/refund/metode/kebijakan/laporan) dan MANAGEMENT (laporan agregat saja). ADMIN/SUPERADMIN hanya metadata operasional payment.
- Mobile CUSTOMER: daftar tagihan, detail, instruksi metode, submit bukti/referensi, status/verifikasi/penolakan, ajukan refund.

## Endpoint/API
- `POST /payments` (CUSTOMER, idempotent per booking) — jarang dipakai langsung karena booking create sudah membuat payment.
- `GET /payments` (CUSTOMER own; FAT full; ADMIN/SUPERADMIN metadata only, tanpa filter method/reference).
- `GET /payments/:id` (ownership/role guard).
- `POST /payments/:id/submissions` (CUSTOMER owner).
- `POST /payments/submissions/:id/verify|reject` (FAT).
- `GET/POST/PATCH /payments/methods` (read: CUSTOMER/FAT/ADMIN/SUPERADMIN; manage: FAT).
- `GET /payments/finance-policy` (FAT), `PATCH /payments/finance-policy` (FAT).
- `GET /payments/reports/summary` (FAT/MANAGEMENT).
- `POST /payments/:id/refunds` (CUSTOMER owner/FAT).
- `GET /payments/refunds`, `GET /payments/refunds/:id` (CUSTOMER own/FAT).
- `POST /payments/refunds/:id/approve|reject|process|complete` (approve/reject: configured roles; process/complete: FAT).

## Keamanan/audit
- Default-deny via `AuthGuard` + `RolesGuard` + `AccessPolicy`. CUSTOMER hanya data sendiri; FAT aksi finansial; ADMIN/SUPERADMIN tidak mendapat detail finansial sensitif; MANAGEMENT hanya agregat; FISIOTERAPIS ditolak.
- IDOR dicegah dengan cek ownership booking/payment. DTO whitelist + forbidNonWhitelisted menolak field asing (`amountIdr`/`status` dari client).
- Audit event mencatat aksi/status/ID/boolean/count tanpa reference/proof/reason nominal mentah sensitif (sanitizer diperluas: reference/proof/receipt/payout/bank/account/card/amount/refundReason/rejectionReason).
- Transaksi DB + lock `FOR UPDATE` untuk create/verify/reject/refund/cancel agar race/duplicate dibatasi.

## Gateway readiness (BLOCKED)
- `PaymentGatewayAdapter` interface + `DisabledPaymentGateway` (503 fail-closed). Tidak ada provider SDK/credential/secret/webhook publik/callback client-trusted.
- Keputusan provider/gateway, signature webhook nyata, dan aktivasi produksi tetap BLOCKED.

## Keputusan stakeholder BLOCKED (belum diputuskan)
- Tarif/harga layanan resmi dan aturan diskon/pajak.
- Metode pembayaran yang disetujui (bank/QRIS/cash/dll) dan instruksi final.
- Payment gateway/provider dan jadwal aktivasi.
- Batas waktu pembayaran/expiry.
- Biaya pembatalan/reschedule dan aturan eligibility refund/SLA.
- Matriks approver refund final (mekanisme konfigurasi tersedia, default fail-closed).
- Format bukti pembayaran dan retensi.
- Hak akses laporan finansial terperinci.

## Validasi yang dijalankan
- `pnpm --filter @ksbone/api exec prisma validate` (pass)
- `pnpm --filter @ksbone/api typecheck` (pass)
- `prisma migrate deploy` ke `ksbone_phase3_test` (pass, migration Fase 5 applied)
- `prisma db seed` (pass)
- `pnpm --filter @ksbone/api build` (pass)
- `node --test --test-concurrency=1` untuk `payment-unit`, `payment-e2e`, serta regresi `db-foundation`, `auth-e2e`, `booking-hardening-e2e`, `booking-unit`, `clinical-unit`, `booking-e2e`, `clinical-e2e` (pass; lihat laporan akhir untuk jumlah)
- `pnpm --filter @ksbone/web typecheck` (pass)
- `pnpm --filter @ksbone/mobile typecheck` (pass)

## Keterbatasan / belum production-ready
- Tidak ada integrasi gateway nyata; verifikasi manual saja.
- Finance policy/method config adalah mekanisme teknis, bukan keputusan bisnis final.
- Belum ada UI upload file bukti (hanya referensi/teks bukti).
- Tidak ada notifikasi, rekonsiliasi bank otomatis, settlement, atau pajak.
- Belum dijalankan terhadap staging/prod; DB test lokal saja.
