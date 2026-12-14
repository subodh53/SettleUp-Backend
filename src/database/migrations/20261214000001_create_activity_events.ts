import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('activity_events', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.uuid('actor_user_id').notNullable();
    table.text('action').notNullable();
    table.uuid('group_id').nullable();
    table.jsonb('metadata').notNullable().defaultTo('{}');
    table
      .timestamp('created_at', { useTz: true })
      .notNullable()
      .defaultTo(knex.fn.now());

    table.index(['group_id'], 'activity_events_group_id_idx');
    table.index(['actor_user_id'], 'activity_events_actor_user_id_idx');
    table.index(['created_at'], 'activity_events_created_at_idx');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('activity_events');
}
