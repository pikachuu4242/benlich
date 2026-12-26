"use client";

import { useEffect, useState } from "react";
import { X, Lock, Users, ArrowDownLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { getTodayJst } from "@/lib/date";
import {
  computeSplitShares,
  EXPENSE_CATEGORIES,
  formatYen,
  INCOME_CATEGORIES,
} from "@/lib/budget";
import type {
  Account,
  Profile,
  Transaction,
  TransactionAccountLink,
  TransactionScope,
  TransactionType,
} from "@/lib/types";

interface TransactionFormModalProps {
  open: boolean;
  onClose: () => void;
  myProfile: Profile;
  partnerProfile: Profile | null;
  myAccounts: Account[];
  editingTransaction?: Transaction | null;
  editingAccountId?: string | null;
  defaultMode?: "shared_expense" | "personal_expense" | "personal_income";
  onSaved: (result: {
    transaction: Transaction;
    mode: "created" | "updated";
    accountLink: TransactionAccountLink | null;
    removedAccountLinkTxId?: string;
  }) => void;
}

const RATIO_PRESETS = [
  { label: "50:50", value: 50 },
  { label: "60:40", value: 60 },
  { label: "70:30", value: 70 },
  { label: "立替 (0:100)", value: 0 },
  { label: "自分全額 (100:0)", value: 100 },
];

export function TransactionFormModal({
  open,
  onClose,
  myProfile,
  partnerProfile,
  myAccounts,
  editingTransaction = null,
  editingAccountId = null,
  defaultMode = "shared_expense",
  onSaved,
}: TransactionFormModalProps) {
  const [entryMode, setEntryMode] = useState<
    "shared_expense" | "personal_expense" | "personal_income"
  >(defaultMode);
  const [transactionDate, setTransactionDate] = useState(getTodayJst());
  const [amount, setAmount] = useState("");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<string>("食費");
  const [payerId, setPayerId] = useState(myProfile.id);
  const [payerRatio, setPayerRatio] = useState("50");
  const [accountId, setAccountId] = useState("");
  const [memo, setMemo] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editingTransaction) {
      if (editingTransaction.type === "income") {
        setEntryMode("personal_income");
      } else if (editingTransaction.scope === "personal") {
        setEntryMode("personal_expense");
      } else {
        setEntryMode("shared_expense");
      }
      setTransactionDate(editingTransaction.transaction_date);
      setAmount(String(editingTransaction.amount));
      setTitle(editingTransaction.title);
      setCategory(editingTransaction.category);
      setPayerId(editingTransaction.user_id);
      setPayerRatio(String(editingTransaction.payer_ratio));
      setAccountId(editingAccountId ?? "");
      setMemo(editingTransaction.memo ?? "");
    } else {
      setEntryMode(defaultMode);
      setTransactionDate(getTodayJst());
      setAmount("");
      setTitle("");
      setCategory(defaultMode === "personal_income" ? "給与" : "食費");
      setPayerId(myProfile.id);
      setPayerRatio("50");
      setAccountId("");
      setMemo("");
    }
  }, [open, editingTransaction, editingAccountId, defaultMode, myProfile.id]);

  if (!open) return null;

  const isSettled = Boolean(editingTransaction?.settlement_id);
  const scope: TransactionScope =
    entryMode === "shared_expense" ? "shared" : "personal";
  const txType: TransactionType =
    entryMode === "personal_income" ? "income" : "expense";
  const effectiveUserId =
    editingTransaction !== null
      ? editingTransaction.user_id
      : scope === "shared"
        ? payerId
        : myProfile.id;

  const canChooseAccount = effectiveUserId === myProfile.id;
  const activeAccounts = myAccounts.filter((a) => !a.is_archived);
  const parsedAmount = Math.round(Number(amount));
  const parsedRatio = Math.min(
    100,
    Math.max(0, Math.round(Number(payerRatio) || 0))
  );
  const splitPreview =
    scope === "shared" && Number.isFinite(parsedAmount) && parsedAmount > 0
      ? computeSplitShares(parsedAmount, parsedRatio)
      : null;

  const categories =
    txType === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isSettled) {
      setError("精算済みの共有費は編集できません。精算を取り消してから編集してください。");
      return;
    }

    const trimmedTitle = title.trim();
    const trimmedCategory = category.trim() || "その他";
    if (!trimmedTitle) {
      setError("内容を入力してください。");
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError("金額は 1 円以上の整数を入力してください。");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const supabase = createClient();

      if (editingTransaction) {
        const isOwn = editingTransaction.user_id === myProfile.id;
        const nextScope: TransactionScope = isOwn
          ? scope
          : editingTransaction.scope;
        const nextType: TransactionType = isOwn
          ? txType
          : editingTransaction.type;

        const { data, error: updateError } = await supabase
          .from("transactions")
          .update({
            scope: nextScope,
            type: nextType,
            transaction_date: transactionDate,
            amount: parsedAmount,
            title: trimmedTitle,
            category: trimmedCategory,
            payer_ratio: nextScope === "shared" ? parsedRatio : 100,
            memo: memo.trim(),
          })
          .eq("id", editingTransaction.id)
          .select("*")
          .single();

        if (updateError || !data) {
          setError("更新に失敗しました。入力内容を確認してください。");
          setSaving(false);
          return;
        }

        const updatedTx = data as Transaction;
        let savedLink: TransactionAccountLink | null = null;
        let removedLinkTxId: string | undefined;

        if (canChooseAccount) {
          if (accountId) {
            const { data: linkData } = await supabase
              .from("transaction_account_links")
              .upsert(
                {
                  transaction_id: updatedTx.id,
                  user_id: myProfile.id,
                  account_id: accountId,
                },
                { onConflict: "transaction_id,user_id" }
              )
              .select("*")
              .single();
            savedLink = (linkData as TransactionAccountLink | null) ?? null;
          } else if (editingAccountId) {
            await supabase
              .from("transaction_account_links")
              .delete()
              .eq("transaction_id", updatedTx.id)
              .eq("user_id", myProfile.id);
            removedLinkTxId = updatedTx.id;
          }
        }

        onSaved({
          transaction: updatedTx,
          mode: "updated",
          accountLink: savedLink,
          removedAccountLinkTxId: removedLinkTxId,
        });
        onClose();
      } else {
        const { data, error: insertError } = await supabase
          .from("transactions")
          .insert({
            user_id: effectiveUserId,
            scope,
            type: txType,
            transaction_date: transactionDate,
            amount: parsedAmount,
            title: trimmedTitle,
            category: trimmedCategory,
            payer_ratio: scope === "shared" ? parsedRatio : 100,
            memo: memo.trim(),
          })
          .select("*")
          .single();

        if (insertError || !data) {
          setError("登録に失敗しました。入力内容を確認してください。");
          setSaving(false);
          return;
        }

        const createdTx = data as Transaction;
        let savedLink: TransactionAccountLink | null = null;

        // 自分が払った/受け取った収支のみ、自分の個人口座へ紐付け
        if (canChooseAccount && accountId) {
          const { data: linkData } = await supabase
            .from("transaction_account_links")
            .upsert(
              {
                transaction_id: createdTx.id,
                user_id: myProfile.id,
                account_id: accountId,
              },
              { onConflict: "transaction_id,user_id" }
            )
            .select("*")
            .single();
          savedLink = (linkData as TransactionAccountLink | null) ?? null;
        }

        onSaved({
          transaction: createdTx,
          mode: "created",
          accountLink: savedLink,
        });
        onClose();
      }
    } catch {
      setError("通信エラーが発生しました。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 sm:items-center"
      onClick={onClose}
    >
      <div
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 pb-8 shadow-xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900">
            {editingTransaction ? "収支を編集" : "収支を記録"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="flex h-10 w-10 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {/* 種別切替 */}
          <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-100 p-1">
            <button
              type="button"
              disabled={
                Boolean(editingTransaction) &&
                editingTransaction?.user_id !== myProfile.id
              }
              onClick={() => {
                setEntryMode("shared_expense");
                if (INCOME_CATEGORIES.includes(category as never)) {
                  setCategory("食費");
                }
              }}
              className={`inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl text-xs font-semibold transition disabled:opacity-50 ${
                entryMode === "shared_expense"
                  ? "bg-white text-teal-800 shadow-2xs"
                  : "text-slate-600"
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              共有費
            </button>
            <button
              type="button"
              disabled={
                Boolean(editingTransaction) &&
                editingTransaction?.user_id !== myProfile.id
              }
              onClick={() => {
                setEntryMode("personal_expense");
                setPayerId(myProfile.id);
                if (INCOME_CATEGORIES.includes(category as never)) {
                  setCategory("食費");
                }
              }}
              className={`inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl text-xs font-semibold transition disabled:opacity-50 ${
                entryMode === "personal_expense"
                  ? "bg-slate-800 text-white shadow-2xs"
                  : "text-slate-600"
              }`}
            >
              <Lock className="h-3.5 w-3.5" />
              個人費
            </button>
            <button
              type="button"
              disabled={
                Boolean(editingTransaction) &&
                editingTransaction?.user_id !== myProfile.id
              }
              onClick={() => {
                setEntryMode("personal_income");
                setPayerId(myProfile.id);
                if (!INCOME_CATEGORIES.includes(category as never)) {
                  setCategory("給与");
                }
              }}
              className={`inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl text-xs font-semibold transition disabled:opacity-50 ${
                entryMode === "personal_income"
                  ? "bg-emerald-700 text-white shadow-2xs"
                  : "text-slate-600"
              }`}
            >
              <ArrowDownLeft className="h-3.5 w-3.5" />
              個人収入
            </button>
          </div>

          {scope === "personal" && (
            <p className="text-[11px] text-slate-500">
              ※ 個人費・個人収入は自分だけに表示され、相手からは見えません。
            </p>
          )}

          {/* 日付と金額 */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600">
                日付
              </label>
              <input
                type="date"
                value={transactionDate}
                onChange={(e) => setTransactionDate(e.target.value)}
                required
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                金額（円） <span className="text-rose-500">*</span>
              </label>
              <input
                type="number"
                min="1"
                step="1"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="例: 2480"
                required
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm font-bold text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          {/* 内容 */}
          <div>
            <label className="block text-xs font-medium text-slate-600">
              内容 <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={100}
              placeholder={
                txType === "income"
                  ? "例: 12月給与"
                  : "例: スーパー買い出し、電気代"
              }
              required
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>

          {/* カテゴリ */}
          <div>
            <label className="block text-xs font-medium text-slate-600">
              カテゴリ
            </label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`min-h-[34px] rounded-full px-3 text-xs font-semibold transition ${
                    category === cat
                      ? "bg-teal-700 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* 共有費: 払った人 & 割り勘比率 */}
          {scope === "shared" && (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-600">
                  払った人
                </label>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={Boolean(editingTransaction)}
                    onClick={() => setPayerId(myProfile.id)}
                    className={`min-h-[40px] rounded-xl border text-xs font-semibold disabled:opacity-60 ${
                      effectiveUserId === myProfile.id
                        ? "border-teal-600 bg-teal-50 text-teal-800"
                        : "border-slate-200 bg-white text-slate-600"
                    }`}
                  >
                    {myProfile.display_name}（自分）
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(editingTransaction) || !partnerProfile}
                    onClick={() => {
                      if (partnerProfile) {
                        setPayerId(partnerProfile.id);
                        setAccountId("");
                      }
                    }}
                    className={`min-h-[40px] rounded-xl border text-xs font-semibold disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 ${
                      partnerProfile && effectiveUserId === partnerProfile.id
                        ? "border-teal-600 bg-teal-50 text-teal-800"
                        : "border-slate-200 bg-white text-slate-600"
                    }`}
                  >
                    {partnerProfile
                      ? partnerProfile.display_name
                      : "相手（未登録）"}
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs font-medium text-slate-600">
                  <span>割り勘比率（払った人 : 相手）</span>
                  <span className="font-bold text-teal-800">
                    {parsedRatio}% : {100 - parsedRatio}%
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {RATIO_PRESETS.map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      onClick={() => setPayerRatio(String(preset.value))}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                        parsedRatio === preset.value
                          ? "bg-teal-700 text-white"
                          : "border border-slate-200 bg-white text-slate-600"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="5"
                    value={parsedRatio}
                    onChange={(e) => setPayerRatio(e.target.value)}
                    className="flex-1 accent-teal-700"
                  />
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={payerRatio}
                    onChange={(e) => setPayerRatio(e.target.value)}
                    className="min-h-[36px] w-16 rounded-lg border border-slate-200 bg-white px-2 text-right text-xs font-semibold"
                  />
                  <span className="text-xs text-slate-500">%</span>
                </div>
                {splitPreview && (
                  <p className="mt-1.5 text-[11px] text-slate-600">
                    払った人負担:{" "}
                    <strong>{formatYen(splitPreview.payerShare)}</strong> ／
                    相手負担:{" "}
                    <strong>{formatYen(splitPreview.partnerShare)}</strong>
                  </p>
                )}
              </div>
            </div>
          )}

          {/* 個人口座紐付け（自分が払った/受け取った収支のみ表示・相手非公開） */}
          {canChooseAccount && (
            <div>
              <label className="block text-xs font-medium text-slate-600">
                自分の口座（残高に反映・相手からは非公開）
              </label>
              {activeAccounts.length === 0 ? (
                <p className="mt-1 text-[11px] text-slate-400">
                  ※ 家計簿の「口座・残高」タブで口座を登録すると残高に自動反映できます。
                </p>
              ) : (
                <select
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value="">口座に紐付けない</option>
                  {activeAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {/* メモ */}
          <div>
            <label className="block text-xs font-medium text-slate-600">
              メモ（任意）
            </label>
            <input
              type="text"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              maxLength={120}
              placeholder="補足があれば入力"
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={saving || isSettled}
            className="min-h-[48px] w-full rounded-2xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition active:scale-[0.99] hover:bg-teal-800 disabled:opacity-50"
          >
            {saving
              ? "保存中..."
              : editingTransaction
                ? "変更を保存"
                : "記録する"}
          </button>
        </form>
      </div>
    </div>
  );
}
