"use client";

import { useState } from "react";
import useSWR from "swr";
import {
  Plus,
  Circle,
  Edit3,
  Trash2,
  Repeat,
  RotateCcw,
  Check,
  Tag,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  calculateNextDueDate,
  formatDateTimeJa,
  formatShortDate,
  getTodayJst,
} from "@/lib/date";
import { useAppSession } from "@/components/providers/AppProvider";
import { fetchChoresData } from "@/lib/client-fetchers";
import { revalidateByPrefixes, swrKeys } from "@/lib/swr-keys";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageRetryError, PageSkeleton } from "@/components/layout/PageSkeleton";
import { ChoreFormModal } from "@/components/chores/ChoreFormModal";
import type {
  Chore,
  ChoreCategory,
  ChoreLog,
  RecurrenceType,
} from "@/lib/types";

function formatRecurrenceLabel(
  type: RecurrenceType,
  interval: number | null
): string | null {
  switch (type) {
    case "daily":
      return "毎日";
    case "weekly":
      return "毎週";
    case "monthly":
      return "毎月";
    case "interval_days":
      return `${interval ?? 1}日ごと`;
    default:
      return null;
  }
}

function sortChores(list: Chore[]): Chore[] {
  return [...list].sort((a, b) => {
    const dueA = a.due_date ?? "9999-99-99";
    const dueB = b.due_date ?? "9999-99-99";
    if (dueA !== dueB) return dueA.localeCompare(dueB);
    return b.created_at.localeCompare(a.created_at);
  });
}

