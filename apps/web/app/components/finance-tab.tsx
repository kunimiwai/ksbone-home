'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';

import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { formatDateTime, formatRupiah, PAYMENT_STATUS_LABELS, REFUND_STATUS_LABELS, SUBMISSION_STATUS_LABELS } from '../lib/format';
import type { FinancePolicy, Payment, PaymentMethod, PaymentReport, Refund, RefundStatus, SubmissionStatus, UserRole } from '../lib/types';

const PAYMENT_STATUSES = ['PENDING','PAID','FAILED','REFUNDED','VERIFIED','REJECTED','CANCELLED','PARTIALLY_REFUNDED'] as const;

function badge(status: string) {
  const map: Record<string,string> = { PENDING:'pending', VERIFIED:'confirmed', PAID:'completed', COMPLETED:'completed', APPROVED:'assigned', PROCESSING:'in-progress', REJECTED:'cancelled', FAILED:'cancelled', CANCELLED:'cancelled', REFUNDED:'assigned', PARTIALLY_REFUNDED:'assigned', REQUESTED:'pending' };
  return <span className={`status-badge status-${map[status] ?? 'pending'}`}>{PAYMENT_STATUS_LABELS[status] ?? SUBMISSION_STATUS_LABELS[status] ?? REFUND_STATUS_LABELS[status] ?? status}</span>;
}

function errMsg(err: unknown) {
  if (err instanceof ApiError) return err.message;
  return err instanceof Error ? err.message : 'Terjadi kesalahan.';
}

