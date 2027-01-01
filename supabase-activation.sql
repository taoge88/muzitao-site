-- 木子Tao 超级站 激活码自助领取系统 建表脚本
-- 用法：Supabase 后台 → SQL Editor → New query → 粘贴本文件全部 → Run
-- 前置：已执行记账的 supabase-approval.sql（profiles 表 + is_admin() 函数已存在）
-- 可重复执行，不动记账数据。激活码只存数据库，前端/公开仓库里没有任何码。

-- 1) 线路（三条：沙捐 / 榜一 / 超级码）
create table if not exists public.act_lines (
  id text primary key,
  name text not null,
  enabled boolean not null default true,
  sort int not null default 0
);
insert into public.act_lines (id, name, enabled, sort) values
  ('shajuan', '沙捐', true, 1),
  ('bangyi', '榜一', true, 2),
  ('chaoji', '超级码', true, 3)
on conflict (id) do nothing;

-- 2) 全局设置（只有一行）：每人每线路每日限领、每日总限额（0=不限）、公告
create table if not exists public.act_settings (
  id int primary key check (id = 1),
  per_user_daily int not null default 5,
  daily_total int not null default 0,
  notice text not null default ''
);
insert into public.act_settings (id) values (1) on conflict (id) do nothing;

-- 3) 激活码申请资料（与记账审核分开：批准领码不等于批准记账）
create table if not exists public.act_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null default '',
  approved boolean not null default false,
  created_at timestamptz not null default now()
);

-- 4) 每用户每线路限领（管理员在申请审核页设置；没设置时用全局 per_user_daily）
create table if not exists public.act_user_limits (
  user_id uuid not null references auth.users (id) on delete cascade,
  line_id text not null references public.act_lines (id),
  daily_limit int not null default 5,
  primary key (user_id, line_id)
);

-- 5) 导入记录
create table if not exists public.act_imports (
  id uuid primary key default gen_random_uuid(),
  line_id text not null references public.act_lines (id),
  code_count int not null default 0,
  created_by uuid,
  created_at timestamptz not null default now()
);

-- 6) 码库（核心：普通用户无权直接读，领取走 act_claim 函数）
create table if not exists public.act_codes (
  id uuid primary key default gen_random_uuid(),
  line_id text not null references public.act_lines (id),
  code text not null unique,
  status text not null default 'available' check (status in ('available','claimed')),
  claimed_by uuid,
  claimed_at timestamptz,
  import_id uuid references public.act_imports (id),
  created_at timestamptz not null default now()
);
create index if not exists act_codes_line_status_idx on public.act_codes (line_id, status);

-- 7) 领取记录
create table if not exists public.act_claims (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  email text not null default '',
  line_id text not null references public.act_lines (id),
  code text not null,
  claimed_at timestamptz not null default now()
);
create index if not exists act_claims_user_idx on public.act_claims (user_id, claimed_at desc);
create index if not exists act_claims_time_idx on public.act_claims (claimed_at desc);

-- 8) 辅助函数
create or replace function public.act_today_start()
returns timestamptz language sql stable as $$
  select ((now() at time zone 'Asia/Shanghai')::date)::timestamp at time zone 'Asia/Shanghai';
$$;

create or replace function public.act_is_approved()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.act_profiles where user_id = auth.uid() and approved = true
  );
$$;

create or replace function public.act_mask_email(p_email text)
returns text language sql immutable as $$
  select case when p_email is null or p_email = '' then '用户'
    else left(split_part(p_email, '@', 1), 2) || '***' end;
$$;

