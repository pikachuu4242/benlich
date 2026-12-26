"use client";

import { useEffect, useState } from "react";
import { X, AlertTriangle, Lock, Users } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { notifyPartner } from "@/lib/push/client";
import type {
  Profile,
  ShoppingItem,
  ShoppingPriority,
  ShoppingScope,
} from "@/lib/types";

interface ShoppingFormModalProps {
  open: boolean;
  onClose: () => void;
  myProfile: Profile;
  partnerProfile: Profile | null;
  existingItems: ShoppingItem[];
  editingItem?: ShoppingItem | null;
  defaultScope?: ShoppingScope;
  onSaved: (item: ShoppingItem, mode: "created" | "updated") => void;
}

const UNIT_PRESETS = ["個", "本", "パック", "袋", "箱", "g"];

export function ShoppingFormModal({
  open,
  onClose,
  myProfile,
  partnerProfile,
  existingItems,
  editingItem = null,
  defaultScope = "shared",
  onSaved,
}: ShoppingFormModalProps) {
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState("個");
  const [scope, setScope] = useState<ShoppingScope>(defaultScope);
  const [assigneeId, setAssigneeId] = useState<string>("");
  const [priority, setPriority] = useState<ShoppingPriority>("normal");
  const [note, setNote] = useState("");
  const [duplicateItem, setDuplicateItem] = useState<ShoppingItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDuplicateItem(null);
    setError(null);
    if (editingItem) {
      setName(editingItem.name);
      setQuantity(String(editingItem.quantity));
      setUnit(editingItem.unit || "個");
      setScope(editingItem.scope);
      setAssigneeId(editingItem.assignee_id ?? "");
      setPriority(editingItem.priority);
      setNote(editingItem.note ?? "");
    } else {
      setName("");
      setQuantity("1");
      setUnit("個");
      setScope(defaultScope);
      setAssigneeId("");
      setPriority("normal");
      setNote("");
    }
  }, [open, editingItem, defaultScope]);

  if (!open) return null;

  const parsedQty = Number(quantity);
  const isOwnerOfEditing = !editingItem || editingItem.user_id === myProfile.id;

  async function insertNewItem() {
    setSaving(true);
    setError(null);
    try {
      const supabase = createClient();
      const trimmedName = name.trim();
      const resolvedAssignee =
        scope === "personal" ? myProfile.id : assigneeId || null;

      const { data, error: insertError } = await supabase
        .from("shopping_items")
        .insert({
          name: trimmedName,
          quantity: parsedQty,
          unit: unit.trim() || "個",
          scope,
          assignee_id: resolvedAssignee,
          priority,
          note: note.trim(),
          user_id: myProfile.id,
        })
        .select("*")
        .single();

      if (insertError || !data) {
        setError("追加に失敗しました。入力内容を確認してください。");
        setSaving(false);
        return;
      }

      const created = data as ShoppingItem;
      if (created.scope === "shared") {
        void notifyPartner({
          event: "shopping_added",
          summary: `「${created.name}」(${created.quantity}${created.unit}) が追加されました`,
          url: "/shopping",
        });
      }

      onSaved(created, "created");
      onClose();
    } catch {
      setError("通信エラーが発生しました。");
    } finally {
      setSaving(false);
    }
  }

  async function mergeIntoDuplicate(target: ShoppingItem) {
    setSaving(true);
    setError(null);
    try {
      const supabase = createClient();
      const newQty = Number((Number(target.quantity) + parsedQty).toFixed(2));
      const mergedNote =
        note.trim() && note.trim() !== target.note
          ? [target.note, note.trim()].filter(Boolean).join(" / ")
          : target.note;

      const { data, error: updateError } = await supabase
        .from("shopping_items")
        .update({
          quantity: newQty,
          note: mergedNote,
          priority:
            priority === "high" || target.priority === "high"
              ? "high"
              : priority,
        })
        .eq("id", target.id)
        .select("*")
        .single();

      if (updateError || !data) {
        setError("数量の加算に失敗しました。");
        setSaving(false);
        return;
      }

      const updated = data as ShoppingItem;
      if (updated.scope === "shared") {
        void notifyPartner({
          event: "shopping_added",
          summary: `「${updated.name}」の数量が ${updated.quantity}${updated.unit} になりました`,
          url: "/shopping",
        });
      }

      onSaved(updated, "updated");
      onClose();
    } catch {
      setError("通信エラーが発生しました。");
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("品名を入力してください。");
      return;
    }
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      setError("数量は 0 より大きい数値を入力してください。");
      return;
    }

    if (editingItem) {
      setSaving(true);
      setError(null);
      try {
        const supabase = createClient();
        const effectiveScope = isOwnerOfEditing ? scope : editingItem.scope;
        const resolvedAssignee =
          effectiveScope === "personal" ? myProfile.id : assigneeId || null;

        const { data, error: updateError } = await supabase
          .from("shopping_items")
          .update({
            name: trimmedName,
            quantity: parsedQty,
            unit: unit.trim() || "個",
            scope: effectiveScope,
            assignee_id: resolvedAssignee,
            priority,
            note: note.trim(),
          })
          .eq("id", editingItem.id)
          .select("*")
          .single();

        if (updateError || !data) {
          setError("更新に失敗しました。");
          setSaving(false);
          return;
        }
        onSaved(data as ShoppingItem, "updated");
        onClose();
      } catch {
        setError("通信エラーが発生しました。");
      } finally {
        setSaving(false);
      }
      return;
    }

    // 新規追加時: 未購入・同一共有区分での重複チェック
    const normalized = trimmedName.toLowerCase();
    const match = existingItems.find(
      (item) =>
        !item.is_purchased &&
        item.scope === scope &&
        item.normalized_name === normalized
    );

    if (match && !duplicateItem) {
      setDuplicateItem(match);
      return;
    }

    await insertNewItem();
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
            {editingItem ? "買い物メモを編集" : "買い物リストに追加"}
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

        {/* 重複確認アラート */}
        {duplicateItem && (
          <div className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div className="text-sm text-amber-950">
                <p className="font-semibold">
                  「{duplicateItem.name}」はすでにリストにあります
                </p>
                <p className="mt-1 text-xs text-amber-800">
                  現在の数量: {duplicateItem.quantity}
                  {duplicateItem.unit}（
                  {duplicateItem.scope === "shared" ? "共有" : "個人"}）
                </p>
              </div>
            </div>
            <div className="mt-3.5 flex flex-col gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => mergeIntoDuplicate(duplicateItem)}
                className="min-h-[44px] w-full rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
              >
                数量を加算してまとめる（合計:{" "}
                {Number((Number(duplicateItem.quantity) + parsedQty).toFixed(2))}
                {duplicateItem.unit}）
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={insertNewItem}
                className="min-h-[40px] w-full rounded-xl border border-amber-300 bg-white px-4 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100/60 disabled:opacity-60"
              >
                そのまま別アイテムとして追加
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {/* 品名 */}
          <div>
            <label className="block text-xs font-medium text-slate-600">
              品名 <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setDuplicateItem(null);
              }}
              maxLength={100}
              placeholder="例: 牛乳、トイレットペーパー"
              required
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
            />
          </div>

          {/* 数量と単位 */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600">
                数量
              </label>
              <input
                type="number"
                step="0.5"
                min="0.5"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                単位
              </label>
              <input
                type="text"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                maxLength={10}
                placeholder="個"
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {UNIT_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setUnit(preset)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                  unit === preset
                    ? "bg-teal-700 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {preset}
              </button>
            ))}
          </div>

          {/* 共有 / 個人 */}
          <div>
            <label className="block text-xs font-medium text-slate-600">
              公開範囲
            </label>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!isOwnerOfEditing}
                onClick={() => {
                  setScope("shared");
                  setDuplicateItem(null);
                }}
                className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition disabled:opacity-50 ${
                  scope === "shared"
                    ? "border-teal-600 bg-teal-50 text-teal-800"
                    : "border-slate-200 bg-white text-slate-600"
                }`}
              >
                <Users className="h-4 w-4" />
                共有（2人で確認）
              </button>
              <button
                type="button"
                disabled={!isOwnerOfEditing}
                onClick={() => {
                  setScope("personal");
                  setDuplicateItem(null);
                }}
                className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition disabled:opacity-50 ${
                  scope === "personal"
                    ? "border-slate-700 bg-slate-800 text-white"
                    : "border-slate-200 bg-white text-slate-600"
                }`}
              >
                <Lock className="h-4 w-4" />
                個人（自分のみ）
              </button>
            </div>
            {scope === "personal" && (
              <p className="mt-1 text-[11px] text-slate-500">
                ※ 個人リストは相手から見えず、通知も飛びません。
              </p>
            )}
          </div>

          {/* 担当（共有時のみ選択可） */}
          {scope === "shared" && (
            <div>
              <label className="block text-xs font-medium text-slate-600">
                担当
              </label>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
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
              </div>
            </div>
          )}

          {/* 優先度 */}
          <div>
            <label className="block text-xs font-medium text-slate-600">
              優先度
            </label>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {(
                [
                  { value: "high", label: "高（急ぎ）" },
                  { value: "normal", label: "普通" },
                  { value: "low", label: "低（いつでも）" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setPriority(opt.value)}
                  className={`min-h-[42px] rounded-xl border text-xs font-semibold ${
                    priority === opt.value
                      ? opt.value === "high"
                        ? "border-rose-500 bg-rose-50 text-rose-700"
                        : "border-teal-600 bg-teal-50 text-teal-800"
                      : "border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* メモ */}
          <div>
            <label className="block text-xs font-medium text-slate-600">
              メモ（任意）
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={100}
              placeholder="例: 低脂肪じゃない方、特売なら2本"
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="min-h-[48px] w-full rounded-2xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition active:scale-[0.99] hover:bg-teal-800 disabled:opacity-60"
          >
            {saving
              ? "保存中..."
              : editingItem
                ? "変更を保存"
                : scope === "shared"
                  ? "共有リストに追加（相手に通知）"
                  : "個人リストに追加"}
          </button>
        </form>
      </div>
    </div>
  );
}
