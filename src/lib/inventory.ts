import type { SupabaseClient } from "@supabase/supabase-js";
import { addDaysToDateStr, diffDaysBetween } from "@/lib/date";
import type {
  InventoryCategory,
  InventoryItem,
  InventoryLog,
  InventoryLogSnapshot,
  InventoryQuantityMode,
  ItemDictionary,
  PurchaseHistory,
  StockLevel,
} from "@/lib/types";

export const INVENTORY_CATEGORIES: {
  value: InventoryCategory;
  label: string;
  defaultExpiryDays: number | null;
}[] = [
  { value: "fridge", label: "冷蔵", defaultExpiryDays: 5 },
  { value: "freezer", label: "冷凍", defaultExpiryDays: 30 },
  { value: "pantry", label: "常温食品", defaultExpiryDays: 30 },
  { value: "seasoning", label: "調味料", defaultExpiryDays: 180 },
  { value: "daily", label: "日用品", defaultExpiryDays: null },
];

export const CATEGORY_LABELS: Record<InventoryCategory, string> = {
  fridge: "冷蔵",
  freezer: "冷凍",
  pantry: "常温食品",
  seasoning: "調味料",
  daily: "日用品",
};

export const QUANTITY_MODE_LABELS: Record<InventoryQuantityMode, string> = {
  gram: "グラム (g)",
  count: "個数 (0.5刻み可)",
  level: "3択 (ある/少ない/ない)",
};

export const STOCK_LEVEL_LABELS: Record<StockLevel, string> = {
  full: "ある",
  low: "少ない",
  empty: "ない",
};

export const DEFAULT_FREEZER_EXPIRY_DAYS = 30;

export function hasRemainingStock(item: Pick<
  InventoryItem,
  "quantity_mode" | "quantity" | "stock_level"
>): boolean {
  if (item.quantity_mode === "level") {
    return item.stock_level !== "empty" && item.stock_level !== null;
  }
  return Number(item.quantity ?? 0) > 0;
}

export function isExpiringSoonOrExpired(
  item: Pick<
    InventoryItem,
    "quantity_mode" | "quantity" | "stock_level" | "expires_on"
  >,
  todayStr: string
): boolean {
  if (!hasRemainingStock(item)) return false;
  if (!item.expires_on) return false;
  const tomorrowStr = addDaysToDateStr(todayStr, 1);
  return item.expires_on <= tomorrowStr;
}

export function formatInventoryQuantity(
  item: Pick<
    InventoryItem,
    "quantity_mode" | "quantity" | "unit_label" | "stock_level"
  >
): string {
  if (item.quantity_mode === "level") {
    return item.stock_level ? STOCK_LEVEL_LABELS[item.stock_level] : "未設定";
  }
  const qty = Number(item.quantity ?? 0);
  const formatted = Number.isInteger(qty) ? String(qty) : String(qty);
  if (item.quantity_mode === "gram") {
    return `${formatted}g`;
  }
  return `${formatted}${item.unit_label || "個"}`;
}

export function toInventorySnapshot(item: InventoryItem): InventoryLogSnapshot {
  return {
    id: item.id,
    dictionary_id: item.dictionary_id,
    name: item.name,
    category: item.category,
    quantity_mode: item.quantity_mode,
    quantity: item.quantity,
    unit_label: item.unit_label,
    stock_level: item.stock_level,
    purchased_on: item.purchased_on,
    expires_on: item.expires_on,
    is_frozen: item.is_frozen,
    memo: item.memo,
  };
}

export interface PurchaseItemStats {
  normalizedName: string;
  itemName: string;
  category: InventoryCategory;
  count: number;
  lastPurchasedOn: string;
  avgIntervalDays: number | null;
  histories: PurchaseHistory[];
}

export function computePurchaseStats(
  histories: PurchaseHistory[]
): PurchaseItemStats[] {
  const grouped = new Map<string, PurchaseHistory[]>();
  for (const h of histories) {
    const key = h.normalized_name || h.item_name.trim().toLowerCase();
    const list = grouped.get(key) ?? [];
    list.push(h);
    grouped.set(key, list);
  }

  const results: PurchaseItemStats[] = [];
  for (const [normalizedName, list] of grouped.entries()) {
    const sorted = [...list].sort((a, b) =>
      b.purchased_on.localeCompare(a.purchased_on)
    );
    const uniqueDates = Array.from(new Set(sorted.map((h) => h.purchased_on)));
    let avgIntervalDays: number | null = null;
    if (uniqueDates.length >= 2) {
      let totalDiff = 0;
      for (let i = 0; i < uniqueDates.length - 1; i += 1) {
        totalDiff += Math.max(
          0,
          diffDaysBetween(uniqueDates[i + 1], uniqueDates[i])
        );
      }
      avgIntervalDays = Math.round(totalDiff / (uniqueDates.length - 1));
    }
    results.push({
      normalizedName,
      itemName: sorted[0].item_name,
      category: sorted[0].category,
      count: sorted.length,
      lastPurchasedOn: sorted[0].purchased_on,
      avgIntervalDays,
      histories: sorted,
    });
  }

  return results.sort((a, b) =>
    b.lastPurchasedOn.localeCompare(a.lastPurchasedOn)
  );
}

