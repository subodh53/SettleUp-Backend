import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('groups', (table) => {
    table.specificType('currency', 'char(3)').notNullable().defaultTo('EUR');
  });
  await knex.schema.alterTable('users', (table) => {
    table.specificType('default_currency', 'char(3)').notNullable().defaultTo('EUR');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('groups', (table) => {
    table.dropColumn('currency');
  });
  await knex.schema.alterTable('users', (table) => {
    table.dropColumn('default_currency');
  });
}
