import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import type { Knex } from 'knex';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { hashPassword } from '../src/auth/crypto.js';
import { KNEX } from '../src/database/database.tokens.js';

const stamp = Date.now();
const verifiedEmail = `login.user.${stamp}@example.com`;
const unverifiedEmail = `unverified.${stamp}@example.com`;
const password = 'password123';

describe('Auth (e2e)', () => {
  let app: INestApplication<App>;
  let db: Knex;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    db = app.get<Knex>(KNEX);

    const passwordHash = await hashPassword(password);
    await db('users').insert({
      email: verifiedEmail,
      name: 'Login User',
      status: 'ACTIVE',
      password_hash: passwordHash,
      email_verified_at: new Date(),
    });
    await db('users').insert({
      email: unverifiedEmail,
      name: 'Pending User',
      status: 'INVITED',
      password_hash: passwordHash,
    });
  });

  afterAll(async () => {
    await db('users')
      .whereIn('email', [verifiedEmail, unverifiedEmail])
      .delete();
    await app.close();
  });

  it('logs in, returns the profile, and revokes the session on logout', async () => {
    const agent = request.agent(app.getHttpServer());

    const login = await agent
      .post('/auth/login')
      .send({ email: verifiedEmail, password })
      .expect(201);
    expect(login.body).toMatchObject({ email: verifiedEmail, status: 'ACTIVE' });
    expect(login.headers['set-cookie']?.join()).toContain('sid=');
    expect(login.headers['set-cookie']?.join()).toContain('HttpOnly');

    await agent.get('/auth/me').expect(200).expect((res) => {
      expect(res.body.email).toBe(verifiedEmail);
    });

    await agent.post('/auth/logout').expect(204);
    await agent.get('/auth/me').expect(401);
  });

  it('rejects login for an unverified user and for a wrong password', async () => {
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: unverifiedEmail, password })
      .expect(401);

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: verifiedEmail, password: 'wrong-password' })
      .expect(401);
  });

  it('rejects /auth/me without a session cookie', async () => {
    await request(app.getHttpServer()).get('/auth/me').expect(401);
  });
});
