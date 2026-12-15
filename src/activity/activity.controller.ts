import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { UserProfile } from '../auth/dto.js';
import { ActivityService } from './activity.service.js';

@Controller()
@UseGuards(AuthGuard)
export class ActivityController {
  constructor(private readonly activity: ActivityService) {}

  @Get('groups/:id/activity')
  groupFeed(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const pagination = this.activity.parsePagination(page, limit);
    return this.activity.groupFeed(user, id, pagination.page, pagination.limit);
  }

  @Get('activity')
  globalFeed(
    @CurrentUser() user: UserProfile,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const pagination = this.activity.parsePagination(page, limit);
    return this.activity.globalFeed(user, pagination.page, pagination.limit);
  }
}
