import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import type { Knex } from 'knex';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { hashPassword } from '../src/auth/crypto.js';
import { KNEX } from '../src/database/database.tokens.js';
import { SettlementsModule } from '../src/settlements/settlements.module.js';

const stamp = Date.now();
const aEmail = `settlements.a.${stamp}@example.com`;
const bEmail = `settlements.b.${stamp}@example.com`;
const cEmail = `settlements.c.${stamp}@example.com`;
const outsiderEmail = `settlements.outsider.${stamp}@example.com`;
const password = 'password123';
const categoryKey = `settlements-test-${stamp}`;

describe('Settlements preview (e2e)', () => {
  let app: INestApplication<App>;
  let db: Knex;
  const createdGroupIds: string[] = [];
  let categoryId: string;
  let aId: string;
  let bId: string;
  let cId: string;
  let groupId: string;

  beforeAll(async () => {
    // SettlementsModule is not registered in AppModule yet, so bootstrap a
    // test module that imports AppModule PLUS SettlementsModule explicitly.
    // Once the main agent registers SettlementsModule in app.module.ts, the
    // extra import here is redundant but harmless (Nest deduplicates it).
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule, SettlementsModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    db = app.get<Knex>(KNEX);

    const passwordHash = await hashPassword(password);
    await db('users').insert([
      {
        email: aEmail,
        name: 'Settlements A',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: bEmail,
        name: 'Settlements B',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: cEmail,
        name: 'Settlements C',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: outsiderEmail,
        name: 'Settlements Outsider',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
    ]);

    aId = await userIdByEmail(aEmail);
    bId = await userIdByEmail(bEmail);
    cId = await userIdByEmail(cEmail);

    const [category] = await db('categories')
      .insert({ key: categoryKey, name: 'Settlements Test' })
      .returning('*');
    categoryId = category.id as string;

    // A creates the group (becoming its first member), then B and C join.
    const agentA = await loginAgent(aEmail);
    const created = await agentA
      .post('/groups')
      .send({ name: 'Settlements Trip' })
      .expect(201);
    groupId = created.body.id as string;
    createdGroupIds.push(groupId);

    await db('group_members').insert([
      { group_id: groupId, user_id: bId },
      { group_id: groupId, user_id: cId },
    ]);

    // A paid 1000, split A400/B400/C200 -> nets A:+600, B:-400, C:-200.
    const [expense] = await db('expenses')
      .insert({
        group_id: groupId,
        description: 'A pays for all',
        amount_cents: 1000,
        split_type: 'EXACT',
        category_id: categoryId,
        paid_by_user_id: aId,
        spent_at: new Date(),
        created_by_user_id: aId,
      })
      .returning('*');
    await db('expense_splits').insert([
      { expense_id: expense.id, user_id: aId, position: 0, amount_cents: 400 },
      { expense_id: expense.id, user_id: bId, position: 1, amount_cents: 400 },
      { expense_id: expense.id, user_id: cId, position: 2, amount_cents: 200 },
    ]);
  });

  afterAll(async () => {
    if (createdGroupIds.length > 0) {
      // expenses (and their splits) and memberships cascade from groups.
      await db('groups').whereIn('id', createdGroupIds).delete();
    }
    await db('categories').where({ key: categoryKey }).delete();
    await db('users')
      .whereIn('email', [aEmail, bEmail, cEmail, outsiderEmail])
      .delete();
    await app.close();
  });

  async function loginAgent(email: string) {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ email, password }).expect(201);
    return agent;
  }

  async function userIdByEmail(email: string): Promise<string> {
    const user = await db('users').where({ email }).first();
    return user.id as string;
  }

  it('returns only the caller transfers for a debtor member', async () => {
    const agentB = await loginAgent(bEmail);

    const response = await agentB
      .get(`/groups/${groupId}/settlements/preview`)
      .expect(200);

    // Debtors order: B(-400) before C(-200); creditor A(+600).
    // Simplified: B->A 400, C->A 200. B only sees its own transfer.
    expect(response.body).toEqual({
      transfers: [{ fromUserId: bId, toUserId: aId, amountCents: 400 }],
    });

    // The creditor sees both incoming transfers, in the same order.
    const agentA = await loginAgent(aEmail);
    const previewA = await agentA
      .get(`/groups/${groupId}/settlements/preview`)
      .expect(200);
    expect(previewA.body).toEqual({
      transfers: [
        { fromUserId: bId, toUserId: aId, amountCents: 400 },
        { fromUserId: cId, toUserId: aId, amountCents: 200 },
      ],
    });
  });

  it('rejects an outsider with 403', async () => {
    const outsider = await loginAgent(outsiderEmail);
    await outsider.get(`/groups/${groupId}/settlements/preview`).expect(403);
  });
});
