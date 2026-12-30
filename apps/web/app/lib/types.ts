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
  return role === 'ADMIN' || role === 'SUPERADMIN' || role === 'FAT' || role === 'MANAGEMENT';
}

export function isClinicalRole(role: UserRole | string | undefined): boolean {
  return role === 'ADMIN' || role === 'SUPERADMIN';
}

export function canManagePayments(role: UserRole | string | undefined): boolean {
  return role === 'FAT';
}

export function canViewReports(role: UserRole | string | undefined): boolean {
  return role === 'FAT' || role === 'MANAGEMENT';
}

export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED' | 'VERIFIED' | 'REJECTED' | 'CANCELLED' | 'PARTIALLY_REFUNDED';
export type SubmissionStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';
export type RefundStatus = 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'PROCESSING' | 'COMPLETED';

export type PaymentMethod = {
  id: string;
  code: string;
  name: string;
  instructions: string;
  requiresProof: boolean;
  active: boolean;
  sortOrder: number;
};

export type PaymentSubmission = {
  id: string;
  paymentId: string;
  methodId: string;
  method: { id: string; code: string; name: string; requiresProof: boolean };
  amountIdr: number;
  currency: string;
  reference: string;
  proofReference: string | null;
  status: SubmissionStatus;
  rejectionReason: string | null;
  submittedById: string;
  submittedAt: string;
  reviewedById: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type RefundHistoryItem = { id: string; fromStatus: RefundStatus | null; toStatus: RefundStatus; changedById: string | null; reason: string | null; createdAt: string };
export type Refund = {
  id: string; paymentId: string; amountIdr: number; currency: string; status: RefundStatus;
  reason: string | null; rejectionReason: string | null; reference: string | null;
  requestedById: string; decidedById: string | null; processedById: string | null; completedById: string | null;
  decidedAt: string | null; processedAt: string | null; completedAt: string | null;
  createdAt: string; updatedAt: string; statusHistory: RefundHistoryItem[];
};

export type PaymentStatusHistoryItem = { id: string; fromStatus: PaymentStatus | null; toStatus: PaymentStatus; changedById: string | null; reason: string | null; createdAt: string };

export type Payment = {
  id: string; bookingId: string; amountIdr: number; currency: string; status: PaymentStatus; providerReference: string | null;
  createdAt: string; updatedAt: string; paidAt: string | null; verifiedAt: string | null; cancelledAt: string | null;
  booking: { id: string; status: BookingStatus; scheduledAt: string; serviceNameSnapshot: string | null; serviceDurationMinutesSnapshot?: number | null; priceSnapshotIdr?: number; customerId?: string; serviceId?: string };
  submissions?: PaymentSubmission[];
  refunds?: Refund[];
  statusHistory?: PaymentStatusHistoryItem[];
};

export type FinancePolicy = { configured: boolean; refundApproverRoles: UserRole[]; updatedAt: string | null };

export type PaymentReport = {
  period: { from: string | null; to: string | null }; status: PaymentStatus | null; currency: 'IDR';
  paymentsCount: number; grossBilledIdr: number; verifiedPaidIdr: number; outstandingIdr: number;
  rejectedCount: number; rejectedAmountIdr: number; refundedCount: number; refundedAmountIdr: number;
  pendingRefundCount: number; pendingRefundAmountIdr: number; rejectedRefundCount: number; rejectedRefundAmountIdr: number;
  paymentsByStatus: { status: PaymentStatus; count: number; amountIdr: number }[];
  refundsByStatus: { status: RefundStatus; count: number; amountIdr: number }[];
};
