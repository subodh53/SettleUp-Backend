import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { Knex } from 'knex';
import type { UserProfile } from '../auth/dto.js';
import type { GroupMemberRow, GroupRow } from '../database/rows.js';
import { ActivityService } from './activity.service.js';
import type { ActivityRepository } from './activity.repository.js';

const caller: UserProfile = {
  id: 'user-1',
  email: 'caller@example.com',
  name: 'Caller',
  status: 'ACTIVE',
  emailVerifiedAt: new Date().toISOString(),
};

function groupRow(archivedAt: Date | null = null): GroupRow {
  return {
    id: 'group-1',
    type: 'GROUP',
    name: 'Trip',
    direct_key: null,
    archived_at: archivedAt,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    updated_at: new Date('2026-01-01T00:00:00.000Z'),
  };
}

function membershipRow(leftAt: Date | null = null): GroupMemberRow {
  return {
    id: 'member-1',
    group_id: 'group-1',
    user_id: caller.id,
    joined_at: new Date('2026-01-01T00:00:00.000Z'),
    left_at: leftAt,
  };
}

function mockKnex(
  group: GroupRow | undefined,
  membership: GroupMemberRow | undefined,
): Knex {
  const create = (result: GroupRow | GroupMemberRow | undefined) => {
    const qb = {
      where: () => qb,
      first: async () => result,
    };
    return qb;
  };
  const knexFn = (table: string) =>
    create(table === 'groups' ? group : membership);
  return knexFn as unknown as Knex;
}

function makeRepository() {
  return {
    insert: vi.fn().mockResolvedValue({ id: 'event-1' }),
    listForGroup: vi.fn().mockResolvedValue([
      {
        id: 'event-2',
        actor_user_id: 'user-1',
        actor_name: 'Caller',
        actor_email: 'caller@example.com',
        action: 'EXPENSE_CREATED',
        group_id: 'group-1',
        metadata: { expenseId: 'expense-1' },
        created_at: new Date('2026-01-02T00:00:00.000Z'),
      },
    ]),
    countForGroup: vi.fn().mockResolvedValue(1),
    listForUser: vi.fn().mockResolvedValue([
      {
        id: 'event-2',
        actor_user_id: 'user-1',
        actor_name: 'Caller',
        actor_email: 'caller@example.com',
        action: 'EXPENSE_CREATED',
        group_id: 'group-1',
        metadata: { expenseId: 'expense-1' },
        created_at: new Date('2026-01-02T00:00:00.000Z'),
      },
      {
        id: 'event-1',
        actor_user_id: 'user-2',
        actor_name: 'Other',
        actor_email: 'other@example.com',
        action: 'GROUP_CREATED',
        group_id: 'group-1',
        metadata: {},
        created_at: new Date('2026-01-01T00:00:00.000Z'),
      },
    ]),
    countForUser: vi.fn().mockResolvedValue(2),
  };
}

function makeService(
  repo: ReturnType<typeof makeRepository>,
  group?: GroupRow,
  membership?: GroupMemberRow,
) {
  const repository = repo as unknown as ActivityRepository;
  return new ActivityService(repository, mockKnex(group, membership));
}

