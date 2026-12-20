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

  async sendGroupAddedEmail(
    email: string,
    groupName: string,
    inviterName: string | null,
    groupId: string,
  ): Promise<void> {
    const appUrl = process.env.APP_URL ?? 'http://localhost:5173';
    const link = `${appUrl}/groups/${encodeURIComponent(groupId)}`;

    await this.mailer.send({
      to: { name: email, address: email },
      subject: `${inviterName ?? 'Someone'} added you to ${groupName} on SettleUp`,
      template: 'group-added',
      context: {
        link,
        groupName,
        inviterName: inviterName ?? null,
        previewText: inviterName
          ? `${inviterName} added you to ${groupName}.`
          : `You've been added to ${groupName}.`,
      },
    });
  }

  async sendExpenseAddedEmail(
    email: string,
    expenseDescription: string,
    amountCents: number,
    groupName: string,
    payerName: string | null,
    groupId: string,
  ): Promise<void> {
    const appUrl = process.env.APP_URL ?? 'http://localhost:5173';
    const link = `${appUrl}/groups/${encodeURIComponent(groupId)}`;
    const amount = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
    }).format(amountCents / 100);

    await this.mailer.send({
      to: { name: email, address: email },
      subject: `${payerName ?? 'Someone'} added a new expense (${expenseDescription}, ${amount}) to ${groupName} on SettleUp`,
      template: 'expense-added',
      context: {
        link,
        groupName,
        expenseDescription,
        amount,
        payerName: payerName ?? null,
        previewText: `${payerName ?? 'Someone'} added a new expense to ${groupName}.`,
      },
    });
  }
}
