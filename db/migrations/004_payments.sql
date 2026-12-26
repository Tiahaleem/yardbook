-- Stage 3, part 2: payments and receipts.
-- One payment = one receipt. A payment can pay one order, or be spread over several
-- of the customer's orders (oldest first). Payments are never deleted: a mistake is
-- "reversed" with a reason, and the orders owe that money again.

create type app.pay_method as enum ('CASH', 'TRANSFER', 'POS', 'CHEQUE', 'OTHER');

alter table app.companies add column next_receipt integer not null default 1;

-- The day an order became fully paid. Kept up to date by the rules below.
alter table app.orders add column paid_on date;
alter table app.orders add constraint paid_not_above_total check (paid_kobo <= total_kobo);
create index orders_unpaid on app.orders (company_id, customer_id, due_on) where status <> 'CANCELLED' and paid_kobo < total_kobo;

create table app.payments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies (id),
  customer_id uuid not null,
  number integer not null,
  amount_kobo bigint not null check (amount_kobo > 0 and amount_kobo < 100000000000000),
  method app.pay_method not null,
  paid_on date not null,
  reference text not null default '' check (length(reference) <= 80),
  note text not null default '' check (length(note) <= 300),
  recorded_by uuid not null,
  recorded_by_name text not null,
  request_id uuid not null,
  created_at timestamptz not null default now(),
  reversed_at timestamptz,
  reversed_by_name text,
  reverse_reason text not null default '' check (length(reverse_reason) <= 200),
  check (reversed_at is null or length(btrim(reverse_reason)) > 0),
  unique (company_id, number),
  unique (company_id, request_id),
  unique (company_id, id),
  foreign key (company_id, customer_id) references app.customers (company_id, id),
  foreign key (company_id, recorded_by) references app.memberships (company_id, id)
);
create index payments_newest on app.payments (company_id, number desc);
create index payments_by_customer on app.payments (company_id, customer_id, number desc);
create index payments_by_day on app.payments (company_id, paid_on);

-- Which orders a payment paid, and how much of each.
create table app.payment_parts (
  id bigint generated always as identity primary key,
  company_id uuid not null,
  payment_id uuid not null,
  order_id uuid not null,
  amount_kobo bigint not null check (amount_kobo > 0),
  unique (company_id, payment_id, order_id),
  foreign key (company_id, payment_id) references app.payments (company_id, id),
  foreign key (company_id, order_id) references app.orders (company_id, id)
);
create index payment_parts_by_order on app.payment_parts (company_id, order_id);

-- Rules the database itself enforces ------------------------------------------------

create function app.take_receipt_number(p_company uuid) returns integer language plpgsql
  security definer set search_path = '' as $$
declare
  v_number integer;
begin
  if p_company is distinct from app.current_company_id() or app.my_role(p_company) is null then
    raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
  end if;
  update app.companies set next_receipt = next_receipt + 1 where id = p_company returning next_receipt - 1 into v_number;
  return v_number;
end $$;

-- The order rule from 003, now also keeping the "fully paid on" date right, and refusing
-- to cancel an order that has money paid on it.
create or replace function app.guard_order() returns trigger language plpgsql
  security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.status = 'CANCELLED' then
    raise exception using errcode = 'SB006', message = 'ORDER_CANCELLED';
  end if;
  if new.approved_by is not null and (tg_op = 'INSERT' or new.approved_by is distinct from old.approved_by
                                      or new.approved_at is distinct from old.approved_at) then
    if app.my_role(new.company_id) is distinct from 'OWNER'
       or new.approved_by is distinct from app.my_membership_id(new.company_id) then
      raise exception using errcode = 'SB006', message = 'OWNER_APPROVES';
    end if;
  end if;
  if new.status = 'CANCELLED' and new.paid_kobo > 0 then
    raise exception using errcode = 'SB007', message = 'HAS_PAYMENTS';
  end if;
  if new.paid_kobo < new.total_kobo then
    new.paid_on := null;
  elsif new.paid_on is null then
    new.paid_on := (now() at time zone 'Africa/Lagos')::date;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- Each part of a payment adds to its order, one at a time, and can never pay more than is owed.
