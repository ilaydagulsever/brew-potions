-- Run this once in Supabase: SQL Editor -> New query -> paste -> Run

create table if not exists public.user_data (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_data enable row level security;

-- every user can only see and change their own row
create policy "select own" on public.user_data for select using (auth.uid() = user_id);
create policy "insert own" on public.user_data for insert with check (auth.uid() = user_id);
create policy "update own" on public.user_data for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "delete own" on public.user_data for delete using (auth.uid() = user_id);
