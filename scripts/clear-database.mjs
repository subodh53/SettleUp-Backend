// Truncate every application table except `categories` (and Knex's own
// migration bookkeeping tables). Idempotent: safe to run any number of
// times, including on an already-empty database.
//
// Usage (from backend/):
//   npm run db:clear                     # development database (default)
//   npm run db:clear -- --env=test       # test database
//   npm run db:clear -- --dry-run        # show tables + row counts, delete nothing
//   npm run db:clear -- --env=production --force   # production requires --force
//
// Connection settings mirror src/database/knex.config.ts: NODE_ENV selects
// DATABASE_URL (development/production) or TEST_DATABASE_URL (test), loaded
// from backend/.env when present, with the same localhost fallbacks.

import { readFileSync } from 'node:fs';
import knex from 'knex';

const KEEP_TABLES = new Set(['categories', 'knex_migrations', 'knex_migrations_lock']);

const CATEGORIES = [
  { key: 'food', name: 'Food' },
  { key: 'groceries', name: 'Groceries' },
  { key: 'transport', name: 'Transport' },
  { key: 'housing', name: 'Housing' },
  { key: 'utilities', name: 'Utilities' },
  { key: 'fun', name: 'Fun' },
  { key: 'health', name: 'Health' },
  { key: 'shopping', name: 'Shopping' },
  { key: 'travel', name: 'Travel' },
  { key: 'other', name: 'Other' },
];

function loadEnv() {
  try {
    const contents = readFileSync(new URL('../.env', import.meta.url), 'utf8');
    for (const line of contents.split(/\r?\n/)) {
      const match = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!match || process.env[match[1]] !== undefined) continue;
      process.env[match[1]] = match[2].trim().replace(/^["']|["']$/, '');
    }
  } catch {
    // No .env file; rely on the process environment.
  }
}

function parseArgs(argv) {
  const args = { env: undefined, dryRun: false, force: false };
  for (const arg of argv) {
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--force') args.force = true;
    else if (arg.startsWith('--env=')) args.env = arg.slice('--env='.length);
    else throw new Error(`Unknown argument: ${arg} (expected --env=<name>, --dry-run, --force)`);
  }
  return args;
}

function connectionFor(environment) {
  if (environment === 'test') {
    return (
      process.env.TEST_DATABASE_URL ??
      'postgres://settleup:settleup@localhost:5433/settleup_test'
    );
  }
  const url = process.env.DATABASE_URL ?? 'postgres://settleup:settleup@localhost:5432/settleup';
  return url;
}

function databaseName(connectionUrl) {
  try {
    return new URL(connectionUrl).pathname.replace(/^\//, '') || '(unknown)';
  } catch {
    return '(unknown)';
  }
}

function quoteIdentifier(name) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new Error(`Refusing to truncate unexpected table name: ${name}`);
  }
  return `"${name}"`;
}

async function rowCount(db, table) {
  quoteIdentifier(table); // validate before handing the name to Knex
  const [{ count }] = await db(table).count({ count: '*' });
  return Number(count);
}

async function main() {
  loadEnv();
  const args = parseArgs(process.argv.slice(2));
  const environment = args.env ?? process.env.NODE_ENV ?? 'development';
  if (!['development', 'test', 'production'].includes(environment)) {
    throw new Error(`Unknown environment "${environment}" (expected development, test, or production)`);
  }
  if (environment === 'production' && !args.force && !args.dryRun) {
    throw new Error('Refusing to clear the production database without --force');
  }

  const connection = connectionFor(environment);
  const db = knex({ client: 'pg', connection });
  try {
    console.log(
      `Target: ${environment} database "${databaseName(connection)}"${args.dryRun ? ' (dry run)' : ''}`,
    );

    const { rows } = await db.raw(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    const allTables = rows.map((r) => r.tablename);
    const toClear = allTables.filter((t) => !KEEP_TABLES.has(t));
    const kept = allTables.filter((t) => KEEP_TABLES.has(t));

    if (toClear.length === 0) {
      console.log('Nothing to clear: no application tables found.');
      return;
    }

    const counts = {};
    for (const table of allTables) {
      counts[table] = await rowCount(db, table);
    }
    for (const table of toClear) {
      console.log(`  ${table}: ${counts[table]} row(s)${args.dryRun ? '' : ' -> truncating'}`);
    }
    for (const table of kept) {
      console.log(`  ${table}: ${counts[table]} row(s) (kept)`);
    }

    if (args.dryRun) {
      console.log(`Dry run: would truncate ${toClear.length} table(s). Nothing deleted.`);
      return;
    }

    const tableList = toClear.map(quoteIdentifier).join(', ');
    await db.raw(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`);

    // Verify, and keep `categories` usable on a freshly migrated database.
    let categoriesCount = null;
    if (allTables.includes('categories')) {
      categoriesCount = await rowCount(db, 'categories');
      if (categoriesCount === 0) {
        await db('categories').insert(CATEGORIES).onConflict('key').ignore();
        categoriesCount = await rowCount(db, 'categories');
        console.log(`  categories was empty; seeded ${categoriesCount} category row(s).`);
      }
    }
    for (const table of toClear) {
      const remaining = await rowCount(db, table);
      if (remaining !== 0) {
        throw new Error(`Verification failed: ${table} still has ${remaining} row(s)`);
      }
    }
    console.log(
      `Cleared ${toClear.length} table(s).` +
        (categoriesCount !== null ? ` categories preserved (${categoriesCount} row(s)).` : ''),
    );
  } finally {
    await db.destroy();
  }
}

main().catch((error) => {
  console.error(`clear-database failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
