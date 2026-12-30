-- Flarmo: anyone can sign in (Sign in with Apple), then pair with exactly one other person.
-- Idempotent. Preserves existing messages and the original Frog/Hailey profiles.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Profiles: pair codes + display names for any signed-in person
-- ---------------------------------------------------------------------
alter table public.profiles
  add column if not exists pair_code text;

create or replace function private.new_pair_code()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
  v_i int;
begin
  loop
    v_code := '';
    for v_i in 1..6 loop
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.profiles where pair_code = v_code);
  end loop;
  return v_code;
end;
$$;
revoke all on function private.new_pair_code() from public, anon, authenticated;

update public.profiles
   set pair_code = private.new_pair_code()
 where pair_code is null;

alter table public.profiles
  alter column pair_code set not null;

create unique index if not exists profiles_pair_code_key on public.profiles (pair_code);

-- Anyone who signs in gets a profile (no invite list).
drop trigger if exists flarm_guard_auth_user on auth.users;

create or replace function private.flarm_create_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_username text;
begin
  v_name := nullif(btrim(coalesce(
    new.raw_user_meta_data->>'full_name',
    new.raw_user_meta_data->>'name',
    concat_ws(' ', new.raw_user_meta_data->>'given_name', new.raw_user_meta_data->>'family_name')
  )), '');
  if v_name is null then
    v_name := 'Friend';
  end if;
  v_username := 'u' || substr(replace(new.id::text, '-', ''), 1, 16);
  insert into public.profiles (id, username, display, pair_code)
  values (new.id, v_username, left(v_name, 80), private.new_pair_code())
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists flarm_create_profile on auth.users;
create trigger flarm_create_profile
  after insert on auth.users
  for each row execute function private.flarm_create_profile();

grant execute on function private.flarm_create_profile() to supabase_auth_admin, service_role;

-- ---------------------------------------------------------------------
-- 1-to-1 partnerships (two symmetric rows, one partner each)
-- ---------------------------------------------------------------------
create table if not exists public.partnerships (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  partner_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint partnerships_not_self check (user_id <> partner_id)
);
alter table public.partnerships enable row level security;
alter table public.partnerships force row level security;
revoke all on public.partnerships from anon, authenticated;

create or replace function private.partner_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select partner_id from public.partnerships where user_id = (select auth.uid())
$$;
revoke all on function private.partner_id() from public, anon;
grant execute on function private.partner_id() to authenticated, service_role;

create or replace function private.is_self_or_partner(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_id is not null
     and (p_id = (select auth.uid()) or p_id = (select private.partner_id()))
$$;
revoke all on function private.is_self_or_partner(uuid) from public, anon;
grant execute on function private.is_self_or_partner(uuid) to authenticated, service_role;

create or replace function private.pair_topic(p_kind text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when (select private.partner_id()) is null then null
    else p_kind || ':' || least((select auth.uid())::text, (select private.partner_id())::text)
                 || ':' || greatest((select auth.uid())::text, (select private.partner_id())::text)
  end
$$;
revoke all on function private.pair_topic(text) from public, anon;
grant execute on function private.pair_topic(text) to authenticated, service_role;

-- A signed-in person is a member once they have a profile.
create or replace function private.is_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()))
$$;

-- Auto-pair the original two profiles so their existing thread stays together.
insert into public.partnerships (user_id, partner_id)
select a.id, b.id
from public.profiles a
join public.profiles b on b.username = 'hailey'
where a.username = 'frog'
on conflict (user_id) do nothing;
insert into public.partnerships (user_id, partner_id)
select a.id, b.id
from public.profiles a
join public.profiles b on b.username = 'frog'
where a.username = 'hailey'
on conflict (user_id) do nothing;

-- ---------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------
create or replace function public.get_pair_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me public.profiles;
  v_partner public.profiles;
begin
  if (select auth.uid()) is null then
    raise exception 'Not signed in';
  end if;
  select * into v_me from public.profiles where id = (select auth.uid());
  if v_me.id is null then
    raise exception 'Profile missing';
  end if;
  select * into v_partner
    from public.profiles
   where id = (select private.partner_id());
  return jsonb_build_object(
    'me', jsonb_build_object(
      'id', v_me.id,
      'username', v_me.username,
      'display', v_me.display,
      'last_read', v_me.last_read,
      'created_at', v_me.created_at,
      'pair_code', v_me.pair_code
    ),
    'partner', case when v_partner.id is null then null else jsonb_build_object(
      'id', v_partner.id,
      'username', v_partner.username,
      'display', v_partner.display,
      'last_read', v_partner.last_read,
      'created_at', v_partner.created_at
    ) end
  );
end;
$$;
revoke all on function public.get_pair_status() from public, anon;
grant execute on function public.get_pair_status() to authenticated;

