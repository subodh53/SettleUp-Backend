import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import type { Knex } from 'knex';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { hashPassword } from '../src/auth/crypto.js';
import { KNEX } from '../src/database/database.tokens.js';

const stamp = Date.now();
const callerEmail = `analytics.caller.${stamp}@example.com`;
const otherEmail = `analytics.other.${stamp}@example.com`;
const password = 'password123';
const foodKey = `food-${stamp}`;
const otherKey = `other-${stamp}`;

interface SplitSeed {
  userId: string;
  amountCents: number;
}

interface ExpenseSeed {
  description: string;
  amountCents: number;
  categoryId: string;
  paidByUserId: string;
  spentAt: string;
  splits: SplitSeed[];
  deletedAt?: Date | null;
}

describe('Analytics (e2e)', () => {
  let app: INestApplication<App>;
  let db: Knex;
  let callerId: string;
  let otherId: string;
  let foodCategoryId: string;
  let otherCategoryId: string;
  let groupId: string;

  async function userIdByEmail(email: string): Promise<string> {
    const user = await db('users').where({ email }).first();
    return user.id as string;
  }

  async function insertExpense(seed: ExpenseSeed): Promise<string> {
    const [expense] = await db('expenses')
      .insert({
        group_id: groupId,
        description: seed.description,
        amount_cents: seed.amountCents,
        split_type: 'EXACT',
        category_id: seed.categoryId,
        paid_by_user_id: seed.paidByUserId,
        spent_at: new Date(seed.spentAt),
        created_by_user_id: seed.paidByUserId,
        deleted_at: seed.deletedAt ?? null,
      })
      .returning('id');
    if (seed.splits.length > 0) {
      await db('expense_splits').insert(
        seed.splits.map((split, index) => ({
          expense_id: expense.id,
          user_id: split.userId,
          position: index,
          amount_cents: split.amountCents,
        })),
      );
    }
    return expense.id as string;
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    db = app.get<Knex>(KNEX);

    const passwordHash = await hashPassword(password);
    await db('users').insert([
      {
        email: callerEmail,
        name: 'Analytics Caller',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: otherEmail,
        name: 'Analytics Other',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
    ]);
    callerId = await userIdByEmail(callerEmail);
    otherId = await userIdByEmail(otherEmail);

    const [food] = await db('categories')
      .insert({ key: foodKey, name: 'Food' })
      .returning('id');
    foodCategoryId = food.id as string;
    const [other] = await db('categories')
      .insert({ key: otherKey, name: 'Other' })
      .returning('id');
    otherCategoryId = other.id as string;

    const [group] = await db('groups')
      .insert({ type: 'GROUP', name: `Analytics ${stamp}` })
      .returning('id');
    groupId = group.id as string;

    await insertExpense({
      description: 'November food',
      amountCents: 2000,
      categoryId: foodCategoryId,
      paidByUserId: callerId,
      spentAt: '2026-11-15T12:00:00.000Z',
      splits: [
        { userId: callerId, amountCents: 1000 },
        { userId: otherId, amountCents: 1000 },
      ],
    });
    await insertExpense({
      description: 'December food',
      amountCents: 1000,
      categoryId: foodCategoryId,
      paidByUserId: otherId,
      spentAt: '2026-12-10T12:00:00.000Z',
      splits: [
        { userId: callerId, amountCents: 700 },
        { userId: otherId, amountCents: 300 },
      ],
    });
    await insertExpense({
      description: 'December other',
      amountCents: 600,
      categoryId: otherCategoryId,
      paidByUserId: callerId,
      spentAt: '2026-12-20T12:00:00.000Z',
      splits: [{ userId: callerId, amountCents: 600 }],
    });
    await insertExpense({
      description: 'Deleted food',
      amountCents: 9999,
      categoryId: foodCategoryId,
      paidByUserId: callerId,
      spentAt: '2026-12-15T12:00:00.000Z',
      deletedAt: new Date(),
      splits: [{ userId: callerId, amountCents: 9999 }],
    });
    // Paid by the caller but split only to someone else: contributes 0.
    await insertExpense({
      description: 'Paid for other only',
      amountCents: 500,
      categoryId: otherCategoryId,
      paidByUserId: callerId,
      spentAt: '2026-11-20T12:00:00.000Z',
      splits: [{ userId: otherId, amountCents: 500 }],
    });
  });

  afterAll(async () => {
    if (groupId) {
      await db('expenses').where({ group_id: groupId }).delete();
      await db('groups').where({ id: groupId }).delete();
    }
    await db('categories').whereIn('id', [foodCategoryId, otherCategoryId].filter(Boolean)).delete();
    await db('users').whereIn('email', [callerEmail, otherEmail]).delete();
    await app.close();
  });

  async function loginAgent(email: string) {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ email, password }).expect(201);
    return agent;
  }

  it('returns category buckets ordered by amount descending, excluding deleted and payer-only expenses', async () => {
    const agent = await loginAgent(callerEmail);

    const response = await agent.get('/analytics/me').expect(200);

    expect(response.body).toEqual({
      totalCents: 2300,
      buckets: [
        { key: foodKey, label: 'Food', amountCents: 1700 },
        { key: otherKey, label: 'Other', amountCents: 600 },
      ],
    });
  });

  it('returns month buckets in UTC ascending order', async () => {
    const agent = await loginAgent(callerEmail);

    const response = await agent.get('/analytics/me?groupBy=month').expect(200);

    expect(response.body).toEqual({
      totalCents: 2300,
      buckets: [
        { key: '2026-11', label: '2026-11', amountCents: 1000 },
        { key: '2026-12', label: '2026-12', amountCents: 1300 },
      ],
    });
  });

  it('filters by spent_at date range', async () => {
    const agent = await loginAgent(callerEmail);

    const response = await agent
      .get('/analytics/me')
      .query({
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-31T23:59:59.999Z',
      })
      .expect(200);

    expect(response.body).toEqual({
      totalCents: 1300,
      buckets: [
        { key: foodKey, label: 'Food', amountCents: 700 },
        { key: otherKey, label: 'Other', amountCents: 600 },
      ],
    });
  });

  it('rejects invalid query params and unauthenticated access', async () => {
    await request(app.getHttpServer()).get('/analytics/me').expect(401);

    const agent = await loginAgent(callerEmail);
    await agent.get('/analytics/me?groupBy=week').expect(400);
    await agent.get('/analytics/me?from=not-a-date').expect(400);
    await agent
      .get('/analytics/me')
      .query({
        from: '2026-12-02T00:00:00.000Z',
        to: '2026-12-01T00:00:00.000Z',
      })
      .expect(400);
  });
});
