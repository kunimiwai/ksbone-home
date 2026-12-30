'use client';

import { useState, type FormEvent } from 'react';

import { useAuth } from '../lib/auth-context';
import { ROLE_LABELS } from '../lib/format';
import type { UserRole } from '../lib/types';

export function LoginScreen() {
  const { login, accessDenied, notice, dismissAccessDenied } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    setError(null);
    setLoading(true);
    try {
      await login(email, password);
      setPassword('');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Login gagal. Silakan coba beberapa saat lagi.',
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="login-shell">
      <div className="login-grid">
        <section className="login-hero" aria-label="Informasi portal">
          <div>
            <p className="eyebrow">KSBONE HOME · BACK-OFFICE</p>
            <h1>Ruang kerja operasional layanan rumah.</h1>
            <p>
              Kelola katalog layanan dan penjadwalan booking pelanggan dalam satu
              tempat kerja yang aman dan terpusat.
            </p>
          </div>
          <div>
            <p className="hero-label">Peran yang diizinkan masuk</p>
            <div className="roles hero-roles">
              <span>ADMIN</span>
              <span>SUPERADMIN</span>
            </div>
            <p className="hero-note">
              Peran lain (termasuk FAT dan Management) tidak memiliki akses ke
              workspace operasional ini.
            </p>
          </div>
        </section>

        <section className="login-form-pane" aria-label="Formulir masuk">
          <p className="eyebrow">MASUK AKUN</p>
          <h2 className="section-heading">Selamat datang kembali</h2>
          <p className="muted login-intro">
            Gunakan akun Admin atau Superadmin Anda untuk melanjutkan.
          </p>

          {accessDenied && (
            <div className="alert alert-error" role="alert">
              <div className="alert-head">
                <strong>Akses ditolak</strong>
                <button
                  type="button"
                  className="alert-close"
                  onClick={dismissAccessDenied}
                  aria-label="Tutup pesan akses ditolak"
                >
                  ×
                </button>
              </div>
              <p>
                Akun <b>{accessDenied.email}</b> ({accessDenied.fullName}) memiliki
                peran{' '}
                <b>
                  {ROLE_LABELS[accessDenied.role as UserRole] ?? accessDenied.role}
                </b>{' '}
                ({accessDenied.role}). Workspace ini hanya untuk peran ADMIN dan
                SUPERADMIN. Anda telah dikeluarkan dari sesi secara otomatis dan
                tidak ada data operasional yang ditampilkan.
              </p>
            </div>
          )}

          {notice && !accessDenied && (
            <div className="alert alert-warning" role="status">
              {notice}
            </div>
          )}

          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <div className="field">
              <label htmlFor="login-email">Email</label>
              <input
                id="login-email"
                className="input"
                type="email"
                autoComplete="email"
                placeholder="nama@ksbone.id"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={loading}
              />
            </div>

            <div className="field">
              <label htmlFor="login-password">Kata sandi</label>
              <input
                id="login-password"
                className="input"
                type="password"
                autoComplete="current-password"
                placeholder="Masukkan kata sandi"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                disabled={loading}
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary btn-block btn-lg"
              disabled={loading}
            >
              {loading ? 'Memverifikasi...' : 'Masuk ke Workspace'}
            </button>
          </form>

          <p className="muted security-note">
            Token sesi hanya disimpan di memori selama halaman ini terbuka dan
            langsung dihapus saat Anda keluar atau memuat ulang halaman.
          </p>
        </section>
      </div>
    </main>
  );
}
