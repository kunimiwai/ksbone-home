import { UserRole } from '@prisma/client';

export interface AuthPrincipal {
  id: string;
  role: UserRole;
  sessionId: string;
}
