-- muzitao.cn 免费访问统计：Supabase 自建 site_visits 表
-- 用法：Supabase 后台（记账项目 income-ledger）→ SQL Editor → 粘贴全部 → Run
-- 可重复执行。匿名访客只能写入一条访问记录，读不到任何数据；只有管理员能看统计。
create table if not exists public.site_visits (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  path text not null,
  page_title text not null default '',
  referrer text not null default '',
  visitor_id text not null,
  session_id text not null default '',
  user_agent text not null default '',
  language text not null default '',
  screen text not null default ''
);
create index if not exists site_visits_created_at_idx on public.site_visits (created_at desc);
create index if not exists site_visits_visitor_idx on public.site_visits (visitor_id);
alter table public.site_visits enable row level security;

drop policy if exists site_visits_insert_any on public.site_visits;
create policy site_visits_insert_any on public.site_visits
  for insert to anon, authenticated
  with check (
    char_length(path) between 1 and 200
    and char_length(page_title) <= 120
    and char_length(referrer) <= 300
    and visitor_id ~ '^[A-Za-z0-9-]{8,64}$'
    and char_length(session_id) <= 64
    and char_length(user_agent) <= 300
    and char_length(language) <= 20
    and char_length(screen) <= 20
  );

drop policy if exists site_visits_select_admin on public.site_visits;
create policy site_visits_select_admin on public.site_visits
  for select to authenticated
  using (public.is_admin());

grant insert on public.site_visits to anon, authenticated;
grant select on public.site_visits to authenticated;
revoke update, delete on public.site_visits from anon, authenticated;

notify pgrst, 'reload schema';
