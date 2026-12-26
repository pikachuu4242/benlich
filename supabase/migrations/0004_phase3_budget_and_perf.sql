-- ============================================================
-- 0004: Phase 3（家計簿・割り勘・精算・個人口座・通知詳細設定）
--       ＆ 既存 RLS InitPlan 最適化・インデックス追加
-- ============================================================

-- ------------------------------------------------------------
-- 0. 認可判定関数の高速化（InitPlan 対応）
-- ------------------------------------------------------------
create or replace function public.is_allowed_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    (select auth.uid()) is not null
    and exists (
      select 1
      from public.allowed_users a
      where a.email = lower(coalesce((select auth.jwt()) ->> 'email', ''))
    )
    and exists (
      select 1
      from public.profiles p
      where p.id = (select auth.uid())
        and p.email = lower(coalesce((select auth.jwt()) ->> 'email', ''))
    );
$$;

revoke all on function public.is_allowed_user() from public, anon;
grant execute on function public.is_allowed_user() to authenticated, service_role;

-- 共通: user_id 改ざん防止トリガー関数
create or replace function public.prevent_user_id_change()
returns trigger
language plpgsql
as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'user_id cannot be modified' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ------------------------------------------------------------
-- 1. notification_settings: 通知モード（即時/まとめ/オフ）＆静かな時間帯
-- ------------------------------------------------------------
alter table public.notification_settings
  add column if not exists return_change_mode text not null default 'instant'
    check (return_change_mode in ('instant', 'digest', 'off')),
  add column if not exists chore_assigned_mode text not null default 'instant'
    check (chore_assigned_mode in ('instant', 'digest', 'off')),
  add column if not exists shopping_added_mode text not null default 'instant'
    check (shopping_added_mode in ('instant', 'digest', 'off')),
  add column if not exists board_post_mode text not null default 'instant'
    check (board_post_mode in ('instant', 'digest', 'off')),
  add column if not exists quiet_hours_enabled boolean not null default false,
  add column if not exists quiet_start time not null default '23:00',
  add column if not exists quiet_end time not null default '07:00';

-- 既存 boolean 設定値をモードへ同期
update public.notification_settings
set
  return_change_mode = case when notify_return_change then 'instant' else 'off' end,
  chore_assigned_mode = case when notify_chore_assigned then 'instant' else 'off' end,
  shopping_added_mode = case when notify_shopping_added then 'instant' else 'off' end,
  board_post_mode = case when notify_board_post then 'instant' else 'off' end;

-- ------------------------------------------------------------
-- 2. accounts（個人データ: 個人口座・初期残高）
-- ------------------------------------------------------------
create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null,
  account_type text not null default 'bank'
    check (account_type in ('cash', 'bank', 'credit', 'emoney', 'other')),
  initial_balance integer not null default 0,
  sort_order integer not null default 0,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint accounts_name_not_empty check (char_length(btrim(name)) between 1 and 50)
);

create index idx_accounts_user_sort on public.accounts (user_id, is_archived, sort_order, created_at);

create trigger trg_accounts_updated_at
  before update on public.accounts
  for each row execute function public.set_updated_at();

create trigger trg_accounts_prevent_user_id_change
  before update on public.accounts
  for each row execute function public.prevent_user_id_change();

alter table public.accounts enable row level security;

-- 共通: 指定された account_id が NEW.user_id 本人の口座であることを検証
create or replace function public.verify_own_account_link()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.accounts a
    where a.id = new.account_id and a.user_id = new.user_id
  ) then
    raise exception 'Account does not belong to user' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ------------------------------------------------------------
-- 3. settlements（共有データ: 精算履歴 ※口座情報は含まない）
-- ------------------------------------------------------------
create table public.settlements (
  id uuid primary key default gen_random_uuid(),
  settled_on date not null,
  from_user_id uuid not null references public.profiles (id) on delete cascade,
  to_user_id uuid not null references public.profiles (id) on delete cascade,
  amount integer not null check (amount > 0),
  period_label text not null default '',
  note text not null default '',
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint settlements_different_users check (from_user_id <> to_user_id)
);

