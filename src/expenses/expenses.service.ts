import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { Knex } from 'knex';
import { ActivityService } from '../activity/activity.service.js';
import { AuthMailService } from '../mail/auth-mail.service.js';
import type { UserProfile } from '../auth/dto.js';
import { UsersRepository } from '../auth/users.repository.js';
import { CategoriesRepository } from '../categories/categories.repository.js';
import { KNEX } from '../database/database.tokens.js';
import type { ExpenseSplitType, GroupRow } from '../database/rows.js';
import { GroupsRepository } from '../groups/groups.repository.js';
import { SettlementsRepository } from '../settlements/settlements.repository.js';
import {
  ExpensesRepository,
  type ExpenseRecord,
  type ExpenseSplitRecord,
  type SplitInput,
} from './expenses.repository.js';
import {
  computeEqualSplits,
  computeExactSplits,
  computePercentSplits,
  validateTotalAmountCents,
} from './split.js';

export interface ExpenseParticipantRequest {
  userId: string;
  amountCents?: number;
  percentageBps?: number;
}

export interface CreateExpenseRequest {
  description?: string;
  amountCents?: number;
  categoryId?: string | null;
  paidByUserId?: string;
  splitType?: string;
  spentAt?: string;
  participants?: ExpenseParticipantRequest[];
}

export interface UpdateExpenseRequest {
  version?: number;
  description?: string;
  amountCents?: number;
  categoryId?: string | null;
  paidByUserId?: string;
  splitType?: string;
  spentAt?: string;
  participants?: ExpenseParticipantRequest[];
}

export interface ExpenseSplitView {
  userId: string;
  position: number;
  amountCents: number;
  percentageBps: number | null;
}

export interface ExpenseView {
  id: string;
  groupId: string;
  description: string;
  amountCents: number;
  splitType: ExpenseSplitType;
  categoryId: string;
  paidByUserId: string;
  spentAt: string;
  lockedAt: string | null;
  version: number;
  createdByUserId: string;
  splits: ExpenseSplitView[];
}

function toIso(value: Date | string | null): string | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return date.toISOString();
}

function toView(
  expense: ExpenseRecord,
  splits: ExpenseSplitRecord[] | SplitInput[],
): ExpenseView {
  const sorted = [...splits].sort((a, b) => a.position - b.position);
  return {
    id: expense.id,
    groupId: expense.groupId,
    description: expense.description,
    amountCents: Number(expense.amountCents),
    splitType: expense.splitType,
    categoryId: expense.categoryId,
    paidByUserId: expense.paidByUserId,
    spentAt: toIso(expense.spentAt) as string,
    lockedAt: toIso(expense.lockedAt),
    version: Number(expense.version),
    createdByUserId: expense.createdByUserId,
    splits: sorted.map((split) => ({
      userId: split.userId,
      position: Number(split.position),
      amountCents: Number(split.amountCents),
      percentageBps: split.percentageBps,
    })),
  };
}

