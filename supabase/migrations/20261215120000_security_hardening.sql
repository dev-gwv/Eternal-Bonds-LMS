-- Security hardening (2026-12-15 audit).
--
-- The web app and the phone app never read tables through Supabase's Data API
-- (PostgREST): they sign in with supabase-js and then talk only to our API,
-- which reaches Postgres directly. But the Data API was still open, and the
-- anon key is public, so anybody could call it with their own sign-in token.
-- Through it a member could make themselves admin, call grant_membership()
-- for a free top-tier plan, and write rows the API never lets them write.
--
-- 1. The Data API now refuses every request that is not the service role.
-- 2. Behind that, the database itself still refuses the worst changes, so a
--    future bug in the API cannot reopen them.

-- ── 1. Close the Data API ───────────────────────────────────────────────────
-- PostgREST runs this before every request, after switching to the caller's
-- role. The API never goes through PostgREST, so it is unaffected; the service
-- role (scripts, the dashboard's REST calls) still passes.
create or replace function public.block_data_api()
returns void
language plpgsql
stable
as $$
begin
  if current_user in ('anon', 'authenticated') then
    raise insufficient_privilege
      using message = 'Direct database access is disabled. Use the Eternal Bonds API.';
  end if;
end;
$$;
grant execute on function public.block_data_api() to anon, authenticated, service_role;

alter role authenticator set pgrst.db_pre_request = 'public.block_data_api';
notify pgrst, 'reload config';

-- ── 2. Nobody promotes or un-suspends themselves ────────────────────────────
-- users_update_self lets a member edit their own row, which included `role`
-- and `is_suspended`. Only an admin (or the service role / the API's own
-- connection) may change those, the member code, or the id.
create or replace function public.users_guard_privileged()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') and not public.is_admin() then
    if new.role is distinct from old.role
       or new.is_suspended is distinct from old.is_suspended
       or new.member_code is distinct from old.member_code
       or new.id is distinct from old.id then
      raise insufficient_privilege using message = 'You cannot change this field.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists users_guard_privileged on public.users;
create trigger users_guard_privileged
  before update on public.users
  for each row execute function public.users_guard_privileged();

-- ── 3. Memberships are granted by the payment path only ─────────────────────
-- grant_membership() is security definer with no caller check; it is meant for
-- the webhook, which calls it over the API's own connection.
revoke all on function public.grant_membership(uuid, text, text) from public, anon, authenticated;
grant execute on function public.grant_membership(uuid, text, text) to service_role;

-- ── 4. Helpers that took somebody else's user id ────────────────────────────
-- Callable signed-out by default. Policies and the API call them as a signed-in
-- member, so they stay open to `authenticated`, and to nobody else.
revoke all on function public.current_tier(uuid) from public, anon;
grant execute on function public.current_tier(uuid) to authenticated, service_role;
revoke all on function public.unread_count(uuid, uuid) from public, anon;
grant execute on function public.unread_count(uuid, uuid) to authenticated, service_role;
revoke all on function public.course_clock_start(uuid, uuid) from public, anon;
grant execute on function public.course_clock_start(uuid, uuid) to authenticated, service_role;
revoke all on function public.module_unlock_at(uuid, uuid) from public, anon;
grant execute on function public.module_unlock_at(uuid, uuid) to authenticated, service_role;

-- ── 5. Lesson resources follow their lesson ─────────────────────────────────
-- Was `using (true)`: GET /lessons/:id/resources signed download links for any
-- lesson's files, paid or unpublished. A resource is now visible exactly when
-- its lesson is (lessons_select already applies tier, package and preview).
drop policy if exists lesson_resources_select on public.lesson_resources;
create policy lesson_resources_select on public.lesson_resources
  for select to authenticated
  using (
    public.is_admin()
    or exists (select 1 from public.lessons l where l.id = lesson_id)
  );
