-- Each company's order numbers start with its own letters, like LE-1042 for Leemtech or GP-1042 for
-- GreenFoam Panels. Only the label changes: the number underneath stays the same.

-- The letters a company starts with: the first letter of each of its first two words, or the first
-- two letters of a one-word name. Names with no plain letters fall back to YB (for Yardbook).
create function app.prefix_for(p_name text) returns text language sql immutable set search_path = '' as $$
  with words as (
    select array_remove(regexp_split_to_array(upper(regexp_replace(p_name, '[^A-Za-z ]', '', 'g')), '\s+'), '') as w
  )
  select case
    when cardinality(w) >= 2 then left(w[1], 1) || left(w[2], 1)
    when cardinality(w) = 1 and length(w[1]) >= 2 then left(w[1], 2)
    else 'YB' end
  from words
$$;

alter table app.companies add column order_prefix text check (order_prefix ~ '^[A-Z]{2,4}$');
update app.companies set order_prefix = app.prefix_for(name);
alter table app.companies alter column order_prefix set not null;

-- New companies get their letters the moment they are created.
create function app.fill_order_prefix() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.order_prefix is null then new.order_prefix := app.prefix_for(new.name); end if;
  return new;
end $$;
create trigger fill_order_prefix before insert on app.companies for each row execute function app.fill_order_prefix();

-- The owner can change them in Settings.
grant update (order_prefix) on app.companies to sitebalance_app;
