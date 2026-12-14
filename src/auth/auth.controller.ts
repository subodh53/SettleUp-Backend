import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import type {
  LoginRequest,
  RegisterRequest,
  VerifyEmailRequest,
} from './dto.js';

const SESSION_COOKIE = 'sid';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function sessionToken(request: Request): string | undefined {
  const header = request.headers.cookie;
  if (!header) {
    return undefined;
  }
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === SESSION_COOKIE) {
      return decodeURIComponent(rest.join('='));
    }
  }
  return undefined;
}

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
    await this.auth.logout(sessionToken(request));
    response.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  @Get('me')
  async me(@Req() request: Request) {
    return this.auth.me(sessionToken(request));
  }
}
