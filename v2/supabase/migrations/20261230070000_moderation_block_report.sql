-- App Store Guideline 1.2: block, report, and keep blocked people from pairing again.
-- Additive. Does not delete messages, profiles, or the original Frog/Hailey pair.

create table if not exists public.user_blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint user_blocks_not_self check (blocker_id <> blocked_id)
);
alter table public.user_blocks enable row level security;
alter table public.user_blocks force row level security;
revoke all on public.user_blocks from anon, authenticated;
grant select on public.user_blocks to authenticated;

drop policy if exists "read own blocks" on public.user_blocks;
create policy "read own blocks" on public.user_blocks
  for select to authenticated
  using (blocker_id = (select auth.uid()));

create table if not exists public.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reported_user_id uuid not null references public.profiles(id) on delete cascade,
  message_id bigint references public.messages(id) on delete set null,
  reason text not null,
  details text,
  created_at timestamptz not null default now(),
  constraint content_reports_reason check (char_length(reason) between 1 and 80),
  constraint content_reports_details check (details is null or char_length(details) <= 2000)
);
alter table public.content_reports enable row level security;
alter table public.content_reports force row level security;
revoke all on public.content_reports from anon, authenticated;

create or replace function private.is_blocked_pair(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_blocks
     where (blocker_id = p_a and blocked_id = p_b)
        or (blocker_id = p_b and blocked_id = p_a)
  );
$$;
revoke all on function private.is_blocked_pair(uuid, uuid) from public, anon;
grant execute on function private.is_blocked_pair(uuid, uuid) to authenticated, service_role;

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
  if private.is_blocked_pair(v_me, v_other.id) then
    raise exception 'You cannot pair with that person';
  end if;
  insert into public.partnerships (user_id, partner_id) values (v_me, v_other.id);
  insert into public.partnerships (user_id, partner_id) values (v_other.id, v_me);
  return public.get_pair_status();
end;
$$;
revoke all on function public.redeem_pair_code(text) from public, anon;
grant execute on function public.redeem_pair_code(text) to authenticated;

create or replace function public.block_partner()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_partner uuid;
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;
  select partner_id into v_partner from public.partnerships where user_id = v_me;
  if v_partner is null then
    raise exception 'You are not paired';
  end if;
  insert into public.user_blocks (blocker_id, blocked_id)
  values (v_me, v_partner)
  on conflict do nothing;
  delete from public.partnerships where user_id in (v_me, v_partner);
end;
$$;
revoke all on function public.block_partner() from public, anon;
grant execute on function public.block_partner() to authenticated;

create or replace function public.unblock_user(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Not signed in';
  end if;
  delete from public.user_blocks
   where blocker_id = (select auth.uid())
     and blocked_id = p_user;
end;
$$;
revoke all on function public.unblock_user(uuid) from public, anon;
grant execute on function public.unblock_user(uuid) to authenticated;

create or replace function public.list_blocked()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'display', p.display
  ) order by b.created_at desc), '[]'::jsonb)
  from public.user_blocks b
  join public.profiles p on p.id = b.blocked_id
  where b.blocker_id = (select auth.uid());
$$;
revoke all on function public.list_blocked() from public, anon;
grant execute on function public.list_blocked() to authenticated;

create or replace function public.report_content(p_reason text, p_details text default null, p_message_id bigint default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_partner uuid;
  v_reason text;
  v_details text;
  v_sender uuid;
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;
  v_reason := left(nullif(btrim(coalesce(p_reason, '')), ''), 80);
  if v_reason is null then
    raise exception 'Choose a reason';
  end if;
  v_details := left(nullif(btrim(coalesce(p_details, '')), ''), 2000);
  if p_message_id is not null then
    select sender into v_sender from public.messages where id = p_message_id;
    if v_sender is null then
      raise exception 'That message is gone';
    end if;
    if v_sender = v_me then
      raise exception 'You can unsend your own message instead';
    end if;
    if not private.is_self_or_partner(v_sender) then
      raise exception 'You can only report your paired person';
    end if;
    v_partner := v_sender;
  else
    select partner_id into v_partner from public.partnerships where user_id = v_me;
    if v_partner is null then
      raise exception 'You are not paired';
    end if;
  end if;
  insert into public.content_reports (reporter_id, reported_user_id, message_id, reason, details)
  values (v_me, v_partner, p_message_id, v_reason, v_details);
end;
$$;
revoke all on function public.report_content(text, text, bigint) from public, anon;
grant execute on function public.report_content(text, text, bigint) to authenticated;

create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_partner uuid;
begin
  if v_me is null then
    raise exception 'Not signed in';
  end if;
  select partner_id into v_partner from public.partnerships where user_id = v_me;
  delete from public.partnerships where user_id in (v_me, v_partner);
  delete from storage.objects
   where bucket_id = 'media'
     and (storage.foldername(name))[1] = v_me::text;
  delete from auth.users where id = v_me;
end;
$$;
revoke all on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;
