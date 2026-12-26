-- Stage 2: products, stock counts, customers and their delivery places.
-- Same privacy idea as 001: every row belongs to one company, and the rules below
-- hide or refuse anything outside the company the person is working in.

-- Products ---------------------------------------------------------------------

create table app.products (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies (id),
  name text not null check (length(btrim(name)) between 1 and 120),
  spec text not null default '' check (length(spec) <= 120),
  unit text not null check (length(btrim(unit)) between 1 and 30),
  -- 0 = whole numbers only (pieces, bags). 3 = part amounts allowed (2.5 tonnes).
  decimals smallint not null default 0 check (decimals in (0, 3)),
  price_kobo bigint not null check (price_kobo between 1 and 100000000000000),
  track_stock boolean not null default true,
  -- Only changed by the stock trigger below, never directly.
  in_store numeric(18, 3) not null default 0 check (in_store >= 0),
  alert_at numeric(18, 3) check (alert_at >= 0),
  active boolean not null default true,
  version integer not null default 1,
  request_id uuid not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  check (in_store = round(in_store, decimals)),
  check (alert_at is null or alert_at = round(alert_at, decimals)),
  unique (company_id, id),
  unique (company_id, request_id),
  foreign key (company_id, created_by) references app.memberships (company_id, id)
);
create unique index products_unique_name on app.products (company_id, lower(btrim(name)), lower(btrim(spec)));

create type app.stock_kind as enum ('OPENING', 'ADDED', 'CORRECTED');

create table app.stock_moves (
  id bigint generated always as identity primary key,
  company_id uuid not null references app.companies (id),
  product_id uuid not null,
  kind app.stock_kind not null,
  change numeric(18, 3) not null default 0,
  counted numeric(18, 3) check (counted >= 0),
  expected numeric(18, 3),
  after numeric(18, 3) not null default 0,
  reason text not null default '' check (length(reason) <= 120),
  note text not null default '' check (length(note) <= 300),
  happened_on date not null,
  actor_id uuid not null,
  actor_name text not null,
  request_id uuid not null,
  created_at timestamptz not null default now(),
  unique (company_id, request_id),
  foreign key (company_id, product_id) references app.products (company_id, id),
  foreign key (company_id, actor_id) references app.memberships (company_id, id)
);
create index stock_moves_by_product on app.stock_moves (company_id, product_id, id desc);

-- Every stock change goes through here, one at a time per product, so the count and
-- its history always agree and two people cannot overwrite each other.
create function app.apply_stock_move() returns trigger language plpgsql
  security definer set search_path = '' as $$
declare
  p app.products;
begin
  if new.company_id is distinct from app.current_company_id()
     or app.my_role(new.company_id) not in ('OWNER', 'MANAGER') then
    raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
  end if;
  select * into p from app.products where company_id = new.company_id and id = new.product_id for update;
  if not found then raise exception using errcode = 'SB004', message = 'PRODUCT_NOT_FOUND'; end if;
  -- The same save sent again (for example after the internet dropped). Change nothing;
  -- the duplicate is then refused and the backend shows what the first save did.
  if exists (select 1 from app.stock_moves where company_id = new.company_id and request_id = new.request_id) then
    return new;
  end if;
  if not p.active then raise exception using errcode = 'SB004', message = 'PRODUCT_ARCHIVED'; end if;
  if not p.track_stock then raise exception using errcode = 'SB004', message = 'NOT_COUNTED'; end if;

  if new.kind = 'CORRECTED' then
    if new.counted is null or new.expected is null then raise exception using errcode = 'SB004', message = 'BAD_QUANTITY'; end if;
    if btrim(new.reason) = '' then raise exception using errcode = 'SB004', message = 'REASON_NEEDED'; end if;
    if p.in_store <> new.expected then raise exception using errcode = 'SB004', message = 'STOCK_CHANGED'; end if;
    if new.counted <> round(new.counted, p.decimals) then raise exception using errcode = 'SB004', message = 'WHOLE_NUMBERS'; end if;
    new.change := new.counted - p.in_store;
    if new.change = 0 then raise exception using errcode = 'SB004', message = 'NO_CHANGE'; end if;
  else
    new.counted := null;
    new.expected := null;
    if new.change <= 0 then raise exception using errcode = 'SB004', message = 'BAD_QUANTITY'; end if;
    if new.change <> round(new.change, p.decimals) then raise exception using errcode = 'SB004', message = 'WHOLE_NUMBERS'; end if;
  end if;

  if p.in_store + new.change >= 1000000000000 then raise exception using errcode = 'SB004', message = 'TOO_MUCH'; end if;
  new.after := p.in_store + new.change;
  if new.after < 0 then raise exception using errcode = 'SB004', message = 'BELOW_ZERO'; end if;
  update app.products set in_store = new.after where id = p.id;
  return new;
