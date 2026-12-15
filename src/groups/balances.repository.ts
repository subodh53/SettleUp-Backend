import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../database/database.tokens.js';

export interface NetBalanceRow {
  user_id: string;
  name: string | null;
  email: string;
  paid_cents: string | number;
  split_cents: string | number;
  settlement_from_cents: string | number;
  settlement_to_cents: string | number;
}

@Injectable()
export class BalancesRepository {
  constructor(@Inject(KNEX) private readonly knex: Knex) {}

  async netBalances(
    groupId: string,
    tx?: Knex.Transaction,
  ): Promise<NetBalanceRow[]> {
    const result = await (tx ?? this.knex).raw(
      `
      SELECT
        gm.user_id AS user_id,
        users.name AS name,
        users.email AS email,
        COALESCE(paid.total, 0)::bigint AS paid_cents,
        COALESCE(split.total, 0)::bigint AS split_cents,
        COALESCE(sfrom.total, 0)::bigint AS settlement_from_cents,
        COALESCE(sto.total, 0)::bigint AS settlement_to_cents
      FROM group_members gm
      JOIN users ON users.id = gm.user_id
      LEFT JOIN (
        SELECT paid_by_user_id AS user_id, SUM(amount_cents)::bigint AS total
        FROM expenses
        WHERE group_id = ? AND deleted_at IS NULL
        GROUP BY paid_by_user_id
      ) paid ON paid.user_id = gm.user_id
      LEFT JOIN (
        SELECT es.user_id AS user_id, SUM(es.amount_cents)::bigint AS total
        FROM expense_splits es
        JOIN expenses e ON e.id = es.expense_id
        WHERE e.group_id = ? AND e.deleted_at IS NULL
        GROUP BY es.user_id
      ) split ON split.user_id = gm.user_id
      LEFT JOIN (
        SELECT s.from_user_id AS user_id, SUM(s.amount_cents)::bigint AS total
        FROM settlements s
        JOIN settlement_batches sb ON sb.id = s.batch_id
        WHERE sb.group_id = ?
        GROUP BY s.from_user_id
      ) sfrom ON sfrom.user_id = gm.user_id
      LEFT JOIN (
        SELECT s.to_user_id AS user_id, SUM(s.amount_cents)::bigint AS total
        FROM settlements s
        JOIN settlement_batches sb ON sb.id = s.batch_id
        WHERE sb.group_id = ?
        GROUP BY s.to_user_id
      ) sto ON sto.user_id = gm.user_id
      WHERE gm.group_id = ?
      ORDER BY gm.joined_at ASC
      `,
      [groupId, groupId, groupId, groupId, groupId],
    );
    return result.rows as NetBalanceRow[];
  }
}
