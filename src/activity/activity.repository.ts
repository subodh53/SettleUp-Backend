import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../database/database.tokens.js';
import type { ActivityEventRow } from '../database/rows.js';

export interface ActivityEventInput {
  actorUserId: string;
  action: string;
  groupId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface ActivityFeedRow extends ActivityEventRow {
  actor_name: string | null;
  actor_email: string;
}

const FEED_COLUMNS = [
  'activity_events.id',
  'activity_events.actor_user_id',
  'activity_events.action',
  'activity_events.group_id',
  'activity_events.metadata',
  'activity_events.created_at',
  'users.name AS actor_name',
  'users.email AS actor_email',
] as const;

@Injectable()
export class ActivityRepository {
  constructor(@Inject(KNEX) private readonly knex: Knex) {}

  async insert(
    tx: Knex.Transaction,
    input: ActivityEventInput,
  ): Promise<ActivityEventRow> {
    const [row] = await tx<ActivityEventRow>('activity_events')
      .insert({
        actor_user_id: input.actorUserId,
        action: input.action,
        group_id: input.groupId ?? null,
        metadata: input.metadata ?? {},
      })
      .returning('*');

    return row;
  }

  listForGroup(
    groupId: string,
    offset: number,
    limit: number,
  ): Promise<ActivityFeedRow[]> {
    return this.knex<ActivityFeedRow>('activity_events')
      .select([...FEED_COLUMNS])
      .join('users', 'users.id', 'activity_events.actor_user_id')
      .where('activity_events.group_id', groupId)
      .orderBy('activity_events.created_at', 'desc')
      .orderBy('activity_events.id', 'desc')
      .limit(limit)
      .offset(offset);
  }

  async countForGroup(groupId: string): Promise<number> {
    const row = await this.knex('activity_events')
      .where({ group_id: groupId })
      .count<{ count: string | number }>('id as count')
      .first();
    return Number(row?.count ?? 0);
  }

  listForUser(
    userId: string,
    offset: number,
    limit: number,
  ): Promise<ActivityFeedRow[]> {
    return this.knex<ActivityFeedRow>('activity_events')
      .select([...FEED_COLUMNS])
      .join('users', 'users.id', 'activity_events.actor_user_id')
      .where('activity_events.actor_user_id', userId)
      .orWhereIn(
        'activity_events.group_id',
        this.knex('group_members').select('group_id').where({ user_id: userId }),
      )
      .orderBy('activity_events.created_at', 'desc')
      .orderBy('activity_events.id', 'desc')
      .limit(limit)
      .offset(offset);
  }

  async countForUser(userId: string): Promise<number> {
    const row = await this.knex('activity_events')
      .where('actor_user_id', userId)
      .orWhereIn(
        'group_id',
        this.knex('group_members').select('group_id').where({ user_id: userId }),
      )
      .count<{ count: string | number }>('id as count')
      .first();
    return Number(row?.count ?? 0);
  }
}
