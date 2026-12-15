import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Knex } from 'knex';
import { generateOpaqueToken, hashToken } from '../auth/crypto.js';
import type { UserProfile } from '../auth/dto.js';
import { EmailTokensRepository } from '../auth/email-tokens.repository.js';
import { UsersRepository } from '../auth/users.repository.js';
import { KNEX } from '../database/database.tokens.js';
import { GroupsRepository } from '../groups/groups.repository.js';
import { AuthMailService } from '../mail/auth-mail.service.js';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export interface CreateInvitationRequest {
  email: string;
  groupId?: string;
}

export interface InvitationCreated {
  id: string;
  email: string;
  status: string;
  groupId: string | null;
}

@Injectable()
export class InvitationsService {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly users: UsersRepository,
    private readonly emailTokens: EmailTokensRepository,
    private readonly groups: GroupsRepository,
    private readonly mail: AuthMailService,
  ) {}

  async create(
    caller: UserProfile,
    dto: CreateInvitationRequest,
  ): Promise<InvitationCreated> {
    const email =
      typeof dto?.email === 'string' ? dto.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException('A valid email is required');
    }
    const groupId =
      typeof dto?.groupId === 'string' && dto.groupId.length > 0
        ? dto.groupId
        : null;
    if (dto?.groupId !== undefined && groupId === null) {
      throw new BadRequestException('A group id is required when inviting to a group');
    }

    const token = generateOpaqueToken();
    const user = await this.knex.transaction(async (tx) => {
      let invited = await this.users.findByEmail(email, tx);
      if (invited?.status === 'ACTIVE') {
        throw new ConflictException('That email already has an account');
      }
      if (!invited) {
        invited = await this.users.create({ email }, tx);
      }

      if (groupId) {
        const group = await this.groups.findById(groupId, tx);
        if (!group) {
          throw new NotFoundException('Group not found');
        }
        if (!(await this.groups.isActiveMember(groupId, caller.id, tx))) {
          throw new ForbiddenException(
            'Only group members can invite people to the group',
          );
        }
        if (!(await this.groups.isActiveMember(groupId, invited.id, tx))) {
          await this.groups.addMember(groupId, invited.id, tx);
        }
      }

      await this.emailTokens.invalidateUnused(invited.id, 'INVITE', tx);
      await this.emailTokens.create(
        invited.id,
        'INVITE',
        hashToken(token),
        new Date(Date.now() + SEVEN_DAYS_MS),
        tx,
      );
      return invited;
    });

    await this.mail.sendInviteEmail(email, token, caller.name);
    return { id: user.id, email: user.email, status: user.status, groupId };
  }
}
