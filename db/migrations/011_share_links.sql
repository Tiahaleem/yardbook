-- Customer links: a private web link to one invoice, receipt or delivery note, so a customer can open it
-- from WhatsApp without an account. The link is a long random code; whoever has it sees that one document
-- (exactly what the printed copy shows) and nothing else. Staff can switch a link off at any time.

create table app.share_links (
  token text primary key check (token ~ '^[A-Za-z0-9_-]{24}$'),
  company_id uuid not null references app.companies (id),
  kind text not null check (kind in ('INVOICE', 'RECEIPT', 'DELIVERY')),
  -- The order (for an invoice), payment (receipt) or delivery (delivery note).
  target_id uuid not null,
  created_by uuid not null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  opened_count integer not null default 0,
  last_opened_at timestamptz,
  stopped_at timestamptz,
  stopped_by_name text,
  check ((stopped_at is null) = (stopped_by_name is null)),
  foreign key (company_id, created_by) references app.memberships (company_id, id)
);
-- At most one working link per document. After it is switched off, a new one can be made.
create unique index share_links_one_live on app.share_links (company_id, kind, target_id) where stopped_at is null;

-- Row rules: staff see and make links in their own company, and can switch them off. The code itself never changes.
alter table app.share_links enable row level security;
alter table app.share_links force row level security;
create policy staff_see_links on app.share_links for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy staff_make_links on app.share_links for insert to sitebalance_app
  with check (company_id = app.current_company_id() and created_by = app.my_membership_id(company_id));
create policy staff_stop_links on app.share_links for update to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null)
  with check (company_id = app.current_company_id() and stopped_at is not null);

grant select on app.share_links to sitebalance_app;
grant insert (token, company_id, kind, target_id, created_by, created_by_name) on app.share_links to sitebalance_app;
grant update (stopped_at, stopped_by_name) on app.share_links to sitebalance_app;

-- The three documents, built only from the link's own company. Not callable on their own.
create function app.share_invoice(p_company uuid, p_order uuid) returns jsonb language sql stable
  security definer set search_path = '' as $$
  select jsonb_build_object(
    'company', (select jsonb_build_object('name', c.name, 'phone', c.phone, 'address', c.address, 'rcNumber', c.rc_number,
                  'tin', c.tin, 'bankName', c.bank_name, 'accountName', c.account_name, 'accountNumber', c.account_number,
                  'invoiceNote', c.invoice_note) from app.companies c where c.id = o.company_id),
    'order', jsonb_build_object('number', o.number, 'status', o.status, 'createdAt', o.created_at, 'dueOn', o.due_on::text,
       'productsKobo', o.products_kobo::text, 'discountKobo', o.discount_kobo::text, 'vatRateBp', o.vat_rate_bp,
       'vatKobo', o.vat_kobo::text, 'transportKobo', o.transport_kobo::text, 'totalKobo', o.total_kobo::text,
       'paidKobo', o.paid_kobo::text, 'owedKobo', (o.total_kobo - o.paid_kobo)::text),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('productId', l.product_id, 'name', l.name, 'spec', l.spec, 'unit', l.unit,
                  'decimals', l.decimals, 'quantity', l.quantity::text, 'priceKobo', l.price_kobo::text, 'totalKobo', l.total_kobo::text)
                  order by l.position)
               from app.order_lines l where l.company_id = o.company_id and l.order_id = o.id and l.revision = o.revision), '[]'),
    'customer', (select jsonb_build_object('name', c.name, 'contactName', c.contact_name, 'phone', c.phone)
                 from app.customers c where c.company_id = o.company_id and c.id = o.customer_id),
    'site', (select jsonb_build_object('address', s.address, 'receiverName', s.receiver_name, 'receiverPhone', s.receiver_phone)
             from app.customer_sites s where s.company_id = o.company_id and s.id = o.site_id))
  from app.orders o where o.company_id = p_company and o.id = p_order
$$;

