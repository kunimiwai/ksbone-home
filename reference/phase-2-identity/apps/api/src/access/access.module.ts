import { Module } from '@nestjs/common';
import { AccessDomainGuard } from './access-domain.guard';
@Module({ providers: [AccessDomainGuard], exports: [AccessDomainGuard] })
export class AccessModule {}
