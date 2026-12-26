import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { loadPersonalBalanceData } from "@/lib/budget-server";
import {
  addDaysToDateStr,
  calculateNextDueDate,
  formatMonthDayDow,
  formatReturnPlanSummary,
  formatTimeShort,
  getTodayJst,
} from "@/lib/date";
import {
  CATEGORY_LABELS,
  DEFAULT_FREEZER_EXPIRY_DAYS,
  formatInventoryQuantity,
  INVENTORY_CATEGORIES,
  STOCK_LEVEL_LABELS,
  toInventorySnapshot,
  upsertItemDictionaryFromForm,
} from "@/lib/inventory";
import type { McpOwnerContext } from "@/lib/mcp/auth";
import {
  buildMcpErrorToolResult,
  buildMcpJsonToolResult,
  isValidDateStr,
  isValidTimeStr,
} from "@/lib/mcp/helpers";
import {
  anonymizeActor,
  anonymizeAssignee,
  anonymizeRecipient,
} from "@/lib/mcp/privacy";
import { notifyPartnerFromMcpIfEnabled } from "@/lib/push/notify-partner";
import type {
  Account,
  BoardPost,
  CalendarEvent,
  Chore,
  ChoreCategory,
  InventoryItem,
  ItemDictionary,
  ReturnPlan,
  ShoppingItem,
  Transaction,
} from "@/lib/types";

const UUID_SCHEMA = z.string().uuid("UUID 形式で指定してください");

const DATE_SCHEMA = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "日付は YYYY-MM-DD 形式で指定してください")
  .refine(isValidDateStr, "存在しない日付です");

const TIME_SCHEMA = z
  .string()
  .regex(/^\d{2}:\d{2}$/, "時刻は HH:MM 形式で指定してください")
  .refine(isValidTimeStr, "存在しない時刻です");