create function app.apply_payment_part() returns trigger language plpgsql
  security definer set search_path = '' as $$
declare
  p app.payments;
  o app.orders;
begin
  if new.company_id is distinct from app.current_company_id() or app.my_role(new.company_id) is null then
    raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
  end if;
  select * into p from app.payments where company_id = new.company_id and id = new.payment_id;
  if not found or p.reversed_at is not null then raise exception using errcode = 'SB004', message = 'NOT_ALLOWED'; end if;
  select * into o from app.orders where company_id = new.company_id and id = new.order_id for update;
  if not found or o.customer_id <> p.customer_id then raise exception using errcode = 'SB004', message = 'NOT_ALLOWED'; end if;
  if o.status = 'CANCELLED' then raise exception using errcode = 'SB006', message = 'ORDER_CANCELLED'; end if;
  if new.amount_kobo > o.total_kobo - o.paid_kobo then raise exception using errcode = 'SB007', message = 'MORE_THAN_OWED'; end if;
  update app.orders set paid_kobo = paid_kobo + new.amount_kobo,
    paid_on = case when paid_kobo + new.amount_kobo >= total_kobo then p.paid_on end
  where id = o.id;
  return new;
end $$;

create trigger apply_payment_part before insert on app.payment_parts
  for each row execute function app.apply_payment_part();

-- When the save finishes, the parts must add up to the payment exactly.
create function app.check_payment_parts() returns trigger language plpgsql
  security definer set search_path = '' as $$
begin
  if (select coalesce(sum(amount_kobo), 0) from app.payment_parts
      where company_id = new.company_id and payment_id = new.id) <> new.amount_kobo then
    raise exception using errcode = 'SB007', message = 'PARTS_DO_NOT_ADD_UP';
  end if;
  return null;
end $$;

create constraint trigger check_payment_parts after insert on app.payments
  deferrable initially deferred for each row execute function app.check_payment_parts();

-- Reversing: only the owner or a manager, only once, and the orders owe the money again.
create function app.reverse_payment() returns trigger language plpgsql
  security definer set search_path = '' as $$
declare
  part app.payment_parts;
begin
  if old.reversed_at is not null then raise exception using errcode = 'SB007', message = 'ALREADY_REVERSED'; end if;
  if new.reversed_at is null then return new; end if;
  if app.my_role(new.company_id) not in ('OWNER', 'MANAGER') then
    raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
  end if;
  for part in select * from app.payment_parts where company_id = new.company_id and payment_id = new.id order by order_id loop
    update app.orders set paid_kobo = paid_kobo - part.amount_kobo, paid_on = null
    where company_id = part.company_id and id = part.order_id;
  end loop;
  return new;
end $$;

create trigger reverse_payment before update on app.payments
  for each row execute function app.reverse_payment();

-- Row rules ---------------------------------------------------------------------------

alter table app.payments enable row level security;
alter table app.payments force row level security;
alter table app.payment_parts enable row level security;
alter table app.payment_parts force row level security;

create policy staff_see_payments on app.payments for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy staff_add_payments on app.payments for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) is not null
              and recorded_by = app.my_membership_id(company_id) and reversed_at is null);
create policy leaders_reverse_payments on app.payments for update to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) in ('OWNER', 'MANAGER'))
  with check (company_id = app.current_company_id());

create policy staff_see_parts on app.payment_parts for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy staff_add_parts on app.payment_parts for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) is not null);

-- Nothing can be deleted, and a payment's amount, date and orders can never be changed.
grant select on app.payments, app.payment_parts to sitebalance_app;
grant insert (company_id, customer_id, number, amount_kobo, method, paid_on, reference, note, recorded_by, recorded_by_name, request_id)
  on app.payments to sitebalance_app;
grant update (reversed_at, reversed_by_name, reverse_reason) on app.payments to sitebalance_app;
grant insert (company_id, payment_id, order_id, amount_kobo) on app.payment_parts to sitebalance_app;

revoke all on function app.take_receipt_number(uuid), app.apply_payment_part(), app.check_payment_parts(), app.reverse_payment() from public;
grant execute on function app.take_receipt_number(uuid) to sitebalance_app;