describe('ActivityService', () => {
  it('writes the event using the caller-supplied transaction', async () => {
    const repo = makeRepository();
    const service = makeService(repo);
    const tx = {} as Knex.Transaction;
    const input = {
      actorUserId: 'user-1',
      action: 'EXPENSE_CREATED',
      groupId: 'group-1',
      metadata: { expenseId: 'expense-1' },
    };

    await service.record(tx, input);

    expect(repo.insert).toHaveBeenCalledWith(tx, input);
  });

  describe('parsePagination', () => {
    const service = makeService(makeRepository());

    it('defaults page=1 limit=20', () => {
      expect(service.parsePagination(undefined, undefined)).toEqual({
        page: 1,
        limit: 20,
      });
      expect(service.parsePagination()).toEqual({ page: 1, limit: 20 });
    });

    it('parses numeric strings and numbers', () => {
      expect(service.parsePagination('2', '5')).toEqual({ page: 2, limit: 5 });
      expect(service.parsePagination(3, 10)).toEqual({ page: 3, limit: 10 });
    });

    it('clamps limit to 100', () => {
      expect(service.parsePagination('1', '101')).toEqual({
        page: 1,
        limit: 100,
      });
      expect(service.parsePagination('1', '1000').limit).toBe(100);
    });

    it.each([
      ['abc', undefined],
      [undefined, 'abc'],
      ['0', undefined],
      [undefined, '0'],
      ['-1', undefined],
      [undefined, '-5'],
      ['2abc', '10'],
    ])('rejects non-numeric or <1 page/limit (%s, %s)', (page, limit) => {
      expect(() => service.parsePagination(page as string, limit as string)).toThrow(
        BadRequestException,
      );
    });
  });

  describe('groupFeed', () => {
    it('throws 404 when the group does not exist', async () => {
      const repo = makeRepository();
      const service = makeService(repo, undefined, undefined);
      await expect(service.groupFeed(caller, 'group-1', 1, 20)).rejects.toThrow(
        NotFoundException,
      );
      expect(repo.listForGroup).not.toHaveBeenCalled();
    });

    it('throws 403 for an outsider with no membership', async () => {
      const repo = makeRepository();
      const service = makeService(repo, groupRow(), undefined);
      await expect(service.groupFeed(caller, 'group-1', 1, 20)).rejects.toThrow(
        ForbiddenException,
      );
      expect(repo.listForGroup).not.toHaveBeenCalled();
    });

    it('throws 403 for a former member of a non-archived group', async () => {
      const repo = makeRepository();
      const service = makeService(
        repo,
        groupRow(null),
        membershipRow(new Date('2026-01-03T00:00:00.000Z')),
      );
      await expect(service.groupFeed(caller, 'group-1', 1, 20)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('allows an active member and maps items', async () => {
      const repo = makeRepository();
      const service = makeService(repo, groupRow(), membershipRow(null));
      const result = await service.groupFeed(caller, 'group-1', 2, 10);
      expect(repo.listForGroup).toHaveBeenCalledWith('group-1', 10, 10);
      expect(repo.countForGroup).toHaveBeenCalledWith('group-1');
      expect(result).toEqual({
        page: 2,
        limit: 10,
        total: 1,
        items: [
          {
            id: 'event-2',
            actorUserId: 'user-1',
            actorName: 'Caller',
            actorEmail: 'caller@example.com',
            action: 'EXPENSE_CREATED',
            groupId: 'group-1',
            metadata: { expenseId: 'expense-1' },
            createdAt: '2026-01-02T00:00:00.000Z',
          },
        ],
      });
    });

    it('allows a former member of an archived group', async () => {
      const repo = makeRepository();
      const service = makeService(
        repo,
        groupRow(new Date('2026-01-04T00:00:00.000Z')),
        membershipRow(new Date('2026-01-03T00:00:00.000Z')),
      );
      const result = await service.groupFeed(caller, 'group-1', 1, 20);
      expect(result.total).toBe(1);
      expect(result.items).toHaveLength(1);
    });
  });

  describe('globalFeed', () => {
    it('delegates to listForUser/countForUser with caller id and offset', async () => {
      const repo = makeRepository();
      const service = makeService(repo);
      const result = await service.globalFeed(caller, 2, 10);
      expect(repo.listForUser).toHaveBeenCalledWith(caller.id, 10, 10);
      expect(repo.countForUser).toHaveBeenCalledWith(caller.id);
      expect(result.page).toBe(2);
      expect(result.limit).toBe(10);
      expect(result.total).toBe(2);
      expect(result.items.map((i) => i.id)).toEqual(['event-2', 'event-1']);
      expect(result.items[0].createdAt).toBe('2026-01-02T00:00:00.000Z');
      expect(result.items[1].actorName).toBe('Other');
    });
  });
});
