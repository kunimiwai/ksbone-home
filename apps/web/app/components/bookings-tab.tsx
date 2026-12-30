'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';

import { toArray } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import {
  ALL_STATUSES,
  STATUS_LABELS,
  formatDateTime,
  formatRupiah,
  shortId,
} from '../lib/format';
import type {
  AssignmentHistoryItem,
  Booking,
  BookingDetail,
  BookingStatus,
  StatusHistoryItem,
  TherapistOption,
} from '../lib/types';

function normalizeDetail(raw: unknown): BookingDetail | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const inner = (
    obj.booking && typeof obj.booking === 'object' ? obj.booking : obj
  ) as Booking & {
    statusHistory?: unknown;
    assignmentHistory?: unknown;
  };

  const statusHistoryRaw = Array.isArray(obj.statusHistory)
    ? obj.statusHistory
    : Array.isArray(inner.statusHistory)
      ? inner.statusHistory
      : [];
  const assignmentHistoryRaw = Array.isArray(obj.assignmentHistory)
    ? obj.assignmentHistory
    : Array.isArray(inner.assignmentHistory)
      ? inner.assignmentHistory
      : [];

  return {
    ...inner,
    statusHistory: statusHistoryRaw as StatusHistoryItem[],
    assignmentHistory: assignmentHistoryRaw as AssignmentHistoryItem[],
  };
}

