import React from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  TextInput,
  TextInputProps,
  View,
  ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BookingStatus, EncounterStatus, UserRole } from './api';

export const COLORS = {
  bg: '#F1F7F6',
  primary: '#159B89',
  primaryDark: '#0F7A6C',
  ink: '#102C3D',
  muted: '#49616B',
  soft: '#E7F3F0',
  border: '#DCE8E5',
  white: '#FFFFFF',
  danger: '#C0392B',
};

export function formatIdr(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString('id-ID')}`;
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function roleLabel(role: UserRole): string {
  const labels: Record<UserRole, string> = {
    CUSTOMER: 'Pelanggan',
    FISIOTERAPIS: 'Fisioterapis',
    ADMIN: 'Admin',
    FAT: 'FAT',
    MANAGEMENT: 'Manajemen',
    SUPERADMIN: 'Superadmin',
  };
  return labels[role] ?? role;
}

export const STATUS_LABELS: Record<BookingStatus, string> = {
  REQUESTED: 'Diajukan',
  CONFIRMED: 'Dikonfirmasi',
  ASSIGNED: 'Ditugaskan',
  IN_PROGRESS: 'Sedang Berjalan',
  COMPLETED: 'Selesai',
  CANCELLED: 'Dibatalkan',
};

const STATUS_TONES: Record<BookingStatus, { bg: string; fg: string }> = {
  REQUESTED: { bg: '#FEF3C7', fg: '#92400E' },
  CONFIRMED: { bg: '#DBEAFE', fg: '#1E40AF' },
  ASSIGNED: { bg: '#EDE9FE', fg: '#5B21B6' },
  IN_PROGRESS: { bg: '#CCFBF1', fg: '#0F766E' },
  COMPLETED: { bg: '#DCFCE7', fg: '#166534' },
  CANCELLED: { bg: '#FEE2E2', fg: '#991B1B' },
};

export function StatusBadge({ status }: { status: BookingStatus }) {
  const tone = STATUS_TONES[status] ?? STATUS_TONES.REQUESTED;
  return (
    <View style={[styles.badge, { backgroundColor: tone.bg }]}>
      <Text style={[styles.badgeText, { color: tone.fg }]}>
        {STATUS_LABELS[status] ?? status}
      </Text>
    </View>
  );
}

export const ENCOUNTER_STATUS_LABELS: Record<EncounterStatus, string> = {
  IN_PROGRESS: 'Sedang Berjalan',
  COMPLETED: 'Selesai',
  CANCELLED: 'Dibatalkan',
};

const ENCOUNTER_TONES: Record<EncounterStatus, { bg: string; fg: string }> = {
  IN_PROGRESS: { bg: '#CCFBF1', fg: '#0F766E' },
  COMPLETED: { bg: '#DCFCE7', fg: '#166534' },
  CANCELLED: { bg: '#FEE2E2', fg: '#991B1B' },
};

export function EncounterStatusBadge({ status }: { status: EncounterStatus }) {
  const tone = ENCOUNTER_TONES[status] ?? ENCOUNTER_TONES.IN_PROGRESS;
  return (
    <View style={[styles.badge, { backgroundColor: tone.bg }]}>
      <Text style={[styles.badgeText, { color: tone.fg }]}>
        {ENCOUNTER_STATUS_LABELS[status] ?? status}
      </Text>
    </View>
  );
}

export function Screen({
  children,
  style,
  contentStyle,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
}) {
  return (
    <SafeAreaView style={[styles.safe, style]} edges={['top', 'left', 'right', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[styles.scroll, contentStyle]}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Eyebrow({ children }: { children: React.ReactNode }) {
  return <Text style={styles.eyebrow}>{children}</Text>;
}

export function Heading({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<TextStyle>;
}) {
  return <Text style={[styles.heading, style]}>{children}</Text>;
}

export function Subheading({ children }: { children: React.ReactNode }) {
  return <Text style={styles.subheading}>{children}</Text>;
}

export function Card({
  children,
  style,
  onPress,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
}) {
  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [styles.card, pressed && styles.cardPressed, style]}
      >
        {children}
      </Pressable>
    );
  }
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Row({ label, value }: { label: string; value?: string | null }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value && value.trim() ? value : '—'}</Text>
    </View>
  );
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger';
  loading?: boolean;
  disabled?: boolean;
}) {
  const bg =
    variant === 'primary'
      ? COLORS.primary
      : variant === 'danger'
        ? COLORS.danger
        : COLORS.soft;
  const fg = variant === 'secondary' ? COLORS.primaryDark : COLORS.white;

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg },
        variant === 'secondary' && styles.buttonSecondary,
        pressed && !disabled && !loading && styles.buttonPressed,
        (disabled || loading) && styles.buttonDisabled,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <Text style={[styles.buttonText, { color: fg }]}>{label}</Text>
      )}
    </Pressable>
  );
}

export function Field({
  label,
  hint,
  error,
  style,
  ...inputProps
}: TextInputProps & { label: string; hint?: string; error?: string | null }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        placeholderTextColor="#8FA2A8"
        autoCapitalize="none"
        style={[styles.input, error && styles.inputError, style]}
        {...inputProps}
      />
      {error ? (
        <Text style={styles.errorText}>{error}</Text>
      ) : hint ? (
        <Text style={styles.hintText}>{hint}</Text>
      ) : null}
    </View>
  );
}

export function Notice({
  tone = 'error',
  children,
}: {
  tone?: 'error' | 'success' | 'info';
  children: React.ReactNode;
}) {
  const palette =
    tone === 'success'
      ? { bg: '#E6F6EC', fg: '#166534' }
      : tone === 'info'
        ? { bg: COLORS.soft, fg: COLORS.primaryDark }
        : { bg: '#FDECEA', fg: '#991B1B' };
  return (
    <View style={[styles.notice, { backgroundColor: palette.bg }]}>
      <Text style={[styles.noticeText, { color: palette.fg }]}>{children}</Text>
    </View>
  );
}

export function StateBox({
  loading,
  error,
  empty,
  emptyText,
  onRetry,
  children,
}: {
  loading?: boolean;
  error?: string | null;
  empty?: boolean;
  emptyText?: string;
  onRetry?: () => void;
  children: React.ReactNode;
}) {
  if (loading) {
    return (
      <View style={styles.state}>
        <ActivityIndicator size="large" color={COLORS.primary} />
        <Text style={styles.stateText}>Memuat data...</Text>
      </View>
    );
  }
  if (error) {
    return (
      <View style={styles.state}>
        <Notice>{error}</Notice>
        {onRetry ? (
          <View style={styles.stateAction}>
            <Button label="Coba Lagi" variant="secondary" onPress={onRetry} />
          </View>
        ) : null}
      </View>
    );
  }
  if (empty) {
    return (
      <View style={styles.state}>
        <Text style={styles.stateText}>{emptyText ?? 'Belum ada data.'}</Text>
      </View>
    );
  }
  return <>{children}</>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: 20, paddingBottom: 40 },
  eyebrow: { color: COLORS.primary, fontSize: 12, fontWeight: '700', letterSpacing: 2 },
  heading: { color: COLORS.ink, fontSize: 28, lineHeight: 35, fontWeight: '800', marginTop: 8 },
  subheading: { color: COLORS.muted, fontSize: 15, lineHeight: 22, marginTop: 8 },
  card: {
    backgroundColor: COLORS.white,
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginTop: 14,
    shadowColor: COLORS.ink,
    shadowOpacity: 0.05,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  cardPressed: { opacity: 0.75, transform: [{ scale: 0.99 }] },
  badge: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  badgeText: { fontSize: 12, fontWeight: '700' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, paddingVertical: 6 },
  rowLabel: { fontSize: 13, color: COLORS.muted, flexShrink: 1 },
  rowValue: { fontSize: 14, color: COLORS.ink, fontWeight: '600', flex: 1, textAlign: 'right' },
  button: {
    minHeight: 50,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 18,
    marginTop: 12,
  },
  buttonSecondary: { borderWidth: 1, borderColor: COLORS.border },
  buttonPressed: { opacity: 0.82 },
  buttonDisabled: { opacity: 0.55 },
  buttonText: { fontSize: 15, fontWeight: '700' },
  field: { marginTop: 16 },
  fieldLabel: { color: COLORS.ink, fontSize: 14, fontWeight: '700', marginBottom: 8 },
  input: {
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    minHeight: 50,
    color: COLORS.ink,
    fontSize: 15,
  },
  inputError: { borderColor: COLORS.danger },
  hintText: { color: COLORS.muted, fontSize: 12, marginTop: 6, lineHeight: 17 },
  errorText: { color: COLORS.danger, fontSize: 12, marginTop: 6 },
  notice: { borderRadius: 12, padding: 14, marginTop: 12 },
  noticeText: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  state: { alignItems: 'center', paddingVertical: 36 },
  stateText: { color: COLORS.muted, fontSize: 15, marginTop: 12, textAlign: 'center' },
  stateAction: { width: '100%', maxWidth: 220 },
});
