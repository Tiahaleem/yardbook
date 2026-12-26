-- Price lists and customer statements, to view on screen, print, and share with a private link.

-- Two new kinds of customer link. A price list link points at the company and always shows today's prices.
-- A statement link points at a customer and remembers the dates it covers; a customer can have several.
alter table app.share_links drop constraint share_links_kind_check;
alter table app.share_links add constraint share_links_kind_check check (kind in ('INVOICE', 'RECEIPT', 'DELIVERY', 'PRICES', 'STATEMENT'));
alter table app.share_links add column period_from date;
alter table app.share_links add column period_to date;
alter table app.share_links add check (kind = 'STATEMENT' or (period_from is null and period_to is null));
alter table app.share_links add check (period_from is null or period_to is null or period_from <= period_to);
drop index app.share_links_one_live;
create unique index share_links_one_live on app.share_links (company_id, kind, target_id) where stopped_at is null and kind <> 'STATEMENT';
grant insert (period_from, period_to) on app.share_links to sitebalance_app;

-- Every product still sold, with its price.
create function app.share_prices(p_company uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'company', (select jsonb_build_object('name', c.name, 'phone', c.phone, 'address', c.address) from app.companies c where c.id = p_company),
    'products', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'spec', p.spec, 'unit', p.unit,
        'priceKobo', p.price_kobo::text) order by p.name, p.spec)
      from app.products p where p.company_id = p_company and p.active), '[]'),
    'asOf', (now() at time zone 'Africa/Lagos')::date::text)
  where exists (select 1 from app.companies where id = p_company)
$$;

-- A customer's statement: what they owed before the dates, each approved order and each payment in between
-- with the running balance, and what they owe at the end. Orders waiting for approval, cancelled orders and
-- reversed payments are left out. No dates means from the very start, or up to today.
create function app.build_statement(p_company uuid, p_customer uuid, p_from date, p_to date) returns jsonb language sql stable
  security definer set search_path = '' as $$
  with bounds as (
    select coalesce(p_from, date '2000-01-01') as f, coalesce(p_to, (now() at time zone 'Africa/Lagos')::date) as t),
  moves as (
    select (o.created_at at time zone 'Africa/Lagos')::date as day, 1 as sort, o.number, 'ORDER' as kind,
      coalesce((select string_agg(l.name || case when l.spec <> '' then ' ' || l.spec else '' end, ', ' order by l.position)
        from app.order_lines l where l.company_id = o.company_id and l.order_id = o.id and l.revision = o.revision), '') as detail,
      o.total_kobo as debit, 0::bigint as credit
    from app.orders o where o.company_id = p_company and o.customer_id = p_customer and o.status = 'CONFIRMED'
    union all
    select p.paid_on, 2, p.number, 'PAYMENT',
      case p.method when 'CASH' then 'Cash' when 'TRANSFER' then 'Bank transfer' when 'POS' then 'POS' else initcap(p.method::text) end
        || case when p.reference <> '' then ' · ' || p.reference else '' end,
      0, p.amount_kobo
    from app.payments p where p.company_id = p_company and p.customer_id = p_customer and p.reversed_at is null),
  opening as (select coalesce(sum(debit - credit), 0)::bigint as kobo from moves, bounds where day < bounds.f),
  inside as (
    select m.*, (select kobo from opening) + sum(debit - credit) over (order by day, sort, number rows unbounded preceding) as balance
    from moves m, bounds where day between bounds.f and bounds.t)
  select jsonb_build_object(
    'company', (select jsonb_build_object('name', c.name, 'phone', c.phone, 'address', c.address, 'rcNumber', c.rc_number,
       'bankName', c.bank_name, 'accountName', c.account_name, 'accountNumber', c.account_number) from app.companies c where c.id = p_company),
    'customer', jsonb_build_object('name', cu.name, 'contactName', cu.contact_name, 'phone', cu.phone),
    'from', p_from::text, 'to', (select t from bounds)::text,
    'openingKobo', (select kobo from opening)::text,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('day', day::text, 'kind', kind, 'number', number, 'detail', detail,
       'debitKobo', debit::text, 'creditKobo', credit::text, 'balanceKobo', balance::text) order by day, sort, number) from inside), '[]'),
    'ordersKobo', (select coalesce(sum(debit), 0)::text from inside),
    'paidKobo', (select coalesce(sum(credit), 0)::text from inside),
    'closingKobo', ((select kobo from opening) + (select coalesce(sum(debit - credit), 0) from inside))::text)
  from app.customers cu where cu.company_id = p_company and cu.id = p_customer
$$;

-- For staff: the statement of a customer in their own company.
create function app.customer_statement(p_customer uuid, p_from date, p_to date) returns jsonb language plpgsql stable
  security definer set search_path = '' as $$
declare v_company uuid := app.current_company_id();
begin
  if v_company is null or app.my_role(v_company) is null then raise exception using errcode = 'SB004', message = 'NOT_ALLOWED'; end if;
  return app.build_statement(v_company, p_customer, p_from, p_to);
end $$;

create or replace function app.open_shared(p_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.share_links;
  v_doc jsonb;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{24}$' then return null; end if;
  select * into v from app.share_links where token = p_token and stopped_at is null;
  if not found then return null; end if;
  v_doc := case v.kind
    when 'INVOICE' then app.share_invoice(v.company_id, v.target_id)
    when 'RECEIPT' then app.share_receipt(v.company_id, v.target_id)
    when 'DELIVERY' then app.share_delivery(v.company_id, v.target_id)
    when 'PRICES' then app.share_prices(v.company_id)
    else app.build_statement(v.company_id, v.target_id, v.period_from, v.period_to) end;
  if v_doc is null then return null; end if;
  update app.share_links set opened_count = opened_count + 1, last_opened_at = now() where token = p_token;
  return v_doc || jsonb_build_object('kind', v.kind,
    'prefix', (select order_prefix from app.companies where id = v.company_id));
end $$;

revoke all on function app.share_prices(uuid), app.build_statement(uuid, uuid, date, date), app.customer_statement(uuid, date, date) from public;
grant execute on function app.customer_statement(uuid, date, date) to sitebalance_app;
