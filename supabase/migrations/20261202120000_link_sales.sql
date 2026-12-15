-- Sales through a Razorpay payment link or payment page.
--
-- Razorpay tells the API about the payment (webhook). Matched to a package by
-- its link, the buyer gets an account (or their existing one) and the package
-- at once — no admin step. Anything that cannot be finished alone waits here
-- for an admin: a payment page (Razorpay does not say which page), no email,
-- or less paid than the package costs.

create table if not exists public.link_sales (
  id               uuid primary key default gen_random_uuid(),
  payment_id       text not null unique,
  razorpay_order_id text,
  payment_link_id  text,
  link_url         text,
  amount_paise     integer not null default 0,
  currency         text not null default 'INR',
  email            text,
  phone            text,
  name             text,
  package_id       uuid references public.packages (id) on delete set null,
  member_id        uuid references public.users (id) on delete set null,
  order_id         uuid references public.orders (id) on delete set null,
  status           text not null default 'needs_package'
                   check (status in ('needs_package', 'needs_email', 'needs_review', 'done')),
  error            text,
  member_created   boolean not null default false,
  link_sent_at     timestamptz,
  raw              jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists link_sales_recent_idx on public.link_sales (created_at desc);

alter table public.link_sales enable row level security;
drop policy if exists link_sales_admin on public.link_sales;
create policy link_sales_admin on public.link_sales
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
