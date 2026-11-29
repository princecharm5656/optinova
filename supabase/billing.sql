-- OptiNova: promo codes, "I have paid" requests, payments ledger, reminder log.
-- Run once in Supabase > SQL Editor. Safe to run again.

-- ================= Promo codes (e.g. LAUNCH50) =================
create table if not exists public.promo_codes (
  code        text primary key check (code = upper(code) and char_length(code) between 3 and 30),
  percent_off int  not null check (percent_off between 1 and 100),
  max_uses    int  not null check (max_uses > 0),
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
alter table public.promo_codes enable row level security;   -- no policies: only the functions below can read it
revoke all on public.promo_codes from anon, authenticated;

-- The launch offer from the pricing page: first 50 users, 50% off for life.
insert into public.promo_codes (code, percent_off, max_uses) values ('LAUNCH50', 50, 50)
on conflict (code) do nothing;

create table if not exists public.promo_claims (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  code       text not null references public.promo_codes(code),
  created_at timestamptz not null default now()
);
alter table public.promo_claims enable row level security;
drop policy if exists "read own promo claim" on public.promo_claims;
create policy "read own promo claim" on public.promo_claims for select using (auth.uid() = user_id);
revoke all on public.promo_claims from anon;
revoke insert, update, delete on public.promo_claims from authenticated;

drop function if exists public.claim_promo(text);
drop function if exists public.my_promo();

-- Claims a code for the logged-in user. The limit is checked under a lock, so two people
-- can never take the same last spot.
create function public.claim_promo(p_code text)
returns table (ok boolean, claimed_code text, percent int, message text)
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  c text := upper(trim(coalesce(p_code, '')));
  existing public.promo_claims%rowtype;
  pc public.promo_codes%rowtype;
  pct int;
  used int;
begin
  if uid is null then
    return query select false, null::text, 0, 'Please log in first.';
    return;
  end if;

  select * into existing from public.promo_claims x where x.user_id = uid;
  if found then
    select p.percent_off into pct from public.promo_codes p where p.code = existing.code;
    return query select true, existing.code, coalesce(pct, 0), 'You already have a code applied.';
    return;
  end if;

  select * into pc from public.promo_codes p where p.code = c and p.active;
  if not found then
    return query select false, null::text, 0, 'This code is not valid.';
    return;
  end if;

  perform pg_advisory_xact_lock(hashtext('promo:' || c));
  select count(*) into used from public.promo_claims x where x.code = c;
  if used >= pc.max_uses then
    return query select false, null::text, 0, 'Sorry, all spots for this offer are taken.';
    return;
  end if;

  insert into public.promo_claims (user_id, code) values (uid, c);
  return query select true, c, pc.percent_off, 'Code applied.';
end;
$$;

create function public.my_promo()
returns table (claimed_code text, percent int)
language sql
stable
security definer
set search_path = public
as $$
  select x.code, p.percent_off
  from public.promo_claims x join public.promo_codes p on p.code = x.code
  where x.user_id = auth.uid();
$$;

revoke all on function public.claim_promo(text) from public, anon;
revoke all on function public.my_promo()        from public, anon;
grant execute on function public.claim_promo(text) to authenticated;
grant execute on function public.my_promo()        to authenticated;

-- ================= "I have paid" requests (user -> admin) =================
create table if not exists public.payment_requests (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  period      text not null default 'monthly' check (period in ('monthly', 'yearly')),
  method      text not null check (method in ('bank', 'paypal', 'payoneer', 'other')),
  amount      numeric(12,2) not null check (amount > 0 and amount <= 10000000),
  currency    text not null check (currency in ('PKR', 'USD')),
  reference   text not null check (char_length(reference) between 3 and 120),
  note        text check (char_length(note) <= 300),
  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at  timestamptz not null default now(),
  reviewed_at timestamptz
);
-- one open request per user, so nobody can flood the admin page
create unique index if not exists payment_requests_one_pending on public.payment_requests (user_id) where status = 'pending';
create index if not exists payment_requests_status_time on public.payment_requests (status, created_at desc);

alter table public.payment_requests enable row level security;
drop policy if exists "read own requests"   on public.payment_requests;
drop policy if exists "create own request"  on public.payment_requests;
create policy "read own requests"  on public.payment_requests for select using (auth.uid() = user_id);
create policy "create own request" on public.payment_requests for insert with check (auth.uid() = user_id and status = 'pending');
revoke all on public.payment_requests from anon;
revoke update, delete on public.payment_requests from authenticated;

-- ================= Payments ledger (real revenue). Admin / server only =================
create table if not exists public.payments (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references auth.users(id) on delete set null,
  amount     numeric(12,2) not null check (amount > 0 and amount <= 10000000),
  currency   text not null check (currency in ('PKR', 'USD')),
  method     text not null check (method in ('bank', 'paypal', 'payoneer', 'other')),
  period     text check (period in ('monthly', 'yearly')),
  promo_code text,
  note       text check (char_length(note) <= 300),
  request_id uuid references public.payment_requests(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists payments_time on public.payments (created_at desc);
alter table public.payments enable row level security;    -- no policies: invisible to the website, readable by the server only
revoke all on public.payments from anon, authenticated;

-- ================= Reminder log (admin sent a "your plan ends soon" message) =================
create table if not exists public.reminder_log (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  channel    text not null check (channel in ('email', 'whatsapp', 'gmail')),
  kind       text not null check (kind in ('expiring', 'expired')),
  created_at timestamptz not null default now()
);
create index if not exists reminder_log_user_time on public.reminder_log (user_id, created_at desc);
alter table public.reminder_log enable row level security;
revoke all on public.reminder_log from anon, authenticated;
