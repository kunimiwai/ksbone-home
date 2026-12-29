# Phase 2 — Identity, Authentication, Session & Server-Side RBAC

Status: **foundation pengembangan lokal/CI saja — BELUM production-ready**. Lihat juga `IMPLEMENTATION_STATUS.md` dan `06-SECURITY-PRIVACY.md`.

## 1. Ringkasan & Batasan

Phase 2 mengimplementasikan identitas, autentikasi berbasis sesi persisten + JWT access token, rotasi refresh token dengan deteksi penyalahgunaan ulang (reuse detection), manajemen sesi perangkat, RBAC 6 role di sisi server, otorisasi tingkat objek (`AccessPolicy`), audit keamanan, serta rate limiting pada endpoint autentikasi di API NestJS (`apps/api`).

Batasan wajib:

- **BELUM production-ready.** Kontrol minimum produksi pada `06-SECURITY-PRIVACY.md` belum lengkap (lihat Bagian 9 — banyak item masih `BLOCKED`/`PARTIAL`).
- **Dilarang keras menggunakan data pasien/klinis asli.** Gunakan hanya PostgreSQL lokal terisolasi atau database layanan CI dengan data sintetis (`SYNTHETIC` / email `@example.test`).
- Pengujian otomatis sengaja menolak koneksi ke host database non-lokal: hanya `localhost`, `127.0.0.1`, atau `::1` yang dijalankan; selain itu suite database dilewati (`skip`).

### Hubungan dengan snapshot `reference/phase-2-identity`

Snapshot di `reference/phase-2-identity` **tidak disalin mentah** ke `apps/api` (sesuai instruksi `reference/phase-2-identity/README.md` dan aturan Phase 1). Alasan dan perbedaan utama:

| Aspek                                                | Snapshot referensi (`reference/phase-2-identity`)         | Implementasi aktif (`apps/api/src`)                                                                                                               |
| ---------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Penyimpanan refresh token di `AuthSession.tokenHash` | Menyimpan `tokenId` (bukan hash kriptografis dari token)  | Menyimpan **SHA-256 hex** dari refresh token opaque acak 256-bit (32 byte `base64url`); token mentah tidak pernah disimpan                        |
| Rotasi refresh token & reuse detection               | Tidak ada                                                 | Ada: rotasi setiap `/auth/refresh`, `previousTokenHash`, atomic CAS `updateMany`, pencabutan sesi saat token lama dipakai ulang                   |
| Cakupan guard                                        | Guard domain tidak dipasang global maupun pada controller | `AuthGuard` lalu `RolesGuard` didaftarkan global via `APP_GUARD`; default-deny dengan `@Public()` eksplisit hanya pada 4 endpoint                 |
| Otorisasi objek & anti-escalation                    | Tidak ada                                                 | `AccessPolicy` (`assertOwnership`, `assertBookingRead`, `assertBookingCancel`, `assertUserAdminAccess`) di service + audit `ACCESS_DENIED`        |
| Throttling / brute force                             | Tidak ada                                                 | `RateLimitGuard` in-memory per IP per endpoint pada `login` (10/menit), `register` (5/menit), `refresh` (20/menit) dengan header `Retry-After`    |
| Registrasi & login                                   | Terbuka enumerasi / tanpa pembatasan yang konsisten       | Respon registrasi 201 generik identik (non-enumerasi), error login 401 identik + dummy Argon2id verify saat email tidak ada                       |
| Sanitasi audit                                       | Tidak ada                                                 | `AuditService` menyaring key sensitif (`pass`, `token`, `secret`, `authorization`, `cookie`, `hash`) secara rekursif sebelum menulis `AuditEvent` |
| Pengujian                                            | Tidak ada test                                            | Suite unit, E2E HTTP, dan rate-limit/CORS di `apps/api/test/`                                                                                     |

---

## 2. Daftar Endpoint Autentikasi, Pengguna & Booking

Prefix global saat ini adalah **`/api`** (melalui `app.setGlobalPrefix('api')` di `configureApp`). Catatan kontrak: `docs/specification/04-API-CONTRACT.md` menyebut rencana `/api/v1`, tetapi versi prefix tersebut **belum diaktifkan** (health scaffold & Phase 1 tetap memakai `/api`).

Hanya **4 endpoint** yang bersifat publik (`@Public()`):

1. `GET /api/health` — liveness/health check operasional tanpa data sensitif.
2. `POST /api/auth/register` — titik masuk pembuatan akun baru oleh calon pengguna.
3. `POST /api/auth/login` — titik masuk pertukaran kredensial menjadi token; tanpa token awal pengguna tidak mungkin lolos `AuthGuard`.
4. `POST /api/auth/refresh` — klien memperoleh pasangan token baru saat access token sudah kedaluwarsa; keamanan ditegakkan di service lewat hash refresh token, status sesi, `expiresAt`, dan status user di DB (bukan oleh access token).

Semua endpoint lain di aplikasi wajib melewati `AuthGuard` **dan** memiliki metadata `@Roles(...)` non-kosong yang diperiksa `RolesGuard` (bila metadata hilang → default deny `403`).

### 2.1 Health, Autentikasi & Sesi (`/api/...`)

| Method & Path                   | Akses / Role                                                                    | DTO / Parameter                                                                                 | Status sukses | Status error                                                                                     | Ringkasan respons sukses                                                                                                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/health`               | Public                                                                          | —                                                                                               | `200`         | —                                                                                                | `{ status: 'ok', service: 'ksbone-home-api', stage: 'foundation' }`                                                                                                            |
| `POST /api/auth/register`       | Public (rate limit 5/menit/IP)                                                  | `RegisterDto`: `email` (`IsEmail`, maks 254), `password` (10–128 char), `fullName` (2–100 char) | `201`         | `400` (DTO / field ekstra), `429`                                                                | `{ message: 'Jika email belum terdaftar, akun telah dibuat dan dapat digunakan untuk login.' }` — **identik** untuk email baru & duplikat; tidak mengembalikan token           |
| `POST /api/auth/login`          | Public (rate limit 10/menit/IP)                                                 | `LoginDto`: `email`, `password` (1–128 char)                                                    | `200`         | `400`, `401` (generik), `429`                                                                    | `{ accessToken, refreshToken, tokenType: 'Bearer', expiresIn: 900, user: { id, email, fullName, role } }` (tanpa `passwordHash`)                                               |
| `POST /api/auth/refresh`        | Public (rate limit 20/menit/IP)                                                 | `RefreshTokenDto`: `refreshToken` (20–200 char)                                                 | `200`         | `400` (token <20 char / kosong), `401` (`Sesi tidak valid atau kedaluwarsa`), `429`              | Pasangan token baru: `{ accessToken, refreshToken (baru), tokenType: 'Bearer', expiresIn: 900, user: {...} }`                                                                  |
| `POST /api/auth/logout`         | 6 role (`CUSTOMER`, `FISIOTERAPIS`, `ADMIN`, `FAT`, `MANAGEMENT`, `SUPERADMIN`) | — (memakai `sessionId` dari JWT caller)                                                         | `200`         | `401`                                                                                            | `{ success: true }` — hanya mencabut sesi aktif saat ini                                                                                                                       |
| `POST /api/auth/logout-all`     | 6 role                                                                          | —                                                                                               | `200`         | `401`                                                                                            | `{ success: true, revokedCount: number }` — mencabut seluruh sesi aktif milik caller                                                                                           |
| `GET /api/auth/me`              | 6 role                                                                          | —                                                                                               | `200`         | `401`                                                                                            | `{ id, email, phone, fullName, role, status, createdAt, updatedAt }` — tanpa `passwordHash`                                                                                    |
| `GET /api/auth/sessions`        | 6 role                                                                          | —                                                                                               | `200`         | `401`                                                                                            | Array `{ id, userAgent, createdAt, lastUsedAt, expiresAt, revokedAt, current }` milik caller saja (maks 50 terbaru, `current: true` hanya untuk sesi caller); tanpa hash token |
| `DELETE /api/auth/sessions/:id` | 6 role — **hanya pemilik sesi**                                                 | `:id` UUID (`ParseUUIDPipe`)                                                                    | `200`         | `400` (bukan UUID), `401`, `403` (`Akses ditolak` bila milik orang lain), `404` (UUID tidak ada) | `{ success: true }`; audit `AUTH_SESSION_REVOKE`                                                                                                                               |

### 2.2 Administrasi Pengguna (`/api/users/...`)

| Method & Path                 | Akses / Role                                                 | DTO                                                                                | Status sukses | Status error                                                                                                                                         | Ringkasan respons sukses & efek samping                                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PATCH /api/users/:id/role`   | `ADMIN`, `SUPERADMIN` + `AccessPolicy.assertUserAdminAccess` | `UpdateRoleDto` `{ role: UserRole }`                                               | `200`         | `400` (enum tidak valid / `:id` bukan UUID), `401`, `403` (non-admin, self-change, `ADMIN` menyentuh/memberi `SUPERADMIN`), `404` (target tidak ada) | Objek user aman (tanpa `passwordHash`) dengan `role` baru; **mencabut seluruh sesi aktif target**; audit `USER_ROLE_CHANGED` — semuanya dalam **satu transaksi DB atomik** |
| `PATCH /api/users/:id/status` | `ADMIN`, `SUPERADMIN` + `AccessPolicy.assertUserAdminAccess` | `UpdateStatusDto` `{ status: 'PENDING' \| 'ACTIVE' \| 'SUSPENDED' \| 'DISABLED' }` | `200`         | `400`, `401`, `403` (non-admin, self-change, `ADMIN` mengubah status `SUPERADMIN`), `404`                                                            | Objek user aman; bila status baru **bukan** `ACTIVE`, **mencabut seluruh sesi aktif target**; audit `USER_STATUS_CHANGED` — semuanya dalam **satu transaksi DB atomik**    |

