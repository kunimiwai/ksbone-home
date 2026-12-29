import { createParamDecorator, ExecutionContext } from '@nestjs/common';

import { AuthPrincipal } from './auth.types';

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthPrincipal =>
    ctx.switchToHttp().getRequest().user,
);
