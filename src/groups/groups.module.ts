import { Module } from '@nestjs/common';
import { ActivityModule } from '../activity/activity.module.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { AuthModule } from '../auth/auth.module.js';
import { AuthMailModule } from '../mail/mail.module.js';
import { UsersRepository } from '../auth/users.repository.js';
import { DatabaseModule } from '../database/database.module.js';
import { BalancesRepository } from './balances.repository.js';
import { BalancesService } from './balances.service.js';
import { GroupsController } from './groups.controller.js';
import { GroupsRepository } from './groups.repository.js';
import { GroupsService } from './groups.service.js';

@Module({
  imports: [DatabaseModule, AuthModule, ActivityModule, AuthMailModule],
  controllers: [GroupsController],
  providers: [
    GroupsService,
    GroupsRepository,
    BalancesService,
    BalancesRepository,
    UsersRepository,
    AuthGuard,
  ],
  exports: [GroupsRepository, BalancesService],
})
export class GroupsModule {}
