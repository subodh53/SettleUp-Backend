import { Injectable } from '@nestjs/common';
import { Mailer } from '@nestjs/mail';

@Injectable()
export class AuthMailService {
  constructor(private readonly mailer: Mailer) {}

  async sendVerifyEmail(email: string, token: string): Promise<void> {
    const appUrl = process.env.APP_URL ?? 'http://localhost:5173';
    const link = `${appUrl}/verify-email?token=${encodeURIComponent(token)}`;

    await this.mailer.send({
      to: { name: email, address: email },
      subject: 'Verify your SettleUp email',
      template: 'verify-email',
      context: {
        link,
        previewText: 'Confirm your email to finish creating your SettleUp account.',
      },
    });
  }

  async sendInviteEmail(
    email: string,
    token: string,
    inviterName?: string | null,
  ): Promise<void> {
    const appUrl = process.env.APP_URL ?? 'http://localhost:5173';
    const link = `${appUrl}/accept-invite?token=${encodeURIComponent(token)}`;

    await this.mailer.send({
      to: { name: email, address: email },
      subject: inviterName
        ? `${inviterName} invited you to SettleUp`
        : 'You have been invited to SettleUp',
      template: 'invite',
      context: {
        link,
        inviterName: inviterName ?? null,
        previewText: inviterName
          ? `${inviterName} invited you to split expenses on SettleUp.`
          : 'You have been invited to split expenses on SettleUp.',
      },
    });
  }
}
