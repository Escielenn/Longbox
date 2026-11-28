-- Failed sign-in-code and invite-link attempts, so the longbox Edge Function can
-- turn callers away after too many (per address, and from everyone together)
-- and codes can't be guessed by brute force. Only the Edge Function (with the
-- project's secret key) reads or writes it; rows older than a day are dropped.

create table public.code_attempts (
  id bigint generated always as identity primary key,
  -- 'addr:<address>' for one caller, 'all' for everyone together.
  key text not null check (char_length(key) <= 80),
  at timestamptz not null default now()
);

create index code_attempts_key_at_idx on public.code_attempts (key, at);
create index code_attempts_at_idx on public.code_attempts (at);

alter table public.code_attempts enable row level security;
revoke all on public.code_attempts from anon, authenticated;
