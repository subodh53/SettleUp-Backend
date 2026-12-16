import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Knex } from 'knex';

// Resolve migration/seed folders relative to this config file's own
// location (src/database in dev, dist/database after `nest build`), so
// `knex --knexfile dist/database/knex.config.js migrate:latest` works
// regardless of the working directory it is invoked from.
const migrationsDirectory = join(import.meta.dirname, 'migrations');
const seedsDirectory = join(import.meta.dirname, 'seeds');
// Source tree runs .ts files; the compiled dist tree runs .js files (and
// also contains .d.ts declarations Knex must not try to load as code).
const loadExtensions = existsSync(join(seedsDirectory, 'categories.seed.js'))
  ? ['.js']
  : ['.ts'];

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
    migrations: { directory: migrationsDirectory, loadExtensions },
    seeds: { directory: seedsDirectory, loadExtensions },
  },
  test: {
    client: 'pg',
    connection: connectionUrl(
      'TEST_DATABASE_URL',
      'postgres://settleup:settleup@localhost:5433/settleup_test',
    ),
    migrations: { directory: migrationsDirectory, loadExtensions },
    seeds: { directory: seedsDirectory, loadExtensions },
  },
  get production() {
    return {
      client: 'pg' as const,
      connection: connectionUrl('DATABASE_URL'),
      migrations: { directory: migrationsDirectory, loadExtensions },
      seeds: { directory: seedsDirectory, loadExtensions },
    };
  },
};

export default configs;
