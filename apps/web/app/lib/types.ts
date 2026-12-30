export type UserRole =
  | 'ADMIN'
  | 'SUPERADMIN'
  | 'FAT'
  | 'MANAGEMENT'
  | 'CUSTOMER'
  | 'FISIOTERAPIS';

export type AuthUser = {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
};

export type AuthSession = {
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
};

export type TokenResponse = {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  user: AuthUser;
};

export type Service = {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  priceIdr: number;
  active: boolean;
  createdAt: string;
};

export type BookingStatus =
  | 'REQUESTED'
  | 'CONFIRMED'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED';

export type Booking = {
  id: string;
  customerId: string;
  therapistId: string | null;
  serviceId: string;
  scheduledAt: string;
  address: string;
  notes: string | null;
  status: BookingStatus;
  priceSnapshotIdr: number;
  serviceNameSnapshot: string | null;
  serviceDurationMinutesSnapshot: number | null;
  serviceDescriptionSnapshot: string | null;
  createdAt: string;
  updatedAt: string;
};

export type StatusHistoryItem = {
  id?: string;
  fromStatus?: BookingStatus | null;
  toStatus?: BookingStatus | null;
  status?: BookingStatus | null;
  actorId?: string | null;
  changedById?: string | null;
  note?: string | null;
  notes?: string | null;
  reason?: string | null;
  createdAt?: string | null;
  changedAt?: string | null;
};

export type AssignmentHistoryItem = {
  id: string;
  therapistId: string;
  assignedById: string | null;
  reason: string | null;
  assignedAt: string;
  endedAt: string | null;
  endedReason: string | null;
};

export type BookingDetail = Booking & {
  statusHistory: StatusHistoryItem[];
  assignmentHistory: AssignmentHistoryItem[];
};

export type TherapistOption = {
  id: string;
  fullName: string;
};

export type EncounterStatus = 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

export type EncounterOperational = {
  id: string;
  bookingId: string;
  customerId: string;
  therapistId: string;
  status: EncounterStatus;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  cancelledAt: string | null;
  releasedToCustomerAt: string | null;
  releasedProgressVersion: number | null;
  booking: {
    id: string;
    status: BookingStatus;
    scheduledAt: string;
    serviceNameSnapshot: string | null;
  };
};

export function isOpsRole(role: UserRole | string | undefined): boolean {
  return role === 'ADMIN' || role === 'SUPERADMIN';
}
