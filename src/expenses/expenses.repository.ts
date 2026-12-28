import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../database/database.tokens.js';
import type {
  ExpenseRow,
  ExpenseSplitRow,
  ExpenseSplitType,
} from '../database/rows.js';

export interface ExpenseRecord {
  id: string;
  groupId: string;
  description: string;
  amountCents: number;
  splitType: ExpenseSplitType;
  categoryId: string;
  paidByUserId: string;
  spentAt: Date;
  lockedAt: Date | null;
  version: number;
  createdByUserId: string;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ExpenseSplitRecord {
  expenseId: string;
  userId: string;
  position: number;
  amountCents: number;
  percentageBps: number | null;
}

export interface CreateExpenseInput {
  groupId: string;
  description: string;
  amountCents: number;
  splitType: ExpenseSplitType;
  categoryId: string;
  paidByUserId: string;
  spentAt: Date;
  createdByUserId: string;
}

export interface UpdateExpenseInput {
  description: string;
  amountCents: number;
  splitType: ExpenseSplitType;
  categoryId: string;
  paidByUserId: string;
  spentAt: Date;
}

export interface SplitInput {
  userId: string;
  position: number;
  amountCents: number;
  percentageBps: number | null;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function toExpenseRecord(row: ExpenseRow): ExpenseRecord {
  return {
    id: row.id,
    groupId: row.group_id,
    description: row.description,
    amountCents: Number(row.amount_cents),
    splitType: row.split_type,
    categoryId: row.category_id,
    paidByUserId: row.paid_by_user_id,
    spentAt: toDate(row.spent_at),
    lockedAt: row.locked_at ? toDate(row.locked_at) : null,
    version: Number(row.version),
    createdByUserId: row.created_by_user_id,
    deletedAt: row.deleted_at ? toDate(row.deleted_at) : null,
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
  };
}

function toSplitRecord(row: ExpenseSplitRow): ExpenseSplitRecord {
  return {
    expenseId: row.expense_id,
    userId: row.user_id,
    position: Number(row.position),
    amountCents: Number(row.amount_cents),
    percentageBps: row.percentage_bps === null ? null : Number(row.percentage_bps),
  };
}

@Injectable()
export class ExpensesRepository {
  constructor(@Inject(KNEX) private readonly knex: Knex) {}

  async create(input: CreateExpenseInput, tx: Knex.Transaction): Promise<ExpenseRecord> {
    const [row] = await tx<ExpenseRow>('expenses')
      .insert({
        group_id: input.groupId,
        description: input.description,
        amount_cents: String(input.amountCents),
        split_type: input.splitType,
        category_id: input.categoryId,
        paid_by_user_id: input.paidByUserId,
        spent_at: input.spentAt,
        created_by_user_id: input.createdByUserId,
      })
      .returning('*');
    return toExpenseRecord(row);
  }

  async insertSplits(
    expenseId: string,
    splits: SplitInput[],
    tx: Knex.Transaction,
  ): Promise<ExpenseSplitRecord[]> {
    if (splits.length === 0) return [];
    const rows = await tx<ExpenseSplitRow>('expense_splits')
      .insert(
        splits.map((split) => ({
          expense_id: expenseId,
          user_id: split.userId,
          position: split.position,
          amount_cents: String(split.amountCents),
          percentage_bps: split.percentageBps,
        })),
      )
      .returning('*');
    return rows.map(toSplitRecord);
  }

  async findById(
    id: string,
    tx?: Knex.Transaction,
  ): Promise<ExpenseRecord | undefined> {
    const row = await this.db(tx)<ExpenseRow>('expenses').where({ id }).first();
    return row ? toExpenseRecord(row) : undefined;
  }

  async listByGroup(groupId: string): Promise<ExpenseRecord[]> {
    const rows = await this.knex<ExpenseRow>('expenses')
      .where({ group_id: groupId })
      .whereNull('deleted_at')
      .orderBy('spent_at', 'desc')
      .orderBy('created_at', 'desc');
    return rows.map(toExpenseRecord);
  }

  async listSplits(
    expenseId: string,
    tx?: Knex.Transaction,
  ): Promise<ExpenseSplitRecord[]> {
    const rows = await this.db(tx)<ExpenseSplitRow>('expense_splits')
      .where({ expense_id: expenseId })
      .orderBy('position', 'asc');
    return rows.map(toSplitRecord);
  }

  async update(
    id: string,
    input: UpdateExpenseInput,
    tx: Knex.Transaction,
  ): Promise<ExpenseRecord> {
    const [row] = await tx<ExpenseRow>('expenses')
      .where({ id })
      .update({
        description: input.description,
        amount_cents: String(input.amountCents),
        split_type: input.splitType,
        category_id: input.categoryId,
        paid_by_user_id: input.paidByUserId,
        spent_at: input.spentAt,
        version: this.knex.raw('version + 1'),
        updated_at: this.knex.fn.now(),
      })
      .returning('*');
    return toExpenseRecord(row);
  }

  async replaceSplits(
    expenseId: string,
    splits: SplitInput[],
    tx: Knex.Transaction,
  ): Promise<ExpenseSplitRecord[]> {
    await tx('expense_splits').where({ expense_id: expenseId }).delete();
    return this.insertSplits(expenseId, splits, tx);
  }

  async softDelete(id: string, tx: Knex.Transaction): Promise<ExpenseRecord> {
    const [row] = await tx<ExpenseRow>('expenses')
      .where({ id })
      .update({ deleted_at: this.knex.fn.now(), updated_at: this.knex.fn.now() })
      .returning('*');
    return toExpenseRecord(row);
  }

  private db(tx?: Knex.Transaction): Knex {
    return tx ?? this.knex;
  }
}
