import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  OnModuleDestroy,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { RATE_LIMIT_KEY } from './rate-limit.decorator';

type RateLimitConfig = { limit: number; windowMs: number };
type Hit = { count: number; resetAt: number };

@Injectable()
export class RateLimitGuard implements CanActivate, OnModuleDestroy {
  private readonly hits = new Map<string, Hit>();

  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const config = this.reflector.getAllAndOverride<
      RateLimitConfig | undefined
    >(RATE_LIMIT_KEY, [context.getHandler(), context.getClass()]);
    if (!config) return true;

    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const now = Date.now();

    if (this.hits.size > 1000) {
      for (const [key, entry] of this.hits.entries()) {
        if (entry.resetAt <= now) this.hits.delete(key);
      }
    }

    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const key = `${ip}:${context.getHandler().name}`;
    const entry = this.hits.get(key);

    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + config.windowMs });
      return true;
    }

    if (entry.count < config.limit) {
      entry.count += 1;
      this.hits.set(key, entry);
      return true;
    }

    const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    if (res && typeof res.setHeader === 'function') {
      res.setHeader('Retry-After', String(retryAfter));
    }
    throw new HttpException(
      'Terlalu banyak permintaan, coba lagi nanti',
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  onModuleDestroy(): void {
    this.hits.clear();
  }
}
