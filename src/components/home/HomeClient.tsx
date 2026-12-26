"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import {
  Clock,
  ShoppingCart,
  MinusCircle,
  Wallet,
  CheckCircle2,
  Circle,
  ChevronRight,
  RotateCcw,
  Plus,
  Edit3,
  Lock,
  Pin,
  CheckCheck,
  MessageSquare,
  AlertTriangle,
  PackagePlus,
  Calendar,
  Eye,
  EyeOff,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  addDaysToDateStr,
  calculateNextDueDate,
  formatDateJa,
  formatMonthDayDow,
  formatReturnPlanSummary,
  formatShortDate,
  getTodayJst,
} from "@/lib/date";
import { CATEGORY_LABELS, formatInventoryQuantity } from "@/lib/inventory";
import { computeSettlementSummary, formatYen } from "@/lib/budget";
import { useAppSession } from "@/components/providers/AppProvider";
import {
  fetchHomeData,
  fetchMyReturnHistory,
  fetchPersonalAccountsData,
} from "@/lib/client-fetchers";
import { revalidateByPrefixes, swrKeys } from "@/lib/swr-keys";
import { PageRetryError, PageSkeleton } from "@/components/layout/PageSkeleton";
import { ReturnPlanSheet } from "@/components/home/ReturnPlanSheet";
import { ShoppingFormModal } from "@/components/shopping/ShoppingFormModal";
import {
  InventoryFormModal,
  type InventoryPrefill,
} from "@/components/inventory/InventoryFormModal";
import { TransactionFormModal } from "@/components/budget/TransactionFormModal";
import type { BoardPost, Chore, ShoppingItem } from "@/lib/types";

const HIDE_BALANCE_STORAGE_KEY = "benlich:hide_balance";

