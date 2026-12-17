import {
  BadRequestException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../database/database.tokens.js';
import type { UserRow } from '../database/rows.js';
import { AuthMailService } from '../mail/auth-mail.service.js';
import { EmailTokensRepository } from './email-tokens.repository.js';
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from './crypto.js';
import {
  isSupportedCurrency,
  resolveCurrency,
} from '../currency/currencies.js';
import type {
  AcceptInviteRequest,
  LoginRequest,
  RegisterRequest,
  UpdateProfileRequest,
  UserProfile,
} from './dto.js';
import { SessionsRepository } from './sessions.repository.js';
import { UsersRepository } from './users.repository.js';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function profile(user: UserRow): UserProfile {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    status: user.status,
    defaultCurrency: resolveCurrency(user.default_currency),
    emailVerifiedAt: user.email_verified_at?.toISOString() ?? null,
  };
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly users: UsersRepository,
    private readonly emailTokens: EmailTokensRepository,
    private readonly sessions: SessionsRepository,
    private readonly mail: AuthMailService,
  ) {}

  async register(dto: RegisterRequest): Promise<void> {
    const email = typeof dto?.email === 'string' ? dto.email.trim().toLowerCase() : '';
    const name = typeof dto?.name === 'string' ? dto.name.trim() : '';
    const password = dto?.password;
    if (!name) {
      throw new BadRequestException('Your name is required');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException('A valid email is required');
    }
    if (typeof password !== 'string' || password.length < 8) {
      throw new BadRequestException('A password of at least 8 characters is required');
    }

    const token = generateOpaqueToken();
    await this.knex.transaction(async (tx) => {
      const existing = await this.users.findByEmail(email, tx);
      if (existing && existing.password_hash) {
        throw new BadRequestException('An account already exists with this email');
      }
      let user: UserRow;
      if (existing) {
        const patch: Partial<UserRow> = {};
        if (!existing.password_hash) {
          patch.password_hash = await hashPassword(password);
        }
        if (!existing.name) {
          patch.name = name;
        }
        // Q17: a valid supplied code overwrites; missing/invalid leaves untouched.
        if (isSupportedCurrency(dto?.defaultCurrency)) {
          patch.default_currency = dto.defaultCurrency;
        }
        user = Object.keys(patch).length
          ? await this.users.update(existing.id, patch, tx)
          : existing;
      } else {
        user = await this.users.create(
          {
            email,
            name,
            passwordHash: await hashPassword(password),
            defaultCurrency: resolveCurrency(dto?.defaultCurrency),
          },
          tx,
        );
      }

      await this.emailTokens.invalidateUnused(user.id, 'VERIFY', tx);
      await this.emailTokens.create(
        user.id,
        'VERIFY',
        hashToken(token),
        new Date(Date.now() + SEVEN_DAYS_MS),
        tx,
      );
    });

    await this.mail.sendVerifyEmail(email, token);
  }

  async verifyEmail(token: string): Promise<{ token: string; user: UserProfile }> {
    if (typeof token !== 'string' || token.length === 0) {
      throw new BadRequestException('A verification token is required');
    }

    return this.knex.transaction(async (tx) => {
      const emailToken = await this.emailTokens.findUsable(
        hashToken(token),
        'VERIFY',
        tx,
      );
      if (!emailToken) {
        throw new UnauthorizedException('Invalid or expired verification token');
      }
      if ((await this.emailTokens.markUsed(emailToken.id, tx)) !== 1) {
        throw new UnauthorizedException('Invalid or expired verification token');
      }

      const found = await this.users.findById(emailToken.user_id, tx);
      if (!found) {
        throw new UnauthorizedException('Invalid or expired verification token');
      }
      const verified = await this.users.update(
        found.id,
        { email_verified_at: new Date(), status: 'ACTIVE' },
        tx,
      );

      const sessionToken = generateOpaqueToken();
      await this.sessions.create(
        verified.id,
        hashToken(sessionToken),
        new Date(Date.now() + SEVEN_DAYS_MS),
        tx,
      );

      return { token: sessionToken, user: profile(verified) };
    });
  }

  async acceptInvite(
    dto: AcceptInviteRequest,
  ): Promise<{ token: string; user: UserProfile }> {
    const token = dto?.token;
    const name = typeof dto?.name === 'string' ? dto.name.trim() : '';
    const password = dto?.password;
    if (typeof token !== 'string' || token.length === 0) {
      throw new BadRequestException('An invite token is required');
    }
    if (!name) {
      throw new BadRequestException('Your name is required');
    }
    if (typeof password !== 'string' || password.length < 8) {
      throw new BadRequestException('A password of at least 8 characters is required');
    }

    return this.knex.transaction(async (tx) => {
      const inviteToken = await this.emailTokens.findUsable(
        hashToken(token),
        'INVITE',
        tx,
      );
      if (!inviteToken) {
        throw new UnauthorizedException('Invalid or expired invite');
      }
      if ((await this.emailTokens.markUsed(inviteToken.id, tx)) !== 1) {
        throw new UnauthorizedException('Invalid or expired invite');
      }

      const found = await this.users.findById(inviteToken.user_id, tx);
      if (!found) {
        throw new UnauthorizedException('Invalid or expired invite');
      }
      const claimed = await this.users.update(
        found.id,
        {
          name,
          password_hash: await hashPassword(password),
          email_verified_at: new Date(),
          status: 'ACTIVE',
          default_currency: resolveCurrency(dto?.defaultCurrency),
        },
        tx,
      );

      const sessionToken = generateOpaqueToken();
      await this.sessions.create(
        claimed.id,
        hashToken(sessionToken),
        new Date(Date.now() + SEVEN_DAYS_MS),
        tx,
      );

      return { token: sessionToken, user: profile(claimed) };
    });
  }

  async login(
    dto: LoginRequest,
  ): Promise<{ token: string; user: UserProfile }> {
    const email = typeof dto?.email === 'string' ? dto.email.trim().toLowerCase() : '';
    const password = dto?.password;

    if (!email || typeof password !== 'string' || password.length === 0) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const user = await this.users.findByEmail(email);
    if (
      !user ||
      user.status !== 'ACTIVE' ||
      !user.email_verified_at ||
      !user.password_hash ||
      !(await verifyPassword(user.password_hash, password))
    ) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const token = generateOpaqueToken();
    await this.sessions.create(
      user.id,
      hashToken(token),
      new Date(Date.now() + SEVEN_DAYS_MS),
    );

    return { token, user: profile(user) };
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token) {
      return;
    }
    const session = await this.sessions.findByTokenHash(hashToken(token));
    if (session && !session.revoked_at) {
      await this.sessions.revoke(session.id);
    }
  }

  async me(token: string | undefined): Promise<UserProfile> {
    if (!token) {
      throw new UnauthorizedException('Not authenticated');
    }

    const session = await this.sessions.findByTokenHash(hashToken(token));
    if (
      !session ||
      session.revoked_at ||
      session.expires_at.getTime() <= Date.now()
    ) {
      throw new UnauthorizedException('Not authenticated');
    }

    const user = await this.users.findById(session.user_id);
    if (!user || user.status !== 'ACTIVE' || !user.email_verified_at) {
      throw new UnauthorizedException('Not authenticated');
    }

    return profile(user);
  }

  async updateProfile(
    userId: string,
    dto: UpdateProfileRequest,
  ): Promise<UserProfile> {
    const patch: Partial<
      Pick<UserRow, 'name' | 'default_currency'>
    > = {};

    if (dto?.name !== undefined) {
      const name = typeof dto.name === 'string' ? dto.name.trim() : '';
      if (!name) {
        throw new BadRequestException('Your name is required');
      }
      patch.name = name;
    }
    if (dto?.defaultCurrency !== undefined) {
      if (!isSupportedCurrency(dto.defaultCurrency)) {
        throw new BadRequestException('Unsupported currency');
      }
      patch.default_currency = dto.defaultCurrency;
    }

    const user = await this.users.findById(userId);
    if (!user) {
      throw new UnauthorizedException('Not authenticated');
    }
    if (!Object.keys(patch).length) {
      return profile(user);
    }
    return profile(await this.users.update(user.id, patch));
  }
}