export function BookingsTab() {
  const { apiFetch } = useAuth();

  const [bookings, setBookings] = useState<Booking[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<BookingStatus | 'ALL'>('ALL');

  const [therapists, setTherapists] = useState<TherapistOption[]>([]);
  const [therapistsError, setTherapistsError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<BookingDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [assignTherapistId, setAssignTherapistId] = useState('');
  const [assignReason, setAssignReason] = useState('');
  const [rescheduleAt, setRescheduleAt] = useState('');

  const detailReqRef = useRef(0);

  const loadBookings = useCallback(async () => {
    setListLoading(true);
    setListError(null);
    try {
      const data = await apiFetch<unknown>('/bookings');
      setBookings(toArray<Booking>(data));
    } catch (err) {
      setListError(
        err instanceof Error ? err.message : 'Gagal memuat daftar booking.',
      );
    } finally {
      setListLoading(false);
    }
  }, [apiFetch]);

  const loadTherapists = useCallback(async () => {
    setTherapistsError(null);
    try {
      const data = await apiFetch<unknown>('/users/therapists');
      setTherapists(toArray<TherapistOption>(data));
    } catch (err) {
      setTherapistsError(
        err instanceof Error
          ? err.message
          : 'Gagal memuat daftar fisioterapis aktif.',
      );
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadBookings();
    void loadTherapists();
  }, [loadBookings, loadTherapists]);

  const loadDetail = useCallback(
    async (id: string) => {
      const reqId = ++detailReqRef.current;
      setDetailLoading(true);
      setDetailError(null);
      try {
        const raw = await apiFetch<unknown>(`/bookings/${id}`);
        if (reqId !== detailReqRef.current) return;
        const normalized = normalizeDetail(raw);
        if (!normalized) {
          setDetailError('Data detail booking tidak valid.');
          setDetail(null);
        } else {
          setDetail(normalized);
        }
      } catch (err) {
        if (reqId !== detailReqRef.current) return;
        setDetail(null);
        setDetailError(
          err instanceof Error
            ? err.message
            : 'Gagal memuat detail booking.',
        );
      } finally {
        if (reqId === detailReqRef.current) {
          setDetailLoading(false);
        }
      }
    },
    [apiFetch],
  );

  useEffect(() => {
    if (!selectedId) return;
    setAssignTherapistId('');
    setAssignReason('');
    setRescheduleAt('');
    setActionError(null);
    setActionSuccess(null);
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const therapistMap = useMemo(
    () => new Map(therapists.map((t) => [t.id, t.fullName])),
    [therapists],
  );

  const filteredBookings = useMemo(() => {
    if (statusFilter === 'ALL') return bookings;
    return bookings.filter((b) => b.status === statusFilter);
  }, [bookings, statusFilter]);

  async function runAction(
    key: string,
    action: () => Promise<unknown>,
    successMessage: string,
  ): Promise<boolean> {
    if (!selectedId || actionBusy) return false;
    setActionBusy(key);
    setActionError(null);
    setActionSuccess(null);
    try {
      await action();
      setActionSuccess(successMessage);
      await Promise.all([loadDetail(selectedId), loadBookings()]);
      return true;
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Aksi gagal dilakukan. Silakan coba lagi.',
      );
      return false;
    } finally {
      setActionBusy(null);
    }
  }

  function handleAssignSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || actionBusy) return;

    const isReassign =
      detail.status === 'ASSIGNED' || Boolean(detail.therapistId);
    const reason = assignReason.trim();

    if (!assignTherapistId) {
      setActionError('Pilih fisioterapis terlebih dahulu.');
      return;
    }
    if (isReassign && !reason) {
      setActionError(
        'Alasan wajib diisi untuk penugasan ulang fisioterapis.',
      );
      return;
    }

    void runAction(
      'assign',
      () =>
        apiFetch(`/bookings/${detail.id}/assign`, {
          method: 'POST',
          body: {
            therapistId: assignTherapistId,
            ...(reason ? { reason } : {}),
          },
        }),
      isReassign
        ? 'Penugasan fisioterapis berhasil diperbarui.'
        : 'Fisioterapis berhasil ditugaskan.',
    ).then((ok) => {
      if (ok) {
        setAssignReason('');
        setAssignTherapistId('');
      }
    });
  }

  function handleRescheduleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || actionBusy) return;
    if (!rescheduleAt) {
      setActionError('Pilih tanggal dan jam jadwal baru terlebih dahulu.');
      return;
    }
    const date = new Date(rescheduleAt);
    if (Number.isNaN(date.getTime())) {
      setActionError('Format tanggal dan jam tidak valid.');
      return;
    }
    const iso = date.toISOString();
    void runAction(
      'reschedule',
      () =>
        apiFetch(`/bookings/${detail.id}/reschedule`, {
          method: 'POST',
          body: { scheduledAt: iso },
        }),
      'Jadwal booking berhasil diubah.',
    ).then((ok) => {
      if (ok) setRescheduleAt('');
    });
  }

  function handleCancel() {
    if (!detail || actionBusy) return;
    if (
      !window.confirm(
        'Batalkan booking ini? Status akan berubah menjadi Dibatalkan (CANCELLED).',
      )
    ) {
      return;
    }
    void runAction(
      'cancel',
      () =>
        apiFetch(`/bookings/${detail.id}/cancel`, {
          method: 'POST',
        }),
      'Booking berhasil dibatalkan.',
    );
  }

  function renderAssignBlock(current: BookingDetail) {
    const isReassign =
      current.status === 'ASSIGNED' || Boolean(current.therapistId);
    const currentName = current.therapistId
      ? therapistMap.get(current.therapistId)
      : undefined;

    return (
      <form className="sub-panel" onSubmit={handleAssignSubmit}>
        <h4 className="sub-title">
          {isReassign
            ? 'Penugasan Ulang Fisioterapis'
            : 'Tugaskan Fisioterapis'}
        </h4>
        {current.therapistId && (
          <p className="muted small-text">
            Fisioterapis saat ini:{' '}
            <strong>
              {currentName
                ? `${currentName} (${shortId(current.therapistId)})`
                : current.therapistId}
            </strong>
          </p>
        )}

        {therapistsError && (
          <div className="alert alert-warning" role="alert">
            <div className="alert-head">
              <span>{therapistsError}</span>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => void loadTherapists()}
              >
                Coba Lagi
              </button>
            </div>
          </div>
        )}

        <div className="field">
          <label htmlFor="assign-therapist">
            Fisioterapis aktif <span className="req">*</span>
          </label>
          <select
            id="assign-therapist"
            className="input"
            value={assignTherapistId}
            onChange={(e) => setAssignTherapistId(e.target.value)}
            required
            disabled={actionBusy !== null}
          >
            <option value="">— Pilih fisioterapis —</option>
            {therapists.map((t) => (
              <option key={t.id} value={t.id}>
                {t.fullName}
              </option>
            ))}
          </select>
          {therapists.length === 0 && !therapistsError && (
            <span className="hint">
              Tidak ada akun Fisioterapis aktif yang tersedia saat ini.
            </span>
          )}
        </div>

        <div className="field">
          <label htmlFor="assign-reason">
            {isReassign ? (
              <>
                Alasan penugasan ulang <span className="req">*</span>
              </>
            ) : (
              'Alasan / catatan penugasan (opsional)'
            )}
          </label>
          <textarea
            id="assign-reason"
            className="input"
            rows={2}
            maxLength={500}
            value={assignReason}
            onChange={(e) => setAssignReason(e.target.value)}
            placeholder={
              isReassign
                ? 'Contoh: Jadwal fisioterapis sebelumnya berbentrok'
                : 'Contoh: Penugasan awal sesuai area domisili'
            }
            required={isReassign}
            disabled={actionBusy !== null}
          />
          {isReassign && (
            <span className="hint">
              Wajib diisi karena booking sudah memiliki / pernah ditugaskan
              fisioterapis.
            </span>
          )}
        </div>

        <button
          type="submit"
          className={isReassign ? 'btn btn-secondary' : 'btn btn-primary'}
          disabled={actionBusy !== null || therapists.length === 0}
        >
          {actionBusy === 'assign'
            ? 'Menyimpan...'
            : isReassign
              ? 'Ganti Fisioterapis'
              : 'Tugaskan Fisioterapis'}
        </button>
      </form>
    );
  }

  function renderStatusLabel(status: BookingStatus | null | undefined): string {
    if (!status) return '-';
    return STATUS_LABELS[status] ?? status;
  }

  function renderHistoryStatus(item: StatusHistoryItem): string {
    const to = item.toStatus ?? item.status ?? null;
    const from = item.fromStatus ?? null;
    if (from && to) return `${renderStatusLabel(from)} → ${renderStatusLabel(to)}`;
    if (to) return renderStatusLabel(to);
    return 'Perubahan status';
  }

  const isAssignAllowed =
    detail?.status === 'CONFIRMED' || detail?.status === 'ASSIGNED';
  const canModifySchedule =
    detail?.status === 'REQUESTED' ||
    detail?.status === 'CONFIRMED' ||
    detail?.status === 'ASSIGNED';

  return (
    <section aria-label="Manajemen Booking">
      <div className="page-head">
        <div>
          <p className="eyebrow">MODUL OPERASIONAL</p>
          <h2 className="page-title">Booking</h2>
          <p className="page-desc">
            Pantau permintaan layanan, konfirmasi, penugasan fisioterapis, dan
            progres pelayanan pelanggan.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => {
            void loadBookings();
            void loadTherapists();
            if (selectedId) void loadDetail(selectedId);
          }}
          disabled={listLoading}
        >
          {listLoading ? 'Memuat...' : 'Muat Ulang'}
        </button>
      </div>

      {listError && (
        <div className="alert alert-error" role="alert">
          <div className="alert-head">
            <strong>Gagal memuat daftar booking</strong>
            <button
              type="button"
              className="alert-close"
              onClick={() => setListError(null)}
              aria-label="Tutup pesan kesalahan"
            >
              ×
            </button>
          </div>
          <p>{listError}</p>
        </div>
      )}

      <div className="workspace-grid booking-grid">
        <div className="stack">
          <div className="filter-pills" role="group" aria-label="Filter status booking">
            <button
              type="button"
              className={`pill-btn ${statusFilter === 'ALL' ? 'active' : ''}`}
              aria-pressed={statusFilter === 'ALL'}
              onClick={() => setStatusFilter('ALL')}
            >
              Semua ({bookings.length})
            </button>
            {ALL_STATUSES.map((status) => (
              <button
                key={status}
                type="button"
                className={`pill-btn ${statusFilter === status ? 'active' : ''}`}
                aria-pressed={statusFilter === status}
                onClick={() => setStatusFilter(status)}
              >
                {STATUS_LABELS[status]} (
                {bookings.filter((b) => b.status === status).length})
              </button>
            ))}
          </div>

          {listLoading ? (
            <div className="empty-state" role="status">
              <span className="spinner" aria-hidden="true" /> Memuat daftar booking...
            </div>
          ) : filteredBookings.length === 0 ? (
            <div className="empty-state">
              <p>
                {bookings.length === 0
                  ? 'Belum ada booking yang tercatat saat ini.'
                  : 'Tidak ada booking dengan status ini.'}
              </p>
            </div>
          ) : (
            <div className="stack">
              {filteredBookings.map((b) => {
                const tName = b.therapistId
                  ? therapistMap.get(b.therapistId)
                  : undefined;
                return (
                  <button
                    key={b.id}
                    type="button"
                    className={`booking-card ${
                      selectedId === b.id ? 'selected' : ''
                    }`}
                    onClick={() => setSelectedId(b.id)}
                    aria-pressed={selectedId === b.id}
                  >
                    <span className="item-top">
                      <span className="booking-service">
                        {b.serviceNameSnapshot || 'Layanan'}
                      </span>
                      <span className={`badge st-${b.status}`}>
                        {STATUS_LABELS[b.status] ?? b.status}
                      </span>
                    </span>
                    <span className="booking-meta">
                      <span>Jadwal: {formatDateTime(b.scheduledAt)}</span>
                      <span className="price-tag">
                        {formatRupiah(b.priceSnapshotIdr)}
                      </span>
                    </span>
                    <span className="booking-meta muted">
                      <span>
                        Fisioterapis:{' '}
                        {b.therapistId
                          ? (tName ?? shortId(b.therapistId))
                          : 'Belum ditugaskan'}
                      </span>
                      <span>ID: {shortId(b.id)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div>
          {!selectedId ? (
            <div className="card">
              <div className="empty-state">
                <p>
                  <strong>Pilih booking untuk melihat detail.</strong>
                  <br />
                  Klik salah satu kartu booking di sebelah kiri untuk memuat rincian,
                  riwayat status, riwayat penugasan, dan aksi yang tersedia.
                </p>
              </div>
            </div>
          ) : (
            <div className="card card-sticky detail-card">
              <div className="card-head-row">
                <div>
                  <h3 className="card-title">Detail Booking</h3>
                  <p className="muted card-sub mono">{selectedId}</p>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => void loadDetail(selectedId)}
                  disabled={detailLoading}
                >
                  Segarkan
                </button>
              </div>

              {detailLoading && !detail && (
                <div className="empty-state" role="status">
                  <span className="spinner" aria-hidden="true" /> Memuat detail booking...
                </div>
              )}

              {detailError && (
                <div className="alert alert-error" role="alert">
                  <div className="alert-head">
                    <strong>Gagal memuat detail</strong>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => void loadDetail(selectedId)}
                    >
                      Coba Lagi
                    </button>
                  </div>
                  <p>{detailError}</p>
                </div>
              )}

              {detail && (
                <>
                  {detailLoading && (
                    <p className="muted small-text" role="status">
                      Memperbarui detail...
                    </p>
                  )}

                  <div className="detail-status-line">
                    <span className={`badge st-${detail.status}`}>
                      {STATUS_LABELS[detail.status] ?? detail.status}
                    </span>
                    <span className="muted small-text">
                      Status: <code>{detail.status}</code>
                    </span>
                  </div>

                  <dl className="detail-grid">
                    <div>
                      <dt>Layanan (snapshot)</dt>
                      <dd>{detail.serviceNameSnapshot || '-'}</dd>
                    </div>
                    <div>
                      <dt>Harga (snapshot)</dt>
                      <dd className="price-tag">
                        {formatRupiah(detail.priceSnapshotIdr)}
                      </dd>
                    </div>
                    <div>
                      <dt>Durasi (snapshot)</dt>
                      <dd>
                        {detail.serviceDurationMinutesSnapshot != null
                          ? `${detail.serviceDurationMinutesSnapshot} menit`
                          : '-'}
                      </dd>
                    </div>
                    <div>
                      <dt>Jadwal layanan</dt>
                      <dd>{formatDateTime(detail.scheduledAt)}</dd>
                    </div>
                    {detail.serviceDescriptionSnapshot && (
                      <div className="span-2">
                        <dt>Deskripsi layanan (snapshot)</dt>
                        <dd className="pre-wrap">
                          {detail.serviceDescriptionSnapshot}
                        </dd>
                      </div>
                    )}
                    <div className="span-2">
                      <dt>Alamat pelanggan</dt>
                      <dd className="pre-wrap">{detail.address || '-'}</dd>
                    </div>
                    <div className="span-2">
                      <dt>Catatan booking</dt>
                      <dd className="pre-wrap">{detail.notes || '-'}</dd>
                    </div>
                    <div>
                      <dt>ID Pelanggan</dt>
                      <dd className="break-all">{detail.customerId}</dd>
                    </div>
                    <div>
                      <dt>Fisioterapis saat ini</dt>
                      <dd className="break-all">
                        {detail.therapistId
                          ? therapistMap.get(detail.therapistId)
                            ? `${therapistMap.get(detail.therapistId)} (${detail.therapistId})`
                            : detail.therapistId
                          : 'Belum ditugaskan'}
                      </dd>
                    </div>
                    <div>
                      <dt>Dibuat</dt>
                      <dd>{formatDateTime(detail.createdAt)}</dd>
                    </div>
                    <div>
                      <dt>Terakhir diubah</dt>
                      <dd>{formatDateTime(detail.updatedAt)}</dd>
                    </div>
                  </dl>

                  <div className="action-box" aria-label="Aksi operasional">
                    <h4 className="sub-title">Aksi Operasional</h4>

                    {actionError && (
                      <div className="alert alert-error" role="alert">
                        <div className="alert-head">
                          <strong>Aksi gagal</strong>
                          <button
                            type="button"
                            className="alert-close"
                            onClick={() => setActionError(null)}
                            aria-label="Tutup pesan kesalahan aksi"
                          >
                            ×
                          </button>
                        </div>
                        <p>{actionError}</p>
                      </div>
                    )}

                    {actionSuccess && (
                      <div className="alert alert-success" role="status">
                        <div className="alert-head">
                          <span>{actionSuccess}</span>
                          <button
                            type="button"
                            className="alert-close"
                            onClick={() => setActionSuccess(null)}
                            aria-label="Tutup pesan sukses aksi"
                          >
                            ×
                          </button>
                        </div>
                      </div>
                    )}

                    {detail.status === 'REQUESTED' && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={actionBusy !== null}
                        onClick={() =>
                          void runAction(
                            'confirm',
                            () =>
                              apiFetch(`/bookings/${detail.id}/status`, {
                                method: 'PATCH',
                                body: { status: 'CONFIRMED' },
                              }),
                            'Booking berhasil dikonfirmasi.',
                          )
                        }
                      >
                        {actionBusy === 'confirm'
                          ? 'Mengonfirmasi...'
                          : 'Konfirmasi Booking'}
                      </button>
                    )}

                    {isAssignAllowed && renderAssignBlock(detail)}

                    {detail.status === 'ASSIGNED' && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={actionBusy !== null}
                        onClick={() =>
                          void runAction(
                            'start',
                            () =>
                              apiFetch(`/bookings/${detail.id}/status`, {
                                method: 'PATCH',
                                body: { status: 'IN_PROGRESS' },
                              }),
                            'Layanan berhasil dimulai (IN_PROGRESS).',
                          )
                        }
                      >
                        {actionBusy === 'start'
                          ? 'Memproses...'
                          : 'Mulai Pelayanan'}
                      </button>
                    )}

                    {detail.status === 'IN_PROGRESS' && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={actionBusy !== null}
                        onClick={() =>
                          void runAction(
                            'complete',
                            () =>
                              apiFetch(`/bookings/${detail.id}/status`, {
                                method: 'PATCH',
                                body: { status: 'COMPLETED' },
                              }),
                            'Booking berhasil ditandai selesai (COMPLETED).',
                          )
                        }
                      >
                        {actionBusy === 'complete'
                          ? 'Memproses...'
                          : 'Tandai Selesai'}
                      </button>
                    )}

                    {canModifySchedule && (
                      <>
                        <details className="details-box">
                          <summary>Jadwalkan Ulang Jadwal Layanan</summary>
                          <form
                            className="details-body"
                            onSubmit={handleRescheduleSubmit}
                          >
                            <div className="field">
                              <label htmlFor="reschedule-at">
                                Tanggal &amp; jam baru <span className="req">*</span>
                              </label>
                              <input
                                id="reschedule-at"
                                className="input"
                                type="datetime-local"
                                value={rescheduleAt}
                                onChange={(e) => setRescheduleAt(e.target.value)}
                                required
                                disabled={actionBusy !== null}
                              />
                            </div>
                            <button
                              type="submit"
                              className="btn btn-secondary btn-sm"
                              disabled={actionBusy !== null}
                            >
                              {actionBusy === 'reschedule'
                                ? 'Menyimpan jadwal...'
                                : 'Simpan Jadwal Baru'}
                            </button>
                          </form>
                        </details>

                        <button
                          type="button"
                          className="btn btn-danger-outline"
                          disabled={actionBusy !== null}
                          onClick={handleCancel}
                        >
                          {actionBusy === 'cancel'
                            ? 'Membatalkan...'
                            : 'Batalkan Booking'}
                        </button>
                      </>
                    )}

                    {detail.status === 'COMPLETED' ||
                    detail.status === 'CANCELLED' ? (
                      <p className="muted small-text">
                        Tidak ada aksi operasional yang tersedia untuk status{' '}
                        {STATUS_LABELS[detail.status]} ({detail.status}).
                      </p>
                    ) : null}
                  </div>

                  <div className="history-section">
                    <h4 className="sub-title">Riwayat Status</h4>
                    {detail.statusHistory.length === 0 ? (
                      <p className="muted small-text">
                        Belum ada riwayat perubahan status.
                      </p>
                    ) : (
                      <ol className="timeline">
                        {detail.statusHistory.map((item, index) => {
                          const note =
                            item.note ?? item.reason ?? item.notes ?? null;
                          const actor = item.actorId ?? item.changedById ?? null;
                          return (
                            <li
                              key={item.id ?? `${index}-${item.createdAt ?? ''}`}
                              className="timeline-item"
                            >
                              <p className="timeline-title">
                                {renderHistoryStatus(item)}
                              </p>
                              <p className="muted small-text">
                                {formatDateTime(item.changedAt ?? item.createdAt)}
                                {actor ? ` · Oleh: ${shortId(actor)}` : ''}
                              </p>
                              {note && <p className="small-text">{note}</p>}
                            </li>
                          );
                        })}
                      </ol>
                    )}
                  </div>

                  <div className="history-section">
                    <h4 className="sub-title">Riwayat Penugasan Fisioterapis</h4>
                    {detail.assignmentHistory.length === 0 ? (
                      <p className="muted small-text">
                        Belum ada riwayat penugasan fisioterapis.
                      </p>
                    ) : (
                      <div className="stack-sm">
                        {detail.assignmentHistory.map(
                          (a: AssignmentHistoryItem) => (
                            <div key={a.id} className="assign-item">
                              <div className="item-top">
                                <strong className="small-text break-all">
                                  {therapistMap.get(a.therapistId)
                                    ? therapistMap.get(a.therapistId)
                                    : a.therapistId}
                                </strong>
                                <span
                                  className={`badge ${
                                    a.endedAt ? 'badge-gray' : 'badge-teal'
                                  }`}
                                >
                                  {a.endedAt ? 'Berakhir' : 'Aktif'}
                                </span>
                              </div>
                              <p className="muted small-text break-all">
                                ID Fisioterapis: {a.therapistId}
                              </p>
                              <p className="small-text">
                                <strong>Alasan:</strong> {a.reason || '-'}
                              </p>
                              <p className="small-text">
                                <strong>Ditugaskan:</strong>{' '}
                                {formatDateTime(a.assignedAt)}
                              </p>
                              <p className="small-text">
                                <strong>Berakhir:</strong>{' '}
                                {a.endedAt
                                  ? formatDateTime(a.endedAt)
                                  : 'Masih aktif'}
                              </p>
                              {a.endedReason && (
                                <p className="small-text">
                                  <strong>Alasan berakhir:</strong> {a.endedReason}
                                </p>
                              )}
                              <p className="muted small-text break-all">
                                Ditetapkan oleh:{' '}
                                {a.assignedById ??
                                  'Tidak tercatat (migrasi data lama)'}
                              </p>
                            </div>
                          ),
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
