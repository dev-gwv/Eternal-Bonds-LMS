-- Running costs: what the club pays to keep the app up, for Studio → Costs.
--
-- Two halves. Expenses are typed in by an admin (subscriptions, the domain,
-- one-off bills). Usage is measured by the app itself (video storage, video
-- processing time, database size, active members) and priced in code.

create table if not exists public.app_expenses (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 2 and 120),
  category    text not null default 'other'
              check (category in ('hosting', 'database', 'video', 'email', 'domain', 'payments', 'software', 'people', 'marketing', 'other')),
  amount      numeric(12, 2) not null check (amount >= 0),
  currency    text not null default 'INR' check (currency in ('INR', 'USD')),
  cadence     text not null check (cadence in ('monthly', 'yearly', 'one_time')),
  starts_on   date not null default current_date,
  -- Null while it is still being paid.
  ends_on     date check (ends_on is null or ends_on >= starts_on),
  note        text check (note is null or char_length(note) <= 300),
  created_by  uuid references public.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.app_expenses enable row level security;
drop policy if exists app_expenses_admin on public.app_expenses;
create policy app_expenses_admin on public.app_expenses
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- One row: the exchange rate the dashboard converts USD bills at, and which
-- Supabase plan the project is on (it decides the limits the meters show).
create table if not exists public.cost_settings (
  id            boolean primary key default true check (id),
  usd_inr       numeric(8, 2) not null default 88 check (usd_inr > 0),
  supabase_plan text not null default 'free' check (supabase_plan in ('free', 'pro')),
  updated_at    timestamptz not null default now()
);
insert into public.cost_settings (id) values (true) on conflict (id) do nothing;

alter table public.cost_settings enable row level security;
drop policy if exists cost_settings_admin on public.cost_settings;
create policy cost_settings_admin on public.cost_settings
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Measuring storage means listing the whole video bucket, so it is done at
-- most every few hours and kept here — which also gives the history chart
-- a storage line for past months.
create table if not exists public.cost_usage_snapshots (
  taken_at       timestamptz primary key default now(),
  r2_bytes       bigint not null default 0,
  r2_objects     integer not null default 0,
  db_bytes       bigint not null default 0,
  active_members integer not null default 0
);
alter table public.cost_usage_snapshots enable row level security;
drop policy if exists cost_usage_snapshots_admin on public.cost_usage_snapshots;
create policy cost_usage_snapshots_admin on public.cost_usage_snapshots
  for select to authenticated using (public.is_admin());

-- When the transcoder actually picked a job up, so processing time (what the
-- container is billed for) is finished_at - started_at, not the queue wait.
alter table public.video_transcodes add column if not exists started_at timestamptz;
