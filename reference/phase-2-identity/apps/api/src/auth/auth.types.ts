import { UserRole } from '@prisma/client';

export interface AuthPrincipal {
  userId: string;
  role: UserRole;
  sessionId: string;
  tokenId: string;
}
