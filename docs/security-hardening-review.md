# Inket Tattoo security hardening — review notes

## Scope and safety
- Target repository: `iodeveloperskenya-4545/Inket-Tattoo`.
- Target Supabase project: `hjfuekljjgpzdpincioj`.
- This branch is preparation only. No production migration or Edge Function deployment is performed by this change.
- Preserve the existing Supabase backend, tables, booking flows, email notifications, images, and client records.

## Verified controls
- RLS is enabled on the inspected public tables.
- `profiles` SELECT is limited to the current user or studio admin.
- `bookings` SELECT is limited to the booking owner or studio admin.
- `booking_change_requests` SELECT is limited to the client or admin; the acceptance/decline RPCs check `auth.uid()` against the request's `client_id`.
- The tattoo design bucket is private and has ownership-based storage policies; its configured file size and MIME restrictions were present in the audit.
- Booking insert protections include a per-client/IP rate-limit trigger, active-booking limit, future-date checks, and required design-image validation.
- Registration and login OTP Edge Functions use database-backed rate-limit RPCs and short-lived OTP challenges. Their source now enforces a 16 KiB JSON body limit, requires JSON content type, and prefers Cloudflare's edge-provided client IP before proxy-header fallbacks for rate-limit keys.
- The booking email worker requires a dedicated secret header, compares that secret using a constant-time digest comparison, and caps each batch at ten queued messages.

## Confirmed issues to address
1. The booking UPDATE policy permits clients to update their own active booking when the resulting status is `cancelled`, but RLS does not constrain which other columns are changed in the same UPDATE. The migration adds a database trigger that makes client updates cancellation-only and rejects changes to all other booking fields.
2. `search_public_content` was a publicly executable SECURITY DEFINER function. The migration changes it to SECURITY INVOKER, grants read access only to the public search-document table, and adds a row policy exposing active public documents only.
3. `taken_slots` was executable by unauthenticated users. The migration limits it to authenticated callers; the client booking flow requires a signed-in, verified account.
4. Supabase Security Advisor reports leaked-password protection disabled. This is an Auth dashboard setting and is not changed by SQL. Enable it after checking current password compatibility and test registration/password reset.

## Privileged functions reviewed
- `is_admin()` reads the admin allowlist and is used by RLS policies.
- `accept_booking_change_request(uuid)` and `decline_booking_change_request(uuid)` verify the signed-in user owns the change request and the linked confirmed booking before acting.
- `delete_my_account()` derives the account ID from `auth.uid()` and blocks owner/admin account deletion.
- These remain SECURITY DEFINER where required for their controlled operations; their execute grants are narrowed to authenticated/service roles.

## Edge Function inventory and follow-up tests
The project currently has three deployed Edge Functions with `verify_jwt=false`:
- `client-registration`: intentionally pre-authentication; actions include begin, resend, verify, and password_reset. It uses database-backed registration limits and does not create a user until email verification.
- `client-login-otp`: intentionally pre-authentication; begin and verify actions use database-backed login challenge limits.
- `booking-email-worker`: background worker; it checks `BOOKING_EMAIL_WEBHOOK_SECRET` before accessing the outbox.

Before any production deployment, test:
- Reject malformed JSON, oversized bodies, unsupported methods/actions, and invalid field lengths.
- Verify registration/login throttles across repeated requests and challenge IDs, including attempts to spoof forwarding headers; confirm Cloudflare's client-IP header is the value supplied by the edge and that fallback proxy-hop handling is correct.
- Verify the email worker rejects missing/wrong secrets and handles valid secret requests without leaking outbox data.
- Ensure CORS is treated only as a browser control, never as authentication.
- Confirm service-role keys and worker secrets never appear in frontend bundles, responses, or logs.
- Verify email outbox data and private registration tables cannot be read by anon/authenticated roles.

## Required negative tests
Use two separate test client accounts A and B:
- A cannot read, update, or delete B's profile.
- A cannot read, update, cancel, or delete B's booking.
- A cannot change booking date, time, price/size, status to confirmed/declined, client_id, decline reason, confirmation message, or design_image_path.
- A can cancel only A's own pending/confirmed booking using the existing cancellation flow.
- A cannot read B's design object or create a signed URL for B's object.
- A cannot accept or decline B's booking change request.
- A cannot call admin-only gallery, settings, client-list, or booking operations.
- Unauthenticated users can read only intended public gallery/review/settings/search content and cannot access client or booking data.

## Deployment gate
Do not apply the SQL migration to production or deploy Edge Function changes until:
1. It has been applied to an isolated Supabase development branch/database.
2. Positive and negative tests above pass.
3. The existing client booking, cancellation, admin approval/decline/change-request, design upload, email, registration, and login flows are regression-tested.
4. The user explicitly approves production rollout.


## Remaining hardening before approval
- The three Edge Function source files have been brought into the repository from the currently deployed versions and updated, but have **not** been deployed. Keep the existing production function versions active until a staging test passes.
- The current Edge Function CORS configuration uses a wildcard origin. This is not an authorization bypass by itself because database RLS, rate limits, and the worker secret remain the actual controls; however, an explicit origin allowlist should be considered as additional browser-side abuse reduction after confirming all legitimate production/preview origins.
- Supabase Auth leaked-password protection remains a dashboard-level setting and is not enabled by this migration.
- The SQL migration has not been applied to any database yet. Its DDL and the client booking cancellation flow must be tested on an isolated Supabase development branch before production.
