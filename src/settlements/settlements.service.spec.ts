import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { Knex } from 'knex';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityService } from '../activity/activity.service.js';
import type { UserProfile } from '../auth/dto.js';
import { BalancesRepository } from '../groups/balances.repository.js';
import { BalancesService } from '../groups/balances.service.js';
import { GroupsRepository } from '../groups/groups.repository.js';
import { SettlementsRepository } from './settlements.repository.js';
import { SettlementsService } from './settlements.service.js';

function caller(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: 'user-a',
    email: 'a@example.com',
    name: 'User A',
    status: 'ACTIVE',
    emailVerifiedAt: new Date().toISOString(),
    ...overrides,
  };
}

function setup() {
  const balancesService = {
    getBalances: vi.fn(),
  } as unknown as BalancesService;
  const tx = {} as Knex.Transaction;
  const knex = {
    transaction: vi.fn(
      async (callback: (tx: Knex.Transaction) => unknown) => callback(tx),
    ),
  } as unknown as Knex;
  const balancesRepository = {
    netBalances: vi.fn(),
  } as unknown as BalancesRepository;
  const groupsRepository = {
    findById: vi.fn(),
    isActiveMember: vi.fn(),
    findMembership: vi.fn(),
  } as unknown as GroupsRepository;
  const settlementsRepository = {
    findBatchByRequestId: vi.fn(),
    createBatch: vi.fn(),
    listTransfersForBatch: vi.fn(),
    insertSettlements: vi.fn().mockResolvedValue(undefined),
    lockGroupRow: vi.fn().mockResolvedValue(undefined),
    lockExpensesForUser: vi.fn(),
    countLockedExpensesForUser: vi.fn(),
    latestSettlementAt: vi.fn().mockResolvedValue(null),
  } as unknown as SettlementsRepository;
  const activity = {
    record: vi.fn().mockResolvedValue({}),
  } as unknown as ActivityService;
  const service = new SettlementsService(
    balancesService,
    knex,
    balancesRepository,
    groupsRepository,
    settlementsRepository,
    activity,
  );
  return {
    balancesService,
    knex,
    balancesRepository,
    groupsRepository,
    settlementsRepository,
    activity,
    service,
    tx,
  };
}

function balance(userId: string, netCents: number) {
  return {
    userId,
    name: null,
    email: `${userId}@example.com`,
    netCents,
  };
}

function netRow(
  userId: string,
  paid: number,
  split: number,
  settlementFrom = 0,
  settlementTo = 0,
) {
  return {
    user_id: userId,
    name: null,
    email: `${userId}@example.com`,
    paid_cents: String(paid),
    split_cents: String(split),
    settlement_from_cents: String(settlementFrom),
    settlement_to_cents: String(settlementTo),
  };
}

const batchRow = {
  id: 'batch-1',
  request_id: 'req-1',
  group_id: 'group-1',
  actor_user_id: 'user-b',
  created_at: new Date('2026-12-15T00:00:00.000Z'),
};

