-- Inket Tattoo security hardening
-- Apply only after the migration has been reviewed and tested on a non-production database.

-- Clients may cancel their own active booking, but may not edit booking details,
-- change ownership, set an admin status, or modify notification/design fields.
create or replace function public.enforce_client_booking_update_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'Authentication is required to update a booking';
  end if;

  if public.is_admin() then
    return new;
  end if;

  if old.client_id is distinct from auth.uid() then
    raise exception 'You are not authorized to update this booking';
  end if;

  if old.status::text not in ('pending', 'confirmed') then
    raise exception 'This booking can no longer be changed';
  end if;

  if new.status::text <> 'cancelled' then
    raise exception 'Clients may only cancel their own active booking';
  end if;

  if (to_jsonb(new) - 'status') is distinct from (to_jsonb(old) - 'status') then
    raise exception 'Clients cannot modify booking details or system fields';
  end if;

  return new;
end;
$function$;

revoke all on function public.enforce_client_booking_update_scope() from public, anon, authenticated;

drop trigger if exists bookings_00_client_update_scope on public.bookings;
create trigger bookings_00_client_update_scope
before update on public.bookings
for each row
execute function public.enforce_client_booking_update_scope();

-- The public search RPC returns only deliberately public website content.
-- Make it SECURITY INVOKER so it cannot bypass table RLS.
alter function public.search_public_content(text, integer) security invoker;

grant select on public.public_search_documents to anon, authenticated;
drop policy if exists public_search_documents_active_read on public.public_search_documents;
create policy public_search_documents_active_read
on public.public_search_documents
for select
to anon, authenticated
using (is_active is true);

revoke execute on function public.search_public_content(text, integer) from public;
grant execute on function public.search_public_content(text, integer) to anon, authenticated;

-- Available appointment slots are only needed after client authentication.
-- This prevents unauthenticated RPC calls while preserving the signed-in booking flow.
revoke execute on function public.taken_slots(date) from public;
grant execute on function public.taken_slots(date) to authenticated;

-- Keep helper/admin operations available to signed-in users where the RLS
-- policies and function bodies perform their own authorization checks.
revoke execute on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated, service_role;

revoke execute on function public.accept_booking_change_request(uuid) from public;
grant execute on function public.accept_booking_change_request(uuid) to authenticated, service_role;

revoke execute on function public.decline_booking_change_request(uuid) from public;
grant execute on function public.decline_booking_change_request(uuid) to authenticated, service_role;

revoke execute on function public.delete_my_account() from public;
grant execute on function public.delete_my_account() to authenticated, service_role;
