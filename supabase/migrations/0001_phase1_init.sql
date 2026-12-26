-- ============================================================
-- Phase 1 Initial Schema & RLS Policies
-- 二人用生活アプリ (2名限定)
-- ============================================================

-- 拡張機能
create extension if not exists pgcrypto;

-- ------------------------------------------------------------
-- 共通: updated_at 自動更新トリガー関数
-- ------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ------------------------------------------------------------
-- 1. allowed_users（許可メールアドレス管理テーブル）
--    ※ クライアントからは完全非公開（RLS有効・ポリシーなし）
-- ------------------------------------------------------------
create table public.allowed_users (
  email text primary key,
  default_display_name text not null,
  created_at timestamptz not null default now(),
  constraint allowed_users_email_lowercase check (email = lower(btrim(email)))
);

alter table public.allowed_users enable row level security;
-- ポリシー未定義 = anon / authenticated からの SELECT/INSERT/UPDATE/DELETE はすべて拒否

-- ------------------------------------------------------------
-- 2. profiles（ユーザープロフィール）
-- ------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique,
  display_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_email_lowercase check (email = lower(btrim(email))),
  constraint profiles_display_name_not_empty check (char_length(btrim(display_name)) between 1 and 30)
);

create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- email 改ざん防止トリガー
create or replace function public.prevent_profile_email_change()
returns trigger
language plpgsql
as $$
begin
  if new.email is distinct from old.email then
    raise exception 'Email cannot be modified' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger trg_profiles_prevent_email_change
  before update on public.profiles
  for each row execute function public.prevent_profile_email_change();

alter table public.profiles enable row level security;

-- ------------------------------------------------------------
-- 認可判定関数 & auth.users トリガー
-- ------------------------------------------------------------

-- RLS 用: 現在のログインユーザーが許可2名のいずれかであるかを厳密に判定
create or replace function public.is_allowed_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    auth.uid() is not null
    and exists (
      select 1
      from public.allowed_users a
      where a.email = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.email = lower(coalesce(auth.jwt() ->> 'email', ''))
    );
$$;

revoke all on function public.is_allowed_user() from public;
grant execute on function public.is_allowed_user() to authenticated;

-- 新規サインアップ時: allowed_users にないメールは DB レベルで登録拒否
create or replace function public.check_allowed_user_on_signup()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.email is null or not exists (
    select 1
    from public.allowed_users
    where email = lower(btrim(new.email))
  ) then
    raise exception 'Access denied: email is not in allowed_users.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_auth_users_check_allowed on auth.users;
create trigger trg_auth_users_check_allowed
  before insert on auth.users
  for each row execute function public.check_allowed_user_on_signup();

