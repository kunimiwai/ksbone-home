import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma, UserRole } from '@prisma/client';
import * as argon2 from 'argon2';
import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from './audit.service';
import { AuthPrincipal } from './auth.types';

export const SAFE_USER_SELECT = {
  id: true,
  email: true,
  phone: true,
  fullName: true,
  role: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} as const;

function positiveInt(value: unknown, fallback: number): number {
  const n = typeof value === 'string' ? Number(value) : NaN;
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private dummyHashPromise = argon2.hash('timing-equalizer-dummy-password', {
    type: argon2.argon2id,
  });

  constructor(
    private db: PrismaService,
    private jwt: JwtService,
    private config: ConfigService,
    private audit: AuditService,
  ) {}

  static hashPassword(password: string): Promise<string> {
    return argon2.hash(password, { type: argon2.argon2id });
  }

  private get accessTtlSeconds(): number {
    return positiveInt(this.config.get('JWT_ACCESS_TTL_SECONDS'), 900);
  }

  private get refreshTtlSeconds(): number {
    return positiveInt(this.config.get('REFRESH_TOKEN_TTL_SECONDS'), 604800);
  }

  private async signAccess(
    user: { id: string; role: UserRole },
    sessionId: string,
  ) {
    return this.jwt.signAsync(
      {
        sub: user.id,
        sid: sessionId,
        role: user.role,
        jti: randomUUID(),
      },
      {
        issuer: 'ksbone-home',
        audience: 'ksbone-clients',
        expiresIn: this.accessTtlSeconds,
      },
    );
  }

  private newRefreshToken() {
    const rawRefresh = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(rawRefresh).digest('hex');
    return { rawRefresh, tokenHash };
  }

  private toTokenResponse(
    accessToken: string,
    refreshToken: string,
    user: { id: string; email: string; fullName: string; role: UserRole },
  ) {
    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: this.accessTtlSeconds,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
      },
    };
  }

  async register(dto: { email: string; password: string; fullName: string }) {
    const email = dto.email.trim().toLowerCase();
    const passwordHash = await AuthService.hashPassword(dto.password);
    const fullName = dto.fullName.trim();

    try {
      const user = await this.db.user.create({
        data: {
          email,
          fullName,
          passwordHash,
          role: 'CUSTOMER',
          status: 'ACTIVE',
        },
      });
      await this.audit.record({
        actorId: user.id,
        action: 'AUTH_REGISTER_SUCCESS',
        resourceType: 'User',
        resourceId: user.id,
        metadata: { role: 'CUSTOMER' },
      });
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2002'
      ) {
        throw error;
      }
      await this.audit.record({
        actorId: null,
        action: 'AUTH_REGISTER_DUPLICATE',
        resourceType: 'User',
        resourceId: null,
        metadata: {},
      });
    }

    return {
      message:
        'Jika email belum terdaftar, akun telah dibuat dan dapat digunakan untuk login.',
    };
  }

  async login(
    dto: { email: string; password: string },
    meta?: { userAgent?: string },
  ) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.db.user.findUnique({ where: { email } });
    const passwordHash = user ? user.passwordHash : await this.dummyHashPromise;
    let valid = false;
    try {
      valid = await argon2.verify(passwordHash, dto.password);
    } catch {
      valid = false;
    }

    if (!user || !valid || user.status !== 'ACTIVE') {
      await this.audit.record({
        actorId: user?.id ?? null,
        action: 'AUTH_LOGIN_FAILED',
        resourceType: 'AuthSession',
        resourceId: null,
        metadata: {
          reason:
            !user || !valid ? 'INVALID_CREDENTIALS' : 'ACCOUNT_NOT_ACTIVE',
        },
      });
      throw new UnauthorizedException('Email atau kata sandi tidak valid');
    }

    const { rawRefresh, tokenHash } = this.newRefreshToken();
    const expiresAt = new Date(Date.now() + this.refreshTtlSeconds * 1000);
    const session = await this.db.authSession.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
        lastUsedAt: new Date(),
        userAgent: meta?.userAgent ? meta.userAgent.slice(0, 255) : null,
      },
    });

    const accessToken = await this.signAccess(user, session.id);
    await this.audit.record({
      actorId: user.id,
      action: 'AUTH_LOGIN_SUCCESS',
      resourceType: 'AuthSession',
      resourceId: session.id,
      metadata: {},
    });

    return this.toTokenResponse(accessToken, rawRefresh, user);
  }

  // Deny/reuse paths must still deny and revoke even when audit storage fails.
  private async recordAuditBestEffort(entry: {
    actorId?: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.audit.record(entry);
    } catch (error) {
      this.logger.error(
        `Audit write failed for ${entry.action}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  async refresh(rawToken: string, _meta?: { userAgent?: string }) {
    const hash = createHash('sha256').update(rawToken).digest('hex');
    const session = await this.db.authSession.findUnique({
      where: { tokenHash: hash },
      include: { user: true },
    });

    const invalid = () =>
      new UnauthorizedException('Sesi tidak valid atau kedaluwarsa');

    if (!session) {
      const reused = await this.db.authSession.findUnique({
        where: { previousTokenHash: hash },
        select: { id: true, userId: true },
      });
      if (reused) {
        await this.db.authSession.updateMany({
          where: { id: reused.id },
          data: { revokedAt: new Date() },
        });
        await this.recordAuditBestEffort({
          actorId: reused.userId,
          action: 'AUTH_TOKEN_REUSE',
          resourceType: 'AuthSession',
          resourceId: reused.id,
          metadata: { reason: 'ROTATED_TOKEN_REUSE' },
        });
        throw invalid();
      }

      await this.recordAuditBestEffort({
        actorId: null,
        action: 'AUTH_REFRESH_FAILED',
        resourceType: 'AuthSession',
        resourceId: null,
        metadata: { reason: 'INVALID_TOKEN' },
      });
      throw invalid();
    }

    if (session.revokedAt) {
      await this.recordAuditBestEffort({
        actorId: session.userId,
        action: 'AUTH_REFRESH_FAILED',
        resourceType: 'AuthSession',
        resourceId: session.id,
        metadata: { reason: 'REVOKED' },
      });
      throw invalid();
    }

    if (session.expiresAt <= new Date()) {
      await this.recordAuditBestEffort({
        actorId: session.userId,
        action: 'AUTH_REFRESH_FAILED',
        resourceType: 'AuthSession',
        resourceId: session.id,
        metadata: { reason: 'EXPIRED' },
      });
      throw invalid();
    }

    if (session.user.status !== 'ACTIVE') {
      await this.db.authSession.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.recordAuditBestEffort({
        actorId: session.userId,
        action: 'AUTH_REFRESH_FAILED',
        resourceType: 'AuthSession',
        resourceId: session.id,
        metadata: { reason: 'ACCOUNT_NOT_ACTIVE' },
      });
      throw invalid();
    }

    const { rawRefresh: newRaw, tokenHash: newHash } = this.newRefreshToken();
    // Sign before CAS so a signing failure never leaves an undelivered rotation committed.
    const accessToken = await this.signAccess(session.user, session.id);
    const res = await this.db.authSession.updateMany({
      where: { id: session.id, tokenHash: hash, revokedAt: null },
      data: {
        tokenHash: newHash,
        previousTokenHash: hash,
        lastUsedAt: new Date(),
      },
    });

    if (res.count !== 1) {
      await this.db.authSession.updateMany({
        where: { id: session.id },
        data: { revokedAt: new Date() },
      });
      await this.recordAuditBestEffort({
        actorId: session.userId,
        action: 'AUTH_TOKEN_REUSE',
        resourceType: 'AuthSession',
        resourceId: session.id,
        metadata: { reason: 'CONCURRENT_ROTATION' },
      });
      throw invalid();
    }

    try {
      await this.audit.record({
        actorId: session.user.id,
        action: 'AUTH_TOKEN_REFRESH',
        resourceType: 'AuthSession',
        resourceId: session.id,
        metadata: {},
      });
    } catch {
      // Fail closed after committed rotation: never restore old tokenHash (would
      // re-enable old token), and never return tokens that lack their audit event.
      // Only SHA-256 of the undelivered newRaw is in DB, so revoking makes it unusable.
      await this.db.authSession
        .updateMany({
          where: { id: session.id },
          data: { revokedAt: new Date() },
        })
        .catch(() => undefined);
      await this.recordAuditBestEffort({
        actorId: session.user.id,
        action: 'AUTH_REFRESH_FAILED',
        resourceType: 'AuthSession',
        resourceId: session.id,
        metadata: { reason: 'POST_ROTATION_FAILURE' },
      });
      throw invalid();
    }

    return this.toTokenResponse(accessToken, newRaw, session.user);
  }

  async logout(principal: AuthPrincipal) {
    const res = await this.db.authSession.updateMany({
      where: {
        id: principal.sessionId,
        userId: principal.id,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
    await this.audit.record({
      actorId: principal.id,
      action: 'AUTH_LOGOUT',
      resourceType: 'AuthSession',
      resourceId: principal.sessionId,
      metadata: { revokedCount: res.count },
    });
    return { success: true };
  }

  async logoutAll(principal: AuthPrincipal) {
    const res = await this.db.authSession.updateMany({
      where: { userId: principal.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.audit.record({
      actorId: principal.id,
      action: 'AUTH_LOGOUT_ALL',
      resourceType: 'User',
      resourceId: principal.id,
      metadata: { revokedCount: res.count },
    });
    return { success: true, revokedCount: res.count };
  }

  async me(principal: AuthPrincipal) {
    return this.db.user.findUnique({
      where: { id: principal.id },
      select: SAFE_USER_SELECT,
    });
  }

  async listSessions(principal: AuthPrincipal) {
    const sessions = await this.db.authSession.findMany({
      where: { userId: principal.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        userAgent: true,
        createdAt: true,
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
      },
    });
    return sessions.map((s) => ({
      ...s,
      current: s.id === principal.sessionId,
    }));
  }

  async revokeSession(principal: AuthPrincipal, sessionId: string) {
    const session = await this.db.authSession.findUnique({
      where: { id: sessionId },
      select: { id: true, userId: true, revokedAt: true },
    });

    if (!session) {
      throw new NotFoundException();
    }

    if (session.userId !== principal.id) {
      await this.audit.record({
        actorId: principal.id,
        action: 'ACCESS_DENIED',
        resourceType: 'AuthSession',
        resourceId: session.id,
        metadata: { reason: 'NOT_SESSION_OWNER' },
      });
      throw new ForbiddenException('Akses ditolak');
    }

    if (session.revokedAt === null) {
      await this.db.authSession.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record({
        actorId: principal.id,
        action: 'AUTH_SESSION_REVOKE',
        resourceType: 'AuthSession',
        resourceId: session.id,
        metadata: {},
      });
    }

    return { success: true };
  }
}
