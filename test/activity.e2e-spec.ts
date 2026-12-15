import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import type { Knex } from 'knex';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { hashPassword } from '../src/auth/crypto.js';
import { KNEX } from '../src/database/database.tokens.js';

const stamp = Date.now();
const callerEmail = `activity.caller.${stamp}@example.com`;
const formerEmail = `activity.former.${stamp}@example.com`;
const outsiderEmail = `activity.outsider.${stamp}@example.com`;
const password = 'password123';

describe('Activity feeds (e2e)', () => {
  let app: INestApplication<App>;
  let db: Knex;
  const createdGroupIds: string[] = [];
  const createdEventIds: string[] = [];
  const userIds: string[] = [];
  let groupId: string;
  let oldestId: string;
  let middleId: string;
  let newestId: string;
  let unrelatedId: string;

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
        name: 'Activity Caller',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: formerEmail,
        name: 'Activity Former',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: outsiderEmail,
        name: 'Activity Outsider',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
    ]);

    const users = await db('users')
      .whereIn('email', [callerEmail, formerEmail, outsiderEmail])
      .select('id', 'email');
    const byEmail = new Map(users.map((u: { email: string; id: string }) => [u.email, u.id]));
    const callerId = byEmail.get(callerEmail) as string;
    const formerId = byEmail.get(formerEmail) as string;
    const outsiderId = byEmail.get(outsiderEmail) as string;
    userIds.push(callerId, formerId, outsiderId);

    const [group] = await db('groups')
      .insert({ type: 'GROUP', name: 'Activity Trip' })
      .returning('*');
    groupId = group.id as string;
    createdGroupIds.push(groupId);

    await db('group_members').insert([
      { group_id: groupId, user_id: callerId },
      {
        group_id: groupId,
        user_id: formerId,
        left_at: new Date('2026-01-05T00:00:00.000Z'),
      },
    ]);

    const events = await db('activity_events')
      .insert([
        {
          actor_user_id: callerId,
          action: 'GROUP_CREATED',
          group_id: groupId,
          metadata: { seq: 1 },
          created_at: new Date('2026-01-01T10:00:00.000Z'),
        },
        {
          actor_user_id: formerId,
          action: 'EXPENSE_CREATED',
          group_id: groupId,
          metadata: { seq: 2 },
          created_at: new Date('2026-01-02T10:00:00.000Z'),
        },
        {
          actor_user_id: callerId,
          action: 'MEMBER_ADDED',
          group_id: groupId,
          metadata: { seq: 3 },
          created_at: new Date('2026-01-03T10:00:00.000Z'),
        },
        {
          actor_user_id: outsiderId,
          action: 'UNRELATED_ACTION',
          group_id: null,
          metadata: { seq: 4 },
          created_at: new Date('2026-01-04T10:00:00.000Z'),
        },
      ])
      .returning('*');
    // insert().returning returns rows in insert order on pg
    [oldestId, middleId, newestId, unrelatedId] = events.map(
      (e: { id: string }) => e.id,
    );
    createdEventIds.push(oldestId, middleId, newestId, unrelatedId);
  });

  afterAll(async () => {
    if (db) {
      await db('activity_events')
        .whereIn('id', createdEventIds)
        .delete()
        .catch(() => undefined);
      await db('activity_events')
        .whereIn('actor_user_id', userIds)
        .delete()
        .catch(() => undefined);
      await db('group_members').whereIn('group_id', createdGroupIds).delete().catch(() => undefined);
      await db('groups').whereIn('id', createdGroupIds).delete().catch(() => undefined);
      await db('users')
        .whereIn('email', [callerEmail, formerEmail, outsiderEmail])
        .delete()
        .catch(() => undefined);
    }
    await app.close();
  });

  async function loginAgent(email: string) {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ email, password }).expect(201);
    return agent;
  }

  it('member group feed returns events ordered DESC with total and item shape', async () => {
    const agent = await loginAgent(callerEmail);
    const res = await agent.get(`/groups/${groupId}/activity`).expect(200);
    expect(res.body.total).toBe(3);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(20);
    expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([
      newestId,
      middleId,
      oldestId,
    ]);
    expect(res.body.items[0]).toMatchObject({
      id: newestId,
      actorUserId: expect.any(String),
      actorName: 'Activity Caller',
      actorEmail: callerEmail,
      action: 'MEMBER_ADDED',
      groupId,
      metadata: { seq: 3 },
    });
    expect(typeof res.body.items[0].createdAt).toBe('string');
    expect(res.body.items[1].actorEmail).toBe(formerEmail);
  });

  it('outsider gets 403 on group feed and does not see group events globally', async () => {
    const agent = await loginAgent(outsiderEmail);
    await agent.get(`/groups/${groupId}/activity`).expect(403);

    const global = await agent.get('/activity').expect(200);
    expect(global.body.items.map((i: { id: string }) => i.id)).toEqual([
      unrelatedId,
    ]);
    expect(global.body.total).toBe(1);
  });

  it('former member gets 403 on non-archived group feed but global feed includes group events', async () => {
    const agent = await loginAgent(formerEmail);
    await agent.get(`/groups/${groupId}/activity`).expect(403);

    const global = await agent.get('/activity').expect(200);
    expect(global.body.total).toBe(3);
    expect(global.body.items.map((i: { id: string }) => i.id)).toEqual([
      newestId,
      middleId,
      oldestId,
    ]);
  });

  it('paginates with limit=1 while total stays correct', async () => {
    const agent = await loginAgent(callerEmail);
    const page1 = await agent
      .get(`/groups/${groupId}/activity?limit=1&page=1`)
      .expect(200);
    expect(page1.body.items).toHaveLength(1);
    expect(page1.body.items[0].id).toBe(newestId);
    expect(page1.body.total).toBe(3);
    expect(page1.body.limit).toBe(1);
    expect(page1.body.page).toBe(1);

    const page2 = await agent
      .get(`/groups/${groupId}/activity?limit=1&page=2`)
      .expect(200);
    expect(page2.body.items[0].id).toBe(middleId);
    expect(page2.body.total).toBe(3);
  });

  it('rejects unauthenticated access to both feeds', async () => {
    await request(app.getHttpServer())
      .get(`/groups/${groupId}/activity`)
      .expect(401);
    await request(app.getHttpServer()).get('/activity').expect(401);
  });

  it('former member can read group feed after the group is archived', async () => {
    await db('groups')
      .where({ id: groupId })
      .update({ archived_at: new Date('2026-01-06T00:00:00.000Z') });

    const agent = await loginAgent(formerEmail);
    const res = await agent.get(`/groups/${groupId}/activity`).expect(200);
    expect(res.body.total).toBe(3);
    expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([
      newestId,
      middleId,
      oldestId,
    ]);
  });
});
