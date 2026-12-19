begin;

create table if not exists private.booking_submission_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null default now(),
  submissions integer not null default 0 check (submissions >= 0)
);

alter table private.booking_submission_limits enable row level security;

create or replace function private.enforce_booking_submission_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_submissions integer;
begin
  if v_user_id is null or v_user_id <> new.client_id then
    raise exception 'A verified client session is required to submit a booking.'
      using errcode = '42501';
  end if;

  insert into private.booking_submission_limits (
    user_id,
    window_started_at,
    submissions
  )
  values (new.client_id, now(), 1)
  on conflict (user_id) do update
    set window_started_at = case
          when private.booking_submission_limits.window_started_at <= now() - interval '10 minutes'
            then now()
          else private.booking_submission_limits.window_started_at
        end,
        submissions = case
          when private.booking_submission_limits.window_started_at <= now() - interval '10 minutes'
            then 1
          else private.booking_submission_limits.submissions + 1
        end
  returning submissions into v_submissions;

  if v_submissions > 3 then
    raise exception 'Too many booking requests. Please wait 10 minutes before submitting another booking.'
      using errcode = 'P0001';
  end if;

  return new;
end;
$function$;

drop trigger if exists bookings_enforce_submission_rate_limit on public.bookings;

create trigger bookings_enforce_submission_rate_limit
before insert on public.bookings
for each row
execute function private.enforce_booking_submission_rate_limit();

revoke all on function private.enforce_booking_submission_rate_limit() from public, anon, authenticated;

commit;
