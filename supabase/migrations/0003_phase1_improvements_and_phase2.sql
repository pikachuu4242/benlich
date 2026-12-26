-- ============================================================
-- 0003: Phase 1 改善（伝言板・通知設定追加） & Phase 2（在庫管理・共有カレンダー）
-- ============================================================

-- ------------------------------------------------------------
-- 1. notification_settings: 伝言板通知設定カラム追加
-- ------------------------------------------------------------
alter table public.notification_settings
  add column if not exists notify_board_post boolean not null default true;

-- ------------------------------------------------------------
-- 2. board_posts（共有データ: 伝言板・伝言メモ）
-- ------------------------------------------------------------
create table public.board_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles (id) on delete cascade,
  recipient_id uuid references public.profiles (id) on delete set null, -- NULL = 全員/メモ, 指定あり = 相手宛て
  body text not null,
  is_pinned boolean not null default false,
  read_by uuid references public.profiles (id) on delete set null,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint board_posts_body_length check (char_length(btrim(body)) between 1 and 500)
);

create index idx_board_posts_pinned_created on public.board_posts (is_pinned desc, created_at desc);

create trigger trg_board_posts_updated_at
  before update on public.board_posts
  for each row execute function public.set_updated_at();

create or replace function public.prevent_board_post_author_change()
returns trigger
language plpgsql
as $$
begin
  if new.author_id is distinct from old.author_id then
    raise exception 'author_id cannot be modified' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger trg_board_posts_prevent_author_change
  before update on public.board_posts
  for each row execute function public.prevent_board_post_author_change();

alter table public.board_posts enable row level security;

-- ------------------------------------------------------------
-- 3. item_dictionary（共有データ: 品名辞書）
--    品名 → カテゴリ・管理単位・期限目安・定番量・冷凍時目安
-- ------------------------------------------------------------
create table public.item_dictionary (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  normalized_name text generated always as (lower(btrim(name))) stored,
  category text not null check (category in ('fridge', 'freezer', 'pantry', 'seasoning', 'daily')),
  quantity_mode text not null check (quantity_mode in ('gram', 'count', 'level')),
  default_quantity numeric(10, 2) check (default_quantity is null or default_quantity > 0),
  unit_label text not null default '個',
  default_expiry_days integer check (default_expiry_days is null or default_expiry_days >= 0),
  freezer_expiry_days integer check (freezer_expiry_days is null or freezer_expiry_days >= 0),
  is_favorite boolean not null default true,
  purchase_count integer not null default 0 check (purchase_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint item_dictionary_name_not_empty check (char_length(btrim(name)) between 1 and 100),
  constraint item_dictionary_normalized_unique unique (normalized_name)
);

create index idx_item_dictionary_fav_count on public.item_dictionary (is_favorite desc, purchase_count desc, updated_at desc);

create trigger trg_item_dictionary_updated_at
  before update on public.item_dictionary
  for each row execute function public.set_updated_at();

alter table public.item_dictionary enable row level security;

-- ------------------------------------------------------------
-- 4. inventory_items（共有データ: 在庫品目）
-- ------------------------------------------------------------
create table public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  dictionary_id uuid references public.item_dictionary (id) on delete set null,
  name text not null,
  normalized_name text generated always as (lower(btrim(name))) stored,
  category text not null check (category in ('fridge', 'freezer', 'pantry', 'seasoning', 'daily')),
  quantity_mode text not null check (quantity_mode in ('gram', 'count', 'level')),
  quantity numeric(10, 2) check (quantity is null or quantity >= 0),
  unit_label text not null default '個',
  stock_level text check (stock_level is null or stock_level in ('full', 'low', 'empty')),
  purchased_on date not null,
  expires_on date,
  is_frozen boolean not null default false,
  memo text not null default '',
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint inventory_items_name_not_empty check (char_length(btrim(name)) between 1 and 100),
  constraint inventory_items_quantity_mode_valid check (
    (quantity_mode in ('gram', 'count') and quantity is not null)
    or (quantity_mode = 'level' and stock_level is not null)
  )
);

create index idx_inventory_items_category on public.inventory_items (category, expires_on asc nulls last);
create index idx_inventory_items_expires on public.inventory_items (expires_on asc nulls last);

create trigger trg_inventory_items_updated_at
  before update on public.inventory_items
  for each row execute function public.set_updated_at();

alter table public.inventory_items enable row level security;

