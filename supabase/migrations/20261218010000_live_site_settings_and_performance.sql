-- Keep public site details synchronized for visitors with an open page.
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'site_settings'
  ) then
    alter publication supabase_realtime add table public.site_settings;
  end if;
end
$$;

-- Cover the two foreign keys identified by the Supabase performance advisor.
create index if not exists booking_change_requests_accepted_by_idx
  on public.booking_change_requests (accepted_by)
  where accepted_by is not null;

create index if not exists booking_change_requests_requested_by_idx
  on public.booking_change_requests (requested_by)
  where requested_by is not null;

-- Cache auth function results once per statement rather than once per row.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select is_admin()));

drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles
  for insert to authenticated
  with check (id = (select auth.uid()));

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists profiles_delete on public.profiles;
create policy profiles_delete on public.profiles
  for delete to authenticated
  using (id = (select auth.uid()));

drop policy if exists bookings_select on public.bookings;
create policy bookings_select on public.bookings
  for select to authenticated
  using (client_id = (select auth.uid()) or (select is_admin()));

drop policy if exists bookings_insert on public.bookings;
create policy bookings_insert on public.bookings
  for insert to authenticated
  with check (
    client_id = (select auth.uid())
    and status = 'pending'
    and booking_date > current_date
  );

-- Merge the former admin-update and client-cancel policies without widening access.
drop policy if exists bookings_admin_update on public.bookings;
drop policy if exists bookings_cancel on public.bookings;
create policy bookings_update on public.bookings
  for update to authenticated
  using (
    (select is_admin())
    or (
      client_id = (select auth.uid())
      and status = any (array['pending'::booking_status, 'confirmed'::booking_status])
    )
  )
  with check (
    (select is_admin())
    or status = 'cancelled'::booking_status
  );

drop policy if exists reviews_insert on public.reviews;
create policy reviews_insert on public.reviews
  for insert to authenticated
  with check (client_id = (select auth.uid()));

drop policy if exists reviews_update on public.reviews;
create policy reviews_update on public.reviews
  for update to authenticated
  using (client_id = (select auth.uid()))
  with check (client_id = (select auth.uid()));

drop policy if exists reviews_delete on public.reviews;
create policy reviews_delete on public.reviews
  for delete to authenticated
  using (client_id = (select auth.uid()) or (select is_admin()));

-- Merge admin and client reads into one policy with the same row visibility.
drop policy if exists booking_change_requests_admin_select on public.booking_change_requests;
drop policy if exists booking_change_requests_client_select on public.booking_change_requests;
create policy booking_change_requests_select on public.booking_change_requests
  for select to authenticated
  using ((select is_admin()) or client_id = (select auth.uid()));

-- Keep the existing admin-only insert rule, but avoid per-row auth function calls.
drop policy if exists booking_change_requests_admin_insert on public.booking_change_requests;
create policy booking_change_requests_admin_insert on public.booking_change_requests
  for insert to authenticated
  with check (
    (select is_admin())
    and requested_by = (select auth.uid())
    and exists (
      select 1
      from public.bookings b
      where b.id = booking_change_requests.booking_id
        and b.client_id = booking_change_requests.client_id
        and b.status = 'confirmed'::booking_status
    )
  );
