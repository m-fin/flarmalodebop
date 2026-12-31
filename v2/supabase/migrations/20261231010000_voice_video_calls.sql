-- Voice and video calls for paired Flarmo members.
-- Safe to run again. Requires the pairing and moderation migrations.
-- Adds separate realtime policies, so the live chat and calendar policies stay untouched.

create table if not exists public.calls (
  id          uuid primary key,
  caller      uuid not null references public.profiles(id) on delete cascade,
  callee      uuid not null references public.profiles(id) on delete cascade,
  kind        text not null check (kind in ('audio', 'video')),
  status      text not null check (status in ('ringing', 'active', 'ended', 'missed', 'declined')),
  created_at  timestamptz not null default now(),
  ended_at    timestamptz,
  pushed_at   timestamptz
);
alter table public.calls add column if not exists pushed_at timestamptz;

create index if not exists calls_callee_created_idx on public.calls (callee, created_at desc);
create index if not exists calls_caller_created_idx on public.calls (caller, created_at desc);

alter table public.calls enable row level security;
alter table public.calls force row level security;
revoke all on public.calls from anon, authenticated;
grant select on public.calls to authenticated;
grant insert (id, caller, callee, kind, status) on public.calls to authenticated;
grant update (status, ended_at) on public.calls to authenticated;
grant all on public.calls to service_role;

create or replace function private.can_call()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select private.partner_id()) is not null
     and not private.is_blocked_pair((select auth.uid()), (select private.partner_id()))
$$;
revoke all on function private.can_call() from public, anon;
grant execute on function private.can_call() to authenticated, service_role;

drop policy if exists "pair read calls" on public.calls;
create policy "pair read calls" on public.calls
  for select to authenticated
  using (caller = (select auth.uid()) or callee = (select auth.uid()));

drop policy if exists "pair start calls" on public.calls;
create policy "pair start calls" on public.calls
  for insert to authenticated
  with check (
    caller = (select auth.uid())
    and callee = (select private.partner_id())
    and status = 'ringing'
    and (select private.can_call())
  );

drop policy if exists "pair update calls" on public.calls;
create policy "pair update calls" on public.calls
  for update to authenticated
  using (caller = (select auth.uid()) or callee = (select auth.uid()))
  with check (caller = (select auth.uid()) or callee = (select auth.uid()));

-- Finished calls stay finished, timestamps come from the server, and one caller can't flood.
create or replace function private.guard_call()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if (select count(*) from public.calls
         where caller = new.caller and created_at > now() - interval '1 minute') >= 10 then
      raise exception 'Too many calls. Wait a minute and try again.';
    end if;
    new.created_at := now();
    new.ended_at := null;
    return new;
  end if;
  if new.status is distinct from old.status then
    if old.status in ('ended', 'missed', 'declined') or new.status = 'ringing' then
      new.status := old.status;
    end if;
  end if;
  if new.status in ('ended', 'missed', 'declined') then
    new.ended_at := coalesce(old.ended_at, now());
  else
    new.ended_at := null;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_call() from public, anon, authenticated;
drop trigger if exists guard_call on public.calls;
create trigger guard_call before insert or update on public.calls
  for each row execute function private.guard_call();

-- A VoIP token belongs to whoever is signed in on that phone now.
create or replace function public.register_voip_token(p_token text, p_sandbox boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null or not private.is_member() then
    raise exception 'Not signed in';
  end if;
  if p_token is null or p_token !~ '^[0-9a-fA-F]{32,200}$' then
    raise exception 'Invalid token';
  end if;
  insert into public.push_subscriptions (endpoint, user_id, sub)
  values ('apns-voip:' || p_token, v_me,
          jsonb_build_object('type', 'apns-voip', 'token', p_token, 'sandbox', coalesce(p_sandbox, false)))
  on conflict (endpoint) do update set user_id = excluded.user_id, sub = excluded.sub;
end;
$$;
revoke all on function public.register_voip_token(text, boolean) from public, anon;
grant execute on function public.register_voip_token(text, boolean) to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'calls'
  ) then
    alter publication supabase_realtime add table public.calls;
  end if;
end $$;

drop policy if exists "flarm pair receive calls" on realtime.messages;
create policy "flarm pair receive calls" on realtime.messages
  for select to authenticated
  using ((select private.can_call()) and (select realtime.topic()) = (select private.pair_topic('flarm:call')));
drop policy if exists "flarm pair send calls" on realtime.messages;
create policy "flarm pair send calls" on realtime.messages
  for insert to authenticated
  with check ((select private.can_call()) and (select realtime.topic()) = (select private.pair_topic('flarm:call')));
