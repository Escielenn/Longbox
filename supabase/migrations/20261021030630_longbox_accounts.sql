-- Longbox accounts: who's a member, the invite links that let people join (or
-- sign in again after losing a passkey), and each member's Dropbox connection.
-- The Dropbox refresh token itself is kept encrypted in Vault. Only the
-- longbox Edge Function (with the project's secret key) reads or writes these;
-- signed-in members can read their own member row and nothing else.
-- Applied to the Longbox project (jlplwgbjsakkemzyhwor) on 2026-10-21 UTC.

create table public.members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  role text not null default 'member' check (role in ('owner', 'member')),
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  -- SHA-256 of the code in the link; the code itself is never stored.
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  -- join: a new person. recover: an existing member signing in again to save a new passkey.
  kind text not null default 'join' check (kind in ('join', 'recover')),
  label text check (char_length(label) <= 80),
  role text not null default 'member' check (role in ('owner', 'member')),
  user_id uuid references auth.users (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references auth.users (id) on delete set null,
  revoked_at timestamptz,
  check (kind = 'join' or user_id is not null)
);

create index invites_user_id_idx on public.invites (user_id);
create index invites_created_by_idx on public.invites (created_by);
create index invites_used_by_idx on public.invites (used_by);
create index members_invited_by_idx on public.members (invited_by);

create table public.dropbox_links (
  user_id uuid primary key references auth.users (id) on delete cascade,
  account_id text not null,
  account_name text,
  account_email text,
  app_key text not null,
  -- The refresh token, in vault.secrets.
  secret_id uuid not null unique,
  linked_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.app_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

alter table public.members enable row level security;
alter table public.invites enable row level security;
alter table public.dropbox_links enable row level security;
alter table public.app_settings enable row level security;

create policy "Members read their own row" on public.members
  for select to authenticated using ((select auth.uid()) = user_id);

revoke all on public.members, public.invites, public.dropbox_links, public.app_settings from anon;
revoke insert, update, delete, truncate, references, trigger on public.members from authenticated;
revoke all on public.invites, public.dropbox_links, public.app_settings from authenticated;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- A member's Dropbox connection: the token goes into Vault, the rest into dropbox_links.
create or replace function public.lb_save_dropbox(
  p_user uuid,
  p_refresh_token text,
  p_account_id text,
  p_account_name text,
  p_account_email text,
  p_app_key text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret uuid;
begin
  select secret_id into v_secret from public.dropbox_links where user_id = p_user;
  if v_secret is null then
    v_secret := vault.create_secret(p_refresh_token, 'longbox-dropbox-' || p_user::text, 'Longbox: a member''s Dropbox refresh token');
  else
    perform vault.update_secret(v_secret, p_refresh_token);
  end if;
  insert into public.dropbox_links (user_id, account_id, account_name, account_email, app_key, secret_id)
  values (p_user, p_account_id, p_account_name, p_account_email, p_app_key, v_secret)
  on conflict (user_id) do update
    set account_id = excluded.account_id,
        account_name = excluded.account_name,
        account_email = excluded.account_email,
        app_key = excluded.app_key,
        updated_at = now();
end;
$$;

-- The token and what goes with it, for the Edge Function to ask Dropbox for an access token.
create or replace function public.lb_dropbox_secret(p_user uuid)
returns table (refresh_token text, app_key text, account_id text, account_name text, account_email text)
language sql
security definer
set search_path = ''
as $$
  select s.decrypted_secret, l.app_key, l.account_id, l.account_name, l.account_email
  from public.dropbox_links l
  join vault.decrypted_secrets s on s.id = l.secret_id
  where l.user_id = p_user
$$;

-- Removing a connection (or a member) takes its token out of Vault too.
create or replace function private.lb_drop_dropbox_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return old;
end;
$$;

create trigger dropbox_links_drop_secret
  after delete on public.dropbox_links
  for each row execute function private.lb_drop_dropbox_secret();

revoke all on function public.lb_save_dropbox(uuid, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.lb_dropbox_secret(uuid) from public, anon, authenticated;
revoke all on function private.lb_drop_dropbox_secret() from public, anon, authenticated;
grant execute on function public.lb_save_dropbox(uuid, text, text, text, text, text) to service_role;
grant execute on function public.lb_dropbox_secret(uuid) to service_role;
