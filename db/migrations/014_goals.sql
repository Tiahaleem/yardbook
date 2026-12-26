-- Goals: the owner sets how much they want to make this year, and optionally each month. The dashboard
-- shows how far they have come. Counted from money received (default) or from sales, as the owner chooses.

alter table app.companies add column goal_measure text not null default 'RECEIVED' check (goal_measure in ('RECEIVED', 'SALES'));
-- Sales staff see goals only if the owner allows it. The owner and managers always can.
alter table app.companies add column goal_for_staff boolean not null default false;
grant update (goal_measure, goal_for_staff) on app.companies to sitebalance_app;

create table app.goals (
  company_id uuid not null references app.companies (id),
  year smallint not null check (year between 2020 and 2100),
  -- 0 is the goal for the whole year; 1 to 12 are months.
  month smallint not null check (month between 0 and 12),
  amount_kobo bigint not null check (amount_kobo > 0 and amount_kobo <= 100000000000000000),
  set_by_name text not null,
  set_at timestamptz not null default now(),
  primary key (company_id, year, month)
);

-- Milestones already passed (25, 50, 75, 100 per cent), so each bell message is sent once.
create table app.goal_milestones (
  company_id uuid not null references app.companies (id),
  year smallint not null,
  month smallint not null,
  percent smallint not null check (percent in (25, 50, 75, 100)),
  reached_at timestamptz not null default now(),
  primary key (company_id, year, month, percent)
);

alter table app.goals enable row level security;
alter table app.goals force row level security;
alter table app.goal_milestones enable row level security;
alter table app.goal_milestones force row level security;

-- The owner and managers read goals; sales staff only when the owner allows it. Only the owner sets them.
create policy goals_read on app.goals for select to sitebalance_app
  using (company_id = app.current_company_id() and (app.my_role(company_id) in ('OWNER', 'MANAGER')
    or (app.my_role(company_id) = 'SALES' and (select goal_for_staff from app.companies where id = company_id))));
create policy goals_owner_add on app.goals for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) = 'OWNER');
create policy goals_owner_change on app.goals for update to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) = 'OWNER')
  with check (company_id = app.current_company_id() and app.my_role(company_id) = 'OWNER');
create policy goals_owner_remove on app.goals for delete to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) = 'OWNER');
grant select, insert, update, delete on app.goals to sitebalance_app;

-- Milestones are written by anyone whose action (a payment, an order) passes one, and read by those who see goals.
create policy milestones_read on app.goal_milestones for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy milestones_add on app.goal_milestones for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy milestones_reset on app.goal_milestones for delete to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) = 'OWNER');
grant select, insert, delete on app.goal_milestones to sitebalance_app;

-- How much counts toward goals in a date range, by the company's chosen measure. The same rules as the
-- dashboard: payments by the day paid (not reversed), or approved orders by the day taken, Lagos time.
-- Works for anyone in the company, so a sales person's payment can still pass a milestone.
create function app.goal_done(p_company uuid, p_from date, p_to date) returns bigint language sql stable
  security definer set search_path = '' as $$
  select case when app.my_role(p_company) is null then 0
    when (select goal_measure from app.companies where id = p_company) = 'SALES' then
      (select coalesce(sum(total_kobo), 0)::bigint from app.orders where company_id = p_company and status = 'CONFIRMED'
         and (created_at at time zone 'Africa/Lagos')::date between p_from and p_to)
    else (select coalesce(sum(amount_kobo), 0)::bigint from app.payments where company_id = p_company and reversed_at is null
         and paid_on between p_from and p_to) end
$$;

-- Goal messages can link to the goals page.
alter table app.notifications drop constraint notifications_kind_check;
alter table app.notifications add constraint notifications_kind_check
  check (kind in ('URGENT', 'MOVED', 'APPROVAL', 'APPROVED', 'PAYMENT', 'DELIVERY', 'LOW_STOCK', 'GOAL'));
alter table app.notifications drop constraint notifications_link_check;
alter table app.notifications add constraint notifications_link_check
  check (link ~ '^(orders|payments|deliveries|products)/[0-9a-f-]{36}$' or link ~ '^board\?order=[0-9a-f-]{36}$'
    or link ~ '^goals(\?year=[0-9]{4})?$');

-- The goals to check after anyone's payment or order, even someone who cannot see goals themselves.
-- Only the amounts go back to the server's check; nothing is shown to that person.
create function app.goals_to_check(p_company uuid, p_year smallint) returns table (month smallint, amount_kobo bigint)
  language sql stable security definer set search_path = '' as $$
  select g.month, g.amount_kobo from app.goals g
  where g.company_id = p_company and g.year = p_year and app.my_role(p_company) is not null
$$;

-- A milestone message goes to everyone who can see goals, including whoever's payment or order passed it.
create function app.notify_goal(p_company uuid, p_text text, p_link text) returns void language plpgsql
  security definer set search_path = '' as $$
begin
  if p_company is distinct from app.current_company_id() or app.my_role(p_company) is null then
    raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
  end if;
  insert into app.notifications (company_id, membership_id, kind, actor_name, text, link)
    select p_company, m.id, 'GOAL',
      coalesce((select display_name from app.memberships where id = app.my_membership_id(p_company)), 'Yardbook'), left(p_text, 300), p_link
    from app.memberships m join app.companies c on c.id = m.company_id
    where m.company_id = p_company and m.active and (m.role in ('OWNER', 'MANAGER') or c.goal_for_staff);
end $$;

revoke all on function app.goal_done(uuid, date, date), app.notify_goal(uuid, text, text), app.goals_to_check(uuid, smallint) from public;
grant execute on function app.goal_done(uuid, date, date), app.notify_goal(uuid, text, text), app.goals_to_check(uuid, smallint) to sitebalance_app;
