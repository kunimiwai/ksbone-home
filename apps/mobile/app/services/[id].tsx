import { useCallback, useEffect, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Text, View } from 'react-native';

import { Booking, createIdempotencyKey, errorMessage, ServiceItem } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import {
  Button,
  Card,
  COLORS,
  Eyebrow,
  Field,
  formatIdr,
  Heading,
  Notice,
  Row,
  Screen,
  StateBox,
} from '../../lib/ui';

export default function ServiceDetailScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = String(params.id ?? '');
  const router = useRouter();
  const { user, request } = useAuth();

  const [service, setService] = useState<ServiceItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [scheduledAt, setScheduledAt] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setLoadError(null);
    try {
      setService(await request<ServiceItem>(`/services/${id}`));
    } catch (err) {
      setLoadError(errorMessage(err, 'Gagal memuat layanan.'));
    } finally {
      setLoading(false);
    }
  }, [id, request]);

  useEffect(() => {
    if (user?.role === 'CUSTOMER') void load();
  }, [user?.role, load]);

  async function handleCreateBooking() {
    const cleanDate = scheduledAt.trim();
    const cleanAddress = address.trim();
    const cleanNotes = notes.trim();

    if (!cleanDate || Number.isNaN(Date.parse(cleanDate))) {
      setFormError('Jadwal harus berupa tanggal ISO 8601 yang valid.');
      return;
    }
    if (cleanAddress.length < 8 || cleanAddress.length > 300) {
      setFormError('Alamat harus berisi 8–300 karakter.');
      return;
    }
    if (cleanNotes.length > 1000) {
      setFormError('Catatan maksimal 1000 karakter.');
      return;
    }

    setFormError(null);
    setSubmitting(true);
    try {
      const booking = await request<Booking>('/bookings', {
        method: 'POST',
        headers: { 'Idempotency-Key': createIdempotencyKey() },
        body: JSON.stringify({
          serviceId: id,
          scheduledAt: cleanDate,
          address: cleanAddress,
          ...(cleanNotes ? { notes: cleanNotes } : {}),
        }),
      });
      router.push({ pathname: '/bookings/[id]', params: { id: booking.id } });
    } catch (err) {
      setFormError(errorMessage(err, 'Gagal membuat booking.'));
    } finally {
      setSubmitting(false);
    }
  }

  if (user?.role !== 'CUSTOMER') return null;

  return (
    <Screen>
      <Eyebrow>DETAIL LAYANAN</Eyebrow>
      <StateBox loading={loading} error={loadError} onRetry={load}>
        {service ? (
          <>
            <Heading>{service.name}</Heading>
            <Card>
              <Row label="Durasi" value={`${service.durationMinutes} menit`} />
              <Row label="Harga" value={formatIdr(service.priceIdr)} />
              <View style={{ marginTop: 8 }}>
                <Text style={{ color: COLORS.muted, fontSize: 13, marginBottom: 4 }}>Deskripsi</Text>
                <Text style={{ color: COLORS.ink, fontSize: 14, lineHeight: 21 }}>
                  {service.description || 'Tidak ada deskripsi.'}
                </Text>
              </View>
            </Card>

            <Heading style={{ fontSize: 22, marginTop: 28 }}>Buat Booking</Heading>
            <Card>
              <Field
                label="Jadwal (ISO 8601)"
                placeholder="2032-05-01T08:00:00.000Z"
                value={scheduledAt}
                onChangeText={setScheduledAt}
                hint="Contoh: 2032-05-01T08:00:00.000Z (UTC)"
              />
              <Field
                label="Alamat Kunjungan"
                placeholder="Alamat lengkap rumah pasien"
                value={address}
                onChangeText={setAddress}
                multiline
                hint="8–300 karakter"
              />
              <Field
                label="Catatan (opsional)"
                placeholder="Keluhan atau informasi tambahan"
                value={notes}
                onChangeText={setNotes}
                multiline
                hint="Maksimal 1000 karakter"
              />
              {formError ? <Notice>{formError}</Notice> : null}
              <Button label="Buat Booking" loading={submitting} onPress={handleCreateBooking} />
            </Card>
          </>
        ) : null}
      </StateBox>
    </Screen>
  );
}
