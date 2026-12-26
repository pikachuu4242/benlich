"use client";

import { useState } from "react";
import useSWR from "swr";
import {
  Plus,
  Circle,
  CheckCircle2,
  Edit3,
  Trash2,
  Lock,
  Users,
  RotateCcw,
  PackagePlus,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useAppSession } from "@/components/providers/AppProvider";
import { fetchShoppingData } from "@/lib/client-fetchers";
import { revalidateByPrefixes, swrKeys } from "@/lib/swr-keys";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageRetryError, PageSkeleton } from "@/components/layout/PageSkeleton";
import { ShoppingFormModal } from "@/components/shopping/ShoppingFormModal";
import {
  InventoryFormModal,
  type InventoryPrefill,
} from "@/components/inventory/InventoryFormModal";
import type { ShoppingItem } from "@/lib/types";

const PRIORITY_RANK: Record<ShoppingItem["priority"], number> = {
  high: 0,
  normal: 1,
  low: 2,
};

function sortItems(list: ShoppingItem[]): ShoppingItem[] {
  return [...list].sort((a, b) => {
    if (a.is_purchased !== b.is_purchased) {
      return a.is_purchased ? 1 : -1;
    }
    if (PRIORITY_RANK[a.priority] !== PRIORITY_RANK[b.priority]) {
      return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    }
    return b.created_at.localeCompare(a.created_at);
  });
}

