'use client';

import { useState } from 'react';

import { useAuth } from '../lib/auth-context';
import { ROLE_LABELS } from '../lib/format';
import { canViewReports, isClinicalRole, isOpsRole } from '../lib/types';
import { BookingsTab } from './bookings-tab';
import { ClinicalTab } from './clinical-tab';
import { FinanceTab } from './finance-tab';
import { ServicesTab } from './services-tab';

type TabKey = 'services' | 'bookings' | 'clinical' | 'finance';

export function Workspace() {
  const { session, logout } = useAuth();
  const role = session?.user.role;
  const [activeTab, setActiveTab] = useState<TabKey>(
    role === 'FAT' || role === 'MANAGEMENT' ? 'finance' : 'services',
  );

  if (!session || !isOpsRole(role)) {
    return (
      <main className="shell">
        <section className="panel" role="alert">
          <p className="eyebrow">AKSES DITOLAK</p>
          <h1 className="denied-title">Akses ke workspace ditolak</h1>
          <p className="lead">
            Workspace ini hanya untuk peran operasional/back-office yang berwenang.
            Tidak ada data yang ditampilkan.
          </p>
          <button type="button" className="btn btn-primary" onClick={logout}>
            Keluar
          </button>
        </section>
      </main>
    );
  }

  const tabs: { key: TabKey; label: string; show: boolean }[] = [
    { key: 'services', label: 'Katalog Layanan', show: isClinicalRole(role) },
    { key: 'bookings', label: 'Booking', show: isClinicalRole(role) },
    { key: 'clinical', label: 'Klinik', show: isClinicalRole(role) },
    { key: 'finance', label: role === 'MANAGEMENT' ? 'Laporan Keuangan' : 'Keuangan', show: canViewReports(role) || role === 'FAT' || isClinicalRole(role) },
  ];
  const visibleTabs = tabs.filter((t) => t.show);
  const current = visibleTabs.some((t) => t.key === activeTab) ? activeTab : visibleTabs[0]?.key ?? 'finance';

  return (
    <main className="shell">
      <section className="panel">
        <header className="workspace-header">
          <div>
            <p className="eyebrow">WORKSPACE OPERASIONAL</p>
            <h1 className="workspace-title">KS Bone Home</h1>
            <p className="workspace-subtitle">
              {session.user.fullName} · {ROLE_LABELS[session.user.role] ?? session.user.role}
            </p>
          </div>
          <button type="button" className="btn btn-secondary" onClick={logout}>
            Keluar
          </button>
        </header>

        <nav className="tab-row" aria-label="Area kerja">
          {visibleTabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={`tab-btn${current === tab.key ? ' active' : ''}`}
              onClick={() => setActiveTab(tab.key)}
              aria-current={current === tab.key ? 'page' : undefined}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </section>

      {current === 'services' ? <ServicesTab /> : null}
      {current === 'bookings' ? <BookingsTab /> : null}
      {current === 'clinical' ? <ClinicalTab /> : null}
      {current === 'finance' ? <FinanceTab /> : null}
    </main>
  );
}
