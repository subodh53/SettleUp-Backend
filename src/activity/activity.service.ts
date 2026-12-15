import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../database/database.tokens.js';
import type { GroupMemberRow, GroupRow } from '../database/rows.js';
import type { UserProfile } from '../auth/dto.js';
import {
  ActivityRepository,
  type ActivityEventInput,
  type ActivityFeedRow,
} from './activity.repository.js';
import type { ActivityEventRow } from '../database/rows.js';

export interface ActivityFeedItem {
  id: string;
  actorUserId: string;
  actorName: string | null;
  actorEmail: string;
  action: string;
  groupId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ActivityFeedPage {
  items: ActivityFeedItem[];
  page: number;
  limit: number;
  total: number;
}

export interface Pagination {
  page: number;
  limit: number;
}

function parseRaw(
  raw: string | number | undefined,
  fallback: number,
  label: string,
): number {
  if (raw === undefined || raw === null || raw === '') {
    // Empty string from a query param is treated like a missing value only
    // when it is exactly undefined/null; '' is handled by callers via Number.
    if (raw === '') {
      throw new BadRequestException(`${label} must be a positive number`);
    }
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 1) {
    throw new BadRequestException(`${label} must be a positive number`);
  }
  return Math.floor(value);
}

function toItem(row: ActivityFeedRow): ActivityFeedItem {
  const createdAt =
    row.created_at instanceof Date
      ? row.created_at.toISOString()
      : new Date(row.created_at).toISOString();
  let metadata: Record<string, unknown> =
    (row.metadata as Record<string, unknown>) ?? {};
  if (typeof metadata === 'string') {
    try {
      metadata = JSON.parse(metadata) as Record<string, unknown>;
    } catch {
      metadata = {};
    }
  }
  return {
    id: row.id,
    actorUserId: row.actor_user_id,
    actorName: row.actor_name ?? null,
    actorEmail: row.actor_email,
    action: row.action,
    groupId: row.group_id ?? null,
    metadata,
    createdAt,
  };
}

// ActivityService uses KNEX directly for group/membership lookups instead of
// GroupsRepository/GroupsModule: GroupsModule already imports ActivityModule,
// so importing GroupsModule here would be circular.
@Injectable()
export class ActivityService {
  constructor(
    private readonly repository: ActivityRepository,
    @Inject(KNEX) private readonly knex: Knex,
  ) {}

  record(
    tx: Knex.Transaction,
    input: ActivityEventInput,
  ): Promise<ActivityEventRow> {
    return this.repository.insert(tx, input);
  }

  parsePagination(
    pageRaw?: string | number,
    limitRaw?: string | number,
  ): Pagination {
    const page = parseRaw(pageRaw, 1, 'page');
    const limit = Math.min(parseRaw(limitRaw, 20, 'limit'), 100);
    return { page, limit };
  }

  async groupFeed(
    caller: UserProfile,
    groupId: string,
    page: number,
    limit: number,
  ): Promise<ActivityFeedPage> {
    const group = await this.knex<GroupRow>('groups')
      .where({ id: groupId })
      .first();
    if (!group) {
      throw new NotFoundException('Group not found');
    }

    const membership = await this.knex<GroupMemberRow>('group_members')
      .where({ group_id: groupId, user_id: caller.id })
      .first();
    const isActiveMember =
      membership !== undefined &&
      (membership.left_at === null || membership.left_at === undefined);
    if (!isActiveMember && !(group.archived_at && membership)) {
      throw new ForbiddenException('You are not a member of this group');
    }

    const offset = (page - 1) * limit;
    const [rows, total] = await Promise.all([
      this.repository.listForGroup(groupId, offset, limit),
      this.repository.countForGroup(groupId),
    ]);
    return { items: rows.map(toItem), page, limit, total };
  }

  async globalFeed(
    caller: UserProfile,
    page: number,
    limit: number,
  ): Promise<ActivityFeedPage> {
    const offset = (page - 1) * limit;
    const [rows, total] = await Promise.all([
      this.repository.listForUser(caller.id, offset, limit),
      this.repository.countForUser(caller.id),
    ]);
    return { items: rows.map(toItem), page, limit, total };
  }
}
