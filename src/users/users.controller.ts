import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { UserProfile } from '../auth/dto.js';
import { UsersService } from './users.service.js';

@Controller('users')
@UseGuards(AuthGuard)
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('search')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  search(@CurrentUser() user: UserProfile, @Query('q') query: string) {
    return this.users.search(user.id, query);
  }
}
