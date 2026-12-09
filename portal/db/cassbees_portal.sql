-- Bee portal backend for cassbees.com, for the shared Supabase project "shared-tooling"
-- (cjwybuhogxyayjnuxpem). Ledger name: cassbees_portal.
--
-- STATUS: PROPOSED. Not applied to any database yet.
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
-- Shape: a hive (a colony in a box, at a place, with a status) and dated inspection notes under it.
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
  location   text NOT NULL DEFAULT '' CHECK (length(location) <= 200),
  status     text NOT NULL DEFAULT 'active'
             CHECK (status IN ('active', 'weak', 'queenless', 'lost', 'retired')),
  started_on date,                       -- when the colony was installed or caught, if known
  notes      text NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  added_by   text                        -- the member's name, set by the trigger, not the browser
);
ALTER TABLE public.cb_hives ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------- inspection notes
CREATE TABLE IF NOT EXISTS public.cb_inspections (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hive_id      uuid NOT NULL REFERENCES public.cb_hives (id) ON DELETE CASCADE,
  inspected_on date NOT NULL DEFAULT current_date,
  queen_seen   boolean,                  -- null = did not check
  eggs_seen    boolean,                  -- null = did not check
  notes        text NOT NULL DEFAULT '' CHECK (length(notes) <= 8000),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  added_by     text
);
ALTER TABLE public.cb_inspections ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS cb_inspections_hive_day
  ON public.cb_inspections (hive_id, inspected_on DESC);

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
CREATE OR REPLACE TRIGGER cb_inspections_stamp
  BEFORE INSERT OR UPDATE ON public.cb_inspections
  FOR EACH ROW EXECUTE FUNCTION public.cb_stamp();

-- ---------------------------------------------------------------- who may do what
-- Signed-out visitors get nothing at all. Signed-in accounts get the tables, and the policies
-- then let only cb_members through. Nobody deletes from the browser yet: a hive that is gone is
-- marked lost or retired, and a row made by mistake is removed by hand in the dashboard.
REVOKE ALL ON public.cb_members, public.cb_hives, public.cb_inspections FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.cb_members TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.cb_hives, public.cb_inspections TO authenticated;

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

DROP POLICY IF EXISTS cb_inspections_read ON public.cb_inspections;
CREATE POLICY cb_inspections_read ON public.cb_inspections
  FOR SELECT TO authenticated USING ((SELECT public.cb_me()) IS NOT NULL);
DROP POLICY IF EXISTS cb_inspections_add ON public.cb_inspections;
CREATE POLICY cb_inspections_add ON public.cb_inspections
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.cb_me()) IS NOT NULL);
DROP POLICY IF EXISTS cb_inspections_change ON public.cb_inspections;
CREATE POLICY cb_inspections_change ON public.cb_inspections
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
