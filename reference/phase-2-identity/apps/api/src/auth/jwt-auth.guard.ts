import {
  CanActivate, ExecutionContext, Injectable, UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private jwt: JwtService, private prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const header = request.headers.authorization as string | undefined;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException();
    try {
      const payload = await this.jwt.verifyAsync(header.slice(7));
      if (!payload.sub || !payload.jti) throw new Error('Invalid claims');
      const session = await this.prisma.authSession.findFirst({
        where: {
          tokenId: payload.jti,
          userId: payload.sub,
          revokedAt: null,
          expiresAt: { gt: new Date() },
          tokenHash: payload.jti,
        },
        include: { user: true },
      });
      if (!session || session.user.status !== 'ACTIVE') throw new Error('Inactive session');
      request.user = {
        userId: session.userId,
        role: session.user.role,
        sessionId: session.id,
        tokenId: payload.jti,
      };
      return true;
    } catch {
      throw new UnauthorizedException('Invalid or expired session');
    }
  }
}