Catatan perilaku status & transaksi:

- `changeRole` dan `changeStatus` menjalankan pembacaan target, `AccessPolicy.assertUserAdminAccess`, `user.update`, pencabutan sesi (untuk `changeRole` selalu; untuk `changeStatus` hanya bila status baru **bukan** `ACTIVE`), dan penulisan audit (`AuditService.record(entry, tx)` menggunakan `Prisma.TransactionClient` yang sama) di dalam satu `db.$transaction`. Kegagalan apa pun di dalam transaksi me-rollback seluruh perubahan — tidak ada role/status berubah tanpa sesi dicabut, tidak ada pencabutan sesi tanpa perubahan status, dan tidak ada baris audit `USER_ROLE_CHANGED`/`USER_STATUS_CHANGED` untuk perubahan yang batal. Metadata `fromRole`/`fromStatus` dibaca dari baris target di dalam transaksi yang sama.
- Mengubah status menjadi `SUSPENDED` / `DISABLED` / `PENDING` langsung memblokir access token lama (sesi dicabut **dan** `AuthGuard` mengecek `status === 'ACTIVE'`), menolak refresh token lama, dan menolak login baru dengan `401` generik.
- Mengembalikan status ke `ACTIVE` mengizinkan **login baru**; sesi lama yang sudah dicabut tetap tidak berlaku.

### 2.3 Booking (`/api/bookings`) — Perubahan Akses Phase 2

| Method & Path                   | Akses / Role                                                                                                     | DTO / Parameter                                                                                                                         | Status sukses | Status error                                                                                                                                      | Ringkasan respons                                                                                            |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `POST /api/bookings`            | `CUSTOMER` saja                                                                                                  | `CreateBookingDto`: `serviceId` (UUID layanan aktif), `scheduledAt` (`IsDateString`), `address` (8–300 char), `notes?` (maks 1000 char) | `201`         | `400` (DTO / field ekstra seperti `priceSnapshotIdr`, `customerId`, `role`), `401`, `403` (non-`CUSTOMER`), `404` (layanan tidak ada/tidak aktif) | Booking dengan `customerId` = caller, `priceSnapshotIdr` = `service.priceIdr` dari DB, `status: 'REQUESTED'` |
| `GET /api/bookings`             | `CUSTOMER` (`customerId` sendiri), `FISIOTERAPIS` (`therapistId` sendiri / assigned saja), `ADMIN`, `SUPERADMIN` | —                                                                                                                                       | `200`         | `401`, `403` (`FAT`, `MANAGEMENT`)                                                                                                                | Array Booking (maks 100 baris, urut `scheduledAt` desc; cursor pagination belum diimplementasikan)           |
| `GET /api/bookings/:id`         | `CUSTOMER` pemilik, `FISIOTERAPIS` assigned, `ADMIN`, `SUPERADMIN`                                               | `:id` UUID                                                                                                                              | `200`         | `400` (non-UUID), `401`, `403` (non-pemilik / terapis tidak assigned / `FAT` / `MANAGEMENT`), `404`                                               | Objek Booking                                                                                                |
| `POST /api/bookings/:id/cancel` | `CUSTOMER` pemilik, `ADMIN`, `SUPERADMIN`; status harus `REQUESTED`, `CONFIRMED`, atau `ASSIGNED`                | `:id` UUID                                                                                                                              | `200`         | `400`, `401`, `403` (non-pemilik, `FISIOTERAPIS`/`FAT`/`MANAGEMENT`, status `IN_PROGRESS`/`COMPLETED`/`CANCELLED`), `404`                         | Booking dengan `status: 'CANCELLED'` (tidak dihapus dari DB)                                                 |

**Mengapa `FAT` dan `MANAGEMENT` kini mendapat `403` pada `/api/bookings` mentah:**

`GET /api/bookings` dan `GET /api/bookings/:id` mengembalikan record booking lengkap yang memuat **alamat kunjungan, catatan, waktu, dan relasi ke customer** — informasi yang dapat mengidentifikasi pasien secara tidak langsung maupun langsung. Sesuai `03-RBAC-ACCESS-MATRIX.md` dan ADR-004 (`ARCHITECTURE_DECISIONS.md`):

- `FAT` seharusnya hanya menerima **`Payment ref only`** (referensi pembayaran/tagihan minimum untuk rekonsiliasi), bukan daftar booking mentah.
- `MANAGEMENT` seharusnya hanya menerima **`Aggregate`** (agregat ter-deidentifikasi).

Karena endpoint khusus payment-ref-only untuk FAT dan agregat terdeidentifikasi untuk MANAGEMENT **belum dibangun**, akses mereka ke data booking mentah **sengaja ditolak (`403` + audit `ACCESS_DENIED`)** — prinsip _fail-closed_ daripada membocorkan data pribadi. Sebelum Phase 2, scaffold `bookings.controller.ts` belum memiliki penegakan role/objek; kini seluruh endpoint booking terlindungi.

---

## 3. Matriks Akses 6 Role (Server-Side)

Legenda:

- **Own**: hanya milik sendiri (akun, sesi, booking milik customer sendiri).
- **Assigned**: hanya booking yang ditugaskan ke fisioterapis tersebut (`therapistId === user.id`).
- **Ops**: akses operasional admin atas objek pengguna lain, dengan batas `AccessPolicy` (bukan diri sendiri, bukan menyentuh/memberi `SUPERADMIN` untuk `ADMIN`).
- **Privileged**: akses istimewa `SUPERADMIN` sesuai kebijakan (tetap tidak boleh mengubah role/status dirinya sendiri).
- **Ditolak (403)**: ditolak di server dengan `403` dan dicatat sebagai audit `ACCESS_DENIED`.

| Endpoint aktual             | `CUSTOMER`               | `FISIOTERAPIS`                  | `ADMIN`                                                                   | `FAT`         | `MANAGEMENT`  | `SUPERADMIN`                                                                             |
| --------------------------- | ------------------------ | ------------------------------- | ------------------------------------------------------------------------- | ------------- | ------------- | ---------------------------------------------------------------------------------------- |
| `GET /auth/me`              | Own                      | Own                             | Own                                                                       | Own           | Own           | Own                                                                                      |
| `POST /auth/logout`         | Own                      | Own                             | Own                                                                       | Own           | Own           | Own                                                                                      |
| `POST /auth/logout-all`     | Own                      | Own                             | Own                                                                       | Own           | Own           | Own                                                                                      |
| `GET /auth/sessions`        | Own                      | Own                             | Own                                                                       | Own           | Own           | Own                                                                                      |
| `DELETE /auth/sessions/:id` | Own                      | Own                             | Own                                                                       | Own           | Own           | Own                                                                                      |
| `PATCH /users/:id/role`     | Ditolak (403)            | Ditolak (403)                   | Ops (non-diri, non-`SUPERADMIN` target, tidak dapat memberi `SUPERADMIN`) | Ditolak (403) | Ditolak (403) | Privileged (non-diri termasuk dapat memberi `SUPERADMIN`; ubah diri sendiri Ditolak 403) |
| `PATCH /users/:id/status`   | Ditolak (403)            | Ditolak (403)                   | Ops (non-diri, non-target `SUPERADMIN`)                                   | Ditolak (403) | Ditolak (403) | Privileged (non-diri; ubah status diri sendiri Ditolak 403)                              |
| `POST /bookings`            | Own                      | Ditolak (403)                   | Ditolak (403)                                                             | Ditolak (403) | Ditolak (403) | Ditolak (403)                                                                            |
| `GET /bookings`             | Own                      | Assigned                        | Ops                                                                       | Ditolak (403) | Ditolak (403) | Privileged (semua)                                                                       |
| `GET /bookings/:id`         | Own (bukan milik → 403)  | Assigned (tidak assigned → 403) | Ops                                                                       | Ditolak (403) | Ditolak (403) | Privileged                                                                               |
| `POST /bookings/:id/cancel` | Own (status cancellable) | Ditolak (403)                   | Ops                                                                       | Ditolak (403) | Ditolak (403) | Privileged                                                                               |

### Bagaimana pengecekan ditegakkan di server

Pengecekan **tidak bergantung pada UI frontend** (menyembunyikan tombol bukan otorisasi — sesuai `03-RBAC-ACCESS-MATRIX.md`):

1. **`AuthGuard` global** (`APP_GUARD`, urutan pertama, terdaftar di `AuthModule`): memverifikasi JWT (signature, `iss`, `aud`, `exp`), memeriksa keberadaan sesi aktif di PostgreSQL (`revokedAt IS NULL`, `expiresAt > now`), memeriksa `user.status === 'ACTIVE'`, lalu mengisi `req.user = { id, role, sessionId }` dari **baris user terbaru di DB**.
2. **`RolesGuard` global** (`APP_GUARD`, urutan kedua): melewati rute `@Public()`; untuk rute lain mewajibkan metadata `@Roles(...)` non-kosong (default-deny `MISSING_ROLE_POLICY` bila hilang) dan kecocokan `user.role` dari DB terhadap daftar role.
3. **`AccessPolicy` + pengecekan di service (object-level)**: memeriksa kepemilikan (`customerId`), penugasan (`therapistId`), status booking yang boleh dibatalkan, kepemilikan sesi, serta aturan anti-eskalasi admin terhadap target spesifik (`SELF_*`, `PRIVILEGE_ESCALATION`).

### Selisih dengan `03-RBAC-ACCESS-MATRIX.md`

