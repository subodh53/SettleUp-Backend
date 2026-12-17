import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module.js';
import { AuthMailModule } from '../mail/mail.module.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { EmailTokensRepository } from './email-tokens.repository.js';
import { SessionsRepository } from './sessions.repository.js';
import { UsersRepository } from './users.repository.js';

@Module({
  imports: [DatabaseModule, AuthMailModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthGuard,
    UsersRepository,
    EmailTokensRepository,
    SessionsRepository,
  ],
  exports: [AuthService],
})
export class AuthModule {}
