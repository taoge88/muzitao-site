-- 我的小说：管理员私人进度（签约/后台状态），只有记账管理员能读能改
-- 用法：Supabase 后台（记账项目 income-ledger）→ SQL Editor → 粘贴全部 → Run
-- 可重复执行。私人内容只存数据库，不进公开仓库/网页源码。
create table if not exists public.novel_admin_notes (
  id int primary key check (id = 1),
  content text not null default '',
  updated_at timestamptz not null default now()
);
insert into public.novel_admin_notes (id, content) values (1, '')
on conflict (id) do nothing;
alter table public.novel_admin_notes enable row level security;
drop policy if exists novel_admin_notes_admin_all on public.novel_admin_notes;
create policy novel_admin_notes_admin_all on public.novel_admin_notes
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
notify pgrst, 'reload schema';
