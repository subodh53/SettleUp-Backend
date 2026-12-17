import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../database/database.tokens.js';
import type { UserRow } from '../database/rows.js';

export interface CreateUserInput {
  email: string;
  name?: string | null;
  passwordHash?: string | null;
  status?: UserRow['status'];
  defaultCurrency?: string;
}

@Injectable()
export class UsersRepository {
  constructor(@Inject(KNEX) private readonly knex: Knex) {}

  findByEmail(email: string, tx?: Knex.Transaction): Promise<UserRow | undefined> {
    return this.db(tx)<UserRow>('users')
      .where({ email: email.trim().toLowerCase() })
      .first();
  }

  findById(id: string, tx?: Knex.Transaction): Promise<UserRow | undefined> {
    return this.db(tx)<UserRow>('users').where({ id }).first();
  }

  async create(input: CreateUserInput, tx?: Knex.Transaction): Promise<UserRow> {
    const [row] = await this.db(tx)<UserRow>('users')
      .insert({
        email: input.email.trim().toLowerCase(),
        name: input.name ?? null,
        password_hash: input.passwordHash ?? null,
        status: input.status ?? 'INVITED',
        default_currency: input.defaultCurrency ?? 'EUR',
      })
      .returning('*');
    return row;
  }

  async update(
    id: string,
    patch: Partial<
      Pick<UserRow, 'name' | 'status' | 'password_hash' | 'email_verified_at' | 'default_currency'>
    >,
    tx?: Knex.Transaction,
  ): Promise<UserRow> {
    const [row] = await this.db(tx)<UserRow>('users')
      .where({ id })
      .update({ ...patch, updated_at: this.knex.fn.now() })
      .returning('*');
    return row;
  }

  async search(
    query: string,
    excludeUserId: string,
    tx?: Knex.Transaction,
  ): Promise<Array<Omit<UserRow, 'password_hash'>>> {
    const trimmed = query.trim();
    const base = this.db(tx)<Omit<UserRow, 'password_hash'>>('users')
      .select(
        'id',
        'email',
        'name',
        'status',
        'default_currency',
        'email_verified_at',
        'created_at',
        'updated_at',
      )
      .whereNot({ id: excludeUserId })
      .orderBy('name')
      .limit(20);

    if (trimmed.includes('@')) {
      return base.where({ email: trimmed.toLowerCase() });
    }

    const pattern = `%${trimmed.replace(/([%_\\])/g, '\\$1')}%`;
    return base.where((builder) =>
      builder.whereILike('email', pattern).orWhereILike('name', pattern),
    );
  }

  private db(tx?: Knex.Transaction): Knex {
    return tx ?? this.knex;
  }
}
