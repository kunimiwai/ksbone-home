import { useCallback, useEffect, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Alert, Text, View } from 'react-native';

import { Booking, errorMessage, type EncounterOperational } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import {
  Button,
  Card,
  COLORS,
  Eyebrow,
  Field,
  formatDateTime,
  formatIdr,
  Heading,
  Notice,
  Row,
  Screen,
  StateBox,
  STATUS_LABELS,
  StatusBadge,
} from '../../lib/ui';

const CANCELLABLE = ['REQUESTED', 'CONFIRMED', 'ASSIGNED'];

export default function BookingDetailScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = String(params.id ?? '');
  const router = useRouter();
  const { user, request } = useAuth();

  const [booking, setBooking] = useState<Booking | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rescheduleAt, setRescheduleAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const load = useCallback(
    async (showSpinner = true) => {
      if (!id) return;
      if (showSpinner) setLoading(true);
      setLoadError(null);
      try {
        setBooking(await request<Booking>(`/bookings/${id}`));
      } catch (err) {
        setLoadError(errorMessage(err, 'Gagal memuat booking.'));
      } finally {
        if (showSpinner) setLoading(false);
      }
    },
    [id, request],
  );

  useEffect(() => {
    if (user?.role === 'CUSTOMER' || user?.role === 'FISIOTERAPIS') void load();
  }, [user?.role, load]);

  async function runAction(
    action: () => Promise<unknown>,
    successText: string,
    onSuccess?: () => void,
  ) {
    setActionError(null);
    setSuccess(null);
    setBusy(true);
    try {
      await action();
      await load(false);
      setSuccess(successText);
      onSuccess?.();
    } catch (err) {
      setActionError(errorMessage(err, 'Aksi gagal. Coba lagi.'));
    } finally {
      setBusy(false);
    }
  }

  function handleCancel() {
    Alert.alert('Batalkan Booking?', 'Status booking akan diubah menjadi dibatalkan.', [
      { text: 'Tidak', style: 'cancel' },
      {
        text: 'Batalkan Booking',
        style: 'destructive',
        onPress: () =>
          void runAction(
            () => request(`/bookings/${id}/cancel`, { method: 'POST' }),
            'Booking berhasil dibatalkan.',
          ),
      },
    ]);
  }

  function handleReschedule() {
    const cleanDate = rescheduleAt.trim();
    if (!cleanDate || Number.isNaN(Date.parse(cleanDate))) {
      setActionError('Jadwal baru harus berupa tanggal ISO 8601 yang valid.');
      return;
    }
    void runAction(
      () =>
        request(`/bookings/${id}/reschedule`, {
          method: 'POST',
          body: JSON.stringify({ scheduledAt: cleanDate }),
        }),
      'Jadwal booking berhasil diubah.',
      () => setRescheduleAt(''),
    );
  }

  function handleStatus(status: 'IN_PROGRESS' | 'COMPLETED', successText: string) {
    void runAction(
      () =>
        request(`/bookings/${id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status }),
        }),
      successText,
    );
  }

  function handleCreateEncounter() {
    setActionError(null);
    setSuccess(null);
    setBusy(true);
    void (async () => {
      try {
        const encounter = await request<EncounterOperational>('/encounters', {
          method: 'POST',
          body: JSON.stringify({ bookingId: id }),
        });
        router.push({ pathname: '/encounters/[id]', params: { id: encounter.id } });
      } catch (err) {
        setActionError(errorMessage(err, 'Gagal membuat encounter. Coba lagi.'));
      } finally {
        setBusy(false);
      }
    })();
  }

  if (user?.role !== 'CUSTOMER' && user?.role !== 'FISIOTERAPIS') return null;

  const isCustomer = user.role === 'CUSTOMER';
  const canCancel = isCustomer && booking ? CANCELLABLE.includes(booking.status) : false;
  const canCreateEncounter =
    !isCustomer &&
    booking &&
    booking.therapistId === user.id &&
    (booking.status === 'IN_PROGRESS' || booking.status === 'COMPLETED');

  return (
    <Screen>
      <Eyebrow>DETAIL BOOKING</Eyebrow>
      <StateBox loading={loading} error={loadError} onRetry={() => void load()}>
        {booking ? (
          <>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginTop: 8 }}>
              <Heading style={{ flexShrink: 1 }}>
                {booking.serviceNameSnapshot ?? 'Detail Booking'}
              </Heading>
              <StatusBadge status={booking.status} />
            </View>

            <Card>
              <Row label="Jadwal" value={formatDateTime(booking.scheduledAt)} />
              <Row label="Alamat" value={booking.address} />
              <Row label="Catatan" value={booking.notes} />
              <Row label="Layanan" value={booking.serviceNameSnapshot} />
              <Row
                label="Durasi Layanan"
                value={
                  typeof booking.serviceDurationMinutesSnapshot === 'number'
                    ? `${booking.serviceDurationMinutesSnapshot} menit`
                    : null
                }
              />
              <Row
                label="Harga Snapshot"
                value={
                  typeof booking.priceSnapshotIdr === 'number'
                    ? formatIdr(booking.priceSnapshotIdr)
                    : null
                }
              />
            </Card>

            {actionError ? <Notice>{actionError}</Notice> : null}
            {success ? <Notice tone="success">{success}</Notice> : null}

            {canCreateEncounter ? (
              <Card>
                <Text style={{ color: COLORS.ink, fontSize: 16, fontWeight: '800' }}>Encounter Klinis</Text>
                <Text style={{ color: COLORS.muted, fontSize: 14, lineHeight: 20, marginTop: 4 }}>
                  Buat encounter untuk booking ini. Jika encounter sudah ada, sistem akan menolak dan Anda akan melihat pesan.
                </Text>
                <Button label="Buat Encounter" loading={busy} onPress={handleCreateEncounter} />
              </Card>
            ) : null}

            {isCustomer && canCancel ? (
              <Card>
                <Text style={{ color: COLORS.ink, fontSize: 16, fontWeight: '800' }}>
                  Ubah Jadwal
                </Text>
                <Field
                  label="Jadwal Baru (ISO 8601)"
                  placeholder="2032-05-02T08:00:00.000Z"
                  value={rescheduleAt}
                  onChangeText={setRescheduleAt}
                />
                <Button
                  label="Simpan Jadwal Baru"
                  variant="secondary"
                  loading={busy}
                  onPress={handleReschedule}
                />
                <Button label="Batalkan Booking" variant="danger" disabled={busy} onPress={handleCancel} />
              </Card>
            ) : null}

            {!isCustomer && booking.status === 'ASSIGNED' ? (
              <Button
                label="Mulai Kunjungan"
                loading={busy}
                onPress={() => handleStatus('IN_PROGRESS', 'Kunjungan dimulai.')}
              />
            ) : null}

            {!isCustomer && booking.status === 'IN_PROGRESS' ? (
              <Button
                label="Selesaikan"
                loading={busy}
                onPress={() => handleStatus('COMPLETED', 'Kunjungan selesai.')}
              />
            ) : null}

            <Heading style={{ fontSize: 20, marginTop: 28 }}>Riwayat Status</Heading>
            {booking.statusHistory && booking.statusHistory.length > 0 ? (
              <Card>
                {booking.statusHistory.map((entry, index, history) => (
                  <View
                    key={`${entry.createdAt}-${index}`}
                    style={{
                      paddingVertical: 10,
                      borderBottomWidth: index < history.length - 1 ? 1 : 0,
                      borderBottomColor: COLORS.border,
                    }}
                  >
                    <Text style={{ color: COLORS.ink, fontSize: 14, fontWeight: '700' }}>
                      {entry.fromStatus ? `${STATUS_LABELS[entry.fromStatus]} → ` : ''}
                      {STATUS_LABELS[entry.toStatus] ?? entry.toStatus}
                    </Text>
                    <Text style={{ color: COLORS.muted, fontSize: 12, marginTop: 3 }}>
                      {formatDateTime(entry.createdAt)}
                    </Text>
                    {entry.reason ? (
                      <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: 4 }}>
                        {entry.reason}
                      </Text>
                    ) : null}
                  </View>
                ))}
              </Card>
            ) : (
              <Card>
                <Text style={{ color: COLORS.muted, fontSize: 14 }}>Belum ada riwayat status.</Text>
              </Card>
            )}
          </>
        ) : null}
      </StateBox>
    </Screen>
  );
}
