-- Client email OTP login: password verification, short-lived codes, and JWT session gating.
create schema if not exists private;

create table if not exists private.client_login_otp_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  otp_hash text not null,
  otp_salt text not null,
  ip_hash text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  attempts integer not null default 0,
  consumed_at timestamptz
);
create index if not exists client_login_otp_challenges_user_created_idx
  on private.client_login_otp_challenges(user_id, created_at desc);

create table if not exists private.client_login_attempts (
  id bigint generated always as identity primary key,
  ip_hash text not null,
  email_hash text not null,
  created_at timestamptz not null default now()
);
create index if not exists client_login_attempts_ip_created_idx
  on private.client_login_attempts(ip_hash, created_at desc);
create index if not exists client_login_attempts_email_created_idx
  on private.client_login_attempts(email_hash, created_at desc);

create table if not exists private.client_login_authorizations (
  user_id uuid primary key references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table if not exists private.client_login_sessions (
  session_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists client_login_sessions_user_idx
  on private.client_login_sessions(user_id, expires_at);

revoke all on schema private from public, anon, authenticated;
grant usage on schema private to supabase_auth_admin;
revoke all on all tables in schema private from public, anon, authenticated, service_role, supabase_auth_admin;

create or replace function public.client_login_otp_begin(
  p_email text, p_password text, p_otp_hash text, p_otp_salt text, p_ip_hash text, p_email_hash text
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_user auth.users%rowtype;
  v_ip_count integer;
  v_email_count integer;
  v_user_count integer;
  v_last_sent timestamptz;
  v_challenge_id uuid;
begin
  if coalesce(length(trim(p_email)), 0) = 0
     or coalesce(length(p_password), 0) < 8
     or coalesce(p_otp_hash, '') !~ '^[0-9a-f]{64}$'
     or coalesce(p_otp_salt, '') !~ '^[0-9a-f]{32}$'
     or coalesce(p_ip_hash, '') !~ '^[0-9a-f]{64}$'
     or coalesce(p_email_hash, '') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('status', 'invalid_credentials');
  end if;

  select * into v_user from auth.users
  where lower(email) = lower(trim(p_email)) limit 1;

  -- Valid studio administrators bypass client OTP and client rate limits.
  if v_user.id is not null
     and v_user.encrypted_password is not null
     and v_user.encrypted_password <> ''
     and extensions.crypt(p_password, v_user.encrypted_password) = v_user.encrypted_password
     and (v_user.banned_until is null or v_user.banned_until <= now())
     and exists (select 1 from public.admins a where a.user_id = v_user.id) then
    return jsonb_build_object('status', 'admin');
  end if;

  delete from private.client_login_attempts where created_at < now() - interval '24 hours';
  insert into private.client_login_attempts(ip_hash, email_hash) values (p_ip_hash, p_email_hash);

  select count(*) into v_ip_count from private.client_login_attempts
  where ip_hash = p_ip_hash and created_at > now() - interval '15 minutes';
  select count(*) into v_email_count from private.client_login_attempts
  where email_hash = p_email_hash and created_at > now() - interval '15 minutes';
  if v_ip_count > 20 or v_email_count > 10 then
    return jsonb_build_object('status', 'rate_limited');
  end if;

  if v_user.id is null or v_user.encrypted_password is null or v_user.encrypted_password = ''
     or extensions.crypt(p_password, v_user.encrypted_password) <> v_user.encrypted_password
     or (v_user.banned_until is not null and v_user.banned_until > now()) then
    return jsonb_build_object('status', 'invalid_credentials');
  end if;
  if v_user.email_confirmed_at is null then
    return jsonb_build_object('status', 'email_not_confirmed');
  end if;

  select count(*), max(created_at) into v_user_count, v_last_sent
  from private.client_login_otp_challenges
  where user_id = v_user.id and created_at > now() - interval '15 minutes';
  if v_user_count >= 3 or (v_last_sent is not null and v_last_sent > now() - interval '60 seconds') then
    return jsonb_build_object('status', 'rate_limited');
  end if;

  delete from private.client_login_otp_challenges where user_id = v_user.id and consumed_at is null;
  delete from private.client_login_authorizations where user_id = v_user.id;
  delete from private.client_login_sessions where expires_at < now();

  insert into private.client_login_otp_challenges(user_id, otp_hash, otp_salt, ip_hash, expires_at)
  values (v_user.id, p_otp_hash, p_otp_salt, p_ip_hash, now() + interval '5 minutes')
  returning id into v_challenge_id;

  return jsonb_build_object('status', 'otp_required', 'challenge_id', v_challenge_id, 'email', v_user.email);
end;
$function$;

create or replace function public.client_login_otp_verify(p_challenge_id uuid, p_code text)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_challenge private.client_login_otp_challenges%rowtype;
begin
  if p_challenge_id is null or coalesce(p_code, '') !~ '^[0-9]{6}$' then
    return jsonb_build_object('status', 'invalid_code');
  end if;
  select * into v_challenge from private.client_login_otp_challenges
  where id = p_challenge_id for update;
  if v_challenge.id is null or v_challenge.consumed_at is not null then
    return jsonb_build_object('status', 'invalid_code');
  end if;
  if v_challenge.expires_at <= now() then
    update private.client_login_otp_challenges set consumed_at = now() where id = p_challenge_id;
    return jsonb_build_object('status', 'expired');
  end if;
  if v_challenge.attempts >= 5 then
    update private.client_login_otp_challenges set consumed_at = now() where id = p_challenge_id;
    return jsonb_build_object('status', 'attempts_exceeded');
  end if;
  update private.client_login_otp_challenges set attempts = attempts + 1 where id = p_challenge_id;
  if encode(extensions.digest(p_code || ':' || v_challenge.otp_salt, 'sha256'), 'hex') <> v_challenge.otp_hash then
    return jsonb_build_object('status', 'invalid_code');
  end if;
  update private.client_login_otp_challenges set consumed_at = now() where id = p_challenge_id;
  insert into private.client_login_authorizations(user_id, expires_at)
  values (v_challenge.user_id, now() + interval '2 minutes')
  on conflict (user_id) do update set expires_at = excluded.expires_at, created_at = now();
  return jsonb_build_object('status', 'verified');
end;
$function$;

create or replace function public.client_login_otp_cancel(p_challenge_id uuid)
returns void language sql security definer set search_path = ''
as $function$
  update private.client_login_otp_challenges set consumed_at = now()
  where id = p_challenge_id and consumed_at is null;
$function$;

create or replace function public.client_email_otp_access_token_hook(event jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_user_id uuid;
  v_session_id uuid;
  v_method text;
  v_claims jsonb;
begin
  v_user_id := (event->>'user_id')::uuid;
  v_session_id := (event->'claims'->>'session_id')::uuid;
  v_method := event->>'authentication_method';
  v_claims := event->'claims';

  if exists (select 1 from public.admins a where a.user_id = v_user_id) then
    return jsonb_build_object('claims', v_claims);
  end if;

  if v_method = 'password' then
    delete from private.client_login_authorizations
    where user_id = v_user_id and expires_at > now();
    if not found then
      return jsonb_build_object('error', jsonb_build_object(
        'http_code', 403, 'message', 'Email verification is required before signing in.'
      ));
    end if;
    insert into private.client_login_sessions(session_id, user_id, expires_at)
    values (v_session_id, v_user_id, now() + interval '30 days')
    on conflict (session_id) do update
      set user_id = excluded.user_id, expires_at = excluded.expires_at;
    return jsonb_build_object('claims', v_claims);
  end if;

  -- Email confirmation and password-recovery links are sent to the account mailbox.
  if v_method in ('email/signup', 'recovery') then
    insert into private.client_login_sessions(session_id, user_id, expires_at)
    values (v_session_id, v_user_id, now() + interval '30 days')
    on conflict (session_id) do update
      set user_id = excluded.user_id, expires_at = excluded.expires_at;
    return jsonb_build_object('claims', v_claims);
  end if;

  if v_method = 'token_refresh' and exists (
    select 1 from private.client_login_sessions s
    where s.session_id = v_session_id and s.user_id = v_user_id and s.expires_at > now()
  ) then
    return jsonb_build_object('claims', v_claims);
  end if;

  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403, 'message', 'A verified client login is required.'
  ));
end;
$function$;

revoke all on function public.client_login_otp_begin(text,text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.client_login_otp_verify(uuid,text) from public, anon, authenticated;
revoke all on function public.client_login_otp_cancel(uuid) from public, anon, authenticated;
grant execute on function public.client_login_otp_begin(text,text,text,text,text,text) to service_role;
grant execute on function public.client_login_otp_verify(uuid,text) to service_role;
grant execute on function public.client_login_otp_cancel(uuid) to service_role;

revoke all on function public.client_email_otp_access_token_hook(jsonb) from public, anon, authenticated, service_role;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.client_email_otp_access_token_hook(jsonb) to supabase_auth_admin;
