import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../database/database.tokens.js';
import type { UserRow } from '../database/rows.js';

export interface CreateUserInput {
  email: string;
  name?: string | null;
  passwordHash?: string | null;
  status?: UserRow['status'];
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
      })
      .returning('*');
    return row;
  }

  async update(
    id: string,
    patch: Partial<Pick<UserRow, 'name' | 'status' | 'password_hash' | 'email_verified_at'>>,
    tx?: Knex.Transaction,
  ): Promise<UserRow> {
    const [row] = await this.db(tx)<UserRow>('users')
      .where({ id })
      .update({ ...patch, updated_at: this.knex.fn.now() })
      .returning('*');
    return row;
  }

  private db(tx?: Knex.Transaction): Knex {
    return tx ?? this.knex;
  }
}
