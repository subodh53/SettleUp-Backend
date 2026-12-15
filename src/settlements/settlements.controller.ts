import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { UserProfile } from '../auth/dto.js';
import {
  SettlementsService,
  type ExecuteSettlementRequest,
} from './settlements.service.js';

@Controller('groups')
@UseGuards(AuthGuard)
export class SettlementsController {
  constructor(private readonly settlements: SettlementsService) {}

  @Get(':id/settlements/preview')
  preview(@CurrentUser() user: UserProfile, @Param('id') id: string) {
    return this.settlements.preview(user, id);
  }

  @Post(':id/settlements')
  execute(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Body() body: ExecuteSettlementRequest,
  ) {
    return this.settlements.execute(user, id, body ?? {});
  }
}
