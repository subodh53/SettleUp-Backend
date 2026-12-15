import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../database/database.tokens.js';
import type { CategoryRow } from '../database/rows.js';

@Injectable()
export class CategoriesRepository {
  constructor(@Inject(KNEX) private readonly knex: Knex) {}

  listCategories(): Promise<CategoryRow[]> {
    return this.knex<CategoryRow>('categories')
      .select('*')
      .orderBy('name', 'asc');
  }

  findById(id: string): Promise<CategoryRow | undefined> {
    return this.knex<CategoryRow>('categories').where({ id }).first();
  }

  findFallback(): Promise<CategoryRow | undefined> {
    return this.knex<CategoryRow>('categories').where({ key: 'other' }).first();
  }
}
