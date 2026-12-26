"use client";

import { useState } from "react";
import {
  Plus,
  ArrowRightLeft,
  SlidersHorizontal,
  Eye,
  EyeOff,
  Edit3,
  Trash2,
  X,
  Lock,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { getTodayJst } from "@/lib/date";
import { ACCOUNT_TYPE_LABELS, formatYen } from "@/lib/budget";
import type {
  Account,
  AccountAdjustment,
  AccountTransfer,
  AccountType,
  Profile,
} from "@/lib/types";

interface AccountsPanelProps {
  myProfile: Profile;
  accounts: Account[];
  balanceMap: Record<string, number>;
  totalBalance: number;
  transfers: AccountTransfer[];
  adjustments: AccountAdjustment[];
  hideBalance: boolean;
  onToggleHideBalance: () => void;
  onAccountsChange: (accounts: Account[]) => void;
  onTransfersChange: (transfers: AccountTransfer[]) => void;
  onAdjustmentsChange: (adjustments: AccountAdjustment[]) => void;
  onToast: (msg: string) => void;
}

export function AccountsPanel({
  myProfile,
  accounts,
  balanceMap,
  totalBalance,
  transfers,
  adjustments,
  hideBalance,
  onToggleHideBalance,
  onAccountsChange,
  onTransfersChange,
  onAdjustmentsChange,
  onToast,
}: AccountsPanelProps) {
  // 口座作成・編集モーダル
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [accName, setAccName] = useState("");
  const [accType, setAccType] = useState<AccountType>("bank");
  const [accInitial, setAccInitial] = useState("0");

  // 振替モーダル
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [fromAccId, setFromAccId] = useState("");
  const [toAccId, setToAccId] = useState("");
  const [transferAmount, setTransferAmount] = useState("");
  const [transferDate, setTransferDate] = useState(getTodayJst());
  const [transferMemo, setTransferMemo] = useState("");

  // 残高調整モーダル
  const [adjustModalOpen, setAdjustModalOpen] = useState(false);
  const [adjustAccId, setAdjustAccId] = useState("");
  const [actualBalanceInput, setActualBalanceInput] = useState("");
  const [adjustDate, setAdjustDate] = useState(getTodayJst());
  const [adjustMemo, setAdjustMemo] = useState("");

  const [saving, setSaving] = useState(false);

  const activeAccounts = accounts.filter((a) => !a.is_archived);
  const accountMap = new Map(accounts.map((a) => [a.id, a.name]));

  function openNewAccount() {
    setEditingAccount(null);
    setAccName("");
    setAccType("bank");
    setAccInitial("0");
    setAccountModalOpen(true);
  }

  function openEditAccount(acc: Account) {
    setEditingAccount(acc);
    setAccName(acc.name);
    setAccType(acc.account_type);
    setAccInitial(String(acc.initial_balance));
    setAccountModalOpen(true);
  }

  async function handleSaveAccount(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = accName.trim();
    const initialNum = Math.round(Number(accInitial) || 0);
    if (!trimmed) return;

    setSaving(true);
    try {
      const supabase = createClient();
      if (editingAccount) {
        const { data, error } = await supabase
          .from("accounts")
          .update({
            name: trimmed,
            account_type: accType,
            initial_balance: initialNum,
          })
          .eq("id", editingAccount.id)
          .select("*")
          .single();
        if (error || !data) {
          onToast("口座の更新に失敗しました。");
          return;
        }
        onAccountsChange(
          accounts.map((a) =>
            a.id === editingAccount.id ? (data as Account) : a
          )
        );
        onToast(`口座「${trimmed}」を更新しました`);
      } else {
        const nextOrder =
          accounts.reduce((max, a) => Math.max(max, a.sort_order), 0) + 1;
        const { data, error } = await supabase
          .from("accounts")
          .insert({
            user_id: myProfile.id,
            name: trimmed,
            account_type: accType,
            initial_balance: initialNum,
            sort_order: nextOrder,
          })
          .select("*")
          .single();
        if (error || !data) {
          onToast("口座の追加に失敗しました。");
          return;
        }
        onAccountsChange([...accounts, data as Account]);
        onToast(`口座「${trimmed}」を追加しました`);
      }
      setAccountModalOpen(false);
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteAccount(acc: Account) {
    if (
      !window.confirm(
        `口座「${acc.name}」を削除しますか？（この口座に紐づく振替・残高調整・口座紐付けも削除されます。収支レコード自体は残ります）`
      )
    ) {
      return;
    }
    const supabase = createClient();
    const { error } = await supabase.from("accounts").delete().eq("id", acc.id);
    if (error) {
      onToast("口座の削除に失敗しました。");
      return;
    }
    onAccountsChange(accounts.filter((a) => a.id !== acc.id));
    onTransfersChange(
      transfers.filter(
        (t) => t.from_account_id !== acc.id && t.to_account_id !== acc.id
      )
    );
    onAdjustmentsChange(adjustments.filter((a) => a.account_id !== acc.id));
    onToast(`口座「${acc.name}」を削除しました`);
  }

  function openTransferModal() {
    setFromAccId(activeAccounts[0]?.id ?? "");
    setToAccId(activeAccounts[1]?.id ?? "");
    setTransferAmount("");
    setTransferDate(getTodayJst());
    setTransferMemo("");
    setTransferModalOpen(true);
  }

  async function handleSaveTransfer(e: React.FormEvent) {
    e.preventDefault();
    const amt = Math.round(Number(transferAmount));
    if (!fromAccId || !toAccId || fromAccId === toAccId) {
      onToast("振替元と振替先には異なる口座を選んでください。");
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      onToast("金額は 1 円以上を入力してください。");
      return;
    }

    setSaving(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("account_transfers")
        .insert({
          user_id: myProfile.id,
          from_account_id: fromAccId,
          to_account_id: toAccId,
          amount: amt,
          transferred_on: transferDate,
          memo: transferMemo.trim(),
        })
        .select("*")
        .single();

      if (error || !data) {
        onToast("振替の記録に失敗しました。");
        return;
      }
      onTransfersChange([data as AccountTransfer, ...transfers]);
      setTransferModalOpen(false);
      onToast("口座間振替を記録しました");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteTransfer(tr: AccountTransfer) {
    if (!window.confirm("この口座間振替を削除しますか？")) return;
    const supabase = createClient();
    const { error } = await supabase
      .from("account_transfers")
      .delete()
      .eq("id", tr.id);
    if (!error) {
      onTransfersChange(transfers.filter((t) => t.id !== tr.id));
      onToast("振替を削除しました");
    }
  }

  function openAdjustModal(accountId?: string) {
    const targetId = accountId ?? activeAccounts[0]?.id ?? "";
    setAdjustAccId(targetId);
    setActualBalanceInput(
      targetId ? String(balanceMap[targetId] ?? 0) : ""
    );
    setAdjustDate(getTodayJst());
    setAdjustMemo("");
    setAdjustModalOpen(true);
  }

  async function handleSaveAdjustment(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustAccId) return;
    const actualNum = Math.round(Number(actualBalanceInput));
    if (!Number.isFinite(actualNum)) {
      onToast("実際の残高を数値で入力してください。");
      return;
    }
    const currentVal = balanceMap[adjustAccId] ?? 0;
    const delta = actualNum - currentVal;
    if (delta === 0) {
      onToast("現在の計算残高と一致しているため、調整は不要です。");
      return;
    }

    setSaving(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("account_adjustments")
        .insert({
          user_id: myProfile.id,
          account_id: adjustAccId,
          delta_amount: delta,
          adjusted_on: adjustDate,
          memo: adjustMemo.trim() || `実残高 ${formatYen(actualNum)} に調整`,
        })
        .select("*")
        .single();

      if (error || !data) {
        onToast("残高調整の記録に失敗しました。");
        return;
      }
      onAdjustmentsChange([data as AccountAdjustment, ...adjustments]);
      setAdjustModalOpen(false);
      onToast(`残高調整（${delta > 0 ? "+" : ""}${formatYen(delta)}）を記録しました`);
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteAdjustment(adj: AccountAdjustment) {
    if (!window.confirm("この残高調整を削除しますか？")) return;
    const supabase = createClient();
    const { error } = await supabase
      .from("account_adjustments")
      .delete()
      .eq("id", adj.id);
    if (!error) {
      onAdjustmentsChange(adjustments.filter((a) => a.id !== adj.id));
      onToast("残高調整を削除しました");
    }
  }

  return (
    <div className="space-y-4">
      {/* 個人残高サマリー */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500">
            <Lock className="h-3.5 w-3.5 text-slate-400" />
            自分の個人残高合計（相手には非公開）
          </span>
          <button
            type="button"
            onClick={onToggleHideBalance}
            aria-label={hideBalance ? "残高を表示" : "残高を隠す"}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600"
          >
            {hideBalance ? (
              <>
                <Eye className="h-3.5 w-3.5" />
                表示
              </>
            ) : (
              <>
                <EyeOff className="h-3.5 w-3.5" />
                隠す
              </>
            )}
          </button>
        </div>
        <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
          {hideBalance ? "¥ ••••••" : formatYen(totalBalance)}
        </p>

        <div className="mt-3.5 grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={openNewAccount}
            className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl bg-teal-700 px-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            <Plus className="h-3.5 w-3.5" />
            口座追加
          </button>
          <button
            type="button"
            disabled={activeAccounts.length < 2}
            onClick={openTransferModal}
            className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
            口座振替
          </button>
          <button
            type="button"
            disabled={activeAccounts.length === 0}
            onClick={() => openAdjustModal()}
            className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            残高調整
          </button>
        </div>
      </section>

      {/* 口座一覧 */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
        <h3 className="text-sm font-bold text-slate-900">登録口座</h3>
        {activeAccounts.length === 0 ? (
          <p className="mt-3 rounded-xl bg-slate-50 px-3 py-5 text-center text-xs text-slate-500">
            まだ口座が登録されていません。「口座追加」から現金・銀行・クレカ等を登録できます。
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {activeAccounts.map((acc) => {
              const bal = balanceMap[acc.id] ?? acc.initial_balance;
              return (
                <li
                  key={acc.id}
                  className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-slate-900">
                        {acc.name}
                      </span>
                      <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        {ACCOUNT_TYPE_LABELS[acc.account_type]}
                      </span>
                    </div>
                    <p className="mt-0.5 text-sm font-bold text-teal-800">
                      {hideBalance ? "¥ ••••" : formatYen(bal)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openAdjustModal(acc.id)}
                      className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
                    >
                      調整
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditAccount(acc)}
                      aria-label="編集"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <Edit3 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteAccount(acc)}
                      aria-label="削除"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 最近の振替・残高調整 */}
      {(transfers.length > 0 || adjustments.length > 0) && (
        <section className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
          {transfers.length > 0 && (
            <div>
              <h3 className="text-xs font-bold text-slate-700">
                最近の口座間振替
              </h3>
              <ul className="mt-2 divide-y divide-slate-100">
                {transfers.slice(0, 10).map((tr) => (
                  <li
                    key={tr.id}
                    className="flex items-center justify-between gap-2 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800">
                        {accountMap.get(tr.from_account_id) ?? "口座"} →{" "}
                        {accountMap.get(tr.to_account_id) ?? "口座"}（
                        {hideBalance ? "¥•••" : formatYen(tr.amount)}）
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {tr.transferred_on}
                        {tr.memo ? ` ・ ${tr.memo}` : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteTransfer(tr)}
                      aria-label="削除"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {adjustments.length > 0 && (
            <div className={transfers.length > 0 ? "border-t border-slate-100 pt-3" : ""}>
              <h3 className="text-xs font-bold text-slate-700">
                最近の残高調整
              </h3>
              <ul className="mt-2 divide-y divide-slate-100">
                {adjustments.slice(0, 10).map((adj) => (
                  <li
                    key={adj.id}
                    className="flex items-center justify-between gap-2 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800">
                        {accountMap.get(adj.account_id) ?? "口座"}（
                        {hideBalance
                          ? "¥•••"
                          : `${adj.delta_amount > 0 ? "+" : ""}${formatYen(adj.delta_amount)}`}
                        ）
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {adj.adjusted_on}
                        {adj.memo ? ` ・ ${adj.memo}` : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteAdjustment(adj)}
                      aria-label="削除"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* 口座追加・編集モーダル */}
      {accountModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 sm:items-center"
          onClick={() => setAccountModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-t-3xl bg-white p-5 pb-8 shadow-xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                {editingAccount ? "口座を編集" : "口座を追加"}
              </h2>
              <button
                type="button"
                onClick={() => setAccountModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveAccount} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600">
                  口座名 <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={accName}
                  onChange={(e) => setAccName(e.target.value)}
                  maxLength={50}
                  required
                  placeholder="例: 財布（現金）、メイン銀行、クレジットカード"
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600">
                  種別
                </label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {(Object.keys(ACCOUNT_TYPE_LABELS) as AccountType[]).map(
                    (typeKey) => (
                      <button
                        key={typeKey}
                        type="button"
                        onClick={() => setAccType(typeKey)}
                        className={`min-h-[36px] rounded-xl border px-3 text-xs font-semibold ${
                          accType === typeKey
                            ? "border-teal-600 bg-teal-50 text-teal-800"
                            : "border-slate-200 bg-white text-slate-600"
                        }`}
                      >
                        {ACCOUNT_TYPE_LABELS[typeKey]}
                      </button>
                    )
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600">
                  初期残高（円・マイナス可）
                </label>
                <input
                  type="number"
                  step="1"
                  value={accInitial}
                  onChange={(e) => setAccInitial(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm font-bold focus:border-teal-600 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={saving}
                className="min-h-[48px] w-full rounded-2xl bg-teal-700 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {saving
                  ? "保存中..."
                  : editingAccount
                    ? "変更を保存"
                    : "口座を登録"}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* 口座間振替モーダル */}
      {transferModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 sm:items-center"
          onClick={() => setTransferModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-t-3xl bg-white p-5 pb-8 shadow-xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                口座間振替（残高移動）
              </h2>
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveTransfer} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    振替元
                  </label>
                  <select
                    value={fromAccId}
                    onChange={(e) => setFromAccId(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-sm"
                  >
                    {activeAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    振替先
                  </label>
                  <select
                    value={toAccId}
                    onChange={(e) => setToAccId(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-sm"
                  >
                    {activeAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    日付
                  </label>
                  <input
                    type="date"
                    value={transferDate}
                    onChange={(e) => setTransferDate(e.target.value)}
                    required
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    金額（円）
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={transferAmount}
                    onChange={(e) => setTransferAmount(e.target.value)}
                    required
                    placeholder="例: 10000"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm font-bold"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">
                  メモ（任意）
                </label>
                <input
                  type="text"
                  value={transferMemo}
                  onChange={(e) => setTransferMemo(e.target.value)}
                  maxLength={100}
                  placeholder="例: ATM引き出し、クレカ引き落とし"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[48px] w-full rounded-2xl bg-teal-700 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {saving ? "保存中..." : "振替を記録"}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* 残高調整モーダル（「今の実際の残高」から差額自動計算） */}
      {adjustModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 sm:items-center"
          onClick={() => setAdjustModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-t-3xl bg-white p-5 pb-8 shadow-xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">残高調整</h2>
              <button
                type="button"
                onClick={() => setAdjustModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveAdjustment} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-600">
                  対象口座
                </label>
                <select
                  value={adjustAccId}
                  onChange={(e) => {
                    setAdjustAccId(e.target.value);
                    setActualBalanceInput(
                      String(balanceMap[e.target.value] ?? 0)
                    );
                  }}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
                >
                  {activeAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}（現在: {formatYen(balanceMap[a.id] ?? 0)}）
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    調整日
                  </label>
                  <input
                    type="date"
                    value={adjustDate}
                    onChange={(e) => setAdjustDate(e.target.value)}
                    required
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    今の実際の残高（円）
                  </label>
                  <input
                    type="number"
                    step="1"
                    value={actualBalanceInput}
                    onChange={(e) => setActualBalanceInput(e.target.value)}
                    required
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm font-bold"
                  />
                </div>
              </div>
              {adjustAccId && actualBalanceInput !== "" && (
                <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  記録される調整額:{" "}
                  <strong>
                    {(() => {
                      const diff =
                        Math.round(Number(actualBalanceInput)) -
                        (balanceMap[adjustAccId] ?? 0);
                      return `${diff > 0 ? "+" : ""}${formatYen(diff)}`;
                    })()}
                  </strong>
                </p>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-600">
                  メモ（任意）
                </label>
                <input
                  type="text"
                  value={adjustMemo}
                  onChange={(e) => setAdjustMemo(e.target.value)}
                  maxLength={100}
                  placeholder="例: 現金の数え直し"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[48px] w-full rounded-2xl bg-teal-700 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {saving ? "保存中..." : "差額を残高調整として記録"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
