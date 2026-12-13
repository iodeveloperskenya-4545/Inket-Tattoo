# Inket Tattoo Studio

A static website (`index.html`) with a Supabase backend for sign-in, bookings, reviews and the studio dashboard.

- `index.html`: the whole site. The Supabase project URL and public key are at the top of its script. The public key is safe to publish.
- `DESIGN.md`: colours, type and components.
- `supabase/`: the database (`schema.sql`) and setup steps (`SETUP.md`).

## Publish on GitHub Pages
1. Commit `index.html` to the `main` branch (delete the old `inket-tattoo-studio.html`).
2. In the repo: Settings, Pages, Source "Deploy from a branch", branch `main`, folder `/ (root)`, Save.
3. After a minute the site is live at `https://iodeveloperskenya-4545.github.io/Inket-Tattoo/`.
4. In Supabase, Authentication, URL Configuration: set the Site URL to that address.
