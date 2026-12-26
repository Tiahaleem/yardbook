-- Stage 3, part 3: deliveries, delivery notes, and the details printed on invoices.
--
-- A delivery takes some or all of an order's goods out of the store ("on the way").
-- When it arrives, someone confirms what arrived, what broke and what came back.
-- Returned goods go back into the store. Broken and returned goods still count as
-- "left to deliver" on the order, so they can be sent again (or the order changed).

alter table app.companies
  add column next_delivery integer not null default 1,
  add column rc_number text not null default '' check (length(rc_number) <= 30),
  add column tin text not null default '' check (length(tin) <= 30),
  add column bank_name text not null default '' check (length(bank_name) <= 60),
  add column account_name text not null default '' check (length(account_name) <= 100),
  add column account_number text not null default '' check (account_number ~ '^[0-9]{0,20}$'),
  add column invoice_note text not null default '' check (length(invoice_note) <= 300);
grant update (rc_number, tin, bank_name, account_name, account_number, invoice_note) on app.companies to sitebalance_app;

create type app.delivery_status as enum ('ON_THE_WAY', 'DELIVERED', 'CANCELLED');

create table app.deliveries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies (id),
  order_id uuid not null,
  number integer not null,
  status app.delivery_status not null default 'ON_THE_WAY',
  -- The customer picked the goods up at the store.
  collected boolean not null default false,
  driver_name text not null default '' check (length(driver_name) <= 80),
  driver_phone text not null default '' check (length(driver_phone) <= 30),
  vehicle text not null default '' check (length(vehicle) <= 40),
  note text not null default '' check (length(note) <= 300),
  loaded_by uuid not null,
  loaded_by_name text not null,
  created_at timestamptz not null default now(),
  received_by text not null default '' check (length(received_by) <= 80),
  confirm_note text not null default '' check (length(confirm_note) <= 300),
  confirmed_by_name text,
  confirmed_at timestamptz,
  cancel_reason text not null default '' check (length(cancel_reason) <= 200),
  cancelled_by_name text,
  cancelled_at timestamptz,
  request_id uuid not null,
  check (status <> 'DELIVERED' or confirmed_at is not null),
  check (status <> 'CANCELLED' or (cancelled_at is not null and length(btrim(cancel_reason)) > 0)),
  unique (company_id, number),
  unique (company_id, request_id),
  unique (company_id, id),
  foreign key (company_id, order_id) references app.orders (company_id, id),
  foreign key (company_id, loaded_by) references app.memberships (company_id, id)
);
create index deliveries_by_order on app.deliveries (company_id, order_id);
create index deliveries_by_status on app.deliveries (company_id, status, number desc);

create table app.delivery_lines (
  id bigint generated always as identity primary key,
  company_id uuid not null,
  delivery_id uuid not null,
  product_id uuid not null,
  -- Copied from the order when loaded, so the delivery note never changes.
  name text not null,
  spec text not null,
  unit text not null,
  decimals smallint not null check (decimals in (0, 3)),
  loaded numeric(18, 3) not null check (loaded > 0),
  -- Empty until the delivery is confirmed.
  arrived numeric(18, 3) check (arrived >= 0),
  broken numeric(18, 3) check (broken >= 0),
  returned numeric(18, 3) check (returned >= 0),
  check ((arrived is null and broken is null and returned is null)
         or (arrived is not null and broken is not null and returned is not null and arrived + broken + returned = loaded)),
  check (loaded = round(loaded, decimals)),
  unique (company_id, delivery_id, product_id),
  foreign key (company_id, delivery_id) references app.deliveries (company_id, id),
  foreign key (company_id, product_id) references app.products (company_id, id)
);
create index delivery_lines_by_product on app.delivery_lines (company_id, product_id);

alter table app.stock_moves add column delivery_id uuid;
alter table app.stock_moves add foreign key (company_id, delivery_id) references app.deliveries (company_id, id);
-- A delivery can move each product's stock only once for each kind of change.
create unique index stock_moves_once_per_delivery on app.stock_moves (company_id, delivery_id, product_id, kind) where delivery_id is not null;

