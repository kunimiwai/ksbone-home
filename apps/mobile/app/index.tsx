import React, { useState } from 'react';
import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';

import { errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, Card, COLORS, Eyebrow, Field, Heading, Notice, Screen, Subheading, roleLabel } from '../lib/ui';

export default function HomeScreen() {
  const { user, signIn, signOut } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleLogin() {
    if (!email.trim() || !password) {
      setError('Masukkan email dan kata sandi.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await signIn(email, password);
    } catch (err) {
      setError(errorMessage(err, 'Gagal masuk. Periksa email dan kata sandi.'));
    } finally {
      setLoading(false);
    }
  }

  if (!user) {
    return (
      <Screen contentStyle={{ justifyContent: 'center' }}>
        <Eyebrow>KSBONE HOME</Eyebrow>
        <Heading>Recover Better. Live Better.</Heading>
        <Subheading>Layanan fisioterapi dan rehabilitasi profesional di rumah.</Subheading>

        <Card style={{ marginTop: 28 }}>
          <Text style={{ color: COLORS.ink, fontSize: 18, fontWeight: '800' }}>Masuk</Text>
          <Text style={{ color: COLORS.muted, fontSize: 14, marginTop: 4 }}>
            Gunakan akun Pelanggan atau Fisioterapis Anda.
          </Text>

          <Field
            label="Email"
            placeholder="nama@email.com"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoComplete="email"
            textContentType="username"
          />
          <Field
            label="Kata Sandi"
            placeholder="Masukkan kata sandi"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="password"
            textContentType="password"
          />

          {error ? <Notice>{error}</Notice> : null}

          <Button label="Masuk" loading={loading} onPress={handleLogin} />
        </Card>

        <Text style={{ color: COLORS.muted, fontSize: 12, lineHeight: 18, marginTop: 22 }}>
          Android emulator: atur EXPO_PUBLIC_API_URL=http://10.0.2.2:3001/api agar dapat
          terhubung ke server di komputer host.
        </Text>
      </Screen>
    );
  }

  const isMobileRole = user.role === 'CUSTOMER' || user.role === 'FISIOTERAPIS';

  return (
    <Screen>
      <Eyebrow>KSBONE HOME</Eyebrow>
      <Heading>Halo, {user.fullName.split(' ')[0]}</Heading>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 }}>
        <View style={{ backgroundColor: COLORS.soft, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 }}>
          <Text style={{ color: COLORS.primaryDark, fontSize: 12, fontWeight: '700' }}>
            {roleLabel(user.role)}
          </Text>
        </View>
        <Text style={{ color: COLORS.muted, fontSize: 13 }}>{user.email}</Text>
      </View>

      {!isMobileRole ? (
        <Card style={{ marginTop: 28 }}>
          <Notice tone="info">
            Aplikasi mobile ini hanya untuk akun CUSTOMER dan FISIOTERAPIS. Data booking tidak
            ditampilkan untuk peran {user.role}.
          </Notice>
          <Button label="Keluar" variant="danger" onPress={signOut} />
        </Card>
      ) : (
        <>
          <Subheading>Pilih layanan di bawah untuk memulai.</Subheading>
          {user.role === 'CUSTOMER' ? (
            <>
              <Card onPress={() => router.push('/services')}>
                <Text style={{ color: COLORS.primary, fontSize: 12, fontWeight: '700', letterSpacing: 1 }}>
                  LAYANAN
                </Text>
                <Text style={{ color: COLORS.ink, fontSize: 18, fontWeight: '800', marginTop: 6 }}>
                  Katalog Layanan
                </Text>
                <Text style={{ color: COLORS.muted, fontSize: 14, marginTop: 4 }}>
                  Lihat pilihan perawatan, durasi, dan harga, lalu buat booking.
                </Text>
                <Text style={{ color: COLORS.primary, fontSize: 14, fontWeight: '700', marginTop: 12 }}>
                  Buka katalog →
                </Text>
              </Card>
              <Card onPress={() => router.push('/bookings')}>
                <Text style={{ color: COLORS.primary, fontSize: 12, fontWeight: '700', letterSpacing: 1 }}>
                  BOOKING
                </Text>
                <Text style={{ color: COLORS.ink, fontSize: 18, fontWeight: '800', marginTop: 6 }}>
                  Booking Saya
                </Text>
                <Text style={{ color: COLORS.muted, fontSize: 14, marginTop: 4 }}>
                  Pantau status, ubah jadwal, atau batalkan booking Anda.
                </Text>
                <Text style={{ color: COLORS.primary, fontSize: 14, fontWeight: '700', marginTop: 12 }}>
                  Lihat booking →
                </Text>
              </Card>
              <Card onPress={() => router.push('/progress')}>
                <Text style={{ color: COLORS.primary, fontSize: 12, fontWeight: '700', letterSpacing: 1 }}>
                  PROGRES
                </Text>
                <Text style={{ color: COLORS.ink, fontSize: 18, fontWeight: '800', marginTop: 6 }}>
                  Lihat Progres Rehabilitasi
                </Text>
                <Text style={{ color: COLORS.muted, fontSize: 14, marginTop: 4 }}>
                  Baca ringkasan progres yang sudah dibagikan oleh fisioterapis Anda.
                </Text>
                <Text style={{ color: COLORS.primary, fontSize: 14, fontWeight: '700', marginTop: 12 }}>
                  Lihat progres →
                </Text>
              </Card>
            </>
          ) : (
            <>
              <Card onPress={() => router.push('/bookings')}>
                <Text style={{ color: COLORS.primary, fontSize: 12, fontWeight: '700', letterSpacing: 1 }}>
                  TUGAS
                </Text>
                <Text style={{ color: COLORS.ink, fontSize: 18, fontWeight: '800', marginTop: 6 }}>
                  Booking Ditugaskan
                </Text>
                <Text style={{ color: COLORS.muted, fontSize: 14, marginTop: 4 }}>
                  Lihat kunjungan yang ditugaskan kepada Anda dan perbarui statusnya.
                </Text>
                <Text style={{ color: COLORS.primary, fontSize: 14, fontWeight: '700', marginTop: 12 }}>
                  Lihat daftar →
                </Text>
              </Card>
              <Card onPress={() => router.push('/encounters')}>
                <Text style={{ color: COLORS.primary, fontSize: 12, fontWeight: '700', letterSpacing: 1 }}>
                  ENCOUNTER
                </Text>
                <Text style={{ color: COLORS.ink, fontSize: 18, fontWeight: '800', marginTop: 6 }}>
                  Encounter Klinis
                </Text>
                <Text style={{ color: COLORS.muted, fontSize: 14, marginTop: 4 }}>
                  Kelola asesmen, catatan progres, dan status encounter Anda.
                </Text>
                <Text style={{ color: COLORS.primary, fontSize: 14, fontWeight: '700', marginTop: 12 }}>
                  Buka encounter →
                </Text>
              </Card>
            </>
          )}

          <Button label="Keluar" variant="secondary" onPress={signOut} />
        </>
      )}
    </Screen>
  );
}