export function ShoppingClient() {
  const { myProfile, partnerProfile, profiles } = useAppSession();
  const { data: items, error, mutate } = useSWR(
    swrKeys.shopping(),
    fetchShoppingData
  );

  const [scopeFilter, setScopeFilter] = useState<"all" | "shared" | "personal">(
    "all"
  );
  const [showPurchased, setShowPurchased] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<ShoppingItem | null>(null);

  const [inventoryModalOpen, setInventoryModalOpen] = useState(false);
  const [inventoryPrefill, setInventoryPrefill] =
    useState<InventoryPrefill | null>(null);

  const [toast, setToast] = useState<{
    message: string;
    undoAction?: () => Promise<void>;
    handoffItem?: ShoppingItem;
  } | null>(null);

  if (!items && error) {
    return <PageRetryError onRetry={() => void mutate()} />;
  }

  if (!items) {
    return (
      <div>
        <PageHeader title="買い物リスト" backHref="/more" />
        <PageSkeleton />
      </div>
    );
  }

  const profileMap = new Map(profiles.map((p) => [p.id, p.display_name]));

  function openInventoryHandoff(item: ShoppingItem) {
    setInventoryPrefill({
      name: item.name,
      quantity: Number(item.quantity),
      unitLabel: item.unit,
      memo: item.note,
    });
    setInventoryModalOpen(true);
  }

  const scopedItems = items.filter((item) => {
    if (scopeFilter === "shared") return item.scope === "shared";
    if (scopeFilter === "personal") return item.scope === "personal";
    return true;
  });

  const activeItems = sortItems(scopedItems.filter((i) => !i.is_purchased));
  const purchasedItems = sortItems(scopedItems.filter((i) => i.is_purchased));

  async function togglePurchased(item: ShoppingItem) {
    const nextState = !item.is_purchased;
    const nowIso = nextState ? new Date().toISOString() : null;
    const optimistic: ShoppingItem = {
      ...item,
      is_purchased: nextState,
      purchased_at: nowIso,
      purchased_by: nextState ? myProfile.id : null,
    };

    const snapshot = items;
    void mutate(
      (prev) => (prev ?? []).map((i) => (i.id === item.id ? optimistic : i)),
      { revalidate: false }
    );

    const supabase = createClient();
    const { data, error: updErr } = await supabase
      .from("shopping_items")
      .update({
        is_purchased: nextState,
        purchased_at: nowIso,
        purchased_by: nextState ? myProfile.id : null,
      })
      .eq("id", item.id)
      .select("*")
      .single();

    if (updErr || !data) {
      void mutate(snapshot, { revalidate: false });
      setToast({ message: "状態の更新に失敗しました。" });
      return;
    }

    const updated = data as ShoppingItem;
    void mutate(
      (prev) => (prev ?? []).map((i) => (i.id === updated.id ? updated : i)),
      { revalidate: false }
    );
    void revalidateByPrefixes(["home:"]);

    if (nextState) {
      setToast({
        message: `「${item.name}」を購入済みにしました`,
        handoffItem: updated,
        undoAction: async () => {
          const { data: reverted } = await supabase
            .from("shopping_items")
            .update({
              is_purchased: false,
              purchased_at: null,
              purchased_by: null,
            })
            .eq("id", item.id)
            .select("*")
            .single();
          if (reverted) {
            void mutate(
              (prev) =>
                (prev ?? []).map((i) =>
                  i.id === item.id ? (reverted as ShoppingItem) : i
                ),
              { revalidate: false }
            );
            void revalidateByPrefixes(["home:"]);
          }
          setToast(null);
        },
      });
    }
  }

  async function handleDelete(item: ShoppingItem) {
    if (!window.confirm(`「${item.name}」を削除しますか？`)) return;
    const supabase = createClient();
    const { error: delErr } = await supabase
      .from("shopping_items")
      .delete()
      .eq("id", item.id);
    if (delErr) {
      setToast({ message: "削除に失敗しました。" });
      return;
    }
    void mutate((prev) => (prev ?? []).filter((i) => i.id !== item.id), {
      revalidate: false,
    });
    void revalidateByPrefixes(["home:"]);
    setToast({ message: `「${item.name}」を削除しました` });
  }

  async function handleClearPurchased() {
    if (purchasedItems.length === 0) return;
    if (
      !window.confirm(
        `表示中の購入済み ${purchasedItems.length} 件をまとめて削除しますか？`
      )
    )
      return;
    const ids = purchasedItems.map((i) => i.id);
    const supabase = createClient();
    const { error: delErr } = await supabase
      .from("shopping_items")
      .delete()
      .in("id", ids);
    if (delErr) {
      setToast({ message: "削除に失敗しました。" });
      return;
    }
    void mutate((prev) => (prev ?? []).filter((i) => !ids.includes(i.id)), {
      revalidate: false,
    });
    setToast({ message: `購入済み ${ids.length} 件を削除しました` });
  }

  return (
    <div>
      <PageHeader
        title="買い物リスト"
        backHref="/more"
        action={
          <button
            type="button"
            onClick={() => {
              setEditingItem(null);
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
          <div className="space-y-2 rounded-2xl bg-slate-900 px-4 py-3 text-xs text-white shadow-md">
            <div className="flex items-center justify-between gap-2">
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
            {toast.handoffItem && (
              <button
                type="button"
                onClick={() => openInventoryHandoff(toast.handoffItem!)}
                className="inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-xl bg-teal-600 px-3 text-xs font-bold text-white hover:bg-teal-500"
              >
                <PackagePlus className="h-4 w-4" />
                このまま「{toast.handoffItem.name}」を在庫・支出に登録する
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-3 rounded-2xl bg-slate-200/70 p-1">
          {(
            [
              { key: "all", label: "すべて" },
              { key: "shared", label: "共有" },
              { key: "personal", label: "個人" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setScopeFilter(tab.key)}
              className={`min-h-[38px] rounded-xl text-xs font-semibold transition ${
                scopeFilter === tab.key
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeItems.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-10 text-center">
            <p className="text-sm font-medium text-slate-500">
              未購入のアイテムはありません
            </p>
            <button
              type="button"
              onClick={() => {
                setEditingItem(null);
                setModalOpen(true);
              }}
              className="mt-3 inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-teal-50 px-4 text-xs font-semibold text-teal-800"
            >
              <Plus className="h-4 w-4" />
              品目を追加する
            </button>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {activeItems.map((item) => {
              const assigneeName =
                item.scope === "personal"
                  ? null
                  : item.assignee_id
                    ? (profileMap.get(item.assignee_id) ?? "メンバー")
                    : "どちらでも";
              return (
                <li
                  key={item.id}
                  className="flex items-start gap-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-2xs"
                >
                  <button
                    type="button"
                    onClick={() => togglePurchased(item)}
                    aria-label={`${item.name}を購入済みにする`}
                    className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-teal-50 hover:text-teal-700 active:scale-95"
                  >
                    <Circle className="h-5 w-5" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-slate-900">
                        {item.name}
                      </span>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                        {item.quantity}
                        {item.unit}
                      </span>
                      {item.priority === "high" && (
                        <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                          急ぎ
                        </span>
                      )}
                      {item.priority === "low" && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">
                          いつでも
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                      {item.scope === "personal" ? (
                        <span className="inline-flex items-center gap-0.5 rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600">
                          <Lock className="h-3 w-3" />
                          個人
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-0.5 rounded-md bg-teal-50 px-1.5 py-0.5 text-teal-800">
                          <Users className="h-3 w-3" />
                          共有・{assigneeName}
                        </span>
                      )}
                      {item.note && <span>{item.note}</span>}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingItem(item);
                        setModalOpen(true);
                      }}
                      aria-label="編集"
                      className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <Edit3 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(item)}
                      aria-label="削除"
                      className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {purchasedItems.length > 0 && (
          <section className="rounded-2xl border border-slate-200/80 bg-white/80 p-3.5">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setShowPurchased((v) => !v)}
                className="text-xs font-semibold text-slate-600"
              >
                購入済み（{purchasedItems.length}件）
                {showPurchased ? " を隠す" : " を表示"}
              </button>
              {showPurchased && (
                <button
                  type="button"
                  onClick={handleClearPurchased}
                  className="text-xs font-medium text-rose-600 hover:underline"
                >
                  まとめて削除
                </button>
              )}
            </div>

            {showPurchased && (
              <ul className="mt-3 divide-y divide-slate-100">
                {purchasedItems.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                  >
                    <button
                      type="button"
                      onClick={() => togglePurchased(item)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-teal-600" />
                      <span className="truncate text-sm text-slate-400 line-through">
                        {item.name}（{item.quantity}
                        {item.unit}）
                      </span>
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openInventoryHandoff(item)}
                        className="inline-flex min-h-[30px] items-center gap-1 rounded-lg bg-teal-50 px-2 text-[11px] font-semibold text-teal-800 hover:bg-teal-100"
                      >
                        <PackagePlus className="h-3.5 w-3.5" />
                        在庫へ
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(item)}
                        aria-label="削除"
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </main>

      <ShoppingFormModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        myProfile={myProfile}
        partnerProfile={partnerProfile}
        existingItems={items}
        editingItem={editingItem}
        defaultScope={scopeFilter === "personal" ? "personal" : "shared"}
        onSaved={(saved, mode) => {
          void mutate(
            (prev) =>
              mode === "created"
                ? [saved, ...(prev ?? [])]
                : (prev ?? []).map((i) => (i.id === saved.id ? saved : i)),
            { revalidate: false }
          );
          void revalidateByPrefixes(["home:"]);
          setToast({
            message:
              mode === "created"
                ? `「${saved.name}」を追加しました`
                : `「${saved.name}」を更新しました`,
          });
        }}
      />

      <InventoryFormModal
        open={inventoryModalOpen}
        onClose={() => {
          setInventoryModalOpen(false);
          setInventoryPrefill(null);
        }}
        myProfile={myProfile}
        partnerProfile={partnerProfile}
        prefill={inventoryPrefill}
        onSaved={({ item, expenseRecorded }) => {
          void revalidateByPrefixes([
            swrKeys.inventory(),
            swrKeys.inventoryPurchases(),
            swrKeys.inventoryLogs(),
            "home:",
          ]);
          if (expenseRecorded) {
            void revalidateByPrefixes([
              "budget-month:",
              swrKeys.budgetShared(),
              swrKeys.personalAccounts(myProfile.id),
            ]);
          }
          setToast({
            message: expenseRecorded
              ? `「${item.name}」を在庫と家計簿に登録しました`
              : `「${item.name}」を在庫に登録しました`,
          });
        }}
      />
    </div>
  );
}
