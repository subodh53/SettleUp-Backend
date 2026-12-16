import { InMemoryMailTransport, ResendTransport, SmtpTransport } from '@nestjs/mail';
import { describe, expect, it } from 'vitest';
import { resolveMailOptions } from './mail.module.js';

describe('resolveMailOptions', () => {
  it('captures mail in memory under NODE_ENV=test', () => {
    const options = resolveMailOptions({ NODE_ENV: 'test' });
    expect(options.transport).toBeInstanceOf(InMemoryMailTransport);
  });

  it('builds a Resend API transport from RESEND_API_KEY, taking precedence over MAIL_URL', () => {
    const options = resolveMailOptions({
      NODE_ENV: 'production',
      RESEND_API_KEY: 're_test-key',
      MAIL_URL: 'smtp://resend:test-key@smtp.resend.com:587',
      MAIL_FROM: 'SettleUp <no-reply@example.com>',
    });
    expect(options.transport).toBeInstanceOf(ResendTransport);
    expect(options.from).toBe('SettleUp <no-reply@example.com>');
  });

  it('builds an SMTP transport from MAIL_URL', () => {
    const options = resolveMailOptions({
      NODE_ENV: 'production',
      MAIL_URL: 'smtp://resend:test-key@smtp.resend.com:587',
      MAIL_FROM: 'SettleUp <no-reply@example.com>',
    });
    expect(options.transport).toBeInstanceOf(SmtpTransport);
    expect(options.from).toBe('SettleUp <no-reply@example.com>');
  });

  it('builds an SMTP transport from SMTP_HOST/PORT/USER/PASS', () => {
    const options = resolveMailOptions({
      NODE_ENV: 'development',
      SMTP_HOST: 'smtp.resend.com',
      SMTP_PORT: '587',
      SMTP_USER: 'resend',
      SMTP_PASS: 'test-key',
      MAIL_FROM: 'SettleUp <no-reply@example.com>',
    });
    expect(options.transport).toBeInstanceOf(SmtpTransport);
  });

  it('throws when no mail configuration is present outside tests', () => {
    expect(() =>
      resolveMailOptions({
        NODE_ENV: 'development',
        MAIL_FROM: 'SettleUp <no-reply@example.com>',
      }),
    ).toThrow(/MAIL_URL.*SMTP_HOST/);
  });

  it('throws with a format hint for a malformed MAIL_URL scheme', () => {
    expect(() =>
      resolveMailOptions({
        NODE_ENV: 'production',
        MAIL_URL: 'smpt://resend:test-key@smtp.resend.com:587',
        MAIL_FROM: 'SettleUp <no-reply@example.com>',
      }),
    ).toThrow(/must start with smtp:\/\//);
  });

  it('throws when MAIL_FROM is missing outside tests', () => {
    expect(() =>
      resolveMailOptions({
        NODE_ENV: 'production',
        MAIL_URL: 'smtp://resend:test-key@smtp.resend.com:587',
      }),
    ).toThrow(/MAIL_FROM/);
  });
});
