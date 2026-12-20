import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Knex } from 'knex';
import { ActivityService } from '../activity/activity.service.js';
import { AuthMailService } from '../mail/auth-mail.service.js';
import { UsersRepository } from '../auth/users.repository.js';
import type { UserProfile } from '../auth/dto.js';
import {
  isSupportedCurrency,
  resolveCurrency,
} from '../currency/currencies.js';
import { KNEX } from '../database/database.tokens.js';
import type { GroupRow } from '../database/rows.js';
import { BalancesService } from './balances.service.js';
import { GroupsRepository } from './groups.repository.js';

export interface CreateGroupRequest {
  name?: string;
  otherUserId?: string;
  currency?: string;
}

export interface AddMemberRequest {
  userId: string;
  name?: string;
}

export interface RenameGroupRequest {
  name?: string;
  currency?: string;
}

export type PatchGroupRequest = RenameGroupRequest;

export interface GroupSummary {
  id: string;
  type: string;
  name: string;
  currency: string;
  archivedAt: string | null;
  memberCount: number;
  directOtherUserId: string | null;
}

export interface GroupMemberView {
  userId: string;
  name: string | null;
  email: string;
  status: string;
  joinedAt: string;
  leftAt: string | null;
}

export interface GroupDetail {
  id: string;
  type: string;
  name: string;
  currency: string;
  hasExpenses: boolean;
  directOtherUserId: string | null;
  archivedAt: string | null;
  createdAt: string;
  members: GroupMemberView[];
}

function firstName(user: { name: string | null; email: string }): string {
  const fromName = user.name?.trim().split(/\s+/)[0];
  return fromName && fromName.length > 0
    ? fromName
    : user.email.split('@')[0];
}

function summary(
  group: GroupRow,
  memberCount: number,
  directOtherUserId: string | null = null,
): GroupSummary {
  return {
    id: group.id,
    type: group.type,
    name: group.name,
    currency: group.currency ?? 'EUR',
    archivedAt: group.archived_at?.toISOString() ?? null,
    memberCount,
    directOtherUserId: group.type === 'DIRECT' ? directOtherUserId : null,
  };
}

// A supplied currency must be a supported code (HTTP 400 otherwise) for both
// named and DIRECT groups; undefined/null/blank counts as omitted.
function parseSuppliedCurrency(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (typeof raw === 'string' && raw.trim().length === 0) {
    return undefined;
  }
  const code = typeof raw === 'string' ? raw.trim() : raw;
  if (!isSupportedCurrency(code)) {
    throw new BadRequestException('Unsupported currency');
  }
  return code as string;
}

