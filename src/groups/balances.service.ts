import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { UserProfile } from '../auth/dto.js';
import { BalancesRepository } from './balances.repository.js';
import { GroupsRepository } from './groups.repository.js';

export interface MemberBalance {
  userId: string;
  name: string | null;
  email: string;
  netCents: number;
}

// Alias matching the balances endpoint terminology.
export type GroupBalance = MemberBalance;

function toNumber(value: string | number | null | undefined): number {
  return Number(value ?? 0);
}

@Injectable()
export class BalancesService {
  constructor(
    private readonly groups: GroupsRepository,
    private readonly balances: BalancesRepository,
  ) {}

  async getBalances(
    caller: UserProfile,
    groupId: string,
  ): Promise<MemberBalance[]> {
    const group = await this.groups.findById(groupId);
    if (!group) {
      throw new NotFoundException('Group not found');
    }

    const isActive = await this.groups.isActiveMember(groupId, caller.id);
    if (!isActive) {
      const membership = await this.groups.findMembership(groupId, caller.id);
      if (!(group.archived_at && membership)) {
        throw new ForbiddenException('You are not a member of this group');
      }
    }

    const rows = await this.balances.netBalances(groupId);
    return rows.map((row) => {
      const paid = toNumber(row.paid_cents);
      const split = toNumber(row.split_cents);
      const settlementFrom = toNumber(row.settlement_from_cents);
      const settlementTo = toNumber(row.settlement_to_cents);
      return {
        userId: row.user_id,
        name: row.name,
        email: row.email,
        netCents: paid - split + settlementFrom - settlementTo,
      };
    });
  }
}
