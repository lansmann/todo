-- =====================================================================
-- ToDo-PWA: Supabase-Setup
-- Im Supabase-Dashboard unter "SQL Editor" komplett einfügen und "Run".
-- Das Skript kann gefahrlos mehrfach ausgeführt werden.
-- =====================================================================

create table if not exists public.topics (
  id                text primary key,
  title             text not null,
  status            text not null default 'open',
  done              boolean not null default false,
  "dueDate"         date,
  "order"           double precision not null default 0,
  "createdAt"       timestamptz,
  "updatedAt"       timestamptz not null default now(),
  deleted           boolean not null default false,
  "assigneeId"      text,
  "serverUpdatedAt" timestamptz not null default clock_timestamp()
);

create table if not exists public.todos (
  id                text primary key,
  title             text not null,
  status            text not null default 'open',
  done              boolean not null default false,
  "dueDate"         date,
  "order"           double precision not null default 0,
  "createdAt"       timestamptz,
  "updatedAt"       timestamptz not null default now(),
  deleted           boolean not null default false,
  "assigneeId"      text,
  "topicId"         text,
  "serverUpdatedAt" timestamptz not null default clock_timestamp()
);

create index if not exists topics_server_updated on public.topics ("serverUpdatedAt");
create index if not exists todos_server_updated  on public.todos  ("serverUpdatedAt");

-- Trigger: setzt den Server-Zeitstempel (für den Pull) und verwirft ältere Stände (last write wins)
create or replace function public.todo_sync_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new."updatedAt" < old."updatedAt" then
    return null;                              -- ältere Änderung ignorieren
  end if;
  new."serverUpdatedAt" := clock_timestamp();
  return new;
end $$;

drop trigger if exists topics_sync_guard on public.topics;
create trigger topics_sync_guard before insert or update on public.topics
  for each row execute function public.todo_sync_guard();

drop trigger if exists todos_sync_guard on public.todos;
create trigger todos_sync_guard before insert or update on public.todos
  for each row execute function public.todo_sync_guard();

-- Zugriff: nur angemeldete Benutzer, alle sehen dieselbe gemeinsame Liste
alter table public.topics enable row level security;
alter table public.todos  enable row level security;

drop policy if exists "angemeldete Benutzer" on public.topics;
create policy "angemeldete Benutzer" on public.topics
  for all to authenticated using (true) with check (true);

drop policy if exists "angemeldete Benutzer" on public.todos;
create policy "angemeldete Benutzer" on public.todos
  for all to authenticated using (true) with check (true);

grant select, insert, update on public.topics, public.todos to authenticated;
revoke all on public.topics, public.todos from anon;
