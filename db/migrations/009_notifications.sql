-- The notification bell: short messages for one person, like "YB-1042 is urgent" or "₦120,000 received".
-- Each person sees only their own. Nobody can write one for someone else except through app.notify below,
-- which only reaches people in the same company and never the person who caused it.

-- Each person's own choice: tell me when an order reaches a stage my team handles.
alter table app.memberships add column notify_moves boolean not null default true;

create table app.notifications (
  id bigint generated always as identity primary key,
  company_id uuid not null,
  membership_id uuid not null,
  kind text not null check (kind in ('URGENT', 'MOVED', 'APPROVAL', 'APPROVED', 'PAYMENT', 'DELIVERY')),
  -- Who caused it, and the message itself.
  actor_name text not null,
  text text not null check (length(text) between 1 and 300),
  -- Where tapping it goes, inside the company: "orders/<id>", "board?order=<id>", "payments/<id>", "deliveries/<id>".
  link text not null check (link ~ '^(orders|payments|deliveries)/[0-9a-f-]{36}$' or link ~ '^board\?order=[0-9a-f-]{36}$'),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  foreign key (company_id, membership_id) references app.memberships (company_id, id)
);
create index notifications_mine on app.notifications (company_id, membership_id, id desc);
create index notifications_unread on app.notifications (company_id, membership_id) where read_at is null;

-- Sends one message to everyone who should get it:
--   p_roles  everyone in the company with one of these roles (for example the owner),
--   p_people these people by id (for example a stage's team, or whoever took the order).
-- With p_moves_only, people who switched off "orders reaching my stage" are left out.
create function app.notify(p_company uuid, p_roles app.staff_role[], p_people uuid[], p_moves_only boolean,
  p_kind text, p_text text, p_link text) returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := app.my_membership_id(p_company);
  v_name text;
  v_count integer;
begin
  if p_company is distinct from app.current_company_id() or v_me is null then
    raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
  end if;
  select display_name into v_name from app.memberships where id = v_me;
  insert into app.notifications (company_id, membership_id, kind, actor_name, text, link)
    select p_company, m.id, p_kind, v_name, left(p_text, 300), p_link
    from app.memberships m
    where m.company_id = p_company and m.active and m.id <> v_me
      and (m.role = any(coalesce(p_roles, '{}')) or m.id = any(coalesce(p_people, '{}')))
      and (not p_moves_only or m.notify_moves);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- A person changes their own choice. Nobody else's.
create function app.set_my_notify(p_company uuid, p_moves boolean) returns void language plpgsql
  security definer set search_path = '' as $$
begin
  if p_company is distinct from app.current_company_id() or app.my_membership_id(p_company) is null then
    raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
  end if;
  update app.memberships set notify_moves = p_moves where id = app.my_membership_id(p_company);
end $$;

-- Row rules: your own notifications only. The only change allowed is marking them read.
alter table app.notifications enable row level security;
alter table app.notifications force row level security;
create policy see_my_notifications on app.notifications for select to sitebalance_app
  using (company_id = app.current_company_id() and membership_id = app.my_membership_id(company_id));
create policy read_my_notifications on app.notifications for update to sitebalance_app
  using (company_id = app.current_company_id() and membership_id = app.my_membership_id(company_id))
  with check (company_id = app.current_company_id() and membership_id = app.my_membership_id(company_id));

grant select on app.notifications to sitebalance_app;
grant update (read_at) on app.notifications to sitebalance_app;
revoke all on function app.notify(uuid, app.staff_role[], uuid[], boolean, text, text, text), app.set_my_notify(uuid, boolean) from public;
grant execute on function app.notify(uuid, app.staff_role[], uuid[], boolean, text, text, text), app.set_my_notify(uuid, boolean) to sitebalance_app;
