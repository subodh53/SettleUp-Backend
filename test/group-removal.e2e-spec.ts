import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import type { Knex } from 'knex';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { hashPassword } from '../src/auth/crypto.js';
import { KNEX } from '../src/database/database.tokens.js';

const stamp = Date.now();
const callerEmail = `removal.caller.${stamp}@example.com`;
const otherEmail = `removal.other.${stamp}@example.com`;
const thirdEmail = `removal.third.${stamp}@example.com`;
const outsiderEmail = `removal.outsider.${stamp}@example.com`;
const password = 'password123';
const categoryKey = `group-removal-test-${stamp}`;

describe('Group removal (e2e)', () => {
  let app: INestApplication<App>;
  let db: Knex;
  const createdGroupIds: string[] = [];
  let callerId: string;
  let otherId: string;
  let thirdId: string;
  let outsiderId: string;
  let categoryId: string;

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
        name: 'Removal Caller',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: otherEmail,
        name: 'Removal Other',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: thirdEmail,
        name: 'Removal Third',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: outsiderEmail,
        name: 'Removal Outsider',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
    ]);

    callerId = await userIdByEmail(callerEmail);
    otherId = await userIdByEmail(otherEmail);
    thirdId = await userIdByEmail(thirdEmail);
    outsiderId = await userIdByEmail(outsiderEmail);

    const [category] = await db('categories')
      .insert({ key: categoryKey, name: 'Group Removal Test' })
      .returning('*');
    categoryId = category.id as string;
  });

  afterAll(async () => {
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

  it('Test A: rejects removing a member with a nonzero balance (400) and an outsider (403)', async () => {
    const agent = await loginAgent(callerEmail);

    const direct = await agent.post('/groups').send({ otherUserId: otherId }).expect(201);
    const groupId = direct.body.id as string;
    createdGroupIds.push(groupId);
    expect(direct.body.type).toBe('DIRECT');

    // Caller paid 1000, split 500/500 -> other net -500.
    const [expense] = await db('expenses')
      .insert({
        group_id: groupId,
        description: 'Removal guard expense',
        amount_cents: 1000,
        split_type: 'EXACT',
        category_id: categoryId,
        paid_by_user_id: callerId,
        spent_at: new Date(),
        created_by_user_id: callerId,
      })
      .returning('*');
    await db('expense_splits').insert([
      { expense_id: expense.id, user_id: callerId, position: 0, amount_cents: 500 },
      { expense_id: expense.id, user_id: otherId, position: 1, amount_cents: 500 },
    ]);

    const outsider = await loginAgent(outsiderEmail);
    await outsider.delete(`/groups/${groupId}/members/${otherId}`).expect(403);
    expect(outsiderId).toBeDefined();

    await agent.delete(`/groups/${groupId}/members/${otherId}`).expect(400);

    const membership = await db('group_members')
      .where({ group_id: groupId, user_id: otherId })
      .first();
    expect(membership.left_at).toBeNull();

    const group = await db('groups').where({ id: groupId }).first();
    expect(group.archived_at).toBeNull();
  });

  it('Test B: removes a zero-balance member (204), archives the group, and allows self-removal from the archived group', async () => {
    const agent = await loginAgent(callerEmail);

    const direct = await agent.post('/groups').send({ otherUserId: thirdId }).expect(201);
    const groupId = direct.body.id as string;
    createdGroupIds.push(groupId);
    expect(direct.body.type).toBe('DIRECT');

    await agent.delete(`/groups/${groupId}/members/${thirdId}`).expect(204);

    const thirdMembership = await db('group_members')
      .where({ group_id: groupId, user_id: thirdId })
      .first();
    expect(thirdMembership.left_at).not.toBeNull();

    const group = await db('groups').where({ id: groupId }).first();
    expect(group.archived_at).not.toBeNull();

    const detail = await agent.get(`/groups/${groupId}`).expect(200);
    expect(detail.body.archivedAt).not.toBeNull();
    const thirdMember = detail.body.members.find(
      (m: { userId: string }) => m.userId === thirdId,
    );
    expect(thirdMember.leftAt).not.toBeNull();
    const callerMember = detail.body.members.find(
      (m: { userId: string }) => m.userId === callerId,
    );
    expect(callerMember.leftAt).toBeNull();

    // Self-removal: sole remaining active caller, zero balance, already archived.
    await agent.delete(`/groups/${groupId}/members/${callerId}`).expect(204);

    const callerMembership = await db('group_members')
      .where({ group_id: groupId, user_id: callerId })
      .first();
    expect(callerMembership.left_at).not.toBeNull();

    const archiveEvents = await db('activity_events').where({
      group_id: groupId,
      action: 'GROUP_ARCHIVED',
    });
    expect(archiveEvents).toHaveLength(1);
  });
});
