-- Last Chronicle dialogue editor: database schema.
-- Run once in Supabase: SQL Editor -> New query -> paste this file -> Run. Safe to run again.
-- Access: verified Google accounts in public.editor_allowlist. See README.md.

begin;

create table if not exists public.editor_allowlist (
  email text primary key check (email = lower(trim(email)) and email <> '')
);
alter table public.editor_allowlist enable row level security;
revoke all on public.editor_allowlist from anon, authenticated;

-- Auth owns identities; the browser cannot supply the Google email or avatar used here.
create or replace function public.editor_profile() returns jsonb
language sql stable security definer set search_path = ''
as $
  select jsonb_build_object(
    'id', i.user_id,
    'name', coalesce(nullif(i.identity_data ->> 'full_name', ''), nullif(i.identity_data ->> 'name', ''), split_part(i.identity_data ->> 'email', '@', 1)),
    'avatar', coalesce(i.identity_data ->> 'avatar_url', i.identity_data ->> 'picture')
  )
  from auth.identities i
  -- The row 'all' lets any verified Google account in (open testing); delete it to go back to the list.
  join public.editor_allowlist a on a.email in (lower(i.identity_data ->> 'email'), 'all')
  where i.user_id = auth.uid()
    and i.provider = 'google'
    and i.identity_data ->> 'email_verified' = 'true'
  limit 1
$;
revoke all on function public.editor_profile() from public, anon;
grant execute on function public.editor_profile() to authenticated;

create or replace function public.is_editor() returns boolean
language sql stable security invoker set search_path = ''
as $ select public.editor_profile() is not null $;
revoke all on function public.is_editor() from public, anon;
grant execute on function public.is_editor() to authenticated;

drop policy if exists "editors read presence" on realtime.messages;
drop policy if exists "editors publish presence" on realtime.messages;
create policy "editors read presence" on realtime.messages for select to authenticated
  using (extension = 'presence' and (select realtime.topic()) = 'dialogue-editors' and (select public.is_editor()));
create policy "editors publish presence" on realtime.messages for insert to authenticated
  with check (extension = 'presence' and (select realtime.topic()) = 'dialogue-editors' and (select public.is_editor()));

-- One row per entity: character, concept, tile, flag, npc (dialogue of one character).
create table if not exists public.docs (
  kind text not null check (kind in ('meta', 'characters', 'concepts', 'tiles', 'flags', 'npcs')),
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text not null default coalesce(auth.jwt() ->> 'email', ''),
  primary key (kind, id)
);

-- Snapshots sent to the game ("Отправить в игру"); the newest one is what Unreal imports.
create table if not exists public.exports (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  created_by text not null default coalesce(auth.jwt() ->> 'email', ''),
  summary text not null default '',
  bundle jsonb not null
);

-- Secret the Unreal importer uses to read the newest export (shown in the editor, Экспорт page).
create table if not exists public.settings (
  key text primary key,
  value text not null
);
insert into public.settings (key, value)
values ('export_token', encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (key) do nothing;

alter table public.docs enable row level security;
alter table public.exports enable row level security;
alter table public.settings enable row level security;

drop policy if exists "signed in read docs" on public.docs;
drop policy if exists "signed in write docs" on public.docs;
create policy "signed in read docs" on public.docs for select to authenticated using ((select public.is_editor()));
create policy "signed in write docs" on public.docs for all to authenticated using ((select public.is_editor())) with check ((select public.is_editor()));

drop policy if exists "signed in read exports" on public.exports;
drop policy if exists "signed in add exports" on public.exports;
create policy "signed in read exports" on public.exports for select to authenticated using ((select public.is_editor()));
create policy "signed in add exports" on public.exports for insert to authenticated with check ((select public.is_editor()));

drop policy if exists "signed in read settings" on public.settings;
create policy "signed in read settings" on public.settings for select to authenticated using ((select public.is_editor()));

grant select, insert, update, delete on public.docs to authenticated;
grant select, insert on public.exports to authenticated;
grant select on public.settings to authenticated;
revoke all on public.docs, public.exports, public.settings from anon;

create or replace function public.touch_doc() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.jwt() ->> 'email', new.updated_by);
  return new;