| Area di matriks spesifikasi                                               | Matriks spesifikasi                                                         | Status implementasi Phase 2                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Customer booking — `FAT` = `Payment ref only`                             | FAT melihat referensi pembayaran saja                                       | **`PARTIAL/BLOCKED`** — endpoint view payment-ref-only belum ada; akses ke `/bookings` mentah **ditolak 403** (fail-closed)                                                                                                                                       |
| Customer booking — `MANAGEMENT` = `Aggregate`                             | MANAGEMENT melihat agregat ter-deidentifikasi                               | **`PARTIAL/BLOCKED`** — endpoint agregat belum ada; akses ke `/bookings` mentah **ditolak 403** (fail-closed)                                                                                                                                                     |
| Own identity/profile — `FAT`/`MANAGEMENT` = `—` pada kolom matriks domain | Interpretasi sel untuk domain data operasional                              | Pada Phase 2, seluruh 6 role tetap dapat mengakses **identitas & sesinya sendiri** (`/auth/me`, `/auth/sessions`, `/auth/logout`, `/auth/logout-all`) agar pengguna dapat mengelola sesinya sendiri; akses ke data operasional (booking/user admin) tetap ditolak |
| Clinical assessment/notes — `Break-glass only` untuk `ADMIN`/`SUPERADMIN` | Akses klinis darurat dengan alasan wajib + audit + notifikasi privacy owner | **`BLOCKED`** — endpoint klinis belum ada, mekanisme alasan break-glass dan notifikasi privacy owner belum diimplementasikan; akses data klinis tidak dibuka sama sekali                                                                                          |
| Filter service area & state lanjutan pada booking                         | Kombinasi role, ownership, assignment, service area, record state           | Otorisasi objek Phase 2 mencakup role + ownership (`customerId`) + assignment (`therapistId`) + status booking untuk cancel; pengecekan cakupan area layanan dan validasi transisi state booking yang lengkap belum diimplementasikan (`PARTIAL`)                 |

---

## 4. Siklus Hidup Access & Refresh Token

### 4.1 Parameter token & penyimpanan

- **Access token**: JWT (ditandatangani `@nestjs/jwt` / `jsonwebtoken`) berumur pendek (`JWT_ACCESS_TTL_SECONDS`, default **900 detik = 15 menit**).
  - Header/payload standar JWT: `iss = 'ksbone-home'`, `aud = 'ksbone-clients'`, `exp`, `iat`.
  - Custom claims: `sub` = `user.id`, `sid` = `AuthSession.id`, `role` = `user.role` saat login, `jti` = UUID unik per token.
- **Refresh token**: string opaque acak `randomBytes(32).toString('base64url')` (32 byte = **256 bit** entropi; panjang 43 karakter, tidak memuat informasi user).
  - Yang disimpan di PostgreSQL (`AuthSession`) hanya `tokenHash` = **SHA-256 hex** dari string token mentah (64 karakter hex). Pencarian sesi dilakukan dengan menghitung SHA-256 dari token yang dikirim klien lalu mencocokkan hash-nya.
  - `expiresAt` sesi = waktu login + `REFRESH_TOKEN_TTL_SECONDS` (default **604800 detik = 7 hari**). Masa berlaku ini adalah **umur absolut sesi** dan **tidak diperpanjang** saat rotasi.

### 4.2 Alur login dan request terproteksi

```text
Client                         API NestJS                              PostgreSQL
  |  POST /api/auth/login          |                                      |
  |  { email, password }           |                                      |
  | ----------------------------> |-- cari user by email (lowercase) ---->|
  |                               |   (jika tidak ada: pakai dummyHash)   |
  |                               |   argon2.verify(Argon2id) +           |
  |                               |   cek user.status === 'ACTIVE'        |
  |                               |-- gagal: audit AUTH_LOGIN_FAILED,     |
  |  401 generik                  |<-- 401 { message: 'Email atau ...' }  |
  | <---------------------------- |                                      |
  |                               |-- buat AuthSession:                  |
  |                               |   tokenHash = sha256(rawRefresh),     |
  |                               |   expiresAt = now + 7 hari, ... ----->|
  |                               |-- tanda tangani JWT (sub, sid, ...)   |
  |                               |-- audit AUTH_LOGIN_SUCCESS --------->|
  |  200 { accessToken,           |                                      |
  |        refreshToken, ... }    |                                      |
  | <---------------------------- |                                      |
  |                               |                                      |
  |  GET /api/auth/me             |                                      |
  |  Authorization: Bearer <jwt>  |                                      |
  | ----------------------------> |-- AuthGuard: verify JWT sig/iss/aud/exp
  |                               |-- cari AuthSession(id=sid, userId=sub,
  |                               |   revokedAt=null, expiresAt>now) + user
  |                               |   wajib user.status === 'ACTIVE'      |
  |                               |-- RolesGuard: cek @Roles vs role DB   |
  |  200 profil aman              |-- handler mengembalikan data         |
  | <---------------------------- |                                      |
```

1. **Login (`POST /api/auth/login`)**:
   - Email di-`trim().toLowerCase()`; password diverifikasi dengan `argon2.verify` (hash dibuat dengan `argon2.argon2id`).
   - Bila email tidak ada di DB, verifikasi tetap dijalankan terhadap hash Argon2id dummy yang dihitung sekali per instance service (_timing mitigation_) sehingga jalur gagal tetap melakukan satu verifikasi Argon2.
   - Bila user tidak ada, password salah, **atau** `user.status !== 'ACTIVE'` (`PENDING`, `SUSPENDED`, `DISABLED`): tulis audit `AUTH_LOGIN_FAILED` (`reason` = `INVALID_CREDENTIALS` atau `ACCOUNT_NOT_ACTIVE`) dan lempar `401` `{ statusCode: 401, message: 'Email atau kata sandi tidak valid', error: 'Unauthorized' }` — body identik untuk semua kasus.
   - Bila berhasil (`ACTIVE`): buat `AuthSession` baru (`tokenHash` SHA-256, `expiresAt`, `lastUsedAt`, `userAgent` maks 255 char), terbitkan access token JWT dan refresh token mentah, tulis audit `AUTH_LOGIN_SUCCESS`.
2. **Setiap request terproteksi (`AuthGuard`)**:
   - Wajib header `Authorization: Bearer <jwt>`.
   - Verifikasi signature dengan `JWT_ACCESS_SECRET`, `issuer: 'ksbone-home'`, `audience: 'ksbone-clients'`, dan kedaluwarsa `exp`.
   - Muat sesi dari DB berdasarkan `payload.sid` dan `payload.sub` dengan syarat `revokedAt: null` dan `expiresAt > now`, beserta relasi `user`.
   - Tolak bila sesi tidak ada atau `session.user.status !== 'ACTIVE'`.
   - Isi `req.user = { id: session.user.id, role: session.user.role, sessionId: session.id }` — **role dan status selalu dari DB saat itu**, sehingga perubahan role/status tidak menunggu access token lama kedaluwarsa untuk berlaku pada role check.
   - Seluruh kegagalan guard menghasilkan `401` `{ message: 'Sesi tidak valid atau kedaluwarsa', ... }` tanpa membedakan penyebab (JWT palsu vs sesi dicabut vs sesi kedaluwarsa).

### 4.3 Rotasi refresh token & reuse detection

```text
Token r1 (aktif di DB: tokenHash = H(r1), previousTokenHash = null)
  |
  | POST /auth/refresh { refreshToken: r1 }
  v
Validasi: sesi ditemukan by tokenHash=H(r1), revokedAt IS NULL,
          expiresAt > now, user.status === 'ACTIVE'
  |
  | Generate r2 (mentah hanya di memori) + signAccess (JWT) SEBELUM CAS
  |   -> bila signAccess gagal: berhenti di sini, DB belum berubah sama sekali
  |
  | Atomic CAS updateMany:
  |   WHERE id = session.id AND tokenHash = H(r1) AND revokedAt IS NULL
  |   SET tokenHash = H(r2), previousTokenHash = H(r1), lastUsedAt = now
  v
tokenHash = H(r2), previousTokenHash = H(r1), id & expiresAt tetap
  |
  | Audit AUTH_TOKEN_REFRESH (wajib berhasil)
  |   -> bila audit gagal: JANGAN rollback tokenHash ke H(r1); REVOKE sesi
  |      (revokedAt = now), tulis best-effort AUTH_REFRESH_FAILED
  |      (POST_ROTATION_FAILURE), lempar 401 tanpa token apa pun
  v
Client menerima accessToken baru + refreshToken r2
```

