-- Run this migration in the Supabase SQL Editor before using registration,
-- event update, or event deletion endpoints. Each workflow locks the event row
-- so registrations, capacity changes, closures, and deletions serialize.

create or replace function public.register_for_campus_event(
  p_user_id uuid,
  p_event_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_capacity integer;
  v_registered bigint;
  v_registration public.registrations%rowtype;
begin
  if not exists (
    select 1 from public.users where id = p_user_id and role = 'attendee'
  ) then
    raise exception using errcode = 'P0001', message = 'user_not_attendee';
  end if;

  select status, capacity
    into v_status, v_capacity
    from public.events
   where id = p_event_id
   for update;

  if not found then
    raise exception using errcode = 'P0001', message = 'event_not_found';
  end if;
  if v_status <> 'open' then
    raise exception using errcode = 'P0001', message = 'event_closed';
  end if;
  if exists (
    select 1 from public.registrations
     where event_id = p_event_id and user_id = p_user_id
  ) then
    raise exception using errcode = 'P0001', message = 'duplicate_registration';
  end if;

  select count(*) into v_registered
    from public.registrations where event_id = p_event_id;
  if v_capacity is not null and v_registered >= v_capacity then
    raise exception using errcode = 'P0001', message = 'event_full';
  end if;

  insert into public.registrations (event_id, user_id)
  values (p_event_id, p_user_id)
  returning * into v_registration;
  return to_jsonb(v_registration);
end;
$$;

create or replace function public.deregister_from_campus_event(
  p_user_id uuid,
  p_event_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_registration public.registrations%rowtype;
begin
  if not exists (
    select 1 from public.users where id = p_user_id and role = 'attendee'
  ) then
    raise exception using errcode = 'P0001', message = 'user_not_attendee';
  end if;

  perform 1 from public.events where id = p_event_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'event_not_found';
  end if;

  delete from public.registrations
   where event_id = p_event_id and user_id = p_user_id
  returning * into v_registration;
  if not found then
    raise exception using errcode = 'P0001', message = 'registration_not_found';
  end if;
  return to_jsonb(v_registration);
end;
$$;

create or replace function public.update_campus_event(
  p_event_id uuid,
  p_organizer_id uuid,
  p_title text,
  p_capacity integer,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_registered bigint;
  v_event public.events%rowtype;
begin
  if p_title is null or length(trim(p_title)) = 0
     or p_capacity is null or p_capacity < 1
     or p_status is null or p_status not in ('open', 'closed') then
    raise exception using errcode = 'P0001', message = 'invalid_event_input';
  end if;

  select organizer_id into v_owner
    from public.events where id = p_event_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'event_not_found';
  end if;
  if v_owner is distinct from p_organizer_id or not exists (
    select 1 from public.users
     where id = p_organizer_id and role = 'organizer'
  ) then
    raise exception using errcode = 'P0001', message = 'not_event_organizer';
  end if;

  select count(*) into v_registered
    from public.registrations where event_id = p_event_id;
  if p_capacity < v_registered then
    raise exception using errcode = 'P0001', message = 'capacity_below_registrations';
  end if;

  update public.events
     set title = trim(p_title), capacity = p_capacity, status = p_status
   where id = p_event_id
  returning * into v_event;
  return to_jsonb(v_event);
end;
$$;

create or replace function public.delete_campus_event(
  p_event_id uuid,
  p_organizer_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
begin
  select organizer_id into v_owner
    from public.events where id = p_event_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'event_not_found';
  end if;
  if v_owner is distinct from p_organizer_id or not exists (
    select 1 from public.users
     where id = p_organizer_id and role = 'organizer'
  ) then
    raise exception using errcode = 'P0001', message = 'not_event_organizer';
  end if;

  delete from public.registrations where event_id = p_event_id;
  delete from public.events where id = p_event_id;
  return true;
end;
$$;

revoke all on function public.register_for_campus_event(uuid, uuid) from public;
revoke all on function public.deregister_from_campus_event(uuid, uuid) from public;
revoke all on function public.update_campus_event(uuid, uuid, text, integer, text) from public;
revoke all on function public.delete_campus_event(uuid, uuid) from public;

grant execute on function public.register_for_campus_event(uuid, uuid) to anon, authenticated;
grant execute on function public.deregister_from_campus_event(uuid, uuid) to anon, authenticated;
grant execute on function public.update_campus_event(uuid, uuid, text, integer, text) to anon, authenticated;
grant execute on function public.delete_campus_event(uuid, uuid) to anon, authenticated;
