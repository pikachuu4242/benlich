"use client";

import { useEffect, useState } from "react";
import { X, BookOpen, Wallet } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { addDaysToDateStr, diffDaysBetween, getTodayJst } from "@/lib/date";
import {
  INVENTORY_CATEGORIES,
  STOCK_LEVEL_LABELS,
  toInventorySnapshot,
  upsertItemDictionaryFromForm,
} from "@/lib/inventory";
import type {
  Account,
  InventoryCategory,
  InventoryItem,
  InventoryLog,
  InventoryQuantityMode,
  ItemDictionary,
  Profile,
  PurchaseHistory,
  StockLevel,
  TransactionScope,
} from "@/lib/types";

export interface InventoryPrefill {
  name: string;
  quantity?: number;
  unitLabel?: string;
  memo?: string;
}

interface InventoryFormModalProps {
  open: boolean;
  onClose: () => void;
  myProfile: Profile;
  partnerProfile?: Profile | null;
  dictionaries?: ItemDictionary[];
  myAccounts?: Account[];
  editingItem?: InventoryItem | null;
  prefill?: InventoryPrefill | null;
  onSaved: (result: {
    item: InventoryItem;
    mode: "created" | "updated";
    dictionary?: ItemDictionary | null;
    history?: PurchaseHistory | null;
    log?: InventoryLog | null;
    expenseRecorded?: boolean;
  }) => void;
}

