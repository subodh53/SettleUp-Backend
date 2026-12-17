import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import type { Knex } from 'knex';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserRow } from '../database/rows.js';
import type { AuthMailService } from '../mail/auth-mail.service.js';
import { AuthService } from './auth.service.js';
import { AuthGuard } from './auth.guard.js';
import { hashPassword } from './crypto.js';
import type { EmailTokensRepository } from './email-tokens.repository.js';
import type { SessionsRepository } from './sessions.repository.js';
import type { UsersRepository } from './users.repository.js';

const invitedUser: UserRow = {
  id: 'user-1',
  email: 'ana@example.com',
  name: null,
  status: 'INVITED',
  default_currency: 'EUR',
  password_hash: null,
  email_verified_at: null,
  created_at: new Date(),
  updated_at: new Date(),
};

function setup() {
  const tx = {} as Knex.Transaction;
  const knex = {
    transaction: vi.fn(async (callback: (tx: Knex.Transaction) => unknown) => callback(tx)),
  } as unknown as Knex;
  const users = {
    findByEmail: vi.fn(),
    findById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  } as unknown as UsersRepository;
  const emailTokens = {
    create: vi.fn(),
    findUsable: vi.fn(),
    invalidateUnused: vi.fn(),
    markUsed: vi.fn(),
  } as unknown as EmailTokensRepository;
  const sessions = {
    create: vi.fn(),
    findByTokenHash: vi.fn(),
    revoke: vi.fn(),
  } as unknown as SessionsRepository;
  const mail = { sendVerifyEmail: vi.fn() } as unknown as AuthMailService;
  const service = new AuthService(knex, users, emailTokens, sessions, mail);
  return { knex, tx, users, emailTokens, sessions, mail, service };
}

