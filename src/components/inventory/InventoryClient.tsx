"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import {
  Plus,
  MinusCircle,
  Snowflake,
  Edit3,
  Trash2,
  RotateCcw,
  Search,
  Sparkles,
  History,
  BookOpen,
  Star,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  addDaysToDateStr,
  formatDateTimeJa,
  formatShortDate,
  getTodayJst,
} from "@/lib/date";
import {
  CATEGORY_LABELS,
  computePurchaseStats,
  DEFAULT_FREEZER_EXPIRY_DAYS,
  formatInventoryQuantity,
  hasRemainingStock,
  INVENTORY_CATEGORIES,
  STOCK_LEVEL_LABELS,
  toInventorySnapshot,
  undoInventoryLogSafely,
} from "@/lib/inventory";
import { useAppSession } from "@/components/providers/AppProvider";
import {
  fetchInventoryData,
  fetchInventoryLogs,
  fetchInventoryPurchases,
  fetchPersonalAccountsData,
} from "@/lib/client-fetchers";
import { revalidateByPrefixes, swrKeys } from "@/lib/swr-keys";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageRetryError, PageSkeleton } from "@/components/layout/PageSkeleton";
import { InventoryFormModal } from "@/components/inventory/InventoryFormModal";
import type {
  InventoryCategory,
  InventoryItem,
  InventoryLog,
  ItemDictionary,
  PurchaseHistory,
  StockLevel,
} from "@/lib/types";

function sortItems(list: InventoryItem[]): InventoryItem[] {
  return [...list].sort((a, b) => {
    const aHas = hasRemainingStock(a);
    const bHas = hasRemainingStock(b);
    if (aHas !== bHas) return aHas ? -1 : 1;
    const expA = a.expires_on ?? "9999-99-99";
    const expB = b.expires_on ?? "9999-99-99";
    if (expA !== expB) return expA.localeCompare(expB);
    return b.updated_at.localeCompare(a.updated_at);
  });
}

