import { describe, expect, it } from 'vitest';
import { simplifyDebts } from './simplify.js';

describe('simplifyDebts', () => {
  it('settles a simple pair', () => {
    expect(
      simplifyDebts([
        { userId: 'user-a', netCents: 500 },
        { userId: 'user-b', netCents: -500 },
      ]),
    ).toEqual([{ fromUserId: 'user-b', toUserId: 'user-a', amountCents: 500 }]);
  });

  it('reduces a multi-party chain to one transfer per debtor', () => {
    expect(
      simplifyDebts([
        { userId: 'user-a', netCents: 500 },
        { userId: 'user-b', netCents: -300 },
        { userId: 'user-c', netCents: -200 },
      ]),
    ).toEqual([
      { fromUserId: 'user-b', toUserId: 'user-a', amountCents: 300 },
      { fromUserId: 'user-c', toUserId: 'user-a', amountCents: 200 },
    ]);
  });

  it('splits a debtor across creditors largest-first', () => {
    expect(
      simplifyDebts([
        { userId: 'user-x', netCents: 300 },
        { userId: 'user-y', netCents: 200 },
        { userId: 'user-z', netCents: -500 },
      ]),
    ).toEqual([
      { fromUserId: 'user-z', toUserId: 'user-x', amountCents: 300 },
      { fromUserId: 'user-z', toUserId: 'user-y', amountCents: 200 },
    ]);
  });

  it('is deterministic regardless of input order', () => {
    const balances = [
      { userId: 'user-a', netCents: 700 },
      { userId: 'user-b', netCents: -300 },
      { userId: 'user-c', netCents: -400 },
      { userId: 'user-d', netCents: 0 },
    ];
    const expected = simplifyDebts(balances);
    const shuffled = [
      balances[2],
      balances[3],
      balances[0],
      balances[1],
    ] as typeof balances;
    const reversed = [...balances].reverse();

    expect(simplifyDebts(shuffled)).toEqual(expected);
    expect(simplifyDebts(reversed)).toEqual(expected);
    // Pure: input order is not mutated.
    expect(balances.map((b) => b.userId)).toEqual([
      'user-a',
      'user-b',
      'user-c',
      'user-d',
    ]);
  });

  it('returns no transfers for zero balances', () => {
    expect(
      simplifyDebts([
        { userId: 'user-a', netCents: 0 },
        { userId: 'user-b', netCents: 0 },
      ]),
    ).toEqual([]);
    expect(simplifyDebts([])).toEqual([]);
  });

  it('breaks creditor ties by userId ascending', () => {
    expect(
      simplifyDebts([
        { userId: 'user-c', netCents: 500 },
        { userId: 'user-a', netCents: 500 },
        { userId: 'user-b', netCents: -1000 },
      ]),
    ).toEqual([
      { fromUserId: 'user-b', toUserId: 'user-a', amountCents: 500 },
      { fromUserId: 'user-b', toUserId: 'user-c', amountCents: 500 },
    ]);
  });

  it('breaks debtor ties by userId ascending', () => {
    expect(
      simplifyDebts([
        { userId: 'user-c', netCents: -500 },
        { userId: 'user-a', netCents: 1000 },
        { userId: 'user-b', netCents: -500 },
      ]),
    ).toEqual([
      { fromUserId: 'user-b', toUserId: 'user-a', amountCents: 500 },
      { fromUserId: 'user-c', toUserId: 'user-a', amountCents: 500 },
    ]);
  });

  it('min-matches without requiring a zero sum and never emits non-positive transfers', () => {
    expect(
      simplifyDebts([
        { userId: 'user-a', netCents: 500 },
        { userId: 'user-b', netCents: -300 },
      ]),
    ).toEqual([{ fromUserId: 'user-b', toUserId: 'user-a', amountCents: 300 }]);
  });
});
