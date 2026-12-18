-- External email-first registration. Auth users are created only after the OTP is verified.
create schema if not exists private;

create table if not exists private.pending_registrations (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  email_normalized text generated always as (lower(btrim(email))) stored unique,
  password_ciphertext text not null,
  password_iv text not null,
  otp_hash text not null,
  otp_salt text not null,
  email_hash text not null,
  ip_hash text not null,
  attempts integer not null default 0 check (attempts between 0 and 5),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_sent_at timestamptz not null default now(),
  verified_at timestamptz,
  delivery_id uuid not null default gen_random_uuid()
);

create table if not exists private.registration_attempts (
  id bigint generated always as identity primary key,
  email_hash text not null,
  ip_hash text not null,
  purpose text not null check (purpose in ('registration', 'password_reset')),
  created_at timestamptz not null default now()
);

create index if not exists registration_attempts_email_time_idx
  on private.registration_attempts (email_hash, purpose, created_at desc);
create index if not exists registration_attempts_ip_time_idx
  on private.registration_attempts (ip_hash, purpose, created_at desc);

alter table private.pending_registrations enable row level security;
alter table private.registration_attempts enable row level security;
revoke all on private.pending_registrations from public, anon, authenticated;
revoke all on private.registration_attempts from public, anon, authenticated;
grant usage on schema private to service_role;
grant all on private.pending_registrations to service_role;
grant all on private.registration_attempts to service_role;

