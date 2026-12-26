-- Getting started: a practice company with sample data, the owner's checklist, and a welcome for new staff.

-- A practice company is free, never billed, has no staff, and is clearly marked everywhere.
-- Each person has at most one. "Removing" it hides it for good: some records (like history) can
-- never be deleted, so it is closed instead, and nobody can open it again.
alter table app.companies add column practice boolean not null default false;
alter table app.companies add column removed_at timestamptz;
alter table app.companies add check (removed_at is null or practice);
create unique index one_practice_each on app.companies (created_by) where practice and removed_at is null;

-- The owner can hide the "Getting started" card.
alter table app.companies add column setup_hidden boolean not null default false;
grant update (setup_hidden) on app.companies to sitebalance_app;

-- When a staff member closed their welcome card.
alter table app.memberships add column welcomed_at timestamptz;

-- A removed company is treated as if nobody works there any more, so every row rule shuts it out.
create or replace function app.my_role(p_company uuid) returns app.staff_role language sql stable
  security definer set search_path = '' as $$
    select m.role from app.memberships m join app.companies c on c.id = m.company_id
    where m.company_id = p_company and m.user_id = app.current_user_id() and m.active and c.removed_at is null
  $$;
create or replace function app.my_membership_id(p_company uuid) returns uuid language sql stable
  security definer set search_path = '' as $$
    select m.id from app.memberships m join app.companies c on c.id = m.company_id
    where m.company_id = p_company and m.user_id = app.current_user_id() and m.active and c.removed_at is null
  $$;

-- Makes the signed-in person's practice company, or gives back the one they already have.
create function app.create_practice_company(p_request uuid, p_your_name text, p_email text) returns uuid
  language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := app.current_user_id();
  v_company uuid;
begin
  if v_user is null then raise exception using errcode = 'SB002', message = 'NO_USER'; end if;
  select id into v_company from app.companies where created_by = v_user and practice and removed_at is null;
  if found then return v_company; end if;
  v_company := app.create_company(p_request, 'Sample Yard', '0800 000 0000', p_your_name, p_email);
  update app.companies set practice = true, address = '12 Sample Road, Ikeja, Lagos', bank_name = 'Sample Bank',
    account_name = 'Sample Yard Ltd', account_number = '0123456789'
  where id = v_company;
  return v_company;
end $$;

-- Only the owner, only a practice company.
create function app.remove_practice_company(p_company uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_company is distinct from app.current_company_id() or app.my_role(p_company) is distinct from 'OWNER' then
    raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
  end if;
  update app.companies set removed_at = now() where id = p_company and practice and removed_at is null;
  if not found then raise exception using errcode = 'SB004', message = 'NOT_ALLOWED'; end if;
end $$;

-- A person closes their own welcome card. Nobody else's.
create function app.mark_welcomed(p_company uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_company is distinct from app.current_company_id() or app.my_membership_id(p_company) is null then
    raise exception using errcode = 'SB004', message = 'NOT_ALLOWED';
  end if;
  update app.memberships set welcomed_at = coalesce(welcomed_at, now()) where id = app.my_membership_id(p_company);
end $$;

revoke all on function app.create_practice_company(uuid, text, text), app.remove_practice_company(uuid), app.mark_welcomed(uuid) from public;
grant execute on function app.create_practice_company(uuid, text, text), app.remove_practice_company(uuid), app.mark_welcomed(uuid) to sitebalance_app;
