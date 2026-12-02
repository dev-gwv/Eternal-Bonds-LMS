-- Courses given one at a time.
--
-- A member on the Silver package who should also get one or two other
-- courses: before this the only way was a one-course package. A course grant
-- is that, without the package — same shape as a package grant (who gave it,
-- when it ends, a revoke that keeps history), and read through the same
-- `owns_course_package()` every course gate already calls, so lessons, quizzes
-- and playback open with no second code path.

begin;

create table if not exists public.course_grants (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.users (id) on delete cascade,
  course_id   uuid not null references public.courses (id) on delete cascade,
  granted_by  uuid references public.users (id) on delete set null,
  note        text,
  granted_at  timestamptz not null default now(),
  expires_at  timestamptz,
  revoked_at  timestamptz
);
-- One live grant per member and course; giving it again extends it.
create unique index if not exists course_grants_live_key
  on public.course_grants (user_id, course_id) where revoked_at is null;
create index if not exists course_grants_course_idx on public.course_grants (course_id);

alter table public.course_grants enable row level security;

drop policy if exists course_grants_select on public.course_grants;
create policy course_grants_select on public.course_grants
  for select to authenticated using (user_id = auth.uid() or public.is_admin());

drop policy if exists course_grants_admin_write on public.course_grants;
create policy course_grants_admin_write on public.course_grants
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- The name stays (every gate calls it); it now answers "was this course given
-- to the caller", by package or on its own.
create or replace function public.owns_course_package(p_course uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from package_grants g
    join package_courses pc on pc.package_id = g.package_id
    where g.user_id = auth.uid()
      and pc.course_id = p_course
      and g.revoked_at is null
      and (g.expires_at is null or g.expires_at > now())
  ) or exists (
    select 1
    from course_grants cg
    where cg.user_id = auth.uid()
      and cg.course_id = p_course
      and cg.revoked_at is null
      and (cg.expires_at is null or cg.expires_at > now())
  );
$$;
revoke all on function public.owns_course_package(uuid) from public, anon;
grant execute on function public.owns_course_package(uuid) to authenticated;

commit;
