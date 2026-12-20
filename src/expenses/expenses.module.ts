import { Module } from '@nestjs/common';
import { ActivityModule } from '../activity/activity.module.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { AuthModule } from '../auth/auth.module.js';
import { UsersRepository } from '../auth/users.repository.js';
import { AuthMailModule } from '../mail/mail.module.js';
import { CategoriesModule } from '../categories/categories.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { GroupsModule } from '../groups/groups.module.js';
import { SettlementsModule } from '../settlements/settlements.module.js';
import { ExpensesController } from './expenses.controller.js';
import { ExpensesRepository } from './expenses.repository.js';
import { ExpensesService } from './expenses.service.js';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    ActivityModule,
    GroupsModule,
    CategoriesModule,
    SettlementsModule,
    AuthMailModule,
  ],
  controllers: [ExpensesController],
  providers: [
    ExpensesRepository,
    ExpensesService,
    UsersRepository,
    AuthGuard,
  ],
  exports: [ExpensesRepository, ExpensesService],
})
export class ExpensesModule {}
