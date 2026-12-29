-- Waybills. The delivery note is now called a waybill, numbered like WB-0012 (the number itself is unchanged).
-- A new kind of customer link sends the invoice and the waybill together: it points at the delivery,
-- and opens that waybill plus the invoice of the order it belongs to.

alter table app.share_links drop constraint share_links_kind_check;
alter table app.share_links add constraint share_links_kind_check
  check (kind in ('INVOICE', 'RECEIPT', 'DELIVERY', 'DELIVERY_INVOICE', 'PRICES', 'STATEMENT'));

create or replace function app.open_shared(p_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v app.share_links;
  v_doc jsonb;
  v_invoice jsonb;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{24}$' then return null; end if;
  select * into v from app.share_links where token = p_token and stopped_at is null;
  if not found then return null; end if;
  v_doc := case v.kind
    when 'INVOICE' then app.share_invoice(v.company_id, v.target_id)
    when 'RECEIPT' then app.share_receipt(v.company_id, v.target_id)
    when 'DELIVERY' then app.share_delivery(v.company_id, v.target_id)
    when 'DELIVERY_INVOICE' then app.share_delivery(v.company_id, v.target_id)
    when 'PRICES' then app.share_prices(v.company_id)
    else app.build_statement(v.company_id, v.target_id, v.period_from, v.period_to) end;
  if v_doc is null then return null; end if;
  if v.kind = 'DELIVERY_INVOICE' then
    v_invoice := app.share_invoice(v.company_id,
      (select d.order_id from app.deliveries d where d.company_id = v.company_id and d.id = v.target_id));
    if v_invoice is null then return null; end if;
    v_doc := v_doc || jsonb_build_object('invoice', v_invoice);
  end if;
  update app.share_links set opened_count = opened_count + 1, last_opened_at = now() where token = p_token;
  return v_doc || jsonb_build_object('kind', v.kind,
    'prefix', (select order_prefix from app.companies where id = v.company_id));
end $$;
