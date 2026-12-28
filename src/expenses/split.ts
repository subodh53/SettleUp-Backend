import { BadRequestException } from '@nestjs/common';

export const MAX_AMOUNT_CENTS = 1_000_000_000_000;

export interface ExactParticipant {
  userId: string;
  amountCents: number;
}

export interface PercentParticipant {
  userId: string;
  percentageBps: number;
}

export const MAX_PERCENTAGE_BPS = 10000;

export function validateTotalAmountCents(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value <= 0 ||
    value > MAX_AMOUNT_CENTS
  ) {
    throw new BadRequestException(
      'amountCents must be a positive safe integer no greater than 1000000000000',
    );
  }
  return value;
}

function validateUserIds(userIdsInOrder: unknown): string[] {
  if (!Array.isArray(userIdsInOrder) || userIdsInOrder.length === 0) {
    throw new BadRequestException('participants must be a non-empty array');
  }
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const raw of userIdsInOrder) {
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw new BadRequestException('participant userId is required');
    }
    const userId = raw.trim();
    if (seen.has(userId)) {
      throw new BadRequestException('participant userIds must be unique');
    }
    seen.add(userId);
    ids.push(userId);
  }
  return ids;
}

export function computeEqualSplits(
  amountCents: number,
  userIdsInOrder: string[],
): number[] {
  const total = validateTotalAmountCents(amountCents);
  const userIds = validateUserIds(userIdsInOrder);
  const base = Math.floor(total / userIds.length);
  const remainder = total - base * userIds.length;
  return userIds.map((_, index) => (index === 0 ? base + remainder : base));
}

export function computeExactSplits(
  amountCents: number,
  participants: ExactParticipant[],
): number[] {
  const total = validateTotalAmountCents(amountCents);
  if (!Array.isArray(participants) || participants.length === 0) {
    throw new BadRequestException('participants must be a non-empty array');
  }

  const seen = new Set<string>();
  const amounts: number[] = [];
  let sum = 0;
  for (const participant of participants) {
    const userId =
      typeof participant?.userId === 'string' ? participant.userId.trim() : '';
    if (!userId) {
      throw new BadRequestException('participant userId is required');
    }
    if (seen.has(userId)) {
      throw new BadRequestException('participant userIds must be unique');
    }
    seen.add(userId);

    const amount = participant.amountCents;
    if (
      typeof amount !== 'number' ||
      !Number.isSafeInteger(amount) ||
      amount < 0 ||
      amount > MAX_AMOUNT_CENTS
    ) {
      throw new BadRequestException(
        'participant amountCents must be a non-negative safe integer',
      );
    }
    amounts.push(amount);
    sum += amount;
  }

  if (!Number.isSafeInteger(sum) || sum !== total) {
    throw new BadRequestException(
      'exact participant amounts must sum to amountCents',
    );
  }
  return amounts;
}

export function computePercentSplits(
  amountCents: number,
  participants: PercentParticipant[],
): number[] {
  const total = validateTotalAmountCents(amountCents);
  if (!Array.isArray(participants) || participants.length === 0) {
    throw new BadRequestException('participants must be a non-empty array');
  }

  const seen = new Set<string>();
  const bpsList: number[] = [];
  let sum = 0;
  for (const participant of participants) {
    const userId =
      typeof participant?.userId === 'string' ? participant.userId.trim() : '';
    if (!userId) {
      throw new BadRequestException('participant userId is required');
    }
    if (seen.has(userId)) {
      throw new BadRequestException('participant userIds must be unique');
    }
    seen.add(userId);

    const bps = participant.percentageBps;
    if (
      typeof bps !== 'number' ||
      !Number.isSafeInteger(bps) ||
      bps < 1 ||
      bps > MAX_PERCENTAGE_BPS
    ) {
      throw new BadRequestException(
        'participant percentageBps must be an integer between 1 and 10000',
      );
    }
    bpsList.push(bps);
    sum += bps;
  }

  if (sum !== MAX_PERCENTAGE_BPS) {
    throw new BadRequestException(
      'percentage participant shares must sum to 10000 basis points (100%)',
    );
  }

  // BigInt: total (<=1e12) x bps (<=1e4) can exceed Number.MAX_SAFE_INTEGER.
  const totalBig = BigInt(total);
  const amounts = bpsList.map(
    (bps) => Number((totalBig * BigInt(bps)) / 10000n),
  );
  const assigned = amounts.reduce((acc, amount) => acc + amount, 0);
  // All leftover cents go to the first participant, mirroring EQUAL.
  amounts[0] += total - assigned;
  return amounts;
}
