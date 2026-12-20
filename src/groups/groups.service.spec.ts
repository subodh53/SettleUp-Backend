import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Knex } from 'knex';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityService } from '../activity/activity.service.js';
import type { AuthMailService } from '../mail/auth-mail.service.js';
import type { UserProfile } from '../auth/dto.js';
import type { UsersRepository } from '../auth/users.repository.js';
import type { GroupRow } from '../database/rows.js';
import type { BalancesService } from './balances.service.js';
import { GroupsRepository } from './groups.repository.js';
import { GroupsService } from './groups.service.js';

const caller: UserProfile = {
  id: 'z-caller',
  email: 'ana@example.com',
  name: 'Ana Lee',
  status: 'ACTIVE',
  emailVerifiedAt: new Date().toISOString(),
};

const otherUser = {
  id: 'a-other',
  email: 'ben@example.com',
  name: 'Ben Smith',
  status: 'ACTIVE',
  password_hash: 'hash',
  email_verified_at: new Date(),
  created_at: new Date(),
  updated_at: new Date(),
};

const thirdUser = {
  id: 'm-third',
  email: 'cora@example.com',
  name: 'Cora Jones',
  status: 'ACTIVE',
  password_hash: 'hash',
  email_verified_at: new Date(),
  created_at: new Date(),
  updated_at: new Date(),
};

function memberRow(userId: string, email: string, name: string | null) {
  return {
    user_id: userId,
    name,
    email,
    status: 'ACTIVE',
    joined_at: new Date('2026-12-01T00:00:00Z'),
    left_at: null,
  };
}

function groupRow(overrides: Partial<GroupRow> = {}): GroupRow {
  return {
    id: 'group-1',
    type: 'GROUP',
    name: 'Trip to Oslo',
    currency: 'EUR',
    direct_key: null,
    archived_at: null,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  };
}

function setup() {
  const tx = {} as Knex.Transaction;
  const knex = {
    transaction: vi.fn(
      async (callback: (tx: Knex.Transaction) => unknown) => callback(tx),
    ),
  } as unknown as Knex;
  const groups = {
    lockDirectKey: vi.fn(),
    findActiveDirectByKey: vi.fn(),
    createGroup: vi.fn(),
    addMember: vi.fn(),
    updateGroup: vi.fn(),
    hasExpenses: vi.fn(),
    countActiveMembers: vi.fn(),
    findById: vi.fn(),
    isActiveMember: vi.fn(),
    findMembership: vi.fn(),
    listMembers: vi.fn(),
    listForUser: vi.fn(),
    leaveMembership: vi.fn(),
  } as unknown as GroupsRepository;
  const users = { findById: vi.fn() } as unknown as UsersRepository;
  const activity = { record: vi.fn() } as unknown as ActivityService;
  const balances = { getBalances: vi.fn() } as unknown as BalancesService;
  const mail = { sendGroupAddedEmail: vi.fn() } as unknown as AuthMailService;
  const service = new GroupsService(
    knex,
    groups,
    users,
    activity,
    balances,
    mail,
  );
  return { groups, users, activity, balances, mail, service };
}

