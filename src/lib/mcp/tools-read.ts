import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  ACCOUNT_TYPE_LABELS,
  computeSettlementSummary,
} from "@/lib/budget";
import {
  ensureCurrentMonthRecurringExpenses,
  loadPersonalBalanceData,
} from "@/lib/budget-server";
import {
  addDaysToDateStr,
  diffDaysBetween,
  formatReturnPlanSummary,
  formatTimeShort,
  getCurrentMonthJst,
  getMonthRange,
  getTodayJst,
} from "@/lib/date";
import {
  CATEGORY_LABELS,
  formatInventoryQuantity,
  hasRemainingStock,
  isExpiringSoonOrExpired,
} from "@/lib/inventory";
import type { McpOwnerContext } from "@/lib/mcp/auth";
import {
  buildMcpErrorToolResult,
  buildMcpJsonToolResult,
  isValidDateStr,
  isValidMonthStr,
} from "@/lib/mcp/helpers";
import {
  anonymizeActor,
  anonymizeAssignee,
  anonymizeRecipient,
  formatAnonymousSettlementSummary,
} from "@/lib/mcp/privacy";
import type {
  Account,
  BoardPost,
  CalendarEvent,
  Chore,
  ChoreCategory,
  ChoreLog,
  InventoryItem,
  ReturnPlan,
  ShoppingItem,
  Transaction,
  TransactionAccountLink,
} from "@/lib/types";

const DATE_SCHEMA = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "日付は YYYY-MM-DD 形式で指定してください")
  .refine(isValidDateStr, "存在しない日付です");

const MONTH_SCHEMA = z
  .string()
  .regex(/^\d{4}-\d{2}$/, "年月は YYYY-MM 形式で指定してください")
  .refine(isValidMonthStr, "存在しない年月です");

function mapCalendarVisibility(
  event: Pick<CalendarEvent, "scope" | "owner_id">,
  meId: string
): "house" | "me_shared" | "me_private" {
  if (event.scope === "personal") return "me_private";
  if (event.owner_id === meId) return "me_shared";
  return "house";
}

function serializeMyReturnPlan(plan: ReturnPlan | null, meId: string) {
  if (!plan) return null;
  const formatted = formatReturnPlanSummary(plan);
  return {
    plan_date: plan.plan_date,
    status: plan.status,
    return_time: formatTimeShort(plan.return_time) || null,
    needs_dinner: plan.needs_dinner,
    summary_label: formatted.primary,
    dinner_label: formatted.dinnerLabel,
    note: plan.note,
    updated_by: anonymizeActor(plan.updated_by, meId),
    updated_at: plan.updated_at,
  };
}

