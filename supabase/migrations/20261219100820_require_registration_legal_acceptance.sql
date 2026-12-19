-- Mandatory, versioned legal acceptance for new client registrations.
alter table private.pending_registrations add column if not exists privacy_policy_version text, add column if not exists terms_version text, add column if not exists policies_accepted_at timestamptz;
create table if not exists private.registration_consents (
 id uuid primary key default gen_random_uuid(), registration_challenge_id uuid not null unique,
 user_id uuid references auth.users(id) on delete set null, email text not null,
 privacy_policy_version text not null, terms_version text not null, accepted_at timestamptz not null,
 recorded_at timestamptz not null default now(),
 constraint registration_consents_privacy_version_check check (privacy_policy_version <> ''),
 constraint registration_consents_terms_version_check check (terms_version <> '')
);
alter table private.registration_consents enable row level security;
revoke all on table private.registration_consents from public, anon, authenticated, service_role;
revoke execute on function public.registration_begin(text,text,text,text,text,text,text) from public, anon, authenticated, service_role;
drop function public.registration_begin(text,text,text,text,text,text,text);
create or replace function public.registration_begin(
 p_email text,p_password_ciphertext text,p_password_iv text,p_otp_hash text,p_otp_salt text,p_ip_hash text,p_email_hash text,
 p_privacy_policy_version text,p_terms_version text
) returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare v_email text:=lower(btrim(coalesce(p_email,''))); v_email_count integer; v_ip_count integer; v_id uuid; v_delivery_id uuid;
begin
 if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$' or length(v_email)>80
 or coalesce(length(p_password_ciphertext),0)<16 or coalesce(length(p_password_iv),0)<12
 or coalesce(p_otp_hash,'') !~ '^[0-9a-f]{64}$' or coalesce(p_otp_salt,'') !~ '^[0-9a-f]{32}$'
 or coalesce(p_ip_hash,'') !~ '^[0-9a-f]{64}$' or coalesce(p_email_hash,'') !~ '^[0-9a-f]{64}$'
 or p_privacy_policy_version is distinct from '2026-12-19' or p_terms_version is distinct from '2026-12-19'
 then return jsonb_build_object('status','invalid_input'); end if;
 perform pg_advisory_xact_lock(hashtextextended(v_email,0));
 if exists(select 1 from auth.users u where lower(u.email)=v_email) then return jsonb_build_object('status','email_exists'); end if;
 delete from private.pending_registrations where expires_at<now()-interval '24 hours';
 delete from private.registration_attempts where created_at<now()-interval '24 hours';
 insert into private.registration_attempts(email_hash,ip_hash,purpose) values(p_email_hash,p_ip_hash,'registration');
 select count(*) filter(where email_hash=p_email_hash),count(*) filter(where ip_hash=p_ip_hash) into v_email_count,v_ip_count
 from private.registration_attempts where purpose='registration' and created_at>now()-interval '15 minutes';
 if v_email_count>5 or v_ip_count>20 then return jsonb_build_object('status','rate_limited'); end if;
 if exists(select 1 from private.pending_registrations where email_normalized=v_email and last_sent_at>now()-interval '60 seconds')
 then return jsonb_build_object('status','rate_limited'); end if;
 insert into private.pending_registrations(email,password_ciphertext,password_iv,otp_hash,otp_salt,email_hash,ip_hash,attempts,expires_at,created_at,updated_at,last_sent_at,verified_at,delivery_id,privacy_policy_version,terms_version,policies_accepted_at)
 values(v_email,p_password_ciphertext,p_password_iv,p_otp_hash,p_otp_salt,p_email_hash,p_ip_hash,0,now()+interval '5 minutes',now(),now(),now(),null,gen_random_uuid(),p_privacy_policy_version,p_terms_version,now())
 on conflict(email_normalized) do update set email=excluded.email,password_ciphertext=excluded.password_ciphertext,password_iv=excluded.password_iv,otp_hash=excluded.otp_hash,otp_salt=excluded.otp_salt,email_hash=excluded.email_hash,ip_hash=excluded.ip_hash,attempts=0,expires_at=excluded.expires_at,created_at=now(),updated_at=now(),last_sent_at=now(),verified_at=null,delivery_id=gen_random_uuid(),privacy_policy_version=excluded.privacy_policy_version,terms_version=excluded.terms_version,policies_accepted_at=now()
 returning id,delivery_id into v_id,v_delivery_id;
 return jsonb_build_object('status','otp_required','challenge_id',v_id,'delivery_id',v_delivery_id);
end;$function$;
revoke execute on function public.registration_begin(text,text,text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.registration_begin(text,text,text,text,text,text,text,text,text) to service_role;
create or replace function public.registration_finish(p_challenge_id uuid)
returns boolean language plpgsql security definer set search_path to ''
as $function$
declare v_pending private.pending_registrations%rowtype; v_user_id uuid;
begin
 select * into v_pending from private.pending_registrations where id=p_challenge_id and verified_at is not null for update;
 if not found or v_pending.privacy_policy_version is distinct from '2026-12-19' or v_pending.terms_version is distinct from '2026-12-19' or v_pending.policies_accepted_at is null then return false; end if;
 select u.id into v_user_id from auth.users u where lower(u.email)=lower(v_pending.email) and u.email_confirmed_at is not null limit 1;
 if v_user_id is null then return false; end if;
 insert into private.registration_consents(registration_challenge_id,user_id,email,privacy_policy_version,terms_version,accepted_at)
 values(v_pending.id,v_user_id,v_pending.email,v_pending.privacy_policy_version,v_pending.terms_version,v_pending.policies_accepted_at)
 on conflict(registration_challenge_id) do nothing;
 delete from private.pending_registrations where id=p_challenge_id and verified_at is not null;
 return found;
end;$function$;
revoke execute on function public.registration_finish(uuid) from public,anon,authenticated;
grant execute on function public.registration_finish(uuid) to service_role;
