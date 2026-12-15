import type { Knex } from 'knex';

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

export async function seed(knex: Knex): Promise<void> {
  await knex('categories').insert(CATEGORIES).onConflict('key').ignore();
}
