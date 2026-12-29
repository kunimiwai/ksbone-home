import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AuthService {
  constructor(private prisma: PrismaService, private jwt: JwtService) {}

  async login(email: string, password: string, meta: { ip?: string; userAgent?: string }) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (!user || user.status !== 'ACTIVE' ||
        !(await argon2.verify(user.passwordHash, password))) {
      throw new UnauthorizedException('Email atau kata sandi tidak valid');
    }
    const tokenId = randomUUID();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const token = await this.jwt.signAsync(
      { sub: user.id, jti: tokenId, role: user.role },
      { expiresIn: '15m' },
    );
    await this.prisma.authSession.create({
      data: {
        userId: user.id, tokenId, tokenHash: tokenId, expiresAt,
        ipAddress: meta.ip, userAgent: meta.userAgent,
      },
    });
    await this.prisma.user.update({
      where: { id: user.id }, data: { lastLoginAt: new Date() },
    });
    await this.prisma.auditEvent.create({
      data: {
        actorUserId: user.id, domain: 'IDENTITY', action: 'LOGIN',
        resourceType: 'AuthSession', resourceId: tokenId, outcome: 'SUCCESS',
        ipAddress: meta.ip, userAgent: meta.userAgent,
      },
    });
    return { accessToken: token, tokenType: 'Bearer', expiresIn: 900 };
  }

  async logout(sessionId: string, userId: string) {
    const session = await this.prisma.authSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.prisma.auditEvent.create({
      data: {
        actorUserId: userId, domain: 'IDENTITY', action: 'LOGOUT',
        resourceType: 'AuthSession', resourceId: sessionId,
        outcome: session.count ? 'SUCCESS' : 'NOOP',
      },
    });
    return { success: true };
  }

  static hashPassword(password: string) {
    return argon2.hash(password, { type: argon2.argon2id });
  }
}
