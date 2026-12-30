import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { CustomerProgressItem, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, Card, COLORS, Eyebrow, formatDateTime, Heading, Screen, StateBox, Subheading } from '../lib/ui';

export default function ProgressScreen() {
  const { user, request } = useAuth();
  const [items, setItems] = useState<CustomerProgressItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await request<CustomerProgressItem[]>('/encounters/me/progress');
      setItems(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(errorMessage(err, 'Gagal memuat progres rehabilitasi.'));
    } finally {
      setLoading(false);
    }
  }, [request]);

  useEffect(() => { if (user?.role === 'CUSTOMER') void load(); }, [user?.role, load]);
  if (user?.role !== 'CUSTOMER') return null;

  return (
    <Screen>
      <Eyebrow>PROGRES REHABILITASI</Eyebrow>
      <Heading>Progres Saya</Heading>
      <Subheading>Ringkasan progres ditampilkan di sini setelah fisioterapis membagikannya.</Subheading>
      <Button label="Muat Ulang" variant="secondary" onPress={load} loading={loading} />

      <StateBox
        loading={loading}
        error={error}
        empty={!loading && !error && items.length === 0}
        emptyText="Belum ada progres yang dibagikan. Progres akan muncul setelah fisioterapis menyelesaikan sesi dan membagikannya kepada Anda."
        onRetry={load}
      >
        {items.map((item) => (
          <Card key={item.id}>
            <Text style={{ color: COLORS.ink, fontSize: 17, fontWeight: '800' }}>
              {item.booking?.serviceNameSnapshot ?? 'Layanan'}
            </Text>
            <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: 8 }}>
              Jadwal: {item.booking?.scheduledAt ? formatDateTime(item.booking.scheduledAt) : '—'}
            </Text>
            <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: 4 }}>
              Selesai: {item.completedAt ? formatDateTime(item.completedAt) : '—'}
            </Text>
            <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: 4 }}>
              Dibagikan: {item.releasedToCustomerAt ? formatDateTime(item.releasedToCustomerAt) : '—'}
            </Text>
            <View style={{ marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: COLORS.border }}>
              <Text style={{ color: COLORS.primaryDark, fontSize: 12, fontWeight: '700' }}>PROGRES v{item.progress.version}</Text>
              <Text style={{ color: COLORS.ink, fontSize: 14, lineHeight: 21, marginTop: 6 }}>{item.progress.sessionSummary}</Text>
              {item.progress.followUp ? (
                <Text style={{ color: COLORS.muted, fontSize: 14, lineHeight: 20, marginTop: 8 }}>
                  Tindak lanjut: {item.progress.followUp}
                </Text>
              ) : null}
              <Text style={{ color: COLORS.muted, fontSize: 12, marginTop: 8 }}>
                Dicatat: {formatDateTime(item.progress.createdAt)}
              </Text>
            </View>
          </Card>
        ))}
      </StateBox>
    </Screen>
  );
}
