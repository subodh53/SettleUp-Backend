import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { computeEqualSplits, computeExactSplits } from './split.js';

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
