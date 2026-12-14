import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../database/database.tokens.js';
import type { SessionRow } from '../database/rows.js';

@Injectable()
export class SessionsRepository {
  constructor(@Inject(KNEX) private readonly knex: Knex) {}

  async create(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
    tx?: Knex.Transaction,
  ): Promise<SessionRow> {
    const [row] = await this.db(tx)<SessionRow>('sessions')
      .insert({ user_id: userId, token_hash: tokenHash, expires_at: expiresAt })
      .returning('*');
    return row;
  }

  findByTokenHash(tokenHash: string, tx?: Knex.Transaction): Promise<SessionRow | undefined> {
    return this.db(tx)<SessionRow>('sessions')
      .where({ token_hash: tokenHash })
      .first();
  }

  async revoke(id: string, tx?: Knex.Transaction): Promise<void> {
    await this.db(tx)<SessionRow>('sessions')
      .where({ id })
      .update({ revoked_at: this.knex.fn.now() });
  }

  private db(tx?: Knex.Transaction): Knex {
    return tx ?? this.knex;
  }
}
