-- Match the iOS pair-code normalizer: 0→O, 1→L, I→L.
-- The earlier pairing migration mapped 1→2, so a typed 1 never found an L code.

create or replace function public.redeem_pair_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_other public.profiles;
  v_code text;
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;
  v_code := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_code := translate(v_code, '01I', 'OLL');
  if length(v_code) <> 6 then
    raise exception 'Enter the 6-character Flarmo code';
  end if;
  select * into v_other from public.profiles where pair_code = v_code;
  if v_other.id is null then
    raise exception 'That code was not found';
  end if;
  if v_other.id = v_me then
    raise exception 'That is your own code — share it with the other person';
  end if;
  if exists (select 1 from public.partnerships where user_id = v_me) then
    raise exception 'You are already paired. Unpair first to pair with someone else.';
  end if;
  if exists (select 1 from public.partnerships where user_id = v_other.id) then
    raise exception 'That person is already paired with someone else';
  end if;
  insert into public.partnerships (user_id, partner_id) values (v_me, v_other.id);
  insert into public.partnerships (user_id, partner_id) values (v_other.id, v_me);
  return public.get_pair_status();
end;
$$;
revoke all on function public.redeem_pair_code(text) from public, anon;
grant execute on function public.redeem_pair_code(text) to authenticated;
