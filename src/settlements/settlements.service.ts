import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Knex } from 'knex';
import { ActivityService } from '../activity/activity.service.js';
import type { UserProfile } from '../auth/dto.js';
import { KNEX } from '../database/database.tokens.js';
import type { SettlementBatchRow } from '../database/rows.js';
import { BalancesRepository } from '../groups/balances.repository.js';
import { BalancesService } from '../groups/balances.service.js';
import { GroupsRepository } from '../groups/groups.repository.js';
import { SettlementsRepository } from './settlements.repository.js';
import { simplifyDebts, type Transfer } from './simplify.js';

export interface ExecuteSettlementRequest {
  requestId?: unknown;
}

export interface ExecuteSettlementResult {
  requestId: string;
  groupId: string;
  batchId: string;
  transfers: Transfer[];
  lockedCount: number;
}

function toNumber(value: string | number | null | undefined): number {
  return Number(value ?? 0);
}

@Injectable()
export class SettlementsService {
  constructor(
    private readonly balancesService: BalancesService,
    @Inject(KNEX) private readonly knex: Knex,
    private readonly balancesRepository: BalancesRepository,
    private readonly groupsRepository: GroupsRepository,
    private readonly settlementsRepository: SettlementsRepository,
    private readonly activity: ActivityService,
  ) {}

  async preview(
    caller: UserProfile,
    groupId: string,
  ): Promise<{ transfers: Transfer[] }> {
    const balances = await this.balancesService.getBalances(caller, groupId);
    const transfers = simplifyDebts(balances).filter(
      (transfer) =>
        transfer.fromUserId === caller.id || transfer.toUserId === caller.id,
    );
    return { transfers };
  }

  async execute(
    caller: UserProfile,
    groupId: string,
    dto: ExecuteSettlementRequest,
  ): Promise<ExecuteSettlementResult> {
    const requestId = this.parseRequestId(dto?.requestId);

    const existing = await this.settlementsRepository.findBatchByRequestId(
      requestId,
    );
    if (existing) {
      return this.replay(caller, groupId, existing);
    }

    return this.knex.transaction(async (tx) => {
      await this.settlementsRepository.lockGroupRow(groupId, tx);

      const existingInTx =
        await this.settlementsRepository.findBatchByRequestId(requestId, tx);
      if (existingInTx) {
        return this.replay(caller, groupId, existingInTx, tx);
      }

      const group = await this.groupsRepository.findById(groupId, tx);
      if (!group) {
        throw new NotFoundException('Group not found');
      }

      const isActive = await this.groupsRepository.isActiveMember(
        groupId,
        caller.id,
        tx,
      );
      if (!isActive) {
        const membership = await this.groupsRepository.findMembership(
          groupId,
          caller.id,
          tx,
        );
        if (!(group.archived_at && membership)) {
          throw new ForbiddenException('You are not a member of this group');
        }
      }

      const rows = await this.balancesRepository.netBalances(groupId, tx);
      const balances = rows.map((row) => ({
        userId: row.user_id,
        netCents:
          toNumber(row.paid_cents) -
          toNumber(row.split_cents) +
          toNumber(row.settlement_from_cents) -
          toNumber(row.settlement_to_cents),
      }));
      const transfers = simplifyDebts(balances).filter(
        (transfer) =>
          transfer.fromUserId === caller.id ||
          transfer.toUserId === caller.id,
      );

      const batch = await this.settlementsRepository.createBatch(
        { requestId, groupId, actorUserId: caller.id },
        tx,
      );
      await this.settlementsRepository.insertSettlements(
        batch.id,
        transfers,
        tx,
      );
      const lockedCount = await this.settlementsRepository.lockExpensesForUser(
        groupId,
        caller.id,
        tx,
      );

      await this.activity.record(tx, {
        actorUserId: caller.id,
        action: 'SETTLEMENT',
        groupId,
        metadata: { batchId: batch.id, requestId, transfers, lockedCount },
      });

      return {
        requestId,
        groupId,
        batchId: batch.id,
        transfers,
        lockedCount,
      };
    });
  }

  private async replay(
    caller: UserProfile,
    groupId: string,
    batch: SettlementBatchRow,
    tx?: Knex.Transaction,
  ): Promise<ExecuteSettlementResult> {
    if (batch.group_id !== groupId || batch.actor_user_id !== caller.id) {
      throw new ConflictException(
        'requestId has already been used for a different settlement',
      );
    }
    const transfers = await this.settlementsRepository.listTransfersForBatch(
      batch.id,
      tx,
    );
    const lockedCount =
      await this.settlementsRepository.countLockedExpensesForUser(
        groupId,
        caller.id,
        tx,
      );
    return {
      requestId: batch.request_id,
      groupId,
      batchId: batch.id,
      transfers,
      lockedCount,
    };
  }

  private parseRequestId(value: unknown): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new BadRequestException('requestId is required');
    }
    const trimmed = value.trim();
    if (trimmed.length > 128) {
      throw new BadRequestException('requestId must be at most 128 characters');
    }
    return trimmed;
  }
}
