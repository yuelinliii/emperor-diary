-- 臣子自己的伙食紀錄，路徑是 staff/日期-餐
alter table public.docs drop constraint docs_path_check;
alter table public.docs add constraint docs_path_check
  check (path ~ '^((meals|staff)/\d{4}-\d{2}-\d{2}-[bld]|court/info)$');
