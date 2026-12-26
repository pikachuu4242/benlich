"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { addDaysToDateStr, getTodayJst } from "@/lib/date";
import { notifyPartner } from "@/lib/push/client";
import type {
  Chore,
  ChoreCategory,
  Profile,
  RecurrenceType,
} from "@/lib/types";

interface ChoreFormModalProps {
  open: boolean;
  onClose: () => void;
  myProfile: Profile;
  partnerProfile: Profile | null;
  categories: ChoreCategory[];
  editingChore?: Chore | null;
  onSaved: (chore: Chore, mode: "created" | "updated") => void;
}

const RECURRENCE_OPTIONS: { value: RecurrenceType; label: string }[] = [
  { value: "none", label: "なし" },
  { value: "daily", label: "毎日" },
  { value: "weekly", label: "毎週" },
  { value: "monthly", label: "毎月" },
  { value: "interval_days", label: "N日ごと" },
];

export function ChoreFormModal({
  open,
  onClose,
  myProfile,
  partnerProfile,
  categories,
  editingChore = null,
  onSaved,
}: ChoreFormModalProps) {
  const [title, setTitle] = useState("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [assigneeId, setAssigneeId] = useState<string>("");
  const [dueDate, setDueDate] = useState<string>("");
  const [recurrenceType, setRecurrenceType] = useState<RecurrenceType>("none");
  const [recurrenceInterval, setRecurrenceInterval] = useState<string>("3");
  const [memo, setMemo] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editingChore) {
      setTitle(editingChore.title);
      setCategoryId(editingChore.category_id ?? "");
      setAssigneeId(editingChore.assignee_id ?? "");
      setDueDate(editingChore.due_date ?? "");
      setRecurrenceType(editingChore.recurrence_type);
      setRecurrenceInterval(String(editingChore.recurrence_interval ?? 3));
      setMemo(editingChore.memo ?? "");
    } else {
      setTitle("");
      setCategoryId(categories[0]?.id ?? "");
      setAssigneeId("");
      setDueDate(getTodayJst());
      setRecurrenceType("none");
      setRecurrenceInterval("3");
      setMemo("");
    }
  }, [open, editingChore, categories]);

  if (!open) return null;

  const today = getTodayJst();
  const tomorrow = addDaysToDateStr(today, 1);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("タスク名を入力してください。");
      return;
    }

    const parsedInterval =
      recurrenceType === "interval_days" ? Number(recurrenceInterval) : null;
    if (
      recurrenceType === "interval_days" &&
      (!parsedInterval || !Number.isInteger(parsedInterval) || parsedInterval < 1)
    ) {
      setError("繰り返し日数は 1 以上の整数を入力してください。");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const supabase = createClient();
      const payload = {
        title: trimmedTitle,
        category_id: categoryId || null,
        assignee_id: assigneeId || null,
        due_date: dueDate || null,
        recurrence_type: recurrenceType,
        recurrence_interval: parsedInterval,
        memo: memo.trim(),
      };

      if (editingChore) {
        const { data, error: updateError } = await supabase
          .from("chores")
          .update(payload)
          .eq("id", editingChore.id)
          .select("*")
          .single();

        if (updateError || !data) {
          setError("更新に失敗しました。");
          setSaving(false);
          return;
        }
        const updated = data as Chore;
        // 相手に新しく割り当てた場合は即時通知
        if (
          partnerProfile &&
          updated.assignee_id === partnerProfile.id &&
          editingChore.assignee_id !== partnerProfile.id
        ) {
          void notifyPartner({
            event: "chore_assigned",
            summary: `「${updated.title}」を担当に割り当てました${
              updated.due_date ? `（期限: ${updated.due_date}）` : ""
            }`,
            url: "/chores",
          });
        }
        onSaved(updated, "updated");
        onClose();
      } else {
        const { data, error: insertError } = await supabase
          .from("chores")
          .insert({
            ...payload,
            status: "open",
            created_by: myProfile.id,
          })
          .select("*")
          .single();

        if (insertError || !data) {
          setError("タスクの追加に失敗しました。");
          setSaving(false);
          return;
        }
        const created = data as Chore;
        // 相手に割り当てた場合、承認待ちなしで即タスク化し即時通知
        if (partnerProfile && created.assignee_id === partnerProfile.id) {
          void notifyPartner({
            event: "chore_assigned",
            summary: `「${created.title}」をお願いしました${
              created.due_date ? `（期限: ${created.due_date}）` : ""
            }`,
            url: "/chores",
          });
        }
        onSaved(created, "created");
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
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 pb-8 shadow-xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900">
            {editingChore ? "家事タスクを編集" : "家事タスクを追加"}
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
          {/* タイトル */}
          <div>
            <label className="block text-xs font-medium text-slate-600">
              タイトル <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={100}
              placeholder="例: 風呂掃除、燃えるゴミ出し"
              required
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
            />
          </div>

          {/* ジャンル */}
          <div>
            <label className="block text-xs font-medium text-slate-600">
              ジャンル
            </label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setCategoryId("")}
                className={`min-h-[36px] rounded-full px-3 text-xs font-medium transition ${
                  categoryId === ""
                    ? "bg-teal-700 text-white"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                未分類
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryId(cat.id)}
                  className={`min-h-[36px] rounded-full px-3 text-xs font-medium transition ${
                    categoryId === cat.id
                      ? "bg-teal-700 text-white"
                      : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>
          </div>

          {/* 担当 */}
          <div>
            <label className="block text-xs font-medium text-slate-600">
              担当
            </label>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setAssigneeId(myProfile.id)}
                className={`min-h-[42px] rounded-xl border text-xs font-semibold ${
                  assigneeId === myProfile.id
                    ? "border-teal-600 bg-teal-50 text-teal-800"
                    : "border-slate-200 bg-white text-slate-600"
                }`}
              >
                {myProfile.display_name}（自分）
              </button>
              <button
                type="button"
                disabled={!partnerProfile}
                onClick={() => partnerProfile && setAssigneeId(partnerProfile.id)}
                className={`min-h-[42px] rounded-xl border text-xs font-semibold disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 ${
                  partnerProfile && assigneeId === partnerProfile.id
                    ? "border-teal-600 bg-teal-50 text-teal-800"
                    : "border-slate-200 bg-white text-slate-600"
                }`}
              >
                {partnerProfile ? partnerProfile.display_name : "相手（未登録）"}
              </button>
              <button
                type="button"
                onClick={() => setAssigneeId("")}
                className={`min-h-[42px] rounded-xl border text-xs font-semibold ${
                  assigneeId === ""
                    ? "border-teal-600 bg-teal-50 text-teal-800"
                    : "border-slate-200 bg-white text-slate-600"
                }`}
              >
                どちらでも
              </button>
            </div>
            {partnerProfile && assigneeId === partnerProfile.id && (
              <p className="mt-1 text-[11px] text-teal-700">
                ※ 相手に割り当てると、承認待ちなしで登録され即時通知が飛びます。
              </p>
            )}
          </div>

          {/* 期限 */}
          <div>
            <label className="block text-xs font-medium text-slate-600">
              期限
            </label>
            <div className="mt-1.5 flex items-center gap-2">
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setDueDate(today)}
                className="min-h-[44px] rounded-xl bg-slate-100 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-200"
              >
                今日
              </button>
              <button
                type="button"
                onClick={() => setDueDate(tomorrow)}
                className="min-h-[44px] rounded-xl bg-slate-100 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-200"
              >
                明日
              </button>
              {dueDate && (
                <button
                  type="button"
                  onClick={() => setDueDate("")}
                  className="min-h-[44px] rounded-xl bg-slate-100 px-2.5 text-xs text-slate-500"
                >
                  なし
                </button>
              )}
            </div>
          </div>

          {/* 繰り返し周期 */}
          <div>
            <label className="block text-xs font-medium text-slate-600">
              繰り返し周期
            </label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {RECURRENCE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setRecurrenceType(opt.value)}
                  className={`min-h-[38px] rounded-xl border px-3 text-xs font-semibold ${
                    recurrenceType === opt.value
                      ? "border-teal-600 bg-teal-50 text-teal-800"
                      : "border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {recurrenceType === "interval_days" && (
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="number"
                  min="1"
                  max="365"
                  value={recurrenceInterval}
                  onChange={(e) => setRecurrenceInterval(e.target.value)}
                  className="min-h-[42px] w-24 rounded-xl border border-slate-200 px-3 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
                <span className="text-xs text-slate-600">日ごとに自動生成</span>
              </div>
            )}
          </div>

          {/* メモ */}
          <div>
            <label className="block text-xs font-medium text-slate-600">
              メモ（任意）
            </label>
            <textarea
              rows={2}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              maxLength={200}
              placeholder="手順や注意点など"
              className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="min-h-[48px] w-full rounded-2xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition active:scale-[0.99] hover:bg-teal-800 disabled:opacity-60"
          >
            {saving
              ? "保存中..."
              : editingChore
                ? "変更を保存"
                : "タスクを追加"}
          </button>
        </form>
      </div>
    </div>
  );
}
