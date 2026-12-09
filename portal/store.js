// Who is signed in, and where the bee records are kept. The only file that talks to storage.
// Two stores with the same calls, each returning a promise:
//   cloud: the shared Supabase project through window.cb.sb (cb_members, cb_hives, cb_inspections)
//   local: this browser only, for trying the tools with examples (add ?demo=1 to the address).
(function (root) {
  'use strict';

  var sb = root.cb && root.cb.sb;
  var demo = /[?&]demo=1(&|$)/.test(root.location.search);

  // Where a sign-in link brings her back to: this page, without any ?query or #hash.
  var HERE = root.location.origin + root.location.pathname;

  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function daysAgo(n) {
    var d = new Date();
    d.setDate(d.getDate() - n);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function newId() {
    if (root.crypto && root.crypto.randomUUID) return root.crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  // Newest inspection first; two on the same day keep the later-written one on top.
  function sortNotes(list) {
    return (list || []).slice().sort(function (a, b) {
      if (a.inspected_on !== b.inspected_on) return a.inspected_on < b.inspected_on ? 1 : -1;
      return (a.created_at || '') < (b.created_at || '') ? 1 : -1;
    });
  }
  function shape(hive) {
    hive.inspections = sortNotes(hive.cb_inspections || hive.inspections);
    delete hive.cb_inspections;
    return hive;
  }

  // ---------- local (try-it mode) ----------
  var KEY = 'cb_portal_demo_v1';
  var memory = null;

  function examples() {
    var a = newId(), b = newId(), c = newId();
    return [
      { id: a, name: 'Clover', location: 'Back fence, home yard', status: 'active', started_on: daysAgo(400), notes: 'Caught as a swarm from an oak in Buda.', created_at: new Date().toISOString(), added_by: 'Cassie', inspections: [
        { id: newId(), hive_id: a, inspected_on: daysAgo(3), queen_seen: true, eggs_seen: true, notes: 'Calm. Two frames of capped honey, good brood pattern.', added_by: 'Cassie', created_at: new Date().toISOString() },
        { id: newId(), hive_id: a, inspected_on: daysAgo(24), queen_seen: false, eggs_seen: true, notes: 'Did not find her but fresh eggs. Added a super.', added_by: 'Cassie', created_at: new Date().toISOString() }
      ] },
      { id: b, name: 'Juniper', location: 'Lease site, Wimberley', status: 'weak', started_on: daysAgo(90), notes: '', created_at: new Date().toISOString(), added_by: 'Cassie', inspections: [
        { id: newId(), hive_id: b, inspected_on: daysAgo(10), queen_seen: null, eggs_seen: false, notes: 'Small cluster, feeding 1:1 syrup. Check again next week.', added_by: 'Cassie', created_at: new Date().toISOString() }
      ] },
      { id: c, name: 'Marigold', location: 'Home yard', status: 'active', started_on: null, notes: '', created_at: new Date().toISOString(), added_by: 'Cassie', inspections: [] }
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
    signOut: function () { return Promise.resolve(); },
    setPassword: function () { return Promise.resolve(); },
    onAuthChange: function () {},
    hives: function () { return Promise.resolve(copy(read().hives).map(shape)); },
    addHive: function (hive) {
      var row = Object.assign({ id: newId(), created_at: new Date().toISOString(), added_by: 'Cassie', inspections: [] }, hive);
      read().hives.push(row);
      write();
      return Promise.resolve(copy(row));
    },
    setHiveStatus: function (id, status) {
      read().hives.forEach(function (x) { if (x.id === id) x.status = status; });
      write();
      return Promise.resolve();
    },
    addInspection: function (note) {
      var row = Object.assign({ id: newId(), created_at: new Date().toISOString(), added_by: 'Cassie' }, note);
      read().hives.forEach(function (x) { if (x.id === note.hive_id) x.inspections.push(row); });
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
        .select('id, name, location, status, started_on, notes, created_at, added_by, cb_inspections (id, hive_id, inspected_on, queen_seen, eggs_seen, notes, added_by, created_at)')
        .order('name'));
      return rows.map(shape);
    },

    addHive: async function (hive) {
      needsClient();
      return check(await sb.from('cb_hives').insert(hive).select().single());
    },

    setHiveStatus: async function (id, status) {
      needsClient();
      check(await sb.from('cb_hives').update({ status: status }).eq('id', id).select('id').single());
    },

    addInspection: async function (note) {
      needsClient();
      return check(await sb.from('cb_inspections').insert(note).select().single());
    }
  };

  root.cb = root.cb || {};
  root.cb.store = demo ? local : cloud;
  root.cb.today = today;
})(window);
