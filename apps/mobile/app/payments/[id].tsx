import { useCallback, useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { ScrollView, Text, View } from 'react-native';

import { getPayment, listActivePaymentMethods, requestPaymentRefund, submitPayment, type Payment, type PaymentMethod, errorMessage } from '../../lib/api';
import { Button, Card, COLORS, Eyebrow, Field, Heading, Notice, Screen, StateBox, Subheading, formatDateTime, formatIdr } from '../../lib/ui';

const STATUS_LABELS: Record<string,string> = { PENDING:'Menunggu', PAID:'Dibayar', FAILED:'Gagal', REFUNDED:'Refund penuh', VERIFIED:'Terverifikasi', REJECTED:'Ditolak', CANCELLED:'Dibatalkan', PARTIALLY_REFUNDED:'Refund sebagian', REQUESTED:'Diminta', APPROVED:'Disetujui', PROCESSING:'Diproses', COMPLETED:'Selesai' };

export default function PaymentDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [payment, setPayment] = useState<Payment | null>(null);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [methodId, setMethodId] = useState('');
  const [reference, setReference] = useState('');
  const [proof, setProof] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');

  const load = useCallback(async () => {
    if (!id) return;
    setError(null);
    try {
      const [p, m] = await Promise.all([getPayment(String(id)), listActivePaymentMethods()]);
      setPayment(p); setMethods(m);
      if (!methodId && m[0]) setMethodId(m[0].id);
    } catch (e) { setError(errorMessage(e, 'Gagal memuat detail pembayaran.')); }
    finally { setLoading(false); }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  const selectedMethod = methods.find(m => m.id === methodId);
  const refundableStatuses = ['VERIFIED','PAID','PARTIALLY_REFUNDED'];
  const refundableUsed = (payment?.refunds ?? []).filter(r => ['REQUESTED','APPROVED','PROCESSING','COMPLETED'].includes(r.status)).reduce((s,r)=>s+r.amountIdr,0);
  const remainingRefund = Math.max(0, (payment?.amountIdr ?? 0) - refundableUsed);

  async function onSubmit() {
    if (!payment) return;
    if (!methodId) { setError('Pilih metode pembayaran.'); return; }
    if (reference.trim().length < 3) { setError('Referensi minimal 3 karakter.'); return; }
    if (selectedMethod?.requiresProof && proof.trim().length < 3) { setError('Bukti wajib diisi untuk metode ini.'); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      await submitPayment(payment.id, { methodId, reference: reference.trim(), ...(proof.trim() ? { proofReference: proof.trim() } : {}) });
      setNotice('Pengajuan pembayaran dikirim. Menunggu verifikasi FAT.');
      setReference(''); setProof('');
      await load();
    } catch (e) { setError(errorMessage(e, 'Gagal mengirim pengajuan.')); }
    finally { setBusy(false); }
  }

  async function onRefund() {
    if (!payment) return;
    const amount = Number(refundAmount);
    if (!Number.isFinite(amount) || amount < 1) { setError('Nominal refund tidak valid.'); return; }
    if (amount > remainingRefund) { setError('Nominal refund melebihi sisa yang dapat direfund.'); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      await requestPaymentRefund(payment.id, { amountIdr: amount, ...(refundReason.trim() ? { reason: refundReason.trim() } : {}) });
      setNotice('Permintaan refund dikirim. Persetujuan mengikuti kebijakan yang dikonfigurasi (BLOCKED jika belum ada).');
      setRefundAmount(''); setRefundReason('');
      await load();
    } catch (e) { setError(errorMessage(e, 'Gagal mengajukan refund.')); }
    finally { setBusy(false); }
  }

  if (loading) return <Screen><Text style={{ color: COLORS.muted }}>Memuat...</Text></Screen>;
  if (!payment) return <Screen><Notice tone="error">{error ?? 'Pembayaran tidak ditemukan.'}</Notice></Screen>;

  const canSubmit = (payment.status === 'PENDING' || payment.status === 'REJECTED') && payment.booking?.status !== 'CANCELLED';

  return (
    <Screen>
      <ScrollView>
        <Eyebrow>DETAIL PEMBAYARAN</Eyebrow>
        <Heading>{formatIdr(payment.amountIdr)}</Heading>
        <Subheading>{payment.booking?.serviceNameSnapshot ?? 'Layanan'} · {formatDateTime(payment.booking?.scheduledAt ?? payment.createdAt ?? '')}</Subheading>
        <Notice tone="info">Nominal snapshot dari server (tidak bisa diubah). Metode/gateway/kebijakan refund final masih BLOCKED.</Notice>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {notice ? <Notice tone="success">{notice}</Notice> : null}

        <Card>
          <Text style={{ color: COLORS.ink, fontWeight: '700' }}>Status: {STATUS_LABELS[payment.status] ?? payment.status}</Text>
          <Text style={{ color: COLORS.muted, marginTop: 6 }}>Booking: {STATUS_LABELS[payment.booking?.status ?? ''] ?? payment.booking?.status ?? '-'}</Text>
          <Text style={{ color: COLORS.muted, marginTop: 4 }}>Dibuat: {formatDateTime(payment.createdAt ?? '')}</Text>
          {payment.verifiedAt ? <Text style={{ color: COLORS.muted, marginTop: 4 }}>Terverifikasi: {formatDateTime(payment.verifiedAt ?? '')}</Text> : null}
        </Card>

        <View style={{ height: 12 }} />
        <Card>
          <Text style={{ color: COLORS.ink, fontWeight: '700', marginBottom: 8 }}>Ajukan Pembayaran Manual</Text>
          {!canSubmit ? <Text style={{ color: COLORS.muted }}>Pengajuan tidak tersedia untuk status ini.</Text> : methods.length === 0 ? <Text style={{ color: COLORS.muted }}>Belum ada metode pembayaran aktif. Menunggu konfigurasi FAT (BLOCKED).</Text> : (
            <View style={{ gap: 10 }}>
              <Text style={{ color: COLORS.muted }}>Pilih metode:</Text>
              {methods.map(m => (
                <Button key={m.id} label={`${m.name}${m.requiresProof ? ' (wajib bukti)' : ''}`} variant={methodId===m.id?'primary':'secondary'} onPress={() => setMethodId(m.id)} />
              ))}
              {selectedMethod?.instructions ? <Text style={{ color: COLORS.muted }}>Instruksi: {selectedMethod.instructions}</Text> : null}
              <Field label="Referensi pembayaran" value={reference} onChangeText={setReference} placeholder="Nomor referensi transfer/bukti" />
              <Field label={selectedMethod?.requiresProof ? 'Bukti pembayaran (wajib)' : 'Bukti pembayaran (opsional)'} value={proof} onChangeText={setProof} placeholder="Tautan/catatan bukti" />
              <Button label={busy ? 'Mengirim...' : 'Kirim pengajuan'} onPress={() => void onSubmit()} disabled={busy} />
            </View>
          )}
        </Card>

        <View style={{ height: 12 }} />
        <Card>
          <Text style={{ color: COLORS.ink, fontWeight: '700', marginBottom: 8 }}>Riwayat Pengajuan</Text>
          {(payment.submissions ?? []).length === 0 ? <Text style={{ color: COLORS.muted }}>Belum ada pengajuan.</Text> : (payment.submissions ?? []).map(s => (
            <View key={s.id} style={{ marginBottom: 10 }}>
              <Text style={{ color: COLORS.ink }}>{s.method?.name ?? 'Metode'} · {STATUS_LABELS[s.status] ?? s.status}</Text>
              <Text style={{ color: COLORS.muted }}>Ref: {s.reference}</Text>
              {s.rejectionReason ? <Text style={{ color: COLORS.danger }}>Alasan ditolak: {s.rejectionReason}</Text> : null}
              <Text style={{ color: COLORS.muted }}>{formatDateTime(s.submittedAt ?? '')}</Text>
            </View>
          ))}
        </Card>

        <View style={{ height: 12 }} />
        <Card>
          <Text style={{ color: COLORS.ink, fontWeight: '700', marginBottom: 8 }}>Refund</Text>
          <Text style={{ color: COLORS.muted, marginBottom: 8 }}>Sisa dapat direfund: {formatIdr(remainingRefund)}. Approval refund butuh kebijakan stakeholder (BLOCKED).</Text>
          {refundableStatuses.includes(payment.status) && remainingRefund > 0 ? (
            <View style={{ gap: 10 }}>
              <Field label="Nominal refund (IDR)" value={refundAmount} onChangeText={setRefundAmount} placeholder="contoh: 50000" keyboardType="numeric" />
              <Field label="Alasan (opsional)" value={refundReason} onChangeText={setRefundReason} placeholder="Alasan refund" />
              <Button label={busy ? 'Mengirim...' : 'Ajukan refund'} variant="secondary" onPress={() => void onRefund()} disabled={busy} />
            </View>
          ) : <Text style={{ color: COLORS.muted }}>Refund belum tersedia untuk status/sisa ini.</Text>}
          <View style={{ marginTop: 10 }}>
            {(payment.refunds ?? []).map(r => (
              <View key={r.id} style={{ marginBottom: 8 }}>
                <Text style={{ color: COLORS.ink }}>{formatIdr(r.amountIdr)} · {STATUS_LABELS[r.status] ?? r.status}</Text>
                {r.rejectionReason ? <Text style={{ color: COLORS.danger }}>Ditolak: {r.rejectionReason}</Text> : null}
              </View>
            ))}
          </View>
        </Card>

        <View style={{ height: 12 }} />
        <Card>
          <Text style={{ color: COLORS.ink, fontWeight: '700', marginBottom: 8 }}>Riwayat Status</Text>
          {(payment.statusHistory ?? []).length === 0 ? <Text style={{ color: COLORS.muted }}>Belum ada riwayat.</Text> : (payment.statusHistory ?? []).map((h, idx) => (
            <Text key={idx} style={{ color: COLORS.muted, marginBottom: 4 }}>{formatDateTime(h.createdAt ?? '')} · {(h.fromStatus ?? '-') + ' -> ' + h.toStatus}</Text>
          ))}
        </Card>
        <View style={{ height: 24 }} />
      </ScrollView>
    </Screen>
  );
}