end $$;
drop trigger if exists docs_touch on public.docs;
create trigger docs_touch before insert or update on public.docs for each row execute function public.touch_doc();

-- Unreal importer: newest export for the right token, no sign-in needed.
create or replace function public.latest_export(token text) returns jsonb
language sql security definer set search_path = public as $$
  select jsonb_build_object('id', e.id, 'created_at', e.created_at, 'created_by', e.created_by, 'bundle', e.bundle)
  from public.exports e
  where exists (select 1 from public.settings s where s.key = 'export_token' and s.value = token)
  order by e.id desc
  limit 1
$$;
revoke all on function public.latest_export(text) from public;
grant execute on function public.latest_export(text) to anon, authenticated;

-- Live updates for other editors.
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null;
end $$;

-- Concept icons (PNG). Private to allowed editors.
insert into storage.buckets (id, name, public) values ('icons', 'icons', false) on conflict (id) do nothing;
drop policy if exists "signed in icons" on storage.objects;
create policy "signed in icons" on storage.objects for all to authenticated
  using (bucket_id = 'icons' and (select public.is_editor())) with check (bucket_id = 'icons' and (select public.is_editor()));

-- Snapshots: the whole project at one moment (Снимки page), to come back to or to send to Unreal.
create table if not exists public.snapshots (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  created_by text not null default coalesce(auth.jwt() ->> 'email', ''),
  name text not null default '',
  summary text not null default '',
  hash text not null default '',
  project jsonb not null
);
alter table public.snapshots enable row level security;
drop policy if exists "signed in read snapshots" on public.snapshots;
drop policy if exists "signed in add snapshots" on public.snapshots;
create policy "signed in read snapshots" on public.snapshots for select to authenticated using ((select public.is_editor()));
create policy "signed in add snapshots" on public.snapshots for insert to authenticated with check ((select public.is_editor()));
grant select, insert on public.snapshots to authenticated;
revoke all on public.snapshots from anon;

-- Unreal link: which snapshot was sent to the game and which one its importer brought in (one row).
create table if not exists public.unreal_link (
  id int primary key default 1 check (id = 1),
  sent bigint references public.snapshots(id),
  imported bigint references public.snapshots(id),
  imported_at timestamptz
);
alter table public.unreal_link enable row level security;
drop policy if exists "signed in unreal link" on public.unreal_link;
create policy "signed in unreal link" on public.unreal_link for all to authenticated using ((select public.is_editor())) with check ((select public.is_editor()));
grant select, insert, update on public.unreal_link to authenticated;
revoke all on public.unreal_link from anon;

-- What the Snapshots page shows: both snapshots with their names and hashes.
create or replace view public.unreal_status with (security_invoker = true) as
  select
    (select to_jsonb(s) - 'project' from public.snapshots s where s.id = l.sent) as sent,
    (select (to_jsonb(s) - 'project') || jsonb_build_object('imported_at', l.imported_at) from public.snapshots s where s.id = l.imported) as imported
  from public.unreal_link l;
grant select on public.unreal_status to authenticated;

-- Unreal importer (token, no sign-in): the sent snapshot's project, and the report after a successful import.
create or replace function public.unreal_sent(token text) returns jsonb
language sql security definer set search_path = public as $$
  select jsonb_build_object('id', s.id, 'name', s.name, 'hash', s.hash, 'project', s.project)
  from public.unreal_link l join public.snapshots s on s.id = l.sent
  where exists (select 1 from public.settings t where t.key = 'export_token' and t.value = token)
$$;
create or replace function public.unreal_imported(token text, snapshot bigint) returns void
language sql security definer set search_path = public as $$
  update public.unreal_link set imported = snapshot, imported_at = now()
  where exists (select 1 from public.settings t where t.key = 'export_token' and t.value = token)
$$;
revoke all on function public.unreal_sent(text), public.unreal_imported(text, bigint) from public;
grant execute on function public.unreal_sent(text), public.unreal_imported(text, bigint) to anon, authenticated;

commit;
