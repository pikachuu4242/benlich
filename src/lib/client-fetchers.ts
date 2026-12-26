import { createClient } from "@/lib/supabase/client";
import {
  addDaysToDateStr,
  formatTimeShort,
  getMonthRange,
  getTodayJst,
} from "@/lib/date";
import { isExpiringSoonOrExpired } from "@/lib/inventory";
import { loadPersonalBalanceData } from "@/lib/budget-server";
import type {
  Account,
  AccountAdjustment,
  AccountTransfer,
  BoardPost,
  CalendarEvent,
  Chore,
  ChoreCategory,
  ChoreLog,
  InventoryItem,
  InventoryLog,
  ItemDictionary,
  NotificationSettings,
  PurchaseHistory,
  RecurringExpense,
  RecurringExpenseAccountLink,
  ReturnPlan,
  Settlement,
  SettlementAccountLink,
  ShoppingItem,
  Transaction,
  TransactionAccountLink,
} from "@/lib/types";

export interface HomeDataPayload {
  todayStr: string;
  upcomingPlans: ReturnPlan[];
  boardPosts: BoardPost[];
  chores: Chore[];
  categories: ChoreCategory[];
  expiringItems: InventoryItem[];
  shoppingItems: ShoppingItem[];
  unsettledShared: Pick<
    Transaction,
    "id" | "user_id" | "scope" | "type" | "amount" | "payer_ratio" | "settlement_id"
  >[];
}

