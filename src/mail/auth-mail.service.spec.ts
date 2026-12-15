import { Test } from '@nestjs/testing';
import { FileTemplateEngine, InMemoryMailTransport, MailModule } from '@nestjs/mail';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthMailService } from './auth-mail.service.js';

describe('AuthMailService templates', () => {
  let mailbox: InMemoryMailTransport;
  let service: AuthMailService;

  beforeEach(async () => {
    mailbox = new InMemoryMailTransport();
    const moduleRef = await Test.createTestingModule({
      imports: [
        MailModule.forRoot({
          transport: mailbox,
          templates: new FileTemplateEngine({
            dir: join(import.meta.dirname, 'templates'),
            layout: 'layout',
            cache: false,
          }),
          from: 'SettleUp <no-reply@example.com>',
        }),
      ],
      providers: [AuthMailService],
    }).compile();
    service = moduleRef.get(AuthMailService);
  });

  it('renders the verify-email template with layout, button, and text part', async () => {
    await service.sendVerifyEmail('ana@example.com', 'tok-123');

    const mail = mailbox.assertSent({ to: 'ana@example.com' });
    expect(mail.subject).toBe('Verify your SettleUp email');
    expect(mail.html).toContain('SettleUp');
    expect(mail.html).toContain('Verify your email');
    expect(mail.html).toContain('href="http://localhost:5173/verify-email?token=tok-123"');
    expect(mail.html).not.toContain('{{');
    expect(mail.text).toContain('Verify your email: http://localhost:5173/verify-email?token=tok-123');
    expect(mail.link('/verify-email').searchParams.get('token')).toBe('tok-123');
  });

  it('renders the invite template with the inviter name when present', async () => {
    await service.sendInviteEmail('ben@example.com', 'tok-456', 'Ana');

    const mail = mailbox.assertSent({ to: 'ben@example.com' });
    expect(mail.subject).toBe('Ana invited you to SettleUp');
    expect(mail.html).toContain('<strong>Ana</strong> invited you to split expenses on SettleUp.');
    expect(mail.html).toContain('href="http://localhost:5173/accept-invite?token=tok-456"');
    expect(mail.html).not.toContain('{{');
    expect(mail.text).toContain('Ana invited you to split expenses on SettleUp.');
  });

  it('renders the invite template generically without an inviter name', async () => {
    await service.sendInviteEmail('ben@example.com', 'tok-789');

    const mail = mailbox.assertSent({ to: 'ben@example.com' });
    expect(mail.subject).toBe('You have been invited to SettleUp');
    expect(mail.html).toContain('You’ve been invited to split expenses on SettleUp.');
    expect(mail.html).not.toContain('{{');
  });
});
