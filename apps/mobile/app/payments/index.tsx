import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { RefreshControl, ScrollView, Text, View } from 'react-native';

import { listMyPayments, type Payment, errorMessage } from '../../lib/api';
import { Button, Card, COLORS, Eyebrow, Heading, Notice, Screen, StateBox, Subheading, formatDateTime, formatIdr } from '../../lib/ui';

const STATUS_LABELS: Record<string,string> = { PENDING:'Menunggu', PAID:'Dibayar', FAILED:'Gagal', REFUNDED:'Refund penuh', VERIFIED:'Terverifikasi', REJECTED:'Ditolak', CANCELLED:'Dibatalkan', PARTIALLY_REFUNDED:'Refund sebagian' };

export default function PaymentsScreen() {
  const router = useRouter();
  const [items, setItems] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try { setItems(await listMyPayments()); }
    catch (e) { setError(errorMessage(e, 'Gagal memuat tagihan.')); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <Screen>
      <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} />}>
        <Eyebrow>FASE 5</Eyebrow>
        <Heading>Tagihan & Pembayaran</Heading>
        <Subheading>Lihat tagihan Anda, kirim bukti pembayaran manual, dan pantau status verifikasi/refund.</Subheading>
        <Notice tone="info">Metode/gateway pembayaran dan kebijakan refund final masih menunggu keputusan stakeholder (BLOCKED). Nominal ditampilkan dari snapshot server.</Notice>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {loading ? <Text style={{ color: COLORS.muted }}>Memuat...</Text> : items.length === 0 ? <Notice tone="info">Belum ada tagihan. Tagihan muncul setelah booking dibuat.</Notice> : (
          <View style={{ gap: 12 }}>
            {items.map((p) => (
              <Card key={p.id}>
                <Text style={{ color: COLORS.ink, fontWeight: '700', fontSize: 16 }}>{p.booking?.serviceNameSnapshot ?? 'Layanan'}</Text>
                <Text style={{ color: COLORS.muted, marginTop: 4 }}>{formatDateTime(p.booking?.scheduledAt ?? p.createdAt)}</Text>
                <Text style={{ color: COLORS.ink, fontSize: 18, fontWeight: '700', marginTop: 8 }}>{formatIdr(p.amountIdr)}</Text>
                <Text style={{ color: COLORS.muted, marginTop: 8 }}>Status: {STATUS_LABELS[p.status] ?? p.status}</Text>
                {p.submissions?.[0] ? <Text style={{ color: COLORS.muted, marginTop: 4 }}>Pengajuan terakhir: {STATUS_LABELS[p.submissions[0].status] ?? p.submissions[0].status}</Text> : <Text style={{ color: COLORS.muted, marginTop: 4 }}>Belum ada pengajuan pembayaran.</Text>}
                <View style={{ marginTop: 12 }}><Button label="Lihat detail" onPress={() => router.push(`/payments/${p.id}`)} /></View>
              </Card>
            ))}
          </View>
        )}
        <View style={{ height: 24 }} />
      </ScrollView>
    </Screen>
  );
}