-- ------------------------------------------------------------
-- 3. notification_settings（個人データ: 通知設定）
-- ------------------------------------------------------------
create table public.notification_settings (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  notify_return_change boolean not null default true,
  notify_chore_assigned boolean not null default true,
  notify_shopping_added boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_notification_settings_updated_at
  before update on public.notification_settings
  for each row execute function public.set_updated_at();

alter table public.notification_settings enable row level security;

-- 新規ユーザー作成後: profiles と notification_settings を自動生成
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_default_name text;
begin
  select default_display_name into v_default_name
  from public.allowed_users
  where email = lower(btrim(new.email));

  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    lower(btrim(new.email)),
    coalesce(v_default_name, split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;

  insert into public.notification_settings (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists trg_auth_users_handle_new on auth.users;
create trigger trg_auth_users_handle_new
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ------------------------------------------------------------
-- 4. push_subscriptions（個人データ: Web Push 購読情報）
-- ------------------------------------------------------------
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_push_subscriptions_user_id on public.push_subscriptions (user_id);

create trigger trg_push_subscriptions_updated_at
  before update on public.push_subscriptions
  for each row execute function public.set_updated_at();

alter table public.push_subscriptions enable row level security;

-- ------------------------------------------------------------
-- 5. return_plans（共有データ: 帰宅時刻・夕食要否）
-- ------------------------------------------------------------
create table public.return_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  plan_date date not null,
  status text not null check (status in ('time', 'no_dinner', 'undecided')),
  return_time time,
  needs_dinner boolean,
  note text not null default '',
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint return_plans_user_date_unique unique (user_id, plan_date),
  constraint return_plans_time_required check (
    (status = 'time' and return_time is not null)
    or (status in ('no_dinner', 'undecided'))
  )
);

create index idx_return_plans_plan_date on public.return_plans (plan_date desc);
create index idx_return_plans_user_date on public.return_plans (user_id, plan_date desc);

create trigger trg_return_plans_updated_at
  before update on public.return_plans
  for each row execute function public.set_updated_at();

alter table public.return_plans enable row level security;

-- ------------------------------------------------------------
-- 6. chore_categories（共有データ: 家事ジャンル）
-- ------------------------------------------------------------
create table public.chore_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chore_categories_name_not_empty check (char_length(btrim(name)) between 1 and 30)
);

create trigger trg_chore_categories_updated_at
  before update on public.chore_categories
  for each row execute function public.set_updated_at();

alter table public.chore_categories enable row level security;

-- 初期ジャンル投入
insert into public.chore_categories (name, sort_order)
values
  ('風呂', 1),
  ('キッチン', 2),
  ('ゴミ出し', 3),
  ('洗濯', 4),
  ('買い出し', 5)
on conflict (name) do nothing;

-- ------------------------------------------------------------
-- 7. chores（共有データ: 家事タスク）
-- ------------------------------------------------------------
create table public.chores (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  category_id uuid references public.chore_categories (id) on delete set null,
  assignee_id uuid references public.profiles (id) on delete set null, -- NULL = どちらでも
  due_date date,
  recurrence_type text not null default 'none'
    check (recurrence_type in ('none', 'daily', 'weekly', 'monthly', 'interval_days')),
  recurrence_interval integer
    check (
      (recurrence_type = 'interval_days' and recurrence_interval is not null and recurrence_interval >= 1)
      or (recurrence_type <> 'interval_days' and recurrence_interval is null)
    ),
  memo text not null default '',
  status text not null default 'open' check (status in ('open', 'completed')),
  completed_at timestamptz,
  completed_by uuid references public.profiles (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chores_title_not_empty check (char_length(btrim(title)) between 1 and 100)
);

create index idx_chores_status_due on public.chores (status, due_date asc nulls last);
create index idx_chores_assignee on public.chores (assignee_id, status);

create trigger trg_chores_updated_at
  before update on public.chores
  for each row execute function public.set_updated_at();

alter table public.chores enable row level security;

-- ------------------------------------------------------------
-- 8. chore_logs（共有データ: 家事完了履歴・取り消し用）
-- ------------------------------------------------------------
create table public.chore_logs (
  id uuid primary key default gen_random_uuid(),
  chore_id uuid references public.chores (id) on delete set null,
  chore_title text not null,
  category_name text,
  completed_by uuid not null references public.profiles (id) on delete cascade,
  completed_at timestamptz not null default now(),
  generated_next_chore_id uuid references public.chores (id) on delete set null
);

create index idx_chore_logs_completed_at on public.chore_logs (completed_at desc);

alter table public.chore_logs enable row level security;

-- ------------------------------------------------------------
-- 9. shopping_items（共有 / 個人混在: 買い物リスト）
-- ------------------------------------------------------------
create table public.shopping_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  normalized_name text generated always as (lower(btrim(name))) stored,
  quantity numeric(10, 2) not null default 1 check (quantity > 0),
  unit text not null default '個',
  assignee_id uuid references public.profiles (id) on delete set null, -- NULL = どちらでも
  priority text not null default 'normal' check (priority in ('high', 'normal', 'low')),
  scope text not null default 'shared' check (scope in ('shared', 'personal')),
  user_id uuid not null references public.profiles (id) on delete cascade, -- 作成者兼 personal 時の所有者
  is_purchased boolean not null default false,
  purchased_at timestamptz,
  purchased_by uuid references public.profiles (id) on delete set null,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shopping_items_name_not_empty check (char_length(btrim(name)) between 1 and 100)
);

create index idx_shopping_items_active on public.shopping_items (is_purchased, scope, priority, created_at desc);
create index idx_shopping_items_dup_check on public.shopping_items (normalized_name, scope, is_purchased);

create trigger trg_shopping_items_updated_at
  before update on public.shopping_items
  for each row execute function public.set_updated_at();

-- user_id 改ざん防止トリガー（所有者変更を禁止）
create or replace function public.prevent_shopping_item_user_id_change()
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

create trigger trg_shopping_items_prevent_user_id_change
  before update on public.shopping_items
  for each row execute function public.prevent_shopping_item_user_id_change();

alter table public.shopping_items enable row level security;

-- ============================================================
-- RLS ポリシー定義
-- ============================================================

-- 1) profiles（許可2名は相互参照可、更新は本人のみ）
create policy "profiles_select_allowed"
  on public.profiles for select
  to authenticated
  using (public.is_allowed_user());