- **Rotasi normal**: token lama `r1` diganti `r2`; `tokenHash` menjadi `H(r2)` dan `previousTokenHash` menyimpan `H(r1)`. `id` sesi tetap sama sehingga `sid` pada access token lama maupun baru tetap menunjuk sesi yang sama. `expiresAt` **tidak berubah**. Token mentah `r2` tidak pernah disimpan di DB maupun log — hanya SHA-256 hex (`H(r2)`) yang disimpan.
- **Atomic CAS anti-race**: rotasi memakai `updateMany` bersyarat (`tokenHash` masih `H(r1)` dan `revokedAt IS NULL`) alih-alih `update` tanpa syarat. Jika dua permintaan membawa `r1` secara bersamaan, hanya satu yang mendapat `count === 1`. Permintaan yang kalah race (`count !== 1`) diperlakukan sebagai indikasi penyalahgunaan: **sesi dicabut segera**, audit `AUTH_TOKEN_REUSE` (`reason: 'CONCURRENT_ROTATION'`), respons `401`.
- **Penanganan kegagalan rotasi (Phase 2.1 — fail-closed, tanpa mengorbankan keamanan rotasi)**:
  - **Penerbitan access token (`signAccess`) gagal — sebelum CAS**: `signAccess` dijalankan sebelum `updateMany` CAS karena tidak bergantung pada hasil rotasi. Bila gagal, promise reject (HTTP `500` internal error) sebelum rotasi DB terjadi: `tokenHash` tetap `H(r1)`, `previousTokenHash` tidak berubah, sesi tidak dicabut, dan tidak ada audit `AUTH_TOKEN_REFRESH`. Tidak ada rotasi parsial; karena rotasi memang belum terjadi, `r1` masih merupakan token aktif yang sah (bukan replay) dan dapat diputar normal saat klien mencoba kembali setelah fault hilang.
  - **Audit `AUTH_TOKEN_REFRESH` gagal — setelah CAS sudah commit**: server **tidak pernah** me-rollback `tokenHash` kembali ke `H(r1)` (mengembalikan hash lama = mengizinkan replay token lama demi mempertahankan sesi — dilarang). Sebagai gantinya server _fail-closed_: (1) mencabut sesi (`revokedAt = now`, di-upaya sungguh-sungguh), (2) menulis audit `AUTH_REFRESH_FAILED` dengan `reason: 'POST_ROTATION_FAILURE'` secara best-effort, (3) melempar `401` `'Sesi tidak valid atau kedaluwarsa'` **tanpa** mengirim `accessToken` maupun `refreshToken`. Token baru `r2` yang tidak sempat terkirim hanya ada dalam bentuk SHA-256 di baris sesi yang sudah dicabut sehingga tidak dapat dipakai siapa pun; token lama `r1` juga tidak dapat dipakai ulang (sudah bukan `tokenHash` aktif, masuk `previousTokenHash`, dan sesi berstatus `revoked`). Klien harus login ulang.
  - **Kegagalan audit pada jalur penolakan/reuse (`INVALID_TOKEN`, `REVOKED`, `EXPIRED`, `ACCOUNT_NOT_ACTIVE`, `ROTATED_TOKEN_REUSE`, `CONCURRENT_ROTATION`)**: pencabutan sesi (bila syarat reuse/rotasi konkuren) selalu dieksekusi dan di-`await` terlebih dahulu, sedangkan penulisan audit memakai `recordAuditBestEffort` (kegagalan hanya dicatat ke `Logger` server, tidak dilempar ke klien). Dengan demikian kegagalan audit **tidak pernah** menyebabkan keamanan gagal terbuka: tidak ada token yang diterbitkan, pencabutan sesi tetap terjadi, dan respons tetap `401` generik (bukan `500` akibat exception audit).
  - **Batas yang disadari (transport setelah respons selesai)**: bila seluruh langkah server sudah sukses (termasuk audit) tetapi koneksi jaringan terputus sebelum respons diterima klien, DB sudah menyimpan `H(r2)` sedangkan klien tidak memegang `r2`. Dalam keadaan ini `r2` mentah hanya pernah ada di memori server dan jalur jaringan terenkripsi (tidak tersimpan mentah di mana pun), `r1` tidak dapat dipakai tanpa memicu proteksi reuse (yang justru mencabut sesi = fail-closed), dan pengguna cukup login ulang. Kami sengaja tidak mengizinkan retry `previousTokenHash` demi kenyamanan karena itu melemahkan deteksi reuse.
- **Reuse token generasi sebelumnya**: bila refresh token tidak ditemukan di kolom `tokenHash` aktif, server memeriksa kolom `previousTokenHash`. Bila cocok dengan `H(r1)` (token lama yang sudah pernah diputar ke `r2`), server **mencabut sesi tersebut** (`revokedAt = now`), menulis audit `AUTH_TOKEN_REUSE` (`reason: 'ROTATED_TOKEN_REUSE'`), dan mengembalikan `401`. Akibatnya:
  - `r1` → `401` (`AUTH_TOKEN_REUSE`),
  - `r2` (refresh token terbaru yang sah) → ikut `401` karena sesi sudah dicabut (`revokedAt` terisi),
  - access token yang terikat pada sesi itu (`sid`) → `401` pada `AuthGuard` saat dipakai.
- **Penolakan lain pada `/auth/refresh`** (semuanya `401` dengan pesan `'Sesi tidak valid atau kedaluwarsa'`):
  - Token acak/tidak dikenal (bukan hash aktif maupun hash sebelumnya): audit `AUTH_REFRESH_FAILED` (`reason: 'INVALID_TOKEN'`, `actorId`/`resourceId` `null`).
  - Sesi sudah dicabut (`revokedAt` terisi): audit `AUTH_REFRESH_FAILED` (`reason: 'REVOKED'`).
  - Sesi kedaluwarsa (`expiresAt <= now`): audit `AUTH_REFRESH_FAILED` (`reason: 'EXPIRED'`); access token sesi itu juga ditolak `AuthGuard` karena klausa `expiresAt > now`.
  - User non-`ACTIVE`: sesi ikut dicabut bila belum, audit `AUTH_REFRESH_FAILED` (`reason: 'ACCOUNT_NOT_ACTIVE'`).
- **Access token lama setelah rotasi normal**: tetap dapat dipakai **sampai `exp` JWT-nya tercapai** (maks 15 menit) selama sesinya belum dicabut — perilaku ini disengaja agar permintaan paralel yang sedang berjalan tidak gagal ketika klien melakukan refresh.

### 4.4 Logout, pencabutan sesi, dan efek perubahan akun

| Aksi                                      | Efek pada sesi                                                                               | Audit                                                 | Catatan                                                                                                   |
| ----------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `POST /auth/logout`                       | `revokedAt` diisi pada sesi aktif saat ini (`principal.sessionId` milik `principal.id`) saja | `AUTH_LOGOUT`                                         | Sesi lain milik user yang sama tetap aktif dan dapat refresh normal                                       |
| `POST /auth/logout-all`                   | `revokedAt` diisi pada **semua** sesi aktif (`revokedAt IS NULL`) milik user tersebut        | `AUTH_LOGOUT_ALL`                                     | Mengembalikan `revokedCount` sesuai jumlah sesi yang baru dicabut; user lain tidak terpengaruh            |
| `DELETE /auth/sessions/:id`               | Mencabut sesi ber-`id` tersebut bila masih aktif (idempoten bila sudah dicabut)              | `AUTH_SESSION_REVOKE`                                 | Hanya pemilik; milik user lain → `403` + `ACCESS_DENIED` (`NOT_SESSION_OWNER`); tidak ada → `404`         |
| `PATCH /users/:id/role`                   | Mencabut semua sesi aktif target (atomik `$transaction` bersama `role` & audit)              | `USER_ROLE_CHANGED` (dalam `tx` yang sama)            | Target wajib login ulang untuk memperoleh token & konteks role baru; rollback penuh bila salah satu gagal |
| `PATCH /users/:id/status` ke non-`ACTIVE` | Mencabut semua sesi aktif target + `user.status` berubah (atomik `$transaction`)             | `USER_STATUS_CHANGED` (dalam `tx` yang sama)          | Login baru juga ditolak sampai status dikembalikan `ACTIVE` oleh admin lain                               |
| Sesi melewati `expiresAt`                 | Tidak dapat refresh maupun dipakai sebagai konteks access token                              | `AUTH_REFRESH_FAILED` (`EXPIRED`) saat refresh dicoba | Access token tidak dapat diperpanjang tanpa login/rotasi sesi yang masih aktif                            |

Metadata sesi yang disimpan adalah `userAgent` (dipotong maks 255 karakter), `lastUsedAt` (diisi saat login/rotasi), `createdAt`, `expiresAt`, dan `revokedAt` — tanpa IP pribadi, tanpa token mentah, dan tanpa hash token pada respons `GET /auth/sessions`.

---

## 5. Keputusan Keamanan & Rasionalnya

1. **Default-deny di server, bukan opt-in per controller**:
   - `AuthGuard` dan `RolesGuard` dipasang global lewat `APP_GUARD` di `AuthModule` (`AuthGuard` selalu lebih dulu daripada `RolesGuard`).
   - `@Public()` adalah pengecualian eksplisit dan hanya dipasang pada 4 handler (`GET /health`, `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`).
   - `RolesGuard` menolak handler non-public yang lupa diberi `@Roles` (`reason: 'MISSING_ROLE_POLICY'`) — lupa menulis dekorator tidak akan membuka endpoint.
   - `RolesGuard` juga menolak bila `req.user` tidak ada (`reason: 'NO_USER_CONTEXT'`) dan bila role tidak cocok (`reason: 'ROLE_MISMATCH'`). `metadata.path` disimpan tanpa query string (dibatasi 200 karakter) agar parameter query yang berpotensi sensitif tidak ikut tercatat.
2. **Anti user-enumeration (baik pada login maupun registrasi)**:
   - Login gagal selalu melempar `UnauthorizedException('Email atau kata sandi tidak valid')` yang menghasilkan body `{ statusCode: 401, message: 'Email atau kata sandi tidak valid', error: 'Unauthorized' }` untuk email tidak dikenal, password salah, dan akun `PENDING`/`SUSPENDED`/`DISABLED` — penyerang tidak dapat membedakan keberadaan akun dari status maupun pesan respons. Status non-aktif dicatat hanya di audit internal (`ACCOUNT_NOT_ACTIVE`), tidak di respons.
   - Dummy Argon2id verify dijalankan saat email tidak ditemukan untuk mengurangi perbedaan waktu respons akibat melewatkan verifikasi Argon2.
   - Registrasi selalu mengembalikan `201` dengan `message` yang sama untuk email baru maupun email yang sudah terdaftar (termasuk variasi huruf besar/kecil karena penyimpanan selalu `trim().toLowerCase()` dan bentrok unik `P2002` ditangani tanpa melempar 409). Duplikat dicatat internal sebagai `AUTH_REGISTER_DUPLICATE` (`actorId: null`, `resourceId: null`, tanpa email di metadata).
