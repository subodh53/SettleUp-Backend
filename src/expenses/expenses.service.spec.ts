import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { Knex } from 'knex';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityService } from '../activity/activity.service.js';
import type { AuthMailService } from '../mail/auth-mail.service.js';
import type { UserProfile } from '../auth/dto.js';
import type { UsersRepository } from '../auth/users.repository.js';
import { CategoriesRepository } from '../categories/categories.repository.js';
import type { CategoryRow, GroupRow } from '../database/rows.js';
import { GroupsRepository } from '../groups/groups.repository.js';
import { SettlementsRepository } from '../settlements/settlements.repository.js';
import {
  ExpensesRepository,
  type ExpenseRecord,
  type ExpenseSplitRecord,
} from './expenses.repository.js';
import { ExpensesService } from './expenses.service.js';

const caller: UserProfile = {
  id: 'user-a',
  email: 'a@example.com',
  name: 'User A',
  status: 'ACTIVE',
  emailVerifiedAt: new Date().toISOString(),
};
const other: UserProfile = { ...caller, id: 'user-b', email: 'b@example.com' };

function groupRow(overrides: Partial<GroupRow> = {}): GroupRow {
  return {
    id: 'group-1',
    type: 'GROUP',
    name: 'Trip',
    direct_key: null,
    archived_at: null,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  };
}

function categoryRow(id: string, key: string, name: string): CategoryRow {
  return { id, key, name, created_at: new Date() };
}

function expenseRecord(overrides: Partial<ExpenseRecord> = {}): ExpenseRecord {
  return {
    id: 'expense-1',
    groupId: 'group-1',
    description: 'Dinner',
    amountCents: 101,
    splitType: 'EQUAL',
    categoryId: 'cat-other',
    paidByUserId: 'user-a',
    spentAt: new Date('2026-12-14T00:00:00.000Z'),
    lockedAt: null,
    version: 1,
    createdByUserId: 'user-a',
    deletedAt: null,
    createdAt: new Date('2026-12-14T00:00:00.000Z'),
    updatedAt: new Date('2026-12-14T00:00:00.000Z'),
    ...overrides,
  };
}

function splitRecord(
  userId: string,
  position: number,
  amountCents: number,
  percentageBps: number | null = null,
): ExpenseSplitRecord {
  return { expenseId: 'expense-1', userId, position, amountCents, percentageBps };
}

function setup() {
  const tx = {} as Knex.Transaction;
  const knex = {
    transaction: vi.fn(
      async (callback: (tx: Knex.Transaction) => unknown) => callback(tx),
    ),
  } as unknown as Knex;
  const groups = {
    findById: vi.fn().mockResolvedValue(groupRow()),
    isActiveMember: vi.fn().mockResolvedValue(true),
    findMembership: vi.fn().mockResolvedValue(undefined),
  } as unknown as GroupsRepository;
  const categories = {
    findById: vi.fn(),
    findFallback: vi
      .fn()
      .mockResolvedValue(categoryRow('cat-other', 'other', 'Other')),
    listCategories: vi.fn(),
  } as unknown as CategoriesRepository;
  const expenses = {
    create: vi.fn(),
    insertSplits: vi.fn().mockResolvedValue([]),
    findById: vi.fn(),
    listByGroup: vi.fn(),
    listSplits: vi.fn(),
    update: vi.fn(),
    replaceSplits: vi.fn().mockResolvedValue([]),
    softDelete: vi.fn(),
  } as unknown as ExpensesRepository;
  const activity = { record: vi.fn().mockResolvedValue({}) } as unknown as ActivityService;
  const settlements = {
    latestSettlementAt: vi.fn().mockResolvedValue(null),
  } as unknown as SettlementsRepository;
  const users = { findById: vi.fn() } as unknown as UsersRepository;
  const mail = { sendExpenseAddedEmail: vi.fn() } as unknown as AuthMailService;
  const service = new ExpensesService(
    knex,
    groups,
    categories,
    expenses,
    activity,
    settlements,
    users,
    mail,
  );
  return { groups, categories, expenses, activity, settlements, users, mail, service, tx };
}

