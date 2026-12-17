import type { Knex } from 'knex';
import { describe, expect, it, vi } from 'vitest';
import { AnalyticsRepository } from './analytics.repository.js';

type Row = Record<string, unknown>;

class FakeBuilder {
  readonly calls: Array<[string, ...unknown[]]> = [];

  constructor(private readonly rows: Row[]) {}

  private record(method: string, args: unknown[]): this {
    this.calls.push([method, ...args]);
    return this;
  }

  join(...args: unknown[]): this {
    return this.record('join', args);
  }

  where(...args: unknown[]): this {
    return this.record('where', args);
  }

  whereNull(...args: unknown[]): this {
    return this.record('whereNull', args);
  }

  select(...args: unknown[]): this {
    return this.record('select', args);
  }

  groupBy(...args: unknown[]): this {
    return this.record('groupBy', args);
  }

  groupByRaw(...args: unknown[]): this {
    return this.record('groupByRaw', args);
  }

  orderByRaw(...args: unknown[]): this {
    return this.record('orderByRaw', args);
  }

  // oxlint-disable-next-line unicorn/no-thenable -- fake Knex builder must be awaitable
  then<TResult1 = Row[], TResult2 = never>(
    onFulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
    onRejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.rows).then(onFulfilled, onRejected);
  }
}

function setup(rows: Row[]) {
  const builder = new FakeBuilder(rows);
  const knexFn = Object.assign(vi.fn(() => builder), {
    raw: vi.fn((...args: unknown[]) => ({ sql: args[0] })),
  });
  const repository = new AnalyticsRepository(knexFn as unknown as Knex);
  return { builder, repository };
}

describe('AnalyticsRepository.consumedSpend', () => {
  it('joins groups and filters by currency in the query (category grouping)', async () => {
    const { builder, repository } = setup([
      { key: 'food', label: 'Food', amount_cents: '1500' },
    ]);

    const buckets = await repository.consumedSpend('user-1', {
      groupBy: 'category',
      currency: 'USD',
    });

    expect(builder.calls).toContainEqual([
      'join',
      'groups',
      'groups.id',
      'expenses.group_id',
    ]);
    expect(builder.calls).toContainEqual(['where', 'groups.currency', 'USD']);
    expect(buckets).toEqual([{ key: 'food', label: 'Food', amountCents: 1500 }]);
  });

  it('joins groups and filters by currency in the query (month grouping)', async () => {
    const { builder, repository } = setup([
      { key: '2026-12', label: '2026-12', amount_cents: '250' },
    ]);

    await repository.consumedSpend('user-1', { groupBy: 'month', currency: 'GBP' });

    expect(builder.calls).toContainEqual([
      'join',
      'groups',
      'groups.id',
      'expenses.group_id',
    ]);
    expect(builder.calls).toContainEqual(['where', 'groups.currency', 'GBP']);
  });

  it('returns no buckets when the currency has no spending', async () => {
    const { builder, repository } = setup([]);

    const buckets = await repository.consumedSpend('user-1', {
      groupBy: 'category',
      currency: 'CHF',
    });

    expect(builder.calls).toContainEqual(['where', 'groups.currency', 'CHF']);
    expect(buckets).toEqual([]);
  });
});
