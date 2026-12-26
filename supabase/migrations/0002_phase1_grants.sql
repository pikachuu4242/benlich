-- ============================================================
-- Phase 1 Table Grants (least privilege + RLS)
-- ============================================================

-- スキーマ利用権限
grant usage on schema public to authenticated, service_role;

-- 1. allowed_users: クライアントからは完全遮断（anon / authenticated から REVOKE）
revoke all on table public.allowed_users from public, anon, authenticated;
grant all on table public.allowed_users to service_role;

-- 2. profiles: authenticated は SELECT / UPDATE のみ（INSERT / DELETE は拒否）
revoke all on table public.profiles from public, anon, authenticated;
grant select, update on table public.profiles to authenticated;
grant all on table public.profiles to service_role;

-- 3. その他 Phase 1 テーブル: authenticated は CRUD（RLS で厳密制御）、anon は全拒否
revoke all on table
  public.notification_settings,
  public.push_subscriptions,
  public.return_plans,
  public.chore_categories,
  public.chores,
  public.chore_logs,
  public.shopping_items
from public, anon, authenticated;

grant select, insert, update, delete on table
  public.notification_settings,
  public.push_subscriptions,
  public.return_plans,
  public.chore_categories,
  public.chores,
  public.chore_logs,
  public.shopping_items
to authenticated;

grant all on table
  public.notification_settings,
  public.push_subscriptions,
  public.return_plans,
  public.chore_categories,
  public.chores,
  public.chore_logs,
  public.shopping_items
to service_role;

-- 認可判定関数の実行権限
revoke all on function public.is_allowed_user() from public, anon;
grant execute on function public.is_allowed_user() to authenticated, service_role;
