import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import type { Knex } from 'knex';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { hashPassword } from '../src/auth/crypto.js';
import { KNEX } from '../src/database/database.tokens.js';

const stamp = Date.now();
const callerEmail = `groups.caller.${stamp}@example.com`;
const otherEmail = `groups.other.${stamp}@example.com`;
const outsiderEmail = `groups.outsider.${stamp}@example.com`;
const password = 'password123';

describe('Groups (e2e)', () => {
  let app: INestApplication<App>;
  let db: Knex;
  const createdGroupIds: string[] = [];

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
        name: 'Group Caller',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: otherEmail,
        name: 'Group Other',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
      {
        email: outsiderEmail,
        name: 'Group Outsider',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      },
    ]);
  });

  afterAll(async () => {
    await db('groups').whereIn('id', createdGroupIds).delete();
    await db('users')
      .whereIn('email', [callerEmail, otherEmail, outsiderEmail])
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

  it('creates a named GROUP, lists it, and shows its detail to a member', async () => {
    const agent = await loginAgent(callerEmail);

    const created = await agent
      .post('/groups')
      .send({ name: 'Trip to Oslo' })
      .expect(201);
    createdGroupIds.push(created.body.id);
    expect(created.body).toMatchObject({
      type: 'GROUP',
      name: 'Trip to Oslo',
      memberCount: 1,
    });

    const membership = await db('group_members')
      .where({ group_id: created.body.id, user_id: await userIdByEmail(callerEmail) })
      .whereNull('left_at')
      .first();
    expect(membership).toBeDefined();

    const list = await agent.get('/groups').expect(200);
    expect(list.body).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: created.body.id })]),
    );

    const detail = await agent.get(`/groups/${created.body.id}`).expect(200);
    expect(detail.body.members).toHaveLength(1);
    expect(detail.body.members[0].email).toBe(callerEmail);
  });

  it('creates a DIRECT once and reuses it for the same pair', async () => {
    const agent = await loginAgent(callerEmail);
    const otherId = await userIdByEmail(otherEmail);

    const first = await agent.post('/groups').send({ otherUserId: otherId }).expect(201);
    createdGroupIds.push(first.body.id);
    expect(first.body.type).toBe('DIRECT');
    expect(first.body.name).toContain('split with');
    expect(first.body.memberCount).toBe(2);

    const second = await agent.post('/groups').send({ otherUserId: otherId }).expect(201);
    expect(second.body.id).toBe(first.body.id);

    const detail = await agent.get(`/groups/${first.body.id}`).expect(200);
    expect(detail.body.members.map((m: { email: string }) => m.email).sort()).toEqual(
      [callerEmail, otherEmail].sort(),
    );
  });

  it('concurrent DIRECT creation for a pair yields a single group', async () => {
    const agent = await loginAgent(callerEmail);
    const outsiderId = await userIdByEmail(outsiderEmail);

    const [a, b] = await Promise.all([
      agent.post('/groups').send({ otherUserId: outsiderId }),
      agent.post('/groups').send({ otherUserId: outsiderId }),
    ]);

    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(a.body.id).toBe(b.body.id);
    createdGroupIds.push(a.body.id);

    const callerId = await userIdByEmail(callerEmail);
    const directKey = [callerId, outsiderId].sort().join(':');
    const rows = await db('groups').where({ direct_key: directKey });
    expect(rows).toHaveLength(1);
  });

  it('rejects empty creation, unauthenticated access, and non-member detail', async () => {
    const agent = await loginAgent(callerEmail);
    await agent.post('/groups').send({}).expect(400);

    await request(app.getHttpServer()).get('/groups').expect(401);

    const outsider = await loginAgent(outsiderEmail);
    await outsider.get(`/groups/${createdGroupIds[0]}`).expect(403);
  });
});