create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (public.is_allowed_user() and id = auth.uid())
  with check (public.is_allowed_user() and id = auth.uid());

-- 2) notification_settings（個人データ: 本人のみ）
create policy "notification_settings_select_own"
  on public.notification_settings for select
  to authenticated
  using (public.is_allowed_user() and user_id = auth.uid());

create policy "notification_settings_insert_own"
  on public.notification_settings for insert
  to authenticated
  with check (public.is_allowed_user() and user_id = auth.uid());

create policy "notification_settings_update_own"
  on public.notification_settings for update
  to authenticated
  using (public.is_allowed_user() and user_id = auth.uid())
  with check (public.is_allowed_user() and user_id = auth.uid());

create policy "notification_settings_delete_own"
  on public.notification_settings for delete
  to authenticated
  using (public.is_allowed_user() and user_id = auth.uid());

-- 3) push_subscriptions（個人データ: 本人のみ）
create policy "push_subscriptions_select_own"
  on public.push_subscriptions for select
  to authenticated
  using (public.is_allowed_user() and user_id = auth.uid());

create policy "push_subscriptions_insert_own"
  on public.push_subscriptions for insert
  to authenticated
  with check (public.is_allowed_user() and user_id = auth.uid());

create policy "push_subscriptions_update_own"
  on public.push_subscriptions for update
  to authenticated
  using (public.is_allowed_user() and user_id = auth.uid())
  with check (public.is_allowed_user() and user_id = auth.uid());

create policy "push_subscriptions_delete_own"
  on public.push_subscriptions for delete
  to authenticated
  using (public.is_allowed_user() and user_id = auth.uid());

-- 4) return_plans（共有データ: 許可2名とも閲覧・編集可）
create policy "return_plans_all_allowed"
  on public.return_plans for all
  to authenticated
  using (public.is_allowed_user())
  with check (public.is_allowed_user());

-- 5) chore_categories（共有データ: 許可2名とも閲覧・編集可）
create policy "chore_categories_all_allowed"
  on public.chore_categories for all
  to authenticated
  using (public.is_allowed_user())
  with check (public.is_allowed_user());

-- 6) chores（共有データ: 許可2名とも閲覧・編集可）
create policy "chores_all_allowed"
  on public.chores for all
  to authenticated
  using (public.is_allowed_user())
  with check (public.is_allowed_user());

-- 7) chore_logs（共有データ: 許可2名とも閲覧・編集可）
create policy "chore_logs_all_allowed"
  on public.chore_logs for all
  to authenticated
  using (public.is_allowed_user())
  with check (public.is_allowed_user());

-- 8) shopping_items（共有 / 個人混在: 共有は2人とも可、個人は本人のみ）
create policy "shopping_items_select_policy"
  on public.shopping_items for select
  to authenticated
  using (
    public.is_allowed_user()
    and (scope = 'shared' or user_id = auth.uid())
  );

create policy "shopping_items_insert_policy"
  on public.shopping_items for insert
  to authenticated
  with check (
    public.is_allowed_user()
    and user_id = auth.uid()
  );

create policy "shopping_items_update_policy"
  on public.shopping_items for update
  to authenticated
  using (
    public.is_allowed_user()
    and (scope = 'shared' or user_id = auth.uid())
  )
  with check (
    public.is_allowed_user()
    and (scope = 'shared' or user_id = auth.uid())
  );

create policy "shopping_items_delete_policy"
  on public.shopping_items for delete
  to authenticated
  using (
    public.is_allowed_user()
    and (scope = 'shared' or user_id = auth.uid())
  );

-- ============================================================
-- 初期設定: 許可する2名のメールアドレスを登録してください（小文字）
-- ※ 実際のメールアドレスに書き換えて Supabase SQL Editor で実行します
-- ============================================================
-- insert into public.allowed_users (email, default_display_name)
-- values
--   ('user1@example.com', 'ユーザーA'),
--   ('user2@example.com', 'ユーザーB')
-- on conflict (email) do update
--   set default_display_name = excluded.default_display_name;