describe('AuthService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('registers a new user with an argon2id hash and sends a VERIFY link', async () => {
    const { users, emailTokens, mail, service } = setup();
    (users.findByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    (users.create as ReturnType<typeof vi.fn>).mockResolvedValue(invitedUser);

    await service.register({ email: 'ANA@Example.com', password: 'password123', name: '  Ana  ' });

    expect(users.create).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'ana@example.com',
        name: 'Ana',
        passwordHash: expect.stringMatching(/^\$argon2id\$/),
        defaultCurrency: 'EUR',
      }),
      expect.anything(),
    );
    expect(emailTokens.create).toHaveBeenCalledWith(
      'user-1',
      'VERIFY',
      expect.any(String),
      expect.any(Date),
      expect.anything(),
    );
    expect(mail.sendVerifyEmail).toHaveBeenCalledWith('ana@example.com', expect.any(String));
  });

  it('persists a valid supplied default currency for a new user', async () => {
    const { users, service } = setup();
    (users.findByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    (users.create as ReturnType<typeof vi.fn>).mockResolvedValue(invitedUser);

    await service.register({
      email: 'ana@example.com',
      password: 'password123',
      name: 'Ana',
      defaultCurrency: 'USD',
    });

    expect(users.create).toHaveBeenCalledWith(
      expect.objectContaining({ defaultCurrency: 'USD' }),
      expect.anything(),
    );
  });

  it('falls back to EUR for a new user with an invalid default currency', async () => {
    const { users, service } = setup();
    (users.findByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    (users.create as ReturnType<typeof vi.fn>).mockResolvedValue(invitedUser);

    await service.register({
      email: 'ana@example.com',
      password: 'password123',
      name: 'Ana',
      defaultCurrency: 'JPY',
    });

    expect(users.create).toHaveBeenCalledWith(
      expect.objectContaining({ defaultCurrency: 'EUR' }),
      expect.anything(),
    );
  });

  it('rejects registration with a missing or blank name', async () => {
    const { users, service } = setup();
    await expect(
      service.register({ email: 'ana@example.com', password: 'password123', name: '' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.register({ email: 'ana@example.com', password: 'password123', name: '   ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      // @ts-expect-error missing name at runtime
      service.register({ email: 'ana@example.com', password: 'password123' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(users.create).not.toHaveBeenCalled();
  });

  it('fills an existing INVITED row instead of creating a duplicate', async () => {
    const { users, service } = setup();
    (users.findByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(invitedUser);
    (users.update as ReturnType<typeof vi.fn>).mockResolvedValue(invitedUser);

    await service.register({ email: 'ana@example.com', password: 'password123', name: 'Ana' });

    expect(users.create).not.toHaveBeenCalled();
    expect(users.update).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ password_hash: expect.stringMatching(/^\$argon2id\$/), name: 'Ana' }),
      expect.anything(),
    );
  });

  it('Q17: valid supplied currency overwrites an existing row on register', async () => {
    const { users, service } = setup();
    const existing: UserRow = {
      ...invitedUser,
      name: 'Ana',
      password_hash: 'existing-hash',
      default_currency: 'GBP',
    };
    (users.findByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(existing);
    (users.update as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...existing,
      default_currency: 'USD',
    });

    await service.register({
      email: 'ana@example.com',
      password: 'password123',
      name: 'Ana',
      defaultCurrency: 'USD',
    });

    expect(users.create).not.toHaveBeenCalled();
    expect(users.update).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ default_currency: 'USD' }),
      expect.anything(),
    );
  });

  it('Q17: missing or invalid currency leaves an existing row untouched on register', async () => {
    const { users, service } = setup();
    const existing: UserRow = {
      ...invitedUser,
      name: 'Ana',
      password_hash: 'existing-hash',
      default_currency: 'GBP',
    };
    (users.findByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(existing);
    (users.update as ReturnType<typeof vi.fn>).mockResolvedValue(existing);

    await service.register({
      email: 'ana@example.com',
      password: 'password123',
      name: 'Ana',
    });
    await service.register({
      email: 'ana@example.com',
      password: 'password123',
      name: 'Ana',
      defaultCurrency: 'JPY',
    });

    // No patch keys at all: name/password already set and currency untouched.
    expect(users.update).not.toHaveBeenCalled();
    expect(users.create).not.toHaveBeenCalled();
  });

  it('invited placeholder claimed via /register gets the supplied currency', async () => {
    const { users, service } = setup();
    (users.findByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(invitedUser);
    (users.update as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...invitedUser,
      name: 'Ana',
      default_currency: 'SEK',
    });

    await service.register({
      email: 'ana@example.com',
      password: 'password123',
      name: 'Ana',
      defaultCurrency: 'SEK',
    });

    expect(users.update).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        default_currency: 'SEK',
        name: 'Ana',
        password_hash: expect.stringMatching(/^\$argon2id\$/),
      }),
      expect.anything(),
    );
  });

  it('allows a verification token to be consumed only once', async () => {
    const { users, emailTokens, sessions, service } = setup();
    const verified = { ...invitedUser, status: 'ACTIVE', email_verified_at: new Date() };
    (emailTokens.findUsable as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'token-1',
      user_id: 'user-1',
    });
    (emailTokens.markUsed as ReturnType<typeof vi.fn>).mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(invitedUser);
    (users.update as ReturnType<typeof vi.fn>).mockResolvedValue(verified);

    const first = await service.verifyEmail('a-token');
    expect(first.user.status).toBe('ACTIVE');
    expect(sessions.create).toHaveBeenCalledWith('user-1', expect.any(String), expect.any(Date), expect.anything());

    await expect(service.verifyEmail('a-token')).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects an unknown verification token', async () => {
    const { emailTokens, service } = setup();
    (emailTokens.findUsable as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);

    await expect(service.verifyEmail('unknown')).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('logs in an ACTIVE verified user and stores a hashed session', async () => {
    const { users, sessions, service } = setup();
    const activeUser: UserRow = {
      ...invitedUser,
      status: 'ACTIVE',
      name: 'Ana',
      password_hash: await hashPassword('password123'),
      email_verified_at: new Date(),
    };
    (users.findByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(activeUser);

    const result = await service.login({ email: 'ANA@example.com', password: 'password123' });

    expect(result.user).toMatchObject({ id: 'user-1', email: 'ana@example.com', status: 'ACTIVE' });
    expect(result.token).toBeTruthy();
    expect(sessions.create).toHaveBeenCalledWith('user-1', expect.any(String), expect.any(Date));
    expect((sessions.create as ReturnType<typeof vi.fn>).mock.calls[0][1]).not.toBe(result.token);
  });

  it('rejects login for unverified and wrong-password users with a generic error', async () => {
    const { users, sessions, service } = setup();
    const unverified: UserRow = {
      ...invitedUser,
      status: 'INVITED',
      password_hash: await hashPassword('password123'),
    };
    (users.findByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(unverified);
    await expect(
      service.login({ email: 'ana@example.com', password: 'password123' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    const activeUser: UserRow = {
      ...unverified,
      status: 'ACTIVE',
      email_verified_at: new Date(),
    };
    (users.findByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(activeUser);
    await expect(
      service.login({ email: 'ana@example.com', password: 'wrong-password' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(sessions.create).not.toHaveBeenCalled();
  });

  it('revokes the current session on logout and ignores unknown tokens', async () => {
    const { sessions, service } = setup();
    (sessions.findByTokenHash as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'session-1',
      revoked_at: null,
    });

    await service.logout('a-session-token');
    expect(sessions.revoke).toHaveBeenCalledWith('session-1');

    (sessions.findByTokenHash as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    await expect(service.logout('unknown')).resolves.toBeUndefined();
    await expect(service.logout(undefined)).resolves.toBeUndefined();
  });

  it('returns the profile for a valid session and rejects expired ones', async () => {
    const { users, sessions, service } = setup();
    const activeUser: UserRow = {
      ...invitedUser,
      status: 'ACTIVE',
      email_verified_at: new Date(),
    };
    (sessions.findByTokenHash as ReturnType<typeof vi.fn>).mockResolvedValue({
      user_id: 'user-1',
      revoked_at: null,
      expires_at: new Date(Date.now() + 60_000),
    });
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(activeUser);

    await expect(service.me('valid-token')).resolves.toMatchObject({
      email: 'ana@example.com',
      defaultCurrency: 'EUR',
    });

    (sessions.findByTokenHash as ReturnType<typeof vi.fn>).mockResolvedValue({
      user_id: 'user-1',
      revoked_at: null,
      expires_at: new Date(Date.now() - 60_000),
    });
    await expect(service.me('expired-token')).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('accepting an invite claims the shadow user without a second row', async () => {
    const { users, emailTokens, sessions, service } = setup();
    const claimed: UserRow = {
      ...invitedUser,
      name: 'Ben',
      status: 'ACTIVE',
      email_verified_at: new Date(),
    };
    (emailTokens.findUsable as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'invite-1',
      user_id: 'user-1',
    });
    (emailTokens.markUsed as ReturnType<typeof vi.fn>).mockResolvedValue(1);
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(invitedUser);
    (users.update as ReturnType<typeof vi.fn>).mockResolvedValue(claimed);

    const result = await service.acceptInvite({
      token: 'invite-token',
      name: '  Ben  ',
      password: 'password123',
    });

    expect(users.create).not.toHaveBeenCalled();
    expect(users.update).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        name: 'Ben',
        password_hash: expect.stringMatching(/^\$argon2id\$/),
        status: 'ACTIVE',
        default_currency: 'EUR',
      }),
      expect.anything(),
    );
    expect(result.user).toMatchObject({ id: 'user-1', name: 'Ben', status: 'ACTIVE' });
    expect(sessions.create).toHaveBeenCalledWith(
      'user-1',
      expect.any(String),
      expect.any(Date),
      expect.anything(),
    );
  });

  it('accept-invite claim persists the resolved currency on the claimed row', async () => {
    const { users, emailTokens, service } = setup();
    (emailTokens.findUsable as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'invite-1',
      user_id: 'user-1',
    });
    (emailTokens.markUsed as ReturnType<typeof vi.fn>).mockResolvedValue(1);
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(invitedUser);
    (users.update as ReturnType<typeof vi.fn>).mockImplementation(
      async (_id: string, patch: Partial<UserRow>) => ({
        ...invitedUser,
        name: 'Ben',
        status: 'ACTIVE' as const,
        email_verified_at: new Date(),
        default_currency: patch.default_currency ?? 'EUR',
      }),
    );

    const valid = await service.acceptInvite({
      token: 'invite-token',
      name: 'Ben',
      password: 'password123',
      defaultCurrency: 'USD',
    });
    expect(valid.user.defaultCurrency).toBe('USD');

    const invalid = await service.acceptInvite({
      token: 'invite-token',
      name: 'Ben',
      password: 'password123',
      defaultCurrency: 'JPY',
    });
    expect(invalid.user.defaultCurrency).toBe('EUR');

    expect(users.update).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ default_currency: 'USD' }),
      expect.anything(),
    );
    expect(users.update).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ default_currency: 'EUR' }),
      expect.anything(),
    );
  });

  it('PATCH /auth/me updates name only and leaves currency unchanged', async () => {
    const { users, service } = setup();
    const current: UserRow = {
      ...invitedUser,
      name: 'Ana',
      status: 'ACTIVE',
      default_currency: 'GBP',
      email_verified_at: new Date(),
    };
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(current);
    (users.update as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...current,
      name: 'Ana Maria',
    });

    const result = await service.updateProfile('user-1', { name: '  Ana Maria  ' });

    expect(users.update).toHaveBeenCalledWith('user-1', { name: 'Ana Maria' });
    expect(result).toMatchObject({ name: 'Ana Maria', defaultCurrency: 'GBP' });
  });

  it('PATCH /auth/me updates currency only and leaves name unchanged', async () => {
    const { users, service } = setup();
    const current: UserRow = {
      ...invitedUser,
      name: 'Ana',
      status: 'ACTIVE',
      default_currency: 'GBP',
      email_verified_at: new Date(),
    };
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(current);
    (users.update as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...current,
      default_currency: 'USD',
    });

    const result = await service.updateProfile('user-1', { defaultCurrency: 'USD' });

    expect(users.update).toHaveBeenCalledWith('user-1', { default_currency: 'USD' });
    expect(result).toMatchObject({ name: 'Ana', defaultCurrency: 'USD' });
  });

  it('PATCH /auth/me updates name and currency together', async () => {
    const { users, service } = setup();
    const current: UserRow = {
      ...invitedUser,
      name: 'Ana',
      status: 'ACTIVE',
      email_verified_at: new Date(),
    };
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(current);
    (users.update as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...current,
      name: 'Ana Maria',
      default_currency: 'SEK',
    });

    const result = await service.updateProfile('user-1', {
      name: 'Ana Maria',
      defaultCurrency: 'SEK',
    });

    expect(users.update).toHaveBeenCalledWith('user-1', {
      name: 'Ana Maria',
      default_currency: 'SEK',
    });
    expect(result).toMatchObject({ name: 'Ana Maria', defaultCurrency: 'SEK' });
  });

  it('PATCH /auth/me with omitted fields leaves the profile unchanged', async () => {
    const { users, service } = setup();
    const current: UserRow = {
      ...invitedUser,
      name: 'Ana',
      status: 'ACTIVE',
      default_currency: 'GBP',
      email_verified_at: new Date(),
    };
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(current);

    const result = await service.updateProfile('user-1', {});

    expect(users.update).not.toHaveBeenCalled();
    expect(result).toMatchObject({ name: 'Ana', defaultCurrency: 'GBP' });
  });

  it('PATCH /auth/me rejects a blank name and an unsupported currency', async () => {
    const { users, service } = setup();
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(invitedUser);

    await expect(service.updateProfile('user-1', { name: '   ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      service.updateProfile('user-1', { name: '' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.updateProfile('user-1', { defaultCurrency: 'JPY' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.updateProfile('user-1', { defaultCurrency: '' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(users.update).not.toHaveBeenCalled();
  });

  it('PATCH /auth/me is rejected for unauthenticated requests via AuthGuard', async () => {
    const { service } = setup();
    const guard = new AuthGuard(service);
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ headers: {} }),
      }),
    };

    await expect(
      guard.canActivate(context as never),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects invite acceptance with a short password or unknown token', async () => {
    const { emailTokens, service } = setup();
    (emailTokens.findUsable as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);

    await expect(
      service.acceptInvite({ token: 't', name: 'Ben', password: 'short' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.acceptInvite({ token: 'unknown', name: 'Ben', password: 'password123' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.acceptInvite({ token: 't', name: '   ', password: 'password123' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      // @ts-expect-error missing name at runtime
      service.acceptInvite({ token: 't', password: 'password123' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
