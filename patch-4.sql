-- Patch 4: security hardening (defence in depth). Safe to run more than once.
-- Nothing here changes how the site behaves for visitors, clients or the owner.

-- 1. Nobody can touch the owner list directly. is_admin() still works.
drop policy if exists admins_no_direct_access on public.admins;
create policy admins_no_direct_access on public.admins
  for all to anon, authenticated using (false) with check (false);
revoke all on public.admins from anon, authenticated;

-- 2. Remove privileges the site never uses. (Row level security does not cover TRUNCATE.)
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
revoke all on public.profiles, public.bookings from anon;
revoke insert, update, delete on public.reviews, public.gallery, public.site_settings from anon;

-- 3. Only signed-in users can ask "am I the owner?"
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- 4. A review's name always comes from the client's own profile, so nobody can post under someone else's name.
create or replace function public.set_review_author() returns trigger
language plpgsql security definer set search_path = public as
$$
declare n text;
begin
  select split_part(regexp_replace(btrim(full_name), '\s+', ' ', 'g'), ' ', 1)
         || case when split_part(regexp_replace(btrim(full_name), '\s+', ' ', 'g'), ' ', 2) <> ''
                 then ' ' || left(split_part(regexp_replace(btrim(full_name), '\s+', ' ', 'g'), ' ', 2), 1) || '.' else '' end
    into n from public.profiles where id = new.client_id;
  new.author := coalesce(left(n, 40), 'Client');
  return new;
end
$$;
revoke all on function public.set_review_author() from public, anon, authenticated;
drop trigger if exists reviews_author on public.reviews;
create trigger reviews_author before insert or update on public.reviews
  for each row execute function public.set_review_author();
