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
}