describe('GroupsService.create', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates a named GROUP with the caller as its first member', async () => {
    const { groups, activity, service } = setup();
    (groups.createGroup as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());

    const result = await service.create(caller, { name: 'Trip to Oslo' });

    expect(result).toMatchObject({
      id: 'group-1',
      type: 'GROUP',
      memberCount: 1,
      currency: 'EUR',
      directOtherUserId: null,
    });
    expect(groups.createGroup).toHaveBeenCalledWith(
      { type: 'GROUP', name: 'Trip to Oslo', currency: 'EUR' },
      expect.anything(),
    );
    expect(groups.addMember).toHaveBeenCalledWith('group-1', 'z-caller', expect.anything());
    expect(activity.record).toHaveBeenCalledWith(expect.anything(), {
      actorUserId: 'z-caller',
      action: 'GROUP_CREATED',
      groupId: 'group-1',
      metadata: { groupType: 'GROUP' },
    });
  });

  it('requires a name when no other user is given', async () => {
    const { service } = setup();

    await expect(service.create(caller, {})).rejects.toBeInstanceOf(BadRequestException);
  });

  it('creates a DIRECT with a canonical sorted key and a generated name', async () => {
    const { groups, users, service } = setup();
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(otherUser);
    (groups.findActiveDirectByKey as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    (groups.createGroup as ReturnType<typeof vi.fn>).mockResolvedValue(
      groupRow({
        type: 'DIRECT',
        name: "Ana's split with Ben",
        direct_key: 'a-other:z-caller',
      }),
    );

    const result = await service.create(caller, { otherUserId: 'a-other' });

    expect(groups.lockDirectKey).toHaveBeenCalledWith('a-other:z-caller', expect.anything());
    expect(groups.createGroup).toHaveBeenCalledWith(
      {
        type: 'DIRECT',
        name: "Ana's split with Ben",
        directKey: 'a-other:z-caller',
        currency: 'EUR',
      },
      expect.anything(),
    );
    expect(result).toMatchObject({
      type: 'DIRECT',
      memberCount: 2,
      currency: 'EUR',
      directOtherUserId: 'a-other',
    });
    expect(groups.addMember).toHaveBeenCalledTimes(2);
  });

  it('sends a group-added email to the other person on new DIRECT creation', async () => {
    const { groups, users, mail, service } = setup();
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(otherUser);
    (groups.findActiveDirectByKey as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    (groups.createGroup as ReturnType<typeof vi.fn>).mockResolvedValue(
      groupRow({
        type: 'DIRECT',
        name: "Ana's split with Ben",
        direct_key: 'a-other:z-caller',
      }),
    );

    await service.create(caller, { otherUserId: 'a-other' });

    expect(mail.sendGroupAddedEmail).toHaveBeenCalledWith(
      'ben@example.com',
      "Ana's split with Ben",
      'Ana Lee',
      'group-1',
    );
  });

  it('sends no group-added email when reusing an existing active DIRECT', async () => {
    const { groups, users, mail, service } = setup();
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(otherUser);
    (groups.findActiveDirectByKey as ReturnType<typeof vi.fn>).mockResolvedValue(
      groupRow({ type: 'DIRECT', name: "Ana's split with Ben", direct_key: 'a-other:z-caller' }),
    );
    (groups.listMembers as ReturnType<typeof vi.fn>).mockResolvedValue([
      { user_id: 'z-caller', left_at: null },
      { user_id: 'a-other', left_at: null },
    ]);

    await service.create(caller, { otherUserId: 'a-other' });

    expect(mail.sendGroupAddedEmail).not.toHaveBeenCalled();
  });

  it('swallows mail failures on DIRECT creation without failing the request', async () => {
    const { groups, users, mail, service } = setup();
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(otherUser);
    (groups.findActiveDirectByKey as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    (groups.createGroup as ReturnType<typeof vi.fn>).mockResolvedValue(
      groupRow({
        type: 'DIRECT',
        name: "Ana's split with Ben",
        direct_key: 'a-other:z-caller',
      }),
    );
    (mail.sendGroupAddedEmail as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('mail down'),
    );

    const result = await service.create(caller, { otherUserId: 'a-other' });

    expect(result.type).toBe('DIRECT');
    expect(mail.sendGroupAddedEmail).toHaveBeenCalled();
  });

  it('reuses an existing active DIRECT instead of creating a second one', async () => {
    const { groups, users, activity, service } = setup();
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(otherUser);
    (groups.findActiveDirectByKey as ReturnType<typeof vi.fn>).mockResolvedValue(
      groupRow({ type: 'DIRECT', name: "Ana's split with Ben", direct_key: 'a-other:z-caller' }),
    );
    (groups.listMembers as ReturnType<typeof vi.fn>).mockResolvedValue([
      { user_id: 'z-caller', left_at: null },
      { user_id: 'a-other', left_at: null },
    ]);

    const result = await service.create(caller, { otherUserId: 'a-other' });

    expect(result.id).toBe('group-1');
    expect(groups.createGroup).not.toHaveBeenCalled();
    expect(activity.record).not.toHaveBeenCalled();
  });

  it('stores a valid supplied currency on a named GROUP', async () => {
    const { groups, service } = setup();
    (groups.createGroup as ReturnType<typeof vi.fn>).mockResolvedValue(
      groupRow({ currency: 'USD' }),
    );

    const result = await service.create(caller, {
      name: 'Trip to Oslo',
      currency: 'USD',
    });

    expect(groups.createGroup).toHaveBeenCalledWith(
      { type: 'GROUP', name: 'Trip to Oslo', currency: 'USD' },
      expect.anything(),
    );
    expect(result).toMatchObject({ currency: 'USD', directOtherUserId: null });
  });

  it('rejects an unsupported currency on a named GROUP with 400', async () => {
    const { groups, service } = setup();

    await expect(
      service.create(caller, { name: 'Trip to Oslo', currency: 'JPY' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(groups.createGroup).not.toHaveBeenCalled();
  });

  it('rejects an unsupported supplied currency on DIRECT with 400', async () => {
    const { groups, users, service } = setup();
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(otherUser);

    await expect(
      service.create(caller, { otherUserId: 'a-other', currency: 'JPY' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(groups.createGroup).not.toHaveBeenCalled();
  });

  it("defaults DIRECT to the caller's default_currency when currency is omitted", async () => {
    const { groups, users, service } = setup();
    (users.findById as ReturnType<typeof vi.fn>).mockImplementation(
      async (id: string) =>
        id === 'z-caller'
          ? { ...otherUser, id: 'z-caller', default_currency: 'USD' }
          : otherUser,
    );
    (groups.findActiveDirectByKey as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    (groups.createGroup as ReturnType<typeof vi.fn>).mockResolvedValue(
      groupRow({ type: 'DIRECT', currency: 'USD', direct_key: 'a-other:z-caller' }),
    );

    const result = await service.create(caller, { otherUserId: 'a-other' });

    expect(groups.createGroup).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'DIRECT', currency: 'USD' }),
      expect.anything(),
    );
    expect(result).toMatchObject({ currency: 'USD', directOtherUserId: 'a-other' });
  });

  it('lets a valid supplied DIRECT currency win over the caller default', async () => {
    const { groups, users, service } = setup();
    (users.findById as ReturnType<typeof vi.fn>).mockImplementation(
      async (id: string) =>
        id === 'z-caller'
          ? { ...otherUser, id: 'z-caller', default_currency: 'USD' }
          : otherUser,
    );
    (groups.findActiveDirectByKey as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    (groups.createGroup as ReturnType<typeof vi.fn>).mockResolvedValue(
      groupRow({ type: 'DIRECT', currency: 'GBP', direct_key: 'a-other:z-caller' }),
    );

    const result = await service.create(caller, {
      otherUserId: 'a-other',
      currency: 'GBP',
    });

    expect(result.currency).toBe('GBP');
    expect(groups.createGroup).toHaveBeenCalledWith(
      expect.objectContaining({ currency: 'GBP' }),
      expect.anything(),
    );
  });

  function mockExistingDirect(groups: ReturnType<typeof setup>['groups']) {
    (groups.findActiveDirectByKey as ReturnType<typeof vi.fn>).mockResolvedValue(
      groupRow({
        type: 'DIRECT',
        name: "Ana's split with Ben",
        currency: 'EUR',
        direct_key: 'a-other:z-caller',
      }),
    );
    (groups.listMembers as ReturnType<typeof vi.fn>).mockResolvedValue([
      { user_id: 'z-caller', left_at: null },
      { user_id: 'a-other', left_at: null },
    ]);
  }

  it('Q16: reusing an expense-free DIRECT adopts the effective currency', async () => {
    const { groups, users, service } = setup();
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(otherUser);
    mockExistingDirect(groups);
    (groups.hasExpenses as ReturnType<typeof vi.fn>).mockResolvedValue(false);

    const result = await service.create(caller, {
      otherUserId: 'a-other',
      currency: 'USD',
    });

    expect(groups.hasExpenses).toHaveBeenCalledWith('group-1', expect.anything());
    expect(groups.updateGroup).toHaveBeenCalledWith(
      'group-1',
      { currency: 'USD' },
      expect.anything(),
    );
    expect(groups.createGroup).not.toHaveBeenCalled();
    expect(result).toMatchObject({ currency: 'USD', directOtherUserId: 'a-other' });
  });

  it('Q16: reusing a DIRECT with expenses keeps its existing currency', async () => {
    const { groups, users, service } = setup();
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(otherUser);
    mockExistingDirect(groups);
    (groups.hasExpenses as ReturnType<typeof vi.fn>).mockResolvedValue(true);

    const result = await service.create(caller, {
      otherUserId: 'a-other',
      currency: 'USD',
    });

    expect(groups.updateGroup).not.toHaveBeenCalled();
    expect(groups.createGroup).not.toHaveBeenCalled();
    expect(result).toMatchObject({ currency: 'EUR', directOtherUserId: 'a-other' });
  });

  it('includes currency and directOtherUserId on list summaries', async () => {
    const { groups, service } = setup();
    (groups.listForUser as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        ...groupRow({ type: 'DIRECT', currency: 'USD' }),
        member_count: 2,
        direct_other_user_id: 'a-other',
      },
      {
        ...groupRow({ id: 'group-2', currency: 'SEK' }),
        member_count: 3,
        direct_other_user_id: null,
      },
    ]);

    const result = await service.list(caller);

    expect(result[0]).toMatchObject({
      currency: 'USD',
      directOtherUserId: 'a-other',
      memberCount: 2,
    });
    expect(result[1]).toMatchObject({
      currency: 'SEK',
      directOtherUserId: null,
      memberCount: 3,
    });
  });

  it('rejects creating a DIRECT with yourself or an unknown user', async () => {
    const { users, service } = setup();

    await expect(
      service.create(caller, { otherUserId: 'z-caller' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    await expect(
      service.create(caller, { otherUserId: 'missing' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('GroupsService.detail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects non-members', async () => {
    const { groups, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(false);
    (groups.findMembership as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);

    await expect(service.detail(caller, 'group-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('returns the group with mapped members for a member', async () => {
    const { groups, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(true);
    (groups.listMembers as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        user_id: 'z-caller',
        name: 'Ana Lee',
        email: 'ana@example.com',
        status: 'ACTIVE',
        joined_at: new Date('2026-12-01T00:00:00Z'),
        left_at: null,
      },
    ]);

    (groups.hasExpenses as ReturnType<typeof vi.fn>).mockResolvedValue(true);

    const result = await service.detail(caller, 'group-1');

    expect(result.name).toBe('Trip to Oslo');
    expect(result).toMatchObject({
      currency: 'EUR',
      hasExpenses: true,
      directOtherUserId: null,
    });
    expect(result.members).toEqual([
      expect.objectContaining({ userId: 'z-caller', email: 'ana@example.com', leftAt: null }),
    ]);
  });
});

describe('GroupsService.addMember', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const directGroup = () =>
    groupRow({
      type: 'DIRECT',
      name: "Ana's split with Ben",
      direct_key: 'a-other:z-caller',
    });

  it('promotes a DIRECT to GROUP on the third active member, clearing the key and applying the supplied name', async () => {
    const { groups, users, activity, service } = setup();
    const promoted = groupRow({
      type: 'GROUP',
      name: 'Promoted Name',
      direct_key: null,
    });
    (groups.findById as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(directGroup())
      .mockResolvedValue(promoted);
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockImplementation(
      async (_groupId: string, userId: string) => userId === 'z-caller',
    );
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(thirdUser);
    (groups.addMember as ReturnType<typeof vi.fn>).mockResolvedValue({});
    (groups.countActiveMembers as ReturnType<typeof vi.fn>).mockResolvedValue(3);
    (groups.updateGroup as ReturnType<typeof vi.fn>).mockResolvedValue(promoted);
    (activity.record as ReturnType<typeof vi.fn>).mockResolvedValue({});
    (groups.listMembers as ReturnType<typeof vi.fn>).mockResolvedValue([
      memberRow('z-caller', 'ana@example.com', 'Ana Lee'),
      memberRow('a-other', 'ben@example.com', 'Ben Smith'),
      memberRow('m-third', 'cora@example.com', 'Cora Jones'),
    ]);

    const result = await service.addMember(caller, 'group-1', {
      userId: 'm-third',
      name: '  Promoted Name  ',
    });

    expect(groups.addMember).toHaveBeenCalledWith(
      'group-1',
      'm-third',
      expect.anything(),
    );
    expect(groups.countActiveMembers).toHaveBeenCalledWith(
      'group-1',
      expect.anything(),
    );
    expect(groups.updateGroup).toHaveBeenCalledWith(
      'group-1',
      { type: 'GROUP', direct_key: null, name: 'Promoted Name' },
      expect.anything(),
    );
    expect(activity.record).toHaveBeenCalledWith(expect.anything(), {
      actorUserId: 'z-caller',
      action: 'GROUP_PROMOTED',
      groupId: 'group-1',
      metadata: { memberUserId: 'm-third', previousType: 'DIRECT' },
    });
    expect(result).toMatchObject({ type: 'GROUP', name: 'Promoted Name' });
    expect(result.members).toHaveLength(3);
  });

  it('does not promote at 2 active members and records MEMBER_ADDED', async () => {
    const { groups, users, activity, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(directGroup());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockImplementation(
      async (_groupId: string, userId: string) => userId === 'z-caller',
    );
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(thirdUser);
    (groups.addMember as ReturnType<typeof vi.fn>).mockResolvedValue({});
    (groups.countActiveMembers as ReturnType<typeof vi.fn>).mockResolvedValue(2);
    (activity.record as ReturnType<typeof vi.fn>).mockResolvedValue({});
    (groups.listMembers as ReturnType<typeof vi.fn>).mockResolvedValue([
      memberRow('z-caller', 'ana@example.com', 'Ana Lee'),
      memberRow('m-third', 'cora@example.com', 'Cora Jones'),
    ]);

    const result = await service.addMember(caller, 'group-1', {
      userId: 'm-third',
      name: 'Should Not Apply',
    });

    expect(groups.updateGroup).not.toHaveBeenCalled();
    expect(activity.record).toHaveBeenCalledWith(expect.anything(), {
      actorUserId: 'z-caller',
      action: 'MEMBER_ADDED',
      groupId: 'group-1',
      metadata: { memberUserId: 'm-third' },
    });
    expect(result.type).toBe('DIRECT');
  });

  it('sends a group-added email to the newly added member', async () => {
    const { groups, users, activity, mail, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(directGroup());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockImplementation(
      async (_groupId: string, userId: string) => userId === 'z-caller',
    );
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(thirdUser);
    (groups.addMember as ReturnType<typeof vi.fn>).mockResolvedValue({});
    (groups.countActiveMembers as ReturnType<typeof vi.fn>).mockResolvedValue(2);
    (activity.record as ReturnType<typeof vi.fn>).mockResolvedValue({});
    (groups.listMembers as ReturnType<typeof vi.fn>).mockResolvedValue([
      memberRow('z-caller', 'ana@example.com', 'Ana Lee'),
      memberRow('m-third', 'cora@example.com', 'Cora Jones'),
    ]);

    const result = await service.addMember(caller, 'group-1', {
      userId: 'm-third',
    });

    expect(mail.sendGroupAddedEmail).toHaveBeenCalledWith(
      'cora@example.com',
      "Ana's split with Ben",
      'Ana Lee',
      'group-1',
    );
    expect(result.type).toBe('DIRECT');
  });

  it('sends no group-added email when the target is already an active member', async () => {
    const { groups, users, mail, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(directGroup());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockImplementation(
      async (_groupId: string, userId: string) =>
        userId === 'z-caller' || userId === 'a-other',
    );
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(otherUser);
    (groups.listMembers as ReturnType<typeof vi.fn>).mockResolvedValue([
      memberRow('z-caller', 'ana@example.com', 'Ana Lee'),
      memberRow('a-other', 'ben@example.com', 'Ben Smith'),
    ]);

    const result = await service.addMember(caller, 'group-1', {
      userId: 'a-other',
    });

    expect(mail.sendGroupAddedEmail).not.toHaveBeenCalled();
    expect(result.members).toHaveLength(2);
  });

  it('swallows mail failures on addMember without failing the request', async () => {
    const { groups, users, activity, mail, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(directGroup());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockImplementation(
      async (_groupId: string, userId: string) => userId === 'z-caller',
    );
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(thirdUser);
    (groups.addMember as ReturnType<typeof vi.fn>).mockResolvedValue({});
    (groups.countActiveMembers as ReturnType<typeof vi.fn>).mockResolvedValue(2);
    (activity.record as ReturnType<typeof vi.fn>).mockResolvedValue({});
    (groups.listMembers as ReturnType<typeof vi.fn>).mockResolvedValue([
      memberRow('z-caller', 'ana@example.com', 'Ana Lee'),
      memberRow('m-third', 'cora@example.com', 'Cora Jones'),
    ]);
    (mail.sendGroupAddedEmail as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('mail down'),
    );

    const result = await service.addMember(caller, 'group-1', {
      userId: 'm-third',
    });

    expect(result.type).toBe('DIRECT');
    expect(mail.sendGroupAddedEmail).toHaveBeenCalled();
  });

  it('is idempotent when the target is already an active member', async () => {
    const { groups, users, activity, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(directGroup());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockImplementation(
      async (_groupId: string, userId: string) =>
        userId === 'z-caller' || userId === 'a-other',
    );
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(otherUser);
    (groups.listMembers as ReturnType<typeof vi.fn>).mockResolvedValue([
      memberRow('z-caller', 'ana@example.com', 'Ana Lee'),
      memberRow('a-other', 'ben@example.com', 'Ben Smith'),
    ]);

    const result = await service.addMember(caller, 'group-1', {
      userId: 'a-other',
    });

    expect(groups.addMember).not.toHaveBeenCalled();
    expect(groups.updateGroup).not.toHaveBeenCalled();
    expect(activity.record).not.toHaveBeenCalled();
    expect(result.members).toHaveLength(2);
  });

  it('rejects a non-member caller with 403', async () => {
    const { groups, users, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(false);

    await expect(
      service.addMember(caller, 'group-1', { userId: 'm-third' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(users.findById).not.toHaveBeenCalled();
    expect(groups.addMember).not.toHaveBeenCalled();
  });

  it('rejects an unknown target user with 404', async () => {
    const { groups, users, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockImplementation(
      async (_groupId: string, userId: string) => userId === 'z-caller',
    );
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);

    await expect(
      service.addMember(caller, 'group-1', { userId: 'missing' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(groups.addMember).not.toHaveBeenCalled();
  });

  it('throws 404 when the group does not exist', async () => {
    const { groups, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);

    await expect(
      service.addMember(caller, 'missing', { userId: 'm-third' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('GroupsService.removeMember', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function activeCallerAndTarget(groups: ReturnType<typeof setup>['groups']) {
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockImplementation(
      async (_groupId: string, userId: string) =>
        userId === 'z-caller' || userId === 'a-other',
    );
  }

  it('soft-deletes a zero-balance member and records MEMBER_REMOVED', async () => {
    const { groups, activity, balances, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    activeCallerAndTarget(groups);
    (balances.getBalances as ReturnType<typeof vi.fn>).mockResolvedValue([
      { userId: 'z-caller', name: 'Ana Lee', email: 'ana@example.com', netCents: 0 },
      { userId: 'a-other', name: 'Ben Smith', email: 'ben@example.com', netCents: 0 },
    ]);
    (groups.leaveMembership as ReturnType<typeof vi.fn>).mockResolvedValue(1);
    (groups.countActiveMembers as ReturnType<typeof vi.fn>).mockResolvedValue(2);
    (activity.record as ReturnType<typeof vi.fn>).mockResolvedValue({});

    await service.removeMember(caller, 'group-1', 'a-other');

    expect(balances.getBalances).toHaveBeenCalledWith(caller, 'group-1');
    expect(groups.leaveMembership).toHaveBeenCalledWith(
      'group-1',
      'a-other',
      expect.anything(),
    );
    expect(activity.record).toHaveBeenCalledWith(expect.anything(), {
      actorUserId: 'z-caller',
      action: 'MEMBER_REMOVED',
      groupId: 'group-1',
      metadata: { memberUserId: 'a-other' },
    });
    expect(groups.updateGroup).not.toHaveBeenCalled();
  });

  it('rejects removal with a nonzero balance and does not leave', async () => {
    const { groups, activity, balances, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    activeCallerAndTarget(groups);
    (balances.getBalances as ReturnType<typeof vi.fn>).mockResolvedValue([
      { userId: 'z-caller', name: 'Ana Lee', email: 'ana@example.com', netCents: 500 },
      { userId: 'a-other', name: 'Ben Smith', email: 'ben@example.com', netCents: -500 },
    ]);

    await expect(service.removeMember(caller, 'group-1', 'a-other')).rejects.toThrow(
      'This member still has a balance in this group',
    );
    expect(groups.leaveMembership).not.toHaveBeenCalled();
    expect(activity.record).not.toHaveBeenCalled();
  });

  it('archives the group and records GROUP_ARCHIVED when removal leaves fewer than two members', async () => {
    const { groups, activity, balances, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    activeCallerAndTarget(groups);
    (balances.getBalances as ReturnType<typeof vi.fn>).mockResolvedValue([
      { userId: 'z-caller', name: 'Ana Lee', email: 'ana@example.com', netCents: 0 },
      { userId: 'a-other', name: 'Ben Smith', email: 'ben@example.com', netCents: 0 },
    ]);
    (groups.leaveMembership as ReturnType<typeof vi.fn>).mockResolvedValue(1);
    (groups.countActiveMembers as ReturnType<typeof vi.fn>).mockResolvedValue(1);
    (groups.updateGroup as ReturnType<typeof vi.fn>).mockResolvedValue(
      groupRow({ archived_at: new Date() }),
    );
    (activity.record as ReturnType<typeof vi.fn>).mockResolvedValue({});

    await service.removeMember(caller, 'group-1', 'a-other');

    expect(groups.updateGroup).toHaveBeenCalledWith(
      'group-1',
      { archived_at: expect.any(Date) },
      expect.anything(),
    );
    const actions = (
      activity.record as ReturnType<typeof vi.fn>
    ).mock.calls.map((call) => call[1].action);
    expect(actions).toEqual(['MEMBER_REMOVED', 'GROUP_ARCHIVED']);
    expect(activity.record).toHaveBeenCalledWith(expect.anything(), {
      actorUserId: 'z-caller',
      action: 'GROUP_ARCHIVED',
      groupId: 'group-1',
      metadata: { reason: 'FEWER_THAN_TWO_MEMBERS' },
    });
  });

  it('rejects a non-member caller with 403', async () => {
    const { groups, balances, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(false);

    await expect(service.removeMember(caller, 'group-1', 'a-other')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(balances.getBalances).not.toHaveBeenCalled();
    expect(groups.leaveMembership).not.toHaveBeenCalled();
  });

  it('rejects an inactive target with 404 Member not found', async () => {
    const { groups, balances, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockImplementation(
      async (_groupId: string, userId: string) => userId === 'z-caller',
    );

    await expect(service.removeMember(caller, 'group-1', 'a-other')).rejects.toThrow(
      'Member not found',
    );
    await expect(service.removeMember(caller, 'group-1', 'a-other')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(balances.getBalances).not.toHaveBeenCalled();
    expect(groups.leaveMembership).not.toHaveBeenCalled();
  });
});

describe('GroupsService.rename', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function mockDetail(groups: ReturnType<typeof setup>['groups']) {
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      groupRow({ name: 'Oslo Trip 2026' }),
    );
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(true);
    (groups.listMembers as ReturnType<typeof vi.fn>).mockResolvedValue([
      memberRow('z-caller', 'ana@example.com', 'Ana Lee'),
    ]);
  }

  it('renames with trimming and records GROUP_RENAMED activity', async () => {
    const { groups, activity, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(groupRow())
      .mockResolvedValue(groupRow({ name: 'Oslo Trip 2026' }));
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(true);
    (groups.updateGroup as ReturnType<typeof vi.fn>).mockResolvedValue(
      groupRow({ name: 'Oslo Trip 2026' }),
    );
    (groups.listMembers as ReturnType<typeof vi.fn>).mockResolvedValue([
      memberRow('z-caller', 'ana@example.com', 'Ana Lee'),
    ]);

    const result = await service.rename(caller, 'group-1', { name: '  Oslo Trip 2026  ' });

    expect(groups.updateGroup).toHaveBeenCalledWith(
      'group-1',
      { name: 'Oslo Trip 2026' },
      expect.anything(),
    );
    expect(activity.record).toHaveBeenCalledWith(expect.anything(), {
      actorUserId: 'z-caller',
      action: 'GROUP_RENAMED',
      groupId: 'group-1',
      metadata: { previousName: 'Trip to Oslo', name: 'Oslo Trip 2026' },
    });
    expect(result.name).toBe('Oslo Trip 2026');
  });

  it('rejects a blank name with 400', async () => {
    const { groups, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(true);

    await expect(service.rename(caller, 'group-1', { name: '   ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.rename(caller, 'group-1', {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(groups.updateGroup).not.toHaveBeenCalled();
  });

  it('rejects a non-member with 403 and a missing group with 404', async () => {
    const { groups, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(false);

    await expect(
      service.rename(caller, 'group-1', { name: 'New Name' }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    await expect(
      service.rename(caller, 'missing', { name: 'New Name' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects renaming an archived group', async () => {
    const { groups, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      groupRow({ archived_at: new Date() }),
    );
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(true);

    await expect(
      service.rename(caller, 'group-1', { name: 'New Name' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(groups.updateGroup).not.toHaveBeenCalled();
  });

  it('is a no-op without activity when the name is unchanged', async () => {
    const { groups, activity, service } = setup();
    mockDetail(groups);

    const result = await service.rename(caller, 'group-1', { name: 'Oslo Trip 2026' });

    expect(result.name).toBe('Oslo Trip 2026');
    expect(groups.updateGroup).not.toHaveBeenCalled();
    expect(activity.record).not.toHaveBeenCalled();
  });
});

describe('GroupsService.rename (PATCH currency)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function mockDetail(groups: ReturnType<typeof setup>['groups']) {
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(true);
    (groups.listMembers as ReturnType<typeof vi.fn>).mockResolvedValue([
      memberRow('z-caller', 'ana@example.com', 'Ana Lee'),
    ]);
  }

  it('persists a currency change on an expense-free group', async () => {
    const { groups, activity, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(groupRow())
      .mockResolvedValue(groupRow({ currency: 'USD' }));
    mockDetail(groups);
    (groups.hasExpenses as ReturnType<typeof vi.fn>).mockResolvedValue(false);
    (groups.updateGroup as ReturnType<typeof vi.fn>).mockResolvedValue(
      groupRow({ currency: 'USD' }),
    );

    const result = await service.rename(caller, 'group-1', { currency: 'USD' });

    expect(groups.updateGroup).toHaveBeenCalledWith(
      'group-1',
      { currency: 'USD' },
      expect.anything(),
    );
    expect(activity.record).toHaveBeenCalledWith(expect.anything(), {
      actorUserId: 'z-caller',
      action: 'GROUP_CURRENCY_CHANGED',
      groupId: 'group-1',
      metadata: { previousCurrency: 'EUR', currency: 'USD' },
    });
    expect(result).toMatchObject({ currency: 'USD', hasExpenses: false });
  });

  it('rejects a currency change once the group has an expense, leaving it unchanged', async () => {
    const { groups, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    mockDetail(groups);
    (groups.hasExpenses as ReturnType<typeof vi.fn>).mockResolvedValue(true);

    await expect(
      service.rename(caller, 'group-1', { currency: 'USD' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(groups.updateGroup).not.toHaveBeenCalled();
  });

  it('rejects an unsupported currency with 400', async () => {
    const { groups, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    mockDetail(groups);

    await expect(
      service.rename(caller, 'group-1', { currency: 'JPY' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(groups.updateGroup).not.toHaveBeenCalled();
  });

  it('rejects a non-member currency change with 403', async () => {
    const { groups, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(false);

    await expect(
      service.rename(caller, 'group-1', { currency: 'USD' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(groups.updateGroup).not.toHaveBeenCalled();
  });

  it('rejects a currency change on an archived group', async () => {
    const { groups, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      groupRow({ archived_at: new Date() }),
    );
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(true);

    await expect(
      service.rename(caller, 'group-1', { currency: 'USD' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(groups.updateGroup).not.toHaveBeenCalled();
  });

  it('can rename and change currency together on an expense-free group', async () => {
    const { groups, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(groupRow())
      .mockResolvedValue(groupRow({ name: 'New Name', currency: 'USD' }));
    mockDetail(groups);
    (groups.hasExpenses as ReturnType<typeof vi.fn>).mockResolvedValue(false);

    const result = await service.rename(caller, 'group-1', {
      name: 'New Name',
      currency: 'USD',
    });

    expect(groups.updateGroup).toHaveBeenCalledWith(
      'group-1',
      { name: 'New Name', currency: 'USD' },
      expect.anything(),
    );
    expect(result).toMatchObject({ name: 'New Name', currency: 'USD' });
  });
});
