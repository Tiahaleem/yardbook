-- Plans and payments for using the app itself (the company paying us, through Paystack).
-- A 14-day free trial starts when the company is created. After that, the company needs a
-- paid period. Every payment adds one period; the plan in force is the best one covering now.

create type app.plan as enum ('STARTER', 'BUSINESS', 'ENTERPRISE');
create type app.billing_interval as enum ('MONTH', 'YEAR');

-- Founding customers pay half price for a year from their first payment.
alter table app.companies add column founding_until date;
-- Only real (live) payments take one of the 20 founding places, so test payments before launch use none.
alter table app.companies add column founding_counted boolean not null default false;

create table app.billing_payments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies (id),
  -- Sent to Paystack and back. Unique across all companies.
  reference text not null unique check (reference ~ '^SB-[A-Z0-9]{12}$'),
  plan app.plan not null,
  interval app.billing_interval not null,
  -- NEW or RENEW adds a period after any paid time; UPGRADE moves to a bigger plan now, for the rest of the paid time.
  kind text not null check (kind in ('NEW', 'RENEW', 'UPGRADE')),
  amount_kobo bigint not null check (amount_kobo >= 10000 and amount_kobo < 100000000000),
  founding boolean not null default false,
  live boolean not null default false,
  status text not null default 'PENDING' check (status in ('PENDING', 'PAID')),
  email text not null,
  channel text,
  paid_at timestamptz,
  created_by uuid not null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  check (status <> 'PAID' or paid_at is not null),
  unique (company_id, id),
  foreign key (company_id, created_by) references app.memberships (company_id, id)
);
create index billing_payments_newest on app.billing_payments (company_id, created_at desc);

create table app.plan_periods (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies (id),
  plan app.plan not null,
  interval app.billing_interval not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  payment_id uuid not null unique,
  check (ends_at > starts_at),
  foreign key (company_id, payment_id) references app.billing_payments (company_id, id)
);
create index plan_periods_by_company on app.plan_periods (company_id, ends_at desc);

-- How many founding places are taken, across all companies. Only the count is shared.
create function app.founding_taken() returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::int from app.companies where founding_counted
$$;

-- Staff counted against the plan: everyone working here except owners, plus links not used yet.
-- The same number for everyone in the company, even people who cannot see the staff list.
create function app.staff_count(p_company uuid) returns integer language sql stable security definer set search_path = '' as $$
  select case when app.my_role(p_company) is null then 0 else (
    (select count(*) from app.memberships m where m.company_id = p_company and m.active and m.role <> 'OWNER')
    + (select count(*) from app.invitations i where i.company_id = p_company and i.accepted_at is null and i.revoked_at is null
         and i.expires_at > now() and i.role <> 'OWNER'))::int end
$$;

-- Turns a payment Paystack has confirmed into a paid period. Safe to call twice for the same
-- payment: the second time changes nothing. The backend only calls this after Paystack itself
-- has said the payment succeeded for exactly this amount.
create function app.apply_billing_payment(p_reference text, p_amount bigint, p_channel text, p_paid_at timestamptz)
  returns text language plpgsql security definer set search_path = '' as $$
declare
  pay app.billing_payments;
  v_until timestamptz;
  v_start timestamptz;
  v_end timestamptz;
  v_step interval;
begin
  select * into pay from app.billing_payments where reference = p_reference for update;
  if not found then return 'UNKNOWN'; end if;
  if pay.status = 'PAID' then return 'ALREADY_PAID'; end if;
  if pay.amount_kobo <> p_amount then return 'WRONG_AMOUNT'; end if;

  -- One payment at a time per company, and one founding place at a time overall.
  perform 1 from app.companies where id = pay.company_id for update;
  perform pg_advisory_xact_lock(727002);

  v_step := case pay.interval when 'YEAR' then interval '1 year' else interval '1 month' end;
  select max(ends_at) into v_until from app.plan_periods where company_id = pay.company_id and ends_at > now();
  if pay.kind = 'UPGRADE' and v_until is not null then
    v_start := now();
    v_end := v_until;
  else
    v_start := greatest(now(), coalesce(v_until, now()));
    v_end := v_start + v_step;
  end if;

  update app.billing_payments set status = 'PAID', paid_at = coalesce(p_paid_at, now()), channel = left(p_channel, 40)
  where id = pay.id;
  insert into app.plan_periods (company_id, plan, interval, starts_at, ends_at, payment_id)
  values (pay.company_id, pay.plan, pay.interval, v_start, v_end, pay.id);
  if pay.founding then
    update app.companies set founding_until = coalesce(founding_until, (now() at time zone 'Africa/Lagos')::date + 365),
      founding_counted = founding_counted or pay.live
    where id = pay.company_id;
  end if;
  insert into app.history (company_id, actor_id, actor_name, action, details)
  values (pay.company_id, pay.created_by, pay.created_by_name, 'PLAN_PAID',
          initcap(pay.plan::text) || ' plan, ' || case pay.interval when 'YEAR' then 'yearly' else 'monthly' end ||
          ', ₦' || to_char(pay.amount_kobo / 100.0, 'FM999,999,999,990.00') || ' through Paystack. Paid until ' ||
          to_char(v_end at time zone 'Africa/Lagos', 'FMDD Mon YYYY'));
  return 'PAID';
end $$;

-- Row rules ---------------------------------------------------------------------------

alter table app.billing_payments enable row level security;
alter table app.billing_payments force row level security;
alter table app.plan_periods enable row level security;
alter table app.plan_periods force row level security;

create policy owner_sees_billing on app.billing_payments for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) = 'OWNER');
create policy owner_starts_payment on app.billing_payments for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) = 'OWNER'
              and created_by = app.my_membership_id(company_id) and status = 'PENDING');
create policy staff_see_plan on app.plan_periods for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);

-- Payments are only marked paid by app.apply_billing_payment. Nothing can be deleted.
grant select on app.billing_payments, app.plan_periods to sitebalance_app;
grant insert (company_id, reference, plan, interval, kind, amount_kobo, founding, live, email, created_by, created_by_name)
  on app.billing_payments to sitebalance_app;

revoke all on function app.founding_taken(), app.staff_count(uuid), app.apply_billing_payment(text, bigint, text, timestamptz) from public;
grant execute on function app.founding_taken(), app.staff_count(uuid), app.apply_billing_payment(text, bigint, text, timestamptz) to sitebalance_app;
