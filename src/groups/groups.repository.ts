import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../database/database.tokens.js';
import type {
  GroupMemberRow,
  GroupRow,
  GroupType,
  UserStatus,
} from '../database/rows.js';

export interface CreateGroupInput {
  type: GroupType;
  name: string;
  currency?: string;
  directKey?: string | null;
}

export interface GroupListRow extends GroupRow {
  member_count: number;
  direct_other_user_id: string | null;
}

export interface UpdateGroupPatch {
  type?: GroupType;
  name?: string;
  currency?: string;
  direct_key?: string | null;
  archived_at?: Date | null;
}

export interface GroupMemberViewRow {
  user_id: string;
  name: string | null;
  email: string;
  status: UserStatus;
  joined_at: Date;
  left_at: Date | null;
}

@Injectable()
export class GroupsRepository {
  constructor(@Inject(KNEX) private readonly knex: Knex) {}

  findById(id: string, tx?: Knex.Transaction): Promise<GroupRow | undefined> {
    return this.db(tx)<GroupRow>('groups').where({ id }).first();
  }

  findActiveDirectByKey(
    directKey: string,
    tx?: Knex.Transaction,
  ): Promise<GroupRow | undefined> {
    return this.db(tx)<GroupRow>('groups')
      .where({ direct_key: directKey })
      .whereNull('archived_at')
      .first();
  }

  async createGroup(
    input: CreateGroupInput,
    tx?: Knex.Transaction,
  ): Promise<GroupRow> {
    const [row] = await this.db(tx)<GroupRow>('groups')
      .insert({
        type: input.type,
        name: input.name,
        currency: input.currency ?? 'EUR',
        direct_key: input.directKey ?? null,
      })
      .returning('*');
    return row;
  }

  async lockDirectKey(key: string, tx: Knex.Transaction): Promise<void> {
    await tx.raw('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [key]);
  }

  async hasExpenses(groupId: string, tx?: Knex.Transaction): Promise<boolean> {
    const row = await this.db(tx)('expenses')
      .select('id')
      .where({ group_id: groupId })
      .whereNull('deleted_at')
      .first();
    return row !== undefined;
  }

  listForUser(userId: string): Promise<GroupListRow[]> {
    return this.db()<GroupListRow>('groups')
      .select('groups.*')
      .select(
        this.knex.raw(
          `(SELECT COUNT(*)::int FROM group_members gm WHERE gm.group_id = groups.id AND gm.left_at IS NULL) AS member_count`,
        ),
      )
      .select(
        this.knex.raw(
          `(SELECT gm2.user_id FROM group_members gm2 WHERE gm2.group_id = groups.id AND gm2.left_at IS NULL AND gm2.user_id <> ? LIMIT 1) AS direct_other_user_id`,
          [userId],
        ),
      )
      .join('group_members', 'groups.id', 'group_members.group_id')
      .where('group_members.user_id', userId)
      .whereNull('group_members.left_at')
      .orderBy('groups.updated_at', 'desc');
  }

  listMembers(groupId: string): Promise<GroupMemberViewRow[]> {
    return this.db()<GroupMemberViewRow>('group_members')
      .select(
        'group_members.user_id',
        'users.name',
        'users.email',
        'users.status',
        'group_members.joined_at',
        'group_members.left_at',
      )
      .join('users', 'users.id', 'group_members.user_id')
      .where('group_members.group_id', groupId)
      .orderBy('group_members.joined_at', 'asc');
  }

  findMembership(
    groupId: string,
    userId: string,
    tx?: Knex.Transaction,
  ): Promise<GroupMemberRow | undefined> {
    return this.db(tx)<GroupMemberRow>('group_members')
      .where({ group_id: groupId, user_id: userId })
      .first();
  }

  async isActiveMember(
    groupId: string,
    userId: string,
    tx?: Knex.Transaction,
  ): Promise<boolean> {
    const row = await this.findMembership(groupId, userId, tx);
    return row !== undefined && row.left_at === null;
  }

  async addMember(
    groupId: string,
    userId: string,
    tx?: Knex.Transaction,
  ): Promise<GroupMemberRow> {
    const [row] = await this.db(tx)<GroupMemberRow>('group_members')
      .insert({ group_id: groupId, user_id: userId })
      .returning('*');
    return row;
  }

  async updateGroup(
    id: string,
    patch: UpdateGroupPatch,
    tx?: Knex.Transaction,
  ): Promise<GroupRow> {
    const updates: UpdateGroupPatch = {};
    if (patch.type !== undefined) updates.type = patch.type;
    if (patch.name !== undefined) updates.name = patch.name;
    if (patch.currency !== undefined) updates.currency = patch.currency;
    if (patch.direct_key !== undefined) updates.direct_key = patch.direct_key;
    if (patch.archived_at !== undefined) updates.archived_at = patch.archived_at;
    const [row] = await this.db(tx)<GroupRow>('groups')
      .where({ id })
      .update({ ...updates, updated_at: this.knex.fn.now() })
      .returning('*');
    return row;
  }

  async leaveMembership(
    groupId: string,
    userId: string,
    tx?: Knex.Transaction,
  ): Promise<number> {
    return this.db(tx)('group_members')
      .where({ group_id: groupId, user_id: userId })
      .whereNull('left_at')
      .update({ left_at: this.knex.fn.now() });
  }

  async countActiveMembers(
    groupId: string,
    tx?: Knex.Transaction,
  ): Promise<number> {
    const row = await this.db(tx)<GroupMemberRow>('group_members')
      .where({ group_id: groupId })
      .whereNull('left_at')
      .count<{ count: string | number }>('id as count')
      .first();
    return Number(row?.count ?? 0);
  }

  private db(tx?: Knex.Transaction): Knex {
    return tx ?? this.knex;
  }
}
