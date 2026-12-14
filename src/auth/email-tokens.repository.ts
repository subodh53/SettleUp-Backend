import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../database/database.tokens.js';
import type { EmailTokenRow, EmailTokenType } from '../database/rows.js';

@Injectable()
export class EmailTokensRepository {
  constructor(@Inject(KNEX) private readonly knex: Knex) {}

  async create(
    userId: string,
    type: EmailTokenType,
    tokenHash: string,
    expiresAt: Date,
    tx?: Knex.Transaction,
  ): Promise<EmailTokenRow> {
    const [row] = await this.db(tx)<EmailTokenRow>('email_tokens')
      .insert({ user_id: userId, type, token_hash: tokenHash, expires_at: expiresAt })
      .returning('*');
    return row;
  }

  findUsable(
    tokenHash: string,
    type: EmailTokenType,
    tx?: Knex.Transaction,
  ): Promise<EmailTokenRow | undefined> {
    return this.db(tx)<EmailTokenRow>('email_tokens')
      .where({ token_hash: tokenHash, type })
      .whereNull('used_at')
      .where('expires_at', '>', this.knex.fn.now())
      .forUpdate()
      .first();
  }

  markUsed(id: string, tx?: Knex.Transaction): Promise<number> {
    return this.db(tx)<EmailTokenRow>('email_tokens')
      .where({ id })
      .whereNull('used_at')
      .update({ used_at: this.knex.fn.now() });
  }

  invalidateUnused(
    userId: string,
    type: EmailTokenType,
    tx?: Knex.Transaction,
  ): Promise<number> {
    return this.db(tx)<EmailTokenRow>('email_tokens')
      .where({ user_id: userId, type })
      .whereNull('used_at')
      .update({ used_at: this.knex.fn.now() });
  }

  private db(tx?: Knex.Transaction): Knex {
    return tx ?? this.knex;
  }
}
