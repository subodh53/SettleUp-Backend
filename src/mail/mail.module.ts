import { join } from 'node:path';
import { Module } from '@nestjs/common';
import {
  FileTemplateEngine,
  InMemoryMailTransport,
  MailModule,
  ResendTransport,
  SmtpTransport,
} from '@nestjs/mail';
import type { MailModuleOptions } from '@nestjs/mail';
import { AuthMailService } from './auth-mail.service.js';

type MailEnv = Record<string, string | undefined>;

/**
 * Real mail goes out via, in order of precedence:
 * - `RESEND_API_KEY` — Resend's HTTPS API. Preferred where outbound SMTP
 *   ports are blocked (e.g. Render's free tier blocks 25/465/587).
 * - `MAIL_URL` — an SMTP URL (e.g. `smtp://resend:<api-key>@smtp.resend.com:587`).
 * - `SMTP_HOST` (+ optional `SMTP_PORT`/`SMTP_USER`/`SMTP_PASS`, e.g. a local
 *   Mailpit from docker-compose.yml).
 * Tests capture mail in memory instead of delivering it.
 */
export function resolveMailOptions(
  env: MailEnv = process.env,
): Pick<MailModuleOptions, 'transport' | 'from' | 'templates'> {
  const templates = new FileTemplateEngine({
    dir: join(import.meta.dirname, 'templates'),
    layout: 'layout',
    // Re-read template files on each send in development so edits apply
    // without restarting the server.
    cache: env.NODE_ENV !== 'development',
  });
  const from = env.MAIL_FROM?.trim();
  if (env.NODE_ENV === 'test') {
    return {
      transport: new InMemoryMailTransport(),
      templates,
      from: from || 'SettleUp <no-reply@settleup.local>',
    };
  }
  if (!from) {
    throw new Error(
      'MAIL_FROM must be set (e.g. "SettleUp <no-reply@your-domain.com>")',
    );
  }
  const resendApiKey = env.RESEND_API_KEY?.trim();
  if (resendApiKey) {
    return { transport: new ResendTransport({ apiKey: resendApiKey }), templates, from };
  }
  const mailUrl = env.MAIL_URL?.trim();
  if (mailUrl) {
    if (!mailUrl.startsWith('smtp://') && !mailUrl.startsWith('smtps://')) {
      throw new Error(
        'MAIL_URL must start with smtp:// or smtps:// ' +
          '(e.g. smtp://resend:<api-key>@smtp.resend.com:587)',
      );
    }
    return { transport: new SmtpTransport({ url: mailUrl }), templates, from };
  }
  const host = env.SMTP_HOST?.trim();
  if (!host) {
    throw new Error(
      'Mail is not configured: set RESEND_API_KEY, MAIL_URL ' +
        '(e.g. smtp://resend:<api-key>@smtp.resend.com:587), or SMTP_HOST',
    );
  }
  const portText = env.SMTP_PORT?.trim();
  const port = portText ? Number.parseInt(portText, 10) : undefined;
  if (portText && (port === undefined || Number.isNaN(port))) {
    throw new Error(`SMTP_PORT must be a number, got "${portText}"`);
  }
  const user = env.SMTP_USER?.trim();
  return {
    transport: new SmtpTransport({
      host,
      ...(port !== undefined ? { port } : {}),
      ...(user ? { auth: { user, pass: env.SMTP_PASS ?? '' } } : {}),
    }),
    templates,
    from,
  };
}

@Module({
  // forRootAsync (not forRoot) so env vars are read when Nest instantiates
  // providers — after the database config has loaded backend/.env.
  imports: [MailModule.forRootAsync({ useFactory: () => resolveMailOptions() })],
  providers: [AuthMailService],
  exports: [AuthMailService],
})
export class AuthMailModule {}