export function FinanceTab() {
  const { session, apiFetch } = useAuth();
  const role = session?.user.role as UserRole | undefined;
  const isFat = role === 'FAT';
  const isMgmt = role === 'MANAGEMENT';
  const isAdmin = role === 'ADMIN' || role === 'SUPERADMIN';

  const [section, setSection] = useState<'transactions'|'methods'|'policy'|'report'>(isMgmt ? 'report' : 'transactions');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // report
  const [report, setReport] = useState<PaymentReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // payments
  const [payments, setPayments] = useState<Payment[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [selected, setSelected] = useState<Payment | null>(null);
  const [methodFilter, setMethodFilter] = useState('');
  const [refFilter, setRefFilter] = useState('');

  // methods
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [methodsLoading, setMethodsLoading] = useState(false);
  const [methodForm, setMethodForm] = useState({ code:'', name:'', instructions:'', requiresProof:false, sortOrder:0, active:true });

  // policy
  const [policy, setPolicy] = useState<FinancePolicy | null>(null);
  const [policyRoles, setPolicyRoles] = useState<string[]>([]);

  // actions
  const [rejectReason, setRejectReason] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [payoutRef, setPayoutRef] = useState('');
  const [busy, setBusy] = useState(false);

  const loadReport = useCallback(async () => {
    if (!session || (!isFat && !isMgmt)) return;
    setReportLoading(true); setError(null);
    try {
      const params = new URLSearchParams();
      if (from) params.set('from', new Date(from).toISOString());
      if (to) params.set('to', new Date(to).toISOString());
      if (statusFilter) params.set('status', statusFilter);
      const q = params.toString();
      setReport(await apiFetch<PaymentReport>(`/payments/reports/summary${q ? `?${q}` : ''}`, {}));
    } catch (e) { setError(errMsg(e)); } finally { setReportLoading(false); }
  }, [session, isFat, isMgmt, from, to, statusFilter]);

  const loadPayments = useCallback(async () => {
    if (!session || isMgmt) return;
    setPaymentsLoading(true); setError(null);
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      if (isFat && methodFilter) params.set('methodId', methodFilter);
      if (isFat && refFilter.trim()) params.set('reference', refFilter.trim());
      const q = params.toString();
      const data = await apiFetch<Payment[]>(`/payments${q ? `?${q}` : ''}`, {});
      setPayments(data);
      if (selected) {
        const fresh = data.find((p) => p.id === selected.id) ?? null;
        setSelected(fresh);
      }
    } catch (e) { setError(errMsg(e)); } finally { setPaymentsLoading(false); }
  }, [session, isMgmt, isFat, statusFilter, methodFilter, refFilter, selected?.id]);

  const loadMethods = useCallback(async () => {
    if (!session || !isFat) return;
    setMethodsLoading(true);
    try { setMethods(await apiFetch<PaymentMethod[]>('/payments/methods', {})); } catch (e) { setError(errMsg(e)); } finally { setMethodsLoading(false); }
  }, [session, isFat]);

  const loadPolicy = useCallback(async () => {
    if (!session || !isFat) return;
    try {
      const p = await apiFetch<FinancePolicy>('/payments/finance-policy', {});
      setPolicy(p); setPolicyRoles(p.refundApproverRoles ?? []);
    } catch (e) { setError(errMsg(e)); }
  }, [session, isFat]);

  useEffect(() => { if (section === 'report') void loadReport(); }, [section, loadReport]);
  useEffect(() => { if (section === 'transactions') void loadPayments(); }, [section, loadPayments]);
  useEffect(() => { if (section === 'methods') void loadMethods(); }, [section, loadMethods]);
  useEffect(() => { if (section === 'policy') void loadPolicy(); }, [section, loadPolicy]);

  async function run(action: () => Promise<void>, ok: string) {
    setBusy(true); setError(null); setNotice(null);
    try { await action(); setNotice(ok); await loadPayments(); if (section==='report') await loadReport(); if (section==='methods') await loadMethods(); if (section==='policy') await loadPolicy(); }
    catch (e) { setError(errMsg(e)); }
    finally { setBusy(false); }
  }

  async function submitMethod(e: FormEvent) {
    e.preventDefault();
    await run(() => apiFetch('/payments/methods', { method:'POST',  body: methodForm }), 'Metode pembayaran dibuat.');
    setMethodForm({ code:'', name:'', instructions:'', requiresProof:false, sortOrder:0, active:true });
  }
  async function savePolicy(e: FormEvent) {
    e.preventDefault();
    await run(() => apiFetch('/payments/finance-policy', { method:'PATCH',  body:{ refundApproverRoles: policyRoles } }), 'Kebijakan refund disimpan.');
  }

  const visibleSections = [
    { key:'transactions' as const, label:'Transaksi', show: !isMgmt },
    { key:'methods' as const, label:'Metode Pembayaran', show: isFat },
    { key:'policy' as const, label:'Kebijakan Refund', show: isFat },
    { key:'report' as const, label:'Laporan', show: isFat || isMgmt },
  ].filter(s=>s.show);

  return (
    <section className="panel">
      <div className="section-header">
        <div>
          <p className="eyebrow">FASE 5</p>
          <h2 className="section-title">Pembayaran & Keuangan</h2>
          <p className="muted">Data operasional/finansial sesuai peran. Belum ada integrasi gateway aktif.</p>
        </div>
      </div>

      <div className="notice" role="status" style={{marginBottom:12}}>
        <strong>BLOCKED (keputusan stakeholder):</strong> tarif/nominal resmi, metode pembayaran disetujui, payment gateway/provider, batas waktu bayar, biaya batal/reschedule, kebijakan refund/SLA, matriks approver, format bukti/retensi, dan akses laporan terperinci. Nilai saat ini bersifat mekanisme teknis sementara.
      </div>

      {error ? <div className="error-banner" role="alert">{error}</div> : null}
      {notice ? <div className="notice" role="status">{notice}</div> : null}

      <div className="tab-row" aria-label="Bagian keuangan">
        {visibleSections.map(s => (
          <button key={s.key} type="button" className={`tab-btn${section===s.key?' active':''}`} onClick={()=>setSection(s.key)} aria-current={section===s.key?'page':undefined}>{s.label}</button>
        ))}
      </div>

      {section === 'transactions' ? (
        <div className="stack">
          <div className="filters">
            <label className="field"><span>Status</span>
              <select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}>
                <option value="">Semua</option>
                {PAYMENT_STATUSES.map(st => <option key={st} value={st}>{PAYMENT_STATUS_LABELS[st]}</option>)}
              </select>
            </label>
            {isFat ? <label className="field"><span>Referensi</span><input value={refFilter} onChange={e=>setRefFilter(e.target.value)} placeholder="Cari referensi" /></label> : null}
            <button type="button" className="btn btn-secondary" onClick={()=>void loadPayments()} disabled={paymentsLoading}>{paymentsLoading?'Memuat...':'Muat transaksi'}</button>
          </div>
          {isAdmin ? <p className="muted">Tampilan ADMIN/SUPERADMIN hanya metadata operasional (tanpa referensi/bukti/refund/pasien).</p> : null}
          {paymentsLoading ? <p className="muted">Memuat...</p> : payments.length === 0 ? <p className="muted">Belum ada transaksi.</p> : (
            <div className="table-wrap"><table className="data-table"><thead><tr><th>Booking</th><th>Layanan</th><th>Jadwal</th><th>Nominal</th><th>Status</th><th>Aksi</th></tr></thead><tbody>
              {payments.map(p => (
                <tr key={p.id}>
                  <td><code>{p.bookingId.slice(0,8)}</code></td>
                  <td>{p.booking?.serviceNameSnapshot ?? '-'}</td>
                  <td>{formatDateTime(p.booking?.scheduledAt ?? p.createdAt)}</td>
                  <td>{formatRupiah(p.amountIdr)}</td>
                  <td>{badge(p.status)}</td>
                  <td><button type="button" className="btn btn-secondary" onClick={()=>setSelected(p)}>Detail</button></td>
                </tr>
              ))}
            </tbody></table></div>
          )}

          {selected ? (
            <div className="card" style={{marginTop:12}}>
              <h3 className="card-title">Detail Transaksi</h3>
              <p><strong>ID:</strong> <code>{selected.id}</code></p>
              <p><strong>Booking:</strong> <code>{selected.bookingId}</code> · {selected.booking?.serviceNameSnapshot ?? '-'} · {formatDateTime(selected.booking?.scheduledAt ?? selected.createdAt)}</p>
              <p><strong>Nominal:</strong> {formatRupiah(selected.amountIdr)} {selected.currency} (snapshot)</p>
              <p><strong>Status:</strong> {badge(selected.status)}</p>
              {isFat && selected.submissions ? (
                <>
                  <h4>Pengajuan Pembayaran</h4>
                  {selected.submissions.length === 0 ? <p className="muted">Belum ada pengajuan.</p> : selected.submissions.map(sub => (
                    <div key={sub.id} className="card" style={{marginBottom:8}}>
                      <p><strong>{sub.method?.name ?? sub.methodId}</strong> · {badge(sub.status)}</p>
                      <p>Referensi: <code>{sub.reference}</code></p>
                      {sub.proofReference ? <p>Bukti: <code>{sub.proofReference}</code></p> : null}
                      {sub.rejectionReason ? <p>Alasan ditolak: {sub.rejectionReason}</p> : null}
                      <p className="muted">Diajukan: {formatDateTime(sub.submittedAt)} {sub.reviewedAt ? `· Ditinjau: ${formatDateTime(sub.reviewedAt)}` : ''}</p>
                      {sub.status === 'PENDING' ? (
                        <div className="actions">
                          <button type="button" className="btn btn-primary" disabled={busy} onClick={()=>void run(()=>apiFetch(`/payments/submissions/${sub.id}/verify`, {method:'POST'}), 'Pengajuan diverifikasi.')}>Verifikasi</button>
                          <input value={rejectReason} onChange={e=>setRejectReason(e.target.value)} placeholder="Alasan penolakan" />
                          <button type="button" className="btn btn-secondary" disabled={busy || rejectReason.trim().length < 3} onClick={()=>void run(()=>apiFetch(`/payments/submissions/${sub.id}/reject`, {method:'POST',  body:{ reason: rejectReason.trim() }}), 'Pengajuan ditolak.')}>Tolak</button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </>
              ) : null}

              {isFat && selected.refunds ? (
                <>
                  <h4>Refund</h4>
                  {selected.refunds.length === 0 ? <p className="muted">Belum ada refund.</p> : selected.refunds.map(r => (
                    <div key={r.id} className="card" style={{marginBottom:8}}>
                      <p><strong>{formatRupiah(r.amountIdr)}</strong> · {badge(r.status)}</p>
                      {r.reason ? <p>Alasan: {r.reason}</p> : null}
                      {r.rejectionReason ? <p>Ditolak: {r.rejectionReason}</p> : null}
                      {r.reference ? <p>Referensi payout: <code>{r.reference}</code></p> : null}
                      <p className="muted">Diminta: {formatDateTime(r.createdAt)}</p>
                      <div className="actions">
                        {r.status === 'REQUESTED' ? <button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>void run(()=>apiFetch(`/payments/refunds/${r.id}/approve`,{method:'POST'}),'Refund disetujui.')}>Setujui</button> : null}
                        {r.status === 'REQUESTED' ? <button type="button" className="btn btn-secondary" disabled={busy || rejectReason.trim().length<3} onClick={()=>void run(()=>apiFetch(`/payments/refunds/${r.id}/reject`,{method:'POST', body:{reason:rejectReason.trim()}}),'Refund ditolak.')}>Tolak</button> : null}
                        {r.status === 'APPROVED' ? <button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>void run(()=>apiFetch(`/payments/refunds/${r.id}/process`,{method:'POST'}),'Refund diproses.')}>Proses</button> : null}
                        {r.status === 'PROCESSING' ? <>
                          <input value={payoutRef} onChange={e=>setPayoutRef(e.target.value)} placeholder="Referensi payout" />
                          <button type="button" className="btn btn-primary" disabled={busy || payoutRef.trim().length<3} onClick={()=>void run(()=>apiFetch(`/payments/refunds/${r.id}/complete`,{method:'POST', body:{reference:payoutRef.trim()}}),'Refund selesai.')}>Selesaikan</button>
                        </> : null}
                      </div>
                    </div>
                  ))}
                  {['VERIFIED','PAID','PARTIALLY_REFUNDED'].includes(selected.status) ? (
                    <div className="card">
                      <h4>Ajukan Refund</h4>
                      <div className="filters">
                        <label className="field"><span>Nominal (IDR)</span><input type="number" min={1} value={refundAmount} onChange={e=>setRefundAmount(e.target.value)} /></label>
                        <label className="field"><span>Alasan (opsional)</span><input value={refundReason} onChange={e=>setRefundReason(e.target.value)} /></label>
                        <button type="button" className="btn btn-primary" disabled={busy || Number(refundAmount) < 1} onClick={()=>void run(()=>apiFetch(`/payments/${selected.id}/refunds`,{method:'POST', body:{ amountIdr:Number(refundAmount), ...(refundReason.trim()?{reason:refundReason.trim()}:{}) }}),'Permintaan refund dibuat.')}>Buat refund</button>
                      </div>
                      <p className="muted">Batas refundable dihitung server dari total refund aktif. Approval membutuhkan kebijakan yang dikonfigurasi (BLOCKED jika belum ada).</p>
                    </div>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {section === 'methods' && isFat ? (
        <div className="stack">
          <p className="muted">Metode pembayaran belum dikonfigurasi secara final (BLOCKED). FAT dapat menyiapkan data mekanisme; jangan anggap sebagai metode produksi yang disetujui stakeholder.</p>
          <form className="card" onSubmit={submitMethod}>
            <h3 className="card-title">Tambah Metode</h3>
            <div className="filters">
              <label className="field"><span>Kode (A-Z0-9_)</span><input value={methodForm.code} onChange={e=>setMethodForm({...methodForm, code:e.target.value.toUpperCase()})} required /></label>
              <label className="field"><span>Nama</span><input value={methodForm.name} onChange={e=>setMethodForm({...methodForm, name:e.target.value})} required /></label>
              <label className="field" style={{minWidth:280}}><span>Instruksi</span><input value={methodForm.instructions} onChange={e=>setMethodForm({...methodForm, instructions:e.target.value})} required /></label>
              <label className="field"><span>Urutan</span><input type="number" value={methodForm.sortOrder} onChange={e=>setMethodForm({...methodForm, sortOrder:Number(e.target.value)})} /></label>
            </div>
            <label style={{display:'flex',gap:8,alignItems:'center',margin:'8px 0'}}>
              <input type="checkbox" checked={methodForm.requiresProof} onChange={e=>setMethodForm({...methodForm, requiresProof:e.target.checked})} /> Wajib bukti
            </label>
            <label style={{display:'flex',gap:8,alignItems:'center',margin:'8px 0'}}>
              <input type="checkbox" checked={methodForm.active} onChange={e=>setMethodForm({...methodForm, active:e.target.checked})} /> Aktif
            </label>
            <button type="submit" className="btn btn-primary" disabled={busy}>Simpan metode</button>
          </form>
          {methodsLoading ? <p className="muted">Memuat...</p> : methods.length === 0 ? <p className="muted">Belum ada metode. Tambah metode agar customer bisa mengajukan pembayaran manual.</p> : (
            <div className="table-wrap"><table className="data-table"><thead><tr><th>Kode</th><th>Nama</th><th>Bukti</th><th>Aktif</th><th>Aksi</th></tr></thead><tbody>
              {methods.map(m => (
                <tr key={m.id}>
                  <td><code>{m.code}</code></td>
                  <td>{m.name}<div className="muted">{m.instructions}</div></td>
                  <td>{m.requiresProof ? 'Ya' : 'Tidak'}</td>
                  <td>{m.active ? 'Aktif' : 'Nonaktif'}</td>
                  <td><button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>void run(()=>apiFetch(`/payments/methods/${m.id}`,{method:'PATCH', body:{active:!m.active}}), m.active?'Metode dinonaktifkan.':'Metode diaktifkan.')}>{m.active?'Nonaktifkan':'Aktifkan'}</button></td>
                </tr>
              ))}
            </tbody></table></div>
          )}
        </div>
      ) : null}

      {section === 'policy' && isFat ? (
        <form className="card" onSubmit={savePolicy}>
          <h3 className="card-title">Kebijakan Approval Refund</h3>
          <p className="muted">BLOCKED: matriks approver final belum diputuskan stakeholder. Default fail-closed: tanpa konfigurasi, approve/reject refund ditolak.</p>
          <p>Status: <strong>{policy?.configured ? 'Terkonfigurasi' : 'Belum dikonfigurasi'}</strong></p>
          <div style={{display:'flex',gap:16,flexWrap:'wrap',margin:'12px 0'}}>
            {['FAT','ADMIN','SUPERADMIN'].map(r => (
              <label key={r} style={{display:'flex',gap:8,alignItems:'center'}}>
                <input type="checkbox" checked={policyRoles.includes(r)} onChange={e=>{
                  setPolicyRoles(prev => e.target.checked ? [...prev, r] : prev.filter(x=>x!==r));
                }} /> {r}
              </label>
            ))}
          </div>
          <p className="muted">Self-approval ditolak oleh server. Simpan peran yang boleh approve/reject refund.</p>
          <button type="submit" className="btn btn-primary" disabled={busy || policyRoles.length===0}>Simpan kebijakan</button>
        </form>
      ) : null}

      {section === 'report' && (isFat || isMgmt) ? (
        <div className="stack">
          <div className="filters">
            <label className="field"><span>Dari</span><input type="datetime-local" value={from} onChange={e=>setFrom(e.target.value)} /></label>
            <label className="field"><span>Sampai</span><input type="datetime-local" value={to} onChange={e=>setTo(e.target.value)} /></label>
            <label className="field"><span>Status</span>
              <select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}>
                <option value="">Semua</option>
                {PAYMENT_STATUSES.map(st => <option key={st} value={st}>{PAYMENT_STATUS_LABELS[st]}</option>)}
              </select>
            </label>
            <button type="button" className="btn btn-secondary" onClick={()=>void loadReport()} disabled={reportLoading}>{reportLoading?'Memuat...':'Muat laporan'}</button>
          </div>
          <p className="muted">Laporan agregat saja. Tidak ada detail pasien/data klinis.</p>
          {reportLoading ? <p className="muted">Memuat...</p> : !report ? <p className="muted">Belum ada data laporan.</p> : (
            <>
              <div className="cards-grid">
                <div className="card"><div className="muted">Jumlah transaksi</div><div className="stat-value">{report.paymentsCount}</div></div>
                <div className="card"><div className="muted">Gross billed</div><div className="stat-value">{formatRupiah(report.grossBilledIdr)}</div></div>
                <div className="card"><div className="muted">Terverifikasi/paid</div><div className="stat-value">{formatRupiah(report.verifiedPaidIdr)}</div></div>
                <div className="card"><div className="muted">Outstanding</div><div className="stat-value">{formatRupiah(report.outstandingIdr)}</div></div>
                <div className="card"><div className="muted">Refund selesai</div><div className="stat-value">{formatRupiah(report.refundedAmountIdr)}</div></div>
                <div className="card"><div className="muted">Refund pending</div><div className="stat-value">{formatRupiah(report.pendingRefundAmountIdr)}</div></div>
              </div>
              <div className="split-grid">
                <div className="card">
                  <h3 className="card-title">Pembayaran per status</h3>
                  <table className="data-table"><thead><tr><th>Status</th><th>Jumlah</th><th>Nominal</th></tr></thead><tbody>
                    {report.paymentsByStatus.map(r => <tr key={r.status}><td>{PAYMENT_STATUS_LABELS[r.status] ?? r.status}</td><td>{r.count}</td><td>{formatRupiah(r.amountIdr)}</td></tr>)}
                  </tbody></table>
                </div>
                <div className="card">
                  <h3 className="card-title">Refund per status</h3>
                  <table className="data-table"><thead><tr><th>Status</th><th>Jumlah</th><th>Nominal</th></tr></thead><tbody>
                    {report.refundsByStatus.length===0 ? <tr><td colSpan={3} className="muted">Belum ada refund.</td></tr> : report.refundsByStatus.map(r => <tr key={r.status}><td>{REFUND_STATUS_LABELS[r.status] ?? r.status}</td><td>{r.count}</td><td>{formatRupiah(r.amountIdr)}</td></tr>)}
                  </tbody></table>
                </div>
              </div>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
