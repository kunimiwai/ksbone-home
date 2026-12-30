import { useEffect } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { AuthProvider, useAuth } from '../lib/auth';
import { COLORS } from '../lib/ui';

const MOBILE_ROLES = ['CUSTOMER', 'FISIOTERAPIS'];

function AuthGate() {
  const { user } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    const inProtectedArea = segments[0] === 'services' || segments[0] === 'bookings' || segments[0] === 'payments';
    if (inProtectedArea && (!user || !MOBILE_ROLES.includes(user.role))) {
      router.replace('/');
      return;
    }
    if (segments[0] === 'encounters' && (!user || user.role !== 'FISIOTERAPIS')) {
      router.replace('/');
      return;
    }
    if (segments[0] === 'progress' && (!user || user.role !== 'CUSTOMER')) {
      router.replace('/');
      return;
    }
    if (segments[0] === 'payments' && (!user || user.role !== 'CUSTOMER')) {
      router.replace('/');
    }
  }, [user, segments, router]);

  return null;
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <StatusBar style="dark" />
      <AuthGate />
      <Stack
        screenOptions={{
          headerShown: false,
          headerStyle: { backgroundColor: COLORS.bg },
          headerTintColor: COLORS.ink,
          headerTitleStyle: { fontWeight: '700' },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="services/index" options={{ headerShown: true, title: 'Katalog Layanan' }} />
        <Stack.Screen name="services/[id]" options={{ headerShown: true, title: 'Detail Layanan' }} />
        <Stack.Screen name="bookings/index" options={{ headerShown: true, title: 'Booking' }} />
        <Stack.Screen name="bookings/[id]" options={{ headerShown: true, title: 'Detail Booking' }} />
        <Stack.Screen name="encounters/index" options={{ headerShown: true, title: 'Encounter Klinis' }} />
        <Stack.Screen name="encounters/[id]" options={{ headerShown: true, title: 'Detail Encounter' }} />
        <Stack.Screen name="progress" options={{ headerShown: true, title: 'Progres Rehabilitasi' }} />
        <Stack.Screen name="payments/index" options={{ headerShown: true, title: 'Tagihan & Pembayaran' }} />
        <Stack.Screen name="payments/[id]" options={{ headerShown: true, title: 'Detail Pembayaran' }} />
      </Stack>
    </AuthProvider>
  );
}
