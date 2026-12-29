import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';

import { AuditService } from './audit.service';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { AccessPolicy } from './policy.service';
import { RateLimitGuard } from './rate-limit.guard';
import { RolesGuard } from './roles.guard';

@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (c: ConfigService) => ({
        secret: c.getOrThrow<string>('JWT_ACCESS_SECRET'),
        signOptions: {
          issuer: 'ksbone-home',
          audience: 'ksbone-clients',
        },
        verifyOptions: {
          issuer: 'ksbone-home',
          audience: 'ksbone-clients',
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthGuard,
    RolesGuard,
    AccessPolicy,
    AuditService,
    RateLimitGuard,
    {
      provide: APP_GUARD,
      useClass: AuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
  ],
  exports: [
    AuthService,
    AuthGuard,
    RolesGuard,
    AccessPolicy,
    AuditService,
    JwtModule,
  ],
})
export class AuthModule {}
