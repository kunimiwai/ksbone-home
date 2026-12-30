import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';

import { EncounterOperational, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import {
  Button,
  Card,
  COLORS,
  EncounterStatusBadge,
  Eyebrow,
  formatDateTime,
  Heading,
  Screen,
  StateBox,
  Subheading,
} from '../../lib/ui';

export default function EncountersScreen() {
  const { user, request } = useAuth();
  const router = useRouter();
  const [encounters, setEncounters] = useState<EncounterOperational[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await request<EncounterOperational[]>('/encounters');
      setEncounters(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(errorMessage(err, 'Gagal memuat encounter.'));
    } finally {
      setLoading(false);
    }
  }, [request]);

  useEffect(() => {
    if (user?.role === 'FISIOTERAPIS') void load();
  }, [user?.role, load]);

  if (user?.role !== 'FISIOTERAPIS') return null;

  return (
    <Screen>
      <Eyebrow>ENCOUNTER KLINIS</Eyebrow>
      <Heading>Daftar Encounter</Heading>
      <Subheading>Kelola asesmen, catatan progres, dan status encounter milik Anda.</Subheading>
      <Button label="Muat Ulang" variant="secondary" onPress={load} loading={loading} />

      <StateBox
        loading={loading}
        error={error}
        empty={!loading && !error && encounters.length === 0}
        emptyText="Belum ada encounter. Buat encounter dari detail booking yang ditugaskan."
        onRetry={load}
      >
        {encounters.map((item) => (
          <Card
            key={item.id}
            onPress={() => router.push({ pathname: '/encounters/[id]', params: { id: item.id } })}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <Text style={{ color: COLORS.ink, fontSize: 17, fontWeight: '800', flex: 1 }}>
                {item.booking?.serviceNameSnapshot ?? 'Encounter'}
              </Text>
              <EncounterStatusBadge status={item.status} />
            </View>
            <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: 10 }}>
              Jadwal booking: {item.booking?.scheduledAt ? formatDateTime(item.booking.scheduledAt) : '—'}
            </Text>
            <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: 4 }}>
              Asesmen: v{item.latestAssessmentVersion ?? 0} · Progres: v{item.latestProgressVersion ?? 0}
            </Text>
            <Text style={{ color: COLORS.primary, fontSize: 13, fontWeight: '700', marginTop: 12 }}>
              Lihat detail →
            </Text>
          </Card>
        ))}
      </StateBox>
    </Screen>
  );
}
