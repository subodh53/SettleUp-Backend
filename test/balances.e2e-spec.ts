import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import type { Knex } from 'knex';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { hashPassword } from '../src/auth/crypto.js';
import { KNEX } from '../src/database/database.tokens.js';

const stamp = Date.now();
const callerEmail = `balances.caller.${stamp}@example.com`;
const otherEmail = `balances.other.${stamp}@example.com`;
const thirdEmail = `balances.third.${stamp}@example.com`;
const outsiderEmail = `balances.outsider.${stamp}@example.com`;
const password = 'password123';
const categoryKey = `balances-test-${stamp}`;

describe('Balances (e2e)', () => {
  let app: INestApplication<App>;
  let db: Knex;
  const createdGroupIds: string[] = [];
  const createdBatchIds: string[] = [];
  let categoryId: string;
  let callerId: string;
  let otherId: string;
  let thirdId: string;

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
        name: 'Balances Caller',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: otherEmail,
        name: 'Balances Other',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: thirdEmail,
        name: 'Balances Third',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: outsiderEmail,
        name: 'Balances Outsider',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
    ]);

    callerId = await userIdByEmail(callerEmail);
    otherId = await userIdByEmail(otherEmail);
    thirdId = await userIdByEmail(thirdEmail);

    const [category] = await db('categories')
      .insert({ key: categoryKey, name: 'Balances Test' })
      .returning('*');
    categoryId = category.id as string;
  });

  afterAll(async () => {
    if (createdBatchIds.length > 0) {
      await db('settlements').whereIn('batch_id', createdBatchIds).delete();
      await db('settlement_batches').whereIn('id', createdBatchIds).delete();
    }
    if (createdGroupIds.length > 0) {
      // expenses (and their splits) cascade from groups.
      await db('groups').whereIn('id', createdGroupIds).delete();
    }
    await db('categories').where({ key: categoryKey }).delete();
    await db('users')
      .whereIn('email', [callerEmail, otherEmail, thirdEmail, outsiderEmail])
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

  async function insertExpense(input: {
    groupId: string;
    description: string;
    amountCents: number;
    paidByUserId: string;
    splits: Array<{ userId: string; position: number; amountCents: number }>;
    deletedAt?: Date;
  }): Promise<string> {
    const [expense] = await db('expenses')
      .insert({
        group_id: input.groupId,
        description: input.description,
        amount_cents: input.amountCents,
        split_type: 'EXACT',
        category_id: categoryId,
        paid_by_user_id: input.paidByUserId,
        spent_at: new Date(),
        created_by_user_id: input.paidByUserId,
        deleted_at: input.deletedAt ?? null,
      })
      .returning('*');
    if (input.splits.length > 0) {
      await db('expense_splits').insert(
        input.splits.map((split) => ({
          expense_id: expense.id,
          user_id: split.userId,
          position: split.position,
          amount_cents: split.amountCents,
        })),
      );
    }
    return expense.id as string;
  }

  it('returns exact zero-sum nets per member (including a former member) and 403 for an outsider', async () => {
    const agent = await loginAgent(callerEmail);

    const created = await agent
      .post('/groups')
      .send({ name: 'Balances Trip' })
      .expect(201);
    const groupId = created.body.id as string;
    createdGroupIds.push(groupId);

    await db('group_members').insert([
      { group_id: groupId, user_id: otherId },
      // Former member: balances must still include them.
      { group_id: groupId, user_id: thirdId, left_at: new Date() },
    ]);

    // Paid: caller 9000, other 6000, third 3000 (total 18000)
    // Split: caller 6000, other 9000, third 3000 (total 18000)
    await insertExpense({
      groupId,
      description: 'Caller pays for all',
      amountCents: 9000,
      paidByUserId: callerId,
      splits: [
        { userId: callerId, position: 0, amountCents: 3000 },
        { userId: otherId, position: 1, amountCents: 3000 },
        { userId: thirdId, position: 2, amountCents: 3000 },
      ],
    });
    await insertExpense({
      groupId,
      description: 'Other pays',
      amountCents: 6000,
      paidByUserId: otherId,
      splits: [
        { userId: callerId, position: 0, amountCents: 2000 },
        { userId: otherId, position: 1, amountCents: 4000 },
        { userId: thirdId, position: 2, amountCents: 0 },
      ],
    });
    await insertExpense({
      groupId,
      description: 'Third pays',
      amountCents: 3000,
      paidByUserId: thirdId,
      splits: [
        { userId: callerId, position: 0, amountCents: 1000 },
        { userId: otherId, position: 1, amountCents: 2000 },
        { userId: thirdId, position: 2, amountCents: 0 },
      ],
    });
    // Deleted expense must be ignored for both paid and split totals.
    await insertExpense({
      groupId,
      description: 'Deleted expense',
      amountCents: 9999,
      paidByUserId: callerId,
      splits: [{ userId: callerId, position: 0, amountCents: 9999 }],
      deletedAt: new Date(),
    });

    const [batch] = await db('settlement_batches')
      .insert({
        request_id: `balances-batch-${stamp}`,
        group_id: groupId,
        actor_user_id: callerId,
      })
      .returning('*');
    createdBatchIds.push(batch.id as string);
    await db('settlements').insert([
      {
        batch_id: batch.id,
        from_user_id: otherId,
        to_user_id: callerId,
        amount_cents: 2000,
      },
      {
        batch_id: batch.id,
        from_user_id: thirdId,
        to_user_id: otherId,
        amount_cents: 1000,
      },
    ]);

    const response = await agent.get(`/groups/${groupId}/balances`).expect(200);
    const balances = response.body as Array<{
      userId: string;
      name: string;
      email: string;
      netCents: number;
    }>;

    expect(balances).toHaveLength(3);
    const byUserId = new Map(balances.map((b) => [b.userId, b]));
    // caller: 9000 - 6000 + 0 - 2000 = 1000
    expect(byUserId.get(callerId)).toMatchObject({
      email: callerEmail,
      netCents: 1000,
    });
    // other: 6000 - 9000 + 2000 - 1000 = -2000
    expect(byUserId.get(otherId)).toMatchObject({
      email: otherEmail,
      netCents: -2000,
    });
    // third: 3000 - 3000 + 1000 - 0 = 1000
    expect(byUserId.get(thirdId)).toMatchObject({
      email: thirdEmail,
      netCents: 1000,
    });
    for (const balance of balances) {
      expect(typeof balance.netCents).toBe('number');
    }
    expect(balances.reduce((sum, b) => sum + b.netCents, 0)).toBe(0);

    const outsider = await loginAgent(outsiderEmail);
    await outsider.get(`/groups/${groupId}/balances`).expect(403);
  });

  it('promotes a DIRECT to GROUP when a third member is added via the API', async () => {
    const agent = await loginAgent(callerEmail);

    const direct = await agent.post('/groups').send({ otherUserId: otherId }).expect(201);
    const groupId = direct.body.id as string;
    createdGroupIds.push(groupId);
    expect(direct.body.type).toBe('DIRECT');

    const added = await agent
      .post(`/groups/${groupId}/members`)
      .send({ userId: thirdId, name: 'Promoted Name' })
      .expect(201);

    expect(added.body.type).toBe('GROUP');
    expect(added.body.name).toBe('Promoted Name');
    expect(added.body.members).toHaveLength(3);
    expect(
      added.body.members.map((m: { email: string }) => m.email).sort(),
    ).toEqual([callerEmail, otherEmail, thirdEmail].sort());

    const row = await db('groups').where({ id: groupId }).first();
    expect(row.type).toBe('GROUP');
    expect(row.direct_key).toBeNull();
    expect(row.name).toBe('Promoted Name');

    const events = await db('activity_events')
      .where({ group_id: groupId, action: 'GROUP_PROMOTED' });
    expect(events).toHaveLength(1);
  });
});
