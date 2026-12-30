export type UserRole =
  | 'CUSTOMER'
  | 'FISIOTERAPIS'
  | 'ADMIN'
  | 'FAT'
  | 'MANAGEMENT'
  | 'SUPERADMIN';

export type BookingStatus =
  | 'REQUESTED'
  | 'CONFIRMED'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  user: AuthUser;
}

export interface ServiceItem {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  priceIdr: number;
  active?: boolean;
}

export interface StatusHistoryItem {
  fromStatus: BookingStatus | null;
  toStatus: BookingStatus;
  reason: string | null;
  createdAt: string;
}

export interface Booking {
  id: string;
  serviceId: string;
  customerId?: string;
  therapistId?: string | null;
  scheduledAt: string;
  address: string;
  notes: string | null;
  status: BookingStatus;
  priceSnapshotIdr: number;
  serviceNameSnapshot?: string;
  serviceDurationMinutesSnapshot?: number;
  statusHistory?: StatusHistoryItem[];
  createdAt?: string;
}

export type EncounterStatus = 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

export interface EncounterBookingRef {
  id: string;
  status: BookingStatus;
  scheduledAt: string;
  serviceNameSnapshot?: string | null;
}

export interface EncounterAssessment {
  id: string;
  version: number;
  chiefComplaint?: string | null;
  relevantHistory?: string | null;
  examinationFindings?: string | null;
  rehabilitationGoals?: string | null;
  planAndInterventions?: string | null;
  outcomeEvaluation?: string | null;
  changeReason?: string | null;
  createdById?: string;
  createdAt: string;
}

export interface EncounterProgressNote {
  id: string;
  version: number;
  sessionSummary: string;
  followUp?: string | null;
  changeReason?: string | null;
  createdById?: string;
  createdAt: string;
}

export interface EncounterStatusHistoryItem {
  id: string;
  fromStatus: EncounterStatus | null;
  toStatus: EncounterStatus;
  changedById?: string;
  reason?: string | null;
  createdAt: string;
}

export interface EncounterOperational {
  id: string;
  bookingId: string;
  customerId?: string;
  therapistId?: string;
  status: EncounterStatus;
  createdAt: string;
  updatedAt?: string;
  completedAt?: string | null;
  cancelledAt?: string | null;
  releasedToCustomerAt?: string | null;
  releasedProgressVersion?: number | null;
  booking?: EncounterBookingRef | null;
  latestAssessmentVersion?: number | null;
  latestProgressVersion?: number | null;
}

export interface EncounterDetail extends EncounterOperational {
  statusReason?: string | null;
  assessments?: EncounterAssessment[];
  progressNotes?: EncounterProgressNote[];
  statusHistory?: EncounterStatusHistoryItem[];
}

export interface CustomerProgressItem {
  id: string;
  bookingId: string;
  status: EncounterStatus;
  completedAt?: string | null;
  releasedToCustomerAt?: string | null;
  booking?: {
    id: string;
    scheduledAt: string;
    serviceNameSnapshot?: string | null;
  } | null;
  progress: {
    version: number;
    sessionSummary: string;
    followUp?: string | null;
    createdAt: string;
  };
}

export type PaymentStatus =
  | 'PENDING'
  | 'PAID'
  | 'FAILED'
  | 'REFUNDED'
  | 'VERIFIED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'PARTIALLY_REFUNDED';

export type PaymentSubmissionStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';

export type RefundStatus = 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'PROCESSING' | 'COMPLETED';

export interface PaymentMethod {
  id: string;
  code: string;
  name: string;
  instructions: string | null;
  requiresProof: boolean;
  active: boolean;
  sortOrder: number;
}

