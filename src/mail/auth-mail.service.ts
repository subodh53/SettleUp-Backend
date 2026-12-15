import { Injectable } from '@nestjs/common';
import { html, Mailer } from '@nestjs/mail';

@Injectable()
export class AuthMailService {
  constructor(private readonly mailer: Mailer) {}

  async sendVerifyEmail(email: string, token: string): Promise<void> {
    const appUrl = process.env.APP_URL ?? 'http://localhost:5173';
    const link = `${appUrl}/verify-email?token=${encodeURIComponent(token)}`;

    await this.mailer.send({
      to: { name: email, address: email },
      subject: 'Verify your SettleUp email',
      html: html`<p>Welcome to SettleUp.</p>
        <p><a href="${link}">Verify your email</a></p>
        <p>This link expires in 7 days.</p>`,
    });
  }

  async sendInviteEmail(
    email: string,
    token: string,
    inviterName?: string | null,
  ): Promise<void> {
    const appUrl = process.env.APP_URL ?? 'http://localhost:5173';
    const link = `${appUrl}/accept-invite?token=${encodeURIComponent(token)}`;
    const invitation =
      inviterName &&
      html`<p>${inviterName} invited you to split expenses on SettleUp.</p>`;

    await this.mailer.send({
      to: { name: email, address: email },
      subject: inviterName
        ? `${inviterName} invited you to SettleUp`
        : 'You have been invited to SettleUp',
      html: html`${invitation}
        <p><a href="${link}">Accept the invite and create your account</a></p>
        <p>This link expires in 7 days.</p>`,
    });
  }
}
