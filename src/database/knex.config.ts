import { readFileSync } from 'node:fs';
import type { Knex } from 'knex';

function loadEnv(): void {
  try {
    const contents = readFileSync(new URL('../../.env', import.meta.url), 'utf8');
    for (const line of contents.split(/\r?\n/)) {
      const match = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!match || process.env[match[1]] !== undefined) continue;
      const value = match[2].trim().replace(/^["']|["']$/g, '');
      process.env[match[1]] = value;
    }
  } catch {
    // No .env file; rely on the process environment.
  }
}

loadEnv();

function connectionUrl(variable: string, fallback?: string): string {
  const value = process.env[variable] ?? fallback;
  if (!value) {
    throw new Error(`${variable} must be set`);
  }
  return value;
}

const configs: Record<string, Knex.Config> = {
  development: {
    client: 'pg',
    connection: connectionUrl(
      'DATABASE_URL',
      'postgres://settleup:settleup@localhost:5432/settleup',
    ),
    migrations: { directory: './src/database/migrations' },
    seeds: { directory: './src/database/seeds' },
  },
  test: {
    client: 'pg',
    connection: connectionUrl(
      'TEST_DATABASE_URL',
      'postgres://settleup:settleup@localhost:5433/settleup_test',
    ),
    migrations: { directory: './src/database/migrations' },
    seeds: { directory: './src/database/seeds' },
  },
  get production() {
    return {
      client: 'pg' as const,
      connection: connectionUrl('DATABASE_URL'),
      migrations: { directory: './dist/database/migrations' },
      seeds: { directory: './dist/database/seeds' },
    };
  },
};

export default configs;
