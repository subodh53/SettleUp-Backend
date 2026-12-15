export interface BalanceInput {
  userId: string;
  netCents: number;
}

export interface Transfer {
  fromUserId: string;
  toUserId: string;
  amountCents: number;
}

export function simplifyDebts(balances: BalanceInput[]): Transfer[] {
  const creditors = balances
    .filter((b) => b.netCents > 0)
    .map((b) => ({ userId: b.userId, remainingCents: b.netCents }))
    .sort((a, b) => {
      if (b.remainingCents !== a.remainingCents) {
        return b.remainingCents - a.remainingCents;
      }
      return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
    });

  const debtors = balances
    .filter((b) => b.netCents < 0)
    .map((b) => ({ userId: b.userId, remainingCents: -b.netCents }))
    .sort((a, b) => {
      if (a.remainingCents !== b.remainingCents) {
        return b.remainingCents - a.remainingCents;
      }
      return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
    });

  const transfers: Transfer[] = [];
  let debtorIndex = 0;
  let creditorIndex = 0;

  while (debtorIndex < debtors.length && creditorIndex < creditors.length) {
    const debtor = debtors[debtorIndex];
    const creditor = creditors[creditorIndex];
    const amountCents = Math.min(debtor.remainingCents, creditor.remainingCents);

    if (amountCents > 0) {
      transfers.push({
        fromUserId: debtor.userId,
        toUserId: creditor.userId,
        amountCents,
      });
      debtor.remainingCents -= amountCents;
      creditor.remainingCents -= amountCents;
    }

    if (debtor.remainingCents === 0) {
      debtorIndex += 1;
    }
    if (creditor.remainingCents === 0) {
      creditorIndex += 1;
    }
  }

  return transfers;
}
