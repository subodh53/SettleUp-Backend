import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyticsRepository } from './analytics.repository.js';
import { AnalyticsService } from './analytics.service.js';

function setup() {
  const repository = {
    consumedSpend: vi.fn(),
  } as unknown as AnalyticsRepository;
  const service = new AnalyticsService(repository);
  return { repository, service };
}

describe('AnalyticsService.getMine', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('defaults to category grouping and sums the total from buckets', async () => {
    const { repository, service } = setup();
    (repository.consumedSpend as ReturnType<typeof vi.fn>).mockResolvedValue([
      { key: 'food', label: 'Food', amountCents: 1500 },
      { key: 'other', label: 'Other', amountCents: 500 },
    ]);

    const result = await service.getMine('user-1', {});

    expect(repository.consumedSpend).toHaveBeenCalledWith('user-1', {
      from: undefined,
      to: undefined,
      groupBy: 'category',
    });
    expect(result).toEqual({
      totalCents: 2000,
      buckets: [
        { key: 'food', label: 'Food', amountCents: 1500 },
        { key: 'other', label: 'Other', amountCents: 500 },
      ],
    });
  });

  it('parses from/to dates and passes month grouping through', async () => {
    const { repository, service } = setup();
    (repository.consumedSpend as ReturnType<typeof vi.fn>).mockResolvedValue([
      { key: '2026-11', label: '2026-11', amountCents: 1000 },
      { key: '2026-12', label: '2026-12', amountCents: 250 },
    ]);

    const result = await service.getMine('user-1', {
      from: '2026-11-01T00:00:00.000Z',
      to: '2026-12-31T23:59:59.999Z',
      groupBy: 'month',
    });

    expect(repository.consumedSpend).toHaveBeenCalledWith('user-1', {
      from: new Date('2026-11-01T00:00:00.000Z'),
      to: new Date('2026-12-31T23:59:59.999Z'),
      groupBy: 'month',
    });
    expect(result.totalCents).toBe(1250);
    expect(result.buckets).toHaveLength(2);
  });

  it('returns a zero total for no buckets', async () => {
    const { repository, service } = setup();
    (repository.consumedSpend as ReturnType<typeof vi.fn>).mockResolvedValue([]);

    const result = await service.getMine('user-1', { groupBy: 'category' });

    expect(result).toEqual({ totalCents: 0, buckets: [] });
  });

  it('rejects an invalid groupBy with BadRequestException', async () => {
    const { repository, service } = setup();

    await expect(
      service.getMine('user-1', { groupBy: 'week' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.consumedSpend).not.toHaveBeenCalled();
  });

  it('rejects invalid from and to dates with BadRequestException', async () => {
    const { repository, service } = setup();

    await expect(
      service.getMine('user-1', { from: 'not-a-date' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.getMine('user-1', { to: 'not-a-date' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.consumedSpend).not.toHaveBeenCalled();
  });

  it('rejects a from date after the to date with BadRequestException', async () => {
    const { repository, service } = setup();

    await expect(
      service.getMine('user-1', {
        from: '2026-12-02T00:00:00.000Z',
        to: '2026-12-01T00:00:00.000Z',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.consumedSpend).not.toHaveBeenCalled();
  });
});
