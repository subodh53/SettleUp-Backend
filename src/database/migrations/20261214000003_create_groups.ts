import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('groups', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.text('type').notNullable().defaultTo('GROUP');
    table.text('name').notNullable();
    table.text('direct_key');
    table.timestamp('archived_at', { useTz: true });
    table
      .timestamp('created_at', { useTz: true })
      .notNullable()
      .defaultTo(knex.fn.now());
    table
      .timestamp('updated_at', { useTz: true })
      .notNullable()
      .defaultTo(knex.fn.now());
  });
  await knex.raw(
    `ALTER TABLE groups ADD CONSTRAINT groups_type_check CHECK (type IN ('DIRECT','GROUP'))`,
  );
  await knex.raw(
    `CREATE UNIQUE INDEX groups_direct_key_active_unique ON groups (direct_key) WHERE direct_key IS NOT NULL AND archived_at IS NULL`,
  );

  await knex.schema.createTable('group_members', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table
      .uuid('group_id')
      .notNullable()
      .references('id')
      .inTable('groups')
      .onDelete('CASCADE');
    table
      .uuid('user_id')
      .notNullable()
      .references('id')
      .inTable('users')
      .onDelete('CASCADE');
    table
      .timestamp('joined_at', { useTz: true })
      .notNullable()
      .defaultTo(knex.fn.now());
    table.timestamp('left_at', { useTz: true });

    table.index(['user_id'], 'group_members_user_id_idx');
  });
  await knex.raw(
    `CREATE UNIQUE INDEX group_members_active_unique ON group_members (group_id, user_id) WHERE left_at IS NULL`,
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('group_members');
  await knex.schema.dropTableIfExists('groups');
}
