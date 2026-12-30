import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';

import { Booking, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import {
  Button,
  Card,
  COLORS,
  Eyebrow,
  formatDateTime,
  formatIdr,
  Heading,
  Screen,
  StateBox,
  StatusBadge,
  Subheading,
} from '../../lib/ui';

export default function BookingsScreen() {
  const { user, request } = useAuth();
  const router = useRouter();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await request<Booking[]>('/bookings');
      setBookings(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(errorMessage(err, 'Gagal memuat booking.'));
    } finally {
      setLoading(false);
    }
  }, [request]);

  useEffect(() => {
    if (user?.role === 'CUSTOMER' || user?.role === 'FISIOTERAPIS') void load();
  }, [user?.role, load]);

  if (user?.role !== 'CUSTOMER' && user?.role !== 'FISIOTERAPIS') return null;

  const isCustomer = user.role === 'CUSTOMER';

  return (
    <Screen>
      <Eyebrow>{isCustomer ? 'BOOKING SAYA' : 'TUGAS KUNJUNGAN'}</Eyebrow>
      <Heading>{isCustomer ? 'Booking Saya' : 'Booking Ditugaskan'}</Heading>
      <Subheading>
        {isCustomer
          ? 'Ketuk booking untuk melihat detail dan mengatur jadwal.'
          : 'Ketuk booking untuk melihat alamat, catatan, dan memperbarui status.'}
      </Subheading>
      {!isCustomer ? (
        <Card onPress={() => router.push('/encounters')}>
          <Text style={{ color: COLORS.primary, fontSize: 12, fontWeight: '700', letterSpacing: 1 }}>
            ENCOUNTER
          </Text>
          <Text style={{ color: COLORS.ink, fontSize: 16, fontWeight: '800', marginTop: 6 }}>
            Encounter Klinis
          </Text>
          <Text style={{ color: COLORS.muted, fontSize: 14, marginTop: 4 }}>
            Buka daftar encounter untuk mengelola asesmen dan progres.
          </Text>
        </Card>
      ) : null}
      <Button label="Muat Ulang" variant="secondary" onPress={load} loading={loading} />

      <StateBox
        loading={loading}
        error={error}
        empty={!loading && !error && bookings.length === 0}
        emptyText={isCustomer ? 'Anda belum memiliki booking.' : 'Belum ada booking yang ditugaskan.'}
        onRetry={load}
      >
        {bookings.map((booking) => (
          <Card
            key={booking.id}
            onPress={() => router.push({ pathname: '/bookings/[id]', params: { id: booking.id } })}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <Text style={{ color: COLORS.ink, fontSize: 17, fontWeight: '800', flex: 1 }}>
                {booking.serviceNameSnapshot ?? 'Layanan'}
              </Text>
              <StatusBadge status={booking.status} />
            </View>
            <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: 10 }}>
              Jadwal: {formatDateTime(booking.scheduledAt)}
            </Text>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 }}>
              <Text style={{ color: COLORS.primary, fontSize: 13, fontWeight: '700' }}>
                Lihat detail →
              </Text>
              {typeof booking.priceSnapshotIdr === 'number' ? (
                <Text style={{ color: COLORS.ink, fontSize: 14, fontWeight: '700' }}>
                  {formatIdr(booking.priceSnapshotIdr)}
                </Text>
              ) : null}
            </View>
          </Card>
        ))}
      </StateBox>
    </Screen>
  );
}
