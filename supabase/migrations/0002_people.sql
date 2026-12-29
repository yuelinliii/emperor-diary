-- 建立兩個人和各自的腰牌碼。碼是資料庫自己產生的，只存在這個專案裡：
-- 到 Table Editor，把 schema 換成 private，打開 waist_tokens 就看得到。
create table private.waist_tokens (role text primary key, code text not null);
alter table private.waist_tokens enable row level security;

do $$
declare r text; c text; u uuid; i int;
  abc constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
begin
  foreach r in array array['king', 'min'] loop
    c := '';
    for i in 0..11 loop c := c || substr(abc, 1 + get_byte(extensions.gen_random_bytes(1), 0) % 31, 1); end loop;
    u := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
        confirmation_token, recovery_token, email_change, email_change_token_new)
      values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', r || '@diary.invalid',
        extensions.crypt(c, extensions.gen_salt('bf')), now(),
        '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
      values (gen_random_uuid(), u, u::text, 'email', jsonb_build_object('sub', u::text, 'email', r || '@diary.invalid', 'email_verified', true), now(), now(), now());
    insert into private.members values (u, r);
    insert into private.waist_tokens values (r, substr(c, 1, 4) || '-' || substr(c, 5, 4) || '-' || substr(c, 9, 4));
  end loop;
end $$;
