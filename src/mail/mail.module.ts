import { Module } from '@nestjs/common';
import { FileMailTransport, MailModule } from '@nestjs/mail';
import { AuthMailService } from './auth-mail.service.js';

@Module({
  imports: [
    MailModule.forRoot({
      transport: new FileMailTransport({ directory: 'var/mail' }),
      from: process.env.MAIL_FROM ?? 'SettleUp <no-reply@settleup.local>',
    }),
  ],
  providers: [AuthMailService],
  exports: [AuthMailService],
})
export class AuthMailModule {}
