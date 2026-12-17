-- Keep the OTP digest input identical to the Edge Function:
-- sha256(salt || ':' || code).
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
  if encode(extensions.digest(v_challenge.otp_salt || ':' || p_code, 'sha256'), 'hex') <> v_challenge.otp_hash then
    return jsonb_build_object('status', 'invalid_code');
  end if;
  update private.client_login_otp_challenges set consumed_at = now() where id = p_challenge_id;
  insert into private.client_login_authorizations(user_id, expires_at)
  values (v_challenge.user_id, now() + interval '2 minutes')
  on conflict (user_id) do update set expires_at = excluded.expires_at, created_at = now();
  return jsonb_build_object('status', 'verified');
end;
$function$;

revoke all on function public.client_login_otp_verify(uuid,text) from public, anon, authenticated;
grant execute on function public.client_login_otp_verify(uuid,text) to service_role;
