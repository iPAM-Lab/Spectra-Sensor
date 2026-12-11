create table if not exists public.guestbook_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
  message text not null check (char_length(btrim(message)) between 1 and 1000),
  created_at timestamptz not null default now(),
  owner_reply text check (owner_reply is null or char_length(btrim(owner_reply)) between 1 and 2000),
  replied_at timestamptz,
  digest_sent_at timestamptz
);

alter table public.guestbook_messages
  add column if not exists owner_reply text,
  add column if not exists replied_at timestamptz;

alter table public.guestbook_messages enable row level security;

revoke all on public.guestbook_messages from anon, authenticated;
grant select on public.guestbook_messages to anon, authenticated;
grant insert on public.guestbook_messages to authenticated;
grant all on public.guestbook_messages to service_role;

create or replace function public.guestbook_user_is_verified()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users
    where id = (select auth.uid())
      and email_confirmed_at is not null
  );
$$;

revoke all on function public.guestbook_user_is_verified() from public, anon;
grant execute on function public.guestbook_user_is_verified() to authenticated;

drop policy if exists "Verified users can read guestbook messages"
  on public.guestbook_messages;

drop policy if exists "Anyone can read guestbook messages"
  on public.guestbook_messages;

create policy "Anyone can read guestbook messages"
  on public.guestbook_messages
  for select
  to anon, authenticated
  using (true);

create policy "Verified users can create their own guestbook messages"
  on public.guestbook_messages
  for insert
  to authenticated
  with check (
    (select public.guestbook_user_is_verified())
    and user_id = (select auth.uid())
  );

create index if not exists guestbook_messages_created_at_idx
  on public.guestbook_messages (created_at desc);

create index if not exists guestbook_messages_pending_digest_idx
  on public.guestbook_messages (created_at)
  where digest_sent_at is null;