export async function upsertItemDictionaryFromForm(
  supabase: SupabaseClient,
  params: {
    name: string;
    category: InventoryCategory;
    quantityMode: InventoryQuantityMode;
    defaultQuantity: number | null;
    unitLabel: string;
    defaultExpiryDays: number | null;
    freezerExpiryDays?: number | null;
    incrementPurchaseCount?: boolean;
  }
): Promise<ItemDictionary | null> {
  const trimmedName = params.name.trim();
  const normalized = trimmedName.toLowerCase();

  const { data: existing } = await supabase
    .from("item_dictionary")
    .select("*")
    .eq("normalized_name", normalized)
    .maybeSingle();

  const existingDict = existing as ItemDictionary | null;

  if (existingDict) {
    const { data: updated } = await supabase
      .from("item_dictionary")
      .update({
        name: trimmedName,
        category: params.category,
        quantity_mode: params.quantityMode,
        default_quantity:
          params.quantityMode === "level"
            ? null
            : (params.defaultQuantity ?? existingDict.default_quantity),
        unit_label:
          params.quantityMode === "gram"
            ? "g"
            : params.unitLabel.trim() || existingDict.unit_label || "個",
        default_expiry_days: params.defaultExpiryDays,
        freezer_expiry_days:
          params.freezerExpiryDays !== undefined
            ? params.freezerExpiryDays
            : existingDict.freezer_expiry_days,
        purchase_count: params.incrementPurchaseCount
          ? existingDict.purchase_count + 1
          : existingDict.purchase_count,
      })
      .eq("id", existingDict.id)
      .select("*")
      .single();
    return (updated as ItemDictionary | null) ?? existingDict;
  }

  const { data: created } = await supabase
    .from("item_dictionary")
    .insert({
      name: trimmedName,
      category: params.category,
      quantity_mode: params.quantityMode,
      default_quantity:
        params.quantityMode === "level" ? null : params.defaultQuantity,
      unit_label:
        params.quantityMode === "gram"
          ? "g"
          : params.unitLabel.trim() || "個",
      default_expiry_days: params.defaultExpiryDays,
      freezer_expiry_days:
        params.freezerExpiryDays ?? DEFAULT_FREEZER_EXPIRY_DAYS,
      is_favorite: true,
      purchase_count: params.incrementPurchaseCount ? 1 : 0,
    })
    .select("*")
    .single();

  return (created as ItemDictionary | null) ?? null;
}

/**
 * 在庫操作履歴からの安全な取り消し処理
 * - 削除済み品目の復元時は dictionary_id の存在を確認し、存在しなければ null にフォールバック
 * - ID 衝突や生成カラム(normalized_name)の混入を防止
 */
