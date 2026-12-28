import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  computeEqualSplits,
  computeExactSplits,
  computePercentSplits,
} from './split.js';

describe('computeEqualSplits', () => {
  it('puts the remainder on the first participant (101/3)', () => {
    expect(computeEqualSplits(101, ['a', 'b', 'c'])).toEqual([35, 33, 33]);
  });

  it('gives a single participant the whole amount', () => {
    expect(computeEqualSplits(999, ['a'])).toEqual([999]);
  });

  it('splits evenly with zero remainder', () => {
    expect(computeEqualSplits(100, ['a', 'b', 'c', 'd'])).toEqual([25, 25, 25, 25]);
  });

  it('rejects invalid totals', () => {
    expect(() => computeEqualSplits(0, ['a'])).toThrow(BadRequestException);
    expect(() => computeEqualSplits(-5, ['a'])).toThrow(BadRequestException);
    expect(() => computeEqualSplits(10.5, ['a'])).toThrow(BadRequestException);
    expect(() => computeEqualSplits(1_000_000_000_001, ['a'])).toThrow(
      BadRequestException,
    );
  });
});

describe('computeExactSplits', () => {
  it('returns the provided amounts when they sum to the total', () => {
    expect(
      computeExactSplits(1000, [
        { userId: 'a', amountCents: 300 },
        { userId: 'b', amountCents: 700 },
      ]),
    ).toEqual([300, 700]);
  });

  it('allows a zero amount for a participant', () => {
    expect(
      computeExactSplits(500, [
        { userId: 'a', amountCents: 500 },
        { userId: 'b', amountCents: 0 },
      ]),
    ).toEqual([500, 0]);
  });

  it('rejects duplicate user ids', () => {
    expect(() =>
      computeExactSplits(100, [
        { userId: 'a', amountCents: 50 },
        { userId: 'a', amountCents: 50 },
      ]),
    ).toThrow(BadRequestException);
  });

  it('rejects a negative participant amount', () => {
    expect(() =>
      computeExactSplits(100, [
        { userId: 'a', amountCents: 150 },
        { userId: 'b', amountCents: -50 },
      ]),
    ).toThrow(BadRequestException);
  });

  it('rejects when the amounts do not sum to the total', () => {
    expect(() =>
      computeExactSplits(1000, [
        { userId: 'a', amountCents: 300 },
        { userId: 'b', amountCents: 600 },
      ]),
    ).toThrow(BadRequestException);
  });
});

describe('computePercentSplits', () => {
  it('splits cleanly at 60/30/10', () => {
    expect(
      computePercentSplits(1000, [
        { userId: 'a', percentageBps: 6000 },
        { userId: 'b', percentageBps: 3000 },
        { userId: 'c', percentageBps: 1000 },
      ]),
    ).toEqual([600, 300, 100]);
  });

  it('puts all leftover cents on the first participant', () => {
    expect(
      computePercentSplits(100, [
        { userId: 'a', percentageBps: 3333 },
        { userId: 'b', percentageBps: 3333 },
        { userId: 'c', percentageBps: 3334 },
      ]),
    ).toEqual([34, 33, 33]);
  });

  it('gives a single participant at 100% the whole amount', () => {
    expect(computePercentSplits(999, [{ userId: 'a', percentageBps: 10000 }])).toEqual([999]);
  });

  it('handles the maximum total without float overflow', () => {
    expect(
      computePercentSplits(1_000_000_000_000, [
        { userId: 'a', percentageBps: 3333 },
        { userId: 'b', percentageBps: 6667 },
      ]),
    ).toEqual([333_300_000_000, 666_700_000_000]);
  });

  it('rejects shares that do not sum to 10000', () => {
    expect(() =>
      computePercentSplits(1000, [
        { userId: 'a', percentageBps: 6000 },
        { userId: 'b', percentageBps: 3000 },
      ]),
    ).toThrow(BadRequestException);
  });

  it('rejects zero and out-of-range basis points', () => {
    expect(() =>
      computePercentSplits(1000, [
        { userId: 'a', percentageBps: 0 },
        { userId: 'b', percentageBps: 10000 },
      ]),
    ).toThrow(BadRequestException);
    expect(() =>
      computePercentSplits(1000, [{ userId: 'a', percentageBps: 10001 }]),
    ).toThrow(BadRequestException);
    expect(() =>
      computePercentSplits(1000, [
        { userId: 'a', percentageBps: 5000.5 },
        { userId: 'b', percentageBps: 4999.5 },
      ]),
    ).toThrow(BadRequestException);
  });

  it('rejects duplicate user ids', () => {
    expect(() =>
      computePercentSplits(1000, [
        { userId: 'a', percentageBps: 5000 },
        { userId: 'a', percentageBps: 5000 },
      ]),
    ).toThrow(BadRequestException);
  });

  it('rejects invalid totals', () => {
    expect(() =>
      computePercentSplits(0, [{ userId: 'a', percentageBps: 10000 }]),
    ).toThrow(BadRequestException);
  });
});
