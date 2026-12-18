-- Preserve client cancellation notifications and admin-written approval instructions.
alter table public.bookings add column if not exists confirmation_message text;

alter table public.booking_email_outbox
  drop constraint if exists booking_email_outbox_notification_type_check;

alter table public.booking_email_outbox
  add constraint booking_email_outbox_notification_type_check
  check (notification_type = any (array[
    'admin_new_booking'::text,
    'client_approved'::text,
    'client_declined'::text,
    'client_change_requested'::text,
    'client_change_request_declined'::text,
    'admin_change_request_declined'::text,
    'client_cancelled'::text,
    'admin_client_cancelled'::text
  ]));

create or replace function public.queue_booking_email_notifications()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  profile_row record;
  registered_email text;
  booking_payload jsonb;
  admin_email constant text := 'inkettattooo@gmail.com';
begin
  if tg_op = 'DELETE' then
    select p.full_name, p.phone, p.email, p.country, p.city, p.area
      into profile_row
    from public.profiles p
    where p.id = old.client_id;

    select coalesce(nullif(profile_row.email, ''), u.email)
      into registered_email
    from auth.users u
    where u.id = old.client_id;

    booking_payload := jsonb_build_object(
      'booking_id', old.id,
      'client_name', profile_row.full_name,
      'client_email', registered_email,
      'client_phone', profile_row.phone,
      'country', profile_row.country,
      'city', profile_row.city,
      'area', profile_row.area,
      'tattoo_type', old.tattoo_type,
      'size', old.size,
      'placement', old.placement,
      'town', old.town,
      'booking_date', old.booking_date,
      'booking_time', old.booking_time,
      'notes', old.notes,
      'cancellation_source', 'client'
    );

    insert into public.booking_email_outbox
      (booking_id, request_id, notification_type, recipient, payload)
    values
      (null, null, 'admin_client_cancelled', admin_email, booking_payload);

    if nullif(registered_email, '') is not null then
      insert into public.booking_email_outbox
        (booking_id, request_id, notification_type, recipient, payload)
      values
        (null, null, 'client_cancelled', registered_email, booking_payload);
    end if;

    return old;
  end if;

  select p.full_name, p.phone, p.email, p.country, p.city, p.area
    into profile_row
  from public.profiles p
  where p.id = new.client_id;

  select coalesce(nullif(profile_row.email, ''), u.email)
    into registered_email
  from auth.users u
  where u.id = new.client_id;

  booking_payload := jsonb_build_object(
    'booking_id', new.id,
    'client_name', profile_row.full_name,
    'client_email', registered_email,
    'client_phone', profile_row.phone,
    'country', profile_row.country,
    'city', profile_row.city,
    'area', profile_row.area,
    'tattoo_type', new.tattoo_type,
    'size', new.size,
    'placement', new.placement,
    'town', new.town,
    'booking_date', new.booking_date,
    'booking_time', new.booking_time,
    'notes', new.notes,
    'confirmation_message', new.confirmation_message
  );

  if tg_op = 'INSERT' then
    insert into public.booking_email_outbox
      (booking_id, notification_type, recipient, payload)
    values
      (new.id, 'admin_new_booking', 'inkettattooo@gmail.com', booking_payload)
    on conflict (booking_id, notification_type) where request_id is null do nothing;

  elsif new.status is distinct from old.status then
    if old.status = 'pending' and new.status = 'confirmed'
       and nullif(registered_email, '') is not null then
      insert into public.booking_email_outbox
        (booking_id, notification_type, recipient, payload)
      values
        (new.id, 'client_approved', registered_email, booking_payload)
      on conflict (booking_id, notification_type) where request_id is null do nothing;
    elsif new.status = 'declined'
       and nullif(registered_email, '') is not null
       and nullif(btrim(new.decline_reason), '') is not null then
      insert into public.booking_email_outbox
        (booking_id, notification_type, recipient, payload)
      values
        (new.id, 'client_declined', registered_email,
         booking_payload || jsonb_build_object('decline_reason', new.decline_reason))
      on conflict (booking_id, notification_type) where request_id is null do nothing;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists bookings_queue_email_notifications on public.bookings;
create trigger bookings_queue_email_notifications
after insert or update of status or delete on public.bookings
for each row execute function public.queue_booking_email_notifications();

-- Clients may delete their own active booking; studio staff retain their existing admin update access.
drop policy if exists bookings_update on public.bookings;
create policy bookings_update
on public.bookings
for update
to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists bookings_client_delete on public.bookings;
create policy bookings_client_delete
on public.bookings
for delete
to authenticated
using (
  public.is_admin()
  or (client_id = (select auth.uid()) and status in ('pending'::public.booking_status, 'confirmed'::public.booking_status))
);

grant delete on public.bookings to authenticated;
