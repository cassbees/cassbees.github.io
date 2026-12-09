// The portal's one Supabase client.
//
// cassbees.com shares the "shared-tooling" Supabase project with other apps, so
// everything this site owns there is named with the cb_ prefix and fenced by its
// own row-level security (see db/cassbees_portal.sql).
//
// This repo is public and so is this file. The key below is the project's
// PUBLISHABLE key: it is meant to be shipped to browsers and grants nothing by
// itself. Never put a secret or service-role key anywhere in this repo.
(function () {
  'use strict';

  var SUPABASE_URL = 'https://cjwybuhogxyayjnuxpem.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_mY04D4GZBph7ss23Hh_FNg_t34i1uZr';

  var sb = null;
  if (window.supabase && window.supabase.createClient) {
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: {
        persistSession: true,      // stay signed in across reloads and visits
        autoRefreshToken: true,
        detectSessionInUrl: true,  // finish a sign-in link when one brings her back here
        storageKey: 'cb_portal_auth'
      }
    });
  }

  window.cb = { sb: sb };
})();