function mockCreateEcho(expenses: ExpensesRepository) {
  (
    expenses.create as ReturnType<typeof vi.fn>
  ).mockImplementation(async (input: {
    description: string;
    amountCents: number;
    splitType: 'EQUAL' | 'EXACT' | 'PERCENT';
    categoryId: string;
    paidByUserId: string;
    spentAt: Date;
  }) =>
    expenseRecord({
      description: input.description,
      amountCents: input.amountCents,
      splitType: input.splitType,
      categoryId: input.categoryId,
      paidByUserId: input.paidByUserId,
      spentAt: input.spentAt,
    }),
  );
}

describe('ExpensesService.create', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('writes EQUAL splits (remainder at position 0) and an EXPENSE_CREATED event, using the fallback category', async () => {
    const { expenses, activity, service } = setup();
    mockCreateEcho(expenses);

    const result = await service.create(caller, 'group-1', {
      description: 'Dinner',
      amountCents: 101,
      paidByUserId: 'user-a',
      splitType: 'EQUAL',
      spentAt: '2026-12-14T00:00:00.000Z',
      participants: [{ userId: 'user-a' }, { userId: 'user-b' }, { userId: 'user-c' }],
    });

    expect(expenses.create).toHaveBeenCalledWith(
      expect.objectContaining({ categoryId: 'cat-other', amountCents: 101 }),
      expect.anything(),
    );
    expect(expenses.insertSplits).toHaveBeenCalledWith(
      'expense-1',
      [
        { userId: 'user-a', position: 0, amountCents: 35, percentageBps: null },
        { userId: 'user-b', position: 1, amountCents: 33, percentageBps: null },
        { userId: 'user-c', position: 2, amountCents: 33, percentageBps: null },
      ],
      expect.anything(),
    );
    expect(activity.record).toHaveBeenCalledWith(expect.anything(), {
      actorUserId: 'user-a',
      action: 'EXPENSE_CREATED',
      groupId: 'group-1',
      metadata: expect.objectContaining({ expenseId: 'expense-1' }),
    });
    expect(result.splits.map((s) => s.amountCents)).toEqual([35, 33, 33]);
    expect(result.splits.reduce((sum, s) => sum + s.amountCents, 0)).toBe(101);
  });

  it('rejects an EXACT split whose amounts do not sum to the total with 400', async () => {
    const { expenses, service } = setup();
    mockCreateEcho(expenses);

    await expect(
      service.create(caller, 'group-1', {
        description: 'Bad exact',
        amountCents: 1000,
        paidByUserId: 'user-a',
        splitType: 'EXACT',
        spentAt: '2026-12-14T00:00:00.000Z',
        participants: [
          { userId: 'user-a', amountCents: 300 },
          { userId: 'user-b', amountCents: 600 },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(expenses.create).not.toHaveBeenCalled();
  });

  it('rejects a non-member participant with 400', async () => {
    const { groups, expenses, service } = setup();
    mockCreateEcho(expenses);
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockImplementation(
      async (_groupId: string, userId: string) => userId !== 'user-b',
    );

    await expect(
      service.create(caller, 'group-1', {
        description: 'Dinner',
        amountCents: 100,
        paidByUserId: 'user-a',
        splitType: 'EQUAL',
        spentAt: '2026-12-14T00:00:00.000Z',
        participants: [{ userId: 'user-a' }, { userId: 'user-b' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(expenses.create).not.toHaveBeenCalled();
  });

  it('allows a payer who is outside the split', async () => {
    const { expenses, service } = setup();
    mockCreateEcho(expenses);

    const result = await service.create(caller, 'group-1', {
      description: 'Third pays',
      amountCents: 100,
      paidByUserId: 'user-c',
      splitType: 'EQUAL',
      spentAt: '2026-12-14T00:00:00.000Z',
      participants: [{ userId: 'user-a' }, { userId: 'user-b' }],
    });

    expect(result.paidByUserId).toBe('user-c');
    expect(result.splits.map((s) => s.userId)).toEqual(['user-a', 'user-b']);
    expect(expenses.insertSplits).toHaveBeenCalledWith(
      'expense-1',
      [
        { userId: 'user-a', position: 0, amountCents: 50, percentageBps: null },
        { userId: 'user-b', position: 1, amountCents: 50, percentageBps: null },
      ],
      expect.anything(),
    );
  });

  it('rejects a backdated create on/before the latest settlement with 400', async () => {
    const { expenses, settlements, service } = setup();
    mockCreateEcho(expenses);
    (settlements.latestSettlementAt as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Date('2026-12-15T00:00:00.000Z'),
    );

    await expect(
      service.create(caller, 'group-1', {
        description: 'Backdated',
        amountCents: 100,
        paidByUserId: 'user-a',
        splitType: 'EQUAL',
        spentAt: '2026-12-14T00:00:00.000Z',
        participants: [{ userId: 'user-a' }, { userId: 'user-b' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(expenses.create).not.toHaveBeenCalled();
  });

  it('rejects a create exactly at the latest settlement date with 400', async () => {
    const { settlements, service } = setup();
    (settlements.latestSettlementAt as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Date('2026-12-15T00:00:00.000Z'),
    );

    await expect(
      service.create(caller, 'group-1', {
        description: 'On the settlement date',
        amountCents: 100,
        paidByUserId: 'user-a',
        splitType: 'EQUAL',
        spentAt: '2026-12-15T00:00:00.000Z',
        participants: [{ userId: 'user-a' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('sends expense-added emails to participants except the payer', async () => {
    const { expenses, users, mail, service } = setup();
    mockCreateEcho(expenses);
    (users.findById as ReturnType<typeof vi.fn>).mockImplementation((id: string) =>
      id === 'user-b' ? other : { ...caller, id: 'user-c', email: 'c@example.com', name: 'User C' },
    );

    await service.create(caller, 'group-1', {
      description: 'Dinner',
      amountCents: 100,
      paidByUserId: 'user-a',
      splitType: 'EQUAL',
      spentAt: '2026-12-14T00:00:00.000Z',
      participants: [{ userId: 'user-a' }, { userId: 'user-b' }],
    });

    // Payer (user-a) is skipped; user-b gets notified.
    expect(mail.sendExpenseAddedEmail).toHaveBeenCalledTimes(1);
    expect(mail.sendExpenseAddedEmail).toHaveBeenCalledWith(
      'b@example.com',
      'Dinner',
      50,
      'Trip',
      'User A',
      'group-1',
    );
  });

  it('does not notify the payer even when the payer is not the caller', async () => {
    const { expenses, users, mail, service } = setup();
    mockCreateEcho(expenses);
    (users.findById as ReturnType<typeof vi.fn>).mockImplementation((id: string) =>
      id === 'user-a'
        ? caller
        : id === 'user-b'
        ? { ...caller, id: 'user-b', email: 'b@example.com', name: 'User B' }
        : { ...caller, id: 'user-c', email: 'c@example.com', name: 'User C' },
    );

    await service.create(caller, 'group-1', {
      description: 'Third pays',
      amountCents: 100,
      paidByUserId: 'user-c',
      splitType: 'EQUAL',
      spentAt: '2026-12-14T00:00:00.000Z',
      participants: [{ userId: 'user-a' }, { userId: 'user-b' }],
    });

    // payer (user-c) is not in the split; caller (user-a) and user-b are both
    // participants who are not the payer, so both get notified.
    expect(mail.sendExpenseAddedEmail).toHaveBeenCalledTimes(2);
    expect(mail.sendExpenseAddedEmail).toHaveBeenCalledWith(
      'a@example.com',
      'Third pays',
      50,
      'Trip',
      'User A',
      'group-1',
    );
    expect(mail.sendExpenseAddedEmail).toHaveBeenCalledWith(
      'b@example.com',
      'Third pays',
      50,
      'Trip',
      'User A',
      'group-1',
    );
  });

  it('swallows mail failures on expense creation without failing the request', async () => {
    const { expenses, users, mail, service } = setup();
    mockCreateEcho(expenses);
    (users.findById as ReturnType<typeof vi.fn>).mockResolvedValue(other);
    (mail.sendExpenseAddedEmail as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('mail down'),
    );

    const result = await service.create(caller, 'group-1', {
      description: 'Dinner',
      amountCents: 100,
      paidByUserId: 'user-a',
      splitType: 'EQUAL',
      spentAt: '2026-12-14T00:00:00.000Z',
      participants: [{ userId: 'user-a' }, { userId: 'user-b' }],
    });

    expect(result.description).toBe('Dinner');
    expect(mail.sendExpenseAddedEmail).toHaveBeenCalled();
  });

  it('creates a PERCENT split storing computed cents and basis points', async () => {
    const { expenses, service } = setup();
    mockCreateEcho(expenses);

    const result = await service.create(caller, 'group-1', {
      description: 'Rent share',
      amountCents: 9000,
      paidByUserId: 'user-a',
      splitType: 'PERCENT',
      spentAt: '2026-12-14T00:00:00.000Z',
      participants: [
        { userId: 'user-a', percentageBps: 6000 },
        { userId: 'user-b', percentageBps: 3000 },
        { userId: 'user-c', percentageBps: 1000 },
      ],
    });

    expect(expenses.insertSplits).toHaveBeenCalledWith(
      'expense-1',
      [
        { userId: 'user-a', position: 0, amountCents: 5400, percentageBps: 6000 },
        { userId: 'user-b', position: 1, amountCents: 2700, percentageBps: 3000 },
        { userId: 'user-c', position: 2, amountCents: 900, percentageBps: 1000 },
      ],
      expect.anything(),
    );
    expect(result.splitType).toBe('PERCENT');
    expect(result.splits.map((s) => s.percentageBps)).toEqual([6000, 3000, 1000]);
  });

  it('rejects a PERCENT split whose shares do not sum to 100% with 400', async () => {
    const { expenses, service } = setup();
    mockCreateEcho(expenses);

    await expect(
      service.create(caller, 'group-1', {
        description: 'Bad percent',
        amountCents: 1000,
        paidByUserId: 'user-a',
        splitType: 'PERCENT',
        spentAt: '2026-12-14T00:00:00.000Z',
        participants: [
          { userId: 'user-a', percentageBps: 6000 },
          { userId: 'user-b', percentageBps: 3000 },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(expenses.create).not.toHaveBeenCalled();
  });

  it('rejects a PERCENT split with a zero share with 400', async () => {
    const { expenses, service } = setup();
    mockCreateEcho(expenses);

    await expect(
      service.create(caller, 'group-1', {
        description: 'Zero percent',
        amountCents: 1000,
        paidByUserId: 'user-a',
        splitType: 'PERCENT',
        spentAt: '2026-12-14T00:00:00.000Z',
        participants: [
          { userId: 'user-a', percentageBps: 0 },
          { userId: 'user-b', percentageBps: 10000 },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(expenses.create).not.toHaveBeenCalled();
  });
});

describe('ExpensesService.update', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function existingSetup() {
    const ctx = setup();
    (ctx.expenses.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      expenseRecord({ createdByUserId: 'user-a', amountCents: 1000 }),
    );
    (ctx.expenses.listSplits as ReturnType<typeof vi.fn>).mockResolvedValue([
      splitRecord('user-a', 0, 500),
      splitRecord('user-b', 1, 500),
    ]);
    return ctx;
  }

  function mockUpdateEcho(expenses: ExpensesRepository) {
    (expenses.update as ReturnType<typeof vi.fn>).mockImplementation(
      async (
        _id: string,
        input: {
          description: string;
          amountCents: number;
          splitType: 'EQUAL' | 'EXACT' | 'PERCENT';
          categoryId: string;
          paidByUserId: string;
          spentAt: Date;
        },
      ) =>
        expenseRecord({
          description: input.description,
          amountCents: input.amountCents,
          splitType: input.splitType,
          categoryId: input.categoryId,
          paidByUserId: input.paidByUserId,
          spentAt: input.spentAt,
          version: 2,
        }),
    );
  }

  function percentSetup() {
    const ctx = existingSetup();
    (ctx.expenses.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      expenseRecord({
        createdByUserId: 'user-a',
        amountCents: 1000,
        splitType: 'PERCENT',
      }),
    );
    (ctx.expenses.listSplits as ReturnType<typeof vi.fn>).mockResolvedValue([
      splitRecord('user-a', 0, 600, 6000),
      splitRecord('user-b', 1, 400, 4000),
    ]);
    mockUpdateEcho(ctx.expenses);
    return ctx;
  }

  it('rejects a patch by a non-creator with 403', async () => {
    const { service } = existingSetup();

    await expect(
      service.update(other, 'expense-1', { description: 'Hijack' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects a patch to a locked expense with 409', async () => {
    const { expenses, service } = existingSetup();
    (expenses.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      expenseRecord({ lockedAt: new Date() }),
    );

    await expect(
      service.update(caller, 'expense-1', { description: 'Too late' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects a patch whose effective spentAt is on/before the latest settlement with 400', async () => {
    const { settlements, service } = existingSetup();
    (settlements.latestSettlementAt as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Date('2026-12-15T00:00:00.000Z'),
    );

    await expect(
      service.update(caller, 'expense-1', { description: 'Backdated edit' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reports a locked expense (409) before the backdating guard (400)', async () => {
    const { expenses, settlements, service } = existingSetup();
    (expenses.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      expenseRecord({ lockedAt: new Date() }),
    );
    (settlements.latestSettlementAt as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Date('2026-12-15T00:00:00.000Z'),
    );

    await expect(
      service.update(caller, 'expense-1', { description: 'Too late' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects a stale version with 409', async () => {
    const { service } = existingSetup();

    await expect(
      service.update(caller, 'expense-1', { version: 99, description: 'Stale' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('updates by the creator, bumps the version, replaces splits and records before/after', async () => {
    const { expenses, activity, service } = existingSetup();
    (expenses.update as ReturnType<typeof vi.fn>).mockImplementation(
      async (
        _id: string,
        input: {
          description: string;
          amountCents: number;
          splitType: 'EQUAL' | 'EXACT' | 'PERCENT';
          categoryId: string;
          paidByUserId: string;
          spentAt: Date;
        },
      ) =>
        expenseRecord({
          description: input.description,
          amountCents: input.amountCents,
          splitType: input.splitType,
          categoryId: input.categoryId,
          paidByUserId: input.paidByUserId,
          spentAt: input.spentAt,
          version: 2,
        }),
    );

    const result = await service.update(caller, 'expense-1', {
      version: 1,
      description: 'Bigger dinner',
      amountCents: 1100,
    });

    expect(result.version).toBe(2);
    expect(result.description).toBe('Bigger dinner');
    // EQUAL recomputed over the existing participants.
    expect(result.splits).toEqual([
      { userId: 'user-a', position: 0, amountCents: 550, percentageBps: null },
      { userId: 'user-b', position: 1, amountCents: 550, percentageBps: null },
    ]);
    expect(expenses.replaceSplits).toHaveBeenCalled();
    expect(activity.record).toHaveBeenCalledWith(expect.anything(), {
      actorUserId: 'user-a',
      action: 'EXPENSE_UPDATED',
      groupId: 'group-1',
      metadata: expect.objectContaining({
        expenseId: 'expense-1',
        before: expect.objectContaining({ amountCents: 1000 }),
        after: expect.objectContaining({ amountCents: 1100, version: 2 }),
      }),
    });
  });

  it('recomputes a PERCENT expense from stored basis points on an amount-only edit', async () => {
    const { service } = percentSetup();

    const result = await service.update(caller, 'expense-1', {
      amountCents: 2000,
    });

    expect(result.splits).toEqual([
      { userId: 'user-a', position: 0, amountCents: 1200, percentageBps: 6000 },
      { userId: 'user-b', position: 1, amountCents: 800, percentageBps: 4000 },
    ]);
  });

  it('applies new participants to a PERCENT expense on edit', async () => {
    const { service } = percentSetup();

    const result = await service.update(caller, 'expense-1', {
      participants: [
        { userId: 'user-a', percentageBps: 2500 },
        { userId: 'user-b', percentageBps: 7500 },
      ],
    });

    expect(result.splits).toEqual([
      { userId: 'user-a', position: 0, amountCents: 250, percentageBps: 2500 },
      { userId: 'user-b', position: 1, amountCents: 750, percentageBps: 7500 },
    ]);
  });

  it('rejects a PERCENT edit whose shares do not sum to 100% with 400', async () => {
    const { expenses, service } = percentSetup();

    await expect(
      service.update(caller, 'expense-1', {
        participants: [
          { userId: 'user-a', percentageBps: 5000 },
          { userId: 'user-b', percentageBps: 4000 },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(expenses.update).not.toHaveBeenCalled();
  });

  it('switches an EQUAL expense to PERCENT and back to EXACT on edit', async () => {
    const { expenses, service } = existingSetup();
    mockUpdateEcho(expenses);

    const percentResult = await service.update(caller, 'expense-1', {
      splitType: 'PERCENT',
      participants: [
        { userId: 'user-a', percentageBps: 7000 },
        { userId: 'user-b', percentageBps: 3000 },
      ],
    });
    expect(percentResult.splitType).toBe('PERCENT');
    expect(percentResult.splits).toEqual([
      { userId: 'user-a', position: 0, amountCents: 700, percentageBps: 7000 },
      { userId: 'user-b', position: 1, amountCents: 300, percentageBps: 3000 },
    ]);

    const exactResult = await service.update(caller, 'expense-1', {
      splitType: 'EXACT',
      participants: [
        { userId: 'user-a', amountCents: 400 },
        { userId: 'user-b', amountCents: 600 },
      ],
    });
    expect(exactResult.splitType).toBe('EXACT');
    expect(exactResult.splits).toEqual([
      { userId: 'user-a', position: 0, amountCents: 400, percentageBps: null },
      { userId: 'user-b', position: 1, amountCents: 600, percentageBps: null },
    ]);
  });
});

describe('ExpensesService.remove', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('soft-deletes by the creator and records EXPENSE_DELETED with a snapshot', async () => {
    const { expenses, activity, service } = setup();
    (expenses.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      expenseRecord({ createdByUserId: 'user-a' }),
    );
    (expenses.listSplits as ReturnType<typeof vi.fn>).mockResolvedValue([
      splitRecord('user-a', 0, 51),
      splitRecord('user-b', 1, 50),
    ]);
    (expenses.softDelete as ReturnType<typeof vi.fn>).mockResolvedValue(
      expenseRecord({ deletedAt: new Date() }),
    );

    await service.remove(caller, 'expense-1');

    expect(expenses.softDelete).toHaveBeenCalledWith('expense-1', expect.anything());
    expect(activity.record).toHaveBeenCalledWith(expect.anything(), {
      actorUserId: 'user-a',
      action: 'EXPENSE_DELETED',
      groupId: 'group-1',
      metadata: expect.objectContaining({
        expenseId: 'expense-1',
        snapshot: expect.objectContaining({ id: 'expense-1', amountCents: 101 }),
      }),
    });
  });

  it('rejects deleting an already-deleted expense with 409', async () => {
    const { expenses, service } = setup();
    (expenses.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      expenseRecord({ deletedAt: new Date() }),
    );

    await expect(service.remove(caller, 'expense-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(expenses.softDelete).not.toHaveBeenCalled();
  });
});
