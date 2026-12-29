import { SetMetadata } from '@nestjs/common';
export type AccessDomain = 'IDENTITY' | 'CLINICAL' | 'FINANCE' | 'OPERATIONS' | 'AGGREGATE';
export const ACCESS_DOMAIN_KEY = 'access_domain';
export const AccessDomainPolicy = (domain: AccessDomain) => SetMetadata(ACCESS_DOMAIN_KEY, domain);