-- 9) 领取一个（后台核对审核/开关/限领，锁一行码防并发重复发）
create or replace function public.act_claim(p_line text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_settings public.act_settings%rowtype;
  v_line public.act_lines%rowtype;
  v_limit int;
  v_my_today int;
  v_total_today int;
  v_code public.act_codes%rowtype;
  v_email text;
begin
  if auth.uid() is null then raise exception '请先登录'; end if;
  if not public.act_is_approved() then raise exception '账号还没通过审核，不能领取'; end if;
  select * into v_line from public.act_lines where id = p_line;
  if not found then raise exception '线路不存在'; end if;
  if not v_line.enabled then raise exception '这条线路暂时关闭'; end if;
  select * into v_settings from public.act_settings where id = 1;
  select count(*) into v_total_today from public.act_claims
    where claimed_at >= public.act_today_start();
  if v_settings.daily_total > 0 and v_total_today >= v_settings.daily_total then
    raise exception '今日总限额已满，明天再来';
  end if;
  select daily_limit into v_limit from public.act_user_limits
    where user_id = auth.uid() and line_id = p_line;
  if v_limit is null then v_limit := v_settings.per_user_daily; end if;
  select count(*) into v_my_today from public.act_claims
    where user_id = auth.uid() and line_id = p_line
      and claimed_at >= public.act_today_start();
  if v_limit > 0 and v_my_today >= v_limit then
    raise exception '这条线路你今天已领满（每日限领 % 个）', v_limit;
  end if;
  select * into v_code from public.act_codes
    where line_id = p_line and status = 'available'
    order by created_at asc
    for update skip locked
    limit 1;
  if not found then raise exception '这条线路库存已空，等管理员补码'; end if;
  update public.act_codes
    set status = 'claimed', claimed_by = auth.uid(), claimed_at = now()
    where id = v_code.id;
  v_email := coalesce(auth.jwt() ->> 'email', '');
  insert into public.act_claims (user_id, email, line_id, code)
    values (auth.uid(), v_email, p_line, v_code.code);
  return v_code.code;
end;
$$;

-- 10) 线路库存/今日已领（只回汇总，不回码）
create or replace function public.act_line_stats()
returns table (line_id text, name text, enabled boolean, available bigint,
               claimed_today bigint, my_today bigint, my_limit int)
language sql stable security definer set search_path = public as $$
  select l.id, l.name, l.enabled,
    (select count(*) from public.act_codes c where c.line_id = l.id and c.status = 'available'),
    (select count(*) from public.act_claims k where k.line_id = l.id and k.claimed_at >= public.act_today_start()),
    (select count(*) from public.act_claims k where k.line_id = l.id and k.user_id = auth.uid() and k.claimed_at >= public.act_today_start()),
    coalesce((select daily_limit from public.act_user_limits u where u.user_id = auth.uid() and u.line_id = l.id),
             (select per_user_daily from public.act_settings where id = 1))
  from public.act_lines l
  where auth.uid() is not null
  order by l.sort;
$$;

-- 11) 排行榜汇总
create or replace function public.act_totals()
returns table (total_claimed bigint, today_claimed bigint, available bigint, participants bigint)
language sql stable security definer set search_path = public as $$
  select
    (select count(*) from public.act_claims),
    (select count(*) from public.act_claims where claimed_at >= public.act_today_start()),
    (select count(*) from public.act_codes where status = 'available'),
    (select count(distinct user_id) from public.act_claims)
  where auth.uid() is not null;
$$;

create or replace function public.act_leaderboard(p_period text, p_line text)
returns table (display_name text, total bigint)
language sql stable security definer set search_path = public as $$
  select public.act_mask_email(max(k.email)), count(*)
  from public.act_claims k
  where auth.uid() is not null
    and (p_period <> 'today' or k.claimed_at >= public.act_today_start())
    and (p_line is null or p_line = '' or k.line_id = p_line)
  group by k.user_id
  order by count(*) desc, max(k.claimed_at) asc
  limit 50;
$$;

create or replace function public.act_recent_claims(p_limit int)
returns table (claimed_at timestamptz, line_name text, display_name text)
language sql stable security definer set search_path = public as $$
  select k.claimed_at, l.name, public.act_mask_email(k.email)
  from public.act_claims k join public.act_lines l on l.id = k.line_id
  where auth.uid() is not null
  order by k.claimed_at desc
  limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;

revoke execute on function public.act_claim(text) from public;
revoke execute on function public.act_line_stats() from public;
revoke execute on function public.act_totals() from public;
revoke execute on function public.act_leaderboard(text, text) from public;
revoke execute on function public.act_recent_claims(int) from public;
revoke execute on function public.act_is_approved() from public;
grant execute on function public.act_claim(text) to authenticated;
grant execute on function public.act_line_stats() to authenticated;
grant execute on function public.act_totals() to authenticated;
grant execute on function public.act_leaderboard(text, text) to authenticated;
grant execute on function public.act_recent_claims(int) to authenticated;
grant execute on function public.act_is_approved() to authenticated;

