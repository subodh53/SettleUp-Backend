import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { ActivityRepository, type ActivityEventInput } from './activity.repository.js';
import type { ActivityEventRow } from '../database/rows.js';

@Injectable()
export class ActivityService {
  constructor(private readonly repository: ActivityRepository) {}

  record(
    tx: Knex.Transaction,
    input: ActivityEventInput,
  ): Promise<ActivityEventRow> {
    return this.repository.insert(tx, input);
  }
}
