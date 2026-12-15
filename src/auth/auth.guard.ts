import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from './auth.service.js';
import type { UserProfile } from './dto.js';
import { sessionTokenFromRequest } from './session-cookie.js';

export type AuthenticatedRequest = Request & { user: UserProfile };

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    request.user = await this.auth.me(sessionTokenFromRequest(request));
    return true;
  }
}