export function registerReadTools(
  server: McpServer,
  ctx: McpOwnerContext
): void {
  const { admin, me, partner } = ctx;

  // 1. get_today_summary
  server.registerTool(
    "get_today_summary",
    {
      title: "今日のサマリー取得",
      description:
        "自分の帰宅予定、期限間近の在庫、未完了家事、未読・ピン留め伝言、今日と明日のカレンダー予定（家共通＋自分のみ）、自分の個人口座残高合計、現在の精算差額（合計額と方向のみ）をまとめて取得します。",
      inputSchema: {
        date: DATE_SCHEMA.optional().describe(
          "基準日（YYYY-MM-DD、省略時は今日 JST）"
        ),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ date }) => {
      const targetDate = date ?? getTodayJst();
      const tomorrowStr = addDaysToDateStr(targetDate, 1);
      const nearFutureStr = addDaysToDateStr(targetDate, 3);

      await ensureCurrentMonthRecurringExpenses(admin, me.id);

      const [
        myReturnRes,
        expiringRes,
        choresRes,
        categoriesRes,
        boardRes,
        calendarRes,
        balanceData,
        unsettledSharedRes,
      ] = await Promise.all([
        admin
          .from("return_plans")
          .select(
            "id, user_id, plan_date, status, return_time, needs_dinner, note, updated_by, created_at, updated_at"
          )
          .eq("user_id", me.id)
          .eq("plan_date", targetDate)
          .maybeSingle(),
        admin
          .from("inventory_items")
          .select(
            "id, name, category, quantity_mode, quantity, unit_label, stock_level, purchased_on, expires_on, is_frozen, memo, updated_by, updated_at"
          )
          .not("expires_on", "is", null)
          .lte("expires_on", tomorrowStr)
          .order("expires_on", { ascending: true })
          .limit(40),
        admin
          .from("chores")
          .select(
            "id, title, category_id, assignee_id, due_date, recurrence_type, recurrence_interval, memo, status, created_by, created_at"
          )
          .eq("status", "open")
          .or(`assignee_id.eq.${me.id},assignee_id.is.null`)
          .order("due_date", { ascending: true, nullsFirst: false })
          .order("created_at", { ascending: false })
          .limit(30),
        admin
          .from("chore_categories")
          .select("id, name, sort_order")
          .order("sort_order", { ascending: true }),
        admin
          .from("board_posts")
          .select(
            "id, author_id, recipient_id, body, is_pinned, read_by, read_at, created_at"
          )
          .order("is_pinned", { ascending: false })
          .order("created_at", { ascending: false })
          .limit(20),
        admin
          .from("calendar_events")
          .select(
            "id, title, event_date, end_date, event_type, scope, owner_id, is_all_day, start_time, memo, created_by, updated_by"
          )
          .lte("event_date", tomorrowStr)
          .or(`owner_id.eq.${me.id},and(scope.eq.shared,owner_id.is.null)`)
          .order("event_date", { ascending: true }),
        loadPersonalBalanceData(admin, me.id),
        admin
          .from("transactions")
          .select(
            "user_id, scope, type, amount, payer_ratio, settlement_id"
          )
          .eq("scope", "shared")
          .eq("type", "expense")
          .is("settlement_id", null),
      ]);

      const firstError =
        myReturnRes.error ||
        expiringRes.error ||
        choresRes.error ||
        categoriesRes.error ||
        boardRes.error ||
        calendarRes.error ||
        unsettledSharedRes.error;
      if (firstError) {
        return buildMcpErrorToolResult("サマリーの取得に失敗しました。");
      }

      const categoryMap = new Map(
        ((categoriesRes.data ?? []) as Pick<ChoreCategory, "id" | "name">[]).map(
          (c) => [c.id, c.name]
        )
      );

      const expiringItems = ((expiringRes.data ?? []) as InventoryItem[])
        .filter((item) => isExpiringSoonOrExpired(item, targetDate))
        .map((item) => ({
          id: item.id,
          name: item.name,
          category: item.category,
          category_label: CATEGORY_LABELS[item.category],
          quantity_display: formatInventoryQuantity(item),
          expires_on: item.expires_on,
          is_expired: Boolean(item.expires_on && item.expires_on < targetDate),
          is_frozen: item.is_frozen,
          memo: item.memo,
        }));

      const allMyOpenChores = (choresRes.data ?? []) as Chore[];
      const urgentChores = allMyOpenChores.filter(
        (c) => c.due_date && c.due_date <= nearFutureStr
      );
      const selectedChores = (
        urgentChores.length > 0 ? urgentChores : allMyOpenChores.slice(0, 5)
      ).map((c) => ({
        id: c.id,
        title: c.title,
        category_name: c.category_id ? (categoryMap.get(c.category_id) ?? null) : null,
        assignee: anonymizeAssignee(c.assignee_id, me.id),
        due_date: c.due_date,
        recurrence_type: c.recurrence_type,
        memo: c.memo,
      }));

      const boardPosts = ((boardRes.data ?? []) as BoardPost[])
        .filter((post) => post.is_pinned || (post.author_id !== me.id && !post.read_at))
        .map((post) => ({
          id: post.id,
          author: anonymizeActor(post.author_id, me.id),
          recipient: anonymizeRecipient(post.recipient_id, me.id),
          body: post.body,
          is_pinned: post.is_pinned,
          is_unread_for_me: post.author_id !== me.id && !post.read_at,
          created_at: post.created_at,
        }));

      const calendarEvents = ((calendarRes.data ?? []) as CalendarEvent[])
        .filter((ev) => {
          const allowedOwner =
            ev.owner_id === me.id ||
            (ev.scope === "shared" && ev.owner_id === null);
          if (!allowedOwner) return false;
          const evEnd = ev.end_date ?? ev.event_date;
          return ev.event_date <= tomorrowStr && evEnd >= targetDate;
        })
        .map((ev) => ({
          id: ev.id,
          title: ev.title,
          event_date: ev.event_date,
          end_date: ev.end_date,
          event_type: ev.event_type,
          visibility: mapCalendarVisibility(ev, me.id),
          is_all_day: ev.is_all_day,
          start_time: formatTimeShort(ev.start_time) || null,
          memo: ev.memo,
        }));

      const settlementRaw = computeSettlementSummary(
        (unsettledSharedRes.data ?? []) as Pick<
          Transaction,
          "user_id" | "amount" | "payer_ratio" | "scope" | "type" | "settlement_id"
        >[],
        me.id,
        partner?.id ?? null
      );

      return buildMcpJsonToolResult(ctx, {
        date: targetDate,
        my_return_plan: serializeMyReturnPlan(
          (myReturnRes.data as ReturnPlan | null) ?? null,
          me.id
        ),
        expiring_inventory: expiringItems,
        my_open_chores: selectedChores,
        unread_or_pinned_board_posts: boardPosts,
        calendar_events_today_and_tomorrow: calendarEvents,
        my_total_balance: balanceData.totalBalance,
        settlement_summary: formatAnonymousSettlementSummary(
          settlementRaw,
          me.id
        ),
      });
    }
  );

  // 2. list_inventory
  server.registerTool(
    "list_inventory",
    {
      title: "在庫一覧取得",
      description:
        "家庭の在庫一覧を取得します。カテゴリ・賞味期限までの日数・品名キーワードで絞り込めます。",
      inputSchema: {
        category: z
          .enum(["fridge", "freezer", "pantry", "seasoning", "daily"])
          .optional()
          .describe("カテゴリ（fridge/freezer/pantry/seasoning/daily）"),
        expiring_within_days: z
          .number()
          .int()
          .min(0)
          .max(365)
          .optional()
          .describe("指定日数以内に期限が切れる（または期限切れの）品目のみ取得"),
        include_empty: z
          .boolean()
          .optional()
          .default(false)
          .describe("残量0または「ない」の品目も含めるか（既定 false）"),
        search: z
          .string()
          .max(100)
          .optional()
          .describe("品名・メモの部分一致検索キーワード"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ category, expiring_within_days, include_empty, search }) => {
      let query = admin
        .from("inventory_items")
        .select(
          "id, dictionary_id, name, category, quantity_mode, quantity, unit_label, stock_level, purchased_on, expires_on, is_frozen, memo, updated_by, updated_at"
        )
        .order("expires_on", { ascending: true, nullsFirst: false })
        .order("updated_at", { ascending: false })
        .limit(200);

      if (category) {
        query = query.eq("category", category);
      }

      const { data, error } = await query;
      if (error) {
        return buildMcpErrorToolResult("在庫一覧の取得に失敗しました。");
      }

      const todayStr = getTodayJst();
      const expiryLimitStr =
        expiring_within_days !== undefined
          ? addDaysToDateStr(todayStr, expiring_within_days)
          : null;
      const needle = search?.trim().toLowerCase() ?? "";

      const items = ((data ?? []) as InventoryItem[])
        .filter((item) => {
          if (!include_empty && !hasRemainingStock(item)) return false;
          if (expiryLimitStr !== null) {
            if (!item.expires_on || item.expires_on > expiryLimitStr) {
              return false;
            }
          }
          if (needle) {
            const hay = `${item.name} ${item.memo}`.toLowerCase();
            if (!hay.includes(needle)) return false;
          }
          return true;
        })
        .map((item) => ({
          id: item.id,
          name: item.name,
          category: item.category,
          category_label: CATEGORY_LABELS[item.category],
          quantity_mode: item.quantity_mode,
          quantity: item.quantity,
          unit_label: item.unit_label,
          stock_level: item.stock_level,
          quantity_display: formatInventoryQuantity(item),
          purchased_on: item.purchased_on,
          expires_on: item.expires_on,
          is_frozen: item.is_frozen,
          memo: item.memo,
          updated_by: anonymizeActor(item.updated_by, me.id),
          updated_at: item.updated_at,
        }));

      return buildMcpJsonToolResult(ctx, {
        today: todayStr,
        count: items.length,
        items,
      });
    }
  );

  // 3. list_chores
  server.registerTool(
    "list_chores",
    {
      title: "家事タスク一覧取得",
      description:
        "未完了の家事タスク一覧を取得します。担当者フィルタや直近の完了履歴の同時取得にも対応します。",
      inputSchema: {
        assignee: z
          .enum(["all", "me", "partner", "any"])
          .optional()
          .default("all")
          .describe("担当者フィルタ（all/me/partner/any）"),
        include_recent_logs: z
          .boolean()
          .optional()
          .default(false)
          .describe("直近20件の完了履歴を含めるか（既定 false）"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ assignee, include_recent_logs }) => {
      const [choresRes, categoriesRes, logsRes] = await Promise.all([
        admin
          .from("chores")
          .select(
            "id, title, category_id, assignee_id, due_date, recurrence_type, recurrence_interval, memo, status, created_by, created_at, updated_at"
          )
          .eq("status", "open")
          .order("due_date", { ascending: true, nullsFirst: false })
          .order("created_at", { ascending: false })
          .limit(100),
        admin
          .from("chore_categories")
          .select("id, name, sort_order")
          .order("sort_order", { ascending: true }),
        include_recent_logs
          ? admin
              .from("chore_logs")
              .select(
                "id, chore_id, chore_title, category_name, completed_by, completed_at"
              )
              .order("completed_at", { ascending: false })
              .limit(20)
          : Promise.resolve({ data: [], error: null }),
      ]);

      if (choresRes.error || categoriesRes.error || logsRes.error) {
        return buildMcpErrorToolResult("家事一覧の取得に失敗しました。");
      }

      const categoryMap = new Map(
        ((categoriesRes.data ?? []) as Pick<ChoreCategory, "id" | "name">[]).map(
          (c) => [c.id, c.name]
        )
      );

      const chores = ((choresRes.data ?? []) as Chore[])
        .map((c) => ({
          id: c.id,
          title: c.title,
          category_name: c.category_id ? (categoryMap.get(c.category_id) ?? null) : null,
          assignee: anonymizeAssignee(c.assignee_id, me.id),
          due_date: c.due_date,
          recurrence_type: c.recurrence_type,
          recurrence_interval: c.recurrence_interval,
          memo: c.memo,
          created_by: anonymizeActor(c.created_by, me.id),
        }))
        .filter((c) => assignee === "all" || c.assignee === assignee);

      const payload: Record<string, unknown> = {
        count: chores.length,
        chores,
      };

      if (include_recent_logs) {
        payload.recent_logs = ((logsRes.data ?? []) as ChoreLog[]).map(
          (log) => ({
            id: log.id,
            chore_title: log.chore_title,
            category_name: log.category_name,
            completed_by: anonymizeActor(log.completed_by, me.id),
            completed_at: log.completed_at,
          })
        );
      }

      return buildMcpJsonToolResult(ctx, payload);
    }
  );

  // 4. list_shopping_items
  server.registerTool(
    "list_shopping_items",
    {
      title: "買い物リスト取得",
      description:
        "共有の買い物リストおよび自分個人の買い物リストを取得します（パートナーの個人リストは含みません）。",
      inputSchema: {
        scope: z
          .enum(["all", "shared", "personal"])
          .optional()
          .default("all")
          .describe("区分（all/shared/personal）"),
        include_purchased: z
          .boolean()
          .optional()
          .default(false)
          .describe("購入済みも含めるか（既定 false）"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ scope, include_purchased }) => {
      let query = admin
        .from("shopping_items")
        .select(
          "id, name, quantity, unit, assignee_id, priority, scope, user_id, is_purchased, purchased_at, purchased_by, note, created_at"
        )
        .order("is_purchased", { ascending: true })
        .order("created_at", { ascending: false })
        .limit(150);

      if (scope === "shared") {
        query = query.eq("scope", "shared");
      } else if (scope === "personal") {
        query = query.eq("scope", "personal").eq("user_id", me.id);
      } else {
        query = query.or(
          `scope.eq.shared,and(scope.eq.personal,user_id.eq.${me.id})`
        );
      }

      if (!include_purchased) {
        query = query.eq("is_purchased", false);
      }

      const { data, error } = await query;
      if (error) {
        return buildMcpErrorToolResult("買い物リストの取得に失敗しました。");
      }

      const priorityRank: Record<ShoppingItem["priority"], number> = {
        high: 0,
        normal: 1,
        low: 2,
      };

      const items = ((data ?? []) as ShoppingItem[])
        .filter((item) => item.scope === "shared" || item.user_id === me.id)
        .sort((a, b) => {
          if (a.is_purchased !== b.is_purchased) {
            return a.is_purchased ? 1 : -1;
          }
          return priorityRank[a.priority] - priorityRank[b.priority];
        })
        .map((item) => ({
          id: item.id,
          name: item.name,
          quantity: item.quantity,
          unit: item.unit,
          scope: item.scope,
          owner: anonymizeActor(item.user_id, me.id),
          assignee: anonymizeAssignee(item.assignee_id, me.id),
          priority: item.priority,
          is_purchased: item.is_purchased,
          purchased_at: item.purchased_at,
          purchased_by: anonymizeActor(item.purchased_by, me.id),
          note: item.note,
        }));

      return buildMcpJsonToolResult(ctx, {
        count: items.length,
        items,
      });
    }
  );

  // 5. list_board_posts
  server.registerTool(
    "list_board_posts",
    {
      title: "伝言板一覧取得",
      description:
        "共有の伝言板の投稿一覧を取得します。ピン留めや未読投稿のみに絞り込むこともできます。",
      inputSchema: {
        only_unread_or_pinned: z
          .boolean()
          .optional()
          .default(false)
          .describe("ピン留めまたは自分宛て未読のみに絞るか（既定 false）"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .default(20)
          .describe("取得件数（1〜50、既定 20）"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ only_unread_or_pinned, limit }) => {
      const { data, error } = await admin
        .from("board_posts")
        .select(
          "id, author_id, recipient_id, body, is_pinned, read_by, read_at, created_at, updated_at"
        )
        .order("is_pinned", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(only_unread_or_pinned ? 50 : limit);

      if (error) {
        return buildMcpErrorToolResult("伝言板の取得に失敗しました。");
      }

      const posts = ((data ?? []) as BoardPost[])
        .filter((post) => {
          if (!only_unread_or_pinned) return true;
          return post.is_pinned || (post.author_id !== me.id && !post.read_at);
        })
        .slice(0, limit)
        .map((post) => ({
          id: post.id,
          author: anonymizeActor(post.author_id, me.id),
          recipient: anonymizeRecipient(post.recipient_id, me.id),
          body: post.body,
          is_pinned: post.is_pinned,
          is_unread_for_me: post.author_id !== me.id && !post.read_at,
          read_by: anonymizeActor(post.read_by, me.id),
          read_at: post.read_at,
          created_at: post.created_at,
        }));

      return buildMcpJsonToolResult(ctx, {
        count: posts.length,
        posts,
      });
    }
  );

  // 6. list_calendar_events
  server.registerTool(
    "list_calendar_events",
    {
      title: "カレンダー予定取得",
      description:
        "指定期間のカレンダー予定（家共通・自分共有・自分非公開のみ）と、自分の帰宅予定を取得します。パートナーの予定・帰宅予定は含みません。",
      inputSchema: {
        start_date: DATE_SCHEMA.optional().describe(
          "開始日（YYYY-MM-DD、既定は今日 JST）"
        ),
        end_date: DATE_SCHEMA.optional().describe(
          "終了日（YYYY-MM-DD、既定は開始日+14日、最大93日間）"
        ),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ start_date, end_date }) => {
      const startStr = start_date ?? getTodayJst();
      const endStr = end_date ?? addDaysToDateStr(startStr, 14);

      if (endStr < startStr) {
        return buildMcpErrorToolResult(
          "end_date は start_date 以降の日付を指定してください。"
        );
      }
      if (diffDaysBetween(startStr, endStr) > 93) {
        return buildMcpErrorToolResult(
          "取得期間は最大 93 日間以内で指定してください。"
        );
      }

      const [evRes, myRpRes] = await Promise.all([
        admin
          .from("calendar_events")
          .select(
            "id, title, event_date, end_date, event_type, scope, owner_id, is_all_day, start_time, memo, created_by, updated_by"
          )
          .lte("event_date", endStr)
          .or(`owner_id.eq.${me.id},and(scope.eq.shared,owner_id.is.null)`)
          .order("event_date", { ascending: true }),
        admin
          .from("return_plans")
          .select(
            "id, user_id, plan_date, status, return_time, needs_dinner, note, updated_by, created_at, updated_at"
          )
          .eq("user_id", me.id)
          .gte("plan_date", startStr)
          .lte("plan_date", endStr)
          .order("plan_date", { ascending: true }),
      ]);

      if (evRes.error || myRpRes.error) {
        return buildMcpErrorToolResult("カレンダーの取得に失敗しました。");
      }

      const events = ((evRes.data ?? []) as CalendarEvent[])
        .filter((ev) => {
          const allowedOwner =
            ev.owner_id === me.id ||
            (ev.scope === "shared" && ev.owner_id === null);
          if (!allowedOwner) return false;
          const evEnd = ev.end_date ?? ev.event_date;
          return ev.event_date <= endStr && evEnd >= startStr;
        })
        .map((ev) => ({
          id: ev.id,
          title: ev.title,
          event_date: ev.event_date,
          end_date: ev.end_date,
          event_type: ev.event_type,
          visibility: mapCalendarVisibility(ev, me.id),
          is_all_day: ev.is_all_day,
          start_time: formatTimeShort(ev.start_time) || null,
          memo: ev.memo,
          created_by: anonymizeActor(ev.created_by, me.id),
        }));

      const myReturnPlans = ((myRpRes.data ?? []) as ReturnPlan[]).map((p) =>
        serializeMyReturnPlan(p, me.id)
      );

      return buildMcpJsonToolResult(ctx, {
        start_date: startStr,
        end_date: endStr,
        events,
        my_return_plans: myReturnPlans,
      });
    }
  );

  // 7. list_my_accounts
  server.registerTool(
    "list_my_accounts",
    {
      title: "自分の口座一覧・残高取得",
      description:
        "自分の個人口座一覧と現在残高（アプリ本体と同一計算式）を取得します。",
      inputSchema: {
        include_archived: z
          .boolean()
          .optional()
          .default(false)
          .describe("アーカイブ済み口座も含めるか（既定 false）"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ include_archived }) => {
      await ensureCurrentMonthRecurringExpenses(admin, me.id);
      const balanceData = await loadPersonalBalanceData(admin, me.id);

      const accounts = balanceData.accounts
        .filter((acc) => include_archived || !acc.is_archived)
        .map((acc: Account) => ({
          id: acc.id,
          name: acc.name,
          account_type: acc.account_type,
          account_type_label: ACCOUNT_TYPE_LABELS[acc.account_type],
          initial_balance: acc.initial_balance,
          current_balance: balanceData.balanceMap[acc.id] ?? acc.initial_balance,
          is_archived: acc.is_archived,
        }));

      return buildMcpJsonToolResult(ctx, {
        count: accounts.length,
        total_active_balance: balanceData.totalBalance,
        accounts,
      });
    }
  );

  // 8. list_my_transactions
  server.registerTool(
    "list_my_transactions",
    {
      title: "自分の収支一覧・精算差額取得",
      description:
        "指定月の自分の収支一覧（個人費・個人収入・自分が払った共有費のみ）と月次集計、現在の精算差額（額と方向のみ）を取得します。パートナーが払った共有費の個別明細は含みません。",
      inputSchema: {
        month: MONTH_SCHEMA.optional().describe(
          "対象年月（YYYY-MM、省略時は今月 JST）"
        ),
        scope: z
          .enum(["all", "personal", "shared"])
          .optional()
          .default("all")
          .describe("区分（all/personal/shared）"),
        type: z
          .enum(["all", "expense", "income"])
          .optional()
          .default("all")
          .describe("種別（all/expense/income）"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ month, scope, type }) => {
      const targetMonth = month ?? getCurrentMonthJst();
      const [year, mon] = targetMonth.split("-").map(Number);
      const { startStr, endStr } = getMonthRange(year, mon);

      await ensureCurrentMonthRecurringExpenses(admin, me.id);

      let txQuery = admin
        .from("transactions")
        .select(
          "id, user_id, scope, type, transaction_date, amount, title, category, payer_ratio, settlement_id, memo, created_at"
        )
        .eq("user_id", me.id)
        .gte("transaction_date", startStr)
        .lte("transaction_date", endStr)
        .order("transaction_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(200);

      if (scope !== "all") {
        txQuery = txQuery.eq("scope", scope);
      }
      if (type !== "all") {
        txQuery = txQuery.eq("type", type);
      }

      const [txRes, accountsRes, linksRes, unsettledSharedRes] =
        await Promise.all([
          txQuery,
          admin
            .from("accounts")
            .select("id, name")
            .eq("user_id", me.id),
          admin
            .from("transaction_account_links")
            .select("transaction_id, account_id")
            .eq("user_id", me.id),
          admin
            .from("transactions")
            .select(
              "user_id, scope, type, amount, payer_ratio, settlement_id"
            )
            .eq("scope", "shared")
            .eq("type", "expense")
            .is("settlement_id", null),
        ]);

      if (
        txRes.error ||
        accountsRes.error ||
        linksRes.error ||
        unsettledSharedRes.error
      ) {
        return buildMcpErrorToolResult("収支一覧の取得に失敗しました。");
      }

      const accountNameMap = new Map(
        ((accountsRes.data ?? []) as Pick<Account, "id" | "name">[]).map((a) => [
          a.id,
          a.name,
        ])
      );
      const txAccountMap = new Map(
        (
          (linksRes.data ?? []) as Pick<
            TransactionAccountLink,
            "transaction_id" | "account_id"
          >[]
        ).map((l) => [l.transaction_id, l.account_id])
      );

      const myTxs = ((txRes.data ?? []) as Transaction[]).filter(
        (tx) => tx.user_id === me.id
      );

      let personalExpense = 0;
      let personalIncome = 0;
      let myPaidSharedExpense = 0;

      const items = myTxs.map((tx) => {
        if (tx.type === "income") {
          personalIncome += tx.amount;
        } else if (tx.scope === "personal") {
          personalExpense += tx.amount;
        } else {
          myPaidSharedExpense += tx.amount;
        }

        const linkedAccountId = txAccountMap.get(tx.id) ?? null;
        return {
          id: tx.id,
          transaction_date: tx.transaction_date,
          type: tx.type,
          scope: tx.scope,
          amount: tx.amount,
          title: tx.title,
          category: tx.category,
          payer_ratio: tx.payer_ratio,
          is_settled: tx.settlement_id !== null,
          account_id: linkedAccountId,
          account_name: linkedAccountId
            ? (accountNameMap.get(linkedAccountId) ?? null)
            : null,
          memo: tx.memo,
        };
      });

      const settlementRaw = computeSettlementSummary(
        (unsettledSharedRes.data ?? []) as Pick<
          Transaction,
          "user_id" | "amount" | "payer_ratio" | "scope" | "type" | "settlement_id"
        >[],
        me.id,
        partner?.id ?? null
      );

      return buildMcpJsonToolResult(ctx, {
        month: targetMonth,
        count: items.length,
        monthly_totals: {
          personal_expense: personalExpense,
          personal_income: personalIncome,
          my_paid_shared_expense: myPaidSharedExpense,
        },
        settlement_summary: formatAnonymousSettlementSummary(
          settlementRaw,
          me.id
        ),
        transactions: items,
      });
    }
  );
}