export async function fetchHomeData(
  myUserId: string,
  todayStr: string
): Promise<HomeDataPayload> {
  const supabase = createClient();
  const tomorrowStr = addDaysToDateStr(todayStr, 1);
  // ホームの明日以降の帰宅予定は直近2日（明日・明後日）に短縮
  const next2DaysStr = addDaysToDateStr(todayStr, 2);
  const nearFutureStr = addDaysToDateStr(todayStr, 3);

  const [
    upcomingPlansRes,
    boardPostsRes,
    choresRes,
    categoriesRes,
    expiringInventoryRes,
    shoppingRes,
    unsettledSharedRes,
  ] = await Promise.all([
    supabase
      .from("return_plans")
      .select("*")
      .gte("plan_date", todayStr)
      .lte("plan_date", next2DaysStr)
      .order("plan_date", { ascending: true }),
    supabase
      .from("board_posts")
      .select("*")
      .order("is_pinned", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(20),
    supabase
      .from("chores")
      .select("*")
      .eq("status", "open")
      .or(`assignee_id.eq.${myUserId},assignee_id.is.null`)
      .order("due_date", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(30),
    supabase
      .from("chore_categories")
      .select("*")
      .order("sort_order", { ascending: true }),
    supabase
      .from("inventory_items")
      .select("*")
      .not("expires_on", "is", null)
      .lte("expires_on", tomorrowStr)
      .order("expires_on", { ascending: true })
      .limit(30),
    supabase
      .from("shopping_items")
      .select("*")
      .eq("is_purchased", false)
      .order("created_at", { ascending: false })
      .limit(40),
    supabase
      .from("transactions")
      .select("id, user_id, scope, type, amount, payer_ratio, settlement_id")
      .eq("scope", "shared")
      .eq("type", "expense")
      .is("settlement_id", null),
  ]);

  const firstError =
    upcomingPlansRes.error ||
    boardPostsRes.error ||
    choresRes.error ||
    categoriesRes.error ||
    expiringInventoryRes.error ||
    shoppingRes.error ||
    unsettledSharedRes.error;
  if (firstError) throw firstError;

  const allBoardPosts = (boardPostsRes.data ?? []) as BoardPost[];
  const boardPosts = allBoardPosts.filter(
    (post) => post.is_pinned || (post.author_id !== myUserId && !post.read_at)
  );

  const allMyOpenChores = (choresRes.data ?? []) as Chore[];
  const urgentChores = allMyOpenChores.filter(
    (c) => c.due_date && c.due_date <= nearFutureStr
  );
  const chores =
    urgentChores.length > 0 ? urgentChores : allMyOpenChores.slice(0, 5);

  const expiringItems = (
    (expiringInventoryRes.data ?? []) as InventoryItem[]
  ).filter((item) => isExpiringSoonOrExpired(item, todayStr));

  const priorityRank: Record<ShoppingItem["priority"], number> = {
    high: 0,
    normal: 1,
    low: 2,
  };
  const shoppingItems = ((shoppingRes.data ?? []) as ShoppingItem[]).sort(
    (a, b) => priorityRank[a.priority] - priorityRank[b.priority]
  );

  return {
    todayStr,
    upcomingPlans: (upcomingPlansRes.data ?? []) as ReturnPlan[],
    boardPosts,
    chores,
    categories: (categoriesRes.data ?? []) as ChoreCategory[],
    expiringItems,
    shoppingItems,
    unsettledShared: (unsettledSharedRes.data ?? []) as HomeDataPayload["unsettledShared"],
  };
}

export async function fetchMyReturnHistory(
  myUserId: string
): Promise<ReturnPlan[]> {
  const supabase = createClient();
  const pastLimitStr = addDaysToDateStr(getTodayJst(), -90);
  const { data, error } = await supabase
    .from("return_plans")
    .select("*")
    .eq("user_id", myUserId)
    .gte("plan_date", pastLimitStr)
    .order("plan_date", { ascending: false })
    .limit(120);
  if (error) throw error;
  return (data ?? []) as ReturnPlan[];
}

export interface ChoresDataPayload {
  chores: Chore[];
  categories: ChoreCategory[];
  logs: ChoreLog[];
}

export async function fetchChoresData(): Promise<ChoresDataPayload> {
  const supabase = createClient();
  const [choresRes, categoriesRes, logsRes] = await Promise.all([
    supabase
      .from("chores")
      .select("*")
      .eq("status", "open")
      .order("due_date", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: false }),
    supabase
      .from("chore_categories")
      .select("*")
      .order("sort_order", { ascending: true }),
    supabase
      .from("chore_logs")
      .select("*")
      .order("completed_at", { ascending: false })
      .limit(40),
  ]);
  if (choresRes.error) throw choresRes.error;
  if (categoriesRes.error) throw categoriesRes.error;
  if (logsRes.error) throw logsRes.error;

  return {
    chores: (choresRes.data ?? []) as Chore[],
    categories: (categoriesRes.data ?? []) as ChoreCategory[],
    logs: (logsRes.data ?? []) as ChoreLog[],
  };
}

export async function fetchShoppingData(): Promise<ShoppingItem[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("shopping_items")
    .select(
      "id, name, normalized_name, quantity, unit, assignee_id, priority, scope, user_id, is_purchased, purchased_at, purchased_by, note, created_at, updated_at"
    )
    .order("is_purchased", { ascending: true })
    .order("created_at", { ascending: false })
    .limit(150);
  if (error) throw error;
  return (data ?? []) as ShoppingItem[];
}

export async function fetchBoardData(): Promise<BoardPost[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("board_posts")
    .select("*")
    .order("is_pinned", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data ?? []) as BoardPost[];
}

export interface InventoryDataPayload {
  items: InventoryItem[];
  dictionaries: ItemDictionary[];
}

export async function fetchInventoryData(): Promise<InventoryDataPayload> {
  const supabase = createClient();
  const [itemsRes, dictRes] = await Promise.all([
    supabase
      .from("inventory_items")
      .select(
        "id, dictionary_id, name, normalized_name, category, quantity_mode, quantity, unit_label, stock_level, purchased_on, expires_on, is_frozen, memo, updated_by, created_at, updated_at"
      )
      .order("expires_on", { ascending: true, nullsFirst: false })
      .order("updated_at", { ascending: false }),
    supabase
      .from("item_dictionary")
      .select(
        "id, name, normalized_name, category, quantity_mode, default_quantity, unit_label, default_expiry_days, freezer_expiry_days, is_favorite, purchase_count, created_at, updated_at"
      )
      .order("is_favorite", { ascending: false })
      .order("purchase_count", { ascending: false })
      .order("updated_at", { ascending: false })
      .limit(100),
  ]);
  if (itemsRes.error) throw itemsRes.error;
  if (dictRes.error) throw dictRes.error;

  return {
    items: (itemsRes.data ?? []) as InventoryItem[],
    dictionaries: (dictRes.data ?? []) as ItemDictionary[],
  };
}

export async function fetchInventoryPurchases(): Promise<PurchaseHistory[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("purchase_histories")
    .select(
      "id, inventory_item_id, dictionary_id, item_name, normalized_name, category, quantity_mode, quantity, unit_label, purchased_on, purchased_by, memo, created_at"
    )
    .order("purchased_on", { ascending: false })
    .limit(150);
  if (error) throw error;
  return (data ?? []) as PurchaseHistory[];
}

export async function fetchInventoryLogs(): Promise<InventoryLog[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("inventory_logs")
    .select(
      "id, inventory_item_id, item_name, action_type, summary, before_snapshot, after_snapshot, actor_id, is_undone, created_at"
    )
    .order("created_at", { ascending: false })
    .limit(60);
  if (error) throw error;
  return (data ?? []) as InventoryLog[];
}

export interface CalendarMonthPayload {
  events: CalendarEvent[];
  returnPlans: ReturnPlan[];
}

export async function fetchCalendarMonth(
  year: number,
  month: number
): Promise<CalendarMonthPayload> {
  const supabase = createClient();
  const { startStr, endStr } = getMonthRange(year, month);
  const [evRes, rpRes] = await Promise.all([
    supabase
      .from("calendar_events")
      .select("*")
      .lte("event_date", endStr)
      .or(`end_date.is.null,end_date.gte.${startStr}`)
      .order("event_date", { ascending: true }),
    supabase
      .from("return_plans")
      .select("*")
      .gte("plan_date", startStr)
      .lte("plan_date", endStr),
  ]);
  if (evRes.error) throw evRes.error;
  if (rpRes.error) throw rpRes.error;

  const events = ((evRes.data ?? []) as CalendarEvent[]).filter((ev) => {
    const evEnd = ev.end_date ?? ev.event_date;
    return ev.event_date <= endStr && evEnd >= startStr;
  });

  return {
    events,
    returnPlans: (rpRes.data ?? []) as ReturnPlan[],
  };
}

export async function fetchBudgetMonth(
  year: number,
  month: number
): Promise<Transaction[]> {
  const supabase = createClient();
  const { startStr, endStr } = getMonthRange(year, month);
  const { data, error } = await supabase
    .from("transactions")
    .select("*")
    .gte("transaction_date", startStr)
    .lte("transaction_date", endStr)
    .order("transaction_date", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as Transaction[];
}

export interface BudgetSharedPayload {
  unsettledShared: Transaction[];
  settlements: Settlement[];
  recurring: RecurringExpense[];
  recurringLinks: RecurringExpenseAccountLink[];
}

export async function fetchBudgetShared(
  myUserId: string
): Promise<BudgetSharedPayload> {
  const supabase = createClient();
  const [unsettledRes, settlementsRes, recurringRes, recurringLinksRes] =
    await Promise.all([
      supabase
        .from("transactions")
        .select("*")
        .eq("scope", "shared")
        .eq("type", "expense")
        .is("settlement_id", null)
        .order("transaction_date", { ascending: false }),
      supabase
        .from("settlements")
        .select("*")
        .order("settled_on", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(30),
      supabase
        .from("recurring_expenses")
        .select("*")
        .order("is_active", { ascending: false })
        .order("day_of_month", { ascending: true }),
      supabase
        .from("recurring_expense_account_links")
        .select("*")
        .eq("user_id", myUserId),
    ]);

  if (unsettledRes.error) throw unsettledRes.error;
  if (settlementsRes.error) throw settlementsRes.error;
  if (recurringRes.error) throw recurringRes.error;
  if (recurringLinksRes.error) throw recurringLinksRes.error;

  return {
    unsettledShared: (unsettledRes.data ?? []) as Transaction[],
    settlements: (settlementsRes.data ?? []) as Settlement[],
    recurring: (recurringRes.data ?? []) as RecurringExpense[],
    recurringLinks: (recurringLinksRes.data ??
      []) as RecurringExpenseAccountLink[],
  };
}

export interface PersonalAccountsPayload {
  accounts: Account[];
  myTransactions: Pick<Transaction, "id" | "user_id" | "type" | "amount">[];
  txLinks: TransactionAccountLink[];
  transfers: AccountTransfer[];
  adjustments: AccountAdjustment[];
  settlementLinks: SettlementAccountLink[];
  balanceMap: Record<string, number>;
  totalBalance: number;
}

export async function fetchPersonalAccountsData(
  myUserId: string
): Promise<PersonalAccountsPayload> {
  const supabase = createClient();
  const [balanceData, myTxRes] = await Promise.all([
    loadPersonalBalanceData(supabase, myUserId),
    supabase
      .from("transactions")
      .select("id, user_id, type, amount")
      .eq("user_id", myUserId),
  ]);
  if (myTxRes.error) throw myTxRes.error;

  return {
    ...balanceData,
    myTransactions: (myTxRes.data ?? []) as PersonalAccountsPayload["myTransactions"],
  };
}

export async function fetchNotificationSettings(
  myUserId: string
): Promise<NotificationSettings> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("notification_settings")
    .select("*")
    .eq("user_id", myUserId)
    .maybeSingle();
  if (error) throw error;

  const raw = data as Partial<NotificationSettings> | null;
  return {
    user_id: myUserId,
    notify_return_change: raw?.notify_return_change ?? true,
    notify_chore_assigned: raw?.notify_chore_assigned ?? true,
    notify_shopping_added: raw?.notify_shopping_added ?? true,
    notify_board_post: raw?.notify_board_post ?? true,
    return_change_mode:
      raw?.return_change_mode ??
      (raw?.notify_return_change === false ? "off" : "instant"),
    chore_assigned_mode:
      raw?.chore_assigned_mode ??
      (raw?.notify_chore_assigned === false ? "off" : "instant"),
    shopping_added_mode:
      raw?.shopping_added_mode ??
      (raw?.notify_shopping_added === false ? "off" : "instant"),
    board_post_mode:
      raw?.board_post_mode ??
      (raw?.notify_board_post === false ? "off" : "instant"),
    quiet_hours_enabled: raw?.quiet_hours_enabled ?? false,
    quiet_start: formatTimeShort(raw?.quiet_start ?? null) || "23:00",
    quiet_end: formatTimeShort(raw?.quiet_end ?? null) || "07:00",
    remind_morning: raw?.remind_morning ?? true,
    remind_evening: raw?.remind_evening ?? true,
    remind_month_end: raw?.remind_month_end ?? true,
    created_at: raw?.created_at ?? new Date().toISOString(),
    updated_at: raw?.updated_at ?? new Date().toISOString(),
  };
}
