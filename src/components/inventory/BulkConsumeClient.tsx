"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import { Check, MinusCircle, Search } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  CATEGORY_LABELS,
  formatInventoryQuantity,
  hasRemainingStock,
  INVENTORY_CATEGORIES,
  STOCK_LEVEL_LABELS,
  toInventorySnapshot,
} from "@/lib/inventory";
import { useAppSession } from "@/components/providers/AppProvider";
import { fetchInventoryData } from "@/lib/client-fetchers";
import { revalidateByPrefixes, swrKeys } from "@/lib/swr-keys";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageRetryError, PageSkeleton } from "@/components/layout/PageSkeleton";
import type {
  InventoryCategory,
  InventoryItem,
  InventoryLogSnapshot,
  StockLevel,
} from "@/lib/types";

interface SelectionEntry {
  delta?: number;
  targetLevel?: StockLevel;
}

export function BulkConsumeClient() {
  const { myProfile } = useAppSession();
  const {
    data: invData,
    error: invError,
    mutate: mutateInv,
  } = useSWR(swrKeys.inventory(), fetchInventoryData);

  const [categoryFilter, setCategoryFilter] = useState<
    "all" | InventoryCategory
  >("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selections, setSelections] = useState<Record<string, SelectionEntry>>(
    {}
  );
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const activeItems = useMemo(
    () => (invData?.items ?? []).filter(hasRemainingStock),
    [invData]
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeItems.filter((item) => {
      if (categoryFilter !== "all" && item.category !== categoryFilter) {
        return false;
      }
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [activeItems, categoryFilter, searchQuery]);

  if (!invData && invError) {
    return <PageRetryError onRetry={() => void mutateInv()} />;
  }

  if (!invData) {
    return (
      <div>
        <PageHeader
          title="一括減算"
          subtitle="使った食材・日用品をまとめて減らす"
          backHref="/inventory"
        />
        <PageSkeleton />
      </div>
    );
  }

  const selectedIds = Object.keys(selections);

  function toggleSelect(item: InventoryItem) {
    setSelections((prev) => {
      if (prev[item.id]) {
        const next = { ...prev };
        delete next[item.id];
        return next;
      }
      if (item.quantity_mode === "level") {
        const nextLevel: StockLevel =
          item.stock_level === "full" ? "low" : "empty";
        return { ...prev, [item.id]: { targetLevel: nextLevel } };
      }
      const current = Number(item.quantity ?? 0);
      const defaultDelta =
        item.quantity_mode === "gram"
          ? Math.min(current, 100)
          : Math.min(current, 1);
      return { ...prev, [item.id]: { delta: defaultDelta } };
    });
  }

  function updateDelta(itemId: string, delta: number) {
    setSelections((prev) => ({
      ...prev,
      [itemId]: { delta: Math.max(0, delta) },
    }));
  }

  function updateTargetLevel(itemId: string, level: StockLevel) {
    setSelections((prev) => ({
      ...prev,
      [itemId]: { targetLevel: level },
    }));
  }

  async function handleApplyBulk() {
    if (selectedIds.length === 0) return;
    setSaving(true);
    setMessage(null);
    try {
      const supabase = createClient();

      const tasks = selectedIds.map(async (id) => {
        const item = activeItems.find((i) => i.id === id);
        const sel = selections[id];
        if (!item || !sel) return null;

        const beforeSnap = toInventorySnapshot(item);

        if (item.quantity_mode === "level") {
          const nextLevel = sel.targetLevel ?? "low";
          if (nextLevel === item.stock_level) return null;

          const { data, error } = await supabase
            .from("inventory_items")
            .update({ stock_level: nextLevel, updated_by: myProfile.id })
            .eq("id", item.id)
            .select("*")
            .single();

          if (error || !data) return null;
          const updated = data as InventoryItem;
          const prevLabel = item.stock_level
            ? STOCK_LEVEL_LABELS[item.stock_level]
            : "未設定";
          return {
            updated,
            log: {
              inventory_item_id: updated.id,
              item_name: updated.name,
              action_type: "bulk_consume" as const,
              summary: `一括減算: ${updated.name} ${prevLabel} → ${STOCK_LEVEL_LABELS[nextLevel]}`,
              before_snapshot: beforeSnap,
              after_snapshot: toInventorySnapshot(updated),
              actor_id: myProfile.id,
            },
          };
        }

        const delta = Number(sel.delta ?? 0);
        if (delta <= 0) return null;
        const current = Number(item.quantity ?? 0);
        const nextQty = Math.max(0, Number((current - delta).toFixed(2)));
        if (nextQty === current) return null;

        const { data, error } = await supabase
          .from("inventory_items")
          .update({ quantity: nextQty, updated_by: myProfile.id })
          .eq("id", item.id)
          .select("*")
          .single();

        if (error || !data) return null;
        const updated = data as InventoryItem;
        const unit =
          item.quantity_mode === "gram" ? "g" : item.unit_label || "個";
        return {
          updated,
          log: {
            inventory_item_id: updated.id,
            item_name: updated.name,
            action_type: "bulk_consume" as const,
            summary: `一括減算: ${updated.name} ${current}${unit} → ${nextQty}${unit}（-${delta}${unit}）`,
            before_snapshot: beforeSnap,
            after_snapshot: toInventorySnapshot(updated),
            actor_id: myProfile.id,
          },
        };
      });

      const results = (await Promise.all(tasks)).filter(
        (
          r
        ): r is {
          updated: InventoryItem;
          log: {
            inventory_item_id: string;
            item_name: string;
            action_type: "bulk_consume";
            summary: string;
            before_snapshot: InventoryLogSnapshot;
            after_snapshot: InventoryLogSnapshot;
            actor_id: string;
          };
        } => r !== null
      );

      if (results.length > 0) {
        await supabase
          .from("inventory_logs")
          .insert(results.map((r) => r.log));
      }

      const updatedMap = new Map(results.map((r) => [r.updated.id, r.updated]));
      void mutateInv(
        (prev) =>
          prev
            ? {
                ...prev,
                items: prev.items.map((i) => updatedMap.get(i.id) ?? i),
              }
            : prev,
        { revalidate: false }
      );
      void revalidateByPrefixes(["home:", swrKeys.inventoryLogs()]);
      setSelections({});
      setMessage(
        results.length > 0
          ? `${results.length}件を一括減算しました（在庫の「操作履歴」から取り消し可能）`
          : "変更対象がありませんでした。"
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="一括減算"
        subtitle="使った食材・日用品をまとめて減らす"
        backHref="/inventory"
      />

      <main className="mx-auto max-w-lg space-y-4 px-4 py-4 pb-28">
        {message && (
          <div className="rounded-2xl bg-slate-900 px-4 py-3 text-xs text-white shadow-md">
            {message}
          </div>
        )}

        <div className="space-y-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="品名で絞り込み..."
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-sm focus:border-teal-600 focus:outline-none"
            />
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
          <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-10 text-center text-xs text-slate-500">
            減算できる在庫がありません
          </div>
        ) : (
          <ul className="space-y-2.5">
            {filteredItems.map((item) => {
              const sel = selections[item.id];
              const isSelected = Boolean(sel);
              const currentNum = Number(item.quantity ?? 0);

              return (
                <li
                  key={item.id}
                  className={`rounded-2xl border bg-white p-3.5 shadow-2xs transition ${
                    isSelected
                      ? "border-teal-600 ring-1 ring-teal-600"
                      : "border-slate-200/80"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleSelect(item)}
                    className="flex w-full items-center justify-between gap-3 text-left"
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${
                          isSelected
                            ? "border-teal-600 bg-teal-600 text-white"
                            : "border-slate-300 bg-white"
                        }`}
                      >
                        {isSelected && <Check className="h-4 w-4" />}
                      </span>
                      <div>
                        <p className="text-sm font-bold text-slate-900">
                          {item.name}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {CATEGORY_LABELS[item.category]} ・ 現在:{" "}
                          {formatInventoryQuantity(item)}
                        </p>
                      </div>
                    </div>
                  </button>

                  {isSelected && (
                    <div className="mt-3 border-t border-slate-100 pt-3">
                      {item.quantity_mode === "level" ? (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-600">
                            変更後:
                          </span>
                          <div className="flex gap-1.5">
                            {(["low", "empty"] as StockLevel[]).map((lvl) => (
                              <button
                                key={lvl}
                                type="button"
                                onClick={() => updateTargetLevel(item.id, lvl)}
                                className={`min-h-[36px] rounded-xl px-3.5 text-xs font-semibold ${
                                  sel.targetLevel === lvl
                                    ? lvl === "low"
                                      ? "bg-amber-500 text-white"
                                      : "bg-rose-600 text-white"
                                    : "bg-slate-100 text-slate-600"
                                }`}
                              >
                                {STOCK_LEVEL_LABELS[lvl]}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-slate-600">
                              減らす量:
                            </span>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                step={item.quantity_mode === "gram" ? "10" : "0.5"}
                                min="0"
                                max={currentNum}
                                value={sel.delta ?? 0}
                                onChange={(e) =>
                                  updateDelta(item.id, Number(e.target.value))
                                }
                                className="min-h-[36px] w-24 rounded-xl border border-slate-200 px-2.5 text-right text-sm font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
                              />
                              <span className="text-xs text-slate-600">
                                {item.quantity_mode === "gram"
                                  ? "g"
                                  : item.unit_label || "個"}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap justify-end gap-1.5">
                            {(item.quantity_mode === "gram"
                              ? [50, 100, 200]
                              : [0.5, 1, 2]
                            ).map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() =>
                                  updateDelta(
                                    item.id,
                                    Math.min(currentNum, preset)
                                  )
                                }
                                className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
                              >
                                -{preset}
                                {item.quantity_mode === "gram" ? "g" : ""}
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => updateDelta(item.id, currentNum)}
                              className="rounded-lg bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                            >
                              全部使い切る
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </main>

      {selectedIds.length > 0 && (
        <div className="fixed inset-x-0 bottom-[66px] z-30 px-4 pb-safe">
          <div className="mx-auto max-w-lg">
            <button
              type="button"
              disabled={saving}
              onClick={handleApplyBulk}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-teal-700 px-4 text-sm font-bold text-white shadow-lg transition active:scale-[0.99] hover:bg-teal-800 disabled:opacity-60"
            >
              <MinusCircle className="h-4 w-4" />
              {saving
                ? "減算中..."
                : `選択した ${selectedIds.length} 件をまとめて減算`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
