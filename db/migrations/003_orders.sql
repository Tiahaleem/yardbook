-- Stage 3, part 1: orders, approvals and the owner's settings for them.
-- Same privacy idea as before: every row belongs to one company, and the rules below
-- hide or refuse anything outside the company the person is working in.

-- Settings the owner controls -----------------------------------------------------

alter table app.companies
  add column address text not null default '' check (length(address) <= 300),
  add column vat_on boolean not null default true,
  -- In hundredths of a percent: 750 = 7.5%.
  add column vat_rate_bp integer not null default 750 check (vat_rate_bp between 0 and 5000),
  -- Discounts above this need the owner. Empty = discounts never need approval.
  add column discount_limit_bp integer default 500 check (discount_limit_bp between 0 and 10000),
  add column credit_approval boolean not null default true,
  add column pay_days integer not null default 14 check (pay_days between 0 and 365),
  -- Only changed by app.take_order_number below.
  add column next_order integer not null default 1001;

grant update (address, vat_on, vat_rate_bp, discount_limit_bp, credit_approval, pay_days) on app.companies to sitebalance_app;

-- Orders ----------------------------------------------------------------------------

create type app.order_status as enum ('NEEDS_APPROVAL', 'CONFIRMED', 'CANCELLED');

create table app.orders (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies (id),
  number integer not null,
  customer_id uuid not null,
  -- Empty means the customer collects from the store.
  site_id uuid,
  status app.order_status not null,
  -- Why it needed the owner: DISCOUNT and/or CREDIT. Kept after approval so it can be shown.
  approval_reasons text[] not null default '{}',
  approved_by uuid,
  approved_by_name text,
  approved_at timestamptz,
  -- The customer has no credit, so goods leave only after they pay.
  pay_first boolean not null default false,
  -- Goes up by one each time the order is changed. Old lines stay, so every change is kept.
  revision integer not null default 1,
  list_kobo bigint not null check (list_kobo >= 0),
  products_kobo bigint not null check (products_kobo >= 0),
  discount_kobo bigint not null default 0 check (discount_kobo between 0 and products_kobo),
  transport_kobo bigint not null default 0 check (transport_kobo >= 0),
  vat_rate_bp integer not null check (vat_rate_bp between 0 and 5000),
  vat_kobo bigint not null check (vat_kobo >= 0),
  total_kobo bigint not null,
  paid_kobo bigint not null default 0 check (paid_kobo >= 0),
  due_on date not null,
  note text not null default '' check (length(note) <= 500),
  cancel_reason text not null default '' check (length(cancel_reason) <= 200),
  created_by uuid not null,
  created_by_name text not null,
  request_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (total_kobo = products_kobo - discount_kobo + transport_kobo + vat_kobo),
  check (total_kobo < 100000000000000),
  -- An order that needed the owner can only be confirmed once the owner has approved it.
  check (status <> 'CONFIRMED' or approval_reasons = '{}' or approved_by is not null),
  check (status <> 'CANCELLED' or length(btrim(cancel_reason)) > 0),
  unique (company_id, number),
  unique (company_id, request_id),
  unique (company_id, id),
  foreign key (company_id, customer_id) references app.customers (company_id, id),
  foreign key (company_id, site_id) references app.customer_sites (company_id, id),
  foreign key (company_id, created_by) references app.memberships (company_id, id),
  foreign key (company_id, approved_by) references app.memberships (company_id, id)
);
create index orders_newest on app.orders (company_id, number desc);
create index orders_by_customer on app.orders (company_id, customer_id, number desc);
create index orders_by_day on app.orders (company_id, created_at);

create table app.order_lines (
  id bigint generated always as identity primary key,
  company_id uuid not null,
  order_id uuid not null,
  revision integer not null,
  position smallint not null check (position between 1 and 100),
  product_id uuid not null,
  -- A copy of the product as it was, so old orders never change when a product does.
  name text not null,
  spec text not null,
  unit text not null,
  decimals smallint not null check (decimals in (0, 3)),
  quantity numeric(18, 3) not null check (quantity > 0 and quantity < 1000000000000),
  list_price_kobo bigint not null check (list_price_kobo >= 0),
  price_kobo bigint not null check (price_kobo between 0 and 100000000000000),
  total_kobo bigint not null check (total_kobo >= 0),
  -- Filled in by deliveries (next part). Until then, the whole quantity is promised.
  delivered numeric(18, 3) not null default 0 check (delivered >= 0 and delivered <= quantity),
  check (quantity = round(quantity, decimals)),
  unique (company_id, order_id, revision, position),
  unique (company_id, order_id, revision, product_id),
  foreign key (company_id, order_id) references app.orders (company_id, id),
  foreign key (company_id, product_id) references app.products (company_id, id)
);
create index order_lines_by_product on app.order_lines (company_id, product_id);

