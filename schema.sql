-- Inket Tattoo Studio: Supabase schema. Run once in the Supabase SQL Editor.
-- Clients sign in with Supabase Auth. Row Level Security (RLS) enforces who can see and change what.

create table public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  full_name  text not null check (char_length(full_name) between 1 and 80),
  phone      text not null check (char_length(phone) between 5 and 30),
  email      text check (char_length(email) <= 80),
  is_adult   boolean not null check (is_adult),
  created_at timestamptz not null default now()
);

create table public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.admins where user_id = auth.uid()) $$;

create type public.booking_status as enum ('pending', 'confirmed', 'declined', 'cancelled');

create table public.bookings (
  id           uuid primary key default gen_random_uuid(),
  client_id    uuid not null references public.profiles(id) on delete cascade,
  tattoo_type  text not null check (char_length(tattoo_type) <= 60),
  size         text not null check (char_length(size) <= 60),
  placement    text not null check (char_length(placement) between 1 and 60),
  town         text not null check (char_length(town) between 1 and 60),
  booking_date date not null,
  booking_time text not null check (booking_time in ('10:00','12:00','14:00','16:00')),
  notes        text check (char_length(notes) <= 500),
  status       public.booking_status not null default 'pending',
  created_at   timestamptz not null default now()
);
-- Only one live booking per slot. Two people booking at the same moment: the database lets one win.
create unique index bookings_one_live_per_slot
  on public.bookings (booking_date, booking_time) where status in ('pending', 'confirmed');
create index bookings_client_idx on public.bookings (client_id);

create table public.reviews (
  client_id  uuid primary key references public.profiles(id) on delete cascade,
  author     text not null check (char_length(author) <= 40),
  rating     int  not null check (rating between 1 and 5),
  body       text not null check (char_length(body) between 1 and 300),
  created_at timestamptz not null default now()
);

-- Visitors can see which times are taken on a date, without seeing anyone's booking.
create or replace function public.taken_slots(d date) returns setof text
language sql stable security definer set search_path = public as
$$ select booking_time from public.bookings where booking_date = d and status in ('pending','confirmed') $$;
grant execute on function public.taken_slots(date) to anon, authenticated;

alter table public.profiles enable row level security;
alter table public.admins   enable row level security;
alter table public.bookings enable row level security;
alter table public.reviews  enable row level security;

-- profiles: you see and manage your own; the owner can read all
create policy profiles_select on public.profiles for select to authenticated using (id = auth.uid() or public.is_admin());
create policy profiles_insert on public.profiles for insert to authenticated with check (id = auth.uid());
create policy profiles_update on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy profiles_delete on public.profiles for delete to authenticated using (id = auth.uid());

-- bookings: clients create their own as pending, may only change status to cancelled; the owner reads all and sets status
revoke update on public.bookings from authenticated;
grant  update (status) on public.bookings to authenticated;
create policy bookings_select on public.bookings for select to authenticated using (client_id = auth.uid() or public.is_admin());
create policy bookings_insert on public.bookings for insert to authenticated
  with check (client_id = auth.uid() and status = 'pending' and booking_date > current_date);
create policy bookings_cancel on public.bookings for update to authenticated
  using (client_id = auth.uid() and status in ('pending','confirmed')) with check (status = 'cancelled');
create policy bookings_admin_update on public.bookings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- reviews: everyone can read; clients manage their own; the owner can delete any
create policy reviews_select on public.reviews for select to anon, authenticated using (true);
create policy reviews_insert on public.reviews for insert to authenticated with check (client_id = auth.uid());
create policy reviews_update on public.reviews for update to authenticated using (client_id = auth.uid()) with check (client_id = auth.uid());
create policy reviews_delete on public.reviews for delete to authenticated using (client_id = auth.uid() or public.is_admin());

-- admins: nobody can read or write this table from the browser; the owner is added once, by hand (see SETUP.md)

-- lets the page ask "am I the owner?" (returns false for everyone else)
grant execute on function public.is_admin() to authenticated;

-- lets a client delete their own account completely (the owner account is protected)
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as
$$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if public.is_admin() then raise exception 'Owner accounts cannot be deleted here'; end if;
  delete from auth.users where id = auth.uid();
end
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
