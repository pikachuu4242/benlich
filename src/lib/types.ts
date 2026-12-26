export type ReturnPlanStatus = "time" | "home" | "no_dinner" | "undecided";

export type RecurrenceType =
  | "none"
  | "daily"
  | "weekly"
  | "monthly"
  | "interval_days";

export type ChoreStatus = "open" | "completed";

export type ShoppingPriority = "high" | "normal" | "low";

export type ShoppingScope = "shared" | "personal";

export type PushNotifyEvent =
  | "return_change"
  | "chore_assigned"
  | "shopping_added"
  | "board_post";

export type NotificationMode = "instant" | "digest" | "off";

export type InventoryCategory =
  | "fridge"
  | "freezer"
  | "pantry"
  | "seasoning"
  | "daily";

export type InventoryQuantityMode = "gram" | "count" | "level";

export type StockLevel = "full" | "low" | "empty";

export type InventoryLogActionType =
  | "create"
  | "update"
  | "consume"
  | "bulk_consume"
  | "freeze"
  | "delete"
  | "undo";

export type CalendarEventType =
  | "absence"
  | "guest"
  | "garbage"
  | "house"
  | "other";

export type AccountType = "cash" | "bank" | "credit" | "emoney" | "other";

export type TransactionScope = "shared" | "personal";

export type TransactionType = "expense" | "income";

export type SettlementDirection = "out" | "in";

export interface Profile {
  id: string;
  email: string;
  display_name: string;
  created_at: string;
  updated_at: string;
}

export interface NotificationSettings {
  user_id: string;
  notify_return_change: boolean;
  notify_chore_assigned: boolean;
  notify_shopping_added: boolean;
  notify_board_post: boolean;
  return_change_mode: NotificationMode;
  chore_assigned_mode: NotificationMode;
  shopping_added_mode: NotificationMode;
  board_post_mode: NotificationMode;
  quiet_hours_enabled: boolean;
  quiet_start: string;
  quiet_end: string;
  remind_morning: boolean;
  remind_evening: boolean;
  remind_month_end: boolean;
  created_at: string;
  updated_at: string;
}