export async function undoInventoryLogSafely(
  supabase: SupabaseClient,
  log: InventoryLog,
  actorId: string
): Promise<{
  ok: boolean;
  restoredItem: InventoryItem | null;
  deletedItemId: string | null;
  undoLog: InventoryLog | null;
  error?: string;
}> {
  if (log.is_undone || log.action_type === "undo") {
    return {
      ok: false,
      restoredItem: null,
      deletedItemId: null,
      undoLog: null,
      error: "この操作はすでに取り消し済みです。",
    };
  }

  // 1) 新規作成の取り消し → 作成された在庫アイテムを削除
  if (log.action_type === "create") {
    const targetId = log.inventory_item_id ?? log.after_snapshot?.id ?? null;
    if (!targetId) {
      return {
        ok: false,
        restoredItem: null,
        deletedItemId: null,
        undoLog: null,
        error: "取り消し対象の在庫が見つかりませんでした。",
      };
    }

    const { error: deleteError } = await supabase
      .from("inventory_items")
      .delete()
      .eq("id", targetId);

    if (deleteError) {
      return {
        ok: false,
        restoredItem: null,
        deletedItemId: null,
        undoLog: null,
        error: "取り消し処理に失敗しました。",
      };
    }

    await supabase
      .from("inventory_logs")
      .update({ is_undone: true })
      .eq("id", log.id);

    const { data: undoLogData } = await supabase
      .from("inventory_logs")
      .insert({
        inventory_item_id: null,
        item_name: log.item_name,
        action_type: "undo",
        summary: `「${log.item_name}」の登録を取り消しました`,
        before_snapshot: log.after_snapshot,
        after_snapshot: null,
        actor_id: actorId,
      })
      .select("*")
      .single();

    return {
      ok: true,
      restoredItem: null,
      deletedItemId: targetId,
      undoLog: (undoLogData as InventoryLog | null) ?? null,
    };
  }

  // 2) 更新・減算・冷凍・削除の取り消し → before_snapshot で安全に復元
  const before = log.before_snapshot;
  if (!before) {
    return {
      ok: false,
      restoredItem: null,
      deletedItemId: null,
      undoLog: null,
      error: "復元用の変更前データがありません。",
    };
  }

  // 外部キー(dictionary_id)が削除済みでないか事前確認
  let safeDictionaryId: string | null = before.dictionary_id ?? null;
  if (safeDictionaryId) {
    const { data: dictExists } = await supabase
      .from("item_dictionary")
      .select("id")
      .eq("id", safeDictionaryId)
      .maybeSingle();
    if (!dictExists) {
      safeDictionaryId = null;
    }
  }

  const restorePayload = {
    dictionary_id: safeDictionaryId,
    name: before.name,
    category: before.category,
    quantity_mode: before.quantity_mode,
    quantity: before.quantity_mode === "level" ? null : (before.quantity ?? 0),
    unit_label: before.unit_label || (before.quantity_mode === "gram" ? "g" : "個"),
    stock_level:
      before.quantity_mode === "level" ? (before.stock_level ?? "full") : null,
    purchased_on: before.purchased_on,
    expires_on: before.expires_on ?? null,
    is_frozen: Boolean(before.is_frozen),
    memo: before.memo ?? "",
    updated_by: actorId,
  };

  const targetId = log.inventory_item_id ?? before.id;
  let restoredItem: InventoryItem | null = null;

  // 対象IDが現在存在するか確認して UPDATE / INSERT を安全に分岐
  const { data: existingItem } = targetId
    ? await supabase
        .from("inventory_items")
        .select("id")
        .eq("id", targetId)
        .maybeSingle()
    : { data: null };

  if (existingItem && targetId) {
    const { data: updated, error: updateError } = await supabase
      .from("inventory_items")
      .update(restorePayload)
      .eq("id", targetId)
      .select("*")
      .single();

    if (updateError || !updated) {
      return {
        ok: false,
        restoredItem: null,
        deletedItemId: null,
        undoLog: null,
        error: "在庫の復元に失敗しました。",
      };
    }
    restoredItem = updated as InventoryItem;
  } else {
    // 削除済みアイテムの再挿入: 元のIDで試み、万一衝突したら新規IDで挿入
    const attemptWithId = targetId
      ? await supabase
          .from("inventory_items")
          .insert({ id: targetId, ...restorePayload })
          .select("*")
          .single()
      : { data: null, error: { code: "NO_ID" } };

    if (!attemptWithId.error && attemptWithId.data) {
      restoredItem = attemptWithId.data as InventoryItem;
    } else {
      const { data: insertedFresh, error: freshError } = await supabase
        .from("inventory_items")
        .insert(restorePayload)
        .select("*")
        .single();
      if (freshError || !insertedFresh) {
        return {
          ok: false,
          restoredItem: null,
          deletedItemId: null,
          undoLog: null,
          error: "削除済み在庫の復元に失敗しました。",
        };
      }
      restoredItem = insertedFresh as InventoryItem;
    }
  }

  await supabase
    .from("inventory_logs")
    .update({ is_undone: true })
    .eq("id", log.id);

  const { data: undoLogData } = await supabase
    .from("inventory_logs")
    .insert({
      inventory_item_id: restoredItem.id,
      item_name: restoredItem.name,
      action_type: "undo",
      summary: `「${restoredItem.name}」への操作を取り消して元に戻しました`,
      before_snapshot: log.after_snapshot,
      after_snapshot: toInventorySnapshot(restoredItem),
      actor_id: actorId,
    })
    .select("*")
    .single();

  return {
    ok: true,
    restoredItem,
    deletedItemId: null,
    undoLog: (undoLogData as InventoryLog | null) ?? null,
  };
}
