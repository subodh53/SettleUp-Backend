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
const emailA = `settlements.a.${stamp}@example.com`;
const emailB = `settlements.b.${stamp}@example.com`;
const emailC = `settlements.c.${stamp}@example.com`;
const password = 'password123';

describe('Settlement execution (e2e)', () => {
  let app: INestApplication<App>;
  let db: Knex;
  const createdGroupIds: string[] = [];
  let groupId: string;
  let userA: string;
  let userB: string;
  let userC: string;
  let sharedExpenseId: string;
  let acOnlyExpenseId: string;
  let batchId: string;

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
        email: emailA,
        name: 'Settlement A',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: emailB,
        name: 'Settlement B',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: emailC,
        name: 'Settlement C',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
    ]);

    userA = await userIdByEmail(emailA);
    userB = await userIdByEmail(emailB);
    userC = await userIdByEmail(emailC);

    const agentA = await loginAgent(emailA);
    const created = await agentA
      .post('/groups')
      .send({ name: 'Settlement Trip' })
      .expect(201);
    groupId = created.body.id as string;
    createdGroupIds.push(groupId);

    await db('group_members').insert([
      { group_id: groupId, user_id: userB },
      { group_id: groupId, user_id: userC },
    ]);
  });

  afterAll(async () => {
    if (createdGroupIds.length > 0) {
      const batches = await db('settlement_batches')
        .whereIn('group_id', createdGroupIds)
        .select('id');
      const batchIds = batches.map((b: { id: string }) => b.id);
      if (batchIds.length > 0) {
        await db('settlements').whereIn('batch_id', batchIds).delete();
        await db('settlement_batches').whereIn('id', batchIds).delete();
      }
      await db('groups').whereIn('id', createdGroupIds).delete();
    }
    await db('users').whereIn('email', [emailA, emailB, emailC]).delete();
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

  async function balanceOf(agent: ReturnType<typeof request.agent>, userId: string) {
    const response = await agent.get(`/groups/${groupId}/balances`).expect(200);
    const row = (response.body as Array<{ userId: string; netCents: number }>).find(
      (b) => b.userId === userId,
    );
    return row?.netCents;
  }

  it('creates expenses via the API (A pays 1000 split 400/400/200, plus an A/C-only expense)', async () => {
    const agentA = await loginAgent(emailA);

    const shared = await agentA
      .post(`/groups/${groupId}/expenses`)
      .send({
        description: 'Shared dinner',
        amountCents: 1000,
        paidByUserId: userA,
        splitType: 'EXACT',
        spentAt: new Date().toISOString(),
        participants: [
          { userId: userA, amountCents: 400 },
          { userId: userB, amountCents: 400 },
          { userId: userC, amountCents: 200 },
        ],
      })
      .expect(201);
    sharedExpenseId = shared.body.id as string;

    const acOnly = await agentA
      .post(`/groups/${groupId}/expenses`)
      .send({
        description: 'A and C only',
        amountCents: 200,
        paidByUserId: userA,
        splitType: 'EXACT',
        spentAt: new Date().toISOString(),
        participants: [
          { userId: userA, amountCents: 100 },
          { userId: userC, amountCents: 100 },
        ],
      })
      .expect(201);
    acOnlyExpenseId = acOnly.body.id as string;

    // The second expense shifts A/C, but B still owes A exactly 400.
    expect(await balanceOf(agentA, userB)).toBe(-400);
  });

  it('executes a settlement for B, persisting batch/transfer, zeroing B and locking only B expenses', async () => {
    const agentB = await loginAgent(emailB);

    const response = await agentB
      .post(`/groups/${groupId}/settlements`)
      .send({ requestId: 'req-1' })
      .expect(201);

    batchId = response.body.batchId as string;
    expect(response.body).toMatchObject({
      requestId: 'req-1',
      groupId,
      transfers: [
        { fromUserId: userB, toUserId: userA, amountCents: 400 },
      ],
      lockedCount: 1,
    });
    expect(batchId).toBeTruthy();

    const batch = await db('settlement_batches').where({ id: batchId }).first();
    expect(batch).toMatchObject({
      request_id: 'req-1',
      group_id: groupId,
      actor_user_id: userB,
    });

    const rows = await db('settlements').where({ batch_id: batchId });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      from_user_id: userB,
      to_user_id: userA,
      amount_cents: '400',
    });

    expect(await balanceOf(agentB, userB)).toBe(0);

    const shared = await db('expenses').where({ id: sharedExpenseId }).first();
    expect(shared.locked_at).not.toBeNull();
    const acOnly = await db('expenses').where({ id: acOnlyExpenseId }).first();
    expect(acOnly.locked_at).toBeNull();
  });

  it('rejection: reusing req-1 as a different actor conflicts with 409', async () => {
    const agentC = await loginAgent(emailC);
    await agentC
      .post(`/groups/${groupId}/settlements`)
      .send({ requestId: 'req-1' })
      .expect(409);
  });

  it('replays the same requestId with the same batch and no new rows', async () => {
    const agentB = await loginAgent(emailB);

    const response = await agentB
      .post(`/groups/${groupId}/settlements`)
      .send({ requestId: 'req-1' })
      .expect(201);

    expect(response.body).toMatchObject({
      requestId: 'req-1',
      groupId,
      batchId,
      transfers: [
        { fromUserId: userB, toUserId: userA, amountCents: 400 },
      ],
      lockedCount: 1,
    });

    const batches = await db('settlement_batches').where({ request_id: 'req-1' });
    expect(batches).toHaveLength(1);
    const rows = await db('settlements').where({ batch_id: batchId });
    expect(rows).toHaveLength(1);
  });

  it('rejects an invalid requestId with 400', async () => {
    const agentB = await loginAgent(emailB);
    await agentB
      .post(`/groups/${groupId}/settlements`)
      .send({})
      .expect(400);
    await agentB
      .post(`/groups/${groupId}/settlements`)
      .send({ requestId: '' })
      .expect(400);
  });

  it('rejects a backdated expense create with 400 but allows a future-dated one', async () => {
    const agentA = await loginAgent(emailA);

    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    await agentA
      .post(`/groups/${groupId}/expenses`)
      .send({
        description: 'Backdated',
        amountCents: 100,
        paidByUserId: userA,
        splitType: 'EQUAL',
        spentAt: yesterday,
        participants: [{ userId: userA }],
      })
      .expect(400);

    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await agentA
      .post(`/groups/${groupId}/expenses`)
      .send({
        description: 'Future',
        amountCents: 100,
        paidByUserId: userA,
        splitType: 'EQUAL',
        spentAt: tomorrow,
        participants: [{ userId: userA }],
      })
      .expect(201);
  });

  it('rejects editing a locked expense with 409', async () => {
    const agentA = await loginAgent(emailA);
    await agentA
      .patch(`/expenses/${sharedExpenseId}`)
      .send({ description: 'Too late' })
      .expect(409);
  });
});
