'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';

import { toArray } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { formatDateTime, formatRupiah } from '../lib/format';
import type { Service } from '../lib/types';

type ServiceFormState = {
  name: string;
  description: string;
  durationMinutes: string;
  priceIdr: string;
  active: boolean;
};

const EMPTY_FORM: ServiceFormState = {
  name: '',
  description: '',
  durationMinutes: '',
  priceIdr: '',
  active: true,
};

type FilterMode = 'ALL' | 'ACTIVE' | 'INACTIVE';

export function ServicesTab() {
  const { apiFetch } = useAuth();
  const [services, setServices] = useState<Service[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterMode>('ALL');

  const [editing, setEditing] = useState<Service | null>(null);
  const [form, setForm] = useState<ServiceFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const formCardRef = useRef<HTMLDivElement | null>(null);

  const loadServices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<unknown>('/services?includeInactive=true');
      setServices(toArray<Service>(data));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Gagal memuat daftar layanan.',
      );
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadServices();
  }, [loadServices]);

  const filtered = useMemo(() => {
    if (filter === 'ACTIVE') return services.filter((s) => s.active);
    if (filter === 'INACTIVE') return services.filter((s) => !s.active);
    return services;
  }, [services, filter]);

  function startEdit(service: Service) {
    setEditing(service);
    setForm({
      name: service.name,
      description: service.description ?? '',
      durationMinutes: String(service.durationMinutes),
      priceIdr: String(service.priceIdr),
      active: service.active,
    });
    setFormError(null);
    setSuccess(null);
    formCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function resetForm() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setFormError(null);
    setSuccess(null);

    const name = form.name.trim();
    const description = form.description.trim();
    const duration = Number(form.durationMinutes);
    const price = Number(form.priceIdr);

    if (name.length < 2 || name.length > 120) {
      setFormError('Nama layanan harus terdiri dari 2 sampai 120 karakter.');
      return;
    }
    if (description.length > 2000) {
      setFormError('Deskripsi layanan tidak boleh melebihi 2000 karakter.');
      return;
    }
    if (
      form.durationMinutes.trim() === '' ||
      !Number.isInteger(duration) ||
      duration < 1 ||
      duration > 1440
    ) {
      setFormError('Durasi harus berupa bilangan bulat antara 1 sampai 1440 menit.');
      return;
    }
    if (form.priceIdr.trim() === '' || !Number.isInteger(price) || price < 0) {
      setFormError('Harga harus berupa bilangan bulat IDR (rupiah) minimal 0.');
      return;
    }

    setSaving(true);
    try {
      if (editing) {
        const body: Record<string, string | number | boolean> = {};
        if (name !== editing.name) body.name = name;
        if (description !== (editing.description ?? '')) {
          body.description = description;
        }
        if (duration !== editing.durationMinutes) {
          body.durationMinutes = duration;
        }
        if (price !== editing.priceIdr) body.priceIdr = price;
        if (form.active !== editing.active) body.active = form.active;

        if (Object.keys(body).length === 0) {
          setFormError('Tidak ada perubahan data untuk disimpan.');
          return;
        }

        await apiFetch<Service>(`/services/${editing.id}`, {
          method: 'PATCH',
          body,
        });
        setSuccess(`Layanan "${name}" berhasil diperbarui.`);
      } else {
        await apiFetch<Service>('/services', {
          method: 'POST',
          body: {
            name,
            ...(description ? { description } : {}),
            durationMinutes: duration,
            priceIdr: price,
            active: form.active,
          },
        });
        setSuccess(`Layanan baru "${name}" berhasil ditambahkan.`);
      }
      resetForm();
      await loadServices();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Gagal menyimpan layanan.',
      );
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(service: Service) {
    setTogglingId(service.id);
    setError(null);
    setSuccess(null);
    try {
      const updated = await apiFetch<Service>(`/services/${service.id}`, {
        method: 'PATCH',
        body: { active: !service.active },
      });
      setServices((prev) =>
        prev.map((item) =>
          item.id === service.id
            ? { ...item, ...updated, active: !service.active }
            : item,
        ),
      );
      setSuccess(
        service.active
          ? `Layanan "${service.name}" telah dinonaktifkan.`
          : `Layanan "${service.name}" telah diaktifkan kembali.`,
      );
      if (editing?.id === service.id) {
        setForm((prev) => ({ ...prev, active: !service.active }));
        setEditing((prev) =>
          prev ? { ...prev, active: !service.active } : null,
        );
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Gagal mengubah status layanan.',
      );
    } finally {
      setTogglingId(null);
    }
  }

  const previewPrice = Number(form.priceIdr);
  const showPreview =
    form.priceIdr.trim() !== '' &&
    Number.isInteger(previewPrice) &&
    previewPrice >= 0;

  return (
    <section aria-label="Katalog Layanan">
      <div className="page-head">
        <div>
          <p className="eyebrow">MODUL OPERASIONAL</p>
          <h2 className="page-title">Katalog Layanan</h2>
          <p className="page-desc">
            Kelola daftar layanan, durasi, harga manual, serta status aktif/nonaktif.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => void loadServices()}
          disabled={loading}
        >
          {loading ? 'Memuat...' : 'Muat Ulang'}
        </button>
      </div>

      <div className="alert alert-info" role="note">
        <strong>Catatan katalog operasional:</strong> Harga yang diisi admin adalah
        input manual (bukan tarif resmi ter-seed). Katalog ini tidak menambah klaim
        klinis, diagnosis, maupun protokol otomatis. Layanan tidak dihapus permanen —
        gunakan status nonaktif untuk menyembunyikannya dari pemesanan baru.
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <div className="alert-head">
            <strong>Gagal memuat / memproses layanan</strong>
            <button
              type="button"
              className="alert-close"
              onClick={() => setError(null)}
              aria-label="Tutup pesan kesalahan"
            >
              ×
            </button>
          </div>
          <p>{error}</p>
        </div>
      )}

      {success && (
        <div className="alert alert-success" role="status">
          <div className="alert-head">
            <span>{success}</span>
            <button
              type="button"
              className="alert-close"
              onClick={() => setSuccess(null)}
              aria-label="Tutup pesan sukses"
            >
              ×
            </button>
          </div>
        </div>
      )}

      <div className="workspace-grid">
        <div className="stack">
          <div className="toolbar">
            <div className="filter-pills" role="group" aria-label="Filter status layanan">
              {(
                [
                  ['ALL', `Semua (${services.length})`],
                  ['ACTIVE', `Aktif (${services.filter((s) => s.active).length})`],
                  [
                    'INACTIVE',
                    `Nonaktif (${services.filter((s) => !s.active).length})`,
                  ],
                ] as Array<[FilterMode, string]>
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  className={`pill-btn ${filter === mode ? 'active' : ''}`}
                  aria-pressed={filter === mode}
                  onClick={() => setFilter(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="empty-state" role="status">
              <span className="spinner" aria-hidden="true" /> Memuat katalog layanan...
            </div>
          ) : filtered.length === 0 ? (
            <div className="empty-state">
              <p>
                {services.length === 0
                  ? 'Belum ada layanan di katalog. Tambahkan layanan pertama melalui formulir di samping.'
                  : 'Tidak ada layanan yang sesuai dengan filter ini.'}
              </p>
            </div>
          ) : (
            <div className="stack">
              {filtered.map((service) => (
                <article
                  key={service.id}
                  className={`card service-item ${
                    !service.active ? 'is-inactive' : ''
                  } ${editing?.id === service.id ? 'is-editing' : ''}`}
                >
                  <div className="item-top">
                    <h3 className="item-title">{service.name}</h3>
                    <span
                      className={`badge ${
                        service.active ? 'badge-teal' : 'badge-gray'
                      }`}
                    >
                      {service.active ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </div>
                  <p className="item-desc">
                    {service.description?.trim()
                      ? service.description
                      : 'Tidak ada deskripsi layanan.'}
                  </p>
                  <div className="meta-row">
                    <span>
                      <strong>Durasi:</strong> {service.durationMinutes} menit
                    </span>
                    <span className="price-tag">
                      {formatRupiah(service.priceIdr)}
                    </span>
                  </div>
                  <p className="muted item-foot">
                    Dibuat {formatDateTime(service.createdAt)} · ID {service.id}
                  </p>
                  <div className="action-row">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => startEdit(service)}
                    >
                      Edit Layanan
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => void toggleActive(service)}
                      disabled={togglingId === service.id}
                    >
                      {togglingId === service.id
                        ? 'Menyimpan...'
                        : service.active
                          ? 'Nonaktifkan'
                          : 'Aktifkan'}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>

        <div ref={formCardRef} className="card card-sticky">
          <div className="card-head-row">
            <div>
              <h3 className="card-title">
                {editing ? 'Edit Layanan' : 'Tambah Layanan Baru'}
              </h3>
              <p className="muted card-sub">
                {editing
                  ? `Mengubah data "${editing.name}"`
                  : 'Isi rincian layanan yang akan ditawarkan.'}
              </p>
            </div>
            {editing && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={resetForm}
                disabled={saving}
              >
                Batal Edit
              </button>
            )}
          </div>

          {formError && (
            <div className="alert alert-error" role="alert">
              {formError}
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <div className="field">
              <label htmlFor="service-name">
                Nama layanan <span className="req">*</span>
              </label>
              <input
                id="service-name"
                className="input"
                type="text"
                minLength={2}
                maxLength={120}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Contoh: Terapi Fisik di Rumah"
                required
                disabled={saving}
              />
              <span className="hint">2–120 karakter.</span>
            </div>

            <div className="field">
              <label htmlFor="service-description">
                Deskripsi (opsional)
              </label>
              <textarea
                id="service-description"
                className="input"
                rows={4}
                maxLength={2000}
                value={form.description}
                onChange={(e) =>
                  setForm({ ...form, description: e.target.value })
                }
                placeholder="Deskripsi layanan untuk informasi pelanggan"
                disabled={saving}
              />
              <span className="hint">
                {form.description.length}/2000 karakter (maks. 2000).
              </span>
            </div>

            <div className="form-row">
              <div className="field">
                <label htmlFor="service-duration">
                  Durasi (menit) <span className="req">*</span>
                </label>
                <input
                  id="service-duration"
                  className="input"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={1440}
                  step={1}
                  value={form.durationMinutes}
                  onChange={(e) =>
                    setForm({ ...form, durationMinutes: e.target.value })
                  }
                  placeholder="60"
                  required
                  disabled={saving}
                />
                <span className="hint">Bilangan bulat 1–1440.</span>
              </div>

              <div className="field">
                <label htmlFor="service-price">
                  Harga (IDR bulat) <span className="req">*</span>
                </label>
                <input
                  id="service-price"
                  className="input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  value={form.priceIdr}
                  onChange={(e) =>
                    setForm({ ...form, priceIdr: e.target.value })
                  }
                  placeholder="250000"
                  required
                  disabled={saving}
                />
                <span className="hint">Tanpa desimal, minimal 0.</span>
              </div>
            </div>

            {showPreview && (
              <p className="price-preview">
                Harga ditampilkan sebagai:{' '}
                <strong>{formatRupiah(previewPrice)}</strong>
              </p>
            )}

            <div className="field">
              <label htmlFor="service-active" className="checkbox-label">
                <input
                  id="service-active"
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) =>
                    setForm({ ...form, active: e.target.checked })
                  }
                  disabled={saving}
                />
                Layanan aktif dan dapat dipesan
              </label>
            </div>

            <div className="action-row">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={saving}
              >
                {saving
                  ? 'Menyimpan...'
                  : editing
                    ? 'Simpan Perubahan'
                    : 'Tambah Layanan'}
              </button>
              {editing && (
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={resetForm}
                  disabled={saving}
                >
                  Batal
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}