export function ChoresClient() {
  const { myProfile, partnerProfile, profiles } = useAppSession();
  const { data, error, mutate } = useSWR(swrKeys.chores(), fetchChoresData);

  const [activeTab, setActiveTab] = useState<"open" | "history" | "categories">(
    "open"
  );
  const [assigneeFilter, setAssigneeFilter] = useState<
    "all" | "mine" | "partner" | "anyone"
  >("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [editingChore, setEditingChore] = useState<Chore | null>(null);

  const [newCategoryName, setNewCategoryName] = useState("");
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editingCatName, setEditingCatName] = useState("");
  const [catSaving, setCatSaving] = useState(false);

  const [toast, setToast] = useState<{
    message: string;
    undoAction?: () => Promise<void>;
  } | null>(null);

  if (!data && error) {
    return <PageRetryError onRetry={() => void mutate()} />;
  }

  if (!data) {
    return (
      <div>
        <PageHeader title="家事タスク" backHref="/more" />
        <PageSkeleton />
      </div>
    );
  }

  const { chores, categories, logs } = data;
  const today = getTodayJst();
  const profileMap = new Map(profiles.map((p) => [p.id, p.display_name]));
  const categoryMap = new Map(categories.map((c) => [c.id, c.name]));

  const filteredChores = chores.filter((chore) => {
    if (chore.status !== "open") return false;
    if (assigneeFilter === "mine") return chore.assignee_id === myProfile.id;
    if (assigneeFilter === "partner")
      return partnerProfile ? chore.assignee_id === partnerProfile.id : false;
    if (assigneeFilter === "anyone") return chore.assignee_id === null;
    return true;
  });

  async function handleCompleteChore(chore: Chore) {
    const snapshot = data;
    void mutate(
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
      void mutate(snapshot, { revalidate: false });
      setToast({ message: "完了処理に失敗しました。" });
      return;
    }

    let generatedNext: Chore | null = null;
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
        .select("*")
        .single();
      if (nextData) {
        generatedNext = nextData as Chore;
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
        generated_next_chore_id: generatedNext?.id ?? null,
      })
      .select("*")
      .single();

    const createdLog = logData as ChoreLog | null;

    void mutate(
      (prev) =>
        prev
          ? {
              ...prev,
              chores: generatedNext
                ? sortChores([generatedNext, ...prev.chores])
                : prev.chores,
              logs: createdLog ? [createdLog, ...prev.logs] : prev.logs,
            }
          : prev,
      { revalidate: false }
    );
    void revalidateByPrefixes(["home:"]);

    setToast({
      message: generatedNext
        ? `「${chore.title}」を完了（次回分を自動作成）`
        : `「${chore.title}」を完了しました`,
      undoAction: createdLog
        ? async () => {
            await handleUndoLog(createdLog, chore);
            setToast(null);
          }
        : undefined,
    });
  }

  async function handleUndoLog(log: ChoreLog, originalChore?: Chore) {
    const supabase = createClient();

    let restored: Chore | null = originalChore ?? null;
    if (log.chore_id) {
      const { data: reopened } = await supabase
        .from("chores")
        .update({
          status: "open",
          completed_at: null,
          completed_by: null,
        })
        .eq("id", log.chore_id)
        .select("*")
        .maybeSingle();

      if (reopened) {
        restored = reopened as Chore;
      }
    }

    await Promise.all([
      log.generated_next_chore_id
        ? supabase
            .from("chores")
            .delete()
            .eq("id", log.generated_next_chore_id)
            .eq("status", "open")
        : Promise.resolve(),
      supabase.from("chore_logs").delete().eq("id", log.id),
    ]);

    void mutate(
      (prev) => {
        if (!prev) return prev;
        const filteredChores = prev.chores.filter(
          (c) =>
            c.id !== restored?.id && c.id !== log.generated_next_chore_id
        );
        return {
          ...prev,
          chores: restored
            ? sortChores([restored, ...filteredChores])
            : filteredChores,
          logs: prev.logs.filter((l) => l.id !== log.id),
        };
      },
      { revalidate: false }
    );
    void revalidateByPrefixes(["home:"]);
    setToast({ message: `「${log.chore_title}」の完了を取り消しました` });
  }

  async function handleDeleteChore(chore: Chore) {
    if (!window.confirm(`「${chore.title}」を削除しますか？`)) return;
    const supabase = createClient();
    const { error: delErr } = await supabase
      .from("chores")
      .delete()
      .eq("id", chore.id);
    if (delErr) {
      setToast({ message: "削除に失敗しました。" });
      return;
    }
    void mutate(
      (prev) =>
        prev
          ? { ...prev, chores: prev.chores.filter((c) => c.id !== chore.id) }
          : prev,
      { revalidate: false }
    );
    void revalidateByPrefixes(["home:"]);
    setToast({ message: `「${chore.title}」を削除しました` });
  }

  async function handleAddCategory(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;
    setCatSaving(true);
    try {
      const supabase = createClient();
      const nextOrder =
        categories.reduce((max, c) => Math.max(max, c.sort_order), 0) + 1;
      const { data: created, error: insErr } = await supabase
        .from("chore_categories")
        .insert({ name: trimmed, sort_order: nextOrder })
        .select("*")
        .single();
      if (insErr || !created) {
        setToast({
          message: "同じ名前のジャンルがあるか、追加に失敗しました。",
        });
        return;
      }
      void mutate(
        (prev) =>
          prev
            ? {
                ...prev,
                categories: [...prev.categories, created as ChoreCategory],
              }
            : prev,
        { revalidate: false }
      );
      setNewCategoryName("");
      setToast({ message: `ジャンル「${trimmed}」を追加しました` });
    } finally {
      setCatSaving(false);
    }
  }

  async function handleRenameCategory(catId: string) {
    const trimmed = editingCatName.trim();
    if (!trimmed) return;
    setCatSaving(true);
    try {
      const supabase = createClient();
      const { data: updated, error: updErr } = await supabase
        .from("chore_categories")
        .update({ name: trimmed })
        .eq("id", catId)
        .select("*")
        .single();
      if (updErr || !updated) {
        setToast({ message: "ジャンル名の変更に失敗しました。" });
        return;
      }
      void mutate(
        (prev) =>
          prev
            ? {
                ...prev,
                categories: prev.categories.map((c) =>
                  c.id === catId ? (updated as ChoreCategory) : c
                ),
              }
            : prev,
        { revalidate: false }
      );
      setEditingCatId(null);
      setEditingCatName("");
    } finally {
      setCatSaving(false);
    }
  }

  async function handleDeleteCategory(cat: ChoreCategory) {
    if (
      !window.confirm(
        `ジャンル「${cat.name}」を削除しますか？（既存タスクは「未分類」になります）`
      )
    )
      return;
    const supabase = createClient();
    const { error: delErr } = await supabase
      .from("chore_categories")
      .delete()
      .eq("id", cat.id);
    if (delErr) {
      setToast({ message: "削除に失敗しました。" });
      return;
    }
    void mutate(
      (prev) =>
        prev
          ? {
              ...prev,
              categories: prev.categories.filter((c) => c.id !== cat.id),
              chores: prev.chores.map((c) =>
                c.category_id === cat.id ? { ...c, category_id: null } : c
              ),
            }
          : prev,
      { revalidate: false }
    );
  }

  return (
    <div>
      <PageHeader
        title="家事タスク"
        backHref="/more"
        action={
          <button
            type="button"
            onClick={() => {
              setEditingChore(null);
              setModalOpen(true);
            }}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white shadow-2xs hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            追加
          </button>
        }
      />

      <main className="mx-auto max-w-lg space-y-4 px-4 py-4">
        {toast && (
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-slate-900 px-4 py-3 text-xs text-white shadow-md">
            <span>{toast.message}</span>
            <div className="flex shrink-0 items-center gap-2">
              {toast.undoAction && (
                <button
                  type="button"
                  onClick={() => void toast.undoAction?.()}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1 font-semibold text-teal-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  取り消し
                </button>
              )}
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-slate-300"
              >
                閉じる
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-3 rounded-2xl bg-slate-200/70 p-1">
          {(
            [
              { key: "open", label: `未完了 (${chores.length})` },
              { key: "history", label: "完了履歴" },
              { key: "categories", label: "ジャンル" },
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

        {activeTab === "open" && (
          <>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { key: "all", label: "すべて" },
                  { key: "mine", label: `${myProfile.display_name}（自分）` },
                  {
                    key: "partner",
                    label: partnerProfile
                      ? partnerProfile.display_name
                      : "相手（未登録）",
                  },
                  { key: "anyone", label: "どちらでも" },
                ] as const
              ).map((f) => (
                <button
                  key={f.key}
                  type="button"
                  disabled={f.key === "partner" && !partnerProfile}
                  onClick={() => setAssigneeFilter(f.key)}
                  className={`min-h-[34px] rounded-full px-3 text-xs font-medium transition disabled:opacity-45 ${
                    assigneeFilter === f.key
                      ? "bg-teal-700 text-white"
                      : "border border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredChores.length === 0 ? (
              <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-10 text-center">
                <p className="text-sm font-medium text-slate-500">
                  表示する家事タスクはありません
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setEditingChore(null);
                    setModalOpen(true);
                  }}
                  className="mt-3 inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-teal-50 px-4 text-xs font-semibold text-teal-800"
                >
                  <Plus className="h-4 w-4" />
                  タスクを追加する
                </button>
              </div>
            ) : (
              <ul className="space-y-2.5">
                {filteredChores.map((chore) => {
                  const isOverdue = Boolean(
                    chore.due_date && chore.due_date < today
                  );
                  const isToday = chore.due_date === today;
                  const catName = chore.category_id
                    ? categoryMap.get(chore.category_id)
                    : null;
                  const assigneeName = chore.assignee_id
                    ? (profileMap.get(chore.assignee_id) ?? "不明")
                    : "どちらでも";
                  const recurrenceLabel = formatRecurrenceLabel(
                    chore.recurrence_type,
                    chore.recurrence_interval
                  );

                  return (
                    <li
                      key={chore.id}
                      className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-2xs"
                    >
                      <div className="flex items-start gap-3">
                        <button
                          type="button"
                          onClick={() => handleCompleteChore(chore)}
                          aria-label={`${chore.title}を完了`}
                          className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-teal-50 hover:text-teal-700 active:scale-95"
                        >
                          <Circle className="h-5 w-5" />
                        </button>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-slate-900">
                            {chore.title}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                            {catName && (
                              <span className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                                {catName}
                              </span>
                            )}
                            <span className="rounded-md bg-teal-50 px-2 py-0.5 font-medium text-teal-800">
                              {assigneeName}
                            </span>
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
                            {recurrenceLabel && (
                              <span className="inline-flex items-center gap-0.5 text-slate-500">
                                <Repeat className="h-3 w-3" />
                                {recurrenceLabel}
                              </span>
                            )}
                          </div>
                          {chore.memo && (
                            <p className="mt-1.5 text-xs text-slate-500">
                              {chore.memo}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingChore(chore);
                              setModalOpen(true);
                            }}
                            aria-label="編集"
                            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteChore(chore)}
                            aria-label="削除"
                            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-rose-50 hover:text-rose-600"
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
          </>
        )}

        {activeTab === "history" && (
          <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
            {logs.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                まだ完了履歴はありません
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {logs.map((log) => (
                  <li
                    key={log.id}
                    className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900">
                        {log.chore_title}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {profileMap.get(log.completed_by) ?? "メンバー"} が完了 ・{" "}
                        {formatDateTimeJa(log.completed_at)}
                        {log.category_name ? ` ・ ${log.category_name}` : ""}
                      </p>
                    </div>
                    {log.chore_id && (
                      <button
                        type="button"
                        onClick={() => handleUndoLog(log)}
                        className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-xl border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        戻す
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {activeTab === "categories" && (
          <section className="space-y-4">
            <form
              onSubmit={handleAddCategory}
              className="flex gap-2 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-2xs"
            >
              <input
                type="text"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                maxLength={30}
                placeholder="新しいジャンル名（例: 掃除機）"
                className="min-h-[42px] flex-1 rounded-xl border border-slate-200 px-3 text-sm focus:border-teal-600 focus:outline-none"
              />
              <button
                type="submit"
                disabled={catSaving || !newCategoryName.trim()}
                className="min-h-[42px] rounded-xl bg-teal-700 px-4 text-xs font-semibold text-white disabled:opacity-50"
              >
                追加
              </button>
            </form>

            <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white px-4 shadow-2xs">
              {categories.map((cat) => (
                <li
                  key={cat.id}
                  className="flex items-center justify-between gap-2 py-3"
                >
                  {editingCatId === cat.id ? (
                    <div className="flex flex-1 items-center gap-2">
                      <input
                        type="text"
                        value={editingCatName}
                        onChange={(e) => setEditingCatName(e.target.value)}
                        maxLength={30}
                        className="min-h-[38px] flex-1 rounded-xl border border-teal-500 px-3 text-sm focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={catSaving}
                        onClick={() => handleRenameCategory(cat.id)}
                        className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-700 text-white"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
                        <Tag className="h-4 w-4 text-teal-700" />
                        <span>{cat.name}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCatId(cat.id);
                            setEditingCatName(cat.name);
                          }}
                          aria-label="名前を編集"
                          className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCategory(cat)}
                          aria-label="削除"
                          className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>

      <ChoreFormModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        myProfile={myProfile}
        partnerProfile={partnerProfile}
        categories={categories}
        editingChore={editingChore}
        onSaved={(saved, mode) => {
          void mutate(
            (prev) =>
              prev
                ? {
                    ...prev,
                    chores:
                      mode === "created"
                        ? sortChores([saved, ...prev.chores])
                        : sortChores(
                            prev.chores.map((c) =>
                              c.id === saved.id ? saved : c
                            )
                          ),
                  }
                : prev,
            { revalidate: false }
          );
          void revalidateByPrefixes(["home:"]);
          setToast({
            message:
              mode === "created"
                ? `「${saved.title}」を追加しました`
                : `「${saved.title}」を更新しました`,
          });
        }}
      />
    </div>
  );
}