-- ------------------------------------------------------------
-- 5. purchase_histories（共有データ: 購入履歴）
-- ------------------------------------------------------------
create table public.purchase_histories (
  id uuid primary key default gen_random_uuid(),
  inventory_item_id uuid references public.inventory_items (id) on delete set null,
  dictionary_id uuid references public.item_dictionary (id) on delete set null,
  item_name text not null,
  normalized_name text generated always as (lower(btrim(item_name))) stored,
  category text not null check (category in ('fridge', 'freezer', 'pantry', 'seasoning', 'daily')),
  quantity_mode text not null check (quantity_mode in ('gram', 'count', 'level')),
  quantity numeric(10, 2),
  unit_label text not null default '個',
  purchased_on date not null,
  purchased_by uuid references public.profiles (id) on delete set null,
  memo text not null default '',
  created_at timestamptz not null default now(),
  constraint purchase_histories_name_not_empty check (char_length(btrim(item_name)) between 1 and 100)
);

create index idx_purchase_histories_name_date on public.purchase_histories (normalized_name, purchased_on desc);
create index idx_purchase_histories_date on public.purchase_histories (purchased_on desc);

alter table public.purchase_histories enable row level security;

-- ------------------------------------------------------------
-- 6. inventory_logs（共有データ: 在庫操作履歴・取り消し用スナップショット）
-- ------------------------------------------------------------
create table public.inventory_logs (
  id uuid primary key default gen_random_uuid(),
  inventory_item_id uuid references public.inventory_items (id) on delete set null,
  item_name text not null,
  action_type text not null check (action_type in ('create', 'update', 'consume', 'bulk_consume', 'freeze', 'delete', 'undo')),
  summary text not null,
  before_snapshot jsonb,
  after_snapshot jsonb,
  actor_id uuid not null references public.profiles (id) on delete cascade,
  is_undone boolean not null default false,
  created_at timestamptz not null default now()
);

create index idx_inventory_logs_created_at on public.inventory_logs (created_at desc);

alter table public.inventory_logs enable row level security;

-- ------------------------------------------------------------
-- 7. calendar_events（共有データ: 家の予定カレンダー）
-- ------------------------------------------------------------
create table public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  event_date date not null,
  end_date date,
  event_type text not null default 'other' check (event_type in ('absence', 'guest', 'garbage', 'house', 'other')),
  is_all_day boolean not null default true,
  start_time time,
  memo text not null default '',
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint calendar_events_title_not_empty check (char_length(btrim(title)) between 1 and 100),
  constraint calendar_events_end_after_start check (end_date is null or end_date >= event_date)
);

create index idx_calendar_events_date on public.calendar_events (event_date asc);

create trigger trg_calendar_events_updated_at
  before update on public.calendar_events
  for each row execute function public.set_updated_at();

alter table public.calendar_events enable row level security;

-- ============================================================
-- RLS ポリシー定義（全テーブル: 許可2名のみ）
-- ============================================================

-- board_posts（共有データ・作成時は本人のみ author_id 指定可）
create policy "board_posts_select_allowed"
  on public.board_posts for select
  to authenticated
  using (public.is_allowed_user());

create policy "board_posts_insert_allowed"
  on public.board_posts for insert
  to authenticated
  with check (public.is_allowed_user() and author_id = auth.uid());

create policy "board_posts_update_allowed"
  on public.board_posts for update
  to authenticated
  using (public.is_allowed_user())
  with check (public.is_allowed_user());

create policy "board_posts_delete_allowed"
  on public.board_posts for delete
  to authenticated
  using (public.is_allowed_user());

-- item_dictionary（共有データ）
create policy "item_dictionary_all_allowed"
  on public.item_dictionary for all
  to authenticated
  using (public.is_allowed_user())
  with check (public.is_allowed_user());

-- inventory_items（共有データ）
create policy "inventory_items_all_allowed"
  on public.inventory_items for all
  to authenticated
  using (public.is_allowed_user())
  with check (public.is_allowed_user());

-- purchase_histories（共有データ）
create policy "purchase_histories_all_allowed"
  on public.purchase_histories for all
  to authenticated
  using (public.is_allowed_user())
  with check (public.is_allowed_user());

-- inventory_logs（共有データ）
create policy "inventory_logs_all_allowed"
  on public.inventory_logs for all
  to authenticated
  using (public.is_allowed_user())
  with check (public.is_allowed_user());

-- calendar_events（共有データ）
create policy "calendar_events_all_allowed"
  on public.calendar_events for all
  to authenticated
  using (public.is_allowed_user())
  with check (public.is_allowed_user());

-- ============================================================
-- テーブル GRANT（authenticated: CRUD / service_role: ALL / anon: REVOKE）
-- ============================================================
revoke all on table
  public.board_posts,
  public.item_dictionary,
  public.inventory_items,
  public.purchase_histories,
  public.inventory_logs,
  public.calendar_events
from public, anon, authenticated;

grant select, insert, update, delete on table
  public.board_posts,
  public.item_dictionary,
  public.inventory_items,
  public.purchase_histories,
  public.inventory_logs,
  public.calendar_events
to authenticated;

grant all on table
  public.board_posts,
  public.item_dictionary,
  public.inventory_items,
  public.purchase_histories,
  public.inventory_logs,
  public.calendar_events
to service_role;
