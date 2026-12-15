import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import type { Knex } from 'knex';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { hashPassword } from '../src/auth/crypto.js';
import { KNEX } from '../src/database/database.tokens.js';

const stamp = Date.now();
const callerEmail = `people.caller.${stamp}@example.com`;
const searchableEmail = `searchable.${stamp}@example.com`;
const invitedEmail = `invited.${stamp}@example.com`;
const password = 'password123';

async function readLatestInviteToken(): Promise<string> {
  const directory = path.resolve(process.cwd(), 'var/mail');
  const files = await readdir(directory);
  const candidates = await Promise.all(
    files
      .filter((file) => file.endsWith('.eml'))
      .map(async (file) => {
        const fullPath = path.join(directory, file);
        return { fullPath, modified: (await stat(fullPath)).mtimeMs };
      }),
  );
  candidates.sort((a, b) => b.modified - a.modified);

  for (const { fullPath } of candidates) {
    const decoded = (await readFile(fullPath, 'utf8'))
      .replace(/=\r?\n/g, '')
      .replace(/=([0-9A-Fa-f]{2})/g, (_match, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16)),
      );
    const match = decoded.match(/accept-invite\?token=([^)\s"]+)/);
    if (match) {
      return match[1];
    }
  }
  throw new Error('No invite email found in var/mail');
}

describe('People and invitations (e2e)', () => {
  let app: INestApplication<App>;
  let db: Knex;
  let groupId: string;
  let callerId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    db = app.get<Knex>(KNEX);

    const passwordHash = await hashPassword(password);
    const [caller] = await db('users')
      .insert({
        email: callerEmail,
        name: 'Caller Person',
        status: 'ACTIVE',
        password_hash: passwordHash,
        email_verified_at: new Date(),
      })
      .returning('id');
    callerId = caller.id;
    await db('users').insert({
      email: searchableEmail,
      name: 'Searchable Person',
      status: 'ACTIVE',
      password_hash: passwordHash,
      email_verified_at: new Date(),
    });

    const [group] = await db('groups')
      .insert({ type: 'GROUP', name: 'E2E Group' })
      .returning('id');
    groupId = group.id;
    await db('group_members').insert({ group_id: groupId, user_id: callerId });
  });

  afterAll(async () => {
    await db('groups').where({ id: groupId }).delete();
    await db('users')
      .whereIn('email', [callerEmail, searchableEmail, invitedEmail])
      .delete();
    await app.close();
  });

  async function loginAgent() {
    const agent = request.agent(app.getHttpServer());
    await agent
      .post('/auth/login')
      .send({ email: callerEmail, password })
      .expect(201);
    return agent;
  }

  it('requires authentication and a minimum query for search', async () => {
    await request(app.getHttpServer())
      .get('/users/search?q=searchable')
      .expect(401);

    const agent = await loginAgent();
    await agent.get('/users/search?q=s').expect(400);

    const found = await agent.get('/users/search?q=searchable').expect(200);
    expect(found.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ email: searchableEmail, status: 'ACTIVE' }),
      ]),
    );

    const exact = await agent
      .get(`/users/search?q=${encodeURIComponent(searchableEmail)}`)
      .expect(200);
    expect(exact.body).toHaveLength(1);
    expect(exact.body[0].email).toBe(searchableEmail);
  });

  it('invites by email with group membership and claims the shadow user on accept', async () => {
    const agent = await loginAgent();

    const invited = await agent
      .post('/invitations')
      .send({ email: invitedEmail, groupId })
      .expect(201);
    expect(invited.body).toMatchObject({
      email: invitedEmail,
      status: 'INVITED',
      groupId,
    });
    const invitedUserId = invited.body.id as string;

    const membership = await db('group_members')
      .where({ group_id: groupId, user_id: invitedUserId })
      .whereNull('left_at')
      .first();
    expect(membership).toBeDefined();

    const token = await readLatestInviteToken();
    const accepted = await agent
      .post('/auth/accept-invite')
      .send({ token, name: 'Invited Person', password: 'password123' })
      .expect(201);
    expect(accepted.body).toMatchObject({
      id: invitedUserId,
      email: invitedEmail,
      name: 'Invited Person',
      status: 'ACTIVE',
    });

    const duplicates = await db('users').where({ email: invitedEmail });
    expect(duplicates).toHaveLength(1);

    const claimedMembership = await db('group_members')
      .where({ group_id: groupId, user_id: invitedUserId })
      .whereNull('left_at')
      .first();
    expect(claimedMembership).toBeDefined();
  });

  it('rejects inviting an existing account owner', async () => {
    const agent = await loginAgent();

    await agent
      .post('/invitations')
      .send({ email: searchableEmail })
      .expect(409);
  });
});
