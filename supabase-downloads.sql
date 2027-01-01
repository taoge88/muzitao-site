-- muzitao.cn 下载页：工具目录（名称/说明/分类/下载链接/是否公开）
-- 用法：Supabase 后台（记账项目 income-ledger）→ SQL Editor → 粘贴全部 → Run
-- 可重复执行。下载链接只存数据库，不进公开仓库/网页源码。
-- RLS：未登录/非管理员只能查 is_public=true 的行，私人工具链接查不到；管理员可全部读写。
create table if not exists public.site_downloads (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  description text not null default '' check (char_length(description) <= 500),
  category text not null default '' check (char_length(category) <= 40),
  url text not null check (url ~ '^https?://' and char_length(url) <= 1000),
  is_public boolean not null default false,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists site_downloads_sort_idx on public.site_downloads (sort, created_at);
alter table public.site_downloads enable row level security;

drop policy if exists site_downloads_select_public on public.site_downloads;
create policy site_downloads_select_public on public.site_downloads
  for select to anon, authenticated
  using (is_public = true);

drop policy if exists site_downloads_admin_all on public.site_downloads;
create policy site_downloads_admin_all on public.site_downloads
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

grant select on public.site_downloads to anon, authenticated;
grant insert, update, delete on public.site_downloads to authenticated;

notify pgrst, 'reload schema';