export interface PaymentSubmission {
  id: string;
  methodId: string;
  method: { id: string; code: string; name: string; requiresProof: boolean };
  amountIdr: number;
  currency: string;
  reference: string;
  proofReference: string | null;
  status: PaymentSubmissionStatus;
  rejectionReason: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface RefundStatusHistoryItem {
  fromStatus: RefundStatus | null;
  toStatus: RefundStatus;
  createdAt: string;
}

export interface PaymentRefund {
  id: string;
  paymentId: string;
  amountIdr: number;
  currency: string;
  status: RefundStatus;
  reason: string | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
  decidedAt: string | null;
  processedAt: string | null;
  completedAt: string | null;
  statusHistory: RefundStatusHistoryItem[];
}

export interface PaymentStatusHistoryItem {
  fromStatus: PaymentStatus | null;
  toStatus: PaymentStatus;
  createdAt: string;
}

export interface Payment {
  id: string;
  bookingId: string;
  amountIdr: number;
  currency: string;
  status: PaymentStatus;
  createdAt: string;
  updatedAt: string;
  paidAt: string | null;
  verifiedAt: string | null;
  cancelledAt: string | null;
  booking: {
    id: string;
    status: BookingStatus;
    scheduledAt: string;
    serviceNameSnapshot: string | null;
    serviceDurationMinutesSnapshot: number | null;
    priceSnapshotIdr: number;
  };
  submissions: PaymentSubmission[];
  refunds: PaymentRefund[];
  statusHistory: PaymentStatusHistoryItem[];
}

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

// Android emulator reaches the host on 10.0.2.2; set EXPO_PUBLIC_API_URL to override.
const envUrl = (globalThis as any)?.process?.env?.EXPO_PUBLIC_API_URL;
const rawBaseUrl =
  typeof envUrl === 'string' && envUrl.trim() ? envUrl.trim() : 'http://localhost:3001/api';
const BASE_URL = rawBaseUrl.replace(/\/+$/, '');

interface Session {
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

let session: Session | null = null;
let onSessionExpired: (() => void) | null = null;

export function getSession(): Session | null {
  return session;
}

export function setSession(next: Session | null): void {
  session = next;
}

export function setSessionExpireHandler(handler: (() => void) | null): void {
  onSessionExpired = handler;
}

function messageFromBody(body: unknown, fallback: string): string {
  if (body && typeof body === 'object' && 'message' in body) {
    const message = (body as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message;
    if (Array.isArray(message) && message.length) {
      return message.map((part) => String(part)).join('; ');
    }
  }
  return fallback;
}

async function readBody(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function jsonHeaders(extra?: Record<string, string>): Record<string, string> {
  return { 'Content-Type': 'application/json', ...extra };
}

export async function loginRequest(body: {
  email: string;
  password: string;
}): Promise<AuthResponse> {
  const res = await fetch(`${BASE_URL}/auth/login`, {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify(body),
  });
  const data = await readBody(res);
  if (!res.ok) {
    throw new ApiError(messageFromBody(data, 'Gagal masuk. Coba lagi.'), res.status);
  }
  return data as AuthResponse;
}

export async function logoutRequest(): Promise<void> {
  const token = session?.accessToken;
  session = null;
  if (!token) return;
  try {
    await fetch(`${BASE_URL}/auth/logout`, {
      method: 'POST',
      headers: jsonHeaders({ Authorization: `Bearer ${token}` }),
    });
  } catch {
    // Best effort: local session is already cleared.
  }
}

async function refreshSession(): Promise<boolean> {
  const refreshToken = session?.refreshToken;
  if (!refreshToken) return false;

  const res = await fetch(`${BASE_URL}/auth/refresh`, {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({ refreshToken }),
  });
  const data = await readBody(res);
  if (!res.ok || !data || typeof data !== 'object') return false;

  const refreshed = data as Partial<AuthResponse>;
  if (!refreshed.accessToken || !refreshed.refreshToken || !session) return false;

  session = {
    ...session,
    accessToken: refreshed.accessToken,
    refreshToken: refreshed.refreshToken,
    user: refreshed.user ?? session.user,
  };
  return true;
}

export async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = session?.accessToken;
  if (!token) throw new ApiError('Sesi tidak ditemukan. Silakan masuk lagi.', 401);

  const url = `${BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  const send = (accessToken: string) =>
    fetch(url, {
      ...options,
      headers: jsonHeaders({
        Authorization: `Bearer ${accessToken}`,
        ...(options.headers as Record<string, string> | undefined),
      }),
    });

  let res = await send(token);
  if (res.status === 401) {
    let refreshed = false;
    try {
      refreshed = await refreshSession();
    } catch {
      refreshed = false;
    }
    if (!refreshed || !session) {
      session = null;
      onSessionExpired?.();
      const data = await readBody(res);
      throw new ApiError(messageFromBody(data, 'Sesi berakhir. Silakan masuk lagi.'), 401);
    }
    res = await send(session.accessToken);
  }

  const data = await readBody(res);
  if (!res.ok) {
    throw new ApiError(messageFromBody(data, `Permintaan gagal (${res.status})`), res.status);
  }
  return data as T;
}

export function createIdempotencyKey(): string {
  return `mob-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function errorMessage(error: unknown, fallback = 'Terjadi kesalahan. Coba lagi.'): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}


export async function listMyPayments(): Promise<Payment[]> {
  return request<Payment[]>('/payments?limit=50');
}
export async function getPayment(id: string): Promise<Payment> {
  return request<Payment>(`/payments/${id}`);
}
export async function listActivePaymentMethods(): Promise<PaymentMethod[]> {
  return request<PaymentMethod[]>('/payments/methods');
}
export async function submitPayment(paymentId: string, body: { methodId: string; reference: string; proofReference?: string }): Promise<PaymentSubmission> {
  return request<PaymentSubmission>(`/payments/${paymentId}/submissions`, {
    method: 'POST',
    headers: { 'Idempotency-Key': createIdempotencyKey(), 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
export async function requestPaymentRefund(paymentId: string, body: { amountIdr: number; reason?: string }): Promise<PaymentRefund> {
  return request<PaymentRefund>(`/payments/${paymentId}/refunds`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
