-- ============================================================
-- 0005: 帰宅予定「在宅(home)」追加 & カレンダー個人予定(privacy)対応
-- ============================================================

-- ------------------------------------------------------------
-- 1. return_plans: status に 'home'（在宅）を追加
--    ※ return_time は 'time' のみ必須、'home'/'no_dinner'/'undecided' は NULL 許容
-- ------------------------------------------------------------
alter table public.return_plans
  drop constraint if exists return_plans_status_check,
  drop constraint if exists return_plans_time_required;

alter table public.return_plans
  add constraint return_plans_status_check
    check (status in ('time', 'home', 'no_dinner', 'undecided')),
  add constraint return_plans_time_required
    check (
      (status = 'time' and return_time is not null)
      or (status in ('home', 'no_dinner', 'undecided'))
    );

-- ------------------------------------------------------------
-- 2. calendar_events: 共有(対象別色分け) + 個人(非公開) 対応
-- ------------------------------------------------------------
alter table public.calendar_events
  add column if not exists scope text not null default 'shared',
  add column if not exists owner_id uuid references public.profiles (id) on delete set null;

alter table public.calendar_events
  drop constraint if exists calendar_events_scope_check,
  drop constraint if exists calendar_events_personal_requires_owner;

alter table public.calendar_events
  add constraint calendar_events_scope_check
    check (scope in ('shared', 'personal')),
  add constraint calendar_events_personal_requires_owner
    check (scope = 'shared' or owner_id is not null);

create index if not exists idx_calendar_events_scope_date
  on public.calendar_events (scope, event_date asc);

create index if not exists idx_calendar_events_owner_date
  on public.calendar_events (owner_id, event_date asc)
  where owner_id is not null;

-- 乗っ取り・改ざん防止トリガー:
--   1) created_by の書き換え禁止
--   2) 共有予定 → 個人予定への変更は作成者本人のみ許可（他人の共有予定を隠蔽不可）
create or replace function public.protect_calendar_event_update()
returns trigger
language plpgsql
as $$
begin
  if new.created_by is distinct from old.created_by then
    raise exception 'created_by cannot be modified' using errcode = '42501';
  end if;

  if old.scope = 'shared' and new.scope = 'personal' then
    if old.created_by is distinct from (select auth.uid())
       or new.owner_id is distinct from (select auth.uid()) then
      raise exception 'Only the creator can change a shared event to personal' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_calendar_events_protect_update on public.calendar_events;
create trigger trg_calendar_events_protect_update
  before update on public.calendar_events
  for each row execute function public.protect_calendar_event_update();

-- RLS ポリシー更新（InitPlan 最適化・個人予定は本人のみ閲覧/編集/削除可）
drop policy if exists "calendar_events_all_allowed" on public.calendar_events;
drop policy if exists "calendar_events_select_policy" on public.calendar_events;
drop policy if exists "calendar_events_insert_policy" on public.calendar_events;
drop policy if exists "calendar_events_update_policy" on public.calendar_events;
drop policy if exists "calendar_events_delete_policy" on public.calendar_events;

create policy "calendar_events_select_policy"
  on public.calendar_events for select
  to authenticated
  using (
    (select public.is_allowed_user())
    and (scope = 'shared' or owner_id = (select auth.uid()))
  );

create policy "calendar_events_insert_policy"
  on public.calendar_events for insert
  to authenticated
  with check (
    (select public.is_allowed_user())
    and (created_by is null or created_by = (select auth.uid()))
    and (scope = 'shared' or owner_id = (select auth.uid()))
  );

create policy "calendar_events_update_policy"
  on public.calendar_events for update
  to authenticated
  using (
    (select public.is_allowed_user())
    and (scope = 'shared' or owner_id = (select auth.uid()))
  )
  with check (
    (select public.is_allowed_user())
    and (scope = 'shared' or owner_id = (select auth.uid()))
  );

create policy "calendar_events_delete_policy"
  on public.calendar_events for delete
  to authenticated
  using (
    (select public.is_allowed_user())
    and (scope = 'shared' or owner_id = (select auth.uid()))
  );

-- GRANT の明示確認（anon 遮断・authenticated CRUD・service_role ALL）
revoke all on table public.return_plans, public.calendar_events
  from public, anon, authenticated;

grant select, insert, update, delete on table public.return_plans, public.calendar_events
  to authenticated;

grant all on table public.return_plans, public.calendar_events
  to service_role;
