import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserProfile } from '../auth/dto.js';
import type { GroupRow } from '../database/rows.js';
import { BalancesRepository } from './balances.repository.js';
import { BalancesService } from './balances.service.js';
import { GroupsRepository } from './groups.repository.js';

const caller: UserProfile = {
  id: 'user-a',
  email: 'a@example.com',
  name: 'User A',
  status: 'ACTIVE',
  emailVerifiedAt: new Date().toISOString(),
};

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

function setup() {
  const groups = {
    findById: vi.fn(),
    isActiveMember: vi.fn(),
    findMembership: vi.fn(),
  } as unknown as GroupsRepository;
  const balances = {
    netBalances: vi.fn(),
  } as unknown as BalancesRepository;
  const service = new BalancesService(groups, balances);
  return { groups, balances, service };
}

describe('BalancesService.getBalances', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects an outsider with 403 and does not query balances', async () => {
    const { groups, balances, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(false);
    (groups.findMembership as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);

    await expect(service.getBalances(caller, 'group-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(balances.netBalances).not.toHaveBeenCalled();
  });

  it('throws 404 when the group does not exist', async () => {
    const { groups, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);

    await expect(service.getBalances(caller, 'missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('maps rows with paid - split + settlementFrom - settlementTo, parsing string cents to numbers', async () => {
    const { groups, balances, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(true);
    (balances.netBalances as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        user_id: 'user-a',
        name: 'User A',
        email: 'a@example.com',
        paid_cents: '10000',
        split_cents: '4000',
        settlement_from_cents: '1000',
        settlement_to_cents: '2000',
      },
      {
        user_id: 'user-b',
        name: 'User B',
        email: 'b@example.com',
        paid_cents: '3000',
        split_cents: '8000',
        settlement_from_cents: 0,
        settlement_to_cents: '0',
      },
    ]);

    const result = await service.getBalances(caller, 'group-1');

    expect(balances.netBalances).toHaveBeenCalledWith('group-1');
    expect(result).toEqual([
      { userId: 'user-a', name: 'User A', email: 'a@example.com', netCents: 5000 },
      { userId: 'user-b', name: 'User B', email: 'b@example.com', netCents: -5000 },
    ]);
    expect(typeof result[0].netCents).toBe('number');
  });

  it('allows a former member when the group is archived', async () => {
    const { groups, balances, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(
      groupRow({ archived_at: new Date() }),
    );
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(false);
    (groups.findMembership as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'membership-1',
      group_id: 'group-1',
      user_id: 'user-a',
      joined_at: new Date(),
      left_at: new Date(),
    });
    (balances.netBalances as ReturnType<typeof vi.fn>).mockResolvedValue([]);

    await expect(service.getBalances(caller, 'group-1')).resolves.toEqual([]);
  });

  it('rejects a former member when the group is not archived', async () => {
    const { groups, service } = setup();
    (groups.findById as ReturnType<typeof vi.fn>).mockResolvedValue(groupRow());
    (groups.isActiveMember as ReturnType<typeof vi.fn>).mockResolvedValue(false);
    (groups.findMembership as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'membership-1',
      group_id: 'group-1',
      user_id: 'user-a',
      joined_at: new Date(),
      left_at: new Date(),
    });

    await expect(service.getBalances(caller, 'group-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
