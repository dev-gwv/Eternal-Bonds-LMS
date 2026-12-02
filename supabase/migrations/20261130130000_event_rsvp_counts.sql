-- "N going" on events. RSVP rows are own-row under RLS (who is attending
-- stays private), so a count run as the member only ever saw their own RSVP.
-- This returns totals only — no user ids — for events the caller can see.
create or replace function public.event_rsvp_counts(event_ids uuid[])
returns table (event_id uuid, n integer)
language sql
stable
security definer
set search_path = public
as $$
  select r.event_id, count(*)::int
  from public.event_rsvps r
  where r.event_id = any (event_ids)
    and auth.uid() is not null
  group by r.event_id;
$$;

revoke all on function public.event_rsvp_counts(uuid[]) from public, anon;
grant execute on function public.event_rsvp_counts(uuid[]) to authenticated;
