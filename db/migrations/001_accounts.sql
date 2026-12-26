-- Stage 1: companies, staff, invitations and history.
--
-- How privacy works here:
--   * The backend runs every query as the limited role "sitebalance_app".
--   * Before each query it says who the user is and which company is open.
--   * The policies below then hide every row that person may not see, even if
--     the backend code has a mistake.

create schema if not exists app;
revoke all on schema app from public;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = current_user and (rolsuper or rolbypassrls)) then
    raise exception 'Run migrations with the project owner login (on Supabase that is "postgres").';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'sitebalance_app') then
    create role sitebalance_app nologin nobypassrls;
  end if;
  execute format('grant sitebalance_app to %I', current_user);
end $$;

grant usage on schema app to sitebalance_app;

create type app.staff_role as enum ('OWNER', 'MANAGER', 'SALES');

-- Tables ---------------------------------------------------------------------

create table app.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 2 and 120),
  phone text not null check (length(btrim(phone)) between 5 and 32),
  currency text not null default 'NGN' check (currency = 'NGN'),
  timezone text not null default 'Africa/Lagos',
  created_by uuid not null,
  -- The page sends the same request id when someone taps twice.
  request_id uuid not null,
  created_at timestamptz not null default now(),
  unique (created_by, request_id)
);

create table app.memberships (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies (id),
  user_id uuid not null,
  email text not null,
  display_name text not null check (length(btrim(display_name)) between 1 and 120),
  role app.staff_role not null,
  active boolean not null default true,
  version integer not null default 1,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  unique (company_id, user_id),
  unique (company_id, id)
);
create index memberships_by_user on app.memberships (user_id) where active;

create table app.invitations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references app.companies (id),
  email text not null check (email = lower(email)),
  display_name text not null check (length(btrim(display_name)) between 1 and 120),
  role app.staff_role not null,
  -- Only a fingerprint of the link is stored, so a database copy cannot be used to join.
  token_hash bytea not null unique check (length(token_hash) = 32),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid,
  revoked_at timestamptz,
  invited_by uuid not null,
  created_at timestamptz not null default now(),
  foreign key (company_id, invited_by) references app.memberships (company_id, id)
);
create unique index one_open_invitation_per_email
  on app.invitations (company_id, email) where accepted_at is null and revoked_at is null;

create table app.history (
  id bigint generated always as identity primary key,
  company_id uuid not null references app.companies (id),
  actor_id uuid not null,
  actor_name text not null,
  action text not null,
  details text not null default '',
  created_at timestamptz not null default now(),
  foreign key (company_id, actor_id) references app.memberships (company_id, id)
);
create index history_newest on app.history (company_id, id desc);

-- Who is asking? -------------------------------------------------------------

create function app.current_user_id() returns uuid language sql stable
  set search_path = '' as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

create function app.current_company_id() returns uuid language sql stable
  set search_path = '' as $$ select nullif(current_setting('app.company_id', true), '')::uuid $$;

create function app.my_role(p_company uuid) returns app.staff_role language sql stable
  security definer set search_path = '' as $$
    select role from app.memberships
    where company_id = p_company and user_id = app.current_user_id() and active
  $$;

create function app.my_membership_id(p_company uuid) returns uuid language sql stable
  security definer set search_path = '' as $$
    select id from app.memberships
    where company_id = p_company and user_id = app.current_user_id() and active
  $$;

-- Row rules ------------------------------------------------------------------

alter table app.companies enable row level security;
alter table app.companies force row level security;
alter table app.memberships enable row level security;
alter table app.memberships force row level security;
alter table app.invitations enable row level security;
alter table app.invitations force row level security;
alter table app.history enable row level security;
alter table app.history force row level security;

create policy see_my_companies on app.companies for select to sitebalance_app
  using (app.my_role(id) is not null);
create policy owner_edits_company on app.companies for update to sitebalance_app
  using (id = app.current_company_id() and app.my_role(id) = 'OWNER')
  with check (id = app.current_company_id());

create policy see_myself on app.memberships for select to sitebalance_app
  using (user_id = app.current_user_id() and active);
create policy leaders_see_staff on app.memberships for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) in ('OWNER', 'MANAGER'));
create policy owner_edits_staff on app.memberships for update to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) = 'OWNER')
  with check (company_id = app.current_company_id());

create policy owner_sees_invitations on app.invitations for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) = 'OWNER');
create policy owner_adds_invitations on app.invitations for insert to sitebalance_app
  with check (company_id = app.current_company_id() and app.my_role(company_id) = 'OWNER'
              and invited_by = app.my_membership_id(company_id));
create policy owner_edits_invitations on app.invitations for update to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) = 'OWNER')
  with check (company_id = app.current_company_id());

create policy leaders_see_history on app.history for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) in ('OWNER', 'MANAGER'));
create policy staff_add_history on app.history for insert to sitebalance_app
  with check (company_id = app.current_company_id() and actor_id = app.my_membership_id(company_id));

