# Setting up the Inket backend on Supabase

You do these steps once. Do not share your database password or the `service_role` key with anyone, including Claude.

1. **Create the project.** Sign up at supabase.com, choose New project, name it `inket-tattoo`, set a database password and pick the region closest to your clients.
2. **Create the tables.** Open SQL Editor, paste the whole of `schema.sql` and press Run. It should finish with "Success".
3. **Set up sign-in.** Under Authentication, check that the Email provider is on. Under URL Configuration, set Site URL to the address where the site will live.
4. **Create your owner account.** Sign up once on the finished site with `inkettattooo@gmail.com`, then run this in the SQL Editor to make that account the studio owner:

   ```sql
   insert into public.admins (user_id) select id from auth.users where email = 'inkettattooo@gmail.com';
   ```
5. **Send Claude two values** from Project Settings > API: the Project URL and the `anon` public key. The anon key is designed to sit in the web page, and the rules in `schema.sql` are what protect your data. Never send the `service_role` key.

## What the rules enforce
- A client sees and changes only their own profile and bookings; the owner can read all bookings and set their status.
- New bookings always start as `pending` and must be for a future date. Clients can only cancel, not edit.
- One live booking per date and time slot, enforced by the database, so two people can't both get it.
- Visitors can see which times are taken, but not who took them.
- Reviews are readable by everyone; each client has one, and can edit or delete it.

## Emails, confirmation and password reset (do before launch)
Supabase's built-in email sender allows only a handful of emails per hour, so real clients would be blocked. Use the studio Gmail account to send them instead. Gmail allows roughly 500 emails a day, which is plenty.

1. **Get a Gmail app password.** Sign in to the studio Google account, open Security, turn on 2-Step Verification, then search "App passwords" and create one called `Supabase`. Google shows a 16-character password once. Never paste it into a chat or the repo.
2. **Add it to Supabase.** In Authentication, find the SMTP settings (under Emails or Settings) and switch on custom SMTP:
   - Sender email: `inkettattooo@gmail.com`; sender name: `Inket Tattoo Studio`
   - Host: `smtp.gmail.com`; port: `465`
   - Username: `inkettattooo@gmail.com`; password: the 16-character app password
3. **Turn on confirmation.** In Authentication, Sign In / Providers, Email: switch on "Confirm email" and save.
4. **Allow the site's address.** In Authentication, URL Configuration, set Site URL to your live address and add the same address under Redirect URLs. Without this, confirmation and reset links will not bring clients back to the site.
5. **Test it.** Create a throwaway account with another email address. You should get a confirmation email. Then test "Forgot password?" and "Delete my account & data".

## Database patches
Fresh installs: `schema.sql` already includes everything. If you ran an older `schema.sql`, also run `patch-1.sql`, `patch-2.sql` (client account deletion) and `patch-3.sql` (owner photos and site details) once each, in that order.