export function HomeClient() {
  const { myProfile, partnerProfile, profiles } = useAppSession();
  const todayStr = getTodayJst();
  const next2DaysStr = addDaysToDateStr(todayStr, 2);

  const {
    data: homeData,
    error: homeError,
    mutate: mutateHome,
  } = useSWR(swrKeys.home(todayStr), () =>
    fetchHomeData(myProfile.id, todayStr)
  );

  const { data: myReturnHistory, mutate: mutateMyReturnHistory } = useSWR(
    swrKeys.myReturnHistory(myProfile.id),
    () => fetchMyReturnHistory(myProfile.id)
  );

  const { data: balanceData, mutate: mutatePersonalAccounts } = useSWR(
    swrKeys.personalAccounts(myProfile.id),
    () => fetchPersonalAccountsData(myProfile.id)
  );

  const [hideBalance, setHideBalance] = useState(false);
  const [returnSheetOpen, setReturnSheetOpen] = useState(false);
  const [returnSheetDate, setReturnSheetDate] = useState<string>(todayStr);
  const [shoppingModalOpen, setShoppingModalOpen] = useState(false);
  const [inventoryModalOpen, setInventoryModalOpen] = useState(false);
  const [inventoryPrefill, setInventoryPrefill] =
    useState<InventoryPrefill | null>(null);
  const [txModalOpen, setTxModalOpen] = useState(false);

  const [toast, setToast] = useState<{
    message: string;
    undoAction?: () => Promise<void>;
    handoffItem?: ShoppingItem;
  } | null>(null);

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

  const settlementSummary = useMemo(
    () =>
      computeSettlementSummary(
        homeData?.unsettledShared ?? [],
        myProfile.id,
        partnerProfile?.id ?? null
      ),
    [homeData?.unsettledShared, myProfile.id, partnerProfile?.id]
  );

  if (!homeData && homeError) {
    return <PageRetryError onRetry={() => void mutateHome()} />;
  }

  if (!homeData) {
    return <PageSkeleton />;
  }

  const categoryMap = new Map(homeData.categories.map((c) => [c.id, c.name]));
  const myAccounts = balanceData?.accounts ?? [];
  const totalBalance = balanceData?.totalBalance ?? 0;

  function showToast(
    message: string,
    options?: {
      undoAction?: () => Promise<void>;
      handoffItem?: ShoppingItem;
    }
  ) {
    setToast({
      message,
      undoAction: options?.undoAction,
      handoffItem: options?.handoffItem,
    });
  }

  const myTodayPlan =
    homeData.upcomingPlans.find(
      (p) => p.user_id === myProfile.id && p.plan_date === todayStr
    ) ?? null;
  const partnerTodayPlan = partnerProfile
    ? (homeData.upcomingPlans.find(
        (p) => p.user_id === partnerProfile.id && p.plan_date === todayStr
      ) ?? null)
    : null;

  // 明日以降の帰宅予定（直近2日：明日・明後日）
  const futurePlans = homeData.upcomingPlans
    .filter((p) => p.plan_date > todayStr && p.plan_date <= next2DaysStr)
    .sort((a, b) => a.plan_date.localeCompare(b.plan_date));

  const myPlanSummary = formatReturnPlanSummary(myTodayPlan);
  const partnerPlanSummary = formatReturnPlanSummary(partnerTodayPlan);

  function openReturnSheetFor(dateStr: string) {
    setReturnSheetDate(dateStr);
    setReturnSheetOpen(true);
  }

  // 楽観的 UI: 伝言板「見たよ」
  async function handleMarkBoardRead(post: BoardPost) {
    const nowIso = new Date().toISOString();
    const snapshot = homeData;
    void mutateHome(
      (prev) =>
        prev
          ? {
              ...prev,
              boardPosts: prev.boardPosts
                .map((p) =>
                  p.id === post.id
                    ? { ...p, read_by: myProfile.id, read_at: nowIso }
                    : p
                )
                .filter(
                  (p) =>
                    p.is_pinned || (p.author_id !== myProfile.id && !p.read_at)
                ),
            }
          : prev,
      { revalidate: false }
    );

    const supabase = createClient();
    const { error } = await supabase
      .from("board_posts")
      .update({ read_by: myProfile.id, read_at: nowIso })
      .eq("id", post.id);

    if (error) {
      void mutateHome(snapshot, { revalidate: false });
      showToast("既読の更新に失敗しました。");
      return;
    }
    void revalidateByPrefixes([swrKeys.board()]);
    showToast("「見たよ」を付けました");
  }

  // 楽観的 UI: 家事完了チェック
  async function handleCompleteChore(chore: Chore) {
    const snapshot = homeData;
    void mutateHome(
      (prev) =>
        prev
          ? { ...prev, chores: prev.chores.filter((c) => c.id !== chore.id) }
          : prev,
      { revalidate: false }
    );

    const supabase = createClient();
    const nowIso = new Date().toISOString();

    const { error: updateError } = await supabase
      .from("chores")
      .update({
        status: "completed",
        completed_at: nowIso,
        completed_by: myProfile.id,
      })
      .eq("id", chore.id);

    if (updateError) {
      void mutateHome(snapshot, { revalidate: false });
      showToast("家事の完了処理に失敗しました。");
      return;
    }

    let generatedNextId: string | null = null;
    if (chore.recurrence_type !== "none") {
      const nextDue = calculateNextDueDate(
        chore.due_date,
        chore.recurrence_type,
        chore.recurrence_interval
      );
      const { data: nextData } = await supabase
        .from("chores")
        .insert({
          title: chore.title,
          category_id: chore.category_id,
          assignee_id: chore.assignee_id,
          due_date: nextDue,
          recurrence_type: chore.recurrence_type,
          recurrence_interval: chore.recurrence_interval,
          memo: chore.memo,
          status: "open",
          created_by: myProfile.id,
        })
        .select("id")
        .single();
      if (nextData) {
        generatedNextId = (nextData as { id: string }).id;
      }
    }

    const { data: logData } = await supabase
      .from("chore_logs")
      .insert({
        chore_id: chore.id,
        chore_title: chore.title,
        category_name: chore.category_id
          ? (categoryMap.get(chore.category_id) ?? null)
          : null,
        completed_by: myProfile.id,
        completed_at: nowIso,
        generated_next_chore_id: generatedNextId,
      })
      .select("id")
      .single();

    const logId = (logData as { id: string } | null)?.id ?? null;
    void revalidateByPrefixes([swrKeys.chores()]);

    showToast(
      generatedNextId
        ? `「${chore.title}」を完了（次回分を作成しました）`
        : `「${chore.title}」を完了しました`,
      {
        undoAction: async () => {
          await Promise.all([
            supabase
              .from("chores")
              .update({
                status: "open",
                completed_at: null,
                completed_by: null,
              })
              .eq("id", chore.id),
            generatedNextId
              ? supabase
                  .from("chores")
                  .delete()
                  .eq("id", generatedNextId)
                  .eq("status", "open")
              : Promise.resolve(),
            logId
              ? supabase.from("chore_logs").delete().eq("id", logId)
              : Promise.resolve(),
          ]);
          void mutateHome();
          void revalidateByPrefixes([swrKeys.chores()]);
          setToast(null);
        },
      }
    );
  }

  // 楽観的 UI: 買い物購入チェック
  async function handlePurchaseShoppingItem(item: ShoppingItem) {
    const snapshot = homeData;
    void mutateHome(
      (prev) =>
        prev
          ? {
              ...prev,
              shoppingItems: prev.shoppingItems.filter((i) => i.id !== item.id),
            }
          : prev,
      { revalidate: false }
    );

    const supabase = createClient();
    const nowIso = new Date().toISOString();

    const { error } = await supabase
      .from("shopping_items")
      .update({
        is_purchased: true,
        purchased_at: nowIso,
        purchased_by: myProfile.id,
      })
      .eq("id", item.id);

    if (error) {
      void mutateHome(snapshot, { revalidate: false });
      showToast("購入チェックに失敗しました。");
      return;
    }

    void revalidateByPrefixes([swrKeys.shopping()]);

    showToast(`「${item.name}」を購入済みにしました`, {
      handoffItem: item,
      undoAction: async () => {
        await supabase
          .from("shopping_items")
          .update({
            is_purchased: false,
            purchased_at: null,
            purchased_by: null,
          })
          .eq("id", item.id);
        void mutateHome();
        void revalidateByPrefixes([swrKeys.shopping()]);
        setToast(null);
      },
    });
  }

  const unpurchasedShopping = homeData.shoppingItems.filter(
    (i) => !i.is_purchased
  );

  return (
    <div className="mx-auto max-w-lg px-4 pt-4">
      <header className="flex items-center justify-between pb-3">
        <div>
          <p className="text-xs font-medium text-teal-700">
            {formatDateJa(todayStr)}
          </p>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Benlich
          </h1>
        </div>
        <Link
          href="/settings"
          className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs"
        >
          {myProfile.display_name}
        </Link>
      </header>

      {toast && (
        <div className="mb-3 space-y-2 rounded-2xl bg-slate-900 px-4 py-3 text-xs text-white shadow-md">
          <div className="flex items-center justify-between gap-2">
            <span className="leading-snug">{toast.message}</span>
            <div className="flex shrink-0 items-center gap-2">
              {toast.undoAction && (
                <button
                  type="button"
                  onClick={() => void toast.undoAction?.()}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1.5 font-semibold text-teal-200 hover:bg-white/25"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  取り消し
                </button>
              )}
              <button
                type="button"
                onClick={() => setToast(null)}
                className="rounded-lg px-2 py-1 text-slate-300 hover:text-white"
              >
                閉じる
              </button>
            </div>
          </div>
          {toast.handoffItem && (
            <button
              type="button"
              onClick={() => {
                setInventoryPrefill({
                  name: toast.handoffItem!.name,
                  quantity: Number(toast.handoffItem!.quantity),
                  unitLabel: toast.handoffItem!.unit,
                  memo: toast.handoffItem!.note,
                });
                setInventoryModalOpen(true);
              }}
              className="inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-xl bg-teal-600 px-3 text-xs font-bold text-white hover:bg-teal-500"
            >
              <PackagePlus className="h-4 w-4" />
              このまま「{toast.handoffItem.name}」を在庫・支出に登録する
            </button>
          )}
        </div>
      )}

      <main className="space-y-4">
        {/* 1. 今日の二人 + 明日以降の帰宅予定（直近2日：明日・明後日） */}
        <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">今日の二人</h2>
            <button
              type="button"
              onClick={() => openReturnSheetFor(todayStr)}
              className="inline-flex items-center gap-1 rounded-xl bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100"
            >
              <Edit3 className="h-3.5 w-3.5" />
              {myPlanSummary.isUnset ? "入力する" : "変更・未来日"}
            </button>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => openReturnSheetFor(todayStr)}
              className={`flex flex-col rounded-2xl border p-3 text-left transition active:scale-[0.98] ${
                myPlanSummary.isUnset
                  ? "border-dashed border-teal-400 bg-teal-50/40"
                  : myTodayPlan?.status === "home"
                    ? "border-emerald-200 bg-emerald-50/50"
                    : "border-slate-200 bg-slate-50/60"
              }`}
            >
              <span className="text-xs font-medium text-slate-500">
                {myProfile.display_name}（自分）
              </span>
              <span
                className={`mt-1 text-lg font-bold ${
                  myPlanSummary.isUnset
                    ? "text-teal-700"
                    : myTodayPlan?.status === "home"
                      ? "text-emerald-800"
                      : "text-slate-900"
                }`}
              >
                {myPlanSummary.isUnset
                  ? "タップして入力"
                  : myPlanSummary.primary}
              </span>
              {myPlanSummary.dinnerLabel && (
                <span className="mt-1 inline-flex w-fit rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 ring-1 ring-slate-200">
                  {myPlanSummary.dinnerLabel}
                </span>
              )}
              {myTodayPlan?.note && (
                <p className="mt-1.5 line-clamp-2 text-[11px] text-slate-500">
                  {myTodayPlan.note}
                </p>
              )}
            </button>

            <div
              className={`flex flex-col rounded-2xl border p-3 ${
                partnerTodayPlan?.status === "home"
                  ? "border-emerald-200 bg-emerald-50/50"
                  : "border-slate-200 bg-slate-50/60"
              }`}
            >
              <span className="text-xs font-medium text-slate-500">
                {partnerProfile ? partnerProfile.display_name : "相手（未登録）"}
              </span>
              {!partnerProfile ? (
                <>
                  <span className="mt-1 text-base font-semibold text-slate-400">
                    未登録
                  </span>
                  <span className="mt-1 text-[11px] text-slate-400">
                    相手の初回ログイン待ち
                  </span>
                </>
              ) : (
                <>
                  <span
                    className={`mt-1 text-lg font-bold ${
                      partnerPlanSummary.isUnset
                        ? "text-slate-400"
                        : partnerTodayPlan?.status === "home"
                          ? "text-emerald-800"
                          : "text-slate-900"
                    }`}
                  >
                    {partnerPlanSummary.primary}
                  </span>
                  {partnerPlanSummary.dinnerLabel && (
                    <span className="mt-1 inline-flex w-fit rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 ring-1 ring-slate-200">
                      {partnerPlanSummary.dinnerLabel}
                    </span>
                  )}
                  {partnerTodayPlan?.note && (
                    <p className="mt-1.5 line-clamp-2 text-[11px] text-slate-500">
                      {partnerTodayPlan.note}
                    </p>
                  )}
                </>
              )}
            </div>
          </div>

          {/* 明日以降の帰宅予定（明日・明後日の直近2日＋カレンダーへのリンク） */}
          <div className="mt-3 border-t border-slate-100 pt-2.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
              <span className="inline-flex items-center gap-1">
                <Calendar className="h-3.5 w-3.5 text-teal-700" />
                明日・明後日の帰宅予定
              </span>
              <Link
                href="/calendar"
                className="inline-flex items-center gap-0.5 text-teal-700 hover:underline"
              >
                カレンダーで全部見る
                <ChevronRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            {futurePlans.length === 0 ? (
              <p className="mt-1.5 text-[11px] text-slate-400">
                明日・明後日の登録済み予定はありません
              </p>
            ) : (
              <ul className="mt-1.5 space-y-1">
                {futurePlans.map((plan) => {
                  const isMine = plan.user_id === myProfile.id;
                  const summary = formatReturnPlanSummary(plan);
                  const who = profileMap.get(plan.user_id) ?? "メンバー";
                  const content = (
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="shrink-0 font-semibold text-slate-700">
                          {formatMonthDayDow(plan.plan_date)}
                        </span>
                        <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          {who}
                        </span>
                        <span className="truncate font-medium text-slate-900">
                          {summary.primary}
                          {summary.dinnerLabel ? ` (${summary.dinnerLabel})` : ""}
                        </span>
                      </div>
                      {isMine && (
                        <span className="shrink-0 text-[10px] font-semibold text-teal-700">
                          編集
                        </span>
                      )}
                    </div>
                  );

                  return (
                    <li key={plan.id}>
                      {isMine ? (
                        <button
                          type="button"
                          onClick={() => openReturnSheetFor(plan.plan_date)}
                          className="w-full rounded-xl bg-slate-50 px-2.5 py-1.5 text-left hover:bg-teal-50/70"
                        >
                          {content}
                        </button>
                      ) : (
                        <div className="rounded-xl bg-slate-50 px-2.5 py-1.5">
                          {content}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* クイック操作ボタン */}
        <section aria-label="クイック操作" className="grid grid-cols-4 gap-2">
          <button
            type="button"
            onClick={() => openReturnSheetFor(todayStr)}
            className="flex min-h-[68px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-slate-200/80 bg-white px-2 py-2.5 text-slate-800 shadow-2xs transition active:scale-[0.97] hover:border-teal-300"
          >
            <Clock className="h-5 w-5 text-teal-700" />
            <span className="text-[11px] font-semibold">帰宅入力</span>
          </button>
          <button
            type="button"
            onClick={() => setShoppingModalOpen(true)}
            className="flex min-h-[68px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-slate-200/80 bg-white px-2 py-2.5 text-slate-800 shadow-2xs transition active:scale-[0.97] hover:border-teal-300"
          >
            <ShoppingCart className="h-5 w-5 text-teal-700" />
            <span className="text-[11px] font-semibold">買い物追加</span>
          </button>
          <Link
            href="/inventory/bulk"
            className="flex min-h-[68px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-slate-200/80 bg-white px-2 py-2.5 text-slate-800 shadow-2xs transition active:scale-[0.97] hover:border-teal-300"
          >
            <MinusCircle className="h-5 w-5 text-teal-700" />
            <span className="text-[11px] font-semibold">一括減算</span>
          </Link>
          <button
            type="button"
            onClick={() => setTxModalOpen(true)}
            className="flex min-h-[68px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-slate-200/80 bg-white px-2 py-2.5 text-slate-800 shadow-2xs transition active:scale-[0.97] hover:border-teal-300"
          >
            <Wallet className="h-5 w-5 text-teal-700" />
            <span className="text-[11px] font-semibold">支出追加</span>
          </button>
        </section>

        {/* 伝言板カード */}
        <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <MessageSquare className="h-4 w-4 text-teal-700" />
              <h2 className="text-sm font-bold text-slate-900">伝言板</h2>
            </div>
            <Link
              href="/board"
              className="inline-flex items-center gap-0.5 text-xs font-semibold text-teal-700"
            >
              投稿・一覧
              <ChevronRight className="h-4 w-4" />
            </Link>
          </div>

          {homeData.boardPosts.length === 0 ? (
            <p className="mt-2.5 rounded-xl bg-slate-50 px-3 py-3 text-center text-xs text-slate-500">
              ピン留めや未読の伝言はありません
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {homeData.boardPosts.slice(0, 4).map((post) => {
                const authorName = profileMap.get(post.author_id) ?? "メンバー";
                const canMarkRead =
                  post.author_id !== myProfile.id && !post.read_at;
                return (
                  <li
                    key={post.id}
                    className={`rounded-xl border p-3 ${
                      post.is_pinned
                        ? "border-amber-200 bg-amber-50/40"
                        : "border-teal-200 bg-teal-50/30"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <span className="font-bold text-slate-800">
                          {authorName}
                        </span>
                        {post.is_pinned && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                            <Pin className="h-2.5 w-2.5" />
                            ピン
                          </span>
                        )}
                        {canMarkRead && (
                          <span className="rounded-full bg-teal-700 px-1.5 py-0.5 text-[10px] font-bold text-white">
                            未読
                          </span>
                        )}
                      </div>
                      {canMarkRead && (
                        <button
                          type="button"
                          onClick={() => handleMarkBoardRead(post)}
                          className="inline-flex min-h-[28px] items-center gap-1 rounded-lg bg-teal-700 px-2.5 text-[11px] font-semibold text-white hover:bg-teal-800"
                        >
                          <CheckCheck className="h-3.5 w-3.5" />
                          見たよ
                        </button>
                      )}
                    </div>
                    <p className="mt-1.5 line-clamp-3 whitespace-pre-wrap text-xs leading-relaxed text-slate-800">
                      {post.body}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* 2. 自分の家事タスク */}
        <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">
              自分の家事タスク
            </h2>
            <Link
              href="/chores"
              className="inline-flex items-center gap-0.5 text-xs font-semibold text-teal-700"
            >
              すべて見る
              <ChevronRight className="h-4 w-4" />
            </Link>
          </div>

          {homeData.chores.length === 0 ? (
            <p className="mt-3 rounded-xl bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">
              今日・期限が近い家事タスクはありません
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100">
              {homeData.chores.slice(0, 6).map((chore) => {
                const isOverdue = Boolean(
                  chore.due_date && chore.due_date < todayStr
                );
                const isToday = chore.due_date === todayStr;
                const categoryName = chore.category_id
                  ? categoryMap.get(chore.category_id)
                  : null;
                return (
                  <li
                    key={chore.id}
                    className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <button
                      type="button"
                      onClick={() => handleCompleteChore(chore)}
                      aria-label={`${chore.title}を完了`}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-teal-50 hover:text-teal-700 active:scale-95"
                    >
                      <Circle className="h-5 w-5" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-900">
                        {chore.title}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                        {categoryName && (
                          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600">
                            {categoryName}
                          </span>
                        )}
                        <span
                          className={
                            isOverdue
                              ? "font-semibold text-rose-600"
                              : isToday
                                ? "font-semibold text-amber-700"
                                : "text-slate-500"
                          }
                        >
                          {formatShortDate(chore.due_date)}
                        </span>
                        {chore.assignee_id === null && (
                          <span className="text-slate-400">・どちらでも</span>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* 3. 期限が近い食材 */}
        <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              <h2 className="text-sm font-bold text-slate-900">
                期限が近い食材
              </h2>
              {homeData.expiringItems.length > 0 && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                  {homeData.expiringItems.length}件
                </span>
              )}
            </div>
            <Link
              href="/inventory"
              className="inline-flex items-center gap-0.5 text-xs font-semibold text-teal-700"
            >
              在庫を見る
              <ChevronRight className="h-4 w-4" />
            </Link>
          </div>

          {homeData.expiringItems.length === 0 ? (
            <p className="mt-3 rounded-xl bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">
              今日・明日切れる食材はありません
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100">
              {homeData.expiringItems.slice(0, 6).map((item) => {
                const isExpired = Boolean(
                  item.expires_on && item.expires_on < todayStr
                );
                return (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-slate-900">
                          {item.name}
                        </span>
                        <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          {CATEGORY_LABELS[item.category]}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        残り: {formatInventoryQuantity(item)}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                        isExpired
                          ? "bg-rose-100 text-rose-700"
                          : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {isExpired
                        ? `期限切れ (${formatShortDate(item.expires_on)})`
                        : `${formatShortDate(item.expires_on)}まで`}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* 4. 買い物リスト */}
        <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900">買い物リスト</h2>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                残り {unpurchasedShopping.length}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShoppingModalOpen(true)}
                className="inline-flex items-center gap-0.5 rounded-lg bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800"
              >
                <Plus className="h-3.5 w-3.5" />
                追加
              </button>
              <Link
                href="/shopping"
                className="inline-flex items-center gap-0.5 text-xs font-semibold text-teal-700"
              >
                一覧
                <ChevronRight className="h-4 w-4" />
              </Link>
            </div>
          </div>

          {unpurchasedShopping.length === 0 ? (
            <p className="mt-3 rounded-xl bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">
              残っている買い物はありません
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100">
              {unpurchasedShopping.slice(0, 6).map((item) => (
                <li
                  key={item.id}
                  className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0"
                >
                  <button
                    type="button"
                    onClick={() => handlePurchaseShoppingItem(item)}
                    aria-label={`${item.name}を購入済みにする`}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-teal-50 hover:text-teal-700 active:scale-95"
                  >
                    <CheckCircle2 className="h-5 w-5" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-slate-900">
                        {item.name}
                      </span>
                      {item.priority === "high" && (
                        <span className="shrink-0 rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                          急ぎ
                        </span>
                      )}
                      {item.scope === "personal" && (
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          <Lock className="h-2.5 w-2.5" />
                          個人
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {item.quantity}
                      {item.unit}
                      {item.note ? ` ・ ${item.note}` : ""}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 5. お金 */}
        <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Wallet className="h-4 w-4 text-teal-700" />
              <h2 className="text-sm font-bold text-slate-900">お金</h2>
            </div>
            <Link
              href="/budget"
              className="inline-flex items-center gap-0.5 text-xs font-semibold text-teal-700"
            >
              家計簿を見る
              <ChevronRight className="h-4 w-4" />
            </Link>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <Link
              href="/budget"
              className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3 transition hover:border-teal-300"
            >
              <span className="text-[11px] font-medium text-slate-500">
                現在の精算額
              </span>
              {!partnerProfile ? (
                <p className="mt-1 text-sm font-semibold text-slate-400">
                  相手未登録
                </p>
              ) : settlementSummary.amount === 0 ? (
                <p className="mt-1 text-base font-bold text-emerald-700">
                  精算なし
                </p>
              ) : (
                <>
                  <p className="mt-1 text-lg font-bold text-teal-900">
                    {formatYen(settlementSummary.amount)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {profileMap.get(settlementSummary.fromUserId!) ?? ""} →{" "}
                    {profileMap.get(settlementSummary.toUserId!) ?? ""}
                  </p>
                </>
              )}
            </Link>

            <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3">
              <div className="flex items-center justify-between gap-1">
                <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-slate-500">
                  <Lock className="h-3 w-3" />
                  個人残高
                </span>
                <button
                  type="button"
                  onClick={toggleHideBalance}
                  aria-label={hideBalance ? "残高を表示" : "残高を隠す"}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70"
                >
                  {hideBalance ? (
                    <Eye className="h-3.5 w-3.5" />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
              <p className="mt-1 text-lg font-bold text-slate-900">
                {hideBalance ? "¥ ••••••" : formatYen(totalBalance)}
              </p>
              <p className="mt-0.5 text-[10px] text-slate-400">
                自分のみ表示（{myAccounts.filter((a) => !a.is_archived).length}
                口座）
              </p>
            </div>
          </div>
        </section>
      </main>

      {/* 帰宅・在宅入力シート */}
      <ReturnPlanSheet
        open={returnSheetOpen}
        onClose={() => setReturnSheetOpen(false)}
        todayStr={todayStr}
        initialDate={returnSheetDate}
        myProfile={myProfile}
        myPlans={myReturnHistory ?? []}
        onSaved={(saved, planDate) => {
          void mutateHome(
            (prev) => {
              if (!prev) return prev;
              const filtered = prev.upcomingPlans.filter(
                (p) =>
                  !(p.user_id === myProfile.id && p.plan_date === planDate)
              );
              const shouldInclude =
                saved && planDate >= todayStr && planDate <= next2DaysStr;
              return {
                ...prev,
                upcomingPlans: shouldInclude ? [saved, ...filtered] : filtered,
              };
            },
            { revalidate: false }
          );
          void mutateMyReturnHistory(
            (prev) => {
              const list = (prev ?? []).filter((p) => p.plan_date !== planDate);
              return saved ? [saved, ...list] : list;
            },
            { revalidate: false }
          );
          void revalidateByPrefixes(["calendar:"]);
          showToast(
            saved
              ? `${formatMonthDayDow(planDate)} の予定を更新しました`
              : `${formatMonthDayDow(planDate)} の予定を取り消しました`
          );
        }}
      />

      {/* 買い物追加モーダル */}
      <ShoppingFormModal
        open={shoppingModalOpen}
        onClose={() => setShoppingModalOpen(false)}
        myProfile={myProfile}
        partnerProfile={partnerProfile}
        existingItems={homeData.shoppingItems}
        onSaved={(item, mode) => {
          void mutateHome(
            (prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                shoppingItems:
                  mode === "created"
                    ? [item, ...prev.shoppingItems]
                    : prev.shoppingItems.map((i) =>
                        i.id === item.id ? item : i
                      ),
              };
            },
            { revalidate: false }
          );
          void revalidateByPrefixes([swrKeys.shopping()]);
          showToast(
            mode === "created"
              ? `「${item.name}」を追加しました`
              : `「${item.name}」を更新しました`
          );
        }}
      />

      {/* 在庫・支出引き継ぎモーダル */}
      <InventoryFormModal
        open={inventoryModalOpen}
        onClose={() => {
          setInventoryModalOpen(false);
          setInventoryPrefill(null);
        }}
        myProfile={myProfile}
        partnerProfile={partnerProfile}
        myAccounts={myAccounts}
        prefill={inventoryPrefill}
        onSaved={({ item, expenseRecorded }) => {
          void mutateHome();
          void revalidateByPrefixes([
            swrKeys.inventory(),
            swrKeys.inventoryPurchases(),
            swrKeys.inventoryLogs(),
          ]);
          if (expenseRecorded) {
            void mutatePersonalAccounts();
            void revalidateByPrefixes(["budget-month:", swrKeys.budgetShared()]);
          }
          showToast(
            expenseRecorded
              ? `「${item.name}」を在庫と家計簿に登録しました`
              : `「${item.name}」を在庫に登録しました`
          );
        }}
      />

      {/* クイック支出追加モーダル */}
      <TransactionFormModal
        open={txModalOpen}
        onClose={() => setTxModalOpen(false)}
        myProfile={myProfile}
        partnerProfile={partnerProfile}
        myAccounts={myAccounts}
        onSaved={({ transaction, accountLink }) => {
          if (
            transaction.scope === "shared" &&
            transaction.type === "expense" &&
            transaction.settlement_id === null
          ) {
            void mutateHome(
              (prev) =>
                prev
                  ? {
                      ...prev,
                      unsettledShared: [transaction, ...prev.unsettledShared],
                    }
                  : prev,
              { revalidate: false }
            );
          }
          if (accountLink) {
            void mutatePersonalAccounts();
          }
          void revalidateByPrefixes(["budget-month:", swrKeys.budgetShared()]);
          showToast(
            `「${transaction.title}」(${formatYen(transaction.amount)}) を記録しました`
          );
        }}
      />
    </div>
  );
}
