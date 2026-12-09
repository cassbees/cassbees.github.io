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

  function parseDay(ymd) {
    var p = String(ymd).split('-');
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }
  function niceDay(ymd) {
    if (!ymd) return '';
    return parseDay(ymd).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function howLongAgo(ymd) {
    var days = Math.round((parseDay(root.cb.today()) - parseDay(ymd)) / 86400000);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 60) return days + ' days ago';
    return 'on ' + niceDay(ymd);
  }
  function greeting() {
    var hour = new Date().getHours();
    return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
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

  function show(view) {
    mount.replaceChildren.apply(mount, [].concat(view).filter(Boolean));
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

    return h('div', { class: 'signin' },
      h('img', { class: 'signin-bee', src: '../bee.svg', alt: '', width: '72', height: '72' }),
      h('h1', {}, 'Bee portal'),
      h('p', { class: 'lede' }, 'Sign in to keep your hive records.'),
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
    return [topBar(), demoBanner(), h('div', { class: 'page' },
      h('h1', {}, greeting() + (name ? ', ' + name : '') + '.'),
      h('p', { class: 'lede' }, 'Your tools:'),
      h('ul', { class: 'tools' },
        tool('#/hives', 'Hives', 'Your colonies, where they are, and notes from each inspection.',
          who.records === 'off' ? 'Hive records are not switched on yet.' : null),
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

  // ---------- hives ----------
  function statusPill(status) {
    return h('span', { class: 'pill pill-' + status }, STATUS[status] || status);
  }
  function statusSelect(value) {
    var select = h('select', { name: 'status' });
    Object.keys(STATUS).forEach(function (key) {
      select.appendChild(h('option', { value: key, selected: key === value }, STATUS[key]));
    });
    return select;
  }
  function lastChecked(hive) {
    var latest = hive.inspections[0];
    return latest ? 'Last checked ' + howLongAgo(latest.inspected_on) : 'No inspection notes yet';
  }

  function hivesScreen() {
    var name = h('input', { type: 'text', name: 'name', maxlength: '80', required: true, autocomplete: 'off' });
    var location = h('input', { type: 'text', name: 'location', maxlength: '200', autocomplete: 'off' });
    var started = h('input', { type: 'date', name: 'started_on', max: root.cb.today() });
    var form = h('form', { class: 'stack', novalidate: true },
      field('Name', name, 'Whatever you call this colony.'),
      field('Where it is', location),
      field('Started on', started, 'When you installed or caught it. Leave empty if you are not sure.'),
      h('button', { type: 'submit', class: 'btn btn-primary' }, 'Add hive'),
      h('p', { class: 'form-note' })
    );
    var adder = h('details', { class: 'card adder', open: hives.length === 0 }, h('summary', {}, 'Add a hive'), form);
    submitter(form, function () {
      if (!name.value.trim()) throw new Error('Give the hive a name.');
      return store.addHive({
        name: name.value.trim(),
        location: location.value.trim(),
        started_on: started.value || null,
        status: 'active'
      }).then(function (row) {
        row.inspections = [];
        hives.push(row);
        hives.sort(function (a, b) { return a.name.localeCompare(b.name); });
        root.location.hash = '#/hives/' + row.id;
      });
    });

    return [topBar(), demoBanner(), h('div', { class: 'page' },
      h('p', { class: 'crumb' }, h('a', { href: '#/' }, '‹ Home')),
      h('h1', {}, 'Hives'),
      hives.length
        ? h('ul', { class: 'hives' }, hives.map(function (hive) {
            return h('li', {}, h('a', { class: 'hive', href: '#/hives/' + hive.id },
              h('span', { class: 'hive-top' }, h('span', { class: 'hive-name' }, hive.name), statusPill(hive.status)),
              hive.location ? h('span', { class: 'hive-where' }, hive.location) : null,
              h('span', { class: 'hive-last' }, lastChecked(hive))
            ));
          }))
        : h('p', { class: 'lede' }, 'No hives yet. Add your first one below.'),
      adder
    )];
  }

  function seenWords(note) {
    var words = [];
    if (note.queen_seen === true) words.push('Queen seen');
    if (note.queen_seen === false) words.push('Queen not seen');
    if (note.eggs_seen === true) words.push('Eggs seen');
    if (note.eggs_seen === false) words.push('No eggs');
    return words;
  }
  function yesNo(name) {
    return h('select', { name: name },
      h('option', { value: '' }, 'Did not check'),
      h('option', { value: 'yes' }, 'Yes'),
      h('option', { value: 'no' }, 'No'));
  }
  function asAnswer(select) {
    return select.value === 'yes' ? true : select.value === 'no' ? false : null;
  }

  function hiveScreen(hive) {
    var status = statusSelect(hive.status);
    status.id = 'hive-status';
    var statusNote = h('span', { class: 'form-note' });
    status.addEventListener('change', function () {
      var chosen = status.value;
      status.disabled = true;
      store.setHiveStatus(hive.id, chosen).then(function () {
        hive.status = chosen;
        say(statusNote, 'Saved.', 'good');
      }, function (error) {
        status.value = hive.status;
        say(statusNote, reason(error), 'bad');
      }).then(function () { status.disabled = false; });
    });

    var day = h('input', { type: 'date', name: 'inspected_on', value: root.cb.today(), max: root.cb.today(), required: true });
    var queen = yesNo('queen_seen');
    var eggs = yesNo('eggs_seen');
    var notes = h('textarea', { name: 'notes', rows: '4', maxlength: '8000' });
    var list = h('ol', { class: 'notes' });
    var form = h('form', { class: 'card stack', novalidate: true },
      h('h2', {}, 'Add an inspection note'),
      field('Date', day),
      h('div', { class: 'pair' }, field('Saw the queen?', queen), field('Saw eggs?', eggs)),
      field('Notes', notes, 'What you saw, what you did, what to do next time.'),
      h('button', { type: 'submit', class: 'btn btn-primary' }, 'Save note'),
      h('p', { class: 'form-note' })
    );
    submitter(form, function () {
      if (!day.value) throw new Error('Pick the date of the inspection.');
      if (!notes.value.trim() && queen.value === '' && eggs.value === '') throw new Error('Write a note, or answer one of the questions.');
      return store.addInspection({
        hive_id: hive.id,
        inspected_on: day.value,
        queen_seen: asAnswer(queen),
        eggs_seen: asAnswer(eggs),
        notes: notes.value.trim()
      }).then(function (row) {
        hive.inspections.push(row);
        hive.inspections.sort(function (a, b) {
          if (a.inspected_on !== b.inspected_on) return a.inspected_on < b.inspected_on ? 1 : -1;
          return (a.created_at || '') < (b.created_at || '') ? 1 : -1;
        });
        notes.value = ''; queen.value = ''; eggs.value = '';
        drawNotes();
        return 'Note saved.';
      });
    });

    function drawNotes() {
      list.replaceChildren.apply(list, hive.inspections.map(function (note) {
        var seen = seenWords(note);
        return h('li', { class: 'note' },
          h('p', { class: 'note-day' }, niceDay(note.inspected_on), note.added_by ? h('span', { class: 'note-by' }, ' · ' + note.added_by) : null),
          seen.length ? h('p', { class: 'note-seen' }, seen.join(' · ')) : null,
          note.notes ? h('p', { class: 'note-text' }, note.notes) : null
        );
      }));
      empty.hidden = hive.inspections.length > 0;
    }
    var empty = h('p', { class: 'lede' }, 'No notes yet. Your first one will show here.');
    drawNotes();

    return [topBar(), demoBanner(), h('div', { class: 'page' },
      h('p', { class: 'crumb' }, h('a', { href: '#/hives' }, '‹ Hives')),
      h('h1', {}, hive.name),
      h('dl', { class: 'facts' },
        hive.location ? [h('dt', {}, 'Where'), h('dd', {}, hive.location)] : null,
        hive.started_on ? [h('dt', {}, 'Started'), h('dd', {}, niceDay(hive.started_on))] : null,
        h('dt', {}, h('label', { for: 'hive-status' }, 'Status')),
        h('dd', {}, status, ' ', statusNote)
      ),
      hive.notes ? h('p', { class: 'hive-notes' }, hive.notes) : null,
      form,
      h('h2', {}, 'Inspection notes'),
      empty,
      list
    )];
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
    var path = /^#\/hives(?:\/([\w-]+))?$/.exec(root.location.hash);
    if (!path || who.records !== 'on') { show(homeScreen()); return; }
    if (!hives) {
      show([topBar(), h('p', { class: 'portal-loading' }, 'Fetching your hives…')]);
      store.hives().then(function (rows) { hives = rows; route(); }, function (error) { show(problemScreen(error)); });
      return;
    }
    if (!path[1]) { show(hivesScreen()); return; }
    var hive = hives.filter(function (x) { return x.id === path[1]; })[0];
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
  store.onAuthChange(function (event) {
    // Signed in or out in another tab: catch up, unless this tab already knows.
    if ((event === 'SIGNED_OUT') === !!(who && who.signedIn)) { hives = null; boot(); }
  });
  boot();
})(window);