export function InventoryFormModal({
  open,
  onClose,
  myProfile,
  partnerProfile = null,
  dictionaries: externalDictionaries,
  myAccounts: externalAccounts,
  editingItem = null,
  prefill = null,
  onSaved,
}: InventoryFormModalProps) {
  const today = getTodayJst();

  const [loadedDictionaries, setLoadedDictionaries] = useState<
    ItemDictionary[]
  >(externalDictionaries ?? []);
  const [loadedAccounts, setLoadedAccounts] = useState<Account[]>(
    externalAccounts ?? []
  );

  const dictionaries = externalDictionaries ?? loadedDictionaries;
  const myAccounts = externalAccounts ?? loadedAccounts;

  const [name, setName] = useState("");
  const [category, setCategory] = useState<InventoryCategory>("fridge");
  const [quantityMode, setQuantityMode] =
    useState<InventoryQuantityMode>("count");
  const [quantity, setQuantity] = useState("1");
  const [unitLabel, setUnitLabel] = useState("個");
  const [stockLevel, setStockLevel] = useState<StockLevel>("full");
  const [purchasedOn, setPurchasedOn] = useState(today);
  const [expiryDays, setExpiryDays] = useState<string>("5");
  const [expiresOn, setExpiresOn] = useState<string>(addDaysToDateStr(today, 5));
  const [memo, setMemo] = useState("");
  const [matchedDictName, setMatchedDictName] = useState<string | null>(null);

  // 家計簿同時登録オプション（新規登録時のみ）
  const [alsoRecordExpense, setAlsoRecordExpense] = useState(false);
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseScope, setExpenseScope] = useState<TransactionScope>("shared");
  const [expensePayerId, setExpensePayerId] = useState(myProfile.id);
  const [expensePayerRatio, setExpensePayerRatio] = useState("50");
  const [expenseAccountId, setExpenseAccountId] = useState("");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // モーダルを開いたときに未取得の辞書・口座だけ遅延取得（初期ページ表示を軽く保つ）
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    async function lazyLoad() {
      const supabase = createClient();
      const tasks: Promise<void>[] = [];
      if (!externalDictionaries && loadedDictionaries.length === 0) {
        tasks.push(
          Promise.resolve(
            supabase
              .from("item_dictionary")
              .select(
                "id, name, normalized_name, category, quantity_mode, default_quantity, unit_label, default_expiry_days, freezer_expiry_days, is_favorite, purchase_count, created_at, updated_at"
              )
              .order("purchase_count", { ascending: false })
              .limit(100)
          ).then(({ data }) => {
            if (!cancelled && data) {
              setLoadedDictionaries(data as ItemDictionary[]);
            }
          })
        );
      }
      if (!externalAccounts && loadedAccounts.length === 0) {
        tasks.push(
          Promise.resolve(
            supabase
              .from("accounts")
              .select(
                "id, user_id, name, account_type, initial_balance, sort_order, is_archived, created_at, updated_at"
              )
              .eq("user_id", myProfile.id)
              .eq("is_archived", false)
              .order("sort_order", { ascending: true })
          ).then(({ data }) => {
            if (!cancelled && data) {
              setLoadedAccounts(data as Account[]);
            }
          })
        );
      }
      if (tasks.length > 0) {
        await Promise.all(tasks);
      }
    }
    void lazyLoad();
    return () => {
      cancelled = true;
    };
  }, [
    open,
    externalDictionaries,
    externalAccounts,
    loadedDictionaries.length,
    loadedAccounts.length,
    myProfile.id,
  ]);

  function applyDictionary(dict: ItemDictionary, basePurchasedOn: string) {
    setCategory(dict.category);
    setQuantityMode(dict.quantity_mode);
    if (dict.quantity_mode === "level") {
      setStockLevel("full");
    } else {
      setQuantity(
        String(
          dict.default_quantity ?? (dict.quantity_mode === "gram" ? 300 : 1)
        )
      );
      setUnitLabel(
        dict.quantity_mode === "gram" ? "g" : dict.unit_label || "個"
      );
    }
    if (dict.default_expiry_days !== null) {
      setExpiryDays(String(dict.default_expiry_days));
      setExpiresOn(addDaysToDateStr(basePurchasedOn, dict.default_expiry_days));
    } else {
      setExpiryDays("");
      setExpiresOn("");
    }
    setMatchedDictName(dict.name);
  }

  useEffect(() => {
    if (!open) return;
    setError(null);
    setMatchedDictName(null);
    setAlsoRecordExpense(false);
    setExpenseAmount("");
    setExpenseScope("shared");
    setExpensePayerId(myProfile.id);
    setExpensePayerRatio("50");
    setExpenseAccountId("");

    if (editingItem) {
      setName(editingItem.name);
      setCategory(editingItem.category);
      setQuantityMode(editingItem.quantity_mode);
      setQuantity(String(editingItem.quantity ?? 1));
      setUnitLabel(
        editingItem.quantity_mode === "gram"
          ? "g"
          : editingItem.unit_label || "個"
      );
      setStockLevel(editingItem.stock_level ?? "full");
      setPurchasedOn(editingItem.purchased_on);
      setExpiresOn(editingItem.expires_on ?? "");
      if (editingItem.expires_on) {
        const diff = diffDaysBetween(
          editingItem.purchased_on,
          editingItem.expires_on
        );
        setExpiryDays(diff >= 0 ? String(diff) : "");
      } else {
        setExpiryDays("");
      }
      setMemo(editingItem.memo ?? "");
      return;
    }

    const baseDate = getTodayJst();
    setPurchasedOn(baseDate);

    if (prefill) {
      setName(prefill.name);
      setMemo(prefill.memo ?? "");
      const matched = dictionaries.find(
        (d) => d.normalized_name === prefill.name.trim().toLowerCase()
      );
      if (matched) {
        applyDictionary(matched, baseDate);
        if (prefill.quantity && matched.quantity_mode !== "level") {
          setQuantity(String(prefill.quantity));
        }
        if (prefill.unitLabel && matched.quantity_mode === "count") {
          setUnitLabel(prefill.unitLabel);
        }
      } else {
        const isGram = prefill.unitLabel?.trim().toLowerCase() === "g";
        setCategory("fridge");
        setQuantityMode(isGram ? "gram" : "count");
        setQuantity(String(prefill.quantity ?? (isGram ? 300 : 1)));
        setUnitLabel(isGram ? "g" : prefill.unitLabel || "個");
        setStockLevel("full");
        setExpiryDays("5");
        setExpiresOn(addDaysToDateStr(baseDate, 5));
      }
      return;
    }

    setName("");
    setCategory("fridge");
    setQuantityMode("count");
    setQuantity("1");
    setUnitLabel("個");
    setStockLevel("full");
    setExpiryDays("5");
    setExpiresOn(addDaysToDateStr(baseDate, 5));
    setMemo("");
  }, [open, editingItem, prefill, dictionaries, myProfile.id]);

  if (!open) return null;

  function handleNameChange(value: string) {
    setName(value);
    if (!editingItem) {
      const normalized = value.trim().toLowerCase();
      const matched = dictionaries.find((d) => d.normalized_name === normalized);
      if (matched) {
        applyDictionary(matched, purchasedOn);
      } else {
        setMatchedDictName(null);
      }
    }
  }

  function handleCategoryChange(nextCat: InventoryCategory) {
    setCategory(nextCat);
    if (!editingItem && !matchedDictName) {
      const preset = INVENTORY_CATEGORIES.find((c) => c.value === nextCat);
      if (preset) {
        if (preset.defaultExpiryDays !== null) {
          setExpiryDays(String(preset.defaultExpiryDays));
          setExpiresOn(addDaysToDateStr(purchasedOn, preset.defaultExpiryDays));
        } else {
          setExpiryDays("");
          setExpiresOn("");
        }
      }
      if (nextCat === "seasoning") {
        setQuantityMode("level");
        setStockLevel("full");
      }
    }
  }

  function handlePurchasedOnChange(nextDate: string) {
    setPurchasedOn(nextDate);
    if (nextDate && expiryDays !== "") {
      const days = Number(expiryDays);
      if (Number.isInteger(days) && days >= 0) {
        setExpiresOn(addDaysToDateStr(nextDate, days));
      }
    }
  }

  function handleExpiryDaysChange(nextDaysStr: string) {
    setExpiryDays(nextDaysStr);
    if (nextDaysStr === "") {
      setExpiresOn("");
      return;
    }
    const days = Number(nextDaysStr);
    if (Number.isInteger(days) && days >= 0 && purchasedOn) {
      setExpiresOn(addDaysToDateStr(purchasedOn, days));
    }
  }

  function handleExpiresOnChange(nextExpires: string) {
    setExpiresOn(nextExpires);
    if (!nextExpires) {
      setExpiryDays("");
      return;
    }
    if (purchasedOn) {
      const diff = diffDaysBetween(purchasedOn, nextExpires);
      setExpiryDays(diff >= 0 ? String(diff) : "");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("品名を入力してください。");
      return;
    }

    const parsedQty = quantityMode === "level" ? null : Number(quantity);
    if (
      quantityMode !== "level" &&
      (parsedQty === null || !Number.isFinite(parsedQty) || parsedQty < 0)
    ) {
      setError("数量は 0 以上の数値を入力してください。");
      return;
    }

    const parsedExpenseAmount = alsoRecordExpense
      ? Math.round(Number(expenseAmount))
      : 0;
    if (
      !editingItem &&
      alsoRecordExpense &&
      (!Number.isFinite(parsedExpenseAmount) || parsedExpenseAmount <= 0)
    ) {
      setError("家計簿に記録する金額は 1 円以上の整数を入力してください。");
      return;
    }

    const resolvedUnit =
      quantityMode === "gram" ? "g" : unitLabel.trim() || "個";
    const computedExpiryDays =
      expiresOn && purchasedOn
        ? Math.max(0, diffDaysBetween(purchasedOn, expiresOn))
        : null;

    setSaving(true);
    setError(null);
    try {
      const supabase = createClient();

      const syncedDict = await upsertItemDictionaryFromForm(supabase, {
        name: trimmedName,
        category,
        quantityMode,
        defaultQuantity:
          parsedQty !== null && parsedQty > 0 ? parsedQty : null,
        unitLabel: resolvedUnit,
        defaultExpiryDays: computedExpiryDays,
        incrementPurchaseCount: !editingItem,
      });

      if (editingItem) {
        const beforeSnap = toInventorySnapshot(editingItem);
        const { data: updatedData, error: updateError } = await supabase
          .from("inventory_items")
          .update({
            dictionary_id: syncedDict?.id ?? editingItem.dictionary_id,
            name: trimmedName,
            category,
            quantity_mode: quantityMode,
            quantity: quantityMode === "level" ? null : parsedQty,
            unit_label: resolvedUnit,
            stock_level: quantityMode === "level" ? stockLevel : null,
            purchased_on: purchasedOn,
            expires_on: expiresOn || null,
            is_frozen: category === "freezer",
            memo: memo.trim(),
            updated_by: myProfile.id,
          })
          .eq("id", editingItem.id)
          .select("*")
          .single();

        if (updateError || !updatedData) {
          setError("在庫の更新に失敗しました。");
          setSaving(false);
          return;
        }

        const updatedItem = updatedData as InventoryItem;
        const { data: logData } = await supabase
          .from("inventory_logs")
          .insert({
            inventory_item_id: updatedItem.id,
            item_name: updatedItem.name,
            action_type: "update",
            summary: `「${updatedItem.name}」の内容を編集しました`,
            before_snapshot: beforeSnap,
            after_snapshot: toInventorySnapshot(updatedItem),
            actor_id: myProfile.id,
          })
          .select("*")
          .single();

        onSaved({
          item: updatedItem,
          mode: "updated",
          dictionary: syncedDict,
          log: (logData as InventoryLog | null) ?? null,
        });
        onClose();
      } else {
        const { data: createdData, error: insertError } = await supabase
          .from("inventory_items")
          .insert({
            dictionary_id: syncedDict?.id ?? null,
            name: trimmedName,
            category,
            quantity_mode: quantityMode,
            quantity: quantityMode === "level" ? null : parsedQty,
            unit_label: resolvedUnit,
            stock_level: quantityMode === "level" ? stockLevel : null,
            purchased_on: purchasedOn,
            expires_on: expiresOn || null,
            is_frozen: category === "freezer",
            memo: memo.trim(),
            updated_by: myProfile.id,
          })
          .select("*")
          .single();

        if (insertError || !createdData) {
          setError("在庫の登録に失敗しました。");
          setSaving(false);
          return;
        }

        const createdItem = createdData as InventoryItem;

        // 購入履歴・操作履歴・（任意で）家計簿支出を並列登録
        const effectivePayerId =
          expenseScope === "personal" ? myProfile.id : expensePayerId;
        const parsedRatio = Math.min(
          100,
          Math.max(0, Math.round(Number(expensePayerRatio) || 50))
        );
        const budgetCategory = category === "daily" ? "日用品" : "食費";

        const [historyRes, logRes, txRes] = await Promise.all([
          supabase
            .from("purchase_histories")
            .insert({
              inventory_item_id: createdItem.id,
              dictionary_id: syncedDict?.id ?? null,
              item_name: createdItem.name,
              category: createdItem.category,
              quantity_mode: createdItem.quantity_mode,
              quantity: createdItem.quantity,
              unit_label: createdItem.unit_label,
              purchased_on: createdItem.purchased_on,
              purchased_by: myProfile.id,
              memo: createdItem.memo,
            })
            .select("*")
            .single(),
          supabase
            .from("inventory_logs")
            .insert({
              inventory_item_id: createdItem.id,
              item_name: createdItem.name,
              action_type: "create",
              summary: `「${createdItem.name}」を在庫に登録しました`,
              before_snapshot: null,
              after_snapshot: toInventorySnapshot(createdItem),
              actor_id: myProfile.id,
            })
            .select("*")
            .single(),
          alsoRecordExpense
            ? supabase
                .from("transactions")
                .insert({
                  user_id: effectivePayerId,
                  scope: expenseScope,
                  type: "expense",
                  transaction_date: purchasedOn,
                  amount: parsedExpenseAmount,
                  title: trimmedName,
                  category: budgetCategory,
                  payer_ratio: expenseScope === "shared" ? parsedRatio : 100,
                  memo: memo.trim(),
                })
                .select("id")
                .single()
            : Promise.resolve({ data: null, error: null }),
        ]);

        let expenseRecorded = false;
        if (alsoRecordExpense && txRes.data && !txRes.error) {
          expenseRecorded = true;
          // 自分が払った人の場合のみ個人口座を紐付け
          if (effectivePayerId === myProfile.id && expenseAccountId) {
            await supabase.from("transaction_account_links").upsert(
              {
                transaction_id: (txRes.data as { id: string }).id,
                user_id: myProfile.id,
                account_id: expenseAccountId,
              },
              { onConflict: "transaction_id,user_id" }
            );
          }
        }

        onSaved({
          item: createdItem,
          mode: "created",
          dictionary: syncedDict,
          history: (historyRes.data as PurchaseHistory | null) ?? null,
          log: (logRes.data as InventoryLog | null) ?? null,
          expenseRecorded,
        });
        onClose();
      }
    } catch {
      setError("通信エラーが発生しました。");
    } finally {
      setSaving(false);
    }
  }

  const canSelectAccount =
    expenseScope === "personal" || expensePayerId === myProfile.id;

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
            {editingItem ? "在庫を編集" : "在庫を登録"}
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
          <div>
            <label className="block text-xs font-medium text-slate-600">
              品名 <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              maxLength={100}
              placeholder="例: 豚バラ肉、たまご、醤油、トイレットペーパー"
              required
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            />
            {matchedDictName && (
              <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-teal-700">
                <BookOpen className="h-3.5 w-3.5" />
                品名辞書「{matchedDictName}」の設定を自動反映しました
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600">
              カテゴリ
            </label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {INVENTORY_CATEGORIES.map((cat) => (
                <button
                  key={cat.value}
                  type="button"
                  onClick={() => handleCategoryChange(cat.value)}
                  className={`min-h-[38px] rounded-xl border px-3 text-xs font-semibold transition ${
                    category === cat.value
                      ? "border-teal-600 bg-teal-50 text-teal-800"
                      : "border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600">
              残量の管理方法
            </label>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {(
                [
                  { value: "gram", label: "グラム (g)", desc: "肉類など" },
                  { value: "count", label: "個数", desc: "野菜・卵・日用品" },
                  { value: "level", label: "3択", desc: "調味料・洗剤等" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setQuantityMode(opt.value);
                    if (opt.value === "gram") {
                      setUnitLabel("g");
                      if (quantity === "1") setQuantity("300");
                    } else if (opt.value === "count") {
                      if (unitLabel === "g") setUnitLabel("個");
                    }
                  }}
                  className={`flex min-h-[50px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-center transition ${
                    quantityMode === opt.value
                      ? "border-teal-600 bg-teal-50 text-teal-800"
                      : "border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  <span className="text-xs font-bold">{opt.label}</span>
                  <span className="text-[10px] opacity-75">{opt.desc}</span>
                </button>
              ))}
            </div>
          </div>

          {quantityMode === "level" ? (
            <div>
              <label className="block text-xs font-medium text-slate-600">
                現在の残量
              </label>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {(["full", "low", "empty"] as StockLevel[]).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setStockLevel(lvl)}
                    className={`min-h-[44px] rounded-xl border text-sm font-bold ${
                      stockLevel === lvl
                        ? lvl === "full"
                          ? "border-teal-600 bg-teal-600 text-white"
                          : lvl === "low"
                            ? "border-amber-500 bg-amber-500 text-white"
                            : "border-rose-500 bg-rose-600 text-white"
                        : "border-slate-200 bg-white text-slate-700"
                    }`}
                  >
                    {STOCK_LEVEL_LABELS[lvl]}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600">
                  残量（{quantityMode === "gram" ? "g" : "0.5刻み可"}）
                </label>
                <input
                  type="number"
                  step={quantityMode === "gram" ? "10" : "0.5"}
                  min="0"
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
                  value={quantityMode === "gram" ? "g" : unitLabel}
                  disabled={quantityMode === "gram"}
                  onChange={(e) => setUnitLabel(e.target.value)}
                  maxLength={10}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100 focus:border-teal-600 focus:outline-none"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600">
                購入日
              </label>
              <input
                type="date"
                value={purchasedOn}
                onChange={(e) => handlePurchasedOnChange(e.target.value)}
                required
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                期限目安（日数）
              </label>
              <input
                type="number"
                min="0"
                max="1000"
                value={expiryDays}
                onChange={(e) => handleExpiryDaysChange(e.target.value)}
                placeholder="例: 5（不要なら空）"
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="block text-xs font-medium text-slate-600">
                賞味期限（任意・変更内容は品名辞書へ反映）
              </label>
              {expiresOn && (
                <button
                  type="button"
                  onClick={() => handleExpiresOnChange("")}
                  className="text-[11px] text-slate-400 hover:text-slate-600"
                >
                  クリア
                </button>
              )}
            </div>
            <input
              type="date"
              value={expiresOn}
              onChange={(e) => handleExpiresOnChange(e.target.value)}
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600">
              メモ（任意）
            </label>
            <input
              type="text"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              maxLength={120}
              placeholder="例: 開封済み、業務スーパーで購入"
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          {/* 任意: 家計簿にも支出を登録する（新規登録時） */}
          {!editingItem && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
              <label className="flex cursor-pointer items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <Wallet className="h-4 w-4 text-teal-700" />
                  家計簿にも支出を登録する（任意）
                </span>
                <input
                  type="checkbox"
                  checked={alsoRecordExpense}
                  onChange={(e) => setAlsoRecordExpense(e.target.checked)}
                  className="h-5 w-5 accent-teal-700"
                />
              </label>

              {alsoRecordExpense && (
                <div className="mt-3 space-y-3 border-t border-slate-200/80 pt-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600">
                      金額（円） <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={expenseAmount}
                      onChange={(e) => setExpenseAmount(e.target.value)}
                      placeholder="例: 398"
                      required={alsoRecordExpense}
                      className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-teal-600 focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setExpenseScope("shared")}
                      className={`min-h-[38px] rounded-xl border text-xs font-semibold ${
                        expenseScope === "shared"
                          ? "border-teal-600 bg-teal-50 text-teal-800"
                          : "border-slate-200 bg-white text-slate-600"
                      }`}
                    >
                      共有費
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExpenseScope("personal");
                        setExpensePayerId(myProfile.id);
                      }}
                      className={`min-h-[38px] rounded-xl border text-xs font-semibold ${
                        expenseScope === "personal"
                          ? "border-slate-700 bg-slate-800 text-white"
                          : "border-slate-200 bg-white text-slate-600"
                      }`}
                    >
                      個人費（自分のみ）
                    </button>
                  </div>

                  {expenseScope === "shared" && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600">
                          払った人
                        </label>
                        <select
                          value={expensePayerId}
                          onChange={(e) => {
                            setExpensePayerId(e.target.value);
                            if (e.target.value !== myProfile.id) {
                              setExpenseAccountId("");
                            }
                          }}
                          className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium"
                        >
                          <option value={myProfile.id}>
                            {myProfile.display_name}（自分）
                          </option>
                          {partnerProfile && (
                            <option value={partnerProfile.id}>
                              {partnerProfile.display_name}
                            </option>
                          )}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600">
                          払った人の負担割合 (%)
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          value={expensePayerRatio}
                          onChange={(e) => setExpensePayerRatio(e.target.value)}
                          className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium"
                        />
                      </div>
                    </div>
                  )}

                  {canSelectAccount && myAccounts.length > 0 && (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600">
                        自分の口座（残高に反映・相手非公開）
                      </label>
                      <select
                        value={expenseAccountId}
                        onChange={(e) => setExpenseAccountId(e.target.value)}
                        className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium"
                      >
                        <option value="">口座に紐付けない</option>
                        {myAccounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {acc.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="min-h-[48px] w-full rounded-2xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition active:scale-[0.99] hover:bg-teal-800 disabled:opacity-60"
          >
            {saving
              ? "保存中..."
              : editingItem
                ? "変更を保存（辞書にも反映）"
                : alsoRecordExpense
                  ? "在庫と支出をまとめて登録"
                  : "在庫を登録する"}
          </button>
        </form>
      </div>
    </div>
  );
}
