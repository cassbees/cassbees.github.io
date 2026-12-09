-- Bee portal backend for cassbees.com, for the shared Supabase project "shared-tooling"
-- (cjwybuhogxyayjnuxpem). Ledger name: cassbees_portal.
--
-- STATUS: APPLIED to shared-tooling on 2026-12-09 (UTC) with `supabase db push`, as migration
-- version 20261209024440, name cassbees_portal. Every statement below is as it was applied; only this status
-- note changed. Change the database with a new file beside this one, never by editing this one.
--
-- The project is shared with other apps, so:
--   * Every name here is cb_ (tables, functions, triggers, policies, index). Nothing outside cb_ is
--     created, altered or dropped, and no Auth setting is touched.
--   * Every cb_ table has row-level security on from the start. This repo and the publishable key are
--     public, so the policies below are the only thing standing between the internet and the rows.
--   * Sign-in is shared: one auth.users list serves every app in the project, and sign-ups are a
--     setting the other apps own. So being signed in is NOT enough here. An account sees bee records
--     only when it has a row in cb_members, and that row is added by hand (see the end of this file).
--
-- Shape: a hive (a name, a spot on the map, a status) and dated notes under it.
--
-- "Last checked" is not a column. It is the newest note on the hive that is marked `checked`.
-- The portal's one-tap "Checked today" writes such a note with no words in it. So every check is a
-- row with its date, the list of checks is the history, and the date cannot disagree with the notes.
--
-- Hive positions are private. They live only in these tables, behind the policies below, and no
-- real position belongs in this repo (the try-it examples in store.js sit in a public park).
--
-- Safe to run twice: every statement creates only what is missing or replaces its own cb_ object.

SET lock_timeout = '3s';

-- ---------------------------------------------------------------- who is on the portal
CREATE TABLE IF NOT EXISTS public.cb_members (
  user_id  uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  name     text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  added_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.cb_members ENABLE ROW LEVEL SECURITY;

-- The signed-in account's name on this site ('Cassie'), or null for everyone else.
-- SECURITY DEFINER so the policies can ask it without cb_members having to be readable first.
CREATE OR REPLACE FUNCTION public.cb_me() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT name FROM public.cb_members WHERE user_id = (SELECT auth.uid()) $$;
REVOKE ALL ON FUNCTION public.cb_me() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cb_me() TO authenticated;

-- ---------------------------------------------------------------- hives
CREATE TABLE IF NOT EXISTS public.cb_hives (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  lat        double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),     -- where it is on the map
  lng        double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  status     text NOT NULL DEFAULT 'active'
             CHECK (status IN ('active', 'weak', 'queenless', 'lost', 'retired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  added_by   text                        -- the member's name, set by the trigger, not the browser
);
ALTER TABLE public.cb_hives ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------- notes on a hive
CREATE TABLE IF NOT EXISTS public.cb_hive_notes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hive_id    uuid NOT NULL REFERENCES public.cb_hives (id) ON DELETE CASCADE,
  noted_on   date NOT NULL DEFAULT current_date,
  checked    boolean NOT NULL DEFAULT true,   -- true = she looked at the hive that day
  body       text NOT NULL DEFAULT '' CHECK (length(body) <= 8000),  -- empty for a bare "checked"
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  added_by   text
);
ALTER TABLE public.cb_hive_notes ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS cb_hive_notes_hive_day
  ON public.cb_hive_notes (hive_id, noted_on DESC);

-- The database, not the browser, says who added a row and when it last changed.
CREATE OR REPLACE FUNCTION public.cb_stamp() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  IF TG_OP = 'UPDATE' THEN
    NEW.id := OLD.id;
    NEW.created_at := OLD.created_at;
    NEW.added_by := OLD.added_by;
  ELSE
    NEW.created_at := now();
    NEW.added_by := public.cb_me();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.cb_stamp() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER cb_hives_stamp
  BEFORE INSERT OR UPDATE ON public.cb_hives
  FOR EACH ROW EXECUTE FUNCTION public.cb_stamp();
CREATE OR REPLACE TRIGGER cb_hive_notes_stamp
  BEFORE INSERT OR UPDATE ON public.cb_hive_notes
  FOR EACH ROW EXECUTE FUNCTION public.cb_stamp();

-- ---------------------------------------------------------------- who may do what
-- Signed-out visitors get nothing at all. Signed-in accounts get the tables, and the policies
-- then let only cb_members through. Nobody deletes from the browser yet: a hive that is gone is
-- marked lost or retired, and a row made by mistake is removed by hand in the dashboard.
REVOKE ALL ON public.cb_members, public.cb_hives, public.cb_hive_notes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.cb_members TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.cb_hives, public.cb_hive_notes TO authenticated;

DROP POLICY IF EXISTS cb_members_read ON public.cb_members;
CREATE POLICY cb_members_read ON public.cb_members
  FOR SELECT TO authenticated USING ((SELECT public.cb_me()) IS NOT NULL);

DROP POLICY IF EXISTS cb_hives_read ON public.cb_hives;
CREATE POLICY cb_hives_read ON public.cb_hives
  FOR SELECT TO authenticated USING ((SELECT public.cb_me()) IS NOT NULL);
DROP POLICY IF EXISTS cb_hives_add ON public.cb_hives;
CREATE POLICY cb_hives_add ON public.cb_hives
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.cb_me()) IS NOT NULL);
DROP POLICY IF EXISTS cb_hives_change ON public.cb_hives;
CREATE POLICY cb_hives_change ON public.cb_hives
  FOR UPDATE TO authenticated
  USING ((SELECT public.cb_me()) IS NOT NULL) WITH CHECK ((SELECT public.cb_me()) IS NOT NULL);

DROP POLICY IF EXISTS cb_hive_notes_read ON public.cb_hive_notes;
CREATE POLICY cb_hive_notes_read ON public.cb_hive_notes
  FOR SELECT TO authenticated USING ((SELECT public.cb_me()) IS NOT NULL);
DROP POLICY IF EXISTS cb_hive_notes_add ON public.cb_hive_notes;
CREATE POLICY cb_hive_notes_add ON public.cb_hive_notes
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.cb_me()) IS NOT NULL);
DROP POLICY IF EXISTS cb_hive_notes_change ON public.cb_hive_notes;
CREATE POLICY cb_hive_notes_change ON public.cb_hive_notes
  FOR UPDATE TO authenticated
  USING ((SELECT public.cb_me()) IS NOT NULL) WITH CHECK ((SELECT public.cb_me()) IS NOT NULL);

NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------- by hand, afterwards
-- The portal has no sign-up form. Each account is made in the Supabase dashboard (Authentication,
-- Users, Add user) or already exists from another app in the project. Then one row each puts it on
-- the portal. Run this in the SQL editor with the real sign-in emails; do not commit them here.
--
--   INSERT INTO public.cb_members (user_id, name)
--   SELECT id, 'Cassie' FROM auth.users WHERE email = '<the email Cassie signs in with>';
--
-- To take an account off the portal again:
--   DELETE FROM public.cb_members WHERE name = '<name>';
--
-- To read the records later, for example every hive with the day it was last checked:
--   SELECT h.name, h.status, max(n.noted_on) FILTER (WHERE n.checked) AS last_checked
--   FROM public.cb_hives h LEFT JOIN public.cb_hive_notes n ON n.hive_id = h.id
--   GROUP BY h.id ORDER BY last_checked NULLS FIRST;
