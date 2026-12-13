-- Patch 1: run once if you already ran an earlier schema.sql
grant execute on function public.is_admin() to authenticated;
