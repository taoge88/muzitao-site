-- 激活码系统：管理员在后台给任意用户改/设置名字
-- 用法：Supabase 后台（记账项目 income-ledger）→ SQL Editor → 粘贴全部 → Run
-- 可重复执行，不动记账数据和已有激活码。
-- 前置：已执行 supabase-activation-name.sql（act_profiles/act_claims 有 name 列）。
-- 说明：不跑这段，前端也能直改申请资料里的名字（管理员 RLS 允许）；
-- 跑了之后改名还会同步历史领取记录，排行榜/领取记录立刻显示新名字。

create or replace function public.act_admin_set_name(p_user_id uuid, p_name text)
returns text language plpgsql security definer set search_path = public as $$
declare v_name text := trim(coalesce(p_name, ''));
begin
  if not public.is_admin() then raise exception '只有管理员能改名字'; end if;
  if v_name = '' then raise exception '请填名字'; end if;
  if char_length(v_name) > 30 then raise exception '名字太长了（最多 30 个字）'; end if;
  update public.act_profiles set name = v_name where user_id = p_user_id;
  if not found then raise exception '这个用户还没有申请资料'; end if;
  -- 同步历史领取记录里的名字快照，排行榜/最近领取/领取记录立刻显示新名字
  update public.act_claims set name = v_name where user_id = p_user_id;
  return v_name;
end;
$$;
revoke execute on function public.act_admin_set_name(uuid, text) from public;
grant execute on function public.act_admin_set_name(uuid, text) to authenticated;

notify pgrst, 'reload schema';