export interface PushSubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  user_agent: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReturnPlan {
  id: string;
  user_id: string;
  plan_date: string;
  status: ReturnPlanStatus;
  return_time: string | null;
  needs_dinner: boolean | null;
  note: string;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ChoreCategory {
  id: string;
  name: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface Chore {
  id: string;
  title: string;
  category_id: string | null;
  assignee_id: string | null;
  due_date: string | null;
  recurrence_type: RecurrenceType;
  recurrence_interval: number | null;
  memo: string;
  status: ChoreStatus;
  completed_at: string | null;
  completed_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ChoreLog {
  id: string;
  chore_id: string | null;
  chore_title: string;
  category_name: string | null;
  completed_by: string;
  completed_at: string;
  generated_next_chore_id: string | null;
}

export interface ShoppingItem {
  id: string;
  name: string;
  normalized_name: string;
  quantity: number;
  unit: string;
  assignee_id: string | null;
  priority: ShoppingPriority;
  scope: ShoppingScope;
  user_id: string;
  is_purchased: boolean;
  purchased_at: string | null;
  purchased_by: string | null;
  note: string;
  created_at: string;
  updated_at: string;
}

export interface BoardPost {
  id: string;
  author_id: string;
  recipient_id: string | null;
  body: string;
  is_pinned: boolean;
  read_by: string | null;
  read_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ItemDictionary {
  id: string;
  name: string;
  normalized_name: string;
  category: InventoryCategory;
  quantity_mode: InventoryQuantityMode;
  default_quantity: number | null;
  unit_label: string;
  default_expiry_days: number | null;
  freezer_expiry_days: number | null;
  is_favorite: boolean;
  purchase_count: number;
  created_at: string;
  updated_at: string;
}

export interface InventoryItem {
  id: string;
  dictionary_id: string | null;
  name: string;
  normalized_name: string;
  category: InventoryCategory;
  quantity_mode: InventoryQuantityMode;
  quantity: number | null;
  unit_label: string;
  stock_level: StockLevel | null;
  purchased_on: string;
  expires_on: string | null;
  is_frozen: boolean;
  memo: string;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface PurchaseHistory {
  id: string;
  inventory_item_id: string | null;
  dictionary_id: string | null;
  item_name: string;
  normalized_name: string;
  category: InventoryCategory;
  quantity_mode: InventoryQuantityMode;
  quantity: number | null;
  unit_label: string;
  purchased_on: string;
  purchased_by: string | null;
  memo: string;
  created_at: string;
}

export interface InventoryLogSnapshot {
  id: string;
  dictionary_id: string | null;
  name: string;
  category: InventoryCategory;
  quantity_mode: InventoryQuantityMode;
  quantity: number | null;
  unit_label: string;
  stock_level: StockLevel | null;
  purchased_on: string;
  expires_on: string | null;
  is_frozen: boolean;
  memo: string;
}

export interface InventoryLog {
  id: string;
  inventory_item_id: string | null;
  item_name: string;
  action_type: InventoryLogActionType;
  summary: string;
  before_snapshot: InventoryLogSnapshot | null;
  after_snapshot: InventoryLogSnapshot | null;
  actor_id: string;
  is_undone: boolean;
  created_at: string;
}

export type CalendarEventScope = "shared" | "personal";

export interface CalendarEvent {
  id: string;
  title: string;
  event_date: string;
  end_date: string | null;
  event_type: CalendarEventType;
  scope: CalendarEventScope;
  owner_id: string | null;
  is_all_day: boolean;
  start_time: string | null;
  memo: string;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Account {
  id: string;
  user_id: string;
  name: string;
  account_type: AccountType;
  initial_balance: number;
  sort_order: number;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface Settlement {
  id: string;
  settled_on: string;
  from_user_id: string;
  to_user_id: string;
  amount: number;
  period_label: string;
  note: string;
  created_by: string | null;
  created_at: string;
}

export interface SettlementAccountLink {
  id: string;
  settlement_id: string;
  user_id: string;
  account_id: string;
  direction: SettlementDirection;
  amount: number;
  created_at: string;
  updated_at: string;
}

export interface RecurringExpense {
  id: string;
  user_id: string;
  scope: TransactionScope;
  title: string;
  category: string;
  amount: number;
  day_of_month: number;
  payer_ratio: number;
  is_active: boolean;
  last_generated_month: string | null;
  memo: string;
  created_at: string;
  updated_at: string;
}

export interface RecurringExpenseAccountLink {
  recurring_expense_id: string;
  user_id: string;
  account_id: string;
  created_at: string;
  updated_at: string;
}

export interface Transaction {
  id: string;
  user_id: string;
  scope: TransactionScope;
  type: TransactionType;
  transaction_date: string;
  amount: number;
  title: string;
  category: string;
  payer_ratio: number;
  settlement_id: string | null;
  recurring_expense_id: string | null;
  recurring_month: string | null;
  memo: string;
  created_at: string;
  updated_at: string;
}

export interface TransactionAccountLink {
  transaction_id: string;
  user_id: string;
  account_id: string;
  created_at: string;
  updated_at: string;
}

export interface AccountTransfer {
  id: string;
  user_id: string;
  from_account_id: string;
  to_account_id: string;
  amount: number;
  transferred_on: string;
  memo: string;
  created_at: string;
  updated_at: string;
}

export interface AccountAdjustment {
  id: string;
  user_id: string;
  account_id: string;
  delta_amount: number;
  adjusted_on: string;
  memo: string;
  created_at: string;
  updated_at: string;
}

export interface ReturnCandidate {
  key: string;
  label: string;
  sublabel?: string;
  status: ReturnPlanStatus;
  return_time: string | null;
  needs_dinner: boolean | null;
  isFrequent?: boolean;
  count?: number;
}