create or replace function public.registration_begin(
  p_email text,
  p_password_ciphertext text,
  p_password_iv text,
  p_otp_hash text,
  p_otp_salt text,
  p_ip_hash text,
  p_email_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_email_count integer;
  v_ip_count integer;
  v_id uuid;
  v_delivery_id uuid;
begin
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$'
     or length(v_email) > 80
     or coalesce(length(p_password_ciphertext), 0) < 16
     or coalesce(length(p_password_iv), 0) < 12
     or coalesce(p_otp_hash, '') !~ '^[0-9a-f]{64}$'
     or coalesce(p_otp_salt, '') !~ '^[0-9a-f]{32}$'
     or coalesce(p_ip_hash, '') !~ '^[0-9a-f]{64}$'
     or coalesce(p_email_hash, '') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('status', 'invalid_input');
  end if;

  if exists (select 1 from auth.users u where lower(u.email) = v_email) then
    return jsonb_build_object('status', 'email_exists');
  end if;

  delete from private.registration_attempts where created_at < now() - interval '24 hours';
  insert into private.registration_attempts(email_hash, ip_hash, purpose)
  values (p_email_hash, p_ip_hash, 'registration');

  select count(*) filter (where email_hash = p_email_hash),
         count(*) filter (where ip_hash = p_ip_hash)
    into v_email_count, v_ip_count
  from private.registration_attempts
  where purpose = 'registration' and created_at > now() - interval '15 minutes';

  if v_email_count > 5 or v_ip_count > 20 then
    return jsonb_build_object('status', 'rate_limited');
  end if;

  if exists (
    select 1 from private.pending_registrations
    where email_normalized = v_email and last_sent_at > now() - interval '60 seconds'
  ) then
    return jsonb_build_object('status', 'rate_limited');
  end if;

  insert into private.pending_registrations (
    email, password_ciphertext, password_iv, otp_hash, otp_salt,
    email_hash, ip_hash, attempts, expires_at, created_at, updated_at,
    last_sent_at, verified_at, delivery_id
  ) values (
    v_email, p_password_ciphertext, p_password_iv, p_otp_hash, p_otp_salt,
    p_email_hash, p_ip_hash, 0, now() + interval '5 minutes', now(), now(),
    now(), null, gen_random_uuid()
  )
  on conflict (email_normalized) do update set
    email = excluded.email,
    password_ciphertext = excluded.password_ciphertext,
    password_iv = excluded.password_iv,
    otp_hash = excluded.otp_hash,
    otp_salt = excluded.otp_salt,
    email_hash = excluded.email_hash,
    ip_hash = excluded.ip_hash,
    attempts = 0,
    expires_at = excluded.expires_at,
    created_at = now(),
    updated_at = now(),
    last_sent_at = now(),
    verified_at = null,
    delivery_id = gen_random_uuid()
  returning id, delivery_id into v_id, v_delivery_id;

  return jsonb_build_object(
    'status', 'otp_required',
    'challenge_id', v_id,
    'delivery_id', v_delivery_id
  );
end;
$$;

create or replace function public.registration_resend(
  p_challenge_id uuid,
  p_otp_hash text,
  p_otp_salt text,
  p_ip_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row private.pending_registrations%rowtype;
  v_email_count integer;
  v_ip_count integer;
  v_delivery_id uuid;
begin
  if p_challenge_id is null
     or coalesce(p_otp_hash, '') !~ '^[0-9a-f]{64}$'
     or coalesce(p_otp_salt, '') !~ '^[0-9a-f]{32}$'
     or coalesce(p_ip_hash, '') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('status', 'invalid_challenge');
  end if;

  select * into v_row
  from private.pending_registrations
  where id = p_challenge_id
  for update;

  if not found or v_row.verified_at is not null then
    return jsonb_build_object('status', 'expired');
  end if;
  if v_row.last_sent_at > now() - interval '60 seconds' then
    return jsonb_build_object('status', 'rate_limited');
  end if;

  delete from private.registration_attempts where created_at < now() - interval '24 hours';
  insert into private.registration_attempts(email_hash, ip_hash, purpose)
  values (v_row.email_hash, p_ip_hash, 'registration');

  select count(*) filter (where email_hash = v_row.email_hash),
         count(*) filter (where ip_hash = p_ip_hash)
    into v_email_count, v_ip_count
  from private.registration_attempts
  where purpose = 'registration' and created_at > now() - interval '15 minutes';

  if v_email_count > 5 or v_ip_count > 20 then
    return jsonb_build_object('status', 'rate_limited');
  end if;

  update private.pending_registrations
  set otp_hash = p_otp_hash,
      otp_salt = p_otp_salt,
      ip_hash = p_ip_hash,
      attempts = 0,
      expires_at = now() + interval '5 minutes',
      updated_at = now(),
      last_sent_at = now(),
      delivery_id = gen_random_uuid()
  where id = p_challenge_id
  returning delivery_id into v_delivery_id;

  return jsonb_build_object(
    'status', 'otp_required',
    'email', v_row.email,
    'delivery_id', v_delivery_id
  );
end;
$$;

create or replace function public.registration_verify(
  p_challenge_id uuid,
  p_code_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row private.pending_registrations%rowtype;
begin
  if p_challenge_id is null or coalesce(p_code_hash, '') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('status', 'invalid_code');
  end if;

  select * into v_row
  from private.pending_registrations
  where id = p_challenge_id
  for update;

  if not found then
    return jsonb_build_object('status', 'invalid_challenge');
  end if;
  if v_row.verified_at is not null then
    return jsonb_build_object(
      'status', 'verified',
      'email', v_row.email,
      'password_ciphertext', v_row.password_ciphertext,
      'password_iv', v_row.password_iv,
      'otp_salt', v_row.otp_salt
    );
  end if;
  if v_row.expires_at <= now() then
    return jsonb_build_object('status', 'expired');
  end if;
  if v_row.attempts >= 5 then
    return jsonb_build_object('status', 'attempts_exceeded');
  end if;

  if p_code_hash <> v_row.otp_hash then
    update private.pending_registrations
    set attempts = attempts + 1, updated_at = now()
    where id = p_challenge_id;
    return jsonb_build_object('status', 'invalid_code');
  end if;

  update private.pending_registrations
  set verified_at = now(), updated_at = now()
  where id = p_challenge_id;

  return jsonb_build_object(
    'status', 'verified',
    'email', v_row.email,
    'password_ciphertext', v_row.password_ciphertext,
    'password_iv', v_row.password_iv,
    'otp_salt', v_row.otp_salt
  );
end;
$$;

create or replace function public.registration_finish(p_challenge_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.pending_registrations
  where id = p_challenge_id and verified_at is not null;
  return found;
end;
$$;

create or replace function public.registration_auth_user_confirmed(p_email text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users
    where lower(email) = lower(btrim(p_email))
      and email_confirmed_at is not null
  );
$$;

create or replace function public.registration_allow_password_reset(
  p_email_hash text,
  p_ip_hash text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email_count integer;
  v_ip_count integer;
begin
  if coalesce(p_email_hash, '') !~ '^[0-9a-f]{64}$'
     or coalesce(p_ip_hash, '') !~ '^[0-9a-f]{64}$' then
    return false;
  end if;

  delete from private.registration_attempts where created_at < now() - interval '24 hours';
  insert into private.registration_attempts(email_hash, ip_hash, purpose)
  values (p_email_hash, p_ip_hash, 'password_reset');

  select count(*) filter (where email_hash = p_email_hash),
         count(*) filter (where ip_hash = p_ip_hash)
    into v_email_count, v_ip_count
  from private.registration_attempts
  where purpose = 'password_reset' and created_at > now() - interval '15 minutes';

  return v_email_count <= 3 and v_ip_count <= 20;
end;
$$;

revoke all on function public.registration_begin(text,text,text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.registration_resend(uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.registration_verify(uuid,text) from public, anon, authenticated;
revoke all on function public.registration_finish(uuid) from public, anon, authenticated;
revoke all on function public.registration_auth_user_confirmed(text) from public, anon, authenticated;
revoke all on function public.registration_allow_password_reset(text,text) from public, anon, authenticated;

grant execute on function public.registration_begin(text,text,text,text,text,text,text) to service_role;
grant execute on function public.registration_resend(uuid,text,text,text) to service_role;
grant execute on function public.registration_verify(uuid,text) to service_role;
grant execute on function public.registration_finish(uuid) to service_role;
grant execute on function public.registration_auth_user_confirmed(text) to service_role;
grant execute on function public.registration_allow_password_reset(text,text) to service_role;
 then
    return jsonb_build_object('status', 'invalid_code');
  end if;

  select * into v_row
  from private.pending_registrations
  where id = p_challenge_id
  for update;

  if not found then
    return jsonb_build_object('status', 'invalid_challenge');
  end if;
  if v_row.verified_at is not null then
    return jsonb_build_object(
      'status', 'verified',
      'email', v_row.email,
      'password_ciphertext', v_row.password_ciphertext,
      'password_iv', v_row.password_iv
    );
  end if;
  if v_row.expires_at <= now() then
    return jsonb_build_object('status', 'expired');
  end if;
  if v_row.attempts >= 5 then
    return jsonb_build_object('status', 'attempts_exceeded');
  end if;

  if encode(extensions.digest(v_row.otp_salt || ':' || p_code, 'sha256'), 'hex') <> v_row.otp_hash then
    update private.pending_registrations
    set attempts = attempts + 1, updated_at = now()
    where id = p_challenge_id;
    return jsonb_build_object('status', 'invalid_code');
  end if;

  update private.pending_registrations
  set verified_at = now(), updated_at = now()
  where id = p_challenge_id;

  return jsonb_build_object(
    'status', 'verified',
    'email', v_row.email,
    'password_ciphertext', v_row.password_ciphertext,
    'password_iv', v_row.password_iv
  );
end;
$$;

create or replace function public.registration_finish(p_challenge_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.pending_registrations
  where id = p_challenge_id and verified_at is not null;
  return found;
end;
$$;

create or replace function public.registration_auth_user_confirmed(p_email text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users
    where lower(email) = lower(btrim(p_email))
      and email_confirmed_at is not null
  );
$$;

create or replace function public.registration_allow_password_reset(
  p_email_hash text,
  p_ip_hash text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email_count integer;
  v_ip_count integer;
begin
  if coalesce(p_email_hash, '') !~ '^[0-9a-f]{64}$'
     or coalesce(p_ip_hash, '') !~ '^[0-9a-f]{64}$' then
    return false;
  end if;

  delete from private.registration_attempts where created_at < now() - interval '24 hours';
  insert into private.registration_attempts(email_hash, ip_hash, purpose)
  values (p_email_hash, p_ip_hash, 'password_reset');

  select count(*) filter (where email_hash = p_email_hash),
         count(*) filter (where ip_hash = p_ip_hash)
    into v_email_count, v_ip_count
  from private.registration_attempts
  where purpose = 'password_reset' and created_at > now() - interval '15 minutes';

  return v_email_count <= 3 and v_ip_count <= 20;
end;
$$;

revoke all on function public.registration_begin(text,text,text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.registration_resend(uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.registration_verify(uuid,text) from public, anon, authenticated;
revoke all on function public.registration_finish(uuid) from public, anon, authenticated;
revoke all on function public.registration_auth_user_confirmed(text) from public, anon, authenticated;
revoke all on function public.registration_allow_password_reset(text,text) from public, anon, authenticated;

grant execute on function public.registration_begin(text,text,text,text,text,text,text) to service_role;
grant execute on function public.registration_resend(uuid,text,text,text) to service_role;
grant execute on function public.registration_verify(uuid,text) to service_role;
grant execute on function public.registration_finish(uuid) to service_role;
grant execute on function public.registration_auth_user_confirmed(text) to service_role;
grant execute on function public.registration_allow_password_reset(text,text) to service_role;
