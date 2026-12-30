-- Partner last-seen + a privacy toggle. Additive only: no drops, no deletes,
-- existing activity.active_at values stay as they are.
-- share_presence defaults to true so current "here now" behavior is unchanged
-- until someone turns "Show when I'm online" off.

alter table public.activity
  add column if not exists share_presence boolean not null default true;

comment on column public.activity.share_presence is
  'When false, the paired partner cannot read this row''s last-seen or treat the owner as online.';

-- Heartbeat still records that the app is in the foreground (used to skip
-- push while the app is open). It does not change the privacy toggle.
create or replace function public.heartbeat()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_member() then raise exception 'not allowed'; end if;
  insert into public.activity (user_id, active_at, share_presence)
  values ((select auth.uid()), now(), true)
  on conflict (user_id) do update set active_at = now();
end
$$;
revoke execute on function public.heartbeat() from public, anon;
grant execute on function public.heartbeat() to authenticated;

create or replace function public.set_share_presence(p_on boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_on boolean;
begin
  if not private.is_member() then raise exception 'not allowed'; end if;
  v_on := coalesce(p_on, true);
  insert into public.activity (user_id, active_at, share_presence)
  values ((select auth.uid()), now(), v_on)
  on conflict (user_id) do update set share_presence = v_on;
  return v_on;
end
$$;
revoke all on function public.set_share_presence(boolean) from public, anon;
grant execute on function public.set_share_presence(boolean) to authenticated;

-- One round trip for the signed-in member: their own toggle (default true
-- if they have never heartbeated) and the partner's last-seen only when
-- the partner is sharing. No row is returned for a hidden partner.
create or replace function public.presence_state()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_share boolean;
  v_partner uuid;
  v_active timestamptz;
begin
  if not private.is_member() then raise exception 'not allowed'; end if;
  select a.share_presence into v_share
    from public.activity a
   where a.user_id = (select auth.uid());
  v_share := coalesce(v_share, true);
  v_partner := private.partner_id();
  if v_partner is not null then
    select a.active_at into v_active
      from public.activity a
     where a.user_id = v_partner
       and a.share_presence is true;
  end if;
  return jsonb_build_object(
    'share_presence', v_share,
    'partner_active_at', v_active
  );
end
$$;
revoke all on function public.presence_state() from public, anon;
grant execute on function public.presence_state() to authenticated;
