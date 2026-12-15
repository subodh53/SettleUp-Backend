import { Module } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { ActivityController } from './activity.controller.js';
import { ActivityRepository } from './activity.repository.js';
import { ActivityService } from './activity.service.js';

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [ActivityController],
  providers: [ActivityRepository, ActivityService, AuthGuard],
  exports: [ActivityService],
})
export class ActivityModule {}