describe('SettlementsService.preview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps transfers where the caller receives money', async () => {
    const { balancesService, service } = setup();
    const me = caller();
    (balancesService.getBalances as ReturnType<typeof vi.fn>).mockResolvedValue([
      balance('user-a', 500),
      balance('user-b', -300),
      balance('user-c', -200),
    ]);

    await expect(service.preview(me, 'group-1')).resolves.toEqual({
      transfers: [
        { fromUserId: 'user-b', toUserId: 'user-a', amountCents: 300 },
        { fromUserId: 'user-c', toUserId: 'user-a', amountCents: 200 },
      ],
    });
    expect(balancesService.getBalances).toHaveBeenCalledWith(me, 'group-1');
  });

  it('keeps transfers where the caller pays money', async () => {
    const { balancesService, service } = setup();
    const me = caller();
    (balancesService.getBalances as ReturnType<typeof vi.fn>).mockResolvedValue([
      balance('user-a', -500),
      balance('user-b', 300),
      balance('user-c', 200),
    ]);

    await expect(service.preview(me, 'group-1')).resolves.toEqual({
      transfers: [
        { fromUserId: 'user-a', toUserId: 'user-b', amountCents: 300 },
        { fromUserId: 'user-a', toUserId: 'user-c', amountCents: 200 },
      ],
    });
  });

  it('filters out transfers that do not involve the caller', async () => {
    const { balancesService, service } = setup();
    const me = caller();
    (balancesService.getBalances as ReturnType<typeof vi.fn>).mockResolvedValue([
      balance('user-a', 400),
      balance('user-b', -400),
      balance('user-c', 1000),
      balance('user-d', -1000),
    ]);

    // Simplified: user-d -> user-c 1000 (unrelated), user-b -> user-a 400.
    await expect(service.preview(me, 'group-1')).resolves.toEqual({
      transfers: [{ fromUserId: 'user-b', toUserId: 'user-a', amountCents: 400 }],
    });
  });

  it('propagates errors from BalancesService', async () => {
    const { balancesService, service } = setup();
    const me = caller();
    (balancesService.getBalances as ReturnType<typeof vi.fn>).mockRejectedValue(
      new ForbiddenException('You are not a member of this group'),
    );

    await expect(service.preview(me, 'group-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});

describe('SettlementsService.execute', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const callerB = () => caller({ id: 'user-b', email: 'b@example.com' });

  it('executes a settlement, locks expenses and records activity in one transaction', async () => {
    const ctx = setup();
    const me = callerB();
    (ctx.settlementsRepository.findBatchByRequestId as ReturnType<typeof vi.fn>)
      .mockResolvedValue(undefined);
    (ctx.groupsRepository.findById as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'group-1',
      archived_at: null,
    });
    (ctx.groupsRepository.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(
      true,
    );
    (ctx.balancesRepository.netBalances as ReturnType<typeof vi.fn>).mockResolvedValue([
      netRow('user-a', 1000, 400),
      netRow('user-b', 0, 400),
      netRow('user-c', 0, 200),
    ]);
    (ctx.settlementsRepository.createBatch as ReturnType<typeof vi.fn>).mockResolvedValue(
      batchRow,
    );
    (ctx.settlementsRepository.lockExpensesForUser as ReturnType<typeof vi.fn>).mockResolvedValue(
      2,
    );

    const result = await ctx.service.execute(me, 'group-1', { requestId: 'req-1' });

    expect(result).toEqual({
      requestId: 'req-1',
      groupId: 'group-1',
      batchId: 'batch-1',
      transfers: [{ fromUserId: 'user-b', toUserId: 'user-a', amountCents: 400 }],
      lockedCount: 2,
    });
    expect(ctx.settlementsRepository.lockGroupRow).toHaveBeenCalledWith(
      'group-1',
      ctx.tx,
    );
    expect(ctx.balancesRepository.netBalances).toHaveBeenCalledWith(
      'group-1',
      ctx.tx,
    );
    expect(ctx.settlementsRepository.createBatch).toHaveBeenCalledWith(
      { requestId: 'req-1', groupId: 'group-1', actorUserId: 'user-b' },
      ctx.tx,
    );
    expect(ctx.settlementsRepository.insertSettlements).toHaveBeenCalledWith(
      'batch-1',
      [{ fromUserId: 'user-b', toUserId: 'user-a', amountCents: 400 }],
      ctx.tx,
    );
    expect(ctx.settlementsRepository.lockExpensesForUser).toHaveBeenCalledWith(
      'group-1',
      'user-b',
      ctx.tx,
    );
    expect(ctx.activity.record).toHaveBeenCalledWith(ctx.tx, {
      actorUserId: 'user-b',
      action: 'SETTLEMENT',
      groupId: 'group-1',
      metadata: {
        batchId: 'batch-1',
        requestId: 'req-1',
        transfers: [{ fromUserId: 'user-b', toUserId: 'user-a', amountCents: 400 }],
        lockedCount: 2,
      },
    });
  });

  it('creates an empty batch when no transfers involve the caller', async () => {
    const ctx = setup();
    const me = callerB();
    (ctx.settlementsRepository.findBatchByRequestId as ReturnType<typeof vi.fn>)
      .mockResolvedValue(undefined);
    (ctx.groupsRepository.findById as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'group-1',
      archived_at: null,
    });
    (ctx.groupsRepository.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(
      true,
    );
    (ctx.balancesRepository.netBalances as ReturnType<typeof vi.fn>).mockResolvedValue([
      netRow('user-a', 0, 0),
      netRow('user-b', 0, 0),
    ]);
    (ctx.settlementsRepository.createBatch as ReturnType<typeof vi.fn>).mockResolvedValue(
      batchRow,
    );
    (ctx.settlementsRepository.lockExpensesForUser as ReturnType<typeof vi.fn>).mockResolvedValue(
      0,
    );

    const result = await ctx.service.execute(me, 'group-1', { requestId: 'req-1' });

    expect(result.transfers).toEqual([]);
    expect(ctx.settlementsRepository.insertSettlements).toHaveBeenCalledWith(
      'batch-1',
      [],
      ctx.tx,
    );
  });

  it('replays a stored batch on the fast path without new inserts', async () => {
    const ctx = setup();
    const me = callerB();
    (ctx.settlementsRepository.findBatchByRequestId as ReturnType<typeof vi.fn>).mockResolvedValue(
      batchRow,
    );
    (ctx.settlementsRepository.listTransfersForBatch as ReturnType<typeof vi.fn>).mockResolvedValue(
      [{ fromUserId: 'user-b', toUserId: 'user-a', amountCents: 400 }],
    );
    (ctx.settlementsRepository.countLockedExpensesForUser as ReturnType<typeof vi.fn>).mockResolvedValue(
      3,
    );

    const result = await ctx.service.execute(me, 'group-1', { requestId: 'req-1' });

    expect(result).toEqual({
      requestId: 'req-1',
      groupId: 'group-1',
      batchId: 'batch-1',
      transfers: [{ fromUserId: 'user-b', toUserId: 'user-a', amountCents: 400 }],
      lockedCount: 3,
    });
    expect(ctx.settlementsRepository.createBatch).not.toHaveBeenCalled();
    expect(ctx.settlementsRepository.insertSettlements).not.toHaveBeenCalled();
    expect(ctx.settlementsRepository.lockExpensesForUser).not.toHaveBeenCalled();
    expect(ctx.settlementsRepository.countLockedExpensesForUser).toHaveBeenCalledWith(
      'group-1',
      'user-b',
      undefined,
    );
  });

  it('replays when the batch appears inside the transaction (race)', async () => {
    const ctx = setup();
    const me = callerB();
    (ctx.settlementsRepository.findBatchByRequestId as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(batchRow);
    (ctx.settlementsRepository.listTransfersForBatch as ReturnType<typeof vi.fn>).mockResolvedValue(
      [{ fromUserId: 'user-b', toUserId: 'user-a', amountCents: 400 }],
    );
    (ctx.settlementsRepository.countLockedExpensesForUser as ReturnType<typeof vi.fn>).mockResolvedValue(
      3,
    );

    const result = await ctx.service.execute(me, 'group-1', { requestId: 'req-1' });

    expect(result.batchId).toBe('batch-1');
    expect(ctx.settlementsRepository.createBatch).not.toHaveBeenCalled();
    expect(ctx.settlementsRepository.countLockedExpensesForUser).toHaveBeenCalledWith(
      'group-1',
      'user-b',
      ctx.tx,
    );
  });

  it('rejects requestId reuse by a different actor with 409', async () => {
    const ctx = setup();
    (ctx.settlementsRepository.findBatchByRequestId as ReturnType<typeof vi.fn>).mockResolvedValue(
      batchRow,
    );

    await expect(
      ctx.service.execute(caller(), 'group-1', { requestId: 'req-1' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(ctx.settlementsRepository.createBatch).not.toHaveBeenCalled();
  });

  it('rejects requestId reuse for a different group with 409', async () => {
    const ctx = setup();
    (ctx.settlementsRepository.findBatchByRequestId as ReturnType<typeof vi.fn>).mockResolvedValue(
      batchRow,
    );

    await expect(
      ctx.service.execute(callerB(), 'group-2', { requestId: 'req-1' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it.each([
    ['missing', {}],
    ['empty', { requestId: '' }],
    ['blank', { requestId: '   ' }],
    ['non-string', { requestId: 123 }],
    ['too long', { requestId: 'x'.repeat(129) }],
  ])('rejects an invalid requestId (%s) with 400', async (_label, dto) => {
    const ctx = setup();
    await expect(
      ctx.service.execute(callerB(), 'group-1', dto as { requestId?: unknown }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(ctx.settlementsRepository.findBatchByRequestId).not.toHaveBeenCalled();
  });

  it('rejects a non-member caller with 403 inside the transaction', async () => {
    const ctx = setup();
    (ctx.settlementsRepository.findBatchByRequestId as ReturnType<typeof vi.fn>)
      .mockResolvedValue(undefined);
    (ctx.groupsRepository.findById as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'group-1',
      archived_at: null,
    });
    (ctx.groupsRepository.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(
      false,
    );
    (ctx.groupsRepository.findMembership as ReturnType<typeof vi.fn>).mockResolvedValue(
      undefined,
    );

    await expect(
      ctx.service.execute(callerB(), 'group-1', { requestId: 'req-1' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(ctx.settlementsRepository.createBatch).not.toHaveBeenCalled();
  });
});
