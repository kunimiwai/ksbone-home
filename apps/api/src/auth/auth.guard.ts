import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';

import { PrismaService } from '../prisma/prisma.service';
import { IS_PUBLIC_KEY } from './public.decorator';

type AccessTokenPayload = {
  sub?: string;
  sid?: string;
  role?: string;
};

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private jwt: JwtService,
    private db: PrismaService,
    private reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest();
    const header = req.headers?.authorization as string | undefined;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Sesi tidak valid atau kedaluwarsa');
    }

    try {
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(
        header.slice(7),
      );
      if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') {
        throw new Error('invalid-payload');
      }

      const session = await this.db.authSession.findFirst({
        where: {
          id: payload.sid,
          userId: payload.sub,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        include: { user: true },
      });

      if (!session || session.user.status !== 'ACTIVE') {
        throw new Error('invalid-session');
      }

      req.user = {
        id: session.user.id,
        role: session.user.role,
        sessionId: session.id,
      };
      return true;
    } catch {
      throw new UnauthorizedException('Sesi tidak valid atau kedaluwarsa');
    }
  }
}