-- How much of a product has left the store for an order: what arrived on confirmed
-- deliveries, plus everything still on the way.
create function app.taken(p_company uuid, p_order uuid, p_product uuid) returns numeric language sql stable
  set search_path = '' as $$
  select coalesce(sum(case when d.status = 'DELIVERED' then dl.arrived else dl.loaded end), 0)
  from app.delivery_lines dl
  join app.deliveries d on d.company_id = dl.company_id and d.id = dl.delivery_id
  where dl.company_id = p_company and d.order_id = p_order and dl.product_id = p_product and d.status <> 'CANCELLED'
$$;

-- Promised now means: ordered, but not yet out of the store.
create or replace view app.promised with (security_invoker = true) as
  select l.company_id, l.product_id, sum(greatest(l.quantity - app.taken(l.company_id, l.order_id, l.product_id), 0)) as quantity
  from app.order_lines l
  join app.orders o on o.company_id = l.company_id and o.id = l.order_id and o.revision = l.revision
  where o.status <> 'CANCELLED'
  group by l.company_id, l.product_id;

-- Rules the database itself enforces ------------------------------------------------

create function app.take_delivery_number(p_company uuid) returns integer language plpgsql
  security definer set search_path = '' as $$
declare
  v_number integer;
begin
  if p_company is distinct from app.current_company_id() or app.my_role(p_company) is null then
    raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
  end if;
  update app.companies set next_delivery = next_delivery + 1 where id = p_company returning next_delivery - 1 into v_number;
  return v_number;
end $$;

-- The order rule again, now also refusing to cancel an order whose goods have left.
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
  if tg_op = 'UPDATE' and new.status = 'CANCELLED' and exists (
       select 1 from app.deliveries where company_id = new.company_id and order_id = new.id and status <> 'CANCELLED') then
    raise exception using errcode = 'SB008', message = 'HAS_DELIVERIES';
  end if;
  if new.paid_kobo < new.total_kobo then
    new.paid_on := null;
  elsif new.paid_on is null then
    new.paid_on := (now() at time zone 'Africa/Lagos')::date;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- Stock changes from deliveries: anyone in the company may make them, but only exactly
-- what the delivery says, once. All other stock changes stay with the owner and managers.
create or replace function app.apply_stock_move() returns trigger language plpgsql
  security definer set search_path = '' as $$
declare
  p app.products;
  v_loaded numeric;
  v_returned numeric;
  v_status text;
  v_expected numeric;
begin
  if new.kind::text in ('LOADED', 'RETURNED', 'UNLOADED') then
    if new.company_id is distinct from app.current_company_id() or app.my_role(new.company_id) is null or new.delivery_id is null then
      raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
    end if;
    select dl.loaded, dl.returned, d.status::text into v_loaded, v_returned, v_status
    from app.delivery_lines dl join app.deliveries d on d.company_id = dl.company_id and d.id = dl.delivery_id
    where dl.company_id = new.company_id and dl.delivery_id = new.delivery_id and dl.product_id = new.product_id;
    if not found then raise exception using errcode = 'SB004', message = 'NOT_ALLOWED'; end if;
    v_expected := case new.kind::text
      when 'LOADED' then -v_loaded
      when 'RETURNED' then case when v_status = 'DELIVERED' then v_returned end
      when 'UNLOADED' then case when v_status = 'CANCELLED' then v_loaded end end;
    if v_expected is null or v_expected = 0 or new.change <> v_expected then
      raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
    end if;
    select * into p from app.products where company_id = new.company_id and id = new.product_id for update;
    if not p.track_stock then raise exception using errcode = 'SB004', message = 'NOT_COUNTED'; end if;
    new.counted := null;
    new.expected := null;
    new.after := p.in_store + new.change;
    if new.after < 0 then raise exception using errcode = 'SB008', message = 'NOT_ENOUGH_IN_STORE'; end if;
    update app.products set in_store = new.after where id = p.id;
    return new;
  end if;

  if new.company_id is distinct from app.current_company_id()
     or app.my_role(new.company_id) not in ('OWNER', 'MANAGER') then
    raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
  end if;
  if new.delivery_id is not null then raise exception using errcode = 'SB004', message = 'NOT_ALLOWED'; end if;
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

