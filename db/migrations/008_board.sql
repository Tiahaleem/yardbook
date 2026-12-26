-- The order board: optional stages an order moves through (paid, in production, dispatched...),
-- teams that handle each stage, and notes on orders. Same privacy idea as before: every row belongs
-- to one company, and the rules below hide or refuse anything outside the company being used.

-- Settings: is the board in use, and does a new order go on it unless the person taking it says no?
alter table app.companies
  add column board_on boolean not null default false,
  add column board_default boolean not null default true;

-- Teams, named by each company (Sales, Factory, Drivers...). One person can be in several teams.
create table app.board_teams (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies (id),
  name text not null check (length(btrim(name)) between 1 and 40),
  position smallint not null check (position between 1 and 50),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, id)
);
create unique index board_teams_one_name on app.board_teams (company_id, lower(btrim(name))) where active;

create table app.board_team_members (
  company_id uuid not null,
  team_id uuid not null,
  membership_id uuid not null,
  primary key (company_id, team_id, membership_id),
  foreign key (company_id, team_id) references app.board_teams (company_id, id),
  foreign key (company_id, membership_id) references app.memberships (company_id, id)
);

-- The columns of the board, in the order work goes. No team means everyone handles it.
create table app.board_stages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies (id),
  name text not null check (length(btrim(name)) between 1 and 40),
  position smallint not null check (position between 1 and 50),
  team_id uuid,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, id),
  foreign key (company_id, team_id) references app.board_teams (company_id, id)
);
create unique index board_stages_one_name on app.board_stages (company_id, lower(btrim(name))) where active;

-- Where each order is. No stage means it is not on the board.
alter table app.orders
  add column board_stage_id uuid,
  add column board_since timestamptz,
  add column board_urgent boolean not null default false,
  add column board_moved_by_name text,
  add constraint orders_board_stage_fk foreign key (company_id, board_stage_id) references app.board_stages (company_id, id),
  add constraint orders_board_since check (board_stage_id is null or board_since is not null);
create index orders_on_board on app.orders (company_id, board_stage_id) where board_stage_id is not null;
grant update (board_stage_id, board_since, board_urgent, board_moved_by_name) on app.orders to sitebalance_app;
grant insert (board_stage_id, board_since, board_moved_by_name) on app.orders to sitebalance_app;

-- Notes anyone in the company can leave on an order, like "Customer is coming Friday. Do this first."
create table app.order_notes (
  id bigint generated always as identity primary key,
  company_id uuid not null,
  order_id uuid not null,
  author_id uuid not null,
  author_name text not null,
  text text not null check (length(btrim(text)) between 1 and 500),
  urgent boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key (company_id, order_id) references app.orders (company_id, id),
  foreign key (company_id, author_id) references app.memberships (company_id, id)
);
create index order_notes_by_order on app.order_notes (company_id, order_id, id);

-- Live updates: each company has a number that goes up whenever anything on its board changes.
-- Screens check this small number every couple of seconds and reload the board only when it moved.
create table app.board_versions (
  company_id uuid primary key references app.companies (id),
  version bigint not null default 0
);

create function app.bump_board() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into app.board_versions as v (company_id, version) values (new.company_id, 1)
    on conflict (company_id) do update set version = v.version + 1;
  return null;
end $$;

create trigger bump_board after insert or update on app.orders for each row execute function app.bump_board();
create trigger bump_board after insert on app.order_notes for each row execute function app.bump_board();
create trigger bump_board after insert or update on app.board_stages for each row execute function app.bump_board();
create trigger bump_board after insert or update on app.board_teams for each row execute function app.bump_board();

create function app.board_version(p_company uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select case when app.my_role(p_company) is null then 0
    else coalesce((select version from app.board_versions where company_id = p_company), 0) end
$$;

-- Everyone in a company may see who works there by name (to pick team members and read the board).
-- Only names and ids: emails and roles stay with the owner and managers.
create function app.staff_names(p_company uuid) returns table (id uuid, name text) language sql stable
  security definer set search_path = '' as $$
  select m.id, m.display_name from app.memberships m
  where m.company_id = p_company and m.active and app.my_role(p_company) is not null
  order by lower(m.display_name)
$$;

-- Row rules ---------------------------------------------------------------------------

alter table app.board_teams enable row level security;
alter table app.board_teams force row level security;
alter table app.board_team_members enable row level security;
alter table app.board_team_members force row level security;
alter table app.board_stages enable row level security;
alter table app.board_stages force row level security;
alter table app.order_notes enable row level security;
alter table app.order_notes force row level security;
alter table app.board_versions enable row level security;
alter table app.board_versions force row level security;

-- Everyone in the company sees the board. The owner and managers set it up.
create policy staff_see_teams on app.board_teams for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy leaders_add_teams on app.board_teams for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) in ('OWNER', 'MANAGER'));
create policy leaders_edit_teams on app.board_teams for update to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) in ('OWNER', 'MANAGER'))
  with check (company_id = app.current_company_id());

create policy staff_see_members on app.board_team_members for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy leaders_add_members on app.board_team_members for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) in ('OWNER', 'MANAGER'));
create policy leaders_remove_members on app.board_team_members for delete to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) in ('OWNER', 'MANAGER'));

create policy staff_see_stages on app.board_stages for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy leaders_add_stages on app.board_stages for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) in ('OWNER', 'MANAGER'));
create policy leaders_edit_stages on app.board_stages for update to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) in ('OWNER', 'MANAGER'))
  with check (company_id = app.current_company_id());

create policy staff_see_notes on app.order_notes for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy staff_add_notes on app.order_notes for insert to sitebalance_app
  with check (company_id = app.current_company_id() and author_id = app.my_membership_id(company_id));

-- The owner and managers may switch the board on or off. Done through this function, so a manager
-- still cannot change any other company setting.
create function app.set_board(p_company uuid, p_on boolean, p_default boolean) returns void language plpgsql
  security definer set search_path = '' as $$
begin
  if p_company is distinct from app.current_company_id() or app.my_role(p_company) not in ('OWNER', 'MANAGER') then
    raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
  end if;
  update app.companies set board_on = p_on, board_default = p_default where id = p_company;
  insert into app.board_versions as v (company_id, version) values (p_company, 1)
    on conflict (company_id) do update set version = v.version + 1;
end $$;

-- Notes cannot be changed or deleted, so what was said stays said. Team members can be taken out.
grant select on app.board_teams, app.board_team_members, app.board_stages, app.order_notes to sitebalance_app;
grant insert (company_id, name, position) on app.board_teams to sitebalance_app;
grant update (name, position, active) on app.board_teams to sitebalance_app;
grant insert (company_id, team_id, membership_id), delete on app.board_team_members to sitebalance_app;
grant insert (company_id, name, position, team_id) on app.board_stages to sitebalance_app;
grant update (name, position, team_id, active) on app.board_stages to sitebalance_app;
grant insert (company_id, order_id, author_id, author_name, text, urgent) on app.order_notes to sitebalance_app;

revoke all on function app.bump_board(), app.board_version(uuid), app.staff_names(uuid), app.set_board(uuid, boolean, boolean) from public;
grant execute on function app.board_version(uuid), app.staff_names(uuid), app.set_board(uuid, boolean, boolean) to sitebalance_app;