@Injectable()
export class ExpensesService {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly groups: GroupsRepository,
    private readonly categories: CategoriesRepository,
    private readonly expenses: ExpensesRepository,
    private readonly activity: ActivityService,
    private readonly settlements: SettlementsRepository,
    private readonly users: UsersRepository,
    private readonly mail: AuthMailService,
  ) {}

  async create(
    caller: UserProfile,
    groupId: string,
    dto: CreateExpenseRequest,
  ): Promise<ExpenseView> {
    const group = await this.groups.findById(groupId);
    if (!group) {
      throw new NotFoundException('Group not found');
    }
    if (!(await this.groups.isActiveMember(groupId, caller.id))) {
      throw new ForbiddenException('You are not a member of this group');
    }

    const body = dto ?? ({} as CreateExpenseRequest);
    const description = this.parseDescription(body.description);
    const amountCents = validateTotalAmountCents(body.amountCents);
    const spentAt = this.parseSpentAt(body.spentAt);
    await this.assertNotBackdated(groupId, spentAt);
    const splitType = this.parseSplitType(body.splitType);
    const participants = this.parseParticipants(body.participants);
    await this.assertParticipantsActive(groupId, participants);
    const paidByUserId = this.parseUserId(body.paidByUserId, 'paidByUserId');
    await this.assertPayerActive(groupId, paidByUserId);
    const categoryId = await this.resolveCategoryOnCreate(body.categoryId);

    const splitAmounts =
      splitType === 'EQUAL'
        ? computeEqualSplits(
            amountCents,
            participants.map((p) => p.userId),
          )
        : splitType === 'PERCENT'
          ? computePercentSplits(
              amountCents,
              participants.map((p) => ({
                userId: p.userId,
                percentageBps: p.percentageBps as number,
              })),
            )
          : computeExactSplits(
              amountCents,
              participants.map((p) => ({
                userId: p.userId,
                amountCents: p.amountCents as number,
              })),
            );
    const splits: SplitInput[] = participants.map((p, index) => ({
      userId: p.userId,
      position: index,
      amountCents: splitAmounts[index],
      percentageBps:
        splitType === 'PERCENT' ? (p.percentageBps as number) : null,
    }));

    const result = await this.knex.transaction(async (tx) => {
      const expense = await this.expenses.create(
        {
          groupId,
          description,
          amountCents,
          splitType,
          categoryId,
          paidByUserId,
          spentAt,
          createdByUserId: caller.id,
        },
        tx,
      );
      await this.expenses.insertSplits(expense.id, splits, tx);
      const view = toView(expense, splits);
      await this.activity.record(tx, {
        actorUserId: caller.id,
        action: 'EXPENSE_CREATED',
        groupId,
        metadata: { expenseId: expense.id, snapshot: view },
      });
      return view;
    });

    // Notify each split participant except the payer after the transaction commits.
    for (const split of splits) {
      if (split.userId === paidByUserId) {
        continue;
      }
      try {
        const participant = await this.users.findById(split.userId);
        if (participant) {
          await this.mail.sendExpenseAddedEmail(
            participant.email,
            description,
            split.amountCents,
            group.name,
            caller.name,
            groupId,
          );
        }
      } catch {
        // Mail failures for one recipient must not prevent notifying others
        // or fail expense creation.
      }
    }

    return result;
  }

  async list(caller: UserProfile, groupId: string): Promise<ExpenseView[]> {
    const group = await this.groups.findById(groupId);
    if (!group) {
      throw new NotFoundException('Group not found');
    }
    await this.assertCanView(group, caller);

    const rows = await this.expenses.listByGroup(groupId);
    return Promise.all(
      rows.map(async (row) => {
        const splits = await this.expenses.listSplits(row.id);
        return toView(row, splits);
      }),
    );
  }

  async update(
    caller: UserProfile,
    expenseId: string,
    dto: UpdateExpenseRequest,
  ): Promise<ExpenseView> {
    const expense = await this.expenses.findById(expenseId);
    if (!expense || expense.deletedAt) {
      throw new NotFoundException('Expense not found');
    }
    if (expense.createdByUserId !== caller.id) {
      throw new ForbiddenException('Only the expense creator can edit it');
    }
    if (expense.lockedAt) {
      throw new ConflictException('Expense is locked');
    }

    const body = dto ?? ({} as UpdateExpenseRequest);
    if (body.version !== undefined && body.version !== expense.version) {
      throw new ConflictException('Expense version conflict');
    }

    const description =
      body.description !== undefined
        ? this.parseDescription(body.description)
        : expense.description;
    const amountCents =
      body.amountCents !== undefined
        ? validateTotalAmountCents(body.amountCents)
        : Number(expense.amountCents);
    const spentAt =
      body.spentAt !== undefined ? this.parseSpentAt(body.spentAt) : expense.spentAt;
    await this.assertNotBackdated(expense.groupId, spentAt);
    const splitType =
      body.splitType !== undefined
        ? this.parseSplitType(body.splitType)
        : expense.splitType;
    const paidByUserId =
      body.paidByUserId !== undefined
        ? this.parseUserId(body.paidByUserId, 'paidByUserId')
        : expense.paidByUserId;

    const existingSplits = await this.expenses.listSplits(expense.id);
    const before = toView(expense, existingSplits);

    const hasParticipants = body.participants !== undefined;
    const participants = hasParticipants
      ? this.parseParticipants(body.participants)
      : existingSplits.map((split) => ({
          userId: split.userId,
          amountCents: Number(split.amountCents),
          percentageBps: split.percentageBps ?? undefined,
        }));

    await this.assertParticipantsActive(
      expense.groupId,
      participants.map((p) => ({ userId: p.userId })),
    );
    await this.assertPayerActive(expense.groupId, paidByUserId);

    const categoryId =
      body.categoryId !== undefined
        ? await this.resolveCategoryOnCreate(body.categoryId)
        : expense.categoryId;

    const splitChanged =
      hasParticipants ||
      amountCents !== Number(expense.amountCents) ||
      splitType !== expense.splitType;

    let splits: SplitInput[];
    if (!splitChanged) {
      splits = existingSplits.map((split) => ({
        userId: split.userId,
        position: Number(split.position),
        amountCents: Number(split.amountCents),
        percentageBps: split.percentageBps,
      }));
    } else if (splitType === 'EQUAL') {
      const amounts = computeEqualSplits(
        amountCents,
        participants.map((p) => p.userId),
      );
      splits = participants.map((p, index) => ({
        userId: p.userId,
        position: index,
        amountCents: amounts[index],
        percentageBps: null,
      }));
    } else if (splitType === 'PERCENT') {
      const amounts = computePercentSplits(
        amountCents,
        participants.map((p) => ({
          userId: p.userId,
          percentageBps: p.percentageBps as number,
        })),
      );
      splits = participants.map((p, index) => ({
        userId: p.userId,
        position: index,
        amountCents: amounts[index],
        percentageBps: p.percentageBps as number,
      }));
    } else {
      const amounts = computeExactSplits(
        amountCents,
        participants.map((p) => ({
          userId: p.userId,
          amountCents: p.amountCents as number,
        })),
      );
      splits = participants.map((p, index) => ({
        userId: p.userId,
        position: index,
        amountCents: amounts[index],
        percentageBps: null,
      }));
    }

    return this.knex.transaction(async (tx) => {
      const updated = await this.expenses.update(
        expense.id,
        {
          description,
          amountCents,
          splitType,
          categoryId,
          paidByUserId,
          spentAt,
        },
        tx,
      );
      await this.expenses.replaceSplits(expense.id, splits, tx);
      const after = toView(updated, splits);
      await this.activity.record(tx, {
        actorUserId: caller.id,
        action: 'EXPENSE_UPDATED',
        groupId: expense.groupId,
        metadata: { expenseId: expense.id, before, after },
      });
      return after;
    });
  }

  async remove(caller: UserProfile, expenseId: string): Promise<void> {
    const expense = await this.expenses.findById(expenseId);
    if (!expense) {
      throw new NotFoundException('Expense not found');
    }
    if (expense.createdByUserId !== caller.id) {
      throw new ForbiddenException('Only the expense creator can delete it');
    }
    if (expense.deletedAt || expense.lockedAt) {
      throw new ConflictException('Expense cannot be deleted');
    }

    const splits = await this.expenses.listSplits(expense.id);
    const before = toView(expense, splits);

    await this.knex.transaction(async (tx) => {
      await this.expenses.softDelete(expense.id, tx);
      await this.activity.record(tx, {
        actorUserId: caller.id,
        action: 'EXPENSE_DELETED',
        groupId: expense.groupId,
        metadata: { expenseId: expense.id, before, snapshot: before },
      });
    });
  }

  private async assertNotBackdated(
    groupId: string,
    spentAt: Date,
  ): Promise<void> {
    if (!this.settlements?.latestSettlementAt) return;
    const latest = await this.settlements.latestSettlementAt(groupId);
    if (latest && new Date(spentAt).getTime() <= new Date(latest).getTime()) {
      throw new BadRequestException(
        'Expenses on or before the latest settlement date cannot be created or edited',
      );
    }
  }

  private async assertCanView(
    group: GroupRow,
    caller: UserProfile,
  ): Promise<void> {
    const isActive = await this.groups.isActiveMember(group.id, caller.id);
    if (!isActive) {
      const membership = await this.groups.findMembership(group.id, caller.id);
      if (!(group.archived_at && membership)) {
        throw new ForbiddenException('You are not a member of this group');
      }
    }
  }

  private parseDescription(value: unknown): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new BadRequestException('description is required');
    }
    return value.trim();
  }

  private parseUserId(value: unknown, field: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new BadRequestException(`${field} is required`);
    }
    return value.trim();
  }

  private parseSpentAt(value: unknown): Date {
    if (
      typeof value !== 'string' &&
      !(value instanceof Date) &&
      typeof value !== 'number'
    ) {
      throw new BadRequestException('spentAt must be a valid date');
    }
    if (typeof value === 'string' && value.trim().length === 0) {
      throw new BadRequestException('spentAt must be a valid date');
    }
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('spentAt must be a valid date');
    }
    return date;
  }

  private parseSplitType(value: unknown): ExpenseSplitType {
    if (value === 'EQUAL' || value === 'EXACT' || value === 'PERCENT') {
      return value;
    }
    throw new BadRequestException(
      "splitType must be 'EQUAL', 'EXACT', or 'PERCENT'",
    );
  }

  private parseParticipants(
    value: unknown,
  ): Array<{ userId: string; amountCents?: number; percentageBps?: number }> {
    if (!Array.isArray(value) || value.length === 0) {
      throw new BadRequestException('participants must be a non-empty array');
    }
    const seen = new Set<string>();
    return value.map((raw) => {
      const participant = raw as {
        userId?: unknown;
        amountCents?: unknown;
        percentageBps?: unknown;
      } | null;
      const userId =
        typeof participant?.userId === 'string' ? participant.userId.trim() : '';
      if (!userId) {
        throw new BadRequestException('participant userId is required');
      }
      if (seen.has(userId)) {
        throw new BadRequestException('participant userIds must be unique');
      }
      seen.add(userId);
      return {
        userId,
        amountCents: participant?.amountCents as number | undefined,
        percentageBps: participant?.percentageBps as number | undefined,
      };
    });
  }

  private async assertParticipantsActive(
    groupId: string,
    participants: Array<{ userId: string }>,
  ): Promise<void> {
    for (const participant of participants) {
      if (!(await this.groups.isActiveMember(groupId, participant.userId))) {
        throw new BadRequestException('every participant must be an active group member');
      }
    }
  }

  private async assertPayerActive(
    groupId: string,
    paidByUserId: string,
  ): Promise<void> {
    if (!(await this.groups.isActiveMember(groupId, paidByUserId))) {
      throw new BadRequestException('payer must be an active group member');
    }
  }

  private async resolveCategoryOnCreate(
    categoryId: string | null | undefined,
  ): Promise<string> {
    if (typeof categoryId === 'string' && categoryId.trim().length > 0) {
      const trimmed = categoryId.trim();
      const category = await this.categories.findById(trimmed);
      if (!category) {
        throw new BadRequestException('Unknown category');
      }
      return category.id;
    }
    // null / undefined / empty means "use the fallback" on create.
    const fallback = await this.categories.findFallback();
    if (!fallback) {
      throw new InternalServerErrorException('Fallback category is not seeded');
    }
    return fallback.id;
  }
}