-- Writes one delivery stock change. Used by the delivery rules below.
create function app.delivery_stock(p_delivery app.deliveries, p_line app.delivery_lines, p_kind text, p_change numeric, p_actor text)
  returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (select track_stock from app.products where company_id = p_line.company_id and id = p_line.product_id) then return; end if;
  insert into app.stock_moves (company_id, product_id, kind, change, happened_on, actor_id, actor_name, request_id, delivery_id, note)
  values (p_line.company_id, p_line.product_id, p_kind::app.stock_kind, p_change, (now() at time zone 'Africa/Lagos')::date,
          app.my_membership_id(p_line.company_id), p_actor, gen_random_uuid(), p_delivery.id,
          'Delivery D-' || lpad(p_delivery.number::text, 4, '0'));
end $$;

-- Loading: only for an approved order (paid first if the customer has no credit), never
-- more than is left to deliver, and only in the same save that made the delivery.
create function app.check_delivery_line() returns trigger language plpgsql
  security definer set search_path = '' as $$
declare
  d app.deliveries;
  o app.orders;
  l app.order_lines;
begin
  if new.company_id is distinct from app.current_company_id() or app.my_role(new.company_id) is null then
    raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
  end if;
  select * into d from app.deliveries where company_id = new.company_id and id = new.delivery_id;
  if not found or d.status <> 'ON_THE_WAY' or d.created_at <> now() then
    raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
  end if;
  select * into o from app.orders where company_id = new.company_id and id = d.order_id for update;
  if o.status = 'CANCELLED' then raise exception using errcode = 'SB006', message = 'ORDER_CANCELLED'; end if;
  if o.status <> 'CONFIRMED' then raise exception using errcode = 'SB008', message = 'NOT_APPROVED_YET'; end if;
  if o.pay_first and o.paid_kobo < o.total_kobo then raise exception using errcode = 'SB008', message = 'PAY_FIRST'; end if;
  select * into l from app.order_lines
  where company_id = o.company_id and order_id = o.id and revision = o.revision and product_id = new.product_id;
  if not found then raise exception using errcode = 'SB008', message = 'NOT_IN_ORDER'; end if;
  if new.loaded > l.quantity - app.taken(o.company_id, o.id, new.product_id) then
    raise exception using errcode = 'SB008', message = 'MORE_THAN_ORDERED';
  end if;
  if new.loaded <> round(new.loaded, l.decimals) then raise exception using errcode = 'SB004', message = 'WHOLE_NUMBERS'; end if;
  new.name := l.name;
  new.spec := l.spec;
  new.unit := l.unit;
  new.decimals := l.decimals;
  new.arrived := null;
  new.broken := null;
  new.returned := null;
  return new;
end $$;

create function app.load_delivery_line() returns trigger language plpgsql
  security definer set search_path = '' as $$
declare
  d app.deliveries;
begin
  select * into d from app.deliveries where company_id = new.company_id and id = new.delivery_id;
  perform app.delivery_stock(d, new, 'LOADED', -new.loaded, d.loaded_by_name);
  return null;
end $$;

create trigger check_delivery_line before insert on app.delivery_lines
  for each row execute function app.check_delivery_line();
create trigger load_delivery_line after insert on app.delivery_lines
  for each row execute function app.load_delivery_line();

-- What arrived can only be written while the delivery is still on the way.
create function app.guard_delivery_line() returns trigger language plpgsql
  security definer set search_path = '' as $$
begin
  if (select status from app.deliveries where company_id = new.company_id and id = new.delivery_id) <> 'ON_THE_WAY' then
    raise exception using errcode = 'SB008', message = 'DELIVERY_CLOSED';
  end if;
  if new.arrived <> round(new.arrived, new.decimals) or new.broken <> round(new.broken, new.decimals)
     or new.returned <> round(new.returned, new.decimals) then
    raise exception using errcode = 'SB004', message = 'WHOLE_NUMBERS';
  end if;
  return new;
end $$;

create trigger guard_delivery_line before update on app.delivery_lines
  for each row execute function app.guard_delivery_line();

