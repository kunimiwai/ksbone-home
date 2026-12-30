'use client';

import { useCallback, useEffect, useState } from 'react';

import { toArray } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import {
  ENCOUNTER_STATUS_LABELS,
  STATUS_LABELS,
  formatDateTime,
  shortId,
} from '../lib/format';
import type { EncounterOperational } from '../lib/types';

export function ClinicalTab() {
  const { apiFetch } = useAuth();

  const [encounters, setEncounters] = useState<EncounterOperational[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadEncounters = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<unknown>('/encounters');
      setEncounters(toArray<EncounterOperational>(data));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Gagal memuat daftar data klinik.',
      );
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadEncounters();
  }, [loadEncounters]);

  return (
    <section aria-label="Data Klinik Operasional">
      <div className="page-head">
        <div>
          <p className="eyebrow">MODUL OPERASIONAL</p>
          <h2 className="page-title">Klinik</h2>
          <p className="page-desc">
            Pantau status operasional encounter per booking. Tampilan ini hanya
            menampilkan metadata operasional.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => void loadEncounters()}
          disabled={loading}
        >
          {loading ? 'Memuat...' : 'Muat Ulang'}
        </button>
      </div>

      <div className="alert alert-info" role="note">
        <strong>Catatan privasi klinis:</strong> Konten dokumentasi klinis
        (asesmen dan progres) sengaja tidak ditampilkan di back-office.
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <div className="alert-head">
            <strong>Gagal memuat data klinik</strong>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => void loadEncounters()}
            >
              Coba Lagi
            </button>
          </div>
          <p>{error}</p>
        </div>
      )}

      {loading ? (
        <div className="empty-state" role="status">
          <span className="spinner" aria-hidden="true" /> Memuat data klinik...
        </div>
      ) : encounters.length === 0 ? (
        <div className="empty-state">
          <p>Belum ada data encounter yang tercatat saat ini.</p>
        </div>
      ) : (
        <div className="card clinical-card">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Encounter</th>
                  <th scope="col">Booking</th>
                  <th scope="col">Status Encounter</th>
                  <th scope="col">Fisioterapis</th>
                  <th scope="col">Pelanggan</th>
                  <th scope="col">Rilis Progres</th>
                  <th scope="col">Waktu</th>
                </tr>
              </thead>
              <tbody>
                {encounters.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className="table-primary">{shortId(item.id)}</div>
                      <div className="muted small-text mono">{item.id}</div>
                    </td>
                    <td>
                      <div className="table-primary">
                        {item.booking?.serviceNameSnapshot || 'Layanan'}
                      </div>
                      <div className="muted small-text">
                        {shortId(item.bookingId)} ·{' '}
                        {item.booking?.status
                          ? (STATUS_LABELS[item.booking.status] ?? item.booking.status)
                          : '-'}
                      </div>
                      <div className="muted small-text">
                        Jadwal:{' '}
                        {formatDateTime(item.booking?.scheduledAt ?? null)}
                      </div>
                    </td>
                    <td>
                      <span className={`badge st-${item.status}`}>
                        {ENCOUNTER_STATUS_LABELS[item.status] ?? item.status}
                      </span>
                    </td>
                    <td>
                      <span className="mono small-text">
                        {shortId(item.therapistId)}
                      </span>
                    </td>
                    <td>
                      <span className="mono small-text">
                        {shortId(item.customerId)}
                      </span>
                    </td>
                    <td>
                      {item.releasedProgressVersion != null ? (
                        <span className="badge badge-teal">
                          Versi {item.releasedProgressVersion}
                        </span>
                      ) : (
                        <span className="muted small-text">Belum dibagikan</span>
                      )}
                    </td>
                    <td>
                      <div className="small-text">
                        <strong>Dibuat:</strong> {formatDateTime(item.createdAt)}
                      </div>
                      {item.completedAt && (
                        <div className="small-text">
                          <strong>Selesai:</strong>{' '}
                          {formatDateTime(item.completedAt)}
                        </div>
                      )}
                      {item.cancelledAt && (
                        <div className="small-text">
                          <strong>Dibatalkan:</strong>{' '}
                          {formatDateTime(item.cancelledAt)}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
