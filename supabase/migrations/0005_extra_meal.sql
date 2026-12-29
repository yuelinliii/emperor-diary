-- 加餐：路徑結尾多一種 x，三餐的 b l d 不變
alter table public.docs drop constraint docs_path_check;
alter table public.docs add constraint docs_path_check
  check (path ~ '^((meals|staff)/\d{4}-\d{2}-\d{2}-[bldx]|court/info)$');
