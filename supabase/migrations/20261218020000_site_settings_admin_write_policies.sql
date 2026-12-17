-- Restore public reads and admin-only writes for site settings.
-- The public page needs SELECT; the studio console needs INSERT/UPDATE/DELETE.
drop policy if exists site_settings_public_read on public.site_settings;
create policy site_settings_public_read
  on public.site_settings
  for select
  to anon, authenticated
  using (true);

drop policy if exists site_settings_admin_insert on public.site_settings;
create policy site_settings_admin_insert
  on public.site_settings
  for insert
  to authenticated
  with check ((select is_admin()));

drop policy if exists site_settings_admin_update on public.site_settings;
create policy site_settings_admin_update
  on public.site_settings
  for update
  to authenticated
  using ((select is_admin()))
  with check ((select is_admin()));

drop policy if exists site_settings_admin_delete on public.site_settings;
create policy site_settings_admin_delete
  on public.site_settings
  for delete
  to authenticated
  using ((select is_admin()));
