"use client";

import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import {
  Plus,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Trash2,
  Lock,
  Users,
  Scale,
  Repeat,
  X,
  CheckCircle2,
  RotateCcw,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { getTodayJst } from "@/lib/date";
import {
  computeAccountBalances,
  computeSettlementSummary,
  computeSplitShares,
  EXPENSE_CATEGORIES,
  formatYen,
} from "@/lib/budget";
import { useAppSession } from "@/components/providers/AppProvider";
import {
  fetchBudgetMonth,
  fetchBudgetShared,
  fetchPersonalAccountsData,
} from "@/lib/client-fetchers";
import { revalidateByPrefixes, swrKeys } from "@/lib/swr-keys";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageRetryError, PageSkeleton } from "@/components/layout/PageSkeleton";
import { TransactionFormModal } from "@/components/budget/TransactionFormModal";
import { AccountsPanel } from "@/components/budget/AccountsPanel";
import type {
  RecurringExpense,
  RecurringExpenseAccountLink,
  Settlement,
  SettlementAccountLink,
  Transaction,
  TransactionScope,
} from "@/lib/types";

const HIDE_BALANCE_STORAGE_KEY = "benlich:hide_balance";

export function BudgetClient() {
  const { myProfile, partnerProfile, profiles } = useAppSession();
  const todayStr = getTodayJst();
  const [initY, initM] = todayStr.split("-").map(Number);

  const [activeTab, setActiveTab] = useState<
    "ledger" | "settlement" | "recurring" | "accounts"
  >("ledger");
  const [year, setYear] = useState(initY);
  const [month, setMonth] = useState(initM);
  const [ledgerFilter, setLedgerFilter] = useState<
    "all" | "shared" | "personal_expense" | "personal_income"
  >("all");

  const {
    data: monthTransactions,
    error: monthError,
    isValidating: loadingMonth,
    mutate: mutateMonthTx,
  } = useSWR(swrKeys.budgetMonth(year, month), () =>
    fetchBudgetMonth(year, month)
  );

  const {
    data: sharedData,
    error: sharedError,
    mutate: mutateShared,
  } = useSWR(swrKeys.budgetShared(), () => fetchBudgetShared(myProfile.id));

  const {
    data: personalData,
    error: personalError,
    mutate: mutatePersonal,
  } = useSWR(swrKeys.personalAccounts(myProfile.id), () =>
    fetchPersonalAccountsData(myProfile.id)
  );

  const [hideBalance, setHideBalance] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // 収支モーダル
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);

  // 精算実行用ステート
  const [settleAccountId, setSettleAccountId] = useState("");
  const [settleNote, setSettleNote] = useState("");
  const [settling, setSettling] = useState(false);

  // 固定費モーダル
  const [recModalOpen, setRecModalOpen] = useState(false);
  const [editingRec, setEditingRec] = useState<RecurringExpense | null>(null);
  const [recTitle, setRecTitle] = useState("");
  const [recAmount, setRecAmount] = useState("");
  const [recCategory, setRecCategory] = useState("家賃");
  const [recScope, setRecScope] = useState<TransactionScope>("shared");
  const [recDay, setRecDay] = useState("1");
  const [recRatio, setRecRatio] = useState("50");
  const [recAccountId, setRecAccountId] = useState("");
  const [recMemo, setRecMemo] = useState("");
  const [recSaving, setRecSaving] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(HIDE_BALANCE_STORAGE_KEY);
      if (saved === "1") setHideBalance(true);
    } catch {
      // ignore
    }
  }, []);

  function toggleHideBalance() {
    setHideBalance((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(HIDE_BALANCE_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }

  const profileMap = useMemo(
    () => new Map(profiles.map((p) => [p.id, p.display_name])),
    [profiles]
  );

  const accounts = useMemo(() => personalData?.accounts ?? [], [personalData]);
  const txLinks = useMemo(() => personalData?.txLinks ?? [], [personalData]);
  const transfers = useMemo(
    () => personalData?.transfers ?? [],
    [personalData]
  );
  const adjustments = useMemo(
    () => personalData?.adjustments ?? [],
    [personalData]
  );
  const settlementLinks = useMemo(
    () => personalData?.settlementLinks ?? [],
    [personalData]
  );
  const allMyTxForBalance = useMemo(
    () => personalData?.myTransactions ?? [],
    [personalData]
  );

  const activeAccounts = useMemo(
    () => accounts.filter((a) => !a.is_archived),
    [accounts]
  );
  const accountMap = useMemo(
    () => new Map(accounts.map((a) => [a.id, a.name])),
    [accounts]
  );
  const txLinkMap = useMemo(
    () => new Map(txLinks.map((l) => [l.transaction_id, l.account_id])),
    [txLinks]
  );
  const settlementLinkMap = useMemo(
    () => new Map(settlementLinks.map((l) => [l.settlement_id, l])),
    [settlementLinks]
  );
  const recurringLinks = useMemo(
    () => sharedData?.recurringLinks ?? [],
    [sharedData]
  );
  const recurringLinkMap = useMemo(
    () =>
      new Map(recurringLinks.map((l) => [l.recurring_expense_id, l.account_id])),
    [recurringLinks]
  );

  const { balanceMap, totalBalance } = useMemo(
    () =>
      computeAccountBalances({
        accounts,
        transactions: allMyTxForBalance,
        txLinks,
        transfers,
        adjustments,
        settlementLinks,
      }),
    [accounts, allMyTxForBalance, txLinks, transfers, adjustments, settlementLinks]
  );

  const unsettledShared = useMemo(
    () => sharedData?.unsettledShared ?? [],
    [sharedData]
  );

  const settlementSummary = useMemo(
    () =>
      computeSettlementSummary(
        unsettledShared,
        myProfile.id,
        partnerProfile?.id ?? null
      ),
    [unsettledShared, myProfile.id, partnerProfile?.id]
  );

  const txList = useMemo(() => monthTransactions ?? [], [monthTransactions]);

  const monthlyStats = useMemo(() => {
    let sharedTotal = 0;
    let personalExpenseTotal = 0;
    let personalIncomeTotal = 0;
    const categoryTotals = new Map<string, number>();

    for (const tx of txList) {
      if (tx.scope === "shared" && tx.type === "expense") {
        sharedTotal += tx.amount;
        categoryTotals.set(
          tx.category,
          (categoryTotals.get(tx.category) ?? 0) + tx.amount
        );
      } else if (tx.scope === "personal" && tx.type === "expense") {
        personalExpenseTotal += tx.amount;
      } else if (tx.type === "income") {
        personalIncomeTotal += tx.amount;
      }
    }

    const sortedCategories = Array.from(categoryTotals.entries()).sort(
      (a, b) => b[1] - a[1]
    );

    return {
      sharedTotal,
      personalExpenseTotal,
      personalIncomeTotal,
      sortedCategories,
    };
  }, [txList]);

  const filteredTransactions = useMemo(() => {
    return txList.filter((tx) => {
      if (ledgerFilter === "shared") {
        return tx.scope === "shared" && tx.type === "expense";
      }
      if (ledgerFilter === "personal_expense") {
        return tx.scope === "personal" && tx.type === "expense";
      }
      if (ledgerFilter === "personal_income") {
        return tx.type === "income";
      }
      return true;
    });
  }, [txList, ledgerFilter]);

  if (
    (!monthTransactions && monthError) ||
    (!sharedData && sharedError) ||
    (!personalData && personalError)
  ) {
    return (
      <PageRetryError
        onRetry={() => {
          void mutateMonthTx();
          void mutateShared();
          void mutatePersonal();
        }}
      />
    );
  }

  if (!monthTransactions || !sharedData || !personalData) {
    return (
      <div>
        <PageHeader title="家計簿" subtitle="共有費・個人費・精算・口座残高" />
        <PageSkeleton />
      </div>
    );
  }

  const settlements = sharedData.settlements;
  const recurringList = sharedData.recurring;
  const currentYmPrefix = `${year}-${String(month).padStart(2, "0")}`;

  function moveMonth(delta: number) {
    let nextMonth = month + delta;
    let nextYear = year;
    if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    } else if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    }
    setYear(nextYear);
    setMonth(nextMonth);
  }

  async function handleDeleteTransaction(tx: Transaction) {
    if (tx.settlement_id) {
      setToast(
        "精算済みの共有費は削除できません。精算を取り消してから操作してください。"
      );
      return;
    }
    if (
      !window.confirm(
        `「${tx.title}」(${formatYen(tx.amount)}) を削除しますか？`
      )
    ) {
      return;
    }
    const supabase = createClient();
    const { error } = await supabase
      .from("transactions")
      .delete()
      .eq("id", tx.id);
    if (error) {
      setToast("削除に失敗しました。");
      return;
    }
    void mutateMonthTx(
      (prev) => (prev ?? []).filter((t) => t.id !== tx.id),
      { revalidate: false }
    );
    void mutateShared(
      (prev) =>
        prev
          ? {
              ...prev,
              unsettledShared: prev.unsettledShared.filter(
                (t) => t.id !== tx.id
              ),
            }
          : prev,
      { revalidate: false }
    );
    void mutatePersonal(
      (prev) =>
        prev
          ? {
              ...prev,
              myTransactions: prev.myTransactions.filter((t) => t.id !== tx.id),
              txLinks: prev.txLinks.filter((l) => l.transaction_id !== tx.id),
            }
          : prev,
      { revalidate: false }
    );
    void revalidateByPrefixes(["home:"]);
    setToast(`「${tx.title}」を削除しました`);
  }

  async function handleExecuteSettlement() {
    if (
      !partnerProfile ||
      !settlementSummary.fromUserId ||
      !settlementSummary.toUserId ||
      settlementSummary.amount <= 0
    ) {
      return;
    }

    const targetIds = unsettledShared
      .filter(
        (tx) =>
          tx.scope === "shared" &&
          tx.type === "expense" &&
          tx.settlement_id === null
      )
      .map((tx) => tx.id);

    if (targetIds.length === 0) return;

    setSettling(true);
    try {
      const supabase = createClient();
      const settledOn = getTodayJst();

      const { data: createdSettle, error: settleError } = await supabase
        .from("settlements")
        .insert({
          settled_on: settledOn,
          from_user_id: settlementSummary.fromUserId,
          to_user_id: settlementSummary.toUserId,
          amount: settlementSummary.amount,
          period_label: `${year}年${month}月精算 (${targetIds.length}件)`,
          note: settleNote.trim(),
          created_by: myProfile.id,
        })
        .select("*")
        .single();

      if (settleError || !createdSettle) {
        setToast("精算の記録に失敗しました。");
        return;
      }

      const settlement = createdSettle as Settlement;

      const { error: markError } = await supabase
        .from("transactions")
        .update({ settlement_id: settlement.id })
        .in("id", targetIds);

      if (markError) {
        await supabase.from("settlements").delete().eq("id", settlement.id);
        setToast("共有費の精算マークに失敗しました。");
        return;
      }

      let createdLink: SettlementAccountLink | null = null;
      if (settleAccountId) {
        const direction =
          settlement.from_user_id === myProfile.id ? "out" : "in";
        const { data: linkData } = await supabase
          .from("settlement_account_links")
          .upsert(
            {
              settlement_id: settlement.id,
              user_id: myProfile.id,
              account_id: settleAccountId,
              direction,
              amount: settlement.amount,
            },
            { onConflict: "settlement_id,user_id" }
          )
          .select("*")
          .single();
        createdLink = (linkData as SettlementAccountLink | null) ?? null;
      }

      void mutateShared(
        (prev) =>
          prev
            ? {
                ...prev,
                settlements: [settlement, ...prev.settlements],
                unsettledShared: [],
              }
            : prev,
        { revalidate: false }
      );
      if (createdLink) {
        void mutatePersonal(
          (prev) =>
            prev
              ? {
                  ...prev,
                  settlementLinks: [createdLink!, ...prev.settlementLinks],
                }
              : prev,
          { revalidate: false }
        );
      }
      void mutateMonthTx(
        (prev) =>
          (prev ?? []).map((tx) =>
            targetIds.includes(tx.id)
              ? { ...tx, settlement_id: settlement.id }
              : tx
          ),
        { revalidate: false }
      );
      void revalidateByPrefixes(["home:", "budget-month:"]);
      setSettleNote("");
      setSettleAccountId("");
      setToast(`精算（${formatYen(settlement.amount)}）を完了しました`);
    } finally {
      setSettling(false);
    }
  }

  async function handleUpdateSettlementAccountLink(
    settlement: Settlement,
    nextAccountId: string
  ) {
    const isPayer = settlement.from_user_id === myProfile.id;
    const isReceiver = settlement.to_user_id === myProfile.id;
    if (!isPayer && !isReceiver) return;

    const supabase = createClient();
    if (!nextAccountId) {
      const { error } = await supabase
        .from("settlement_account_links")
        .delete()
        .eq("settlement_id", settlement.id)
        .eq("user_id", myProfile.id);
      if (!error) {
        void mutatePersonal(
          (prev) =>
            prev
              ? {
                  ...prev,
                  settlementLinks: prev.settlementLinks.filter(
                    (l) => l.settlement_id !== settlement.id
                  ),
                }
              : prev,
          { revalidate: false }
        );
        void revalidateByPrefixes(["home:"]);
        setToast("精算の口座紐付けを解除しました");
      }
      return;
    }

    const direction = isPayer ? "out" : "in";
    const { data, error } = await supabase
      .from("settlement_account_links")
      .upsert(
        {
          settlement_id: settlement.id,
          user_id: myProfile.id,
          account_id: nextAccountId,
          direction,
          amount: settlement.amount,
        },
        { onConflict: "settlement_id,user_id" }
      )
      .select("*")
      .single();

    if (error || !data) {
      setToast("口座の紐付けに失敗しました。");
      return;
    }
    const saved = data as SettlementAccountLink;
    void mutatePersonal(
      (prev) =>
        prev
          ? {
              ...prev,
              settlementLinks: [
                saved,
                ...prev.settlementLinks.filter(
                  (l) => l.settlement_id !== settlement.id
                ),
              ],
            }
          : prev,
      { revalidate: false }
    );
    void revalidateByPrefixes(["home:"]);
    setToast(
      `精算の${direction === "out" ? "出金" : "受取"}口座を残高に反映しました`
    );
  }

  async function handleUndoSettlement(settlement: Settlement) {
    if (
      !window.confirm(
        `精算（${formatYen(settlement.amount)}）を取り消しますか？\n紐づく共有費は未精算に戻り、口座残高への反映も取り消されます。`
      )
    ) {
      return;
    }
    const supabase = createClient();
    const { data: affectedTx } = await supabase
      .from("transactions")
      .select("*")
      .eq("settlement_id", settlement.id);

    const { error } = await supabase
      .from("settlements")
      .delete()
      .eq("id", settlement.id);

    if (error) {
      setToast("精算の取り消しに失敗しました。");
      return;
    }

    const restored = ((affectedTx ?? []) as Transaction[]).map((tx) => ({
      ...tx,
      settlement_id: null,
    }));

    void mutateShared(
      (prev) =>
        prev
          ? {
              ...prev,
              settlements: prev.settlements.filter(
                (s) => s.id !== settlement.id
              ),
              unsettledShared: [...restored, ...prev.unsettledShared],
            }
          : prev,
      { revalidate: false }
    );
    void mutatePersonal(
      (prev) =>
        prev
          ? {
              ...prev,
              settlementLinks: prev.settlementLinks.filter(
                (l) => l.settlement_id !== settlement.id
              ),
            }
          : prev,
      { revalidate: false }
    );
    void mutateMonthTx(
      (prev) =>
        (prev ?? []).map((tx) =>
          tx.settlement_id === settlement.id
            ? { ...tx, settlement_id: null }
            : tx
        ),
      { revalidate: false }
    );
    void revalidateByPrefixes(["home:", "budget-month:"]);
    setToast("精算を取り消しました");
  }

  function openNewRecurring() {
    setEditingRec(null);
    setRecTitle("");
    setRecAmount("");
    setRecCategory("家賃");
    setRecScope("shared");
    setRecDay("1");
    setRecRatio("50");
    setRecAccountId("");
    setRecMemo("");
    setRecModalOpen(true);
  }

  function openEditRecurring(rec: RecurringExpense) {
    setEditingRec(rec);
    setRecTitle(rec.title);
    setRecAmount(String(rec.amount));
    setRecCategory(rec.category);
    setRecScope(rec.scope);
    setRecDay(String(rec.day_of_month));
    setRecRatio(String(rec.payer_ratio));
    setRecAccountId(recurringLinkMap.get(rec.id) ?? "");
    setRecMemo(rec.memo);
    setRecModalOpen(true);
  }

  async function handleSaveRecurring(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = recTitle.trim();
    const amt = Math.round(Number(recAmount));
    const day = Math.min(31, Math.max(1, Math.round(Number(recDay) || 1)));
    const ratio = Math.min(100, Math.max(0, Math.round(Number(recRatio) || 50)));
    if (!trimmed || !Number.isFinite(amt) || amt <= 0) return;

    setRecSaving(true);
    try {
      const supabase = createClient();
      if (editingRec) {
        const isOwn = editingRec.user_id === myProfile.id;
        const effectiveScope = isOwn ? recScope : editingRec.scope;
        const { data, error } = await supabase
          .from("recurring_expenses")
          .update({
            scope: effectiveScope,
            title: trimmed,
            category: recCategory.trim() || "固定費",
            amount: amt,
            day_of_month: day,
            payer_ratio: effectiveScope === "shared" ? ratio : 100,
            memo: recMemo.trim(),
          })
          .eq("id", editingRec.id)
          .select("*")
          .single();

        if (error || !data) {
          setToast("固定費の更新に失敗しました。");
          return;
        }
        const updated = data as RecurringExpense;
        let savedLink: RecurringExpenseAccountLink | null = null;
        if (isOwn) {
          if (recAccountId) {
            const { data: linkData } = await supabase
              .from("recurring_expense_account_links")
              .upsert(
                {
                  recurring_expense_id: updated.id,
                  user_id: myProfile.id,
                  account_id: recAccountId,
                },
                { onConflict: "recurring_expense_id,user_id" }
              )
              .select("*")
              .single();
            savedLink = (linkData as RecurringExpenseAccountLink | null) ?? null;
          } else {
            await supabase
              .from("recurring_expense_account_links")
              .delete()
              .eq("recurring_expense_id", updated.id)
              .eq("user_id", myProfile.id);
          }
        }
        void mutateShared(
          (prev) =>
            prev
              ? {
                  ...prev,
                  recurring: prev.recurring.map((r) =>
                    r.id === updated.id ? updated : r
                  ),
                  recurringLinks: isOwn
                    ? savedLink
                      ? [
                          savedLink,
                          ...prev.recurringLinks.filter(
                            (l) => l.recurring_expense_id !== updated.id
                          ),
                        ]
                      : prev.recurringLinks.filter(
                          (l) => l.recurring_expense_id !== updated.id
                        )
                    : prev.recurringLinks,
                }
              : prev,
          { revalidate: false }
        );
        setToast(`固定費「${updated.title}」を更新しました`);
      } else {
        const { data, error } = await supabase
          .from("recurring_expenses")
          .insert({
            user_id: myProfile.id,
            scope: recScope,
            title: trimmed,
            category: recCategory.trim() || "固定費",
            amount: amt,
            day_of_month: day,
            payer_ratio: recScope === "shared" ? ratio : 100,
            is_active: true,
            memo: recMemo.trim(),
          })
          .select("*")
          .single();

        if (error || !data) {
          setToast("固定費の追加に失敗しました。");
          return;
        }
        const created = data as RecurringExpense;
        let savedLink: RecurringExpenseAccountLink | null = null;
        if (recAccountId) {
          const { data: linkData } = await supabase
            .from("recurring_expense_account_links")
            .upsert(
              {
                recurring_expense_id: created.id,
                user_id: myProfile.id,
                account_id: recAccountId,
              },
              { onConflict: "recurring_expense_id,user_id" }
            )
            .select("*")
            .single();
          savedLink = (linkData as RecurringExpenseAccountLink | null) ?? null;
        }
        void mutateShared(
          (prev) =>
            prev
              ? {
                  ...prev,
                  recurring: [created, ...prev.recurring],
                  recurringLinks: savedLink
                    ? [savedLink, ...prev.recurringLinks]
                    : prev.recurringLinks,
                }
              : prev,
          { revalidate: false }
        );
        setToast(
          `固定費「${created.title}」を登録しました（次回起動時に当月分を自動反映します）`
        );
      }
      setRecModalOpen(false);
    } finally {
      setRecSaving(false);
    }
  }

  async function handleToggleRecurringActive(rec: RecurringExpense) {
    const nextActive = !rec.is_active;
    const snapshot = sharedData;
    void mutateShared(
      (prev) =>
        prev
          ? {
              ...prev,
              recurring: prev.recurring.map((r) =>
                r.id === rec.id ? { ...r, is_active: nextActive } : r
              ),
            }
          : prev,
      { revalidate: false }
    );
    const supabase = createClient();
    const { error } = await supabase
      .from("recurring_expenses")
      .update({ is_active: nextActive })
      .eq("id", rec.id);
    if (error) {
      void mutateShared(snapshot, { revalidate: false });
    }
  }

  async function handleDeleteRecurring(rec: RecurringExpense) {
    if (
      !window.confirm(
        `固定費テンプレート「${rec.title}」を削除しますか？（既に登録済みの過去支出は残ります）`
      )
    ) {
      return;
    }
    const supabase = createClient();
    const { error } = await supabase
      .from("recurring_expenses")
      .delete()
      .eq("id", rec.id);
    if (!error) {
      void mutateShared(
        (prev) =>
          prev
            ? {
                ...prev,
                recurring: prev.recurring.filter((r) => r.id !== rec.id),
                recurringLinks: prev.recurringLinks.filter(
                  (l) => l.recurring_expense_id !== rec.id
                ),
              }
            : prev,
        { revalidate: false }
      );
      setToast(`固定費「${rec.title}」を削除しました`);
    }
  }

  return (
    <div>
      <PageHeader
        title="家計簿"
        subtitle="共有費・個人費・精算・口座残高"
        action={
          <button
            type="button"
            onClick={() => {
              setEditingTx(null);
              setTxModalOpen(true);
            }}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white shadow-2xs hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            記録
          </button>
        }
      />

      <main className="mx-auto max-w-lg space-y-4 px-4 py-4">
        {toast && (
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-slate-900 px-4 py-3 text-xs text-white shadow-md">
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="shrink-0 text-slate-300"
            >
              閉じる
            </button>
          </div>
        )}

        <div className="grid grid-cols-4 rounded-2xl bg-slate-200/70 p-1">
          {(
            [
              { key: "ledger", label: "収支" },
              { key: "settlement", label: "精算" },
              { key: "recurring", label: "固定費" },
              { key: "accounts", label: "口座・残高" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`min-h-[38px] rounded-xl text-xs font-semibold transition ${
                activeTab === tab.key
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === "ledger" && (
          <>
            <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => moveMonth(-1)}
                  aria-label="前の月"
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <h2 className="text-base font-bold text-slate-900">
                  {year}年{month}月
                </h2>
                <button
                  type="button"
                  onClick={() => moveMonth(1)}
                  aria-label="次の月"
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              </div>

              <div
                className={`mt-3 grid grid-cols-3 gap-2 ${
                  loadingMonth ? "opacity-80" : ""
                }`}
              >
                <div className="rounded-xl bg-teal-50/70 p-2.5 text-center">
                  <p className="text-[10px] font-semibold text-teal-800">
                    共有費合計
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-teal-950">
                    {formatYen(monthlyStats.sharedTotal)}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 p-2.5 text-center">
                  <p className="text-[10px] font-semibold text-slate-500">
                    個人支出
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-slate-900">
                    {formatYen(monthlyStats.personalExpenseTotal)}
                  </p>
                </div>
                <div className="rounded-xl bg-emerald-50/70 p-2.5 text-center">
                  <p className="text-[10px] font-semibold text-emerald-700">
                    個人収入
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-emerald-900">
                    {formatYen(monthlyStats.personalIncomeTotal)}
                  </p>
                </div>
              </div>

              {monthlyStats.sortedCategories.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2.5">
                  {monthlyStats.sortedCategories.slice(0, 6).map(([cat, amt]) => (
                    <span
                      key={cat}
                      className="rounded-lg bg-slate-50 px-2 py-1 text-[11px] text-slate-600 ring-1 ring-slate-200/70"
                    >
                      {cat}: <strong>{formatYen(amt)}</strong>
                    </span>
                  ))}
                </div>
              )}
            </section>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { key: "all", label: "すべて" },
                  { key: "shared", label: "共有費" },
                  { key: "personal_expense", label: "個人費" },
                  { key: "personal_income", label: "個人収入" },
                ] as const
              ).map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setLedgerFilter(f.key)}
                  className={`min-h-[34px] rounded-full px-3 text-xs font-semibold ${
                    ledgerFilter === f.key
                      ? "bg-teal-700 text-white"
                      : "border border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredTransactions.length === 0 ? (
              <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-10 text-center text-xs text-slate-500">
                この月の記録はまだありません
              </div>
            ) : (
              <ul className="space-y-2">
                {filteredTransactions.map((tx) => {
                  const payerName = profileMap.get(tx.user_id) ?? "メンバー";
                  const myLinkedAccId =
                    tx.user_id === myProfile.id
                      ? txLinkMap.get(tx.id)
                      : undefined;
                  const myLinkedAccName = myLinkedAccId
                    ? accountMap.get(myLinkedAccId)
                    : undefined;
                  const isSettled = Boolean(tx.settlement_id);
                  const split =
                    tx.scope === "shared"
                      ? computeSplitShares(tx.amount, tx.payer_ratio)
                      : null;

                  return (
                    <li
                      key={tx.id}
                      className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-2xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-medium text-slate-400">
                              {tx.transaction_date.slice(5).replace("-", "/")}
                            </span>
                            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                              {tx.category}
                            </span>
                            {tx.scope === "shared" ? (
                              <span className="inline-flex items-center gap-0.5 rounded-md bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800">
                                <Users className="h-3 w-3" />
                                共有・{payerName}払
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-0.5 rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                <Lock className="h-2.5 w-2.5" />
                                {tx.type === "income" ? "個人収入" : "個人費"}
                              </span>
                            )}
                            {isSettled && (
                              <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                                精算済
                              </span>
                            )}
                          </div>

                          <p className="mt-1 text-sm font-bold text-slate-900">
                            {tx.title}
                          </p>

                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                            {split && (
                              <span>
                                比率 {tx.payer_ratio}:{100 - tx.payer_ratio}（相手分{" "}
                                {formatYen(split.partnerShare)}）
                              </span>
                            )}
                            {myLinkedAccName && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                                口座: {myLinkedAccName}
                              </span>
                            )}
                            {tx.memo && <span>{tx.memo}</span>}
                          </div>
                          {isSettled && (
                            <p className="mt-1 text-[10px] text-slate-400">
                              ※ 精算済みのため編集・削除は精算取り消し後に行えます
                            </p>
                          )}
                        </div>

                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          <span
                            className={`text-base font-bold ${
                              tx.type === "income"
                                ? "text-emerald-700"
                                : "text-slate-900"
                            }`}
                          >
                            {tx.type === "income" ? "+" : ""}
                            {formatYen(tx.amount)}
                          </span>
                          {!isSettled && (
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTx(tx);
                                  setTxModalOpen(true);
                                }}
                                aria-label="編集"
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                              >
                                <Edit3 className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteTransaction(tx)}
                                aria-label="削除"
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}

        {activeTab === "settlement" && (
          <div className="space-y-4">
            <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
              <div className="flex items-center gap-1.5">
                <Scale className="h-4 w-4 text-teal-700" />
                <h2 className="text-sm font-bold text-slate-900">
                  未精算の割り勘バランス
                </h2>
              </div>

              {!partnerProfile ? (
                <p className="mt-3 rounded-xl bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">
                  相手が未登録のため、精算は相手の初回ログイン後に利用できます。
                </p>
              ) : (
                <>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-xl bg-slate-50 p-3">
                      <p className="text-slate-500">
                        {myProfile.display_name}（自分）立替
                      </p>
                      <p className="mt-0.5 text-base font-bold text-slate-900">
                        {formatYen(settlementSummary.myPaidTotal)}
                      </p>
                    </div>
                    <div className="rounded-xl bg-slate-50 p-3">
                      <p className="text-slate-500">
                        {partnerProfile.display_name} 立替
                      </p>
                      <p className="mt-0.5 text-base font-bold text-slate-900">
                        {formatYen(settlementSummary.partnerPaidTotal)}
                      </p>
                    </div>
                  </div>

                  {settlementSummary.amount === 0 ? (
                    <div className="mt-3 flex items-center justify-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-3.5 text-xs font-semibold text-emerald-800">
                      <CheckCircle2 className="h-4 w-4" />
                      現在精算する差額はありません（未精算{" "}
                      {settlementSummary.unsettledCount} 件）
                    </div>
                  ) : (
                    <div className="mt-3 space-y-3 rounded-2xl border border-teal-200 bg-teal-50/50 p-3.5">
                      <div className="text-center">
                        <p className="text-xs font-medium text-teal-800">
                          {profileMap.get(settlementSummary.fromUserId!) ?? ""}{" "}
                          → {profileMap.get(settlementSummary.toUserId!) ?? ""}
                        </p>
                        <p className="mt-1 text-2xl font-bold text-teal-950">
                          {formatYen(settlementSummary.amount)}
                        </p>
                        <p className="mt-0.5 text-[11px] text-teal-700">
                          対象: 未精算の共有費 {settlementSummary.unsettledCount}{" "}
                          件
                        </p>
                      </div>

                      {activeAccounts.length > 0 && (
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700">
                            {settlementSummary.fromUserId === myProfile.id
                              ? "自分の支払い口座（任意・相手非公開）"
                              : "自分の受取口座（任意・相手非公開）"}
                          </label>
                          <select
                            value={settleAccountId}
                            onChange={(e) => setSettleAccountId(e.target.value)}
                            className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium"
                          >
                            <option value="">あとで紐付ける / 紐付けない</option>
                            {activeAccounts.map((acc) => (
                              <option key={acc.id} value={acc.id}>
                                {acc.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <input
                        type="text"
                        value={settleNote}
                        onChange={(e) => setSettleNote(e.target.value)}
                        maxLength={80}
                        placeholder="メモ（例: PayPay送金、現金手渡し）"
                        className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs"
                      />

                      <button
                        type="button"
                        disabled={settling}
                        onClick={handleExecuteSettlement}
                        className="min-h-[46px] w-full rounded-xl bg-teal-700 px-4 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-60"
                      >
                        {settling ? "精算処理中..." : "この内容で精算を完了する"}
                      </button>
                      <p className="text-[10px] leading-relaxed text-slate-500">
                        ※ 精算のお金の受け渡しは個人残高にのみ反映され、支出として二重計上されません。
                      </p>
                    </div>
                  )}
                </>
              )}
            </section>

            <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
              <h3 className="text-sm font-bold text-slate-900">精算履歴</h3>
              {settlements.length === 0 ? (
                <p className="mt-3 py-4 text-center text-xs text-slate-500">
                  まだ精算履歴はありません
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-slate-100">
                  {settlements.map((s) => {
                    const myLink = settlementLinkMap.get(s.id);
                    const isMyOut = s.from_user_id === myProfile.id;
                    const isMyIn = s.to_user_id === myProfile.id;
                    const isParticipant = isMyOut || isMyIn;

                    return (
                      <li
                        key={s.id}
                        className="space-y-2 py-3 first:pt-0 last:pb-0"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-bold text-slate-900">
                              {profileMap.get(s.from_user_id) ?? "メンバー"} →{" "}
                              {profileMap.get(s.to_user_id) ?? "メンバー"}：
                              {formatYen(s.amount)}
                            </p>
                            <p className="mt-0.5 text-[11px] text-slate-500">
                              {s.settled_on}
                              {s.period_label ? ` ・ ${s.period_label}` : ""}
                              {s.note ? ` ・ ${s.note}` : ""}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleUndoSettlement(s)}
                            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-xl border border-rose-200 px-2.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            取り消し
                          </button>
                        </div>

                        {isParticipant && activeAccounts.length > 0 && (
                          <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-[11px]">
                            <span className="shrink-0 font-semibold text-slate-600">
                              {isMyOut ? "自分の出金口座" : "自分の受取口座"}:
                            </span>
                            <select
                              value={myLink?.account_id ?? ""}
                              onChange={(e) =>
                                handleUpdateSettlementAccountLink(
                                  s,
                                  e.target.value
                                )
                              }
                              className="min-h-[32px] rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-800"
                            >
                              <option value="">未紐付け（残高反映なし）</option>
                              {activeAccounts.map((acc) => (
                                <option key={acc.id} value={acc.id}>
                                  {acc.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        )}

        {activeTab === "recurring" && (
          <section className="space-y-3">
            <div className="flex items-center justify-between rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  毎月の固定費（自動補完）
                </h2>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  家賃・光熱費などを当月初回アクセス時に重複なく自動登録します
                </p>
              </div>
              <button
                type="button"
                onClick={openNewRecurring}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-xl bg-teal-700 px-3 text-xs font-semibold text-white hover:bg-teal-800"
              >
                <Plus className="h-4 w-4" />
                追加
              </button>
            </div>

            {recurringList.length === 0 ? (
              <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-10 text-center text-xs text-slate-500">
                登録されている固定費はありません
              </div>
            ) : (
              <ul className="space-y-2.5">
                {recurringList.map((rec) => {
                  const payerName = profileMap.get(rec.user_id) ?? "メンバー";
                  const myLinkedAccId =
                    rec.user_id === myProfile.id
                      ? recurringLinkMap.get(rec.id)
                      : undefined;
                  return (
                    <li
                      key={rec.id}
                      className={`rounded-2xl border bg-white p-3.5 shadow-2xs ${
                        rec.is_active
                          ? "border-slate-200/80"
                          : "border-slate-200 opacity-60"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-0.5 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                              <Repeat className="h-3 w-3" />
                              毎月 {rec.day_of_month}日
                            </span>
                            <span className="rounded-md bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800">
                              {rec.scope === "shared"
                                ? `共有・${payerName}払 (${rec.payer_ratio}:${100 - rec.payer_ratio})`
                                : "個人"}
                            </span>
                          </div>
                          <p className="mt-1 text-sm font-bold text-slate-900">
                            {rec.title} — {formatYen(rec.amount)}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {rec.category}
                            {myLinkedAccId
                              ? ` ・ 口座: ${accountMap.get(myLinkedAccId) ?? ""}`
                              : ""}
                            {rec.last_generated_month
                              ? ` ・ 最終生成: ${rec.last_generated_month}`
                              : " ・ 未生成"}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleToggleRecurringActive(rec)}
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                              rec.is_active
                                ? "bg-teal-50 text-teal-800"
                                : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            {rec.is_active ? "ON" : "OFF"}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditRecurring(rec)}
                            aria-label="編集"
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteRecurring(rec)}
                            aria-label="削除"
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {activeTab === "accounts" && (
          <AccountsPanel
            myProfile={myProfile}
            accounts={accounts}
            balanceMap={balanceMap}
            totalBalance={totalBalance}
            transfers={transfers}
            adjustments={adjustments}
            hideBalance={hideBalance}
            onToggleHideBalance={toggleHideBalance}
            onAccountsChange={(nextAccounts) => {
              void mutatePersonal(
                (prev) => (prev ? { ...prev, accounts: nextAccounts } : prev),
                { revalidate: false }
              );
              void revalidateByPrefixes(["home:"]);
            }}
            onTransfersChange={(nextTransfers) => {
              void mutatePersonal(
                (prev) => (prev ? { ...prev, transfers: nextTransfers } : prev),
                { revalidate: false }
              );
              void revalidateByPrefixes(["home:"]);
            }}
            onAdjustmentsChange={(nextAdjustments) => {
              void mutatePersonal(
                (prev) =>
                  prev ? { ...prev, adjustments: nextAdjustments } : prev,
                { revalidate: false }
              );
              void revalidateByPrefixes(["home:"]);
            }}
            onToast={setToast}
          />
        )}
      </main>

      <TransactionFormModal
        open={txModalOpen}
        onClose={() => setTxModalOpen(false)}
        myProfile={myProfile}
        partnerProfile={partnerProfile}
        myAccounts={accounts}
        editingTransaction={editingTx}
        editingAccountId={editingTx ? (txLinkMap.get(editingTx.id) ?? null) : null}
        onSaved={({
          transaction,
          mode,
          accountLink,
          removedAccountLinkTxId,
        }) => {
          const inViewedMonth =
            transaction.transaction_date.startsWith(currentYmPrefix);
          void mutateMonthTx(
            (prev) => {
              const list = (prev ?? []).filter((t) => t.id !== transaction.id);
              return inViewedMonth
                ? [transaction, ...list].sort((a, b) =>
                    b.transaction_date.localeCompare(a.transaction_date)
                  )
                : list;
            },
            { revalidate: false }
          );
          void mutateShared(
            (prev) => {
              if (!prev) return prev;
              const without = prev.unsettledShared.filter(
                (t) => t.id !== transaction.id
              );
              const isUnsettledShared =
                transaction.scope === "shared" &&
                transaction.type === "expense" &&
                transaction.settlement_id === null;
              return {
                ...prev,
                unsettledShared: isUnsettledShared
                  ? [transaction, ...without]
                  : without,
              };
            },
            { revalidate: false }
          );
          void mutatePersonal(
            (prev) => {
              if (!prev) return prev;
              const myTxFiltered = prev.myTransactions.filter(
                (t) => t.id !== transaction.id
              );
              const nextMyTx =
                transaction.user_id === myProfile.id
                  ? [
                      {
                        id: transaction.id,
                        user_id: transaction.user_id,
                        type: transaction.type,
                        amount: transaction.amount,
                      },
                      ...myTxFiltered,
                    ]
                  : myTxFiltered;
              let nextLinks = prev.txLinks;
              if (accountLink) {
                nextLinks = [
                  accountLink,
                  ...prev.txLinks.filter(
                    (l) => l.transaction_id !== transaction.id
                  ),
                ];
              } else if (removedAccountLinkTxId) {
                nextLinks = prev.txLinks.filter(
                  (l) => l.transaction_id !== removedAccountLinkTxId
                );
              }
              return {
                ...prev,
                myTransactions: nextMyTx,
                txLinks: nextLinks,
              };
            },
            { revalidate: false }
          );
          void revalidateByPrefixes(["home:", "budget-month:"]);
          setToast(
            mode === "created"
              ? `「${transaction.title}」を記録しました`
              : `「${transaction.title}」を更新しました`
          );
        }}
      />

      {recModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 sm:items-center"
          onClick={() => setRecModalOpen(false)}
        >
          <div
            className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 pb-8 shadow-xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                {editingRec ? "固定費を編集" : "固定費テンプレートを追加"}
              </h2>
              <button
                type="button"
                onClick={() => setRecModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveRecurring} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-600">
                  内容 <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={recTitle}
                  onChange={(e) => setRecTitle(e.target.value)}
                  maxLength={100}
                  required
                  placeholder="例: 家賃、光回線、サブスク"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    金額（円）
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={recAmount}
                    onChange={(e) => setRecAmount(e.target.value)}
                    required
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    毎月の登録日（1〜31）
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="31"
                    value={recDay}
                    onChange={(e) => setRecDay(e.target.value)}
                    required
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                  />
                </div>
              </div>
              <p className="text-[10px] text-slate-400">
                ※ 2月の31日など存在しない日付はその月の最終日に自動で丸められます。
              </p>

              <div>
                <label className="block text-xs font-medium text-slate-600">
                  カテゴリ
                </label>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {EXPENSE_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setRecCategory(cat)}
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                        recCategory === cat
                          ? "bg-teal-700 text-white"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={
                    Boolean(editingRec) && editingRec?.user_id !== myProfile.id
                  }
                  onClick={() => setRecScope("shared")}
                  className={`min-h-[40px] rounded-xl border text-xs font-semibold ${
                    recScope === "shared"
                      ? "border-teal-600 bg-teal-50 text-teal-800"
                      : "border-slate-200 text-slate-600"
                  }`}
                >
                  共有費
                </button>
                <button
                  type="button"
                  disabled={
                    Boolean(editingRec) && editingRec?.user_id !== myProfile.id
                  }
                  onClick={() => setRecScope("personal")}
                  className={`min-h-[40px] rounded-xl border text-xs font-semibold ${
                    recScope === "personal"
                      ? "border-slate-700 bg-slate-800 text-white"
                      : "border-slate-200 text-slate-600"
                  }`}
                >
                  個人費（自分のみ）
                </button>
              </div>

              {recScope === "shared" && (
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    自分の負担割合 (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={recRatio}
                    onChange={(e) => setRecRatio(e.target.value)}
                    className="mt-1 min-h-[42px] w-28 rounded-xl border border-slate-200 px-3 text-sm font-semibold"
                  />
                </div>
              )}

              {(!editingRec || editingRec.user_id === myProfile.id) &&
                activeAccounts.length > 0 && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600">
                      引き落とし口座（自分専用・相手非公開）
                    </label>
                    <select
                      value={recAccountId}
                      onChange={(e) => setRecAccountId(e.target.value)}
                      className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium"
                    >
                      <option value="">口座に紐付けない</option>
                      {activeAccounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

              <input
                type="text"
                value={recMemo}
                onChange={(e) => setRecMemo(e.target.value)}
                maxLength={100}
                placeholder="メモ（任意）"
                className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
              />

              <button
                type="submit"
                disabled={recSaving}
                className="min-h-[48px] w-full rounded-2xl bg-teal-700 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {recSaving ? "保存中..." : "固定費を保存"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
