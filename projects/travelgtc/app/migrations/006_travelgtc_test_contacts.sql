-- Explicit classification only. Never infer tests from Owner/team identity.
begin;
alter table travelgtc_contacts add column if not exists is_test boolean not null default false;
alter table travelgtc_contacts add column if not exists test_reason text;
create table if not exists travelgtc_test_classification_history (
 id uuid primary key default gen_random_uuid(),
 contact_id uuid not null references travelgtc_contacts(id),
 is_test boolean not null,
 reason text not null,
 actor text not null,
 created_at timestamptz not null default now()
);
-- Safe default for reporting; test records remain in base tables for audit.
create or replace view travelgtc_customer_interactions as
 select i.* from travelgtc_interactions i join travelgtc_contacts c on c.id=i.contact_id where not c.is_test;
commit;
