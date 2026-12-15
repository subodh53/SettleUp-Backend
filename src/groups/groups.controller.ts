import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { UserProfile } from '../auth/dto.js';
import {
  GroupsService,
  type AddMemberRequest,
  type CreateGroupRequest,
  type RenameGroupRequest,
} from './groups.service.js';
import { BalancesService } from './balances.service.js';

@Controller('groups')
@UseGuards(AuthGuard)
export class GroupsController {
  constructor(
    private readonly groups: GroupsService,
    private readonly balancesService: BalancesService,
  ) {}

  @Post()
  create(@CurrentUser() user: UserProfile, @Body() body: CreateGroupRequest) {
    return this.groups.create(user, body);
  }

  @Get()
  list(@CurrentUser() user: UserProfile) {
    return this.groups.list(user);
  }

  @Get(':id')
  detail(@CurrentUser() user: UserProfile, @Param('id') id: string) {
    return this.groups.detail(user, id);
  }

  @Patch(':id')
  rename(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Body() body: RenameGroupRequest,
  ) {
    return this.groups.rename(user, id, body);
  }

  @Get(':id/balances')
  balances(@CurrentUser() user: UserProfile, @Param('id') id: string) {
    return this.balancesService.getBalances(user, id);
  }

  @Delete(':id/members/:userId')
  @HttpCode(204)
  async removeMember(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ): Promise<void> {
    await this.groups.removeMember(user, id, userId);
  }

  @Post(':id/members')
  addMember(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Body() body: AddMemberRequest,
  ) {
    return this.groups.addMember(user, id, body);
  }
}