create index idx_settlements_settled_on on public.settlements (settled_on desc, created_at desc);

alter table public.settlements enable row level security;

-- ------------------------------------------------------------
-- 4. settlement_account_links（個人データ: 精算と個人口座の紐付け）
-- ------------------------------------------------------------
create table public.settlement_account_links (
  id uuid primary key default gen_random_uuid(),
  settlement_id uuid not null references public.settlements (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  direction text not null check (direction in ('out', 'in')),
  amount integer not null check (amount > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint settlement_account_links_unique unique (settlement_id, user_id)
);

create index idx_settlement_account_links_user on public.settlement_account_links (user_id, account_id);

create trigger trg_settlement_account_links_updated_at
  before update on public.settlement_account_links
  for each row execute function public.set_updated_at();

create trigger trg_settlement_account_links_prevent_user_id_change
  before update on public.settlement_account_links
  for each row execute function public.prevent_user_id_change();

create trigger trg_settlement_account_links_verify_account
  before insert or update on public.settlement_account_links
  for each row execute function public.verify_own_account_link();

alter table public.settlement_account_links enable row level security;

-- ------------------------------------------------------------
-- 5. recurring_expenses（共有/個人混在: 固定費テンプレート）
-- ------------------------------------------------------------
create table public.recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  scope text not null default 'shared' check (scope in ('shared', 'personal')),
  title text not null,
  category text not null default '固定費',
  amount integer not null check (amount > 0),
  day_of_month smallint not null default 1 check (day_of_month between 1 and 31),
  payer_ratio smallint not null default 50 check (payer_ratio between 0 and 100),
  is_active boolean not null default true,
  last_generated_month text check (last_generated_month is null or last_generated_month ~ '^\d{4}-\d{2}$'),
  memo text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint recurring_expenses_title_not_empty check (char_length(btrim(title)) between 1 and 100),
  constraint recurring_expenses_category_not_empty check (char_length(btrim(category)) between 1 and 30)
);

create index idx_recurring_expenses_active on public.recurring_expenses (user_id, is_active);

create trigger trg_recurring_expenses_updated_at
  before update on public.recurring_expenses
  for each row execute function public.set_updated_at();

create trigger trg_recurring_expenses_prevent_user_id_change
  before update on public.recurring_expenses
  for each row execute function public.prevent_user_id_change();

alter table public.recurring_expenses enable row level security;

-- ------------------------------------------------------------
-- 6. recurring_expense_account_links（個人データ: 固定費と個人口座の紐付け）
-- ------------------------------------------------------------
create table public.recurring_expense_account_links (
  recurring_expense_id uuid not null references public.recurring_expenses (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (recurring_expense_id, user_id)
);

create or replace function public.verify_own_recurring_account_link()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.accounts a
    where a.id = new.account_id and a.user_id = new.user_id
  ) then
    raise exception 'Account does not belong to user' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.recurring_expenses r
    where r.id = new.recurring_expense_id and r.user_id = new.user_id
  ) then
    raise exception 'Recurring expense does not belong to user' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger trg_recurring_expense_account_links_updated_at
  before update on public.recurring_expense_account_links
  for each row execute function public.set_updated_at();

create trigger trg_recurring_expense_account_links_prevent_user_id_change
  before update on public.recurring_expense_account_links
  for each row execute function public.prevent_user_id_change();

create trigger trg_recurring_expense_account_links_verify_account
  before insert or update on public.recurring_expense_account_links
  for each row execute function public.verify_own_recurring_account_link();

alter table public.recurring_expense_account_links enable row level security;