export function InventoryClient() {
  const { myProfile, partnerProfile, profiles } = useAppSession();

  const [activeTab, setActiveTab] = useState<
    "stock" | "purchases" | "logs" | "dictionary"
  >("stock");
  const [categoryFilter, setCategoryFilter] = useState<
    "all" | InventoryCategory
  >("all");
  const [showEmpty, setShowEmpty] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [purchaseSearch, setPurchaseSearch] = useState("");

  const {
    data: invData,
    error: invError,
    mutate: mutateInv,
  } = useSWR(swrKeys.inventory(), fetchInventoryData);

  // 購入履歴・操作履歴は該当タブを開いた時のみ SWR 取得
  const {
    data: histories,
    isLoading: historiesLoading,
    mutate: mutateHistories,
  } = useSWR(
    activeTab === "purchases" ? swrKeys.inventoryPurchases() : null,
    fetchInventoryPurchases
  );

  const {
    data: logs,
    isLoading: logsLoading,
    mutate: mutateLogs,
  } = useSWR(
    activeTab === "logs" ? swrKeys.inventoryLogs() : null,
    fetchInventoryLogs
  );

  const { data: balanceData } = useSWR(
    swrKeys.personalAccounts(myProfile.id),
    () => fetchPersonalAccountsData(myProfile.id)
  );

  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    undoLog?: InventoryLog;
  } | null>(null);

  const items = useMemo(() => invData?.items ?? [], [invData]);
  const dictionaries = useMemo(() => invData?.dictionaries ?? [], [invData]);

  const favoriteDictionaries = useMemo(
    () => dictionaries.filter((d) => d.is_favorite).slice(0, 12),
    [dictionaries]
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortItems(items).filter((item) => {
      if (!showEmpty && !hasRemainingStock(item)) return false;
      if (categoryFilter !== "all" && item.category !== categoryFilter) {
        return false;
      }
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, showEmpty, categoryFilter, searchQuery]);

  const purchaseStats = useMemo(() => {
    const stats = computePurchaseStats(histories ?? []);
    const q = purchaseSearch.trim().toLowerCase();
    if (!q) return stats;
    return stats.filter((s) => s.itemName.toLowerCase().includes(q));
  }, [histories, purchaseSearch]);

  if (!invData && invError) {
    return <PageRetryError onRetry={() => void mutateInv()} />;
  }

  if (!invData) {
    return (
      <div>
        <PageHeader title="在庫" subtitle="冷蔵・冷凍・常温・調味料・日用品" />
        <PageSkeleton />
      </div>
    );
  }

  const today = getTodayJst();
  const tomorrow = addDaysToDateStr(today, 1);
  const profileMap = new Map(profiles.map((p) => [p.id, p.display_name]));
  const dictMap = new Map(dictionaries.map((d) => [d.id, d]));
  const myAccounts = balanceData?.accounts ?? [];

  async function handleOneTapRegister(dict: ItemDictionary) {
    setBusyId(dict.id);
    try {
      const supabase = createClient();
      const todayStr = getTodayJst();
      const expiresOn =
        dict.default_expiry_days !== null
          ? addDaysToDateStr(todayStr, dict.default_expiry_days)
          : null;

      const qty =
        dict.quantity_mode === "level"
          ? null
          : (dict.default_quantity ?? (dict.quantity_mode === "gram" ? 300 : 1));

      const { data: createdData, error } = await supabase
        .from("inventory_items")
        .insert({
          dictionary_id: dict.id,
          name: dict.name,
          category: dict.category,
          quantity_mode: dict.quantity_mode,
          quantity: qty,
          unit_label:
            dict.quantity_mode === "gram" ? "g" : dict.unit_label || "個",
          stock_level: dict.quantity_mode === "level" ? "full" : null,
          purchased_on: todayStr,
          expires_on: expiresOn,
          is_frozen: dict.category === "freezer",
          memo: "",
          updated_by: myProfile.id,
        })
        .select("*")
        .single();

      if (error || !createdData) {
        setToast({ message: "ワンタップ登録に失敗しました。" });
        return;
      }

      const createdItem = createdData as InventoryItem;

      const [dictRes, historyRes, logRes] = await Promise.all([
        supabase
          .from("item_dictionary")
          .update({ purchase_count: dict.purchase_count + 1 })
          .eq("id", dict.id)
          .select("*")
          .single(),
        supabase
          .from("purchase_histories")
          .insert({
            inventory_item_id: createdItem.id,
            dictionary_id: dict.id,
            item_name: createdItem.name,
            category: createdItem.category,
            quantity_mode: createdItem.quantity_mode,
            quantity: createdItem.quantity,
            unit_label: createdItem.unit_label,
            purchased_on: todayStr,
            purchased_by: myProfile.id,
            memo: "",
          })
          .select("*")
          .single(),
        supabase
          .from("inventory_logs")
          .insert({
            inventory_item_id: createdItem.id,
            item_name: createdItem.name,
            action_type: "create",
            summary: `「${createdItem.name}」をワンタップ登録（${formatInventoryQuantity(createdItem)}）`,
            before_snapshot: null,
            after_snapshot: toInventorySnapshot(createdItem),
            actor_id: myProfile.id,
          })
          .select("*")
          .single(),
      ]);

      void mutateInv(
        (prev) =>
          prev
            ? {
                items: sortItems([createdItem, ...prev.items]),
                dictionaries: dictRes.data
                  ? prev.dictionaries.map((d) =>
                      d.id === dict.id ? (dictRes.data as ItemDictionary) : d
                    )
                  : prev.dictionaries,
              }
            : prev,
        { revalidate: false }
      );
      if (historyRes.data) {
        void mutateHistories(
          (prev) =>
            prev ? [historyRes.data as PurchaseHistory, ...prev] : prev,
          { revalidate: false }
        );
      }
      const createdLog = (logRes.data as InventoryLog | null) ?? undefined;
      if (createdLog) {
        void mutateLogs((prev) => (prev ? [createdLog, ...prev] : prev), {
          revalidate: false,
        });
      }
      void revalidateByPrefixes([
        "home:",
        swrKeys.inventoryPurchases(),
        swrKeys.inventoryLogs(),
      ]);

      setToast({
        message: `「${createdItem.name}」を登録しました`,
        undoLog: createdLog,
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleQuickDelta(item: InventoryItem, delta: number) {
    if (item.quantity_mode === "level") return;
    const current = Number(item.quantity ?? 0);
    const nextQty = Math.max(0, Number((current + delta).toFixed(2)));
    if (nextQty === current) return;

    const snapshot = invData;
    const optimistic: InventoryItem = {
      ...item,
      quantity: nextQty,
      updated_by: myProfile.id,
      updated_at: new Date().toISOString(),
    };
    void mutateInv(
      (prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((i) => (i.id === item.id ? optimistic : i)),
            }
          : prev,
      { revalidate: false }
    );

    const supabase = createClient();
    const beforeSnap = toInventorySnapshot(item);
    const { data, error } = await supabase
      .from("inventory_items")
      .update({ quantity: nextQty, updated_by: myProfile.id })
      .eq("id", item.id)
      .select("*")
      .single();

    if (error || !data) {
      void mutateInv(snapshot, { revalidate: false });
      setToast({ message: "残量の更新に失敗しました。" });
      return;
    }

    const updated = data as InventoryItem;
    const sign = delta > 0 ? `+${delta}` : String(delta);
    const unit = item.quantity_mode === "gram" ? "g" : item.unit_label || "個";
    const { data: logData } = await supabase
      .from("inventory_logs")
      .insert({
        inventory_item_id: updated.id,
        item_name: updated.name,
        action_type: delta < 0 ? "consume" : "update",
        summary: `${updated.name}: ${current}${unit} → ${nextQty}${unit}（${sign}${unit}）`,
        before_snapshot: beforeSnap,
        after_snapshot: toInventorySnapshot(updated),
        actor_id: myProfile.id,
      })
      .select("*")
      .single();

    const createdLog = (logData as InventoryLog | null) ?? undefined;
    void mutateInv(
      (prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((i) => (i.id === updated.id ? updated : i)),
            }
          : prev,
      { revalidate: false }
    );
    void revalidateByPrefixes(["home:", swrKeys.inventoryLogs()]);
    setToast({
      message: `${updated.name} を ${formatInventoryQuantity(updated)} に更新`,
      undoLog: createdLog,
    });
  }

  async function handleQuickLevel(item: InventoryItem, level: StockLevel) {
    if (item.quantity_mode !== "level" || item.stock_level === level) return;

    const snapshot = invData;
    const optimistic: InventoryItem = {
      ...item,
      stock_level: level,
      updated_by: myProfile.id,
      updated_at: new Date().toISOString(),
    };
    void mutateInv(
      (prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((i) => (i.id === item.id ? optimistic : i)),
            }
          : prev,
      { revalidate: false }
    );

    const supabase = createClient();
    const beforeSnap = toInventorySnapshot(item);
    const prevLabel = item.stock_level
      ? STOCK_LEVEL_LABELS[item.stock_level]
      : "未設定";

    const { data, error } = await supabase
      .from("inventory_items")
      .update({ stock_level: level, updated_by: myProfile.id })
      .eq("id", item.id)
      .select("*")
      .single();

    if (error || !data) {
      void mutateInv(snapshot, { revalidate: false });
      setToast({ message: "残量の更新に失敗しました。" });
      return;
    }

    const updated = data as InventoryItem;
    const { data: logData } = await supabase
      .from("inventory_logs")
      .insert({
        inventory_item_id: updated.id,
        item_name: updated.name,
        action_type: level === "full" ? "update" : "consume",
        summary: `${updated.name}: ${prevLabel} → ${STOCK_LEVEL_LABELS[level]}`,
        before_snapshot: beforeSnap,
        after_snapshot: toInventorySnapshot(updated),
        actor_id: myProfile.id,
      })
      .select("*")
      .single();

    const createdLog = (logData as InventoryLog | null) ?? undefined;
    void mutateInv(
      (prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((i) => (i.id === updated.id ? updated : i)),
            }
          : prev,
      { revalidate: false }
    );
    void revalidateByPrefixes(["home:", swrKeys.inventoryLogs()]);
    setToast({
      message: `${updated.name} を「${STOCK_LEVEL_LABELS[level]}」に変更`,
      undoLog: createdLog,
    });
  }

  async function handleFreeze(item: InventoryItem) {
    setBusyId(item.id);
    try {
      const supabase = createClient();
      const beforeSnap = toInventorySnapshot(item);
      const dict = item.dictionary_id ? dictMap.get(item.dictionary_id) : null;
      const freezeDays =
        dict?.freezer_expiry_days ?? DEFAULT_FREEZER_EXPIRY_DAYS;
      const nextExpires = addDaysToDateStr(getTodayJst(), freezeDays);

      const { data, error } = await supabase
        .from("inventory_items")
        .update({
          category: "freezer",
          is_frozen: true,
          expires_on: nextExpires,
          updated_by: myProfile.id,
        })
        .eq("id", item.id)
        .select("*")
        .single();

      if (error || !data) {
        setToast({ message: "冷凍への切り替えに失敗しました。" });
        return;
      }

      const updated = data as InventoryItem;
      const { data: logData } = await supabase
        .from("inventory_logs")
        .insert({
          inventory_item_id: updated.id,
          item_name: updated.name,
          action_type: "freeze",
          summary: `${updated.name} を冷凍へ移動（期限目安: ${formatShortDate(nextExpires)}）`,
          before_snapshot: beforeSnap,
          after_snapshot: toInventorySnapshot(updated),
          actor_id: myProfile.id,
        })
        .select("*")
        .single();

      const createdLog = (logData as InventoryLog | null) ?? undefined;
      void mutateInv(
        (prev) =>
          prev
            ? {
                ...prev,
                items: prev.items.map((i) =>
                  i.id === updated.id ? updated : i
                ),
              }
            : prev,
        { revalidate: false }
      );
      void revalidateByPrefixes(["home:", swrKeys.inventoryLogs()]);
      setToast({
        message: `「${updated.name}」を冷凍に切り替えました`,
        undoLog: createdLog,
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteItem(item: InventoryItem) {
    if (!window.confirm(`「${item.name}」を在庫から削除しますか？`)) return;
    setBusyId(item.id);
    try {
      const supabase = createClient();
      const beforeSnap = toInventorySnapshot(item);
      const { error } = await supabase
        .from("inventory_items")
        .delete()
        .eq("id", item.id);

      if (error) {
        setToast({ message: "削除に失敗しました。" });
        return;
      }

      const { data: logData } = await supabase
        .from("inventory_logs")
        .insert({
          inventory_item_id: null,
          item_name: item.name,
          action_type: "delete",
          summary: `「${item.name}」を在庫から削除しました`,
          before_snapshot: beforeSnap,
          after_snapshot: null,
          actor_id: myProfile.id,
        })
        .select("*")
        .single();

      const createdLog = (logData as InventoryLog | null) ?? undefined;
      void mutateInv(
        (prev) =>
          prev
            ? { ...prev, items: prev.items.filter((i) => i.id !== item.id) }
            : prev,
        { revalidate: false }
      );
      void revalidateByPrefixes(["home:", swrKeys.inventoryLogs()]);
      setToast({
        message: `「${item.name}」を削除しました`,
        undoLog: createdLog,
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleUndoLog(log: InventoryLog) {
    setBusyId(log.id);
    try {
      const supabase = createClient();
      const result = await undoInventoryLogSafely(supabase, log, myProfile.id);
      if (!result.ok) {
        setToast({ message: result.error ?? "取り消しに失敗しました。" });
        return;
      }

      void mutateInv(
        (prev) => {
          if (!prev) return prev;
          let nextItems = prev.items;
          if (result.deletedItemId) {
            nextItems = nextItems.filter((i) => i.id !== result.deletedItemId);
          }
          if (result.restoredItem) {
            const restored = result.restoredItem;
            const exists = nextItems.some((i) => i.id === restored.id);
            nextItems = exists
              ? nextItems.map((i) => (i.id === restored.id ? restored : i))
              : sortItems([restored, ...nextItems]);
          }
          return { ...prev, items: nextItems };
        },
        { revalidate: false }
      );

      void mutateLogs(
        (prev) => {
          if (!prev) return prev;
          const marked = prev.map((l) =>
            l.id === log.id ? { ...l, is_undone: true } : l
          );
          return result.undoLog ? [result.undoLog, ...marked] : marked;
        },
        { revalidate: false }
      );
      void revalidateByPrefixes(["home:"]);
      setToast({ message: `「${log.item_name}」の操作を取り消しました` });
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleFavoriteDict(dict: ItemDictionary) {
    const nextVal = !dict.is_favorite;
    const snapshot = invData;
    void mutateInv(
      (prev) =>
        prev
          ? {
              ...prev,
              dictionaries: prev.dictionaries.map((d) =>
                d.id === dict.id ? { ...d, is_favorite: nextVal } : d
              ),
            }
          : prev,
      { revalidate: false }
    );
    const supabase = createClient();
    const { error } = await supabase
      .from("item_dictionary")
      .update({ is_favorite: nextVal })
      .eq("id", dict.id);
    if (error) {
      void mutateInv(snapshot, { revalidate: false });
    }
  }

  async function handleDeleteDict(dict: ItemDictionary) {
    if (
      !window.confirm(
        `品名辞書から「${dict.name}」を削除しますか？（現在の在庫品目は残ります）`
      )
    )
      return;
    const supabase = createClient();
    const { error } = await supabase
      .from("item_dictionary")
      .delete()
      .eq("id", dict.id);
    if (!error) {
      void mutateInv(
        (prev) =>
          prev
            ? {
                ...prev,
                dictionaries: prev.dictionaries.filter((d) => d.id !== dict.id),
              }
            : prev,
        { revalidate: false }
      );
    }
  }

  return (
    <div>
      <PageHeader
        title="在庫"
        subtitle="冷蔵・冷凍・常温・調味料・日用品"
        action={
          <div className="flex items-center gap-1.5">
            <Link
              href="/inventory/bulk"
              className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100"
            >
              <MinusCircle className="h-4 w-4" />
              一括減算
            </Link>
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
          </div>
        }
      />

      <main className="mx-auto max-w-lg space-y-4 px-4 py-4">
        {toast && (
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-slate-900 px-4 py-3 text-xs text-white shadow-md">
            <span>{toast.message}</span>
            <div className="flex shrink-0 items-center gap-2">
              {toast.undoLog && (
                <button
                  type="button"
                  onClick={() => void handleUndoLog(toast.undoLog!)}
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

        <div className="grid grid-cols-4 rounded-2xl bg-slate-200/70 p-1">
          {(
            [
              { key: "stock", label: "在庫" },
              { key: "purchases", label: "購入履歴" },
              { key: "logs", label: "操作履歴" },
              { key: "dictionary", label: "品名辞書" },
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

        {activeTab === "stock" && (
          <>
            {favoriteDictionaries.length > 0 && (
              <section className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-2xs">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                  <Sparkles className="h-3.5 w-3.5 text-teal-700" />
                  <span>よく買うもの（ワンタップで在庫追加）</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {favoriteDictionaries.map((dict) => (
                    <button
                      key={dict.id}
                      type="button"
                      disabled={busyId === dict.id}
                      onClick={() => handleOneTapRegister(dict)}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-teal-200 bg-teal-50/70 px-3 py-1 text-xs font-semibold text-teal-900 transition active:scale-95 hover:bg-teal-100 disabled:opacity-50"
                    >
                      <Plus className="h-3 w-3" />
                      {dict.name}
                    </button>
                  ))}
                </div>
              </section>
            )}

            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="在庫を検索..."
                    className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowEmpty((v) => !v)}
                  className={`min-h-[40px] shrink-0 rounded-xl border px-3 text-xs font-semibold ${
                    showEmpty
                      ? "border-slate-700 bg-slate-800 text-white"
                      : "border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  0・ないも表示
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setCategoryFilter("all")}
                  className={`min-h-[34px] rounded-full px-3 text-xs font-semibold ${
                    categoryFilter === "all"
                      ? "bg-teal-700 text-white"
                      : "border border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  すべて
                </button>
                {INVENTORY_CATEGORIES.map((cat) => (
                  <button
                    key={cat.value}
                    type="button"
                    onClick={() => setCategoryFilter(cat.value)}
                    className={`min-h-[34px] rounded-full px-3 text-xs font-semibold ${
                      categoryFilter === cat.value
                        ? "bg-teal-700 text-white"
                        : "border border-slate-200 bg-white text-slate-600"
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredItems.length === 0 ? (
              <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-10 text-center">
                <p className="text-sm font-medium text-slate-500">
                  該当する在庫はありません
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
                  在庫を追加する
                </button>
              </div>
            ) : (
              <ul className="space-y-2.5">
                {filteredItems.map((item) => {
                  const hasStock = hasRemainingStock(item);
                  const isExpired = Boolean(
                    hasStock && item.expires_on && item.expires_on < today
                  );
                  const isDueSoon = Boolean(
                    hasStock &&
                      item.expires_on &&
                      item.expires_on >= today &&
                      item.expires_on <= tomorrow
                  );
                  const canFreeze =
                    hasStock &&
                    item.category !== "freezer" &&
                    item.category !== "daily" &&
                    item.category !== "seasoning";

                  return (
                    <li
                      key={item.id}
                      className={`rounded-2xl border bg-white p-3.5 shadow-2xs ${
                        !hasStock
                          ? "border-slate-200 bg-slate-50/70 opacity-75"
                          : isExpired
                            ? "border-rose-300"
                            : isDueSoon
                              ? "border-amber-300"
                              : "border-slate-200/80"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-bold text-slate-900">
                              {item.name}
                            </span>
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                              {CATEGORY_LABELS[item.category]}
                            </span>
                            {item.is_frozen && (
                              <span className="inline-flex items-center gap-0.5 rounded-md bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
                                <Snowflake className="h-3 w-3" />
                                冷凍
                              </span>
                            )}
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                            <span>購入: {formatShortDate(item.purchased_on)}</span>
                            {item.expires_on && (
                              <span
                                className={
                                  isExpired
                                    ? "font-bold text-rose-600"
                                    : isDueSoon
                                      ? "font-bold text-amber-700"
                                      : "text-slate-600"
                                }
                              >
                                期限: {formatShortDate(item.expires_on)}
                                {isExpired ? "（切れ）" : ""}
                              </span>
                            )}
                          </div>
                          {item.memo && (
                            <p className="mt-1 text-xs text-slate-500">
                              {item.memo}
                            </p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-0.5">
                          {canFreeze && (
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => handleFreeze(item)}
                              title="冷凍した"
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-sky-200 bg-sky-50 px-2 text-[11px] font-semibold text-sky-800 hover:bg-sky-100"
                            >
                              <Snowflake className="h-3.5 w-3.5" />
                              冷凍した
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingItem(item);
                              setModalOpen(true);
                            }}
                            aria-label="編集"
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteItem(item)}
                            aria-label="削除"
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                        <span className="text-sm font-bold text-teal-800">
                          残り: {formatInventoryQuantity(item)}
                        </span>

                        {item.quantity_mode === "level" ? (
                          <div className="flex items-center gap-1">
                            {(["full", "low", "empty"] as StockLevel[]).map(
                              (lvl) => (
                                <button
                                  key={lvl}
                                  type="button"
                                  onClick={() => handleQuickLevel(item, lvl)}
                                  className={`min-h-[34px] rounded-xl px-3 text-xs font-semibold transition active:scale-95 ${
                                    item.stock_level === lvl
                                      ? lvl === "full"
                                        ? "bg-teal-700 text-white"
                                        : lvl === "low"
                                          ? "bg-amber-500 text-white"
                                          : "bg-rose-600 text-white"
                                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                                  }`}
                                >
                                  {STOCK_LEVEL_LABELS[lvl]}
                                </button>
                              )
                            )}
                          </div>
                        ) : item.quantity_mode === "gram" ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleQuickDelta(item, -100)}
                              className="min-h-[34px] rounded-xl bg-slate-100 px-2.5 text-xs font-semibold text-slate-700 active:scale-95 hover:bg-slate-200"
                            >
                              -100g
                            </button>
                            <button
                              type="button"
                              onClick={() => handleQuickDelta(item, -50)}
                              className="min-h-[34px] rounded-xl bg-slate-100 px-2.5 text-xs font-semibold text-slate-700 active:scale-95 hover:bg-slate-200"
                            >
                              -50g
                            </button>
                            <button
                              type="button"
                              onClick={() => handleQuickDelta(item, 100)}
                              className="min-h-[34px] rounded-xl bg-teal-50 px-2.5 text-xs font-semibold text-teal-800 active:scale-95 hover:bg-teal-100"
                            >
                              +100g
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleQuickDelta(item, -1)}
                              className="min-h-[34px] rounded-xl bg-slate-100 px-2.5 text-xs font-semibold text-slate-700 active:scale-95 hover:bg-slate-200"
                            >
                              -1
                            </button>
                            <button
                              type="button"
                              onClick={() => handleQuickDelta(item, -0.5)}
                              className="min-h-[34px] rounded-xl bg-slate-100 px-2.5 text-xs font-semibold text-slate-700 active:scale-95 hover:bg-slate-200"
                            >
                              -0.5
                            </button>
                            <button
                              type="button"
                              onClick={() => handleQuickDelta(item, 1)}
                              className="min-h-[34px] rounded-xl bg-teal-50 px-2.5 text-xs font-semibold text-teal-800 active:scale-95 hover:bg-teal-100"
                            >
                              +1
                            </button>
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}

        {activeTab === "purchases" && (
          <section className="space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={purchaseSearch}
                onChange={(e) => setPurchaseSearch(e.target.value)}
                placeholder="品名で購入履歴・周期を検索..."
                className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>

            {historiesLoading && !histories ? (
              <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-10 text-center text-xs text-slate-500">
                購入履歴を読み込み中...
              </div>
            ) : purchaseStats.length === 0 ? (
              <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-10 text-center text-xs text-slate-500">
                購入履歴はまだありません
              </div>
            ) : (
              <ul className="space-y-2.5">
                {purchaseStats.map((stat) => (
                  <li
                    key={stat.normalizedName}
                    className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-2xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">
                          {stat.itemName}
                        </span>
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                          {CATEGORY_LABELS[stat.category]}
                        </span>
                      </div>
                      <span className="text-xs font-semibold text-teal-700">
                        {stat.count}回購入
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                      <span>前回購入: {formatShortDate(stat.lastPurchasedOn)}</span>
                      <span>
                        購入周期:{" "}
                        {stat.avgIntervalDays !== null
                          ? `約 ${stat.avgIntervalDays}日ごと`
                          : "集計中（2回以上で表示）"}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {stat.histories.slice(0, 5).map((h) => (
                        <span
                          key={h.id}
                          className="rounded-lg bg-slate-50 px-2 py-0.5 text-[11px] text-slate-500 ring-1 ring-slate-200/70"
                        >
                          {h.purchased_on}
                          {h.quantity !== null
                            ? ` (${h.quantity}${h.unit_label})`
                            : ""}
                        </span>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {activeTab === "logs" && (
          <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
            <div className="mb-3 flex items-center gap-1.5 text-xs font-bold text-slate-700">
              <History className="h-4 w-4 text-teal-700" />
              <span>在庫の操作履歴（2人とも閲覧・取り消し可能）</span>
            </div>
            {logsLoading && !logs ? (
              <p className="py-6 text-center text-xs text-slate-500">
                操作履歴を読み込み中...
              </p>
            ) : (logs ?? []).length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                まだ操作履歴はありません
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {(logs ?? []).map((log) => {
                  const canUndo =
                    !log.is_undone &&
                    log.action_type !== "undo" &&
                    (log.action_type === "create" ||
                      log.before_snapshot !== null);
                  return (
                    <li
                      key={log.id}
                      className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium leading-relaxed text-slate-800">
                          {log.summary}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          {profileMap.get(log.actor_id) ?? "メンバー"} ・{" "}
                          {formatDateTimeJa(log.created_at)}
                          {log.is_undone ? " ・ 取り消し済み" : ""}
                        </p>
                      </div>
                      {canUndo && (
                        <button
                          type="button"
                          disabled={busyId === log.id}
                          onClick={() => handleUndoLog(log)}
                          className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-xl border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          取り消し
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {activeTab === "dictionary" && (
          <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
            <div className="mb-3 flex items-center gap-1.5 text-xs font-bold text-slate-700">
              <BookOpen className="h-4 w-4 text-teal-700" />
              <span>品名辞書（在庫登録・編集時に自動学習）</span>
            </div>
            {dictionaries.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                在庫を登録すると、よく買うもの辞書に自動追加されます
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {dictionaries.map((dict) => (
                  <li
                    key={dict.id}
                    className="flex items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-slate-900">
                          {dict.name}
                        </span>
                        <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          {CATEGORY_LABELS[dict.category]}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {dict.quantity_mode === "level"
                          ? "3択管理"
                          : `定番量: ${dict.default_quantity ?? "-"}${dict.unit_label}`}
                        {dict.default_expiry_days !== null
                          ? ` ・ 期限目安: ${dict.default_expiry_days}日`
                          : " ・ 期限目安なし"}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleToggleFavoriteDict(dict)}
                        aria-label="よく買うもの切替"
                        className={`flex h-8 w-8 items-center justify-center rounded-lg ${
                          dict.is_favorite
                            ? "text-amber-500"
                            : "text-slate-300 hover:text-slate-500"
                        }`}
                      >
                        <Star
                          className="h-4 w-4"
                          fill={dict.is_favorite ? "currentColor" : "none"}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteDict(dict)}
                        aria-label="辞書から削除"
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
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

      <InventoryFormModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        myProfile={myProfile}
        partnerProfile={partnerProfile}
        dictionaries={dictionaries}
        myAccounts={myAccounts}
        editingItem={editingItem}
        onSaved={({ item, mode, dictionary, history, log, expenseRecorded }) => {
          void mutateInv(
            (prev) => {
              if (!prev) return prev;
              const nextItems =
                mode === "created"
                  ? sortItems([item, ...prev.items])
                  : sortItems(
                      prev.items.map((i) => (i.id === item.id ? item : i))
                    );
              const nextDicts = dictionary
                ? prev.dictionaries.some((d) => d.id === dictionary.id)
                  ? prev.dictionaries.map((d) =>
                      d.id === dictionary.id ? dictionary : d
                    )
                  : [dictionary, ...prev.dictionaries]
                : prev.dictionaries;
              return { items: nextItems, dictionaries: nextDicts };
            },
            { revalidate: false }
          );
          if (history) {
            void mutateHistories(
              (prev) => (prev ? [history, ...prev] : prev),
              { revalidate: false }
            );
          }
          if (log) {
            void mutateLogs((prev) => (prev ? [log, ...prev] : prev), {
              revalidate: false,
            });
          }
          void revalidateByPrefixes([
            "home:",
            swrKeys.inventoryPurchases(),
            swrKeys.inventoryLogs(),
          ]);
          if (expenseRecorded) {
            void revalidateByPrefixes([
              "budget-month:",
              swrKeys.budgetShared(),
              swrKeys.personalAccounts(myProfile.id),
            ]);
          }
          setToast({
            message:
              mode === "created"
                ? expenseRecorded
                  ? `「${item.name}」を在庫と家計簿に登録しました`
                  : `「${item.name}」を在庫に登録しました`
                : `「${item.name}」を更新しました`,
            undoLog: log ?? undefined,
          });
        }}
      />
    </div>
  );
}
