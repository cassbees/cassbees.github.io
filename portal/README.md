# Bee portal (`/portal/`)

A sign-in page for Cassie and the tools behind it. Plain HTML, CSS and JS like the rest of the site: no build step.

- `index.html` loads Supabase's browser client (one pinned file from jsDelivr), then the three scripts below.
- `cloud.js` makes the one Supabase client (`window.cb.sb`).
- `store.js` is the only file that talks to storage: who is signed in, and the hive records.
- `app.js` draws the screens: sign in, home, the hive map, the hives-to-check list, and one hive with its notes.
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

## The tools

The home screen is three pictures to press, each showing what is behind it, with only its name in words:

- **Hive map** shows a small drawn map with a pin for each hive, placed as the hives sit beside one another and coloured by status. The ground is a drawing, not a real map: nothing is fetched for it and no position leaves the page.
- **Hives to check** shows the three hives waiting longest as bars. The longer the bar, the longer since a check; a hive never checked is a full red bar.
- **Honey labels** shows her label as a strip of tape beside a jar, with the weight she last printed. The words and the lettering belong to the label page (`../labels/labels.js`); `miniLabel()` in `app.js` only copies them for the picture, so change both if the label's words change.

Behind them:

- **Hive map** (`#/map`). Every hive is a marker. Tap one for its card: last checked, a one-tap **Checked today**, its notes, and **Move**. **Add a hive** places a marker where she taps, or where the phone is, and asks for a name. **Find me** shows where she is.
- **Hives to check** (`#/hives`). Every hive, longest since checked first, never-checked before all, with the same one-tap button.
- **One hive** (`#/hives/<id>`). Its status, a quick note form, and its notes, newest first.

"Last checked" is not stored anywhere. It is the newest note on the hive that is marked as a check. **Checked today** writes such a note with no words, so every check is kept with its date and the two can never disagree. A note can also be saved without counting as a check (untick "I checked the hive that day"), for things written away from the hive.

### The map

The map is [Leaflet](https://leafletjs.com) 1.9.4 drawing [OpenStreetMap](https://www.openstreetmap.org/copyright)'s own tiles. Neither needs an account or a key. Leaflet is loaded from jsDelivr only when the map is first opened, and the browser checks both files against the hashes in `app.js`.

- OpenStreetMap's tile server is free and run on donations, with a [usage policy](https://operations.osmfoundation.org/policies/tiles/): light personal use like this is fine, the credit line on the map must stay, there is no promise of uptime, and no saving tiles in bulk. If the portal ever gets heavy use, switch `TILES` in `app.js` to a paid provider.
- It is a street map, not a satellite picture. Satellite tiles need a provider with its own terms and usually a key.
- The map needs a connection. It does not work offline.

### Hive positions are private

- A hive's position is stored only in `cb_hives`, behind the policies in the SQL file. Never put a real position in this repo: not in code, not in an example, not in a screenshot.
- The little map on the home screen draws the hives only in relation to each other, on made-up ground, so a screenshot of it does not say where they are. A screenshot of the real map does.
- The try-it examples sit in Zilker Park, a public park in Austin. With no hives the map opens on Austin to San Antonio, the area the public site already names.
- Opening the map asks OpenStreetMap's servers for the pictures of the area on screen, so they can see roughly where the map is looking. They are not sent the hives or their names.
- The phone's own location is asked for only when she presses **Find me** or **Use where I am**. It is used on the page and is saved only as the position of a hive she adds.

## Signing in

Three ways, all ending in the same account:

- **Continue with Google.** The project's own Google sign-in, shared with its other apps. A Google address that matches an account already made (and confirmed) signs in to that account, so a member stays a member.
- **Email and password.**
- **"Email me a sign-in link instead".** It never makes an account, and the page says the same thing whether or not the email has one.

There is no sign-up form: accounts are made by hand in the Supabase dashboard, then added to `cb_members` (the last lines of the SQL file show how).

Google is the one way a stranger can end up with an account: the project lets new Google addresses sign up, because its other apps need that. Such an account is not in `cb_members`, so it reads and saves nothing and sees "This account is not on the bee portal". Membership, not sign-in, is what protects the records.

Google and the sign-in link both send her back to this page, which works only for addresses on the project's redirect allow-list (Authentication, URL Configuration): `https://cassbees.com/**`, plus `http://localhost:<port>/**` for a local run. An address that is not on the list lands on the project's default site instead.

## Trying it without an account

Add `?demo=1` to the address: `/portal/?demo=1`. It opens signed in as an example, with example hives, and keeps anything added in that browser only. Nothing reaches the database.

## Running it locally

From the repo root: `python3 -m http.server 4173`, then open `http://localhost:4173/portal/`. Password sign-in works from any address. The sign-in link needs the address on the redirect allow-list.

## Changing the database

`db/cassbees_portal.sql` was applied to the shared project with the Supabase CLI, which records it in the project's migration list. The project's list also holds the other apps' migrations, so the push is done from a throwaway folder outside this repo:

1. In an empty folder: `supabase init`, then `supabase link --project-ref cjwybuhogxyayjnuxpem`.
2. `supabase migration fetch --linked` brings down the list as it stands.
3. `supabase migration new <name>`, and copy the new SQL file from `db/` into the file it makes.
4. `supabase db push --linked --dry-run` must list that one file and nothing else. Then push without `--dry-run`.

Only `cb_` objects, RLS on every new table, and never a repair of the project's migration history.

The member list is filled the same way, by a migration named `cassbees_portal_members`. Its SQL is deliberately not in this repo, because it names real sign-in emails. It only adds rows to `cb_members`, and it skips an email that has no account rather than making one.

## Adding a tool

Add a `cb_` table with its policies to a new SQL file in `db/`, its calls to both stores in `store.js`, a screen in `app.js`, and a tile on the home screen (`tile()` in `app.js`): a picture that shows what the tool holds, and its name.