-- ------------------------------------------------------------
-- 7. transactions（共有費 / 個人費 / 個人収入 ※口座情報は別テーブル分離）
-- ------------------------------------------------------------
create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  scope text not null default 'shared' check (scope in ('shared', 'personal')),
  type text not null default 'expense' check (type in ('expense', 'income')),
  transaction_date date not null,
  amount integer not null check (amount > 0),
  title text not null,
  category text not null default 'その他',
  payer_ratio smallint not null default 50 check (payer_ratio between 0 and 100),
  settlement_id uuid references public.settlements (id) on delete set null,
  recurring_expense_id uuid references public.recurring_expenses (id) on delete set null,
  recurring_month text check (recurring_month is null or recurring_month ~ '^\d{4}-\d{2}$'),
  memo text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint transactions_title_not_empty check (char_length(btrim(title)) between 1 and 100),
  constraint transactions_category_not_empty check (char_length(btrim(category)) between 1 and 30),
  constraint transactions_income_must_be_personal check (
    type = 'expense' or (type = 'income' and scope = 'personal')
  ),
  constraint transactions_settled_must_be_shared check (
    scope = 'shared' or settlement_id is null
  )
);

create index idx_transactions_date_scope on public.transactions (transaction_date desc, scope);
create index idx_transactions_unsettled_shared on public.transactions (scope, settlement_id)
  where scope = 'shared' and type = 'expense' and settlement_id is null;
create index idx_transactions_user_date on public.transactions (user_id, transaction_date desc);

-- 固定費の同月二重生成を DB レベルで完全防止
create unique index uq_transactions_recurring_month
  on public.transactions (recurring_expense_id, recurring_month)
  where recurring_expense_id is not null and recurring_month is not null;

create trigger trg_transactions_updated_at
  before update on public.transactions
  for each row execute function public.set_updated_at();

create trigger trg_transactions_prevent_user_id_change
  before update on public.transactions
  for each row execute function public.prevent_user_id_change();

alter table public.transactions enable row level security;

-- ------------------------------------------------------------
-- 8. transaction_account_links（個人データ: 収支と個人口座の紐付け）
--    ※ 自分の口座 かつ 自分が払った/受け取った transactions にのみ紐付け可
-- ------------------------------------------------------------
create table public.transaction_account_links (
  transaction_id uuid not null references public.transactions (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (transaction_id, user_id)
);

create index idx_transaction_account_links_user_account
  on public.transaction_account_links (user_id, account_id);

create or replace function public.verify_own_transaction_account_link()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.accounts a
    where a.id = new.account_id and a.user_id = new.user_id
  ) then
    raise exception 'Account does not belong to user' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.transactions t
    where t.id = new.transaction_id and t.user_id = new.user_id
  ) then
    raise exception 'Transaction does not belong to user' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger trg_transaction_account_links_updated_at
  before update on public.transaction_account_links
  for each row execute function public.set_updated_at();

create trigger trg_transaction_account_links_prevent_user_id_change
  before update on public.transaction_account_links
  for each row execute function public.prevent_user_id_change();

create trigger trg_transaction_account_links_verify_owner
  before insert or update on public.transaction_account_links
  for each row execute function public.verify_own_transaction_account_link();

alter table public.transaction_account_links enable row level security;

-- ------------------------------------------------------------
-- 9. account_transfers（個人データ: 口座間振替）
-- ------------------------------------------------------------
create table public.account_transfers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  from_account_id uuid not null references public.accounts (id) on delete cascade,
  to_account_id uuid not null references public.accounts (id) on delete cascade,
  amount integer not null check (amount > 0),
  transferred_on date not null,
  memo text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint account_transfers_different_accounts check (from_account_id <> to_account_id)
);

create index idx_account_transfers_user_date on public.account_transfers (user_id, transferred_on desc);

create or replace function public.verify_own_transfer_accounts()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.accounts a
    where a.id = new.from_account_id and a.user_id = new.user_id
  ) or not exists (
    select 1 from public.accounts a
    where a.id = new.to_account_id and a.user_id = new.user_id
  ) then
    raise exception 'Transfer accounts must belong to user' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger trg_account_transfers_updated_at
  before update on public.account_transfers
  for each row execute function public.set_updated_at();

