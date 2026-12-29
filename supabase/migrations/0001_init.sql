-- 皇帝用膳日記：資料表、權限、照片空間、提醒排程
create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

-- 只有名冊上的兩個人能讀寫
create table private.members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null unique check (role in ('king', 'min'))
);
create table private.settings (key text primary key, value text not null);
alter table private.members enable row level security;
alter table private.settings enable row level security;

create function private.is_member() returns boolean
  language sql stable security definer set search_path = '' as
  $$ select exists (select 1 from private.members where user_id = (select auth.uid())) $$;
revoke all on function private.is_member() from public, anon;
grant execute on function private.is_member() to authenticated;

create function public.my_role() returns text
  language sql stable security definer set search_path = '' as
  $$ select role from private.members where user_id = (select auth.uid()) $$;
revoke all on function public.my_role() from public, anon;
grant execute on function public.my_role() to authenticated;

-- 膳檔：一餐一列，court/info 是稱號
create table public.docs (
  path text primary key check (path ~ '^(meals/\d{4}-\d{2}-\d{2}-[bld]|court/info)$'),
  data jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) < 16000),
  updated_at timestamptz not null default now()
);
create function private.touch() returns trigger language plpgsql set search_path = '' as
  $$ begin new.updated_at = now(); return new; end $$;
create trigger docs_touch before update on public.docs for each row execute function private.touch();
alter table public.docs enable row level security;
revoke all on public.docs from anon;
grant select, insert, update, delete on public.docs to authenticated;
grant select on public.docs to service_role;
create policy "名冊上的人" on public.docs for all to authenticated
  using ((select private.is_member())) with check ((select private.is_member()));
alter publication supabase_realtime add table public.docs;

-- 每台手機的推播訂閱，只看得到自己的
create table public.push_subs (
  endpoint text primary key check (endpoint ~ '^https://' and length(endpoint) < 1000),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  keys jsonb not null check (octet_length(keys::text) < 1000),
  created_at timestamptz not null default now()
);
alter table public.push_subs enable row level security;
revoke all on public.push_subs from anon;
grant select, insert, update, delete on public.push_subs to authenticated;
create policy "自己的手機" on public.push_subs for all to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()) and (select private.is_member()));

-- 照片：不公開
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('photos', 'photos', false, 6291456, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do nothing;
create policy "名冊上的人看照片" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (select private.is_member()));
create policy "名冊上的人傳照片" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (select private.is_member()));
create policy "名冊上的人刪照片" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (select private.is_member()));

-- 提醒要用的東西，只有伺服器端拿得到
create function public.vapid_public() returns text
  language sql stable security definer set search_path = '' as
  $$ select value from private.settings where key = 'vapid_public' and private.is_member() $$;
revoke all on function public.vapid_public() from public, anon;
grant execute on function public.vapid_public() to authenticated;

create function public.remind_setup(pub text default null, priv text default null) returns json
  language plpgsql security definer set search_path = '' as $$
begin
  if pub is not null and priv is not null then
    insert into private.settings values ('vapid_public', pub), ('vapid_private', priv) on conflict (key) do nothing;
  end if;
  return (select json_object_agg(key, value) from private.settings where key in ('vapid_public', 'vapid_private', 'cron_key'));
end $$;
create function public.remind_targets(who text) returns table (endpoint text, keys jsonb)
  language sql stable security definer set search_path = '' as
  $$ select s.endpoint, s.keys from public.push_subs s join private.members m using (user_id) where m.role = who $$;
create function public.remind_drop(gone text) returns void
  language sql security definer set search_path = '' as $$ delete from public.push_subs where endpoint = gone $$;
revoke all on function public.remind_setup(text, text), public.remind_targets(text), public.remind_drop(text) from public, anon, authenticated;
grant execute on function public.remind_setup(text, text), public.remind_targets(text), public.remind_drop(text) to service_role;

insert into private.settings values ('cron_key', encode(extensions.gen_random_bytes(24), 'hex'));

create function private.remind(meal text, who text) returns void
  language plpgsql security definer set search_path = '' as $$
declare base text := (select value from private.settings where key = 'project_url');
begin
  if base is null then return; end if;
  perform net.http_post(
    url := base || '/functions/v1/remind',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select value from private.settings where key = 'cron_key')),
    body := jsonb_build_object('meal', meal, 'who', who));
end $$;
revoke all on function private.remind(text, text) from public, anon, authenticated;

-- 時間是 UTC，台北要加 8 小時
select cron.schedule('king-breakfast', '0 1 * * *',   $$select private.remind('b', 'king')$$); -- 09:00 提醒皇上
select cron.schedule('king-lunch',     '30 4 * * *',  $$select private.remind('l', 'king')$$); -- 12:30
select cron.schedule('king-dinner',    '30 10 * * *', $$select private.remind('d', 'king')$$); -- 18:30
select cron.schedule('min-lunch',      '0 6 * * *',   $$select private.remind('l', 'min')$$);  -- 14:00 還沒吃就通知臣子
select cron.schedule('min-dinner',     '30 12 * * *', $$select private.remind('d', 'min')$$);  -- 20:30