3. **Pencegahan mass assignment & validasi input**:
   - `ValidationPipe` global (`whitelist: true`, `forbidNonWhitelisted: true`, `transform: true` di `configureApp`) menolak payload yang menyertakan properti di luar DTO dengan **400**, bukan sekadar mengabaikannya — sehingga percobaan menyuntikkan `role: 'SUPERADMIN'` atau `status: 'ACTIVE'` pada registrasi maupun `priceSnapshotIdr`/`customerId`/`role` pada pembuatan booking terlihat jelas ditolak dan tidak pernah diproses.
   - Harga snapshot diambil dari `Service.priceIdr` di DB (bukan dari klien), `customerId` dari `req.user.id` (bukan dari body).
   - `ParseUUIDPipe` pada parameter `:id` menolak string non-UUID dengan `400` sebelum query DB.
4. **Selalu membaca ulang role & status dari DB**:
   - `AuthGuard` mengambil relasi `user` dari sesi DB pada tiap request; `req.user.role` dan `req.user.status` tidak dipercaya dari isi JWT. Ditambah pencabutan sesi saat role berubah / status non-aktif, token curian atau lama tidak mempertahankan hak lama.
5. **Pembatasan anti-escalation dan pengelolaan admin**:
   - Registrasi publik **selalu** membuat `role: 'CUSTOMER'`. Tidak ada jalur registrasi atau endpoint yang otomatis mengangkat siapa pun menjadi `SUPERADMIN`.
   - Hanya `ADMIN` dan `SUPERADMIN` yang dapat memanggil `PATCH /users/:id/role` dan `/status` (divalidasi juga di `AccessPolicy.assertUserAdminAccess`).
   - **Tidak ada perubahan role atau status diri sendiri** (`actor.id === target.id` ditolak `SELF_ROLE_CHANGE` / `SELF_STATUS_CHANGE`) — berlaku bahkan untuk `SUPERADMIN` — untuk mencegah penguncian akun sendiri atau mutasi privilege di luar kontrol.
   - `ADMIN` **tidak dapat** menarget user ber-role `SUPERADMIN` (mengubah role maupun status) dan **tidak dapat** memberikan role `SUPERADMIN` kepada siapa pun (`PRIVILEGE_ESCALATION`).
   - `SUPERADMIN` dapat mengubah role/status user lain (termasuk memberi role `SUPERADMIN` ke user lain) — semuanya tercatat di `USER_ROLE_CHANGED`/`USER_STATUS_CHANGED` dengan `fromRole`/`toRole` atau `fromStatus`/`toStatus`.
   - Perubahan role/status + pencabutan sesi + penulisan audit dilakukan dalam **satu `$transaction`** (`AuditService.record(entry, tx)` ikut memakai client transaksi) — kegagalan transaksi tidak meninggalkan perubahan parsial maupun audit semu.

6. **Hashing password Argon2id eksplisit**:
   - `AuthService.hashPassword` selalu memakai `argon2.hash(pw, { type: argon2.argon2id })` dengan parameter default library argon2 (`$argon2id$...`), salt acak otomatis per hash. Password tidak pernah disimpan plaintext maupun di-hash cepat (SHA/MD5). Batas panjang password registrasi: min 10, maks 128 karakter.
7. **Rate limit per IP per endpoint (in-memory)**:
   - `RateLimitGuard` (dipasang dengan `@UseGuards(RateLimitGuard)` + metadata `@RateLimit(limit, windowMs)` pada ketiga rute publik auth) membatasi:
     - `POST /auth/login`: **10** permintaan / 60 detik / IP,
     - `POST /auth/register`: **5** permintaan / 60 detik / IP,
     - `POST /auth/refresh`: **20** permintaan / 60 detik / IP.
   - Permintaan ke-`limit+1` dalam jendela yang sama mendapat `429` dengan body `{ statusCode: 429, message: 'Terlalu banyak permintaan, coba lagi nanti' }` dan header **`Retry-After`** (detik bulat ke atas, minimal 1).
   - Guard memakai `req.ip` / `socket.remoteAddress` dan **tidak mempercayai `X-Forwarded-For`** (`trust proxy` tidak diaktifkan), sehingga klien tidak dapat mengganti identitas IP rate limit hanya dengan menambah header.
   - Endpoint `/api/health` tidak diberi `@RateLimit` sehingga health check tetap dapat diakses saat limit auth habis.
   - **Tidak ada baris `AuditEvent` per respons 429**: request yang sudah melewati ambang ditolak di guard tanpa menulis DB, agar penyerang tidak dapat membanjiri tabel audit dengan request berulang (log flooding / biaya storage).
8. **Sanitasi metadata audit**:
   - `AuditService` menyaring semua key metadata (secara rekursif pada objek dan array) yang cocok dengan pola `/pass|token|secret|authorization|cookie|hash/i`. Karena pola ini mencakup `token` dan `hash`, nama seperti `tokenHash`, `previousTokenHash`, `refreshToken`, `access_token`, `passwordHash` semuanya ikut terbuang meskipun pengembang tidak sengaja meneruskannya.
   - Nilai `Date` dikonversi ke ISO string, `bigint` ke string, `undefined`/fungsi/simbol dibuang, referensi melingkar diganti `'[Circular]'`, dan hasil difinalisasi lewat serialisasi JSON agar aman masuk kolom `Json?`. Metadata kosong tidak ditulis (`NULL` di kolom `metadata`).
9. **Konfigurasi aplikasi identik antara produksi/dev dan test**:
   - `configureApp(app)` (dipakai oleh `main.ts` maupun test E2E/rate-limit) memasang prefix `api`, `helmet()`, CORS dengan `origin` dari `CORS_ORIGIN` (default `http://localhost:3000`, daftar dipisah koma) dan `credentials: true`, serta `ValidationPipe` global. Header keamanan helmet (`x-content-type-options: nosniff`, dll.) dan pembatasan origin CORS diverifikasi oleh test otomatis. Tidak ada pelonggaran CORS demi token body JSON.
10. **Cakupan audit penolakan yang disengaja (mencegah kebisingan log)**:
    - Penolakan oleh `RolesGuard` (403) dan `AccessPolicy`/service (403, termasuk revoke sesi milik orang lain) **dicatat** sebagai `ACCESS_DENIED`.
    - Penolakan oleh `AuthGuard` (**401** karena header hilang, JWT tidak valid/kedaluwarsa/salah issuer-audience, sesi dicabut/kedaluwarsa, atau user tidak aktif) **tidak** ditulis sebagai baris `ACCESS_DENIED`. Rasionalnya: endpoint publik internet akan terus-menerus menerima request tanpa token atau token kedaluwarsa yang sah, sehingga mencatat semuanya ke DB akan membanjiri tabel audit. Peristiwa keamanan yang relevan tetap terwakili oleh audit khusus (`AUTH_LOGIN_FAILED`, `AUTH_REFRESH_FAILED`, `AUTH_TOKEN_REUSE`). Keputusan ini didokumentasikan dan menjadi trade-off yang disadari (deteksi serangan distribusi tetap perlu di level log reverse proxy/WAF).

---

## 6. Daftar Action `AuditEvent`

Seluruh nilai `action` di bawah ini adalah string persis yang ditulis aplikasi (`AuditEvent.action`, kolom `String` non-enum). Tidak ada satu pun yang menyimpan password, token mentah, `passwordHash`, maupun `tokenHash` di `metadata` (dijamin sanitasi `AuditService` dan diuji E2E).

