import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../database/database.tokens.js';

export type AnalyticsGroupBy = 'category' | 'month';

export interface ConsumedSpendOptions {
  from?: Date;
  to?: Date;
  groupBy: AnalyticsGroupBy;
  currency: string;
}

export interface AnalyticsBucket {
  key: string;
  label: string;
  amountCents: number;
}

interface AnalyticsBucketRow {
  key: string;
  label: string;
  amount_cents: string | number;
}

@Injectable()
export class AnalyticsRepository {
  constructor(@Inject(KNEX) private readonly knex: Knex) {}

  async consumedSpend(
    userId: string,
    options: ConsumedSpendOptions,
  ): Promise<AnalyticsBucket[]> {
    let query = this.knex('expense_splits')
      .join('expenses', 'expenses.id', 'expense_splits.expense_id')
      .join('groups', 'groups.id', 'expenses.group_id')
      .where('expense_splits.user_id', userId)
      .where('groups.currency', options.currency)
      .whereNull('expenses.deleted_at');

    if (options.from) {
      query = query.where('expenses.spent_at', '>=', options.from);
    }
    if (options.to) {
      query = query.where('expenses.spent_at', '<=', options.to);
    }

    let rows: AnalyticsBucketRow[];
    if (options.groupBy === 'month') {
      rows = await query
        .select(
          this.knex.raw(
            `to_char(date_trunc('month', expenses.spent_at AT TIME ZONE 'UTC'), 'YYYY-MM') AS key`,
          ),
        )
        .select(
          this.knex.raw(
            `to_char(date_trunc('month', expenses.spent_at AT TIME ZONE 'UTC'), 'YYYY-MM') AS label`,
          ),
        )
        .select(
          this.knex.raw(
            'COALESCE(SUM(expense_splits.amount_cents), 0) AS amount_cents',
          ),
        )
        .groupByRaw(`date_trunc('month', expenses.spent_at AT TIME ZONE 'UTC')`)
        .orderByRaw(`date_trunc('month', expenses.spent_at AT TIME ZONE 'UTC') ASC`);
    } else {
      rows = await query
        .join('categories', 'categories.id', 'expenses.category_id')
        .select('categories.key as key', 'categories.name as label')
        .select(
          this.knex.raw(
            'COALESCE(SUM(expense_splits.amount_cents), 0) AS amount_cents',
          ),
        )
        .groupBy('categories.id', 'categories.key', 'categories.name')
        .orderByRaw('COALESCE(SUM(expense_splits.amount_cents), 0) DESC');
    }

    return rows.map((row) => ({
      key: row.key,
      label: row.label,
      amountCents: Number(row.amount_cents ?? 0),
    }));
  }
}
