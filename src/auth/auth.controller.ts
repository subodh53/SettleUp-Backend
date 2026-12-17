import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import { AuthGuard } from './auth.guard.js';
import { CurrentUser } from './current-user.decorator.js';
import type {
  AcceptInviteRequest,
  LoginRequest,
  RegisterRequest,
  UpdateProfileRequest,
  UserProfile,
  VerifyEmailRequest,
} from './dto.js';
import { SESSION_COOKIE, sessionTokenFromRequest } from './session-cookie.js';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function setSessionCookie(response: Response, token: string): void {
  response.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SEVEN_DAYS_MS,
    path: '/',
  });
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  async register(@Body() body: RegisterRequest): Promise<{ message: string }> {
    await this.auth.register(body);
    return {
      message: 'If the email is eligible, a verification link has been sent.',
    };
  }

  @Post('verify-email')
  async verifyEmail(
    @Body() body: VerifyEmailRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { token, user } = await this.auth.verifyEmail(body?.token);
    setSessionCookie(response, token);
    return user;
  }

  @Post('login')
  async login(
    @Body() body: LoginRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { token, user } = await this.auth.login(body);
    setSessionCookie(response, token);
    return user;
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logout(sessionTokenFromRequest(request));
    response.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  @Post('accept-invite')
  async acceptInvite(
    @Body() body: AcceptInviteRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { token, user } = await this.auth.acceptInvite(body);
    setSessionCookie(response, token);
    return user;
  }

  @Get('me')
  async me(@Req() request: Request) {
    return this.auth.me(sessionTokenFromRequest(request));
  }

  @Patch('me')
  @UseGuards(AuthGuard)
  async updateMe(
    @CurrentUser() user: UserProfile,
    @Body() body: UpdateProfileRequest,
  ) {
    return this.auth.updateProfile(user.id, body);
  }
}
