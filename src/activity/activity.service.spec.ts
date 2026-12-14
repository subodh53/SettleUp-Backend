import { describe, expect, it, vi } from 'vitest';
import type { Knex } from 'knex';
import { ActivityService } from './activity.service.js';
import type { ActivityRepository } from './activity.repository.js';

describe('ActivityService', () => {
  it('writes the event using the caller-supplied transaction', async () => {
    const insert = vi.fn().mockResolvedValue({ id: 'event-1' });
    const repository = { insert } as unknown as ActivityRepository;
    const service = new ActivityService(repository);
    const tx = {} as Knex.Transaction;
    const input = {
      actorUserId: 'user-1',
      action: 'EXPENSE_CREATED',
      groupId: 'group-1',
      metadata: { expenseId: 'expense-1' },
    };

    await service.record(tx, input);

    expect(insert).toHaveBeenCalledWith(tx, input);
  });
});
