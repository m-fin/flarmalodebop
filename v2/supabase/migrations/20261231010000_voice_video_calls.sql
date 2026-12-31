-- Voice and video calls for the paired Flarmo members.
-- Safe to run again. Does not loosen message, pairing, or storage policies.

create table if not exists public.calls (
  id          uuid primary key,
  caller      uuid not null references public.profiles(id) on delete cascade,
  callee      uuid not null references public.profiles(id) on delete cascade,
  kind        text not null check (kind in ('audio', 'video')),
  status      text not null check (status in ('ringing', 'active', 'ended', 'missed', 'declined')),
  created_at  timestamptz not null default now(),
  ended_at    timestamptz
);

create index if not exists calls_callee_created_idx on public.calls (callee, created_at desc);

alter table public.calls enable row level security;
alter table public.calls force row level security;
revoke all on public.calls from anon, authenticated;
grant select, insert, update on public.calls to authenticated;

drop policy if exists "pair read calls" on public.calls;
create policy "pair read calls" on public.calls
  for select to authenticated
  using (
    caller = (select auth.uid())
    or callee = (select auth.uid())
  );

do $$
begin
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname = 'partner_id'
  ) then
    execute $pol$
      drop policy if exists "pair start calls" on public.calls;
      create policy "pair start calls" on public.calls
        for insert to authenticated
        with check (
          caller = (select auth.uid())
          and callee = (select private.partner_id())
        );
    $pol$;
  else
    execute $pol$
      drop policy if exists "pair start calls" on public.calls;
      create policy "pair start calls" on public.calls
        for insert to authenticated
        with check (
          caller = (select auth.uid())
          and callee <> (select auth.uid())
          and (select private.is_member())
        );
    $pol$;
  end if;
end $$;

drop policy if exists "pair update calls" on public.calls;
create policy "pair update calls" on public.calls
  for update to authenticated
  using (caller = (select auth.uid()) or callee = (select auth.uid()))
  with check (caller = (select auth.uid()) or callee = (select auth.uid()));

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

-- Keep the live pair topics and the older two-member topics, and add call signaling.
do $$
declare
  pair_ok boolean;
begin
  select exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname = 'pair_topic'
  ) into pair_ok;

  drop policy if exists "flarm members receive" on realtime.messages;
  drop policy if exists "flarm members send" on realtime.messages;

  if pair_ok then
    execute $pol$
      create policy "flarm members receive" on realtime.messages
        for select to authenticated
        using (
          (
            (select private.partner_id()) is not null
            and (select realtime.topic()) in (
              (select private.pair_topic('flarm:pair')),
              (select private.pair_topic('flarm:cal')),
              (select private.pair_topic('flarm:call'))
            )
          )
          or (
            (select realtime.topic()) in ('flarm:room', 'flarm:calendar', 'flarm:calls')
            and (select private.is_member())
          )
        )
    $pol$;
    execute $pol$
      create policy "flarm members send" on realtime.messages
        for insert to authenticated
        with check (
          (
            (select private.partner_id()) is not null
            and (select realtime.topic()) in (
              (select private.pair_topic('flarm:pair')),
              (select private.pair_topic('flarm:cal')),
              (select private.pair_topic('flarm:call'))
            )
          )
          or (
            (select realtime.topic()) in ('flarm:room', 'flarm:calendar', 'flarm:calls')
            and (select private.is_member())
          )
        )
    $pol$;
  else
    execute $pol$
      create policy "flarm members receive" on realtime.messages
        for select to authenticated
        using (
          (select private.is_member())
          and (select realtime.topic()) in ('flarm:room', 'flarm:calendar', 'flarm:calls')
        )
    $pol$;
    execute $pol$
      create policy "flarm members send" on realtime.messages
        for insert to authenticated
        with check (
          (select private.is_member())
          and (select realtime.topic()) in ('flarm:room', 'flarm:calendar', 'flarm:calls')
        )
    $pol$;
  end if;
end $$;