| Action                    | Pemicu                                                                                                                                      | `actorId`                                                               | `resourceType` / `resourceId`                                                                      | `metadata` (setelah sanitasi)                                                                                                                                                                                                                                                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_REGISTER_SUCCESS`   | Registrasi email baru berhasil membuat user `CUSTOMER` `ACTIVE`                                                                             | `user.id` (user baru)                                                   | `'User'` / `user.id`                                                                               | `{ role: 'CUSTOMER' }`                                                                                                                                                                                                                                                                                                                                                      |
| `AUTH_REGISTER_DUPLICATE` | Registrasi dengan email yang sudah ada (bentrok unik `P2002`, case-insensitive)                                                             | `null`                                                                  | `'User'` / `null`                                                                                  | `{}` (kolom disimpan `NULL`; **tidak memuat email**)                                                                                                                                                                                                                                                                                                                        |
| `AUTH_LOGIN_SUCCESS`      | Login berhasil untuk akun `ACTIVE` dan sesi baru dibuat                                                                                     | `user.id`                                                               | `'AuthSession'` / `session.id`                                                                     | `{}` (`NULL`)                                                                                                                                                                                                                                                                                                                                                               |
| `AUTH_LOGIN_FAILED`       | Email tidak dikenal, password salah, atau akun non-`ACTIVE`                                                                                 | `user.id` bila user ditemukan, `null` bila email tak dikenal            | `'AuthSession'` / `null`                                                                           | `{ reason: 'INVALID_CREDENTIALS' }` atau `{ reason: 'ACCOUNT_NOT_ACTIVE' }`                                                                                                                                                                                                                                                                                                 |
| `AUTH_TOKEN_REFRESH`      | Rotasi refresh token berhasil                                                                                                               | `user.id`                                                               | `'AuthSession'` / `session.id`                                                                     | `{}` (`NULL`)                                                                                                                                                                                                                                                                                                                                                               |
| `AUTH_REFRESH_FAILED`     | Refresh gagal karena token tak dikenal, sesi dicabut, kedaluwarsa, akun non-aktif, atau audit pasca-rotasi gagal (sesi ikut dicabut)        | `session.userId` bila sesi dikenal; `null` bila token tak dikenal       | `'AuthSession'` / `session.id` (atau `null`)                                                       | `{ reason: 'INVALID_TOKEN' \| 'REVOKED' \| 'EXPIRED' \| 'ACCOUNT_NOT_ACTIVE' \| 'POST_ROTATION_FAILURE' }` (penulisan best-effort pada jalur kegagalan)                                                                                                                                                                                                                     |
| `AUTH_TOKEN_REUSE`        | Refresh token lama (`previousTokenHash`) dipakai ulang atau terdeteksi rotasi konkuren gagal CAS                                            | `session.userId`                                                        | `'AuthSession'` / `session.id`                                                                     | `{ reason: 'ROTATED_TOKEN_REUSE' }` atau `{ reason: 'CONCURRENT_ROTATION' }` (keduanya mencabut sesi)                                                                                                                                                                                                                                                                       |
| `AUTH_LOGOUT`             | `POST /api/auth/logout` oleh sesi aktif                                                                                                     | `user.id` (caller)                                                      | `'AuthSession'` / `sessionId` caller                                                               | `{ revokedCount }` (`1` bila baru dicabut, `0` bila sudah tidak aktif)                                                                                                                                                                                                                                                                                                      |
| `AUTH_LOGOUT_ALL`         | `POST /api/auth/logout-all` oleh caller                                                                                                     | `user.id` (caller)                                                      | `'User'` / `user.id`                                                                               | `{ revokedCount }` (jumlah sesi aktif yang baru dicabut)                                                                                                                                                                                                                                                                                                                    |
| `AUTH_SESSION_REVOKE`     | Pemilik mencabut sesi spesifik via `DELETE /api/auth/sessions/:id` (saat sesi sebelumnya masih aktif)                                       | `user.id` (pemilik)                                                     | `'AuthSession'` / `session.id` target                                                              | `{}` (`NULL`)                                                                                                                                                                                                                                                                                                                                                               |
| `USER_ROLE_CHANGED`       | Role user berhasil diubah oleh `ADMIN`/`SUPERADMIN` yang sah (commit atomik bersama perubahan role & pencabutan sesi)                       | `admin.id` (aktor)                                                      | `'User'` / `target.id`                                                                             | `{ fromRole, toRole }` (dibaca di dalam transaksi; ikut rollback bila transaksi gagal)                                                                                                                                                                                                                                                                                      |
| `USER_STATUS_CHANGED`     | Status user berhasil diubah oleh `ADMIN`/`SUPERADMIN` yang sah (commit atomik bersama perubahan status & pencabutan sesi bila non-`ACTIVE`) | `admin.id` (aktor)                                                      | `'User'` / `target.id`                                                                             | `{ fromStatus, toStatus }` (dibaca di dalam transaksi; ikut rollback bila transaksi gagal)                                                                                                                                                                                                                                                                                  |
| `ACCESS_DENIED`           | Penolakan otorisasi 403 oleh `RolesGuard`, `AccessPolicy`, atau pengecekan kepemilikan sesi di service                                      | `user.id` (aktor penyerang/pemohon) atau `null` bila tanpa konteks user | `'Route'` (RolesGuard), `'User'`, `'Booking'`, `'AuthSession'` / `resourceId` target (atau `null`) | `{ reason, method, path }` (pada RolesGuard) atau `{ reason }` (pada policy/service); `reason` mencakup `MISSING_ROLE_POLICY`, `NO_USER_CONTEXT`, `ROLE_MISMATCH`, `NOT_RESOURCE_OWNER`, `NOT_BOOKING_OWNER`, `NOT_ASSIGNED_THERAPIST`, `ROLE_NOT_ALLOWED`, `INVALID_BOOKING_STATUS`, `SELF_ROLE_CHANGE`, `SELF_STATUS_CHANGE`, `PRIVILEGE_ESCALATION`, `NOT_SESSION_OWNER` |

Tidak ada event audit per respons `429` (rate limit) maupun per `401` dari `AuthGuard` — lihat alasan di Bagian 5. Untuk `AUTH_REGISTER_DUPLICATE`, `AUTH_LOGIN_FAILED` pada email tak dikenal, dan `AUTH_REFRESH_FAILED` pada token acak, kolom `actorId` dan/atau `resourceId` berisi `NULL` (bukan data pribadi seperti email).

---

## 7. Perubahan Database, Migrasi & Variabel Environment

### 7.1 Perubahan model `AuthSession` (aditif)

Migrasi Phase 1 (`20261229000000_init`) sudah memiliki `AuthSession` dengan `id`, `userId`, `tokenHash` (unik), `expiresAt`, `revokedAt`, `createdAt`, indeks `(userId, revokedAt)`, dan FK `userId` `onDelete: Cascade`.

Migrasi Phase 2 menambahkan secara **murni aditif** (nullable):

| Kolom / Indeks Prisma               | Tipe / SQL                                                                  | Kegunaan                                                                                                                                                                                 |
| ----------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `previousTokenHash String? @unique` | `TEXT` nullable + `CREATE UNIQUE INDEX "AuthSession_previousTokenHash_key"` | Menyimpan hash SHA-256 dari refresh token generasi sebelumnya untuk deteksi reuse. PostgreSQL mengizinkan banyak `NULL` pada unique index, sehingga aman untuk baris sesi yang sudah ada |
| `lastUsedAt DateTime?`              | `TIMESTAMP(3)` nullable                                                     | Timestamp pemakaian terakhir (diisi saat login dan tiap rotasi berhasil) untuk tampilan daftar sesi pengguna                                                                             |
| `userAgent String?`                 | `TEXT` nullable                                                             | User-Agent klien (dipotong maks 255 karakter di aplikasi sebelum disimpan) agar pengguna dapat mengenali perangkat pada daftar sesi                                                      |
| `@@index([expiresAt])`              | `CREATE INDEX "AuthSession_expiresAt_idx"`                                  | Mendukung kueri sesi berdasarkan masa kedaluwarsa                                                                                                                                        |

Catatan:

- `tokenHash` tetap non-nullable dan unik, kini berisi **SHA-256 hex (64 karakter)** dari refresh token opaque, bukan token mentah maupun `tokenId`.
- Indeks `AuthSession_userId_revokedAt_idx` dari Phase 1 dipertahankan.

### 7.2 Folder migrasi & keamanan penerapan

- Folder migrasi: `apps/api/prisma/migrations/20261229060000_auth_session_rotation/migration.sql`.
- Isi SQL hanya terdiri dari 3 `ALTER TABLE "AuthSession" ADD COLUMN ...` (semua nullable, tanpa default wajib), 1 `CREATE UNIQUE INDEX`, dan 1 `CREATE INDEX`.
- **Tidak ada `DROP TABLE`, `DROP COLUMN`, `TRUNCATE`, rewrite data destruktif, maupun perubahan enum yang memblokir baris lama.** Tidak pernah menggunakan `prisma migrate reset` atau `prisma db push`.
- Aman diterapkan pada database Phase 1 yang sudah berisi data menggunakan `prisma migrate deploy` (hanya memasang migrasi yang belum tercatat di `_prisma_migrations`).
- Catatan kompatibilitas sesi lama: baris `AuthSession` yang dibuat sebelum Phase 2 memiliki nilai `tokenHash` lama (bukan SHA-256 refresh token format baru). Baris tersebut tidak dapat dipakai untuk refresh format baru dan pengguna cukup login ulang (sesi lama akan tergantikan oleh sesi baru, atau kedaluwarsa/dicabut sesuai umurnya). Ini tidak merusak data tabel lain.

### 7.3 Variabel environment runtime

| Variabel                    | Wajib?   | Default                 | Keterangan                                                                                                                                                                                                                                                                                        |
| --------------------------- | -------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`              | Ya       | —                       | URL koneksi PostgreSQL untuk Prisma. Test E2E/rate-limit hanya berjalan bila host-nya `localhost`, `127.0.0.1`, atau `::1`                                                                                                                                                                        |
| `JWT_ACCESS_SECRET`         | **Ya**   | —                       | Dibaca via `ConfigService.getOrThrow` saat `AuthModule` diinisialisasi; aplikasi gagal start bila kosong. Harus berupa secret acak panjang (≥32 byte) dan di produksi wajib berasal dari **secret manager** (bukan hardcode / commit). Test menetapkan secret khusus test hanya untuk proses test |
| `JWT_ACCESS_TTL_SECONDS`    | Opsional | `900`                   | Umur access token dalam detik (15 menit). Hanya integer positif yang dipakai; nilai tidak valid kembali ke `900`                                                                                                                                                                                  |
| `REFRESH_TOKEN_TTL_SECONDS` | Opsional | `604800`                | Umur absolut sesi/refresh token dalam detik (7 hari). Hanya integer positif yang dipakai; nilai tidak valid kembali ke `604800`                                                                                                                                                                   |
| `CORS_ORIGIN`               | Opsional | `http://localhost:3000` | Daftar origin CORS yang diizinkan, dipisahkan koma (di-trim per entri); `credentials: true`                                                                                                                                                                                                       |
| `PORT`                      | Opsional | `3001`                  | Port listen HTTP API (`main.ts`); test memakai port ephemeral (`listen(0, '127.0.0.1')`)                                                                                                                                                                                                          |

`ConfigModule` dikonfigurasi dengan `ignoreEnvFile: process.env.NODE_ENV === 'test'`. Oleh karena itu test selalu mengatur `process.env.NODE_ENV = 'test'` **sebelum** me-load modul `dist/` agar file `.env` lokal tidak pernah dibaca atau mengubah konfigurasi test.

---

## 8. Cara Menjalankan & Pengujian

Semua perintah dijalankan terhadap **PostgreSQL lokal terisolasi** (contoh: container Docker lokal khusus pengembangan atau klaster lokal pada port non-default). Jangan pernah menjalankan migrasi reset atau test terhadap database produksi/staging.

