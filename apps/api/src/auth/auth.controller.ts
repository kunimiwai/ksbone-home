import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';

import { LoginDto, RefreshTokenDto, RegisterDto } from './auth.dto';
import { AuthService } from './auth.service';
import { AuthPrincipal } from './auth.types';
import { CurrentUser } from './current-user.decorator';
import { Public } from './public.decorator';
import { RateLimit } from './rate-limit.decorator';
import { RateLimitGuard } from './rate-limit.guard';
import { ALL_ROLES, Roles } from './roles.decorator';

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Post('register')
  @Public()
  @RateLimit(5, 60000)
  @UseGuards(RateLimitGuard)
  @HttpCode(HttpStatus.CREATED)
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Post('login')
  @Public()
  @RateLimit(10, 60000)
  @UseGuards(RateLimitGuard)
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: LoginDto, @Headers('user-agent') userAgent?: string) {
    return this.auth.login(dto, { userAgent });
  }

  @Post('refresh')
  @Public()
  @RateLimit(20, 60000)
  @UseGuards(RateLimitGuard)
  @HttpCode(HttpStatus.OK)
  refresh(
    @Body() dto: RefreshTokenDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.auth.refresh(dto.refreshToken, { userAgent });
  }

  @Post('logout')
  @Roles(...ALL_ROLES)
  @HttpCode(HttpStatus.OK)
  logout(@CurrentUser() user: AuthPrincipal) {
    return this.auth.logout(user);
  }

  @Post('logout-all')
  @Roles(...ALL_ROLES)
  @HttpCode(HttpStatus.OK)
  logoutAll(@CurrentUser() user: AuthPrincipal) {
    return this.auth.logoutAll(user);
  }

  @Get('me')
  @Roles(...ALL_ROLES)
  me(@CurrentUser() user: AuthPrincipal) {
    return this.auth.me(user);
  }

  @Get('sessions')
  @Roles(...ALL_ROLES)
  sessions(@CurrentUser() user: AuthPrincipal) {
    return this.auth.listSessions(user);
  }

  @Delete('sessions/:id')
  @Roles(...ALL_ROLES)
  @HttpCode(HttpStatus.OK)
  revokeSession(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.auth.revokeSession(user, id);
  }
}