create or replace function public.set_my_display(p_display text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Not signed in';
  end if;
  update public.profiles
     set display = left(nullif(btrim(p_display), ''), 80)
   where id = (select auth.uid())
     and nullif(btrim(p_display), '') is not null;
end;
$$;
revoke all on function public.set_my_display(text) from public, anon;
grant execute on function public.set_my_display(text) to authenticated;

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
  -- Accept look-alikes so typing O/0 or L/1/I still works. Matches the iOS normalizer.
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

create or replace function public.unpair()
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
end;
$$;
revoke all on function public.unpair() from public, anon;
grant execute on function public.unpair() to authenticated;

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
  delete from auth.users where id = v_me;
end;
$$;
revoke all on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;

-- ---------------------------------------------------------------------
-- RLS: you only see yourself and your one partner
-- ---------------------------------------------------------------------
drop policy if exists "members read profiles" on public.profiles;
create policy "read self and partner" on public.profiles
  for select to authenticated
  using ((select private.is_self_or_partner(id)));

drop policy if exists "members read messages" on public.messages;
create policy "read pair messages" on public.messages
  for select to authenticated
  using ((select private.is_self_or_partner(sender)));

drop policy if exists "members send as themselves" on public.messages;
create policy "members send as themselves" on public.messages
  for insert to authenticated with check (
    (select private.partner_id()) is not null
    and sender = (select auth.uid())
    and edited_at is null
    and (file_path is null or split_part(file_path, '/', 1) = (select auth.uid())::text)
  );

drop policy if exists "members unsend own" on public.messages;
create policy "members unsend own" on public.messages
  for delete to authenticated
  using (sender = (select auth.uid()));

drop policy if exists "members read reactions" on public.message_reactions;
create policy "read pair reactions" on public.message_reactions
  for select to authenticated
  using (exists (
    select 1 from public.messages m
     where m.id = message_id and (select private.is_self_or_partner(m.sender))
  ));

drop policy if exists "flarm members receive" on realtime.messages;
create policy "flarm members receive" on realtime.messages
  for select to authenticated
  using (
    (select private.partner_id()) is not null
    and (select realtime.topic()) in (
      (select private.pair_topic('flarm:pair')),
      (select private.pair_topic('flarm:cal'))
    )
  );
drop policy if exists "flarm members send" on realtime.messages;
create policy "flarm members send" on realtime.messages
  for insert to authenticated
  with check (
    (select private.partner_id()) is not null
    and (select realtime.topic()) in (
      (select private.pair_topic('flarm:pair')),
      (select private.pair_topic('flarm:cal'))
    )
  );

drop policy if exists "flarm members read media" on storage.objects;
create policy "flarm members read media" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'media'
    and (select private.is_self_or_partner(nullif((storage.foldername(name))[1], '')::uuid))
  );

drop policy if exists "flarm members upload to own folder" on storage.objects;
create policy "flarm members upload to own folder" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'media'
    and (select private.partner_id()) is not null
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "flarm members delete own media" on storage.objects;
create policy "flarm members delete own media" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Calendar / meetup tables: only self and partner
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'work_shifts') then
    execute 'drop policy if exists "members read shifts" on public.work_shifts';
    execute 'create policy "members read shifts" on public.work_shifts for select to authenticated using ((select private.is_self_or_partner(user_id)))';
    execute 'drop policy if exists "members read days off" on public.shift_days_off';
    execute 'create policy "members read days off" on public.shift_days_off for select to authenticated using ((select private.is_self_or_partner(user_id)))';
    execute 'drop policy if exists "members read spots" on public.favorite_spots';
    execute 'drop policy if exists "members read favorite spots" on public.favorite_spots';
    -- favorite_spots may be shared by the pair without a user_id; tighten if the column exists
    if exists (select 1 from information_schema.columns where table_schema='public' and table_name='favorite_spots' and column_name='user_id') then
      execute 'create policy "members read spots" on public.favorite_spots for select to authenticated using ((select private.is_self_or_partner(user_id)))';
    elsif exists (select 1 from information_schema.columns where table_schema='public' and table_name='favorite_spots' and column_name='created_by') then
      execute 'create policy "members read spots" on public.favorite_spots for select to authenticated using ((select private.is_self_or_partner(created_by)))';
    end if;
    execute 'drop policy if exists "members read meetups" on public.restaurant_meetups';
    if exists (select 1 from information_schema.columns where table_schema='public' and table_name='restaurant_meetups' and column_name='created_by') then
      execute 'create policy "members read meetups" on public.restaurant_meetups for select to authenticated using ((select private.is_self_or_partner(created_by)) or (select private.partner_id()) is not null)';
    end if;
  end if;
end $$;
