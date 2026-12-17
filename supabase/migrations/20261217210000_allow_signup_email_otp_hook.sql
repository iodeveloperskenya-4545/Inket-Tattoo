-- Permit the signup email OTP flow to issue its confirmation session.
-- Supabase can label email signup-code verification as "otp"; only allow that
-- method immediately after the account email has been confirmed. This keeps
-- passwordless OTP sign-in from bypassing the separate client login challenge.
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

  -- Signup confirmation and password recovery are verified through the account mailbox.
  if v_method in ('email/signup', 'recovery') then
    insert into private.client_login_sessions(session_id, user_id, expires_at)
    values (v_session_id, v_user_id, now() + interval '30 days')
    on conflict (session_id) do update
      set user_id = excluded.user_id, expires_at = excluded.expires_at;
    return jsonb_build_object('claims', v_claims);
  end if;

  -- Supabase may report email-code signup verification as "otp".
  -- Accept it only immediately after the account email was confirmed, so ordinary
  -- passwordless OTP sign-ins cannot bypass the separate client login OTP challenge.
  if v_method = 'otp' and exists (
    select 1
    from auth.users u
    where u.id = v_user_id
      and u.email_confirmed_at is not null
      and u.email_confirmed_at >= now() - interval '2 minutes'
  ) then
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
