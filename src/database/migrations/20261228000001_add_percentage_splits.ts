import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.raw(
    `ALTER TABLE expenses DROP CONSTRAINT expenses_split_type_check`,
  );
  await knex.raw(
    `ALTER TABLE expenses ADD CONSTRAINT expenses_split_type_check CHECK (split_type IN ('EQUAL','EXACT','PERCENT'))`,
  );
  await knex.schema.alterTable('expense_splits', (table) => {
    table.integer('percentage_bps').nullable();
  });
  await knex.raw(
    `ALTER TABLE expense_splits ADD CONSTRAINT expense_splits_percentage_bps_check CHECK (percentage_bps IS NULL OR percentage_bps BETWEEN 1 AND 10000)`,
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(
    `ALTER TABLE expense_splits DROP CONSTRAINT expense_splits_percentage_bps_check`,
  );
  await knex.schema.alterTable('expense_splits', (table) => {
    table.dropColumn('percentage_bps');
  });
  await knex.raw(
    `ALTER TABLE expenses DROP CONSTRAINT expenses_split_type_check`,
  );
  await knex.raw(
    `ALTER TABLE expenses ADD CONSTRAINT expenses_split_type_check CHECK (split_type IN ('EQUAL','EXACT'))`,
  );
}
