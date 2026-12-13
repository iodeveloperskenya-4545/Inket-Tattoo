-- Patch 3: lets the owner manage gallery photos and site details from the Studio page.
-- Everyone can read; only the owner can change.

create table if not exists public.gallery (
  id         uuid primary key default gen_random_uuid(),
  path       text not null unique check (char_length(path) <= 120),
  caption    text check (char_length(caption) <= 120),
  created_at timestamptz not null default now()
);

create table if not exists public.site_settings (
  key   text primary key check (key in ('address','hours','whatsapp','phone','email','price_small','price_medium','price_large','price_xl','note')),
  value text not null check (char_length(value) between 1 and 400)
);

alter table public.gallery       enable row level security;
alter table public.site_settings enable row level security;

create policy gallery_read   on public.gallery for select to anon, authenticated using (true);
create policy gallery_insert on public.gallery for insert to authenticated with check (public.is_admin());
create policy gallery_update on public.gallery for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy gallery_delete on public.gallery for delete to authenticated using (public.is_admin());

create policy settings_read   on public.site_settings for select to anon, authenticated using (true);
create policy settings_insert on public.site_settings for insert to authenticated with check (public.is_admin());
create policy settings_update on public.site_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy settings_delete on public.site_settings for delete to authenticated using (public.is_admin());

-- Photo storage: a public bucket (anyone can view a photo by its link), only the owner can add or remove files.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('gallery', 'gallery', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy gallery_files_insert on storage.objects for insert to authenticated with check (bucket_id = 'gallery' and public.is_admin());
create policy gallery_files_update on storage.objects for update to authenticated using (bucket_id = 'gallery' and public.is_admin());
create policy gallery_files_delete on storage.objects for delete to authenticated using (bucket_id = 'gallery' and public.is_admin());
