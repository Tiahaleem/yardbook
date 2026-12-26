-- Low stock alerts: when a product's store count drops to its reminder number ("Remind me when stock
-- drops to"), the owner and managers get a bell message, so nobody runs out by surprise.
-- It happens here in the database, so every way stock goes down (deliveries, collections, corrections)
-- is covered, and it fires once per drop, not on every sale after that.

alter table app.notifications drop constraint notifications_kind_check;
alter table app.notifications add constraint notifications_kind_check
  check (kind in ('URGENT', 'MOVED', 'APPROVAL', 'APPROVED', 'PAYMENT', 'DELIVERY', 'LOW_STOCK'));
alter table app.notifications drop constraint notifications_link_check;
alter table app.notifications add constraint notifications_link_check
  check (link ~ '^(orders|payments|deliveries|products)/[0-9a-f-]{36}$' or link ~ '^board\?order=[0-9a-f-]{36}$');

-- "800" or "2.5", with commas for thousands.
create function app.show_quantity(p numeric, p_decimals smallint) returns text language sql immutable set search_path = '' as $$
  select case when p_decimals = 0 then to_char(p, 'FM999,999,999,999,990')
    else rtrim(rtrim(to_char(p, 'FM999,999,999,999,990.000'), '0'), '.') end
$$;

create function app.low_stock_alert() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_name text := new.name || case when new.spec <> '' then ', ' || new.spec else '' end;
  v_unit text := case when new.in_store = 1 or new.unit like '%s' then new.unit else new.unit || 's' end;
  v_text text;
begin
  v_text := case when new.in_store = 0 then v_name || ' has run out. Add stock when it comes in.'
    else v_name || ' is running low: ' || app.show_quantity(new.in_store, new.decimals) || ' ' || v_unit || ' left.' end;
  -- Everyone who runs the company, including whoever made the change: this is about the stock, not about them.
  -- Someone who still has an unread "running low" for this product does not get another; the same for "has run out".
  insert into app.notifications (company_id, membership_id, kind, actor_name, text, link)
    select new.company_id, m.id, 'LOW_STOCK',
      coalesce((select display_name from app.memberships where id = app.my_membership_id(new.company_id)), 'Yardbook'),
      left(v_text, 300), 'products/' || new.id
    from app.memberships m
    where m.company_id = new.company_id and m.active and m.role in ('OWNER', 'MANAGER')
      and not exists (select 1 from app.notifications n where n.company_id = m.company_id and n.membership_id = m.id
                        and n.kind = 'LOW_STOCK' and n.link = 'products/' || new.id and n.read_at is null
                        and (n.text like '% has run out.%') = (new.in_store = 0));
  return null;
end $$;

-- Fires only when the count goes from above the reminder number to at or below it.
create trigger low_stock_alert after update of in_store on app.products for each row
  when (new.active and new.track_stock and new.alert_at is not null
        and new.in_store < old.in_store and new.in_store <= new.alert_at and old.in_store > new.alert_at)
  execute function app.low_stock_alert();

-- A second message when it runs out completely, even if the first one is still unread.
create trigger out_of_stock_alert after update of in_store on app.products for each row
  when (new.active and new.track_stock and new.alert_at is not null
        and new.in_store = 0 and old.in_store > 0 and old.in_store <= new.alert_at)
  execute function app.low_stock_alert();

revoke all on function app.low_stock_alert() from public;