@Injectable()
export class GroupsService {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly groups: GroupsRepository,
    private readonly users: UsersRepository,
    private readonly activity: ActivityService,
    private readonly balances: BalancesService,
    private readonly mail: AuthMailService,
  ) {}

  private async callerDefaultCurrency(caller: UserProfile): Promise<string> {
    const profileDefault = (
      caller as UserProfile & { defaultCurrency?: unknown }
    ).defaultCurrency;
    if (typeof profileDefault === 'string' && profileDefault.trim().length > 0) {
      return resolveCurrency(profileDefault.trim());
    }
    const row = await this.users.findById(caller.id);
    return resolveCurrency(row?.default_currency);
  }

  async create(caller: UserProfile, dto: CreateGroupRequest): Promise<GroupSummary> {
    const name = typeof dto?.name === 'string' ? dto.name.trim() : '';
    const otherUserId =
      typeof dto?.otherUserId === 'string' && dto.otherUserId.trim().length > 0
        ? dto.otherUserId.trim()
        : null;
    const suppliedCurrency = parseSuppliedCurrency(dto?.currency);

    if (otherUserId) {
      if (otherUserId === caller.id) {
        throw new BadRequestException('You cannot create a split with yourself');
      }
      const other = await this.users.findById(otherUserId);
      if (!other) {
        throw new NotFoundException('User not found');
      }

      // DIRECT omitted currency defaults to the caller's default_currency.
      const effectiveCurrency =
        suppliedCurrency ?? (await this.callerDefaultCurrency(caller));

      const directKey = [caller.id, otherUserId].sort().join(':');
      let createdGroup: GroupRow | undefined;
      const result = await this.knex.transaction(async (tx) => {
        await this.groups.lockDirectKey(directKey, tx);
        const existing = await this.groups.findActiveDirectByKey(directKey, tx);
        if (existing) {
          const members = await this.groups.listMembers(existing.id);
          const activeCount = members.filter((m) => m.left_at === null).length;
          // Q16 reuse rule: an expense-free DIRECT thread adopts the
          // effective currency; once it has expenses its currency is sticky.
          let effective = existing;
          if (
            !(await this.groups.hasExpenses(existing.id, tx)) &&
            effectiveCurrency !== existing.currency
          ) {
            await this.groups.updateGroup(
              existing.id,
              { currency: effectiveCurrency },
              tx,
            );
            effective = { ...existing, currency: effectiveCurrency };
          }
          return summary(effective, activeCount, otherUserId);
        }

        const group = await this.groups.createGroup(
          {
            type: 'DIRECT',
            name: `${firstName(caller)}'s split with ${firstName(other)}`,
            directKey,
            currency: effectiveCurrency,
          },
          tx,
        );
        createdGroup = group;
        await this.groups.addMember(group.id, caller.id, tx);
        await this.groups.addMember(group.id, other.id, tx);
        await this.activity.record(tx, {
          actorUserId: caller.id,
          action: 'GROUP_CREATED',
          groupId: group.id,
          metadata: { groupType: group.type },
        });
        return summary(group, 2, otherUserId);
      });

      // Notify the other person only when a new group was created (not reuse).
      if (createdGroup) {
        try {
          const otherUser = await this.users.findById(otherUserId);
          if (otherUser) {
            await this.mail.sendGroupAddedEmail(
              otherUser.email,
              createdGroup.name,
              caller.name,
              createdGroup.id,
            );
          }
        } catch {
          // Mail failures must not fail group creation.
        }
      }

      return result;
    }

    if (!name) {
      throw new BadRequestException('A group name is required');
    }

    const effectiveCurrency = suppliedCurrency ?? resolveCurrency(undefined);
    return this.knex.transaction(async (tx) => {
      const group = await this.groups.createGroup(
        { type: 'GROUP', name, currency: effectiveCurrency },
        tx,
      );
      await this.groups.addMember(group.id, caller.id, tx);
      await this.activity.record(tx, {
        actorUserId: caller.id,
        action: 'GROUP_CREATED',
        groupId: group.id,
        metadata: { groupType: group.type },
      });
      return summary(group, 1);
    });
  }

  async list(caller: UserProfile): Promise<GroupSummary[]> {
    const rows = await this.groups.listForUser(caller.id);
    return rows.map((row) =>
      summary(
        row,
        Number(row.member_count),
        row.type === 'DIRECT' ? (row.direct_other_user_id ?? null) : null,
      ),
    );
  }

  async addMember(
    caller: UserProfile,
    groupId: string,
    dto: AddMemberRequest,
  ): Promise<GroupDetail> {
    const group = await this.groups.findById(groupId);
    if (!group) {
      throw new NotFoundException('Group not found');
    }

    const callerIsActive = await this.groups.isActiveMember(groupId, caller.id);
    if (!callerIsActive) {
      throw new ForbiddenException('You are not a member of this group');
    }

    const userId =
      typeof dto?.userId === 'string' ? dto.userId.trim() : '';
    const target = userId ? await this.users.findById(userId) : undefined;
    if (!target) {
      throw new NotFoundException('User not found');
    }

    const targetIsActive = await this.groups.isActiveMember(groupId, target.id);
    if (targetIsActive) {
      return this.detail(caller, groupId);
    }

    const suppliedName = typeof dto?.name === 'string' ? dto.name : undefined;

    await this.knex.transaction(async (tx) => {
      await this.groups.addMember(groupId, target.id, tx);
      const activeCount = await this.groups.countActiveMembers(groupId, tx);
      if (group.type === 'DIRECT' && activeCount >= 3) {
        await this.groups.updateGroup(
          groupId,
          {
            type: 'GROUP',
            direct_key: null,
            name: suppliedName?.trim() || group.name,
          },
          tx,
        );
        await this.activity.record(tx, {
          actorUserId: caller.id,
          action: 'GROUP_PROMOTED',
          groupId,
          metadata: { memberUserId: target.id, previousType: 'DIRECT' },
        });
      } else {
        await this.activity.record(tx, {
          actorUserId: caller.id,
          action: 'MEMBER_ADDED',
          groupId,
          metadata: { memberUserId: target.id },
        });
      }
    });

    // Notify the newly added member after the transaction commits.
    try {
      const notifiedUser = await this.users.findById(target.id);
      if (notifiedUser) {
        await this.mail.sendGroupAddedEmail(
          notifiedUser.email,
          group.name,
          caller.name,
          groupId,
        );
      }
    } catch {
      // Mail failures must not fail member add.
    }

    return this.detail(caller, groupId);
  }

  async removeMember(
    caller: UserProfile,
    groupId: string,
    targetUserId: string,
  ): Promise<void> {
    const group = await this.groups.findById(groupId);
    if (!group) {
      throw new NotFoundException('Group not found');
    }

    const callerIsActive = await this.groups.isActiveMember(groupId, caller.id);
    if (!callerIsActive) {
      throw new ForbiddenException('You are not a member of this group');
    }

    const targetIsActive = await this.groups.isActiveMember(groupId, targetUserId);
    if (!targetIsActive) {
      throw new NotFoundException('Member not found');
    }

    const balances = await this.balances.getBalances(caller, groupId);
    const targetBalance = balances.find((b) => b.userId === targetUserId);
    if (targetBalance && targetBalance.netCents !== 0) {
      throw new BadRequestException('This member still has a balance in this group');
    }

    await this.knex.transaction(async (tx) => {
      await this.groups.leaveMembership(groupId, targetUserId, tx);
      const remaining = await this.groups.countActiveMembers(groupId, tx);
      await this.activity.record(tx, {
        actorUserId: caller.id,
        action: 'MEMBER_REMOVED',
        groupId,
        metadata: { memberUserId: targetUserId },
      });
      if (remaining < 2 && group.archived_at === null) {
        await this.groups.updateGroup(
          groupId,
          { archived_at: new Date() },
          tx,
        );
        await this.activity.record(tx, {
          actorUserId: caller.id,
          action: 'GROUP_ARCHIVED',
          groupId,
          metadata: { reason: 'FEWER_THAN_TWO_MEMBERS' },
        });
      }
    });
  }

  // Handles PATCH /groups/:id: rename and/or currency change, under the
  // same membership/not-archived guards. A currency change is locked once
  // the group has any (non-deleted) expense.
  async rename(
    caller: UserProfile,
    groupId: string,
    dto: RenameGroupRequest,
  ): Promise<GroupDetail> {
    const group = await this.groups.findById(groupId);
    if (!group) {
      throw new NotFoundException('Group not found');
    }
    if (!(await this.groups.isActiveMember(groupId, caller.id))) {
      throw new ForbiddenException('You are not a member of this group');
    }
    if (group.archived_at !== null) {
      throw new BadRequestException('This group is archived and cannot be updated');
    }
    const hasName = dto?.name !== undefined;
    const hasCurrency = dto?.currency !== undefined;
    if (!hasName && !hasCurrency) {
      throw new BadRequestException('A group name is required');
    }
    let name: string | undefined;
    if (hasName) {
      name = typeof dto.name === 'string' ? dto.name.trim() : '';
      if (!name) {
        throw new BadRequestException('A group name is required');
      }
    }
    const currency = hasCurrency
      ? parseSuppliedCurrency(dto.currency)
      : undefined;
    if (hasCurrency && currency === undefined) {
      throw new BadRequestException('Unsupported currency');
    }

    const nameChanged = name !== undefined && name !== group.name;
    const currencyChanged = currency !== undefined && currency !== group.currency;
    if (currencyChanged && (await this.groups.hasExpenses(groupId))) {
      throw new BadRequestException(
        'Group currency cannot be changed after the first expense',
      );
    }
    if (!nameChanged && !currencyChanged) {
      return this.detail(caller, groupId);
    }

    const previousName = group.name;
    const previousCurrency = group.currency;
    const patch: { name?: string; currency?: string } = {};
    if (nameChanged) patch.name = name;
    if (currencyChanged) patch.currency = currency;
    await this.knex.transaction(async (tx) => {
      await this.groups.updateGroup(groupId, patch, tx);
      if (nameChanged) {
        await this.activity.record(tx, {
          actorUserId: caller.id,
          action: 'GROUP_RENAMED',
          groupId,
          metadata: { previousName, name },
        });
      }
      if (currencyChanged) {
        await this.activity.record(tx, {
          actorUserId: caller.id,
          action: 'GROUP_CURRENCY_CHANGED',
          groupId,
          metadata: { previousCurrency, currency },
        });
      }
    });
    return this.detail(caller, groupId);
  }

  async detail(caller: UserProfile, groupId: string): Promise<GroupDetail> {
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

    const members = await this.groups.listMembers(groupId);
    const hasExpenses = Boolean(await this.groups.hasExpenses(groupId));
    const directOtherUserId =
      group.type === 'DIRECT'
        ? (members.find((m) => m.left_at === null && m.user_id !== caller.id)
            ?.user_id ?? null)
        : null;
    return {
      id: group.id,
      type: group.type,
      name: group.name,
      currency: group.currency ?? 'EUR',
      hasExpenses,
      directOtherUserId,
      archivedAt: group.archived_at?.toISOString() ?? null,
      createdAt: group.created_at.toISOString(),
      members: members.map((member) => ({
        userId: member.user_id,
        name: member.name,
        email: member.email,
        status: member.status,
        joinedAt: member.joined_at.toISOString(),
        leftAt: member.left_at?.toISOString() ?? null,
      })),
    };
  }
}
