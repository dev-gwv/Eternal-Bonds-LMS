-- A payment link per package (a Razorpay Payment Link / Page, or any checkout
-- URL). Members see "Buy now", which opens it; the team then gives the package
-- by hand from Studio → Packages once the payment shows up. No keys needed.
alter table public.packages
  add column if not exists payment_url text
  check (payment_url is null or payment_url ~* '^https://');