-- Nothing can be deleted, and history can never be changed.
grant select on app.companies, app.memberships, app.invitations, app.history to sitebalance_app;
grant update (name, phone) on app.companies to sitebalance_app;
grant update (role, active, version) on app.memberships to sitebalance_app;
grant insert (company_id, email, display_name, role, token_hash, expires_at, invited_by) on app.invitations to sitebalance_app;
grant update (token_hash, expires_at, revoked_at) on app.invitations to sitebalance_app;
grant insert (company_id, actor_id, actor_name, action, details) on app.history to sitebalance_app;

-- A company must always have an owner ----------------------------------------

create function app.keep_an_owner() returns trigger language plpgsql
  security definer set search_path = '' as $$
begin
  -- The lock makes two owners removing each other at the same moment take turns.
  perform 1 from app.companies where id = new.company_id for update;
  if not exists (select 1 from app.memberships
                 where company_id = new.company_id and role = 'OWNER' and active) then
    raise exception using errcode = 'SB001', message = 'LAST_OWNER';
  end if;
  return null;
end $$;

create trigger keep_an_owner after update of role, active on app.memberships
  for each row when (old.role = 'OWNER' and old.active) execute function app.keep_an_owner();

-- Steps that must happen before someone is a member ---------------------------

create function app.create_company(p_request uuid, p_name text, p_phone text, p_your_name text, p_email text)
  returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := app.current_user_id();
  v_company uuid;
  v_member uuid;
begin
  if v_user is null then raise exception using errcode = 'SB002', message = 'NO_USER'; end if;

  insert into app.companies (name, phone, created_by, request_id)
  values (btrim(p_name), btrim(p_phone), v_user, p_request)
  on conflict (created_by, request_id) do nothing
  returning id into v_company;

  if v_company is null then
    select id into v_company from app.companies where created_by = v_user and request_id = p_request;
    return v_company;
  end if;

  insert into app.memberships (company_id, user_id, email, display_name, role, last_seen_at)
  values (v_company, v_user, lower(p_email), btrim(p_your_name), 'OWNER', now())
  returning id into v_member;

  insert into app.history (company_id, actor_id, actor_name, action, details)
  values (v_company, v_member, btrim(p_your_name), 'COMPANY_CREATED', btrim(p_name));
  return v_company;
end $$;

create function app.preview_invitation(p_hash bytea)
  returns table (company_name text, display_name text, role app.staff_role, email text, state text)
  language sql stable security definer set search_path = '' as $$
    select c.name, i.display_name, i.role, i.email,
      case when i.accepted_at is not null then 'USED'
           when i.revoked_at is not null then 'CANCELLED'
           when i.expires_at <= now() then 'EXPIRED'
           else 'OPEN' end
    from app.invitations i join app.companies c on c.id = i.company_id
    where i.token_hash = p_hash
  $$;

create function app.accept_invitation(p_hash bytea, p_email text)
  returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := app.current_user_id();
  v_invite app.invitations;
  v_member uuid;
begin
  if v_user is null then raise exception using errcode = 'SB002', message = 'NO_USER'; end if;
  select * into v_invite from app.invitations where token_hash = p_hash for update;
  if not found then raise exception using errcode = 'SB003', message = 'INVITE_NOT_FOUND'; end if;
  if v_invite.accepted_at is not null then
    if v_invite.accepted_by = v_user and app.my_role(v_invite.company_id) is not null then
      return v_invite.company_id;
    end if;
    raise exception using errcode = 'SB003', message = 'INVITE_USED';
  end if;
  if v_invite.revoked_at is not null then raise exception using errcode = 'SB003', message = 'INVITE_CANCELLED'; end if;
  if v_invite.expires_at <= now() then raise exception using errcode = 'SB003', message = 'INVITE_EXPIRED'; end if;
  if v_invite.email <> lower(p_email) then raise exception using errcode = 'SB003', message = 'INVITE_OTHER_EMAIL'; end if;

  insert into app.memberships as m (company_id, user_id, email, display_name, role, last_seen_at)
  values (v_invite.company_id, v_user, lower(p_email), v_invite.display_name, v_invite.role, now())
  on conflict (company_id, user_id) do update
    set role = excluded.role, display_name = excluded.display_name, email = excluded.email,
        active = true, version = m.version + 1
    where not m.active
  returning id into v_member;

  if v_member is null then raise exception using errcode = 'SB003', message = 'ALREADY_MEMBER'; end if;

  update app.invitations set accepted_at = now(), accepted_by = v_user where id = v_invite.id;
  insert into app.history (company_id, actor_id, actor_name, action, details)
  values (v_invite.company_id, v_member, v_invite.display_name, 'STAFF_JOINED', v_invite.role::text);
  return v_invite.company_id;
end $$;

create function app.mark_seen(p_company uuid) returns void language sql
  security definer set search_path = '' as $$
    update app.memberships set last_seen_at = now()
    where company_id = p_company and user_id = app.current_user_id() and active
      and (last_seen_at is null or last_seen_at < now() - interval '1 minute')
  $$;

revoke all on all functions in schema app from public;
grant execute on function
  app.current_user_id(), app.current_company_id(), app.my_role(uuid), app.my_membership_id(uuid),
  app.create_company(uuid, text, text, text, text), app.preview_invitation(bytea),
  app.accept_invitation(bytea, text), app.mark_seen(uuid)
  to sitebalance_app;
