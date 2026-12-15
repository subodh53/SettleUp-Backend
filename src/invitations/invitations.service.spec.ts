import {
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { Knex } from 'knex';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmailTokensRepository } from '../auth/email-tokens.repository.js';
import type { UsersRepository } from '../auth/users.repository.js';
import type { UserProfile } from '../auth/dto.js';
import type { GroupsRepository } from '../groups/groups.repository.js';
import type { AuthMailService } from '../mail/auth-mail.service.js';
import { InvitationsService } from './invitations.service.js';

const caller: UserProfile = {
  id: 'caller-1',
  email: 'ana@example.com',
  name: 'Ana',
  status: 'ACTIVE',
  emailVerifiedAt: new Date().toISOString(),
};

const invitedRow = {
  id: 'invited-1',
  email: 'ben@example.com',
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
    transaction: vi.fn(
      async (callback: (tx: Knex.Transaction) => unknown) => callback(tx),
    ),
  } as unknown as Knex;
  const users = {
    findByEmail: vi.fn(),
    create: vi.fn(),
  } as unknown as UsersRepository;
  const emailTokens = {
    create: vi.fn(),
    invalidateUnused: vi.fn(),
  } as unknown as EmailTokensRepository;
  const groups = {
    findById: vi.fn(),
    isActiveMember: vi.fn(),
    addMember: vi.fn(),
  } as unknown as GroupsRepository;
  const mail = { sendInviteEmail: vi.fn() } as unknown as AuthMailService;
  const service = new InvitationsService(knex, users, emailTokens, groups, mail);
  return { users, emailTokens, groups, mail, service };
}

describe('InvitationsService.create', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates an INVITED shadow user, issues a token, and sends the invite', async () => {
    const { users, emailTokens, mail, service } = setup();
    (users.findByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    (users.create as ReturnType<typeof vi.fn>).mockResolvedValue(invitedRow);

    const result = await service.create(caller, { email: 'BEN@example.com' });

    expect(result).toEqual({
      id: 'invited-1',
      email: 'ben@example.com',
      status: 'INVITED',
      groupId: null,
    });
    expect(users.create).toHaveBeenCalledWith({ email: 'ben@example.com' }, expect.anything());
    expect(emailTokens.create).toHaveBeenCalledWith(
      'invited-1',
      'INVITE',
      expect.any(String),
      expect.any(Date),
      expect.anything(),
    );
    expect(mail.sendInviteEmail).toHaveBeenCalledWith(
      'ben@example.com',
      expect.any(String),
      'Ana',
    );
  });

  it('reuses an existing INVITED row instead of creating a second user', async () => {
    const { users, service } = setup();
    (users.findByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(invitedRow);

    await service.create(caller, { email: 'ben@example.com' });

    expect(users.create).not.toHaveBeenCalled();
  });

  it('rejects inviting an email that already has an account', async () => {
    const { users, service } = setup();
    (users.findByEmail as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...invitedRow,
      status: 'ACTIVE',
    });

    await expect(
      service.create(caller, { email: 'ben@example.com' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('adds a group membership when groupId is present and caller is a member', async () => {
    const { users, groups, service } = setup();
    (users.findByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(invitedRow);
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'group-1' });
    (groups.isActiveMember as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    const result = await service.create(caller, {
      email: 'ben@example.com',
      groupId: 'group-1',
    });

    expect(result.groupId).toBe('group-1');
    expect(groups.addMember).toHaveBeenCalledWith('group-1', 'invited-1', expect.anything());
  });

  it('rejects group invitations from non-members', async () => {
    const { users, groups, service } = setup();
    (users.findByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(invitedRow);
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'group-1' });
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(false);

    await expect(
      service.create(caller, { email: 'ben@example.com', groupId: 'group-1' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(groups.addMember).not.toHaveBeenCalled();
  });
});
