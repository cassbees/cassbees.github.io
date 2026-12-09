// The portal's screens. Everything that is stored goes through window.cb.store (store.js).
(function (root) {
  'use strict';

  var doc = root.document;
  var store = root.cb.store;
  var mount = doc.getElementById('portal');

  var who = null;      // { signedIn, email, name, records }
  var hives = null;    // loaded once per visit, then kept up to date as she adds to it
  var firstDraw = true;

  var STATUS = {
    active: 'Active',
    weak: 'Weak',
    queenless: 'Queenless',
    lost: 'Lost',
    retired: 'Retired'
  };

  // The map: Leaflet drawing OpenStreetMap's tiles. Neither needs a key. Leaflet is loaded only
  // when the map is first opened, and the browser checks each file against the hash given here.
  var LEAFLET = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/';
  var LEAFLET_CSS = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=';
  var LEAFLET_JS = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';
  var TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  // With no hives yet the map opens on the area the public site already names: Austin to San Antonio.
  var START = { center: [29.85, -98.1], zoom: 8 };

  // ---------- small helpers ----------
  // Builds an element. Text always goes in as text, never as HTML, so a note can say anything.
  function h(tag, attrs) {
    var node = doc.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      var value = attrs[key];
      if (value === null || value === undefined || value === false) return;
      if (key === 'class') node.className = value;
      else if (key.slice(0, 2) === 'on') node.addEventListener(key.slice(2), value);
      else if (value === true) node.setAttribute(key, '');
      else node.setAttribute(key, value);
    });
    for (var i = 2; i < arguments.length; i++) add(node, arguments[i]);
    return node;
  }
  function add(node, kid) {
    if (kid === null || kid === undefined || kid === false) return;
    if (Array.isArray(kid)) kid.forEach(function (k) { add(node, k); });
    else node.appendChild(typeof kid === 'string' ? doc.createTextNode(kid) : kid);
  }
  function fill(node, kids) {
    node.replaceChildren.apply(node, [].concat(kids).filter(Boolean));
  }

  function parseDay(ymd) {
    var p = String(ymd).split('-');
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }
  function niceDay(ymd) {
    if (!ymd) return '';
    return parseDay(ymd).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function daysSince(ymd) {
    return Math.round((parseDay(root.cb.today()) - parseDay(ymd)) / 86400000);
  }
  function howLongAgo(ymd) {
    var days = daysSince(ymd);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 60) return days + ' days ago';
    return 'on ' + niceDay(ymd);
  }
  function greeting() {
    var hour = new Date().getHours();
    return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  }

  // The day a hive was last checked: its newest note marked checked. Null when it never was.
  function lastChecked(hive) {
    var day = null;
    hive.notes.forEach(function (note) {
      if (note.checked && (!day || note.noted_on > day)) day = note.noted_on;
    });
    return day;
  }
  function checkedWords(hive) {
    var day = lastChecked(hive);
    return day ? 'Last checked ' + howLongAgo(day) : 'Never checked';
  }
  function needsChecking(hive) {
    return hive.status !== 'lost' && hive.status !== 'retired';
  }
  function sortNotes(hive) {
    hive.notes.sort(function (a, b) {
      if (a.noted_on !== b.noted_on) return a.noted_on < b.noted_on ? 1 : -1;
      return (a.created_at || '') < (b.created_at || '') ? 1 : -1;
    });
  }
  function hiveById(id) {
    return (hives || []).filter(function (x) { return x.id === id; })[0] || null;
  }

  // What went wrong, in words she can act on.
  function reason(error) {
    var text = (error && error.message) || String(error);
    if (text === 'offline' || /failed to fetch|networkerror|load failed/i.test(text)) {
      return 'Could not reach the server. Check your connection and try again.';
    }
    if (/invalid login credentials/i.test(text)) return 'That email and password do not match an account.';
    if (/email not confirmed/i.test(text)) return 'This account has not been confirmed yet. Use the sign-in link instead.';
    if (error && error.status === 429) return 'Too many tries. Wait a minute and try again.';
    if (error && error.code === '42501') return 'This account is not allowed to save here.';
    if (/should be different from the old password/i.test(text)) return 'That is already your password.';
    return text;
  }

  // A short message at the bottom of the screen, for a press that has no form to answer under.
  var toastTimer = null;
  function toast(text, bad) {
    var node = doc.getElementById('portal-toast');
    if (!node) {
      node = h('div', { id: 'portal-toast', class: 'toast', role: 'status' });
      doc.body.appendChild(node);
    }
    node.textContent = text;
    node.className = 'toast is-up' + (bad ? ' is-bad' : '');
    root.clearTimeout(toastTimer);
    toastTimer = root.setTimeout(function () { node.className = 'toast'; }, bad ? 6000 : 2500);
  }

  // Runs a form's save: one press at a time, with the reason shown under the form if it fails.
  function submitter(form, work) {
    var note = form.querySelector('.form-note');
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var button = form.querySelector('button[type=submit]');
      if (button.disabled) return;
      button.disabled = true;
      say(note, '', '');
      Promise.resolve().then(work).then(function (message) {
        if (message) say(note, message, 'good');
      }, function (error) {
        say(note, reason(error), 'bad');
      }).then(function () { button.disabled = false; });
    });
  }
  function say(note, text, kind) {
    if (!note) return;
    note.textContent = text;
    note.className = 'form-note' + (kind ? ' is-' + kind : '');
    if (kind === 'bad') note.setAttribute('role', 'alert'); else note.removeAttribute('role');
  }
  function field(label, control, hint) {
    return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control,
      hint ? h('span', { class: 'field-hint' }, hint) : null);
  }

  // `layout` is 'map' for the one screen that fills the phone and does not scroll as a page.
  function show(view, layout) {
    closeMap();
    mount.classList.toggle('is-map', layout === 'map');
    fill(mount, view);
    if (!firstDraw) {
      var heading = mount.querySelector('h1');
      if (heading) { heading.setAttribute('tabindex', '-1'); heading.focus({ preventScroll: true }); }
      root.scrollTo(0, 0);
    }
    firstDraw = false;
  }

  // ---------- signed out ----------
  function signInScreen(message) {
    var email = h('input', { type: 'email', name: 'email', autocomplete: 'username', inputmode: 'email', autocapitalize: 'none', spellcheck: 'false', required: true });
    var password = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
    var form = h('form', { class: 'card stack', novalidate: true },
      field('Email', email),
      field('Password', password),
      h('button', { type: 'submit', class: 'btn btn-primary' }, 'Sign in'),
      h('p', { class: 'form-note' })
    );
    var note = form.querySelector('.form-note');
    if (message) say(note, message, 'bad');

    submitter(form, function () {
      if (!email.value.trim() || !password.value) throw new Error('Enter your email and password.');
      return store.signIn(email.value.trim(), password.value).then(boot);
    });

    var linkButton = h('button', { type: 'button', class: 'btn btn-quiet', onclick: function () {
      if (!email.value.trim() || !email.checkValidity()) {
        say(note, 'Type your email above first, then press this again.', 'bad');
        email.focus();
        return;
      }
      linkButton.disabled = true;
      say(note, '', '');
      store.sendLink(email.value.trim()).then(function () {
        say(note, 'If that email has an account here, a sign-in link is on its way. Open it on this device.', 'good');
      }, function (error) {
        say(note, reason(error), 'bad');
      }).then(function () { linkButton.disabled = false; });
    } }, 'Email me a sign-in link instead');

    var googleNote = h('p', { class: 'form-note' });
    var googleButton = h('button', { type: 'button', class: 'btn btn-google', onclick: function () {
      googleButton.disabled = true;
      say(googleNote, '', '');
      // On success the browser leaves for Google, so there is nothing to do here but wait.
      store.google().catch(function (error) {
        say(googleNote, reason(error), 'bad');
        googleButton.disabled = false;
      });
    } }, h('img', { src: 'google-g.svg', alt: '', width: '18', height: '18' }), 'Continue with Google');

    return h('div', { class: 'signin' },
      h('img', { class: 'signin-bee', src: '../bee.svg', alt: '', width: '72', height: '72' }),
      h('h1', {}, 'Bee portal'),
      h('p', { class: 'lede' }, 'Sign in to keep your hive records.'),
      h('div', { class: 'signin-google' }, googleButton, googleNote),
      h('p', { class: 'or' }, 'or'),
      form,
      linkButton,
      h('p', { class: 'fineprint' }, h('a', { href: '../' }, 'Back to cassbees.com'))
    );
  }

  // ---------- signed in ----------
  function topBar() {
    return h('header', { class: 'bar' },
      h('a', { class: 'bar-home', href: '#/' }, h('img', { src: '../bee.svg', alt: '', width: '28', height: '28' }), 'Bee portal'),
      store.demo
        ? h('a', { class: 'btn btn-small', href: './' }, 'Leave try-it mode')
        : h('button', { type: 'button', class: 'btn btn-small', onclick: signOut }, 'Sign out')
    );
  }
  function demoBanner() {
    return store.demo ? h('p', { class: 'banner' }, 'Try-it mode. These are examples, and anything you add stays in this browser only.') : null;
  }
  function signOut() {
    store.signOut().then(function () {
      who = null;
      hives = null;
      mapView = null;
      try { root.history.replaceState(null, '', root.location.pathname + root.location.search); } catch (e) { /* still signs out */ }
      boot();
    });
  }

  function tool(href, title, text, off) {
    if (off) return h('li', { class: 'tool is-off' }, h('span', { class: 'tool-title' }, title), h('span', { class: 'tool-text' }, off));
    return h('li', { class: 'tool' }, h('a', { href: href }, h('span', { class: 'tool-title' }, title), h('span', { class: 'tool-text' }, text)));
  }

  function homeScreen() {
    if (who.records === 'not-member') {
      return [topBar(), h('div', { class: 'page' },
        h('h1', {}, 'This account is not on the bee portal'),
        h('p', { class: 'lede' }, 'You are signed in as ' + who.email + ', but that account has not been added here. Ask whoever looks after the site to add it, or sign out and use a different account.'),
        h('button', { type: 'button', class: 'btn btn-primary', onclick: signOut }, 'Sign out')
      )];
    }
    var name = who.name || '';
    var off = who.records === 'off' ? 'Hive records are not switched on yet.' : null;
    return [topBar(), demoBanner(), h('div', { class: 'page' },
      h('h1', {}, greeting() + (name ? ', ' + name : '') + '.'),
      h('p', { class: 'lede' }, 'Your tools:'),
      h('ul', { class: 'tools' },
        tool('#/map', 'Hive map', 'See every hive on a map. Add one where you are standing, or move one.', off),
        tool('#/hives', 'Hives to check', 'Every hive with its notes, longest since checked first.', off),
        tool('../labels/', 'Honey label printer', 'Print jar labels on the label printer.')
      ),
      store.demo ? null : accountCard()
    )];
  }

  function accountCard() {
    var password = h('input', { type: 'password', name: 'new-password', autocomplete: 'new-password', minlength: '8', required: true });
    var form = h('form', { class: 'stack', novalidate: true },
      field('New password', password, 'At least 8 characters. It changes anywhere else you use this account too.'),
      h('button', { type: 'submit', class: 'btn' }, 'Save password'),
      h('p', { class: 'form-note' })
    );
    submitter(form, function () {
      if (password.value.length < 8) throw new Error('Use at least 8 characters.');
      return store.setPassword(password.value).then(function () {
        password.value = '';
        return 'Password saved.';
      });
    });
    return h('section', { class: 'account' },
      h('p', { class: 'fineprint' }, 'Signed in as ' + who.email),
      h('details', {}, h('summary', {}, 'Set or change your password'), form)
    );
  }

  // ---------- pieces the hive screens share ----------
  function statusPill(status) {
    return h('span', { class: 'pill pill-' + status }, STATUS[status] || status);
  }

  // One tap: writes a note dated today, marked checked, with no words. `after` redraws.
  function checkButton(hive, after, small) {
    var done = lastChecked(hive) === root.cb.today();
    var button = h('button', {
      type: 'button',
      class: 'btn' + (small ? ' btn-small' : '') + (done ? ' is-done' : ' btn-primary'),
      disabled: done
    }, done ? 'Checked today ✓' : 'Checked today');
    button.addEventListener('click', function () {
      button.disabled = true;
      store.addNote({ hive_id: hive.id, noted_on: root.cb.today(), checked: true, body: '' }).then(function (row) {
        hive.notes.push(row);
        sortNotes(hive);
        toast(hive.name + ' marked as checked today.');
        after();
      }, function (error) {
        button.disabled = false;
        toast(reason(error), true);
      });
    });
    return button;
  }

  // ---------- hives to check ----------
  function listScreen() {
    // Longest since checked first, never-checked before all, and hives that are gone at the end.
    var sorted = hives.slice().sort(function (a, b) {
      if (needsChecking(a) !== needsChecking(b)) return needsChecking(a) ? -1 : 1;
      var da = lastChecked(a) || '', db = lastChecked(b) || '';
      if (da !== db) return da < db ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return [topBar(), demoBanner(), h('div', { class: 'page' },
      h('p', { class: 'crumb' }, h('a', { href: '#/' }, '‹ Home')),
      h('h1', {}, 'Hives to check'),
      sorted.length
        ? [h('p', { class: 'lede' }, 'Longest since checked first.'),
           h('ul', { class: 'hives' }, sorted.map(function (hive) {
             var day = lastChecked(hive);
             return h('li', { class: 'hive-row' },
               h('a', { class: 'hive', href: '#/hives/' + hive.id },
                 h('span', { class: 'hive-name' }, hive.name),
                 h('span', { class: 'hive-last' },
                   hive.status === 'active' ? null : [statusPill(hive.status), ' '],
                   day ? 'Checked ' + howLongAgo(day) : 'Never checked')
               ),
               needsChecking(hive) ? checkButton(hive, route, true) : null
             );
           }))]
        : h('p', { class: 'lede' }, 'No hives yet. Add your first one on the map.'),
      h('p', { class: 'after' }, h('a', { class: 'btn', href: '#/map' }, hives.length ? 'Open the hive map' : 'Add a hive on the map'))
    )];
  }

  // ---------- one hive ----------
  function hiveScreen(hive) {
    var status = h('select', { id: 'hive-status', name: 'status' });
    Object.keys(STATUS).forEach(function (key) {
      status.appendChild(h('option', { value: key, selected: key === hive.status }, STATUS[key]));
    });
    status.addEventListener('change', function () {
      var chosen = status.value;
      status.disabled = true;
      store.changeHive(hive.id, { status: chosen }).then(function () {
        hive.status = chosen;
        toast('Status saved.');
      }, function (error) {
        status.value = hive.status;
        toast(reason(error), true);
      }).then(function () { status.disabled = false; });
    });

    var body = h('textarea', { name: 'body', rows: '3', maxlength: '8000', placeholder: 'What you saw, what you did, what to do next time.' });
    var day = h('input', { type: 'date', name: 'noted_on', value: root.cb.today(), max: root.cb.today(), required: true });
    var checked = h('input', { type: 'checkbox', name: 'checked', checked: true });
    var form = h('form', { class: 'card stack', novalidate: true },
      h('h2', {}, 'Add a note'),
      h('label', { class: 'field' }, h('span', { class: 'field-label sr-only' }, 'Note'), body),
      field('Date', day),
      h('label', { class: 'tick' }, checked, h('span', {}, 'I checked the hive that day')),
      h('button', { type: 'submit', class: 'btn btn-primary' }, 'Save note'),
      h('p', { class: 'form-note' })
    );
    submitter(form, function () {
      if (!day.value) throw new Error('Pick the date.');
      if (!body.value.trim() && !checked.checked) throw new Error('Write a note first.');
      return store.addNote({
        hive_id: hive.id,
        noted_on: day.value,
        checked: checked.checked,
        body: body.value.trim()
      }).then(function (row) {
        hive.notes.push(row);
        sortNotes(hive);
        toast('Note saved.');
        route();
      });
    });

    return [topBar(), demoBanner(), h('div', { class: 'page' },
      h('p', { class: 'crumb' }, h('a', { href: '#/hives' }, '‹ Hives to check')),
      h('h1', {}, hive.name),
      h('p', { class: 'checked-line' }, checkedWords(hive)),
      needsChecking(hive) ? checkButton(hive, route) : null,
      h('dl', { class: 'facts' },
        h('dt', {}, h('label', { for: 'hive-status' }, 'Status')),
        h('dd', {}, status),
        h('dt', {}, 'Where'),
        h('dd', {}, h('a', { href: '#/map/' + hive.id }, 'Show on the map'))
      ),
      form,
      h('h2', {}, 'Notes'),
      hive.notes.length
        ? h('ol', { class: 'notes' }, hive.notes.map(function (note) {
            return h('li', { class: 'entry' },
              h('p', { class: 'entry-day' }, niceDay(note.noted_on),
                note.checked ? h('span', { class: 'entry-tag' }, 'Checked') : null,
                note.added_by ? h('span', { class: 'entry-by' }, note.added_by) : null),
              note.body ? h('p', { class: 'entry-text' }, note.body) : null
            );
          }))
        : h('p', { class: 'lede' }, 'No notes yet. Your first one will show here.')
    )];
  }

  // ---------- hive map ----------
  var leafletLoading = null;
  var liveMap = null;   // the Leaflet map while the map screen is up
  var mapView = null;   // where she left the map, for this visit only

  function loadLeaflet() {
    if (root.L) return Promise.resolve(root.L);
    if (leafletLoading) return leafletLoading;
    leafletLoading = new Promise(function (resolve, reject) {
      var failed = function () {
        leafletLoading = null;
        reject(new Error('The map could not load. Check your connection and try again.'));
      };
      var css = h('link', { rel: 'stylesheet', href: LEAFLET + 'leaflet.css', integrity: LEAFLET_CSS, crossorigin: 'anonymous' });
      var js = h('script', { src: LEAFLET + 'leaflet.js', integrity: LEAFLET_JS, crossorigin: 'anonymous' });
      js.onload = function () { if (root.L) resolve(root.L); else failed(); };
      js.onerror = failed;
      doc.head.appendChild(css);
      doc.head.appendChild(js);
    });
    return leafletLoading;
  }
  function closeMap() {
    if (!liveMap) return;
    try { mapView = { center: liveMap.getCenter(), zoom: liveMap.getZoom() }; } catch (e) { /* not drawn yet */ }
    liveMap.remove();
    liveMap = null;
  }

  // Where the phone is. Asked for only when she presses a button for it.
  function locate() {
    return new Promise(function (resolve, reject) {
      if (!root.navigator.geolocation) { reject(new Error('This device cannot share its location. Tap the map instead.')); return; }
      root.navigator.geolocation.getCurrentPosition(function (found) {
        resolve({ lat: found.coords.latitude, lng: found.coords.longitude });
      }, function (error) {
        reject(new Error(error.code === 1
          ? 'Location is switched off for this site. Allow it in your browser, or tap the map instead.'
          : 'Could not find where you are. Tap the map instead.'));
      }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
    });
  }
  function six(number) { return Math.round(number * 1e6) / 1e6; }

  function mapScreen(focusId) {
    var holder = h('div', { class: 'map' }, h('p', { class: 'portal-loading' }, 'Loading the map…'));
    var tools = h('div', { class: 'row map-tools', hidden: true });   // always in the same place, under the map
    var sheet = h('div', { class: 'sheet card' });
    // The map takes whatever height the panel under it leaves, so the page itself never scrolls
    // and a finger on the map always moves the map.
    show([topBar(), demoBanner(), h('div', { class: 'page page-map' },
      h('div', { class: 'map-head' }, h('a', { href: '#/' }, '‹ Home'), h('h1', {}, 'Hive map')),
      holder,
      h('div', { class: 'map-panel' }, tools, sheet)
    )], 'map');

    loadLeaflet().then(function (L) {
      if (!holder.isConnected) return;   // she has already gone to another screen
      fill(holder, []);
      draw(L);
    }, function (error) {
      fill(holder, h('p', { class: 'portal-loading' }, reason(error)));
      fill(sheet, h('a', { class: 'btn', href: '#/hives' }, 'Open the list instead'));
    });

    function draw(L) {
      var map = L.map(holder, { zoomControl: true });
      liveMap = map;
      map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
      fill(tools, [
        h('button', { type: 'button', class: 'btn btn-primary', onclick: startAdding }, 'Add a hive'),
        h('button', { type: 'button', class: 'btn', onclick: findMe }, 'Find me')
      ]);
      L.tileLayer(TILES, {
        maxZoom: 19,
        attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
      }).addTo(map);

      var markers = {};
      var picked = null;     // the hive whose card is showing
      var draft = null;      // the marker for a hive being added
      var moving = null;     // { hive, from } while a hive is being moved
      var me = null;         // the dot for where she is
      var mode = 'idle';     // 'idle' | 'adding' | 'moving'
      var ready = false;     // true once the map has its first view

      function pin(hive, isPicked) {
        return L.divIcon({
          className: 'pin-wrap',
          iconSize: [0, 0],
          html: h('div', { class: 'pin pin-' + hive.status + (isPicked ? ' is-picked' : '') },
            h('span', { class: 'pin-dot' }), h('span', { class: 'pin-name' }, hive.name))
        });
      }
      function redrawPin(hive) {
        if (markers[hive.id]) markers[hive.id].setIcon(pin(hive, picked === hive));
      }
      function addMarker(hive) {
        var marker = L.marker([hive.lat, hive.lng], { icon: pin(hive, false), keyboard: true, title: hive.name, alt: hive.name });
        marker.on('click', function () { if (mode === 'idle') pick(hive); });
        marker.addTo(map);
        markers[hive.id] = marker;
      }
      function pick(hive) {
        var before = picked;
        picked = hive;
        if (before) redrawPin(before);
        if (hive) redrawPin(hive);
        drawSheet();
      }

      // --- what the card under the map says, by what she is doing ---
      function drawSheet() {
        tools.hidden = mode !== 'idle';
        if (mode === 'adding') fill(sheet, addingCard());
        else if (mode === 'moving') fill(sheet, movingCard());
        else if (picked) fill(sheet, pickedCard(picked));
        else fill(sheet, h('p', { class: 'sheet-hint' }, hives.length ? 'Tap a hive to see it.' : 'No hives yet. Add your first one.'));
        settle();
      }
      // The panel has just changed height, so the map has too. Tell the map, without sliding what
      // she is looking at, then make sure the marker she is working with is still in view.
      function settle() {
        root.requestAnimationFrame(function () {
          if (liveMap !== map || !ready) return;
          map.invalidateSize({ pan: false });
          var keep = draft ? draft.getLatLng() : moving ? markers[moving.hive.id].getLatLng() : picked ? markers[picked.id].getLatLng() : null;
          if (keep) map.panInside(keep, { padding: [56, 56] });
        });
      }

      function pickedCard(hive) {
        return [
          h('div', { class: 'hive-top' }, h('h2', { class: 'sheet-title' }, hive.name), statusPill(hive.status)),
          h('p', { class: 'sheet-hint' }, checkedWords(hive)),
          needsChecking(hive) ? checkButton(hive, drawSheet) : null,
          h('div', { class: 'row' },
            h('a', { class: 'btn', href: '#/hives/' + hive.id }, 'Notes'),
            h('button', { type: 'button', class: 'btn', onclick: function () { startMoving(hive); } }, 'Move'),
            h('button', { type: 'button', class: 'btn', onclick: function () { pick(null); } }, 'Close'))
        ];
      }

      // --- adding a hive ---
      function startAdding() {
        pick(null);
        mode = 'adding';
        holder.classList.add('is-placing');
        drawSheet();
      }
      function placeDraft(latlng) {
        if (draft) { draft.setLatLng(latlng); return; }
        draft = L.marker(latlng, {
          draggable: true,
          icon: L.divIcon({ className: 'pin-wrap', iconSize: [0, 0], html: h('div', { class: 'pin pin-draft' }, h('span', { class: 'pin-dot' })) })
        }).addTo(map);
        drawSheet();
      }
      function stopAdding() {
        if (draft) { draft.remove(); draft = null; }
        mode = 'idle';
        holder.classList.remove('is-placing');
        drawSheet();
      }
      function useMyLocation(button) {
        button.disabled = true;
        locate().then(function (at) {
          if (mode !== 'adding') return;
          map.setView([at.lat, at.lng], Math.max(map.getZoom(), 18));
          placeDraft(L.latLng(at.lat, at.lng));
        }, function (error) { toast(reason(error), true); }).then(function () { button.disabled = false; });
      }
      function addingCard() {
        var here = h('button', { type: 'button', class: 'btn', onclick: function () { useMyLocation(here); } }, 'Use where I am');
        var cancel = h('button', { type: 'button', class: 'btn', onclick: stopAdding }, 'Cancel');
        if (!draft) {
          return [
            h('h2', { class: 'sheet-title' }, 'Add a hive'),
            h('p', { class: 'sheet-hint' }, 'Tap the map where the hive is.'),
            h('div', { class: 'row' }, here, cancel)
          ];
        }
        var name = h('input', { type: 'text', name: 'name', maxlength: '80', required: true, autocomplete: 'off' });
        var form = h('form', { class: 'stack', novalidate: true },
          h('h2', { class: 'sheet-title' }, 'Add a hive'),
          h('p', { class: 'sheet-hint' }, 'Drag the marker, or tap the map again, until it is in the right spot.'),
          field('Name', name, 'Whatever you call this colony.'),
          h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn btn-primary' }, 'Save hive'), here, cancel),
          h('p', { class: 'form-note' })
        );
        submitter(form, function () {
          if (!name.value.trim()) throw new Error('Give the hive a name.');
          var at = draft.getLatLng();
          return store.addHive({ name: name.value.trim(), lat: six(at.lat), lng: six(at.lng), status: 'active' }).then(function (row) {
            row.notes = row.notes || [];
            hives.push(row);
            hives.sort(function (a, b) { return a.name.localeCompare(b.name); });
            addMarker(row);
            stopAdding();
            pick(row);
            toast(row.name + ' is on the map.');
          });
        });
        return form;
      }

      // --- moving a hive ---
      function startMoving(hive) {
        mode = 'moving';
        moving = { hive: hive, from: markers[hive.id].getLatLng() };
        markers[hive.id].dragging.enable();
        holder.classList.add('is-placing');
        drawSheet();
      }
      function stopMoving(keep) {
        var marker = markers[moving.hive.id];
        marker.dragging.disable();
        if (!keep) marker.setLatLng(moving.from);
        moving = null;
        mode = 'idle';
        holder.classList.remove('is-placing');
        drawSheet();
      }
      function movingCard() {
        var hive = moving.hive;
        var save = h('button', { type: 'button', class: 'btn btn-primary', onclick: function () {
          var at = markers[hive.id].getLatLng();
          save.disabled = true;
          store.changeHive(hive.id, { lat: six(at.lat), lng: six(at.lng) }).then(function () {
            hive.lat = six(at.lat);
            hive.lng = six(at.lng);
            stopMoving(true);
            toast(hive.name + ' moved.');
          }, function (error) {
            save.disabled = false;
            toast(reason(error), true);
          });
        } }, 'Save spot');
        return [
          h('h2', { class: 'sheet-title' }, 'Move ' + hive.name),
          h('p', { class: 'sheet-hint' }, 'Drag its marker, or tap the map, to where it is now.'),
          h('div', { class: 'row' }, save, h('button', { type: 'button', class: 'btn', onclick: function () { stopMoving(false); } }, 'Cancel'))
        ];
      }

      // --- where she is ---
      function findMe(event) {
        var button = event.currentTarget;
        button.disabled = true;
        locate().then(function (at) {
          if (!liveMap) return;
          if (me) me.setLatLng([at.lat, at.lng]);
          else me = L.circleMarker([at.lat, at.lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1, interactive: false }).addTo(map);
          map.setView([at.lat, at.lng], Math.max(map.getZoom(), 17));
        }, function (error) { toast(reason(error), true); }).then(function () { button.disabled = false; });
      }

      map.on('click', function (event) {
        if (mode === 'adding') placeDraft(event.latlng);
        else if (mode === 'moving') markers[moving.hive.id].setLatLng(event.latlng);
        else if (picked) pick(null);
      });

      hives.forEach(addMarker);
      // The panel is drawn first, so the map knows its real height before it chooses a view.
      var focus = focusId ? hiveById(focusId) : null;
      if (focus) pick(focus); else drawSheet();
      if (focus) map.setView([focus.lat, focus.lng], 18);
      else if (mapView) map.setView(mapView.center, mapView.zoom);
      else if (hives.length) map.fitBounds(L.latLngBounds(hives.map(function (x) { return [x.lat, x.lng]; })), { padding: [48, 48], maxZoom: 17 });
      else map.setView(START.center, START.zoom);
      ready = true;
    }
  }

  // ---------- which screen ----------
  function problemScreen(error) {
    return h('div', { class: 'signin' },
      h('h1', {}, 'The portal could not open'),
      h('p', { class: 'lede' }, reason(error)),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: function () { root.location.reload(); } }, 'Try again')
    );
  }

  function route() {
    if (!who || !who.signedIn) return;
    var path = /^#\/(map|hives)(?:\/([\w-]+))?$/.exec(root.location.hash);
    if (!path || who.records !== 'on') { show(homeScreen()); return; }
    if (!hives) {
      show([topBar(), h('p', { class: 'portal-loading' }, 'Fetching your hives…')]);
      store.hives().then(function (rows) { hives = rows; route(); }, function (error) { show(problemScreen(error)); });
      return;
    }
    if (path[1] === 'map') { mapScreen(path[2]); return; }
    if (!path[2]) { show(listScreen()); return; }
    var hive = hiveById(path[2]);
    if (hive) show(hiveScreen(hive)); else root.location.hash = '#/hives';
  }

  // A sign-in link that has expired or been used comes back with the reason in the address.
  function linkProblem() {
    var found = /[#?&]error_description=([^&]+)/.exec(root.location.hash) || /[?&]error_description=([^&]+)/.exec(root.location.search);
    if (!found) return '';
    try { root.history.replaceState(null, '', root.location.pathname); } catch (e) { /* the message still shows */ }
    var text = decodeURIComponent(found[1].replace(/\+/g, ' '));
    return /expired|invalid/i.test(text) ? 'That sign-in link has expired or was already used. Ask for a new one below.' : text;
  }

  // Read once, as the page loads, before anything else tidies the address.
  var arrivedWith = linkProblem();
  var booting = null;

  // Finds out who is here and draws the right screen. One at a time: a second call while the
  // first is still asking gets the same answer.
  function boot() {
    if (booting) return booting;
    booting = store.start().then(function (result) {
      who = result;
      if (who.signedIn) route(); else show(signInScreen(arrivedWith));
      arrivedWith = '';
    }, function (error) {
      show(problemScreen(error));
    }).then(function () { booting = null; });
    return booting;
  }

  root.addEventListener('hashchange', route);
  // Back from Google without signing in: the page can return exactly as it was left, button greyed.
  root.addEventListener('pageshow', function (event) { if (event.persisted && !(who && who.signedIn)) boot(); });
  store.onAuthChange(function (event) {
    // Signed in or out in another tab: catch up, unless this tab already knows.
    if ((event === 'SIGNED_OUT') === !!(who && who.signedIn)) { hives = null; boot(); }
  });
  boot();
})(window);