create trigger trg_account_transfers_prevent_user_id_change
  before update on public.account_transfers
  for each row execute function public.prevent_user_id_change();

create trigger trg_account_transfers_verify_accounts
  before insert or update on public.account_transfers
  for each row execute function public.verify_own_transfer_accounts();

alter table public.account_transfers enable row level security;

-- ------------------------------------------------------------
-- 10. account_adjustments（個人データ: 残高調整）
-- ------------------------------------------------------------
create table public.account_adjustments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  delta_amount integer not null check (delta_amount <> 0),
  adjusted_on date not null,
  memo text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_account_adjustments_user_date on public.account_adjustments (user_id, adjusted_on desc);

create trigger trg_account_adjustments_updated_at
  before update on public.account_adjustments
  for each row execute function public.set_updated_at();

create trigger trg_account_adjustments_prevent_user_id_change
  before update on public.account_adjustments
  for each row execute function public.prevent_user_id_change();

create trigger trg_account_adjustments_verify_account
  before insert or update on public.account_adjustments
  for each row execute function public.verify_own_account_link();

alter table public.account_adjustments enable row level security;

-- ============================================================
-- Phase 3 RLS ポリシー定義（全ポリシー InitPlan 最適化済み）
-- ============================================================

-- accounts（個人データ）
create policy "accounts_own_all"
  on public.accounts for all
  to authenticated
  using ((select public.is_allowed_user()) and user_id = (select auth.uid()))
  with check ((select public.is_allowed_user()) and user_id = (select auth.uid()));

-- settlements（共有データ）
create policy "settlements_allowed_all"
  on public.settlements for all
  to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));

-- settlement_account_links（個人データ）
create policy "settlement_account_links_own_all"
  on public.settlement_account_links for all
  to authenticated
  using ((select public.is_allowed_user()) and user_id = (select auth.uid()))
  with check ((select public.is_allowed_user()) and user_id = (select auth.uid()));

-- recurring_expenses（共有 / 個人混在）
create policy "recurring_expenses_select"
  on public.recurring_expenses for select
  to authenticated
  using (
    (select public.is_allowed_user())
    and (scope = 'shared' or user_id = (select auth.uid()))
  );

create policy "recurring_expenses_insert"
  on public.recurring_expenses for insert
  to authenticated
  with check (
    (select public.is_allowed_user())
    and user_id = (select auth.uid())
  );

create policy "recurring_expenses_update"
  on public.recurring_expenses for update
  to authenticated
  using (
    (select public.is_allowed_user())
    and (scope = 'shared' or user_id = (select auth.uid()))
  )
  with check (
    (select public.is_allowed_user())
    and (scope = 'shared' or user_id = (select auth.uid()))
  );

create policy "recurring_expenses_delete"
  on public.recurring_expenses for delete
  to authenticated
  using (
    (select public.is_allowed_user())
    and (scope = 'shared' or user_id = (select auth.uid()))
  );

-- recurring_expense_account_links（個人データ）
create policy "recurring_expense_account_links_own_all"
  on public.recurring_expense_account_links for all
  to authenticated
  using ((select public.is_allowed_user()) and user_id = (select auth.uid()))
  with check ((select public.is_allowed_user()) and user_id = (select auth.uid()));

-- transactions（共有費の代理登録を許可、個人費・個人収入は本人のみ）
create policy "transactions_select"
  on public.transactions for select
  to authenticated
  using (
    (select public.is_allowed_user())
    and (scope = 'shared' or user_id = (select auth.uid()))
  );

create policy "transactions_insert"
  on public.transactions for insert
  to authenticated
  with check (
    (select public.is_allowed_user())
    and (
      user_id = (select auth.uid())
      or (scope = 'shared' and type = 'expense')
    )
  );