-- 12) RLS
alter table public.act_lines enable row level security;
alter table public.act_settings enable row level security;
alter table public.act_profiles enable row level security;
alter table public.act_user_limits enable row level security;
alter table public.act_imports enable row level security;
alter table public.act_codes enable row level security;
alter table public.act_claims enable row level security;

grant select, insert, update, delete on public.act_lines, public.act_settings,
  public.act_profiles, public.act_user_limits, public.act_imports,
  public.act_codes, public.act_claims to authenticated;

-- 线路/设置：登录可看（名称、开关、公告、限额），只有管理员可改
drop policy if exists act_lines_select on public.act_lines;
drop policy if exists act_lines_admin on public.act_lines;
create policy act_lines_select on public.act_lines for select to authenticated using (true);
create policy act_lines_admin on public.act_lines for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists act_settings_select on public.act_settings;
drop policy if exists act_settings_admin on public.act_settings;
create policy act_settings_select on public.act_settings for select to authenticated using (true);
create policy act_settings_admin on public.act_settings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- 申请资料：本人看自己/建待审核申请；管理员看全部、改、删
drop policy if exists act_profiles_select on public.act_profiles;
drop policy if exists act_profiles_insert on public.act_profiles;
drop policy if exists act_profiles_admin on public.act_profiles;
create policy act_profiles_select on public.act_profiles for select to authenticated
  using (auth.uid() = user_id or public.is_admin());
create policy act_profiles_insert on public.act_profiles for insert to authenticated
  with check (auth.uid() = user_id and approved = false
    and lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));
create policy act_profiles_admin on public.act_profiles for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- 限领/导入/码库：只有管理员（码库普通用户完全读不到）
drop policy if exists act_user_limits_admin on public.act_user_limits;
create policy act_user_limits_admin on public.act_user_limits for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists act_imports_admin on public.act_imports;
create policy act_imports_admin on public.act_imports for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists act_codes_admin on public.act_codes;
create policy act_codes_admin on public.act_codes for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- 领取记录：本人看自己，管理员看全部；写入只走 act_claim 函数
drop policy if exists act_claims_select on public.act_claims;
create policy act_claims_select on public.act_claims for select to authenticated
  using (auth.uid() = user_id or public.is_admin());

notify pgrst, 'reload schema';

-- 13) 名字（注册必填；与 supabase-activation-name.sql 相同，可重复执行）
-- 1) 申请资料和领取记录各加 name 列（领取记录存领取当时的名字快照）
alter table public.act_profiles add column if not exists name text not null default '';
alter table public.act_claims   add column if not exists name text not null default '';

-- 旧领取记录用资料里的名字回填（资料还没名字的留空，前端显示打码邮箱）
update public.act_claims k set name = p.name
from public.act_profiles p
where p.user_id = k.user_id and k.name = '' and p.name <> '';

-- 2) 显示名：有名字显示「名字（打码邮箱）」，没名字只显示打码邮箱
create or replace function public.act_display_name(p_name text, p_email text)
returns text language sql immutable as $$
  select case when coalesce(trim(p_name), '') <> ''
    then trim(p_name) || '（' || public.act_mask_email(p_email) || '）'
    else public.act_mask_email(p_email) end;
$$;

-- 3) 本人填/改名字（注册后写入、老用户补填都走这里；不能改审核状态）
create or replace function public.act_set_name(p_name text)
returns text language plpgsql security definer set search_path = public as $$
declare v_name text := trim(coalesce(p_name, ''));
begin
  if auth.uid() is null then raise exception '请先登录'; end if;
  if v_name = '' then raise exception '请填名字'; end if;
  if char_length(v_name) > 30 then raise exception '名字太长了（最多 30 个字）'; end if;
  insert into public.act_profiles (user_id, email, name, approved)
  values (auth.uid(), coalesce(auth.jwt() ->> 'email', ''), v_name, false)
  on conflict (user_id) do update set name = excluded.name;
  return v_name;
end;
$$;
revoke execute on function public.act_set_name(text) from public;
grant execute on function public.act_set_name(text) to authenticated;