### 8.1 Menyiapkan database lokal & seed

Jalankan `docker compose up -d` bila memakai compose repo, atau gunakan klaster PostgreSQL lokal terisolasi Anda sendiri, lalu arahkan `DATABASE_URL` secara eksplisit di sesi PowerShell tersebut (contoh di bawah adalah format contoh untuk database lokal — bukan isi `.env` asli; sesuaikan user/password/port database lokal Anda):

```powershell
# Contoh PowerShell — hanya untuk database PostgreSQL LOKAL terisolasi.
# Nilai di bawah adalah contoh format, bukan pembacaan .env asli.
$env:DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/ksbone_p2_local?schema=public"
$env:JWT_ACCESS_SECRET = "dev_local_only_secret_change_me_0123456789abcdef0123456789abcdef"

# Terapkan migrasi secara non-destruktif (init + auth_session_rotation)
pnpm --filter @ksbone/api db:deploy

# Isi data sintetis lokal secara idempoten (email @example.test, prefix SYNTHETIC)
pnpm --filter @ksbone/api db:seed
```

Catatan keamanan pada script lokal:

- `prisma/seed.mjs` sendiri memeriksa `DATABASE_URL` dan **melempar error bila host bukan lokal** (`localhost`/`127.0.0.1`/`::1`) serta bersifat idempoten (upsert dengan UUID tetap).
- Kredensial dev production/staging jangan pernah dimasukkan ke perintah test.

### 8.2 Menjalankan test

```powershell
# Gunakan DATABASE_URL lokal terisolasi yang sama (atau DB khusus test terpisah)
$env:DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/ksbone_p2_test?schema=public"
# JWT_ACCESS_SECRET tidak wajib di-set manual untuk test — test menetapkan default secret test bila kosong.

# Menjalankan prisma generate, nest build (menghasilkan dist/ segar), lalu semua test *.test.mjs
pnpm --filter @ksbone/api test
```

Script `test` pada `apps/api/package.json`:
`prisma generate && nest build && node --test --test-concurrency=1 test/*.test.mjs`

`--test-concurrency=1` menjalankan tiap file test secara berurutan (satu proses child per file), sehingga `db-foundation` dan E2E tidak saling menimpa data seed pada database lokal yang sama.

### 8.3 Lima file test dan cakupannya

| File                                     | Jenis                                                                                     | Cakupan utama                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/test/db-foundation.test.mjs`   | Integrasi DB (Phase 1, tidak diubah)                                                      | Riwayat migrasi & idempotensi `migrate deploy` (hanya `migrate deploy`, tanpa reset), keberadaan tabel/index/FK, seed sintetis idempoten, constraint unik (termasuk NULL ganda), FK & aturan `onDelete` (`CASCADE` sesi, `SET NULL` aktor audit/terapis, `RESTRICT` customer/service/pembayaran/encounter). Cleanup seluruh baris yang dibuatnya sendiri                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `apps/api/test/auth-unit.test.mjs`       | Unit murni (tanpa DB, tanpa HTTP/network)                                                 | `AuthService.hashPassword` menghasilkan Argon2id yang dapat diverifikasi dan menolak password salah; `RolesGuard` dengan `reflector` & `audit` stub (public bypass, `MISSING_ROLE_POLICY`, `NO_USER_CONTEXT`, `ROLE_MISMATCH`, dan 6 role masing-masing lolos saat diizinkan & ditolak saat tidak diizinkan); `AccessPolicy` (ownership, read booking per peran/assignment, cancel booking & status tidak valid, anti-escalation/self-change admin); sanitasi metadata `AuditService` dengan DB stub                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `apps/api/test/auth-e2e.test.mjs`        | E2E HTTP penuh terhadap Nest app di port ephemeral `127.0.0.1` + DB lokal                 | 21 skenario bernama: health publik vs 401 tanpa token; registrasi valid; validasi DTO registrasi; penolakan mass-assignment role/status; anti-enumerasi registrasi (case-insensitive, tanpa email di metadata audit duplikat); hash Argon2id & password salah; klaim JWT & hash sesi di DB; 5 kondisi kegagalan login dengan body 401 identik (`deepEqual`); penolakan JWT salah secret/kedaluwarsa/salah `iss`/salah `aud`/`sid` tak dikenal; blokir instan & pencabutan sesi saat status berubah (`SUSPENDED`/`DISABLED`) dan pulih setelah `ACTIVE`; rotasi refresh (hash berubah, `previousTokenHash`, `expiresAt` tetap, rantai rotasi lanjut); reuse token lama mencabut sesi dan mematikan token terbaru; sesi kedaluwarsa ditolak di refresh & access + audit `EXPIRED`; logout sesi aktif vs sesi lain & keamanan daftar sesi; logout-all (tidak mengganggu user lain); revoke sesi tertentu (400/403/404 & kepemilikan); `/auth/me` untuk keenam role; matriks RBAC vertical pada admin user & pencabutan sesi saat role berubah; anti-escalation (`PRIVILEGE_ESCALATION`, self-change, pemberian `SUPERADMIN` oleh `SUPERADMIN` lain); kepemilikan/assignment/mass-assignment/RBAC booking termasuk penolakan FAT & MANAGEMENT; dan pemeriksaan bahwa seluruh audit terbaru bebas password mentah, token mentah, serta hash password |
| `apps/api/test/auth-rate-limit.test.mjs` | Integrasi HTTP rate-limit, helmet & CORS (instance Nest sendiri → peta rate-limit bersih) | Batas `login` (10×401 lalu 429 + `Retry-After`), `register` (5×201 lalu 429, tanpa user ke-6 tercipta), `refresh` (20×401 lalu 429); `/health` tetap 200 walau limit auth habis; header `x-content-type-options: nosniff` dari helmet; CORS mengizinkan `http://localhost:3000` dengan `access-control-allow-credentials: true` dan tidak memantulkan origin `https://evil.example`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `apps/api/test/auth-hardening.test.mjs`  | Hardening Phase 2.1 terhadap PostgreSQL nyata + instance Nest sendiri (8 skenario)        | Atomic commit `changeRole` (role + revoke semua sesi target + 1 audit `fromRole`/`toRole`, token lama 401, sesi admin lain tidak ikut tercabut); `changeStatus` revoke hanya bila non-`ACTIVE` (`SUSPENDED`, `SUSPENDED→ACTIVE`, `ACTIVE→ACTIVE`) dengan audit `from/to` akurat; simulasi kegagalan revoke setelah `user.update` terlanjur jalan di dalam `tx` asli → rollback penuh tanpa audit (role & status); simulasi kegagalan audit setelah `user.update` + revoke 2 sesi benar-benar terjadi di dalam `tx` → rollback penuh (role & status) dan `audit.record` terbukti menerima client transaksi; token access lama tidak memperoleh privilege baru setelah demosi + JWT dengan klaim `role: 'SUPERADMIN'` palsu tetap 403 karena role diambil dari DB; kegagalan `signAccess` pada refresh tidak menghasilkan rotasi parsial & tidak menyimpan token mentah; kegagalan audit setelah CAS commit → sesi dicabut (fail-closed), `tokenHash` tidak kembali ke hash lama, `401` tanpa token, retry token lama 401; deteksi reuse & penolakan refresh tetap `401` + tetap mencabut sesi saat seluruh penulisan audit melempar error                                                                                                                                                                                                        |

Catatan desain agar test deterministik di bawah rate limit:

- Dalam satu instance aplikasi E2E, semua request berasal dari IP loopback `127.0.0.1`, sedangkan batas HTTP adalah 10 login, 5 register, dan 20 refresh per 60 detik per IP. Karena itu suite E2E menganggarkan panggilan HTTP pada endpoint tersebut untuk skenario yang memang menguji perilaku HTTP-nya (total 9 HTTP login, 5 HTTP register, dan 12 HTTP refresh — semuanya di bawah/di ambang batas yang diizinkan).
- Untuk menyiapkan token sesi pada skenario yang **tidak** menguji endpoint login/register (mis. pengujian guard JWT, RBAC, logout, booking), test memakai `AuthService.login` melalui container DI Nest yang sudah di-boot — kode produksi yang sama (Argon2 verify, pembuatan `AuthSession` di DB, penandatanganan JWT dengan secret/issuer/audience server, audit `AUTH_LOGIN_SUCCESS`), hanya tanpa melewati guard HTTP rate-limit. Pengujian validasi DTO registrasi tambahan dijalankan lewat `ValidationPipe` global dengan `RegisterDto` yang sama untuk alasan yang sama. File rate-limit dan `auth-hardening.test.mjs` masing-masing berjalan di instance Nest terpisah dengan peta counter baru (`auth-hardening.test.mjs` hanya memakai 3 HTTP `/auth/refresh` dan 0 HTTP `/auth/login` — sisanya lewat DI `AuthService`).

Cleanup di akhir test bersifat targeted: hanya menghapus baris berdasarkan himpunan `id` user/booking/sesi/service/email yang dibuat oleh proses test tersebut (`deleteMany({ where: { id: { in: [...] } } })` dsb., beserta audit yang terhubung ke `actorId`/`resourceId` tersebut). Tidak pernah memakai `deleteMany({})` tanpa filter, `TRUNCATE`, `DROP`, `migrate reset`, atau `db push`.

---

## 9. Keterbatasan, `BLOCKED` & `PARTIAL` (Jujur & Spesifik)

Phase 2 **tidak** boleh dianggap memenuhi seluruh `06-SECURITY-PRIVACY.md`. Daftar berikut adalah hal yang **belum** ada atau baru sebagian:

