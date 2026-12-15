import { Module } from '@nestjs/common';
import { ActivityModule } from '../activity/activity.module.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { BalancesRepository } from '../groups/balances.repository.js';
import { GroupsModule } from '../groups/groups.module.js';
import { SettlementsController } from './settlements.controller.js';
import { SettlementsRepository } from './settlements.repository.js';
import { SettlementsService } from './settlements.service.js';

@Module({
  imports: [DatabaseModule, ActivityModule, GroupsModule, AuthModule],
  controllers: [SettlementsController],
  providers: [
    SettlementsService,
    SettlementsRepository,
    BalancesRepository,
    AuthGuard,
  ],
  exports: [SettlementsService, SettlementsRepository],
})
export class SettlementsModule {}
