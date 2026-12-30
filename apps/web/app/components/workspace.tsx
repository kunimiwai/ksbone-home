'use client';

import { useState } from 'react';

import { useAuth } from '../lib/auth-context';
import { ROLE_LABELS } from '../lib/format';
import { isOpsRole } from '../lib/types';
import { BookingsTab } from './bookings-tab';
import { ClinicalTab } from './clinical-tab';
import { ServicesTab } from './services-tab';

type TabKey = 'services' | 'bookings' | 'clinical';

export function Workspace() {
  const { session, logout } = useAuth();
  const [activeTab, setActiveTab] = useState<TabKey>('services');

  if (!session || !isOpsRole(session.user.role)) {
    return (
      <main className="shell">
        <section className="panel" role="alert">
          <p className="eyebrow">AKSES DITOLAK</p>
          <h1 className="denied-title">Akses ke workspace ditolak</h1>
          <p className="lead">
            Workspace operasional ini hanya dapat digunakan oleh peran ADMIN dan
            SUPERADMIN. Tidak ada menu maupun data booking yang ditampilkan.
          </p>
          <button type="button" className="btn btn-primary" onClick={logout}>
            Keluar dari Sesi
          </button>
        </section>
      </main>
    );
  }

  const { user } = session;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              K
            </span>
            <div>
              <div className="brand-title">KSBONE Home</div>
              <div className="brand-sub">Back-office Operasional</div>
            </div>
          </div>

          <div className="user-box">
            <div className="user-meta">
              <div className="user-name">{user.fullName}</div>
              <div className="user-sub">
                {user.email} ·{' '}
                <span className="role-badge">
                  {ROLE_LABELS[user.role] ?? user.role} ({user.role})
                </span>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-outline"
              onClick={logout}
            >
              Keluar
            </button>
          </div>
        </div>

        <nav className="app-nav" aria-label="Menu utama">
          <div className="app-nav-inner">
            <button
              type="button"
              className="nav-btn"
              aria-current={activeTab === 'services' ? 'page' : undefined}
              onClick={() => setActiveTab('services')}
            >
              Katalog Layanan
            </button>
            <button
              type="button"
              className="nav-btn"
              aria-current={activeTab === 'bookings' ? 'page' : undefined}
              onClick={() => setActiveTab('bookings')}
            >
              Booking
            </button>
            <button
              type="button"
              className="nav-btn"
              aria-current={activeTab === 'clinical' ? 'page' : undefined}
              onClick={() => setActiveTab('clinical')}
            >
              Klinik
            </button>
          </div>
        </nav>
      </header>

      <main className="main-wrap">
        {activeTab === 'services' ? (
          <ServicesTab />
        ) : activeTab === 'bookings' ? (
          <BookingsTab />
        ) : (
          <ClinicalTab />
        )}
      </main>
    </div>
  );
}
