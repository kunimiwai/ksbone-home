# KSBONE Home — Specification Pack

**Versi:** 1.0 (Draft untuk review dan persetujuan)  
**Tanggal:** 29 Desember 2026  
**Pemilik produk:** KS Bone Wellness / Abunesia Group  
**Platform:** Mobile Application + Web Back-office  
**Wilayah pilot yang diusulkan:** Palembang

## Tujuan paket

Paket ini menjadi baseline diskusi lintas divisi dan acuan awal implementasi KSBONE Home. Dokumen memisahkan:
- keputusan yang sudah diarahkan oleh manajemen;
- rancangan teknis yang direkomendasikan;
- asumsi yang masih perlu disetujui;
- persyaratan klinis/legal yang tidak boleh diputuskan oleh tim IT sendiri.

## Keputusan platform

- **Satu aplikasi mobile React Native + Expo** untuk CUSTOMER dan FISIOTERAPIS; navigasi dan hak akses mengikuti role.
- **Satu aplikasi web Next.js** untuk ADMIN, FAT, MANAGEMENT, dan SUPERADMIN.
- **Satu backend NestJS** sebagai sumber kebenaran business logic dan otorisasi.
- **PostgreSQL** sebagai database relasional; Neon merupakan kandidat managed database, bukan keputusan kontraktual final.
- Codebase mobile, web, dan API terpisah di dalam satu monorepo.
- KSBONE mempunyai database, kredensial, storage, dan batas data sendiri. Integrasi/infrastruktur Senzu hanya boleh digunakan setelah evaluasi isolasi dan persetujuan.

## Isi paket

| Dokumen | Isi |
|---|---|
| `docs/PRD.md` | Tujuan, pengguna, scope, kebutuhan fungsional dan nonfungsional |
| `docs/ARCHITECTURE.md` | Arsitektur aplikasi, teknologi, deployment, integrasi |
| `docs/DATABASE_DESIGN.md` | Domain, entitas, relasi, aturan integritas |
| `docs/RBAC_MATRIX.md` | Role, permission, batas akses |
| `docs/API_SPECIFICATION.md` | Konvensi REST API dan endpoint awal |
| `docs/SECURITY_POLICY.md` | Keamanan, privasi, audit, klinis dan pembayaran |
| `docs/WORKFLOWS.md` | Customer, therapist, admin, FAT, dan exception flow |
| `docs/BRAND_GUIDELINES.md` | Identitas visual dari design system terlampir |
| `docs/BUSINESS_MODEL_PRICING.md` | Model pendapatan, harga simulasi, paket dan aturan |
| `docs/MARKETING_LAUNCH_PLAN.md` | Riset, positioning, akuisisi, pilot dan metrik |
| `docs/IMPLEMENTATION_ROADMAP.md` | Tahapan implementasi, pembagian PIC, acceptance gate |
| `docs/ACCEPTANCE_CRITERIA.md` | Definition of Done dan skenario penerimaan |
| `docs/OPEN_DECISIONS.md` | Daftar keputusan yang memerlukan persetujuan |
| `docs/REPOSITORY_STRUCTURE.md` | Struktur monorepo dan aturan engineering |
| `design-reference/ks_bone_wellness_design_system.md` | Design system sumber, disalin tanpa perubahan substantif |

## Status dan batas dokumen

Dokumen ini **bukan** persetujuan legal, clinical protocol, tarif final, anggaran final, atau pernyataan bahwa sistem sudah dibangun/siap produksi. Semua nilai harga, target performa, layanan, integrasi, dan timeline yang belum disahkan ditandai sebagai usulan/asumsi.

## Urutan kerja yang disarankan

1. Management mengesahkan keputusan bisnis dan anggaran.
2. Penanggung jawab klinis mengesahkan skrining, asesmen, SOAP, rujukan, dan latihan.
3. FAT mengesahkan alur pembayaran, refund, pengakuan pendapatan, pajak, dan Accurate.
4. IT mengunci kontrak API, model data, RBAC, threat model, dan deployment.
5. Marketing menguji positioning, persona, pesan, dan kanal akuisisi.
6. Baru setelah itu development MVP dimulai dengan acceptance criteria yang terukur.
