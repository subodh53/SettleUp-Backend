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
}