-- 4) 领取时把名字快照写进领取记录（其余逻辑与原 act_claim 一致）
create or replace function public.act_claim(p_line text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_settings public.act_settings%rowtype;
  v_line public.act_lines%rowtype;
  v_limit int;
  v_my_today int;
  v_total_today int;
  v_code public.act_codes%rowtype;
  v_email text;
  v_name text;
begin
  if auth.uid() is null then raise exception '请先登录'; end if;
  if not public.act_is_approved() then raise exception '账号还没通过审核，不能领取'; end if;
  select * into v_line from public.act_lines where id = p_line;
  if not found then raise exception '线路不存在'; end if;
  if not v_line.enabled then raise exception '这条线路暂时关闭'; end if;
  select * into v_settings from public.act_settings where id = 1;
  select count(*) into v_total_today from public.act_claims
    where claimed_at >= public.act_today_start();
  if v_settings.daily_total > 0 and v_total_today >= v_settings.daily_total then
    raise exception '今日总限额已满，明天再来';
  end if;
  select daily_limit into v_limit from public.act_user_limits
    where user_id = auth.uid() and line_id = p_line;
  if v_limit is null then v_limit := v_settings.per_user_daily; end if;
  select count(*) into v_my_today from public.act_claims
    where user_id = auth.uid() and line_id = p_line
      and claimed_at >= public.act_today_start();
  if v_limit > 0 and v_my_today >= v_limit then
    raise exception '这条线路你今天已领满（每日限领 % 个）', v_limit;
  end if;
  select * into v_code from public.act_codes
    where line_id = p_line and status = 'available'
    order by created_at asc
    for update skip locked
    limit 1;
  if not found then raise exception '这条线路库存已空，等管理员补码'; end if;
  update public.act_codes
    set status = 'claimed', claimed_by = auth.uid(), claimed_at = now()
    where id = v_code.id;
  v_email := coalesce(auth.jwt() ->> 'email', '');
  select name into v_name from public.act_profiles where user_id = auth.uid();
  insert into public.act_claims (user_id, email, name, line_id, code)
    values (auth.uid(), v_email, coalesce(v_name, ''), p_line, v_code.code);
  return v_code.code;
end;
$$;

-- 5) 排行榜 / 最近领取：显示名字（打码邮箱保留）
create or replace function public.act_leaderboard(p_period text, p_line text)
returns table (display_name text, total bigint)
language sql stable security definer set search_path = public as $$
  select public.act_display_name(max(coalesce(nullif(k.name, ''), p.name)), max(k.email)), count(*)
  from public.act_claims k
  left join public.act_profiles p on p.user_id = k.user_id
  where auth.uid() is not null
    and (p_period <> 'today' or k.claimed_at >= public.act_today_start())
    and (p_line is null or p_line = '' or k.line_id = p_line)
  group by k.user_id
  order by count(*) desc, max(k.claimed_at) asc
  limit 50;
$$;

create or replace function public.act_recent_claims(p_limit int)
returns table (claimed_at timestamptz, line_name text, display_name text)
language sql stable security definer set search_path = public as $$
  select k.claimed_at, l.name,
         public.act_display_name(coalesce(nullif(k.name, ''), p.name), k.email)
  from public.act_claims k
  join public.act_lines l on l.id = k.line_id
  left join public.act_profiles p on p.user_id = k.user_id
  where auth.uid() is not null
  order by k.claimed_at desc
  limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;

notify pgrst, 'reload schema';

-- 14) 管理员后台改/设置任意用户名字（与 supabase-activation-admin-rename.sql 相同，可重复执行）
-- 不跑这段前端也能直改申请资料名字；跑了之后改名同步历史领取记录，排行榜立刻显示新名字
create or replace function public.act_admin_set_name(p_user_id uuid, p_name text)
returns text language plpgsql security definer set search_path = public as $$
declare v_name text := trim(coalesce(p_name, ''));
begin
  if not public.is_admin() then raise exception '只有管理员能改名字'; end if;
  if v_name = '' then raise exception '请填名字'; end if;
  if char_length(v_name) > 30 then raise exception '名字太长了（最多 30 个字）'; end if;
  update public.act_profiles set name = v_name where user_id = p_user_id;
  if not found then raise exception '这个用户还没有申请资料'; end if;
  update public.act_claims set name = v_name where user_id = p_user_id;
  return v_name;
end;
$$;
revoke execute on function public.act_admin_set_name(uuid, text) from public;
grant execute on function public.act_admin_set_name(uuid, text) to authenticated;

notify pgrst, 'reload schema';