create policy "transactions_update"
  on public.transactions for update
  to authenticated
  using (
    (select public.is_allowed_user())
    and (scope = 'shared' or user_id = (select auth.uid()))
  )
  with check (
    (select public.is_allowed_user())
    and (scope = 'shared' or user_id = (select auth.uid()))
  );

create policy "transactions_delete"
  on public.transactions for delete
  to authenticated
  using (
    (select public.is_allowed_user())
    and (scope = 'shared' or user_id = (select auth.uid()))
  );

-- transaction_account_links（個人データ）
create policy "transaction_account_links_own_all"
  on public.transaction_account_links for all
  to authenticated
  using ((select public.is_allowed_user()) and user_id = (select auth.uid()))
  with check ((select public.is_allowed_user()) and user_id = (select auth.uid()));

-- account_transfers（個人データ）
create policy "account_transfers_own_all"
  on public.account_transfers for all
  to authenticated
  using ((select public.is_allowed_user()) and user_id = (select auth.uid()))
  with check ((select public.is_allowed_user()) and user_id = (select auth.uid()));

-- account_adjustments（個人データ）
create policy "account_adjustments_own_all"
  on public.account_adjustments for all
  to authenticated
  using ((select public.is_allowed_user()) and user_id = (select auth.uid()))
  with check ((select public.is_allowed_user()) and user_id = (select auth.uid()));

-- ============================================================
-- Phase 3 テーブル GRANT（authenticated: CRUD / service_role: ALL / anon: REVOKE）
-- ============================================================
revoke all on table
  public.accounts,
  public.settlements,
  public.settlement_account_links,
  public.recurring_expenses,
  public.recurring_expense_account_links,
  public.transactions,
  public.transaction_account_links,
  public.account_transfers,
  public.account_adjustments
from public, anon, authenticated;

grant select, insert, update, delete on table
  public.accounts,
  public.settlements,
  public.settlement_account_links,
  public.recurring_expenses,
  public.recurring_expense_account_links,
  public.transactions,
  public.transaction_account_links,
  public.account_transfers,
  public.account_adjustments
to authenticated;

grant all on table
  public.accounts,
  public.settlements,
  public.settlement_account_links,
  public.recurring_expenses,
  public.recurring_expense_account_links,
  public.transactions,
  public.transaction_account_links,
  public.account_transfers,
  public.account_adjustments
to service_role;

-- ============================================================
-- 既存 Phase 1 / 2 RLS ポリシーの InitPlan 最適化 ＆ 追加インデックス
-- ============================================================
drop policy if exists "profiles_select_allowed" on public.profiles;
create policy "profiles_select_allowed"
  on public.profiles for select to authenticated
  using ((select public.is_allowed_user()));

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update to authenticated
  using ((select public.is_allowed_user()) and id = (select auth.uid()))
  with check ((select public.is_allowed_user()) and id = (select auth.uid()));

drop policy if exists "notification_settings_select_own" on public.notification_settings;
drop policy if exists "notification_settings_insert_own" on public.notification_settings;
drop policy if exists "notification_settings_update_own" on public.notification_settings;
drop policy if exists "notification_settings_delete_own" on public.notification_settings;
drop policy if exists "notification_settings_own_all" on public.notification_settings;
create policy "notification_settings_own_all"
  on public.notification_settings for all to authenticated
  using ((select public.is_allowed_user()) and user_id = (select auth.uid()))
  with check ((select public.is_allowed_user()) and user_id = (select auth.uid()));

drop policy if exists "push_subscriptions_select_own" on public.push_subscriptions;
drop policy if exists "push_subscriptions_insert_own" on public.push_subscriptions;
drop policy if exists "push_subscriptions_update_own" on public.push_subscriptions;
drop policy if exists "push_subscriptions_delete_own" on public.push_subscriptions;
drop policy if exists "push_subscriptions_own_all" on public.push_subscriptions;
create policy "push_subscriptions_own_all"
  on public.push_subscriptions for all to authenticated
  using ((select public.is_allowed_user()) and user_id = (select auth.uid()))
  with check ((select public.is_allowed_user()) and user_id = (select auth.uid()));

