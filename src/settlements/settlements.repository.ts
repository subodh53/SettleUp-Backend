import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../database/database.tokens.js';
import type { SettlementBatchRow, SettlementRow } from '../database/rows.js';
import type { Transfer } from './simplify.js';

export interface CreateBatchInput {
  requestId: string;
  groupId: string;
  actorUserId: string;
}

@Injectable()
export class SettlementsRepository {
  constructor(@Inject(KNEX) private readonly knex: Knex) {}

  findBatchByRequestId(
    requestId: string,
    tx?: Knex.Transaction,
  ): Promise<SettlementBatchRow | undefined> {
    return this.db(tx)<SettlementBatchRow>('settlement_batches')
      .where({ request_id: requestId })
      .first();
  }

  async createBatch(
    input: CreateBatchInput,
    tx: Knex.Transaction,
  ): Promise<SettlementBatchRow> {
    const [row] = await tx<SettlementBatchRow>('settlement_batches')
      .insert({
        request_id: input.requestId,
        group_id: input.groupId,
        actor_user_id: input.actorUserId,
      })
      .returning('*');
    return row;
  }

  async listTransfersForBatch(
    batchId: string,
    tx?: Knex.Transaction,
  ): Promise<Transfer[]> {
    const rows = await this.db(tx)<SettlementRow>('settlements')
      .where({ batch_id: batchId })
      .orderBy('created_at', 'asc')
      .orderBy('from_user_id', 'asc')
      .orderBy('to_user_id', 'asc');
    return rows.map((row) => ({
      fromUserId: row.from_user_id,
      toUserId: row.to_user_id,
      amountCents: Number(row.amount_cents),
    }));
  }

  async insertSettlements(
    batchId: string,
    transfers: Transfer[],
    tx: Knex.Transaction,
  ): Promise<void> {
    if (transfers.length === 0) return;
    await tx('settlements').insert(
      transfers.map((transfer) => ({
        batch_id: batchId,
        from_user_id: transfer.fromUserId,
        to_user_id: transfer.toUserId,
        amount_cents: String(transfer.amountCents),
      })),
    );
  }

  async lockGroupRow(groupId: string, tx: Knex.Transaction): Promise<void> {
    await tx.raw('SELECT id FROM groups WHERE id = ? FOR UPDATE', [groupId]);
  }

  async lockExpensesForUser(
    groupId: string,
    userId: string,
    tx: Knex.Transaction,
  ): Promise<number> {
    const result = await tx.raw(
      `UPDATE expenses
       SET locked_at = now(), updated_at = now()
       WHERE group_id = ?
         AND deleted_at IS NULL
         AND locked_at IS NULL
         AND (
           paid_by_user_id = ?
           OR id IN (SELECT expense_id FROM expense_splits WHERE user_id = ?)
         )`,
      [groupId, userId, userId],
    );
    return rowCountOf(result);
  }

  async countLockedExpensesForUser(
    groupId: string,
    userId: string,
    tx?: Knex.Transaction,
  ): Promise<number> {
    const result = await this.db(tx).raw(
      `SELECT COUNT(*)::int AS count
       FROM expenses
       WHERE group_id = ?
         AND deleted_at IS NULL
         AND locked_at IS NOT NULL
         AND (
           paid_by_user_id = ?
           OR id IN (SELECT expense_id FROM expense_splits WHERE user_id = ?)
         )`,
      [groupId, userId, userId],
    );
    const rows = (result as { rows?: Array<{ count: number | string }> }).rows;
    return Number(rows?.[0]?.count ?? 0);
  }

  async latestSettlementAt(
    groupId: string,
    tx?: Knex.Transaction,
  ): Promise<Date | null> {
    const result = await this.db(tx).raw(
      `SELECT MAX(created_at) AS latest FROM settlement_batches WHERE group_id = ?`,
      [groupId],
    );
    const rows = (result as { rows?: Array<{ latest: Date | string | null }> })
      .rows;
    const latest = rows?.[0]?.latest ?? null;
    if (latest === null) return null;
    const date = latest instanceof Date ? latest : new Date(latest);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  private db(tx?: Knex.Transaction): Knex {
    return tx ?? this.knex;
  }
}

function rowCountOf(result: unknown): number {
  if (typeof result === 'number') return result;
  if (result && typeof result === 'object') {
    const rowCount = (result as { rowCount?: unknown }).rowCount;
    if (typeof rowCount === 'number') return rowCount;
  }
  return 0;
}