-- Confirming or cancelling happens once. Cancelling is for the owner, a manager or the
-- person who loaded it.
create function app.guard_delivery() returns trigger language plpgsql
  security definer set search_path = '' as $$
begin
  if old.status <> 'ON_THE_WAY' then raise exception using errcode = 'SB008', message = 'DELIVERY_CLOSED'; end if;
  if new.status = 'DELIVERED' then
    if exists (select 1 from app.delivery_lines where company_id = new.company_id and delivery_id = new.id and arrived is null) then
      raise exception using errcode = 'SB008', message = 'CONFIRM_EVERY_LINE';
    end if;
    new.confirmed_at := now();
  elsif new.status = 'CANCELLED' then
    if app.my_role(new.company_id) not in ('OWNER', 'MANAGER') and new.loaded_by <> app.my_membership_id(new.company_id) then
      raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
    end if;
    new.cancelled_at := now();
  end if;
  return new;
end $$;

-- After confirming, returned goods go back in the store. After cancelling, everything does.
create function app.close_delivery() returns trigger language plpgsql
  security definer set search_path = '' as $$
declare
  line app.delivery_lines;
begin
  for line in select * from app.delivery_lines where company_id = new.company_id and delivery_id = new.id order by product_id loop
    if new.status = 'DELIVERED' and line.returned > 0 then
      perform app.delivery_stock(new, line, 'RETURNED', line.returned, new.confirmed_by_name);
    elsif new.status = 'CANCELLED' then
      perform app.delivery_stock(new, line, 'UNLOADED', line.loaded, new.cancelled_by_name);
    end if;
  end loop;
  return null;
end $$;

create trigger guard_delivery before update on app.deliveries
  for each row execute function app.guard_delivery();
create trigger close_delivery after update on app.deliveries
  for each row when (old.status = 'ON_THE_WAY' and new.status <> 'ON_THE_WAY') execute function app.close_delivery();

-- Row rules ---------------------------------------------------------------------------

alter table app.deliveries enable row level security;
alter table app.deliveries force row level security;
alter table app.delivery_lines enable row level security;
alter table app.delivery_lines force row level security;

create policy staff_see_deliveries on app.deliveries for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy staff_add_deliveries on app.deliveries for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) is not null
              and loaded_by = app.my_membership_id(company_id) and status = 'ON_THE_WAY');
create policy staff_close_deliveries on app.deliveries for update to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null)
  with check (company_id = app.current_company_id());

create policy staff_see_delivery_lines on app.delivery_lines for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy staff_add_delivery_lines on app.delivery_lines for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy staff_confirm_delivery_lines on app.delivery_lines for update to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null)
  with check (company_id = app.current_company_id());

drop policy leaders_move_stock on app.stock_moves;
create policy staff_move_stock on app.stock_moves for insert to sitebalance_app
  with check (company_id = app.current_company_id() and actor_id = app.my_membership_id(company_id)
              and (app.my_role(company_id) in ('OWNER', 'MANAGER') or kind::text in ('LOADED', 'RETURNED', 'UNLOADED')));

-- Nothing can be deleted. A delivery's goods and driver never change once saved.
grant select on app.deliveries, app.delivery_lines to sitebalance_app;
grant insert (company_id, order_id, number, collected, driver_name, driver_phone, vehicle, note, loaded_by, loaded_by_name, request_id)
  on app.deliveries to sitebalance_app;
grant update (status, received_by, confirm_note, confirmed_by_name, cancel_reason, cancelled_by_name) on app.deliveries to sitebalance_app;
grant insert (company_id, delivery_id, product_id, loaded) on app.delivery_lines to sitebalance_app;
grant update (arrived, broken, returned) on app.delivery_lines to sitebalance_app;
grant insert (delivery_id) on app.stock_moves to sitebalance_app;

revoke all on function app.take_delivery_number(uuid), app.delivery_stock(app.deliveries, app.delivery_lines, text, numeric, text),
  app.check_delivery_line(), app.load_delivery_line(), app.guard_delivery_line(), app.guard_delivery(), app.close_delivery() from public;
grant execute on function app.take_delivery_number(uuid), app.taken(uuid, uuid, uuid) to sitebalance_app;
