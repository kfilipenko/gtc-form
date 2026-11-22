create table if not exists mira_invitation_pool (
 id uuid primary key, ordinal bigint unique not null, fingerprint text unique not null,
 encrypted_payload text not null, source_reference text not null,
 validity_confirmed boolean not null default false, expires_at timestamptz,
 state text not null default 'available' check(state in('available','assigned','unavailable')),
 created_at timestamptz not null default now()
);
create table if not exists mira_invitation_assignments (
 recipient_key text primary key, invitation_id uuid unique not null references mira_invitation_pool(id),
 assigned_at timestamptz not null default now(), provider_status text not null, checked_at timestamptz not null
);
create table if not exists mira_invitation_history (
 id bigserial primary key, recipient_key text not null, invitation_id uuid not null references mira_invitation_pool(id),
 assigned_at timestamptz not null, ended_at timestamptz not null default now(), reason text not null,
 provider_status text not null, checked_at timestamptz not null
);
