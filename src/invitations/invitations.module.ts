import { Module } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { AuthModule } from '../auth/auth.module.js';
import { EmailTokensRepository } from '../auth/email-tokens.repository.js';
import { UsersRepository } from '../auth/users.repository.js';
import { DatabaseModule } from '../database/database.module.js';
import { GroupsModule } from '../groups/groups.module.js';
import { AuthMailModule } from '../mail/mail.module.js';
import { InvitationsController } from './invitations.controller.js';
import { InvitationsService } from './invitations.service.js';

@Module({
  imports: [DatabaseModule, AuthModule, GroupsModule, AuthMailModule],
  controllers: [InvitationsController],
  providers: [
    InvitationsService,
    UsersRepository,
    EmailTokensRepository,
    AuthGuard,
  ],
})
export class InvitationsModule {}
