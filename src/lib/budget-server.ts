import type { SupabaseClient } from "@supabase/supabase-js";
import { clampDayOfMonthToDateStr, getCurrentMonthJst } from "@/lib/date";
import { computeAccountBalances } from "@/lib/budget";
import type {
  Account,
  AccountAdjustment,
  AccountTransfer,
  RecurringExpense,
  RecurringExpenseAccountLink,
  SettlementAccountLink,
  Transaction,
  TransactionAccountLink,
} from "@/lib/types";

/**
 * 自分の有効な固定費テンプレートのうち、当月分が未生成のものだけを冪等に自動補完する。
 * 該当 0 件なら即 return するため、通常アクセス時のオーバーヘッドは最小限。
 */
export async function ensureCurrentMonthRecurringExpenses(
  supabase: SupabaseClient,
  myUserId: string
): Promise<number> {
  const currentMonth = getCurrentMonthJst();

  const { data: pendingData, error } = await supabase
    .from("recurring_expenses")
    .select(
      "id, user_id, scope, title, category, amount, day_of_month, payer_ratio, memo, last_generated_month"
    )
    .eq("user_id", myUserId)
    .eq("is_active", true)
    .or(
      `last_generated_month.is.null,last_generated_month.lt.${currentMonth}`
    );

  if (error || !pendingData || pendingData.length === 0) {
    return 0;
  }

  const pending = pendingData as Pick<
    RecurringExpense,
    | "id"
    | "user_id"
    | "scope"
    | "title"
    | "category"
    | "amount"
    | "day_of_month"
    | "payer_ratio"
    | "memo"
    | "last_generated_month"
  >[];

  const [year, month] = currentMonth.split("-").map(Number);
  const recurringIds = pending.map((r) => r.id);

  const { data: linkData } = await supabase
    .from("recurring_expense_account_links")
    .select("recurring_expense_id, account_id")
    .eq("user_id", myUserId)
    .in("recurring_expense_id", recurringIds);

  const linkMap = new Map(
    ((linkData ?? []) as Pick<
      RecurringExpenseAccountLink,
      "recurring_expense_id" | "account_id"
    >[]).map((l) => [l.recurring_expense_id, l.account_id])
  );

  let generatedCount = 0;

  await Promise.all(
    pending.map(async (tpl) => {
      const txDate = clampDayOfMonthToDateStr(year, month, tpl.day_of_month);
      const { data: inserted, error: insertError } = await supabase
        .from("transactions")
        .insert({
          user_id: myUserId,
          scope: tpl.scope,
          type: "expense",
          transaction_date: txDate,
          amount: tpl.amount,
          title: tpl.title,
          category: tpl.category,
          payer_ratio: tpl.scope === "shared" ? tpl.payer_ratio : 100,
          recurring_expense_id: tpl.id,
          recurring_month: currentMonth,
          memo: tpl.memo,
        })
        .select("id")
        .single();

      // 23505 = 部分ユニーク制約により同月分が既に生成済み（同時アクセス時の重複防止）
      if (insertError && insertError.code !== "23505") {
        return;
      }

      if (inserted && !insertError) {
        generatedCount += 1;
        const linkedAccountId = linkMap.get(tpl.id);
        if (linkedAccountId) {
          await supabase.from("transaction_account_links").upsert(
            {
              transaction_id: (inserted as { id: string }).id,
              user_id: myUserId,
              account_id: linkedAccountId,
            },
            { onConflict: "transaction_id,user_id" }
          );
        }
      }

      await supabase
        .from("recurring_expenses")
        .update({ last_generated_month: currentMonth })
        .eq("id", tpl.id)
        .eq("user_id", myUserId);
    })
  );

  return generatedCount;
}

/**
 * 自分の個人口座一覧と現在の個人残高合計を並列取得で算出する
 */
export async function loadPersonalBalanceData(
  supabase: SupabaseClient,
  myUserId: string
): Promise<{
  accounts: Account[];
  txLinks: TransactionAccountLink[];
  transfers: AccountTransfer[];
  adjustments: AccountAdjustment[];
  settlementLinks: SettlementAccountLink[];
  balanceMap: Record<string, number>;
  totalBalance: number;
}> {
  const [accountsRes, myTxRes, txLinksRes, transfersRes, adjustmentsRes, settlementLinksRes] =
    await Promise.all([
      supabase
        .from("accounts")
        .select(
          "id, user_id, name, account_type, initial_balance, sort_order, is_archived, created_at, updated_at"
        )
        .eq("user_id", myUserId)
        .order("is_archived", { ascending: true })
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),
      supabase
        .from("transactions")
        .select("id, user_id, type, amount")
        .eq("user_id", myUserId),
      supabase
        .from("transaction_account_links")
        .select("transaction_id, user_id, account_id, created_at, updated_at")
        .eq("user_id", myUserId),
      supabase
        .from("account_transfers")
        .select(
          "id, user_id, from_account_id, to_account_id, amount, transferred_on, memo, created_at, updated_at"
        )
        .eq("user_id", myUserId)
        .order("transferred_on", { ascending: false }),
      supabase
        .from("account_adjustments")
        .select(
          "id, user_id, account_id, delta_amount, adjusted_on, memo, created_at, updated_at"
        )
        .eq("user_id", myUserId)
        .order("adjusted_on", { ascending: false }),
      supabase
        .from("settlement_account_links")
        .select(
          "id, settlement_id, user_id, account_id, direction, amount, created_at, updated_at"
        )
        .eq("user_id", myUserId),
    ]);

  const accounts = (accountsRes.data ?? []) as Account[];
  const myTransactions = (myTxRes.data ?? []) as Pick<
    Transaction,
    "id" | "user_id" | "type" | "amount"
  >[];
  const txLinks = (txLinksRes.data ?? []) as TransactionAccountLink[];
  const transfers = (transfersRes.data ?? []) as AccountTransfer[];
  const adjustments = (adjustmentsRes.data ?? []) as AccountAdjustment[];
  const settlementLinks = (settlementLinksRes.data ??
    []) as SettlementAccountLink[];

  const { balanceMap, totalBalance } = computeAccountBalances({
    accounts,
    transactions: myTransactions,
    txLinks,
    transfers,
    adjustments,
    settlementLinks,
  });

  return {
    accounts,
    txLinks,
    transfers,
    adjustments,
    settlementLinks,
    balanceMap,
    totalBalance,
  };
}
