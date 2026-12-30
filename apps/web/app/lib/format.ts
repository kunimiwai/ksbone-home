import type { BookingStatus, EncounterStatus, UserRole } from './types';

const idrFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

export function formatRupiah(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Rp 0';
  return idrFormatter.format(Math.round(value));
}

const dateTimeFormatter = new Intl.DateTimeFormat('id-ID', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return dateTimeFormatter.format(date);
}

export function shortId(id: string | null | undefined): string {
  if (!id) return '-';
  return id.length > 13 ? `${id.slice(0, 8)}…` : id;
}

export const STATUS_LABELS: Record<BookingStatus, string> = {
  REQUESTED: 'Diminta',
  CONFIRMED: 'Dikonfirmasi',
  ASSIGNED: 'Fisioterapis Ditugaskan',
  IN_PROGRESS: 'Sedang Berjalan',
  COMPLETED: 'Selesai',
  CANCELLED: 'Dibatalkan',
};

export const ENCOUNTER_STATUS_LABELS: Record<EncounterStatus, string> = {
  IN_PROGRESS: 'Berlangsung',
  COMPLETED: 'Selesai',
  CANCELLED: 'Dibatalkan',
};

export const ALL_STATUSES: BookingStatus[] = [
  'REQUESTED',
  'CONFIRMED',
  'ASSIGNED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
];

export const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: 'Admin',
  SUPERADMIN: 'Superadmin',
  FAT: 'FAT',
  MANAGEMENT: 'Management',
  CUSTOMER: 'Pelanggan',
  FISIOTERAPIS: 'Fisioterapis',
};


export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Menunggu',
  PAID: 'Dibayar',
  FAILED: 'Gagal',
  REFUNDED: 'Refund penuh',
  VERIFIED: 'Terverifikasi',
  REJECTED: 'Ditolak',
  CANCELLED: 'Dibatalkan',
  PARTIALLY_REFUNDED: 'Refund sebagian',
};

export const SUBMISSION_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Menunggu verifikasi',
  VERIFIED: 'Terverifikasi',
  REJECTED: 'Ditolak',
};

export const REFUND_STATUS_LABELS: Record<string, string> = {
  REQUESTED: 'Diminta',
  APPROVED: 'Disetujui',
  REJECTED: 'Ditolak',
  PROCESSING: 'Diproses',
  COMPLETED: 'Selesai',
};