drop policy if exists "return_plans_all_allowed" on public.return_plans;
create policy "return_plans_all_allowed"
  on public.return_plans for all to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));

drop policy if exists "chore_categories_all_allowed" on public.chore_categories;
create policy "chore_categories_all_allowed"
  on public.chore_categories for all to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));

drop policy if exists "chores_all_allowed" on public.chores;
create policy "chores_all_allowed"
  on public.chores for all to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));

drop policy if exists "chore_logs_all_allowed" on public.chore_logs;
create policy "chore_logs_all_allowed"
  on public.chore_logs for all to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));

drop policy if exists "shopping_items_select_policy" on public.shopping_items;
drop policy if exists "shopping_items_insert_policy" on public.shopping_items;
drop policy if exists "shopping_items_update_policy" on public.shopping_items;
drop policy if exists "shopping_items_delete_policy" on public.shopping_items;
create policy "shopping_items_select_policy"
  on public.shopping_items for select to authenticated
  using ((select public.is_allowed_user()) and (scope = 'shared' or user_id = (select auth.uid())));
create policy "shopping_items_insert_policy"
  on public.shopping_items for insert to authenticated
  with check ((select public.is_allowed_user()) and user_id = (select auth.uid()));
create policy "shopping_items_update_policy"
  on public.shopping_items for update to authenticated
  using ((select public.is_allowed_user()) and (scope = 'shared' or user_id = (select auth.uid())))
  with check ((select public.is_allowed_user()) and (scope = 'shared' or user_id = (select auth.uid())));
create policy "shopping_items_delete_policy"
  on public.shopping_items for delete to authenticated
  using ((select public.is_allowed_user()) and (scope = 'shared' or user_id = (select auth.uid())));

drop policy if exists "board_posts_select_allowed" on public.board_posts;
drop policy if exists "board_posts_insert_allowed" on public.board_posts;
drop policy if exists "board_posts_update_allowed" on public.board_posts;
drop policy if exists "board_posts_delete_allowed" on public.board_posts;
create policy "board_posts_select_allowed"
  on public.board_posts for select to authenticated
  using ((select public.is_allowed_user()));
create policy "board_posts_insert_allowed"
  on public.board_posts for insert to authenticated
  with check ((select public.is_allowed_user()) and author_id = (select auth.uid()));
create policy "board_posts_update_allowed"
  on public.board_posts for update to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));
create policy "board_posts_delete_allowed"
  on public.board_posts for delete to authenticated
  using ((select public.is_allowed_user()));

drop policy if exists "item_dictionary_all_allowed" on public.item_dictionary;
create policy "item_dictionary_all_allowed"
  on public.item_dictionary for all to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));

drop policy if exists "inventory_items_all_allowed" on public.inventory_items;
create policy "inventory_items_all_allowed"
  on public.inventory_items for all to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));

drop policy if exists "purchase_histories_all_allowed" on public.purchase_histories;
create policy "purchase_histories_all_allowed"
  on public.purchase_histories for all to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));

drop policy if exists "inventory_logs_all_allowed" on public.inventory_logs;
create policy "inventory_logs_all_allowed"
  on public.inventory_logs for all to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));

drop policy if exists "calendar_events_all_allowed" on public.calendar_events;
create policy "calendar_events_all_allowed"
  on public.calendar_events for all to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));

-- 追加パフォーマンス用部分インデックス
create index if not exists idx_board_posts_unread
  on public.board_posts (author_id, created_at desc)
  where read_at is null;

create index if not exists idx_inventory_items_expiring_active
  on public.inventory_items (expires_on asc)
  where expires_on is not null;