-- The story of one order: created, changed, approved, cancelled.
create table app.order_events (
  id bigint generated always as identity primary key,
  company_id uuid not null,
  order_id uuid not null,
  actor_id uuid not null,
  actor_name text not null,
  action text not null,
  details text not null default '',
  created_at timestamptz not null default now(),
  foreign key (company_id, order_id) references app.orders (company_id, id),
  foreign key (company_id, actor_id) references app.memberships (company_id, id)
);
create index order_events_by_order on app.order_events (company_id, order_id, id);

-- What is promised to customers but not yet delivered, per product.
create view app.promised with (security_invoker = true) as
  select l.company_id, l.product_id, sum(l.quantity - l.delivered) as quantity
  from app.order_lines l
  join app.orders o on o.company_id = l.company_id and o.id = l.order_id and o.revision = l.revision
  where o.status <> 'CANCELLED'
  group by l.company_id, l.product_id;

-- Rules the database itself enforces ------------------------------------------------

-- Order numbers go up one at a time per company, even when two people save at once.
create function app.take_order_number(p_company uuid) returns integer language plpgsql
  security definer set search_path = '' as $$
declare
  v_number integer;
begin
  if p_company is distinct from app.current_company_id() or app.my_role(p_company) is null then
    raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
  end if;
  update app.companies set next_order = next_order + 1 where id = p_company returning next_order - 1 into v_number;
  return v_number;
end $$;

-- Only the owner can approve, and a cancelled order stays cancelled.
create function app.guard_order() returns trigger language plpgsql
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
  new.updated_at := now();
  return new;
end $$;

create trigger guard_order before insert or update on app.orders
  for each row execute function app.guard_order();

-- Row rules ---------------------------------------------------------------------------

alter table app.orders enable row level security;
alter table app.orders force row level security;
alter table app.order_lines enable row level security;
alter table app.order_lines force row level security;
alter table app.order_events enable row level security;
alter table app.order_events force row level security;

create policy staff_see_orders on app.orders for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy staff_add_orders on app.orders for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) is not null
              and created_by = app.my_membership_id(company_id));
create policy staff_edit_orders on app.orders for update to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null)
  with check (company_id = app.current_company_id());

create policy staff_see_lines on app.order_lines for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy staff_add_lines on app.order_lines for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) is not null);

create policy staff_see_order_events on app.order_events for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy staff_add_order_events on app.order_events for insert to sitebalance_app
  with check (company_id = app.current_company_id() and actor_id = app.my_membership_id(company_id));

-- Nothing can be deleted. Old order lines and order history can never be changed.
grant select on app.orders, app.order_lines, app.order_events, app.promised to sitebalance_app;
grant insert (company_id, number, customer_id, site_id, status, approval_reasons, approved_by, approved_by_name, approved_at,
              pay_first, list_kobo, products_kobo, discount_kobo, transport_kobo, vat_rate_bp, vat_kobo, total_kobo,
              due_on, note, created_by, created_by_name, request_id) on app.orders to sitebalance_app;
grant update (site_id, status, approval_reasons, approved_by, approved_by_name, approved_at, pay_first, revision,
              list_kobo, products_kobo, discount_kobo, transport_kobo, vat_rate_bp, vat_kobo, total_kobo,
              due_on, note, cancel_reason) on app.orders to sitebalance_app;
grant insert (company_id, order_id, revision, position, product_id, name, spec, unit, decimals, quantity,
              list_price_kobo, price_kobo, total_kobo) on app.order_lines to sitebalance_app;
grant insert (company_id, order_id, actor_id, actor_name, action, details) on app.order_events to sitebalance_app;

revoke all on function app.take_order_number(uuid), app.guard_order() from public;
grant execute on function app.take_order_number(uuid) to sitebalance_app;
