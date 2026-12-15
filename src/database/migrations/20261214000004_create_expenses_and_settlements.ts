import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('categories', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.text('key').notNullable().unique();
    table.text('name').notNullable();
    table
      .timestamp('created_at', { useTz: true })
      .notNullable()
      .defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('expenses', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table
      .uuid('group_id')
      .notNullable()
      .references('id')
      .inTable('groups')
      .onDelete('CASCADE');
    table.text('description').notNullable();
    table.bigInteger('amount_cents').notNullable();
    table.text('split_type').notNullable();
    table
      .uuid('category_id')
      .notNullable()
      .references('id')
      .inTable('categories');
    table
      .uuid('paid_by_user_id')
      .notNullable()
      .references('id')
      .inTable('users');
    table.timestamp('spent_at', { useTz: true }).notNullable();
    table.timestamp('locked_at', { useTz: true });
    table.integer('version').notNullable().defaultTo(1);
    table
      .uuid('created_by_user_id')
      .notNullable()
      .references('id')
      .inTable('users');
    table.timestamp('deleted_at', { useTz: true });
    table
      .timestamp('created_at', { useTz: true })
      .notNullable()
      .defaultTo(knex.fn.now());
    table
      .timestamp('updated_at', { useTz: true })
      .notNullable()
      .defaultTo(knex.fn.now());
    table.index(['group_id'], 'expenses_group_id_idx');
    table.index(['paid_by_user_id'], 'expenses_paid_by_user_id_idx');
  });
  await knex.raw(
    `ALTER TABLE expenses ADD CONSTRAINT expenses_amount_cents_check CHECK (amount_cents > 0)`,
  );
  await knex.raw(
    `ALTER TABLE expenses ADD CONSTRAINT expenses_split_type_check CHECK (split_type IN ('EQUAL','EXACT'))`,
  );

  await knex.schema.createTable('expense_splits', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table
      .uuid('expense_id')
      .notNullable()
      .references('id')
      .inTable('expenses')
      .onDelete('CASCADE');
    table
      .uuid('user_id')
      .notNullable()
      .references('id')
      .inTable('users');
    table.integer('position').notNullable();
    table.bigInteger('amount_cents').notNullable();
    table.unique(['expense_id', 'user_id']);
    table.index(['user_id'], 'expense_splits_user_id_idx');
  });
  await knex.raw(
    `ALTER TABLE expense_splits ADD CONSTRAINT expense_splits_amount_cents_check CHECK (amount_cents >= 0)`,
  );

  await knex.schema.createTable('settlement_batches', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.text('request_id').notNullable().unique();
    table
      .uuid('group_id')
      .notNullable()
      .references('id')
      .inTable('groups');
    table
      .uuid('actor_user_id')
      .notNullable()
      .references('id')
      .inTable('users');
    table
      .timestamp('created_at', { useTz: true })
      .notNullable()
      .defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('settlements', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table
      .uuid('batch_id')
      .notNullable()
      .references('id')
      .inTable('settlement_batches');
    table
      .uuid('from_user_id')
      .notNullable()
      .references('id')
      .inTable('users');
    table
      .uuid('to_user_id')
      .notNullable()
      .references('id')
      .inTable('users');
    table.bigInteger('amount_cents').notNullable();
    table
      .timestamp('created_at', { useTz: true })
      .notNullable()
      .defaultTo(knex.fn.now());
    table.index(['batch_id'], 'settlements_batch_id_idx');
  });
  await knex.raw(
    `ALTER TABLE settlements ADD CONSTRAINT settlements_amount_cents_check CHECK (amount_cents > 0)`,
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('settlements');
  await knex.schema.dropTableIfExists('settlement_batches');
  await knex.schema.dropTableIfExists('expense_splits');
  await knex.schema.dropTableIfExists('expenses');
  await knex.schema.dropTableIfExists('categories');
}
