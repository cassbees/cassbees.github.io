# Bee portal (`/portal/`)

A sign-in page for Cassie and the tools behind it. Plain HTML, CSS and JS like the rest of the site: no build step.

- `index.html` loads Supabase's browser client (one pinned file from jsDelivr), then the three scripts below.
- `cloud.js` makes the one Supabase client (`window.cb.sb`).
- `store.js` is the only file that talks to storage: who is signed in, and the hive records.
- `app.js` draws the screens: sign in, home, hives, one hive with its inspection notes.
- `portal.css` is the look. It copies the site's colours and does not load `../styles.css`, so the public site's styles and the portal's cannot break each other.
- `db/cassbees_portal.sql` is the database side. Its first lines say whether it has been applied.

## This repo is public

Anyone can read every file here, and the page source of the live site.

- Only the Supabase project URL and its **publishable** key may appear in this repo. Never a secret key, a service-role key, a password, or a real person's sign-in email.
- Nothing is protected by the page. Every row is protected by row-level security in the database.

## The Supabase project is shared

The backend is the Supabase project `shared-tooling` (`cjwybuhogxyayjnuxpem`), which other apps use too.

- Everything this site owns there is named `cb_…`: tables, functions, triggers, policies.
- Every `cb_` table has row-level security on, with its own policies.
- Sign-in is shared. One list of accounts serves every app in the project, so an account made for another app can sign in here. It sees nothing: an account is on the portal only when it has a row in `cb_members`.
- Signing out here signs out of this browser only (`scope: 'local'`), so it does not sign anyone out of the other apps.
- Changing a password here changes it for that account on every app in the project.
- A sign-in link comes back to this site only because the call names it (`emailRedirectTo`). The address must also be on the project's redirect allow-list (Authentication, URL Configuration): `https://cassbees.com/**`.
- Leave the other apps' tables, functions and Auth settings alone.

## Signing in

Email and password, or "Email me a sign-in link instead". There is no sign-up form: accounts are made by hand in the Supabase dashboard, then added to `cb_members` (the last lines of the SQL file show how). The sign-in link never makes an account, and the page says the same thing whether or not the email has one.

## Trying it without an account

Add `?demo=1` to the address: `/portal/?demo=1`. It opens signed in as an example, with example hives, and keeps anything added in that browser only. Nothing reaches the database.

## Running it locally

From the repo root: `python3 -m http.server 4173`, then open `http://localhost:4173/portal/`. Password sign-in works from any address. The sign-in link needs the address on the redirect allow-list.

## Adding a tool

Add a `cb_` table with its policies to a new SQL file in `db/`, its calls to both stores in `store.js`, a screen in `app.js`, and a line in the tools list on the home screen.
