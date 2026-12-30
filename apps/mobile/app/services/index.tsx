import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';

import { errorMessage, ServiceItem } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Button, Card, COLORS, Eyebrow, formatIdr, Heading, Screen, StateBox, Subheading } from '../../lib/ui';

export default function ServicesScreen() {
  const { user, request } = useAuth();
  const router = useRouter();
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await request<ServiceItem[]>('/services');
      setServices(Array.isArray(data) ? data.filter((item) => item.active !== false) : []);
    } catch (err) {
      setError(errorMessage(err, 'Gagal memuat layanan.'));
    } finally {
      setLoading(false);
    }
  }, [request]);

  useEffect(() => {
    if (user?.role === 'CUSTOMER') void load();
  }, [user?.role, load]);

  if (user?.role !== 'CUSTOMER') return null;

  return (
    <Screen>
      <Eyebrow>KATALOG</Eyebrow>
      <Heading>Layanan Fisioterapi</Heading>
      <Subheading>Pilih layanan untuk melihat detail dan membuat booking.</Subheading>
      <Button label="Muat Ulang" variant="secondary" onPress={load} loading={loading} />

      <StateBox
        loading={loading}
        error={error}
        empty={!loading && !error && services.length === 0}
        emptyText="Belum ada layanan aktif tersedia."
        onRetry={load}
      >
        {services.map((service) => (
          <Card
            key={service.id}
            onPress={() => router.push({ pathname: '/services/[id]', params: { id: service.id } })}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
              <Text style={{ color: COLORS.ink, fontSize: 17, fontWeight: '800', flex: 1 }}>
                {service.name}
              </Text>
              <Text style={{ color: COLORS.primary, fontSize: 16, fontWeight: '800' }}>
                {formatIdr(service.priceIdr)}
              </Text>
            </View>
            {service.description ? (
              <Text style={{ color: COLORS.muted, fontSize: 14, lineHeight: 20, marginTop: 6 }} numberOfLines={2}>
                {service.description}
              </Text>
            ) : null}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 }}>
              <Text style={{ color: COLORS.muted, fontSize: 13 }}>{service.durationMinutes} menit</Text>
              <Text style={{ color: COLORS.primary, fontSize: 13, fontWeight: '700' }}>Lihat detail →</Text>
            </View>
          </Card>
        ))}
      </StateBox>
    </Screen>
  );
}