export function registerWriteTools(
  server: McpServer,
  ctx: McpOwnerContext
): void {
  const { admin, me, partner } = ctx;

  // 1. upsert_my_return_plan
  server.registerTool(
    "upsert_my_return_plan",
    {
      title: "自分の帰宅・在宅予定の登録/更新",
      description:
        "自分の帰宅時刻・在宅・夕食不要・未定を登録または更新します（今日・明日・未来日対応）。status='time' のときのみ return_time (HH:MM) が必須で、'home'/'no_dinner'/'undecided' では return_time は自動的に null になります。",
      inputSchema: {
        plan_date: DATE_SCHEMA.optional().describe(
          "対象日（YYYY-MM-DD、省略時は今日 JST）"
        ),
        status: z
          .enum(["time", "home", "no_dinner", "undecided"])
          .describe("予定種別（time / home / no_dinner / undecided）"),
        return_time: TIME_SCHEMA.nullable()
          .optional()
          .describe("帰宅時刻（HH:MM、status='time' のとき必須）"),
        needs_dinner: z
          .boolean()
          .nullable()
          .optional()
          .describe(
            "夕食の要否（status='no_dinner' は false 固定、'time'/'home' 省略時は true）"
          ),
        note: z
          .string()
          .max(80)
          .optional()
          .default("")
          .describe("ひとことメモ（最大80文字）"),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ plan_date, status, return_time, needs_dinner, note }) => {
      const todayStr = getTodayJst();
      const targetDate = plan_date ?? todayStr;

      if (status === "time" && !return_time) {
        return buildMcpErrorToolResult(
          "status='time' のときは return_time（HH:MM）を指定してください。"
        );
      }

      // ReturnPlanSheet と完全一致する正規化ルール
      const normalizedReturnTime = status === "time" ? (return_time ?? null) : null;
      const normalizedNeedsDinner =
        status === "no_dinner"
          ? false
          : status === "undecided"
            ? (needs_dinner ?? null)
            : (needs_dinner ?? true);
      const trimmedNote = note.trim();

      const { data, error } = await admin
        .from("return_plans")
        .upsert(
          {
            user_id: me.id,
            plan_date: targetDate,
            status,
            return_time: normalizedReturnTime,
            needs_dinner: normalizedNeedsDinner,
            note: trimmedNote,
            updated_by: me.id,
          },
          { onConflict: "user_id,plan_date" }
        )
        .select("*")
        .single();

      if (error || !data) {
        return buildMcpErrorToolResult("帰宅予定の保存に失敗しました。");
      }

      const saved = data as ReturnPlan;
      const summary = formatReturnPlanSummary(saved);
      const tomorrowStr = addDaysToDateStr(todayStr, 1);
      const datePrefix =
        targetDate === todayStr
          ? `今日 ${formatMonthDayDow(targetDate)}`
          : targetDate === tomorrowStr
            ? `明日 ${formatMonthDayDow(targetDate)}`
            : formatMonthDayDow(targetDate);

      const notifyBody =
        saved.status === "home"
          ? `${datePrefix} の予定を「在宅${
              summary.dinnerLabel ? `（${summary.dinnerLabel}）` : ""
            }」に変更しました${saved.note ? `「${saved.note}」` : ""}`
          : `${datePrefix}: ${[
              summary.primary,
              summary.dinnerLabel ? `(${summary.dinnerLabel})` : "",
              saved.note ? `「${saved.note}」` : "",
            ]
              .filter(Boolean)
              .join(" ")}`;

      await notifyPartnerFromMcpIfEnabled({
        senderDisplayName: me.display_name,
        partnerId: partner?.id ?? null,
        event: "return_change",
        summary: notifyBody,
        url: targetDate === todayStr ? "/" : "/calendar",
      });

      return buildMcpJsonToolResult(ctx, {
        saved: true,
        plan: {
          plan_date: saved.plan_date,
          status: saved.status,
          return_time: formatTimeShort(saved.return_time) || null,
          needs_dinner: saved.needs_dinner,
          summary_label: summary.primary,
          dinner_label: summary.dinnerLabel,
          note: saved.note,
        },
      });
    }
  );

  // 2. add_shopping_item
  server.registerTool(
    "add_shopping_item",
    {
      title: "買い物リスト追加",
      description:
        "買い物リストへ品目を追加します。同一品名（未購入・同一区分）が既にある場合は数量を加算してまとめます。",
      inputSchema: {
        name: z
          .string()
          .trim()
          .min(1, "品名を入力してください")
          .max(100, "品名は100文字以内で入力してください"),
        quantity: z
          .number()
          .positive("数量は0より大きい数値で指定してください")
          .max(9999)
          .optional()
          .default(1),
        unit: z.string().trim().max(20).optional().default("個"),
        scope: z.enum(["shared", "personal"]).optional().default("shared"),
        assignee: z
          .enum(["any", "me", "partner"])
          .optional()
          .default("any")
          .describe("担当（personal の場合は自動で me になります）"),
        priority: z.enum(["high", "normal", "low"]).optional().default("normal"),
        note: z.string().max(200).optional().default(""),
      },
      annotations: { destructiveHint: false },
    },
    async ({ name, quantity, unit, scope, assignee, priority, note }) => {
      let assigneeId: string | null = null;
      if (scope === "personal") {
        assigneeId = me.id;
      } else if (assignee === "me") {
        assigneeId = me.id;
      } else if (assignee === "partner") {
        if (!partner) {
          return buildMcpErrorToolResult(
            "パートナーが未登録のため担当に指定できません。"
          );
        }
        assigneeId = partner.id;
      }

      const normalized = name.toLowerCase();
      let dupQuery = admin
        .from("shopping_items")
        .select("*")
        .eq("normalized_name", normalized)
        .eq("scope", scope)
        .eq("is_purchased", false);
      if (scope === "personal") {
        dupQuery = dupQuery.eq("user_id", me.id);
      }

      const { data: existingRows, error: dupError } = await dupQuery.limit(1);
      if (dupError) {
        return buildMcpErrorToolResult("買い物リストの確認に失敗しました。");
      }

      const existing = ((existingRows ?? []) as ShoppingItem[])[0] ?? null;
      const trimmedNote = note.trim();
      const safeUnit = unit || "個";

      let savedItem: ShoppingItem;
      let action: "created" | "merged";

      if (existing) {
        const nextQty = Math.round((Number(existing.quantity) + quantity) * 100) / 100;
        const { data: updated, error: updateError } = await admin
          .from("shopping_items")
          .update({
            quantity: nextQty,
            priority: priority !== "normal" ? priority : existing.priority,
            note: trimmedNote || existing.note,
          })
          .eq("id", existing.id)
          .select("*")
          .single();

        if (updateError || !updated) {
          return buildMcpErrorToolResult("買い物リストの更新に失敗しました。");
        }
        savedItem = updated as ShoppingItem;
        action = "merged";
      } else {
        const { data: inserted, error: insertError } = await admin
          .from("shopping_items")
          .insert({
            name,
            quantity,
            unit: safeUnit,
            assignee_id: assigneeId,
            priority,
            scope,
            user_id: me.id,
            note: trimmedNote,
          })
          .select("*")
          .single();

        if (insertError || !inserted) {
          return buildMcpErrorToolResult("買い物リストへの追加に失敗しました。");
        }
        savedItem = inserted as ShoppingItem;
        action = "created";
      }

      if (scope === "shared") {
        await notifyPartnerFromMcpIfEnabled({
          senderDisplayName: me.display_name,
          partnerId: partner?.id ?? null,
          event: "shopping_added",
          summary: `「${savedItem.name}」(${savedItem.quantity}${savedItem.unit}) を買い物リストに${
            action === "merged" ? "追加（数量加算）" : "追加"
          }しました`,
          url: "/shopping",
        });
      }

      return buildMcpJsonToolResult(ctx, {
        action,
        item: {
          id: savedItem.id,
          name: savedItem.name,
          quantity: savedItem.quantity,
          unit: savedItem.unit,
          scope: savedItem.scope,
          assignee: anonymizeAssignee(savedItem.assignee_id, me.id),
          priority: savedItem.priority,
          note: savedItem.note,
        },
      });
    }
  );

  // 3. check_shopping_item
  server.registerTool(
    "check_shopping_item",
    {
      title: "買い物チェック更新",
      description:
        "共有または自分個人の買い物アイテムの購入済みチェックを切り替えます。",
      inputSchema: {
        item_id: UUID_SCHEMA.describe("買い物アイテム ID"),
        is_purchased: z
          .boolean()
          .optional()
          .default(true)
          .describe("購入済みにするか（既定 true）"),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ item_id, is_purchased }) => {
      const { data: existing, error: fetchError } = await admin
        .from("shopping_items")
        .select("*")
        .eq("id", item_id)
        .maybeSingle();

      if (fetchError || !existing) {
        return buildMcpErrorToolResult("指定された買い物アイテムが見つかりません。");
      }

      const target = existing as ShoppingItem;
      if (target.scope === "personal" && target.user_id !== me.id) {
        return buildMcpErrorToolResult("指定された買い物アイテムが見つかりません。");
      }

      const nowIso = new Date().toISOString();
      const { data: updated, error: updateError } = await admin
        .from("shopping_items")
        .update({
          is_purchased,
          purchased_at: is_purchased ? nowIso : null,
          purchased_by: is_purchased ? me.id : null,
        })
        .eq("id", target.id)
        .select("*")
        .single();

      if (updateError || !updated) {
        return buildMcpErrorToolResult("購入チェックの更新に失敗しました。");
      }

      const saved = updated as ShoppingItem;
      return buildMcpJsonToolResult(ctx, {
        updated: true,
        item: {
          id: saved.id,
          name: saved.name,
          scope: saved.scope,
          is_purchased: saved.is_purchased,
          purchased_at: saved.purchased_at,
          purchased_by: anonymizeActor(saved.purchased_by, me.id),
        },
      });
    }
  );

  // 4. add_inventory_item
  server.registerTool(
    "add_inventory_item",
    {
      title: "在庫追加",
      description:
        "新しい在庫品目を登録し、品名辞書・購入履歴・操作履歴（取り消し用スナップショット含む）を同時に記録します。",
      inputSchema: {
        name: z
          .string()
          .trim()
          .min(1, "品名を入力してください")
          .max(100, "品名は100文字以内で入力してください"),
        category: z.enum(["fridge", "freezer", "pantry", "seasoning", "daily"]),
        quantity_mode: z.enum(["gram", "count", "level"]),
        quantity: z
          .number()
          .positive("数量は0より大きい数値で指定してください")
          .max(100000)
          .optional()
          .describe("gram または count のとき必須"),
        unit_label: z.string().trim().max(20).optional().default(""),
        stock_level: z
          .enum(["full", "low", "empty"])
          .optional()
          .default("full")
          .describe("quantity_mode='level' のとき使用（既定 full）"),
        purchased_on: DATE_SCHEMA.optional().describe(
          "購入日（YYYY-MM-DD、省略時は今日 JST）"
        ),
        expires_on: DATE_SCHEMA.nullable()
          .optional()
          .describe("賞味期限（YYYY-MM-DD または null。省略時は辞書/カテゴリ目安を自動加算）"),
        memo: z.string().max(200).optional().default(""),
      },
      annotations: { destructiveHint: false },
    },
    async ({
      name,
      category,
      quantity_mode,
      quantity,
      unit_label,
      stock_level,
      purchased_on,
      expires_on,
      memo,
    }) => {
      if (quantity_mode !== "level" && quantity === undefined) {
        return buildMcpErrorToolResult(
          "quantity_mode が 'gram' または 'count' のときは quantity を指定してください。"
        );
      }

      const purchasedOn = purchased_on ?? getTodayJst();
      const normalized = name.toLowerCase();

      const { data: dictRow } = await admin
        .from("item_dictionary")
        .select("*")
        .eq("normalized_name", normalized)
        .maybeSingle();
      const existingDict = (dictRow as ItemDictionary | null) ?? null;

      let resolvedExpiresOn: string | null;
      let expiryDaysForDict: number | null =
        existingDict?.default_expiry_days ?? null;

      if (expires_on !== undefined) {
        resolvedExpiresOn = expires_on;
        if (expires_on) {
          const diff = Math.max(
            0,
            Math.round(
              (Date.parse(`${expires_on}T00:00:00Z`) -
                Date.parse(`${purchasedOn}T00:00:00Z`)) /
                (1000 * 60 * 60 * 24)
            )
          );
          expiryDaysForDict = diff;
        }
      } else {
        const catDefault =
          INVENTORY_CATEGORIES.find((c) => c.value === category)
            ?.defaultExpiryDays ?? null;
        const daysToAdd =
          category === "freezer"
            ? (existingDict?.freezer_expiry_days ?? DEFAULT_FREEZER_EXPIRY_DAYS)
            : (existingDict?.default_expiry_days ?? catDefault);
        resolvedExpiresOn =
          daysToAdd !== null ? addDaysToDateStr(purchasedOn, daysToAdd) : null;
        expiryDaysForDict = daysToAdd;
      }

      const safeUnit =
        quantity_mode === "gram"
          ? "g"
          : unit_label || existingDict?.unit_label || "個";
      const safeQuantity = quantity_mode === "level" ? null : (quantity ?? 1);
      const safeStockLevel = quantity_mode === "level" ? stock_level : null;

      const dictionary = await upsertItemDictionaryFromForm(admin, {
        name,
        category,
        quantityMode: quantity_mode,
        defaultQuantity: safeQuantity,
        unitLabel: safeUnit,
        defaultExpiryDays: expiryDaysForDict,
        incrementPurchaseCount: true,
      });

      const { data: inserted, error: insertError } = await admin
        .from("inventory_items")
        .insert({
          dictionary_id: dictionary?.id ?? null,
          name,
          category,
          quantity_mode,
          quantity: safeQuantity,
          unit_label: safeUnit,
          stock_level: safeStockLevel,
          purchased_on: purchasedOn,
          expires_on: resolvedExpiresOn,
          is_frozen: category === "freezer",
          memo: memo.trim(),
          updated_by: me.id,
        })
        .select("*")
        .single();

      if (insertError || !inserted) {
        return buildMcpErrorToolResult("在庫の登録に失敗しました。");
      }

      const saved = inserted as InventoryItem;
      const qtyDisplay = formatInventoryQuantity(saved);

      await Promise.all([
        admin.from("purchase_histories").insert({
          inventory_item_id: saved.id,
          dictionary_id: saved.dictionary_id,
          item_name: saved.name,
          category: saved.category,
          quantity_mode: saved.quantity_mode,
          quantity: saved.quantity,
          unit_label: saved.unit_label,
          purchased_on: saved.purchased_on,
          purchased_by: me.id,
          memo: saved.memo,
        }),
        admin.from("inventory_logs").insert({
          inventory_item_id: saved.id,
          item_name: saved.name,
          action_type: "create",
          summary: `「${saved.name}」（${qtyDisplay}）を登録しました`,
          before_snapshot: null,
          after_snapshot: toInventorySnapshot(saved),
          actor_id: me.id,
        }),
      ]);

      return buildMcpJsonToolResult(ctx, {
        created: true,
        item: {
          id: saved.id,
          name: saved.name,
          category: saved.category,
          category_label: CATEGORY_LABELS[saved.category],
          quantity_display: qtyDisplay,
          purchased_on: saved.purchased_on,
          expires_on: saved.expires_on,
          is_frozen: saved.is_frozen,
          memo: saved.memo,
        },
      });
    }
  );

  // 5. consume_inventory_item
  server.registerTool(
    "consume_inventory_item",
    {
      title: "在庫残量の減算・更新",
      description:
        "在庫の残量を減算（gram/count）または3択更新（level）します。操作履歴も記録されるためアプリ側から取り消し可能です。",
      inputSchema: {
        item_id: UUID_SCHEMA.describe("在庫アイテム ID"),
        consume_amount: z
          .number()
          .positive("減算量は0より大きい数値で指定してください")
          .max(100000)
          .optional()
          .describe("gram または count モードのときの減算量"),
        new_stock_level: z
          .enum(["full", "low", "empty"])
          .optional()
          .describe("level モードのときの新しい残量区分（full/low/empty）"),
        memo: z.string().max(200).optional().describe("メモを更新する場合に指定"),
      },
      annotations: { destructiveHint: false },
    },
    async ({ item_id, consume_amount, new_stock_level, memo }) => {
      const { data: existing, error: fetchError } = await admin
        .from("inventory_items")
        .select("*")
        .eq("id", item_id)
        .maybeSingle();

      if (fetchError || !existing) {
        return buildMcpErrorToolResult("指定された在庫が見つかりません。");
      }

      const item = existing as InventoryItem;
      const beforeSnapshot = toInventorySnapshot(item);
      const beforeDisplay = formatInventoryQuantity(item);

      let nextQuantity = item.quantity;
      let nextStockLevel = item.stock_level;

      if (item.quantity_mode === "level") {
        if (!new_stock_level) {
          return buildMcpErrorToolResult(
            "この品目は3択管理（level）のため new_stock_level（full/low/empty）を指定してください。"
          );
        }
        nextStockLevel = new_stock_level;
      } else {
        if (consume_amount === undefined) {
          return buildMcpErrorToolResult(
            `この品目は数値管理（${item.quantity_mode}）のため consume_amount を指定してください。`
          );
        }
        const current = Number(item.quantity ?? 0);
        nextQuantity = Math.max(
          0,
          Math.round((current - consume_amount) * 100) / 100
        );
      }

      const updatePayload: Record<string, unknown> = {
        quantity: nextQuantity,
        stock_level: nextStockLevel,
        updated_by: me.id,
      };
      if (memo !== undefined) {
        updatePayload.memo = memo.trim();
      }

      const { data: updated, error: updateError } = await admin
        .from("inventory_items")
        .update(updatePayload)
        .eq("id", item.id)
        .select("*")
        .single();

      if (updateError || !updated) {
        return buildMcpErrorToolResult("在庫の更新に失敗しました。");
      }

      const saved = updated as InventoryItem;
      const afterDisplay = formatInventoryQuantity(saved);
      const logSummary =
        saved.quantity_mode === "level"
          ? `「${saved.name}」の残量を「${STOCK_LEVEL_LABELS[saved.stock_level ?? "empty"]}」に変更しました`
          : `「${saved.name}」を ${beforeDisplay} → ${afterDisplay} に減算しました`;

      await admin.from("inventory_logs").insert({
        inventory_item_id: saved.id,
        item_name: saved.name,
        action_type: "consume",
        summary: logSummary,
        before_snapshot: beforeSnapshot,
        after_snapshot: toInventorySnapshot(saved),
        actor_id: me.id,
      });

      return buildMcpJsonToolResult(ctx, {
        updated: true,
        item: {
          id: saved.id,
          name: saved.name,
          before_quantity: beforeDisplay,
          after_quantity: afterDisplay,
          quantity: saved.quantity,
          stock_level: saved.stock_level,
        },
      });
    }
  );

  // 6. complete_chore
  server.registerTool(
    "complete_chore",
    {
      title: "家事タスクの完了記録",
      description:
        "未完了の家事タスクを完了にし、完了履歴を記録します。繰り返し設定がある場合は次回分を自動生成します。",
      inputSchema: {
        chore_id: UUID_SCHEMA.describe("家事タスク ID"),
      },
      annotations: { destructiveHint: false },
    },
    async ({ chore_id }) => {
      const { data: existing, error: fetchError } = await admin
        .from("chores")
        .select("*")
        .eq("id", chore_id)
        .maybeSingle();

      if (fetchError || !existing) {
        return buildMcpErrorToolResult("指定された家事タスクが見つかりません。");
      }

      const chore = existing as Chore;
      if (chore.status !== "open") {
        return buildMcpErrorToolResult("この家事タスクはすでに完了しています。");
      }

      let categoryName: string | null = null;
      if (chore.category_id) {
        const { data: catData } = await admin
          .from("chore_categories")
          .select("name")
          .eq("id", chore.category_id)
          .maybeSingle();
        categoryName = ((catData as Pick<ChoreCategory, "name"> | null)?.name) ?? null;
      }

      const nowIso = new Date().toISOString();
      const { error: completeError } = await admin
        .from("chores")
        .update({
          status: "completed",
          completed_at: nowIso,
          completed_by: me.id,
        })
        .eq("id", chore.id);

      if (completeError) {
        return buildMcpErrorToolResult("家事の完了処理に失敗しました。");
      }

      let nextChoreId: string | null = null;
      let nextDueDate: string | null = null;

      if (chore.recurrence_type !== "none") {
        nextDueDate = calculateNextDueDate(
          chore.due_date,
          chore.recurrence_type,
          chore.recurrence_interval
        );
        const { data: nextData } = await admin
          .from("chores")
          .insert({
            title: chore.title,
            category_id: chore.category_id,
            assignee_id: chore.assignee_id,
            due_date: nextDueDate,
            recurrence_type: chore.recurrence_type,
            recurrence_interval: chore.recurrence_interval,
            memo: chore.memo,
            status: "open",
            created_by: me.id,
          })
          .select("id")
          .single();
        nextChoreId = (nextData as { id: string } | null)?.id ?? null;
      }

      await admin.from("chore_logs").insert({
        chore_id: chore.id,
        chore_title: chore.title,
        category_name: categoryName,
        completed_by: me.id,
        completed_at: nowIso,
        generated_next_chore_id: nextChoreId,
      });

      return buildMcpJsonToolResult(ctx, {
        completed: true,
        chore_id: chore.id,
        title: chore.title,
        category_name: categoryName,
        generated_next_chore: nextChoreId
          ? { id: nextChoreId, due_date: nextDueDate }
          : null,
      });
    }
  );

  // 7. create_board_post
  server.registerTool(
    "create_board_post",
    {
      title: "伝言板への投稿",
      description:
        "伝言板へテキストメッセージ（1〜500文字）を投稿します。宛先（全員/メモ または パートナー）やピン留めを指定できます。",
      inputSchema: {
        body: z
          .string()
          .trim()
          .min(1, "メッセージ本文を入力してください")
          .max(500, "メッセージは500文字以内で入力してください"),
        recipient: z
          .enum(["all", "partner"])
          .optional()
          .default("all")
          .describe("宛先（all: 全員/メモ、partner: パートナー宛て）"),
        is_pinned: z
          .boolean()
          .optional()
          .default(false)
          .describe("ピン留めするか（既定 false）"),
      },
      annotations: { destructiveHint: false },
    },
    async ({ body, recipient, is_pinned }) => {
      if (recipient === "partner" && !partner) {
        return buildMcpErrorToolResult(
          "パートナーが未登録のため宛先に指定できません。"
        );
      }

      const recipientId = recipient === "partner" ? partner!.id : null;
      const { data, error } = await admin
        .from("board_posts")
        .insert({
          author_id: me.id,
          recipient_id: recipientId,
          body,
          is_pinned,
        })
        .select("*")
        .single();

      if (error || !data) {
        return buildMcpErrorToolResult("伝言板への投稿に失敗しました。");
      }

      const saved = data as BoardPost;

      if (recipient === "partner") {
        const preview =
          saved.body.length > 60 ? `${saved.body.slice(0, 60)}…` : saved.body;
        await notifyPartnerFromMcpIfEnabled({
          senderDisplayName: me.display_name,
          partnerId: partner?.id ?? null,
          event: "board_post",
          summary: preview,
          url: "/board",
        });
      }

      return buildMcpJsonToolResult(ctx, {
        created: true,
        post: {
          id: saved.id,
          author: anonymizeActor(saved.author_id, me.id),
          recipient: anonymizeRecipient(saved.recipient_id, me.id),
          body: saved.body,
          is_pinned: saved.is_pinned,
          created_at: saved.created_at,
        },
      });
    }
  );

  // 8. create_calendar_event
  server.registerTool(
    "create_calendar_event",
    {
      title: "カレンダー予定の登録",
      description:
        "カレンダーへ予定を登録します。公開区分は house（家共通）、me_shared（自分・共有）、me_private（自分のみ非公開）から選べます。",
      inputSchema: {
        title: z
          .string()
          .trim()
          .min(1, "予定タイトルを入力してください")
          .max(100, "タイトルは100文字以内で入力してください"),
        event_date: DATE_SCHEMA.describe("開始日（YYYY-MM-DD）"),
        end_date: DATE_SCHEMA.nullable()
          .optional()
          .describe("終了日（YYYY-MM-DD、単日なら省略または null）"),
        event_type: z
          .enum(["absence", "guest", "garbage", "house", "other"])
          .optional()
          .default("other"),
        visibility: z
          .enum(["house", "me_shared", "me_private"])
          .optional()
          .default("house")
          .describe("公開区分（house / me_shared / me_private）"),
        is_all_day: z.boolean().optional().default(true),
        start_time: TIME_SCHEMA.nullable()
          .optional()
          .describe("開始時刻（HH:MM、is_all_day=false のとき任意指定）"),
        memo: z.string().max(300).optional().default(""),
      },
      annotations: { destructiveHint: false },
    },
    async ({
      title,
      event_date,
      end_date,
      event_type,
      visibility,
      is_all_day,
      start_time,
      memo,
    }) => {
      const normalizedEndDate =
        end_date && end_date !== event_date ? end_date : null;
      if (normalizedEndDate && normalizedEndDate < event_date) {
        return buildMcpErrorToolResult(
          "end_date は event_date 以降の日付を指定してください。"
        );
      }

      const scope = visibility === "me_private" ? "personal" : "shared";
      const ownerId = visibility === "house" ? null : me.id;
      const normalizedStartTime = is_all_day ? null : (start_time ?? null);

      const { data, error } = await admin
        .from("calendar_events")
        .insert({
          title,
          event_date,
          end_date: normalizedEndDate,
          event_type,
          scope,
          owner_id: ownerId,
          is_all_day,
          start_time: normalizedStartTime,
          memo: memo.trim(),
          created_by: me.id,
          updated_by: me.id,
        })
        .select("*")
        .single();

      if (error || !data) {
        return buildMcpErrorToolResult("カレンダー予定の登録に失敗しました。");
      }

      const saved = data as CalendarEvent;
      return buildMcpJsonToolResult(ctx, {
        created: true,
        event: {
          id: saved.id,
          title: saved.title,
          event_date: saved.event_date,
          end_date: saved.end_date,
          event_type: saved.event_type,
          visibility,
          is_all_day: saved.is_all_day,
          start_time: formatTimeShort(saved.start_time) || null,
          memo: saved.memo,
        },
      });
    }
  );

  // 9. add_my_transaction
  server.registerTool(
    "add_my_transaction",
    {
      title: "自分の収支登録",
      description:
        "自分の支出（個人費・自分払いの共有費）または個人収入を登録します。任意で自分の個人口座へ紐付けできます。",
      inputSchema: {
        type: z.enum(["expense", "income"]).describe("種別（expense / income）"),
        scope: z
          .enum(["personal", "shared"])
          .optional()
          .default("personal")
          .describe("区分（income は personal のみ）"),
        amount: z
          .number()
          .int("金額は整数円で指定してください")
          .min(1, "金額は1円以上で指定してください")
          .max(100_000_000),
        title: z
          .string()
          .trim()
          .min(1, "内容を入力してください")
          .max(100, "内容は100文字以内で入力してください"),
        category: z
          .string()
          .trim()
          .min(1)
          .max(30)
          .optional()
          .default("その他"),
        transaction_date: DATE_SCHEMA.optional().describe(
          "日付（YYYY-MM-DD、省略時は今日 JST）"
        ),
        payer_ratio: z
          .number()
          .int()
          .min(0)
          .max(100)
          .optional()
          .describe("共有費の自分負担割合（0〜100%、shared 省略時は 50、personal は 100 固定）"),
        account_id: UUID_SCHEMA.optional().describe(
          "紐付ける自分の個人口座 ID（list_my_accounts で取得）"
        ),
        memo: z.string().max(200).optional().default(""),
      },
      annotations: { destructiveHint: false },
    },
    async ({
      type,
      scope,
      amount,
      title,
      category,
      transaction_date,
      payer_ratio,
      account_id,
      memo,
    }) => {
      if (type === "income" && scope === "shared") {
        return buildMcpErrorToolResult(
          "収入（income）は個人区分（scope='personal'）のみ登録できます。"
        );
      }

      let linkedAccount: Pick<Account, "id" | "name"> | null = null;
      if (account_id) {
        const { data: accData, error: accError } = await admin
          .from("accounts")
          .select("id, name")
          .eq("id", account_id)
          .eq("user_id", me.id)
          .maybeSingle();

        if (accError || !accData) {
          return buildMcpErrorToolResult(
            "指定された口座が見つかりません（自分の口座のみ指定できます）。"
          );
        }
        linkedAccount = accData as Pick<Account, "id" | "name">;
      }

      const txDate = transaction_date ?? getTodayJst();
      const effectiveRatio = scope === "shared" ? (payer_ratio ?? 50) : 100;

      const { data: inserted, error: insertError } = await admin
        .from("transactions")
        .insert({
          user_id: me.id,
          scope,
          type,
          transaction_date: txDate,
          amount,
          title,
          category,
          payer_ratio: effectiveRatio,
          memo: memo.trim(),
        })
        .select("*")
        .single();

      if (insertError || !inserted) {
        return buildMcpErrorToolResult("収支の登録に失敗しました。");
      }

      const saved = inserted as Transaction;

      if (linkedAccount) {
        const { error: linkError } = await admin
          .from("transaction_account_links")
          .insert({
            transaction_id: saved.id,
            user_id: me.id,
            account_id: linkedAccount.id,
          });
        if (linkError) {
          return buildMcpErrorToolResult(
            "収支は登録されましたが、口座との紐付けに失敗しました。"
          );
        }
      }

      return buildMcpJsonToolResult(ctx, {
        created: true,
        transaction: {
          id: saved.id,
          transaction_date: saved.transaction_date,
          type: saved.type,
          scope: saved.scope,
          amount: saved.amount,
          title: saved.title,
          category: saved.category,
          payer_ratio: saved.payer_ratio,
          account_id: linkedAccount?.id ?? null,
          account_name: linkedAccount?.name ?? null,
          memo: saved.memo,
        },
      });
    }
  );

  // 10. create_account_transfer
  server.registerTool(
    "create_account_transfer",
    {
      title: "自分の口座間振替登録",
      description:
        "自分の個人口座間の資金移動（振替）を記録します。収支には計上されず個人口座残高のみを更新します。",
      inputSchema: {
        from_account_id: UUID_SCHEMA.describe("出金元の自分の口座 ID"),
        to_account_id: UUID_SCHEMA.describe("入金先の自分の口座 ID"),
        amount: z
          .number()
          .int("金額は整数円で指定してください")
          .min(1, "金額は1円以上で指定してください")
          .max(100_000_000),
        transferred_on: DATE_SCHEMA.optional().describe(
          "振替日（YYYY-MM-DD、省略時は今日 JST）"
        ),
        memo: z.string().max(200).optional().default(""),
      },
      annotations: { destructiveHint: false },
    },
    async ({ from_account_id, to_account_id, amount, transferred_on, memo }) => {
      if (from_account_id === to_account_id) {
        return buildMcpErrorToolResult(
          "出金元と入金先には異なる口座を指定してください。"
        );
      }

      const { data: accountsData, error: accError } = await admin
        .from("accounts")
        .select("id, name")
        .eq("user_id", me.id)
        .in("id", [from_account_id, to_account_id]);

      const accounts = (accountsData ?? []) as Pick<Account, "id" | "name">[];
      const fromAcc = accounts.find((a) => a.id === from_account_id);
      const toAcc = accounts.find((a) => a.id === to_account_id);

      if (accError || !fromAcc || !toAcc) {
        return buildMcpErrorToolResult(
          "指定された口座が見つかりません（自分の口座のみ指定できます）。"
        );
      }

      const dateStr = transferred_on ?? getTodayJst();
      const { data: inserted, error: insertError } = await admin
        .from("account_transfers")
        .insert({
          user_id: me.id,
          from_account_id,
          to_account_id,
          amount,
          transferred_on: dateStr,
          memo: memo.trim(),
        })
        .select("id, from_account_id, to_account_id, amount, transferred_on, memo")
        .single();

      if (insertError || !inserted) {
        return buildMcpErrorToolResult("口座間振替の登録に失敗しました。");
      }

      return buildMcpJsonToolResult(ctx, {
        created: true,
        transfer: {
          id: (inserted as { id: string }).id,
          from_account_id: fromAcc.id,
          from_account_name: fromAcc.name,
          to_account_id: toAcc.id,
          to_account_name: toAcc.name,
          amount,
          transferred_on: dateStr,
          memo: memo.trim(),
        },
      });
    }
  );

  // 11. create_account_adjustment
  server.registerTool(
    "create_account_adjustment",
    {
      title: "自分の口座残高調整登録",
      description:
        "自分の個人口座の残高調整を記録します。実際の残高（target_balance）または差額（delta_amount）のいずれか一方を指定してください。",
      inputSchema: {
        account_id: UUID_SCHEMA.describe("対象の自分の口座 ID"),
        target_balance: z
          .number()
          .int("実際の残高は整数円で指定してください")
          .optional()
          .describe("調整後の実残高（現在残高との差額を自動計算します）"),
        delta_amount: z
          .number()
          .int("調整差額は整数円で指定してください")
          .optional()
          .describe("加減算する差額（0 以外、target_balance とは排他指定）"),
        adjusted_on: DATE_SCHEMA.optional().describe(
          "調整日（YYYY-MM-DD、省略時は今日 JST）"
        ),
        memo: z.string().max(200).optional().default(""),
      },
      annotations: { destructiveHint: false },
    },
    async ({ account_id, target_balance, delta_amount, adjusted_on, memo }) => {
      const hasTarget = target_balance !== undefined;
      const hasDelta = delta_amount !== undefined;
      if (hasTarget === hasDelta) {
        return buildMcpErrorToolResult(
          "target_balance または delta_amount のどちらか一方のみを指定してください。"
        );
      }

      const balanceData = await loadPersonalBalanceData(admin, me.id);
      const targetAccount = balanceData.accounts.find(
        (acc) => acc.id === account_id
      );
      if (!targetAccount) {
        return buildMcpErrorToolResult(
          "指定された口座が見つかりません（自分の口座のみ指定できます）。"
        );
      }

      const beforeBalance =
        balanceData.balanceMap[account_id] ?? targetAccount.initial_balance;
      const computedDelta = hasTarget
        ? target_balance! - beforeBalance
        : delta_amount!;

      if (computedDelta === 0) {
        return buildMcpErrorToolResult(
          "現在の残高と同じ金額のため、残高調整は不要です。"
        );
      }

      const dateStr = adjusted_on ?? getTodayJst();
      const { data: inserted, error: insertError } = await admin
        .from("account_adjustments")
        .insert({
          user_id: me.id,
          account_id,
          delta_amount: computedDelta,
          adjusted_on: dateStr,
          memo: memo.trim(),
        })
        .select("id, account_id, delta_amount, adjusted_on, memo")
        .single();

      if (insertError || !inserted) {
        return buildMcpErrorToolResult("残高調整の登録に失敗しました。");
      }

      return buildMcpJsonToolResult(ctx, {
        created: true,
        adjustment: {
          id: (inserted as { id: string }).id,
          account_id: targetAccount.id,
          account_name: targetAccount.name,
          before_balance: beforeBalance,
          delta_amount: computedDelta,
          after_balance: beforeBalance + computedDelta,
          adjusted_on: dateStr,
          memo: memo.trim(),
        },
      });
    }
  );
}