1. **MFA/OTP untuk role privileged — `BLOCKED`.**
   `06-SECURITY-PRIVACY.md` mewajibkan MFA/OTP untuk role privileged sebelum produksi. Vendor OTP, kebijakan kanal, biaya, dan keputusan arsitektur OTP belum disetujui stakeholder — fitur ini **tidak diarang** dan tidak dibuat palsu. Saat ini perlindungan akun privileged hanya password + rate limit per IP. Endpoint `/auth/otp/request` dan `/auth/otp/verify` pada `04-API-CONTRACT.md` **belum diimplementasikan**.

2. **Account lockout berbasis akun & abuse detection terdistribusi — `PARTIAL`.**
   - Yang ada: rate limit in-memory **per IP, per endpoint, per proses Node** (`RateLimitGuard`). Tidak ada penguncian akun (account lockout) permanen sementara setelah N kali gagal per akun.
   - Keterbatasan in-memory: state counter disimpan dalam `Map` di memori proses API. Pada deployment multi-instance/replika, penyerang dapat membidik instance berbeda dan mengalikan batas efektifnya (butuh Redis atau store bersama — **Redis belum ada di repo** ini).
   - Counter mudah di-bypass oleh penyerang yang merotasi banyak IP (botnet/proxy) karena kunci hanya IP (tidak digabung dengan email/akun target). Penyerang yang mengetahui banyak IP juga dapat menghabiskan kuota login/register dari IP korban (efek samping DoS per-IP).
   - Penyebutan "account lockout" di `06-SECURITY-PRIVACY.md` karenanya baru terpenuhi sebagian dan butuh desain lockout berbasis akun yang hati-hati (agar tidak menjadi vektor DoS terhadap akun korban) plus store bersama.

3. **Reset/recovery password & verifikasi email/telepon — `BLOCKED`; kebijakan aktivasi akun — `PARTIAL`.**
   - Tidak ada endpoint forgot-password, reset password ber-token bertanda tangan/ber-hash, maupun verifikasi email/SMS/OTP. Vendor pengirim dan kebijakan belum diputuskan.
   - **Konsekuensi pada registrasi saat ini**: endpoint registrasi mengembalikan `201` generik tanpa bukti kepemilikan email terlebih dahulu, dan akun baru langsung dibuat dengan `status: 'ACTIVE'` mengikuti perilaku scaffold sebelumnya agar dapat langsung login. Artinya orang lain secara teknis dapat mendaftarkan alamat email milik orang lain (tanpa dapat mengambil alih akun yang sudah ada). Kebijakan apakah registrasi harus berstatus `PENDING` sampai verifikasi email/telepon berhasil adalah **keputusan stakeholder yang belum diambil** (`PARTIAL/BLOCKED`).

4. **Transport penyimpanan token di klien & cookie web — `PARTIAL`.**
   - Refresh token dikirim dan diterima di **body JSON** (bukan cookie). Ini cocok untuk klien mobile Expo (React Native) dan pemanggil API yang menyimpan token secara eksplisit.
   - Penyimpanan aman di aplikasi klien (mis. `expo-secure-store` di mobile, penyimpanan terenkripsi/keystore OS) **belum diimplementasikan** pada `apps/mobile` — shell klien masih scaffold.
   - Untuk klien web back-office (Next.js), mode cookie `HttpOnly; Secure; SameSite` beserta perlindungan CSRF **belum diaktifkan**. Keputusan arsitektur transport token web (body JSON + penyimpanan memori vs cookie HttpOnly + token CSRF) masih harus disepakati tim. CORS tetap dibatasi ke origin eksplisit dan tidak diperlonggar.

5. **Cakupan reuse detection hanya 1 generasi terakhir — batasan disengaja (`PARTIAL`).**
   - Deteksi otomatis pencabutan sesi (`AUTH_TOKEN_REUSE`) mencakup **token generasi sebelumnya yang tepat berada di `previousTokenHash`** (mis. `r1` setelah rotasi ke `r2`) serta **rotasi konkuren** yang kalah CAS `updateMany`.
   - Token yang **lebih tua dari 1 generasi** (mis. `r1` setelah sesi sudah berputar lagi ke `r3`, sehingga `tokenHash = H(r3)` dan `previousTokenHash = H(r2)`): token `r1` tidak cocok dengan keduanya, sehingga ditolak `401` (`AUTH_REFRESH_FAILED` / `INVALID_TOKEN`) **tanpa pencabutan otomatis seluruh sesi**.
   - Skema ini disengaja minimal (tanpa tabel histori token per generasi) untuk membatasi kompleksitas dan ukuran indeks. Deteksi reuse multi-generasi (riwayat hash token yang diputar dalam jendela waktu tertentu) belum diimplementasikan.

6. **Break-glass access data klinis oleh `ADMIN`/`SUPERADMIN` — `BLOCKED`.**
   Matriks RBAC mensyaratkan akses darurat (_break-glass_) hanya dengan alasan wajib, pencatatan audit khusus, dan notifikasi ke pemilik privasi (privacy owner). Endpoint data klinis (`ClinicalEncounter`, assessment, notes) memang **belum diimplementasikan** dan **tidak dibuka** pada Phase 2. Mekanisme alasan wajib break-glass, verifikasi izin darurat, dan integrasi notifikasi ke privacy owner belum ada.

7. **Tampilan `payment ref only` untuk FAT dan agregat ter-deidentifikasi untuk MANAGEMENT — `PARTIAL`.**
   Endpoint pembayaran/invoice/rekonsiliasi FAT dan laporan agregat MANAGEMENT (`/invoices`, `/reports/finance`, `/reports/operations`, dll. pada `04-API-CONTRACT.md`) **belum diimplementasikan**. Sebagai kompensasi keamanan sementara, akses `FAT` dan `MANAGEMENT` ke endpoint booking mentah sengaja **ditolak 403** (fail-closed) sampai view khusus yang membatasi field benar-benar tersedia. Ini berarti alur kerja keuangan dan pelaporan back-office **belum bisa berjalan** dengan build saat ini.

8. **Audit append-only di level DB, pemisahan DB role, retensi & penghapusan sesuai UU PDP — `BLOCKED`.**
   - Pada level aplikasi, kode hanya melakukan `auditEvent.create` (tidak ada endpoint/kode yang mengubah `update` atau menghapus `delete` baris audit event pada alur normal; penghapusan di test hanya dilakukan oleh fixture test terhadap ID miliknya sendiri).
   - Namun di level PostgreSQL, aplikasi masih terhubung memakai **satu DB user yang sama dengan hak penuh** atas tabel aplikasi (termasuk hak `UPDATE`/`DELETE` pada `AuditEvent`). Peran DB khusus penulis audit (_append-only writer_ dengan `REVOKE UPDATE, DELETE`) dan pemicu/database policy pelindung **belum** dibuat.
   - Kebijakan retensi (berapa lama audit disimpan) dan mekanisme penghapusan/anonimisasi sesuai UU Pelindungan Data Pribadi (UU PDP) membutuhkan keputusan **Legal/Privacy officer** yang belum ada — belum diatur atau diimplementasikan.

9. **Enkripsi at rest, TLS termination, secret manager produksi, dan password policy lanjutan — `BLOCKED` / `PARTIAL`.**
   - **TLS in transit (`BLOCKED` untuk produksi lokal):** server Nest berjalan HTTP biasa (`app.listen`); terminasi TLS wajib berada di reverse proxy/load balancer produksi yang belum dikonfigurasi di repo. Jangan kirim token lewat HTTP publik tanpa TLS.
   - **Enkripsi at rest (`BLOCKED`):** belum ada konfigurasi enkripsi volume/disk PostgreSQL maupun enkripsi kolom field PII spesifik; bergantung pada keputusan infrastruktur deployment.
   - **Secret manager produksi (`BLOCKED`):** kode sudah mewajibkan `JWT_ACCESS_SECRET` dari environment (`getOrThrow`), tetapi belum terintegrasi dengan layanan secret manager cloud/Vault pada deployment karena deployment produksi memang belum ada.
   - **Password policy (`PARTIAL`):** saat ini hanya panjang **min 10, maks 128 karakter** (`RegisterDto`). Belum ada syarat kombinasi karakter (huruf besar/angka/simbol wajib — meski argumen NIST memperbolehkan tanpa komposisi, kebijakan internal belum diformalkan), pemeriksaan password lemah/umum atau pwned-password (HIBP k-anonymity), maupun password expiry. Akun yang dibuat langsung oleh Prisma di test tidak melewati DTO (jalur produksi hanya lewat DTO).

10. **Keterbatasan lain yang perlu diketahui (`PARTIAL`)**:
    - **Logout CSRF pada klien web**: `POST /auth/logout` saat ini tidak memerlukan refresh token di body, hanya access token di header `Authorization`. Karena otentikasi memakai header `Authorization` (bukan cookie otomatis), risiko CSRF klasik rendah; hal ini berubah bila kelak diaktifkan cookie HttpOnly tanpa proteksi CSRF tambahan.
    - **Revoke sesi oleh admin atas sesi user lain**: belum ada endpoint admin untuk mencabut sesi milik user tertentu secara individu (selain lewat perubahan role/status atau user melakukan logout-all sendiri).
    - **Pagination & batas daftar**: `GET /auth/sessions` dibatasi 50 sesi terbaru dan `GET /api/bookings` dibatasi `take: 100` tanpa cursor pagination (belum memenuhi standar cursor pagination di `04-API-CONTRACT.md`).
    - **Idempotency key**: belum ada idempotency key pada `POST /bookings` (diwajibkan `04-API-CONTRACT.md` untuk payment/booking writes).
    - **Pemisahan privasi data audit dengan PII**: saat ini audit menyimpan `actorId` (UUID user), `resourceId`, dan metadata non-PII; risiko re-identifikasi tetap ada dan aturan retensi anonimisasi bergantung pada keputusan Legal/Privacy (poin 8).
