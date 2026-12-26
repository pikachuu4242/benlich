import type {
  Account,
  AccountAdjustment,
  AccountTransfer,
  AccountType,
  SettlementAccountLink,
  Transaction,
  TransactionAccountLink,
} from "@/lib/types";

export const EXPENSE_CATEGORIES = [
  "食費",
  "日用品",
  "外食",
  "家賃",
  "光熱費",
  "通信費",
  "交通費",
  "医療費",
  "娯楽・交際",
  "固定費",
  "その他",
] as const;

export const INCOME_CATEGORIES = [
  "給与",
  "賞与",
  "副収入",
  "臨時収入",
  "その他",
] as const;

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  cash: "現金",
  bank: "銀行口座",
  credit: "クレジットカード",
  emoney: "電子マネー",
  other: "その他",
};

export function formatYen(amount: number): string {
  const rounded = Math.round(amount);
  if (rounded < 0) {
    return `-¥${Math.abs(rounded).toLocaleString("ja-JP")}`;
  }
  return `¥${rounded.toLocaleString("ja-JP")}`;
}

/**
 * 共有費の割り勘（1円端数は Math.round で一貫計算し、合計が必ず amount と一致する）
 */
export function computeSplitShares(
  amount: number,
  payerRatio: number
): { payerShare: number; partnerShare: number } {
  const clampedRatio = Math.min(100, Math.max(0, payerRatio));
  const partnerShare = Math.round((amount * (100 - clampedRatio)) / 100);
  const payerShare = amount - partnerShare;
  return { payerShare, partnerShare };
}

export interface SettlementSummary {
  /** 精算対象の未精算共有費件数 */
  unsettledCount: number;
  /** 未精算共有費の総額 */
  totalSharedAmount: number;
  /** 自分が払った共有費合計 */
  myPaidTotal: number;
  /** 相手が払った共有費合計 */
  partnerPaidTotal: number;
  /** 精算で払う人（精算不要なら null） */
  fromUserId: string | null;
  /** 精算で受け取る人（精算不要なら null） */
  toUserId: string | null;
  /** 精算額（正の整数円。精算不要なら 0） */
  amount: number;
}

export function computeSettlementSummary(
  unsettledSharedExpenses: Pick<
    Transaction,
    "user_id" | "amount" | "payer_ratio" | "scope" | "type" | "settlement_id"
  >[],
  myUserId: string,
  partnerUserId: string | null
): SettlementSummary {
  let totalSharedAmount = 0;
  let myPaidTotal = 0;
  let partnerPaidTotal = 0;
  // 正 = 相手が自分に払うべき額, 負 = 自分が相手に払うべき額
  let netOwedToMe = 0;
  let unsettledCount = 0;

  for (const tx of unsettledSharedExpenses) {
    if (
      tx.scope !== "shared" ||
      tx.type !== "expense" ||
      tx.settlement_id !== null
    ) {
      continue;
    }
    unsettledCount += 1;
    totalSharedAmount += tx.amount;
    const { partnerShare } = computeSplitShares(tx.amount, tx.payer_ratio);

    if (tx.user_id === myUserId) {
      myPaidTotal += tx.amount;
      netOwedToMe += partnerShare;
    } else if (partnerUserId && tx.user_id === partnerUserId) {
      partnerPaidTotal += tx.amount;
      netOwedToMe -= partnerShare;
    }
  }

  if (!partnerUserId || netOwedToMe === 0) {
    return {
      unsettledCount,
      totalSharedAmount,
      myPaidTotal,
      partnerPaidTotal,
      fromUserId: null,
      toUserId: null,
      amount: 0,
    };
  }

  if (netOwedToMe > 0) {
    return {
      unsettledCount,
      totalSharedAmount,
      myPaidTotal,
      partnerPaidTotal,
      fromUserId: partnerUserId,
      toUserId: myUserId,
      amount: Math.round(netOwedToMe),
    };
  }

  return {
    unsettledCount,
    totalSharedAmount,
    myPaidTotal,
    partnerPaidTotal,
    fromUserId: myUserId,
    toUserId: partnerUserId,
    amount: Math.round(Math.abs(netOwedToMe)),
  };
}

export interface ComputedAccountBalance {
  account: Account;
  balance: number;
}

export function computeAccountBalances(params: {
  accounts: Account[];
  transactions: Pick<Transaction, "id" | "user_id" | "type" | "amount">[];
  txLinks: Pick<TransactionAccountLink, "transaction_id" | "account_id">[];
  transfers: Pick<
    AccountTransfer,
    "from_account_id" | "to_account_id" | "amount"
  >[];
  adjustments: Pick<AccountAdjustment, "account_id" | "delta_amount">[];
  settlementLinks: Pick<
    SettlementAccountLink,
    "account_id" | "direction" | "amount"
  >[];
}): {
  perAccount: ComputedAccountBalance[];
  balanceMap: Record<string, number>;
  totalBalance: number;
} {
  const balanceMap: Record<string, number> = {};
  for (const acc of params.accounts) {
    balanceMap[acc.id] = acc.initial_balance;
  }

  const txMap = new Map(params.transactions.map((tx) => [tx.id, tx]));

  for (const link of params.txLinks) {
    if (!(link.account_id in balanceMap)) continue;
    const tx = txMap.get(link.transaction_id);
    if (!tx) continue;
    if (tx.type === "income") {
      balanceMap[link.account_id] += tx.amount;
    } else {
      balanceMap[link.account_id] -= tx.amount;
    }
  }

  for (const tr of params.transfers) {
    if (tr.from_account_id in balanceMap) {
      balanceMap[tr.from_account_id] -= tr.amount;
    }
    if (tr.to_account_id in balanceMap) {
      balanceMap[tr.to_account_id] += tr.amount;
    }
  }

  for (const adj of params.adjustments) {
    if (adj.account_id in balanceMap) {
      balanceMap[adj.account_id] += adj.delta_amount;
    }
  }

  for (const sl of params.settlementLinks) {
    if (!(sl.account_id in balanceMap)) continue;
    if (sl.direction === "in") {
      balanceMap[sl.account_id] += sl.amount;
    } else {
      balanceMap[sl.account_id] -= sl.amount;
    }
  }

  const perAccount = params.accounts.map((account) => ({
    account,
    balance: balanceMap[account.id] ?? account.initial_balance,
  }));

  const totalBalance = perAccount
    .filter((entry) => !entry.account.is_archived)
    .reduce((sum, entry) => sum + entry.balance, 0);

  return { perAccount, balanceMap, totalBalance };
}
