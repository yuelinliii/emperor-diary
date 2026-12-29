-- 宮裡只有兩個人，不開放別人註冊
create function private.no_signup() returns trigger language plpgsql security definer set search_path = '' as
  $$ begin raise exception 'signup is closed'; end $$;
revoke all on function private.no_signup() from public, anon, authenticated;
create trigger no_signup before insert on auth.users for each row execute function private.no_signup();
