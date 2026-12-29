import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './src/prisma/prisma.module';
import { AuthModule } from './src/auth/auth.module';
import { AccessDomainGuard } from './src/access/access-domain.guard';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule, AuthModule],
  providers: [AccessDomainGuard],
})
export class AppModule {}
