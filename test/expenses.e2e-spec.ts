import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import type { Knex } from 'knex';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { hashPassword } from '../src/auth/crypto.js';
import { KNEX } from '../src/database/database.tokens.js';
import { seed as seedCategories } from '../src/database/seeds/categories.seed.js';

const stamp = Date.now();
const callerEmail = `expenses.caller.${stamp}@example.com`;
const otherEmail = `expenses.other.${stamp}@example.com`;
const password = 'password123';

describe('Expenses (e2e)', () => {
  let app: INestApplication<App>;
  let db: Knex;
  const createdGroupIds: string[] = [];
  let groupId: string;
  let callerId: string;
  let otherId: string;
  let equalExpenseId: string;
  let exactExpenseId: string;
  let toDeleteExpenseId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    db = app.get<Knex>(KNEX);

    await seedCategories(db);

    const passwordHash = await hashPassword(password);
    await db('users').insert([
      {
        email: callerEmail,
        name: 'Expenses Caller',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: otherEmail,
        name: 'Expenses Other',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
    ]);

    callerId = await userIdByEmail(callerEmail);
    otherId = await userIdByEmail(otherEmail);

    const agent = await loginAgent(callerEmail);
    const created = await agent
      .post('/groups')
      .send({ name: 'Expenses Trip' })
      .expect(201);
    groupId = created.body.id as string;
    createdGroupIds.push(groupId);

    await db('group_members').insert({ group_id: groupId, user_id: otherId });
  });

  afterAll(async () => {
    if (createdGroupIds.length > 0) {
      // expenses.group_id cascades (and expense_splits from expenses).
      await db('groups').whereIn('id', createdGroupIds).delete();
    }
    await db('users').whereIn('email', [callerEmail, otherEmail]).delete();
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

  it('lists seeded categories for an authenticated user', async () => {
    const agent = await loginAgent(callerEmail);
    const response = await agent.get('/categories').expect(200);
    const keys = (response.body as Array<{ key: string }>).map((c) => c.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'food',
        'groceries',
        'transport',
        'housing',
        'utilities',
        'fun',
        'health',
        'shopping',
        'travel',
        'other',
      ]),
    );
    const otherCategory = (response.body as Array<{ key: string; id: string }>).find(
      (c) => c.key === 'other',
    );
    expect(otherCategory).toBeDefined();
  });

  it('creates an EQUAL expense with remainder at position 0 and the fallback category', async () => {
    const agent = await loginAgent(callerEmail);

    const created = await agent
      .post(`/groups/${groupId}/expenses`)
      .send({
        description: 'Dinner',
        amountCents: 101,
        paidByUserId: callerId,
        splitType: 'EQUAL',
        spentAt: new Date().toISOString(),
        participants: [{ userId: callerId }, { userId: otherId }],
      })
      .expect(201);

    equalExpenseId = created.body.id as string;
    expect(created.body).toMatchObject({
      groupId,
      description: 'Dinner',
      amountCents: 101,
      splitType: 'EQUAL',
      paidByUserId: callerId,
      createdByUserId: callerId,
      version: 1,
      lockedAt: null,
    });
    expect(created.body.splits).toEqual([
      { userId: callerId, position: 0, amountCents: 51 },
      { userId: otherId, position: 1, amountCents: 50 },
    ]);
    expect(
      created.body.splits.reduce(
        (sum: number, s: { amountCents: number }) => sum + s.amountCents,
        0,
      ),
    ).toBe(101);

    const fallback = await db('categories').where({ key: 'other' }).first();
    expect(created.body.categoryId).toBe(fallback.id);
  });

  it('creates an EXACT expense and rejects an EXACT expense with a bad sum', async () => {
    const agent = await loginAgent(callerEmail);
    const food = await db('categories').where({ key: 'food' }).first();

    const created = await agent
      .post(`/groups/${groupId}/expenses`)
      .send({
        description: 'Exact groceries',
        amountCents: 1000,
        categoryId: food.id,
        paidByUserId: otherId,
        splitType: 'EXACT',
        spentAt: new Date().toISOString(),
        participants: [
          { userId: callerId, amountCents: 300 },
          { userId: otherId, amountCents: 700 },
        ],
      })
      .expect(201);

    exactExpenseId = created.body.id as string;
    expect(created.body.splits).toEqual([
      { userId: callerId, position: 0, amountCents: 300 },
      { userId: otherId, position: 1, amountCents: 700 },
    ]);
    expect(created.body.categoryId).toBe(food.id);

    await agent
      .post(`/groups/${groupId}/expenses`)
      .send({
        description: 'Bad exact',
        amountCents: 1000,
        paidByUserId: callerId,
        splitType: 'EXACT',
        spentAt: new Date().toISOString(),
        participants: [
          { userId: callerId, amountCents: 300 },
          { userId: otherId, amountCents: 600 },
        ],
      })
      .expect(400);
  });

  it('excludes a soft-deleted expense from the list', async () => {
    const agent = await loginAgent(callerEmail);

    const created = await agent
      .post(`/groups/${groupId}/expenses`)
      .send({
        description: 'To delete',
        amountCents: 200,
        paidByUserId: callerId,
        splitType: 'EQUAL',
        spentAt: new Date().toISOString(),
        participants: [{ userId: callerId }, { userId: otherId }],
      })
      .expect(201);
    toDeleteExpenseId = created.body.id as string;

    await agent.delete(`/expenses/${toDeleteExpenseId}`).expect(204);

    const list = await agent.get(`/groups/${groupId}/expenses`).expect(200);
    const ids = (list.body as Array<{ id: string }>).map((e) => e.id);
    expect(ids).not.toContain(toDeleteExpenseId);
    expect(ids).toEqual(
      expect.arrayContaining([equalExpenseId, exactExpenseId]),
    );
  });

  it('patches an expense as its creator, bumping the version and replacing splits', async () => {
    const agent = await loginAgent(callerEmail);

    const patched = await agent
      .patch(`/expenses/${exactExpenseId}`)
      .send({
        version: 1,
        description: 'Exact groceries (updated)',
        amountCents: 2000,
        participants: [
          { userId: callerId, amountCents: 500 },
          { userId: otherId, amountCents: 1500 },
        ],
      })
      .expect(200);

    expect(patched.body.version).toBe(2);
    expect(patched.body.description).toBe('Exact groceries (updated)');
    expect(patched.body.amountCents).toBe(2000);
    expect(patched.body.splits).toEqual([
      { userId: callerId, position: 0, amountCents: 500 },
      { userId: otherId, position: 1, amountCents: 1500 },
    ]);
  });

  it('rejects a patch by another member with 403', async () => {
    const otherAgent = await loginAgent(otherEmail);
    await otherAgent
      .patch(`/expenses/${exactExpenseId}`)
      .send({ description: 'Hijack' })
      .expect(403);
  });

  it('deletes an expense with 204, rejects a second delete with 409, and hides it from the list', async () => {
    const agent = await loginAgent(callerEmail);

    await agent.delete(`/expenses/${exactExpenseId}`).expect(204);
    await agent.delete(`/expenses/${exactExpenseId}`).expect(409);

    const list = await agent.get(`/groups/${groupId}/expenses`).expect(200);
    const ids = (list.body as Array<{ id: string }>).map((e) => e.id);
    expect(ids).not.toContain(exactExpenseId);
    expect(ids).toContain(equalExpenseId);
  });
});