end $$;

create trigger apply_stock_move before insert on app.stock_moves
  for each row execute function app.apply_stock_move();

-- Customers --------------------------------------------------------------------

create table app.customers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies (id),
  name text not null check (length(btrim(name)) between 1 and 120),
  contact_name text not null default '' check (length(contact_name) <= 120),
  phone text not null check (length(btrim(phone)) between 5 and 32),
  email text not null default '' check (length(email) <= 254),
  credit_limit_kobo bigint not null default 0 check (credit_limit_kobo between 0 and 100000000000000),
  version integer not null default 1,
  request_id uuid not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, request_id),
  foreign key (company_id, created_by) references app.memberships (company_id, id)
);
create index customers_by_name on app.customers (company_id, lower(name));

create table app.customer_sites (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies (id),
  customer_id uuid not null,
  address text not null check (length(btrim(address)) between 3 and 300),
  landmark text not null default '' check (length(landmark) <= 200),
  receiver_name text not null check (length(btrim(receiver_name)) between 1 and 120),
  receiver_phone text not null check (length(btrim(receiver_phone)) between 5 and 32),
  active boolean not null default true,
  version integer not null default 1,
  request_id uuid not null,
  created_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, request_id),
  foreign key (company_id, customer_id) references app.customers (company_id, id)
);
create index customer_sites_by_customer on app.customer_sites (company_id, customer_id);

-- Only the owner may give credit, whatever screen or request tries it.
create function app.owner_sets_credit() returns trigger language plpgsql
  security definer set search_path = '' as $$
begin
  if (tg_op = 'INSERT' and new.credit_limit_kobo <> 0)
     or (tg_op = 'UPDATE' and new.credit_limit_kobo <> old.credit_limit_kobo) then
    if app.my_role(new.company_id) is distinct from 'OWNER' then
      raise exception using errcode = 'SB005', message = 'OWNER_ONLY_CREDIT';
    end if;
  end if;
  return new;
end $$;

create trigger owner_sets_credit before insert or update of credit_limit_kobo on app.customers
  for each row execute function app.owner_sets_credit();

-- Row rules ----------------------------------------------------------------------

alter table app.products enable row level security;
alter table app.products force row level security;
alter table app.stock_moves enable row level security;
alter table app.stock_moves force row level security;
alter table app.customers enable row level security;
alter table app.customers force row level security;
alter table app.customer_sites enable row level security;
alter table app.customer_sites force row level security;

create policy staff_see_products on app.products for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy leaders_add_products on app.products for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) in ('OWNER', 'MANAGER')
              and created_by = app.my_membership_id(company_id));
create policy leaders_edit_products on app.products for update to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) in ('OWNER', 'MANAGER'))
  with check (company_id = app.current_company_id());

create policy staff_see_stock on app.stock_moves for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy leaders_move_stock on app.stock_moves for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) in ('OWNER', 'MANAGER')
              and actor_id = app.my_membership_id(company_id));

create policy staff_see_customers on app.customers for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy staff_add_customers on app.customers for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) is not null
              and created_by = app.my_membership_id(company_id));
create policy staff_edit_customers on app.customers for update to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null)
  with check (company_id = app.current_company_id());

create policy staff_see_sites on app.customer_sites for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy staff_add_sites on app.customer_sites for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy staff_edit_sites on app.customer_sites for update to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null)
  with check (company_id = app.current_company_id());

-- Nothing can be deleted. Stock history cannot be changed. Stock counts change only through moves.
grant select on app.products, app.stock_moves, app.customers, app.customer_sites to sitebalance_app;
grant insert (company_id, name, spec, unit, decimals, price_kobo, track_stock, alert_at, request_id, created_by)
  on app.products to sitebalance_app;
grant update (name, spec, unit, decimals, price_kobo, track_stock, alert_at, active, version) on app.products to sitebalance_app;
grant insert (company_id, product_id, kind, change, counted, expected, reason, note, happened_on, actor_id, actor_name, request_id)
  on app.stock_moves to sitebalance_app;
grant insert (company_id, name, contact_name, phone, email, credit_limit_kobo, request_id, created_by)
  on app.customers to sitebalance_app;
grant update (name, contact_name, phone, email, credit_limit_kobo, version) on app.customers to sitebalance_app;
grant insert (company_id, customer_id, address, landmark, receiver_name, receiver_phone, request_id)
  on app.customer_sites to sitebalance_app;
grant update (address, landmark, receiver_name, receiver_phone, active, version) on app.customer_sites to sitebalance_app;

revoke all on function app.apply_stock_move(), app.owner_sets_credit() from public;
