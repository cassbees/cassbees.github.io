// Who is signed in, and where the bee records are kept. The only file that talks to storage.
// Two stores with the same calls, each returning a promise:
//   cloud: the shared Supabase project through window.cb.sb (cb_members, cb_hives, cb_hive_notes)
//   local: this browser only, for trying the tools with examples (add ?demo=1 to the address).
//
// A hive is { id, name, lat, lng, status, notes: [...] } and a note is
// { id, hive_id, noted_on: 'YYYY-MM-DD', checked, body, added_by }, newest first.
// "Last checked" is not stored: it is the newest note with checked = true.
(function (root) {
  'use strict';

  var sb = root.cb && root.cb.sb;
  var demo = /[?&]demo=1(&|$)/.test(root.location.search);

  // Where a sign-in link brings her back to: this page, without any ?query or #hash.
  var HERE = root.location.origin + root.location.pathname;

  function ymd(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function today() { return ymd(new Date()); }
  function daysAgo(n) {
    var d = new Date();
    d.setDate(d.getDate() - n);
    return ymd(d);
  }
  function newId() {
    if (root.crypto && root.crypto.randomUUID) return root.crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  // Newest first; two on the same day keep the later-written one on top.
  function sortNotes(list) {
    return (list || []).slice().sort(function (a, b) {
      if (a.noted_on !== b.noted_on) return a.noted_on < b.noted_on ? 1 : -1;
      return (a.created_at || '') < (b.created_at || '') ? 1 : -1;
    });
  }
  function shape(hive) {
    hive.notes = sortNotes(hive.cb_hive_notes || hive.notes);
    delete hive.cb_hive_notes;
    return hive;
  }

  // ---------- local (try-it mode) ----------
  var KEY = 'cb_portal_demo_v2';
  var memory = null;

  // Made-up hives. They sit in Zilker Park, a public park in Austin, so that nothing in this
  // public file points at a real hive. Real positions live only in the database.
  function examples() {
    var now = new Date().toISOString();
    function hive(name, lat, lng, status, notes) {
      var id = newId();
      return { id: id, name: name, lat: lat, lng: lng, status: status, created_at: now, added_by: 'Cassie',
        notes: notes.map(function (n) { return { id: newId(), hive_id: id, noted_on: daysAgo(n[0]), checked: n[1], body: n[2], added_by: 'Cassie', created_at: now }; }) };
    }
    return [
      hive('Clover', 30.26690, -97.77290, 'active', [
        [3, true, 'Calm. Two frames of capped honey, good brood pattern.'],
        [24, true, 'Did not find the queen but fresh eggs. Added a super.']
      ]),
      hive('Juniper', 30.26915, -97.76850, 'weak', [
        [19, true, 'Small cluster. Feeding 1:1 syrup.'],
        [12, false, 'Ordered a new queen for this one.']
      ]),
      hive('Marigold', 30.26480, -97.77060, 'active', [
        [41, true, '']
      ]),
      hive('Thistle', 30.26760, -97.76600, 'active', [])
    ];
  }
  function read() {
    if (memory) return memory;
    try {
      var raw = root.localStorage.getItem(KEY);
      memory = raw ? JSON.parse(raw) : null;
    } catch (e) { memory = null; }
    if (!memory || !Array.isArray(memory.hives)) memory = { hives: examples() };
    return memory;
  }
  function write() {
    try { root.localStorage.setItem(KEY, JSON.stringify(memory)); } catch (e) { /* kept in memory for this visit */ }
  }
  function copy(value) { return JSON.parse(JSON.stringify(value)); }

  var local = {
    demo: true,
    start: function () { return Promise.resolve({ signedIn: true, email: '', name: 'Cassie', records: 'on' }); },
    signIn: function () { return Promise.resolve(); },
    sendLink: function () { return Promise.resolve(); },
    google: function () { return Promise.resolve(); },
    signOut: function () { return Promise.resolve(); },
    setPassword: function () { return Promise.resolve(); },
    onAuthChange: function () {},
    hives: function () { return Promise.resolve(copy(read().hives).map(shape)); },
    addHive: function (hive) {
      var row = Object.assign({ id: newId(), created_at: new Date().toISOString(), added_by: 'Cassie', notes: [] }, hive);
      read().hives.push(row);
      write();
      return Promise.resolve(copy(row));
    },
    changeHive: function (id, changes) {
      read().hives.forEach(function (x) { if (x.id === id) Object.assign(x, changes); });
      write();
      return Promise.resolve();
    },
    addNote: function (note) {
      var row = Object.assign({ id: newId(), created_at: new Date().toISOString(), added_by: 'Cassie' }, note);
      read().hives.forEach(function (x) { if (x.id === note.hive_id) x.notes.push(row); });
      write();
      return Promise.resolve(copy(row));
    }
  };

  // ---------- cloud ----------
  function check(res) {
    if (res.error) throw res.error;
    return res.data;
  }
  // The cb_ tables and cb_me() are not there until db/cassbees_portal.sql has been applied.
  function notThereYet(error) {
    return ['PGRST202', 'PGRST205', '42883', '42P01'].indexOf(error.code) !== -1;
  }
  function needsClient() {
    if (!sb) throw new Error('offline');
  }

  var cloud = {
    demo: false,

    // Who is here. `records` says whether the bee records are open to this account:
    //   'on'          signed in and listed in cb_members
    //   'not-member'  signed in, but this account is not on the portal
    //   'off'         the cb_ tables have not been set up yet
    start: async function () {
      needsClient();
      var session = check(await sb.auth.getSession()).session;
      if (!session) return { signedIn: false };
      var who = { signedIn: true, email: session.user.email || '', name: null, records: 'on' };
      var res = await sb.rpc('cb_me');
      if (res.error) {
        if (notThereYet(res.error)) { who.records = 'off'; return who; }
        if (res.status === 401) { await cloud.signOut(); return { signedIn: false }; }
        throw res.error;
      }
      who.name = res.data || null;
      if (!who.name) who.records = 'not-member';
      return who;
    },

    signIn: async function (email, password) {
      needsClient();
      check(await sb.auth.signInWithPassword({ email: email, password: password }));
    },

    // A sign-in link by email. It never makes an account (shouldCreateUser: false), and the
    // answer is the same whether or not the address has one, so it gives nothing away.
    sendLink: async function (email) {
      needsClient();
      var res = await sb.auth.signInWithOtp({ email: email, options: { shouldCreateUser: false, emailRedirectTo: HERE } });
      if (res.error && res.error.code !== 'otp_disabled' && !/signups not allowed/i.test(res.error.message || '')) throw res.error;
    },

    // Hands over to Google, which sends her back here signed in. A Google address that matches
    // an account already made for her signs in to that same account. Unlike the two ways above,
    // this one can make a new account for a Google address the project has never seen; such an
    // account is not in cb_members, so it can read and save nothing.
    google: async function () {
      needsClient();
      check(await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: HERE, queryParams: { prompt: 'select_account' } } }));
    },

    // This browser only. The account is shared with the project's other apps, and the default
    // ("global") would sign her out of every one of them on every device.
    signOut: async function () {
      if (!sb) return;
      await sb.auth.signOut({ scope: 'local' });
    },

    setPassword: async function (password) {
      needsClient();
      check(await sb.auth.updateUser({ password: password }));
    },

    // Tells the page when this browser signs in or out somewhere else (another tab, an expired session).
    onAuthChange: function (fn) {
      if (!sb) return;
      sb.auth.onAuthStateChange(function (event) {
        if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') root.setTimeout(function () { fn(event); }, 0);
      });
    },

    hives: async function () {
      needsClient();
      var rows = check(await sb.from('cb_hives')
        .select('id, name, lat, lng, status, created_at, added_by, cb_hive_notes (id, hive_id, noted_on, checked, body, added_by, created_at)')
        .order('name'));
      return rows.map(shape);
    },

    // { name, lat, lng, status }
    addHive: async function (hive) {
      needsClient();
      return check(await sb.from('cb_hives').insert(hive).select('id, name, lat, lng, status, created_at, added_by').single());
    },

    // Any of { name, lat, lng, status }
    changeHive: async function (id, changes) {
      needsClient();
      check(await sb.from('cb_hives').update(changes).eq('id', id).select('id').single());
    },

    // { hive_id, noted_on, checked, body }
    addNote: async function (note) {
      needsClient();
      return check(await sb.from('cb_hive_notes').insert(note).select('id, hive_id, noted_on, checked, body, added_by, created_at').single());
    }
  };

  root.cb = root.cb || {};
  root.cb.store = demo ? local : cloud;
  root.cb.today = today;
})(window);