-- A receipt shows the balance as it was right after the payment, like the printed one.
create function app.share_receipt(p_company uuid, p_payment uuid) returns jsonb language sql stable
  security definer set search_path = '' as $$
  with p as (select * from app.payments where company_id = p_company and id = p_payment),
  paid_then as (
    select o.id, o.number, o.total_kobo, o.customer_id, o.status, o.created_at,
      (select coalesce(sum(pp2.amount_kobo), 0) from app.payment_parts pp2
         join app.payments p2 on p2.company_id = pp2.company_id and p2.id = pp2.payment_id
         where pp2.company_id = o.company_id and pp2.order_id = o.id and p2.number <= p.number
           and (p2.reversed_at is null or p2.reversed_at > p.created_at)) as paid
    from app.orders o, p where o.company_id = p_company and o.customer_id = p.customer_id)
  select jsonb_build_object(
    'company', (select jsonb_build_object('name', c.name, 'phone', c.phone, 'address', c.address) from app.companies c where c.id = p_company),
    'payment', jsonb_build_object('number', p.number, 'amountKobo', p.amount_kobo::text, 'method', p.method, 'paidOn', p.paid_on::text,
       'reference', p.reference, 'note', p.note, 'recordedBy', p.recorded_by_name, 'createdAt', p.created_at, 'reversedAt', p.reversed_at),
    'parts', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'number', t.number, 'totalKobo', t.total_kobo::text,
                  'amountKobo', pp.amount_kobo::text, 'owedKobo', (t.total_kobo - t.paid)::text) order by t.number)
               from app.payment_parts pp join paid_then t on t.id = pp.order_id
               where pp.company_id = p_company and pp.payment_id = p.id), '[]'),
    'customer', (select jsonb_build_object('name', c.name) from app.customers c where c.company_id = p_company and c.id = p.customer_id),
    'balanceAfterKobo', (select coalesce(sum(t.total_kobo - t.paid), 0)::text from paid_then t
                         where t.status <> 'CANCELLED' and t.created_at <= p.created_at))
  from p
$$;

create function app.share_delivery(p_company uuid, p_delivery uuid) returns jsonb language sql stable
  security definer set search_path = '' as $$
  select jsonb_build_object(
    'company', (select jsonb_build_object('name', c.name, 'phone', c.phone, 'address', c.address, 'rcNumber', c.rc_number)
                from app.companies c where c.id = d.company_id),
    'delivery', jsonb_build_object('number', d.number, 'status', d.status, 'collected', d.collected, 'driverName', d.driver_name,
       'driverPhone', d.driver_phone, 'vehicle', d.vehicle, 'note', d.note, 'loadedBy', d.loaded_by_name, 'createdAt', d.created_at,
       'receivedBy', d.received_by, 'confirmNote', d.confirm_note, 'confirmedBy', d.confirmed_by_name, 'confirmedAt', d.confirmed_at,
       'orderNumber', o.number, 'customer', c.name, 'phone', c.phone, 'contactName', c.contact_name,
       'address', s.address, 'landmark', s.landmark, 'receiverName', s.receiver_name, 'receiverPhone', s.receiver_phone),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('productId', l.product_id, 'name', l.name, 'spec', l.spec, 'unit', l.unit,
                  'decimals', l.decimals, 'loaded', l.loaded::text, 'arrived', l.arrived::text, 'broken', l.broken::text,
                  'returned', l.returned::text) order by l.id)
               from app.delivery_lines l where l.company_id = d.company_id and l.delivery_id = d.id), '[]'))
  from app.deliveries d
  join app.orders o on o.company_id = d.company_id and o.id = d.order_id
  join app.customers c on c.company_id = o.company_id and c.id = o.customer_id
  left join app.customer_sites s on s.company_id = o.company_id and s.id = o.site_id
  where d.company_id = p_company and d.id = p_delivery
$$;

-- The only way in for someone with a link: give the code, get that one document (or nothing).
-- Each opening is counted, so staff can see whether the link has been opened.
create function app.open_shared(p_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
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
    else app.share_delivery(v.company_id, v.target_id) end;
  if v_doc is null then return null; end if;
  update app.share_links set opened_count = opened_count + 1, last_opened_at = now() where token = p_token;
  return v_doc || jsonb_build_object('kind', v.kind,
    'prefix', (select order_prefix from app.companies where id = v.company_id));
end $$;

revoke all on function app.share_invoice(uuid, uuid), app.share_receipt(uuid, uuid), app.share_delivery(uuid, uuid),
  app.open_shared(text) from public;
grant execute on function app.open_shared(text) to sitebalance_app;
