-- 激活码系统加「名字」：注册必填，审核/领取记录/排行榜显示名字（邮箱打码保留）
-- 用法：Supabase 后台（记账项目 income-ledger）→ SQL Editor → 粘贴全部 → Run
-- 可重复执行，不动记账数据和已有激活码。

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
