-- ============================================================
-- 0006: Phase 4 定期 Push 通知・まとめ通知キュー・二重送信防止ログ
-- ============================================================

-- 1. notification_settings: 定期リマインドの個別 ON/OFF カラム追加
--    ※ 既存の RLS ポリシー（本人のみ）および authenticated CRUD GRANT をそのまま継承
alter table public.notification_settings
  add column if not exists remind_morning boolean not null default true,
  add column if not exists remind_evening boolean not null default true,
  add column if not exists remind_month_end boolean not null default true;

-- 2. notification_queue: まとめ通知（digest）キュー（service_role 専用）
create table if not exists public.notification_queue (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  event_type text not null
    check (event_type in ('return_change', 'chore_assigned', 'shopping_added', 'board_post')),
  title text not null,
  body text not null,
  url text not null default '/',
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_notification_queue_unsent
  on public.notification_queue (recipient_id, created_at asc)
  where sent_at is null;

alter table public.notification_queue enable row level security;

revoke all on table public.notification_queue from public, anon, authenticated;
grant all on table public.notification_queue to service_role;

-- 3. notification_dispatch_logs: 定期通知の二重送信防止ログ（service_role 専用）
create table if not exists public.notification_dispatch_logs (
  id uuid primary key default gen_random_uuid(),
  dispatch_key text not null unique,
  slot text not null check (slot in ('morning', 'evening', 'month_end')),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  sent_count integer not null default 0 check (sent_count >= 0),
  created_at timestamptz not null default now()
);

create index if not exists idx_notification_dispatch_logs_created_at
  on public.notification_dispatch_logs (created_at desc);

alter table public.notification_dispatch_logs enable row level security;

revoke all on table public.notification_dispatch_logs from public, anon, authenticated;
grant all on table public.notification_dispatch_logs to service_role;
