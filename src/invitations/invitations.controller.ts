import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { UserProfile } from '../auth/dto.js';
import {
  InvitationsService,
  type CreateInvitationRequest,
} from './invitations.service.js';

@Controller('invitations')
@UseGuards(AuthGuard)
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Post()
  create(
    @CurrentUser() user: UserProfile,
    @Body() body: CreateInvitationRequest,
  ) {
    return this.invitations.create(user, body);
  }
}
