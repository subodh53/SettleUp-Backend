import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import type { Knex } from 'knex';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserRow } from '../database/rows.js';
import type { AuthMailService } from '../mail/auth-mail.service.js';
import { AuthService } from './auth.service.js';
import { hashPassword } from './crypto.js';
import type { EmailTokensRepository } from './email-tokens.repository.js';
import type { SessionsRepository } from './sessions.repository.js';
import type { UsersRepository } from './users.repository.js';

const invitedUser: UserRow = {
  id: 'user-1',
  email: 'ana@example.com',
  name: null,
  status: 'INVITED',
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

    await expect(service.me('valid-token')).resolves.toMatchObject({ email: 'ana@example.com' });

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
