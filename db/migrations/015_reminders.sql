-- Debt reminders: each time someone opens a WhatsApp reminder to a customer who owes money.
-- The app cannot see whether the message was then sent, so this records that the reminder was opened.
create table app.reminders (
  id bigserial primary key,
  company_id uuid not null references app.companies (id),
  customer_id uuid not null,
  owed_kobo bigint not null check (owed_kobo > 0),
  tone text not null check (tone in ('FRIENDLY', 'PAST_DUE')),
  sent_by uuid not null,
  sent_by_name text not null,
  sent_at timestamptz not null default now(),
  foreign key (company_id, customer_id) references app.customers (company_id, id),
  foreign key (company_id, sent_by) references app.memberships (company_id, id)
);
create index reminders_latest on app.reminders (company_id, customer_id, sent_at desc);

-- Anyone in the company can see reminders and add their own. They are never changed or deleted.
alter table app.reminders enable row level security;
alter table app.reminders force row level security;
create policy staff_see_reminders on app.reminders for select to sitebalance_app
  using (company_id = app.current_company_id() and app.my_role(company_id) is not null);
create policy staff_add_reminders on app.reminders for insert to sitebalance_app
  with check (company_id = app.current_company_id() and sent_by = app.my_membership_id(company_id));
grant select on app.reminders to sitebalance_app;
grant insert (company_id, customer_id, owed_kobo, tone, sent_by, sent_by_name) on app.reminders to sitebalance_app;
grant usage on sequence app.reminders_id_seq to sitebalance_app;
