/*
 * Honey labels: draws the jar label at the printer's own dots and sends it straight to a Brother P-touch
 * (PT-D610BT) over USB. Brother makes no Mac printer driver for this model, so the Mac's print window cannot
 * reach it; Chrome can, through WebUSB, by sending the dots itself.
 *
 * The printer's rules, all learned on a PT-D610BT:
 *  - One label is one whole job. Nothing may be sent while a label prints, or blank strips come out.
 *  - The printer does not always say when a label is done, so the wait is the label's own length in time.
 *  - Every label opens with a status request the printer must answer before any dots go.
 *  - Every label of a run but the last is "chained" to the next, so a run wastes one blank lead-in, not one a label.
 */
(function () {
  'use strict';

  // ── what the label says ─────────────────────────────────────────────────────────────────────
  // Change the words here. The middle line is made from the weight typed on the page.
  var LABEL_TOP = 'Cowboy Creek Raw Honey';
  var LABEL_BOTTOM = 'Cassie Coyle, Kingsbury, TX';

  // ── the lettering ───────────────────────────────────────────────────────────────────────────
  // Every face here ships with macOS, so nothing is downloaded and the page works with no internet.
  // Each style names a face and a weight for the three lines: the honey's name, the weight, and who made it.
  // A style whose name line is a script keeps the two lines under it plain, so the weight stays easy to read.
  // `favourite` is Cassie's own: its press always wears an orange ring, picked or not, so she knows which to press.
  // It is also the style the page opens on until another has been picked on this computer.
  var PLAIN = '"Helvetica Neue", Helvetica, Arial, sans-serif';
  var STYLES = [
    { id: 'classic', name: 'Classic', needs: null, lines: [[700, PLAIN], [700, PLAIN], [500, PLAIN]] },
    { id: 'rounded', name: 'Rounded', needs: 'Arial Rounded MT Bold', lines: [[400, '"Arial Rounded MT Bold"'], [400, '"Arial Rounded MT Bold"'], [400, '"Arial Rounded MT Bold"']] },
    { id: 'modern', name: 'Modern', needs: 'Futura', lines: [[700, 'Futura'], [700, 'Futura'], [500, 'Futura']] },
    { id: 'serif', name: 'Bookish', needs: 'Georgia', lines: [[700, 'Georgia'], [700, 'Georgia'], [400, 'Georgia']] },
    { id: 'typewriter', name: 'Typewriter', needs: 'American Typewriter', lines: [[700, '"American Typewriter"'], [700, '"American Typewriter"'], [400, '"American Typewriter"']] },
    { id: 'engraved', name: 'Engraved', needs: 'Copperplate', lines: [[700, 'Copperplate'], [700, 'Copperplate'], [400, 'Copperplate']] },
    { id: 'marker', name: 'Marker', needs: 'Marker Felt', favourite: true, lines: [[700, '"Marker Felt"'], [700, '"Marker Felt"'], [700, '"Marker Felt"']] },
    { id: 'handwritten', name: 'Handwritten', needs: 'Noteworthy', lines: [[700, 'Noteworthy'], [700, 'Noteworthy'], [700, 'Noteworthy']] },
    { id: 'script', name: 'Script', needs: 'Snell Roundhand', topSize: 1.3, lines: [[900, '"Snell Roundhand"'], [700, PLAIN], [500, PLAIN]] },
    { id: 'signpainter', name: 'Sign painter', needs: 'SignPainter', topSize: 1.3, lines: [[400, 'SignPainter'], [700, PLAIN], [500, PLAIN]] },
  ];
  // How large the three lines are beside each other. The whole label is then scaled to fill the tape's height,
  // so a face with tall letters is set smaller and a squat one larger, and every style prints edge to edge.
  var LINE_SIZES = [44, 38, 29];
  var LINE_GAP_DOTS = 5; // the blank between lines, and above the first and below the last
  var MAX_LABEL_DOTS = 650; // about 3.6 in: a style with wide letters is set smaller so the label still fits the jar

  var GRAMS_PER_OUNCE = 28.349523125;
  var TAPE_MM = 24;
  var HEAD_DOTS = 128; // the print head, and what 24 mm tape prints across
  var LINE_BYTES = HEAD_DOTS / 8;
  var DPI = 180;
  var SIDE_DOTS = 16; // blank tape left and right of the words, about 2 mm
  var LEAD_IN_MM = 25; // the tape between the head and the cutter, blank once a run
  var MAX_COPIES = 100;
  var BROTHER_USB_VENDOR_ID = 0x04f9;
  var RECHECK_MS = 3000;
  var SAVED_WEIGHT = 'cassbees.labels.ounces';
  var SAVED_STYLE = 'cassbees.labels.style';

  var NOT_ANSWERING = 'The printer is not answering. Switch it off, wait five seconds, switch it on, then press Connect the printer again.';
  var BUSY = 'Another program is holding the printer. Quit Brother’s P-touch Editor, then press Connect the printer again.';
  var STRIP_INSIDE = 'A printed label may still be inside the printer. Press the printer’s feed and cut button to get it out.';

  // ── the weight ──────────────────────────────────────────────────────────────────────────────

  /** The ounces typed, or null when they are not a weight to print. */
  function readOunces(text) {
    var t = String(text).trim();
    if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return null;
    var oz = Math.round(parseFloat(t) * 100) / 100;
    return oz > 0 && oz < 1000 ? oz : null;
  }

  function weightLine(oz) {
    return 'Net Wt ' + String(oz) + ' oz (' + Math.round(oz * GRAMS_PER_OUNCE) + ' g)';
  }

  /** The copies typed, or null when they are not a whole number from 1 to MAX_COPIES. */
  function readCopies(text) {
    var t = String(text).trim();
    if (!/^\d+$/.test(t)) return null;
    var n = parseInt(t, 10);
    return n >= 1 && n <= MAX_COPIES ? n : null;
  }

  function dotsToMm(dots) {
    return (dots / DPI) * 25.4;
  }

  function inches(mm) {
    return (mm / 25.4).toFixed(1) + ' in';
  }

  // ── the drawing ─────────────────────────────────────────────────────────────────────────────

  /** The style with this id, or null when there is none: nothing saved yet, or a style since taken away. */
  function styleById(id) {
    return STYLES.find(function (st) { return st.id === id; }) || null;
  }

  /**
   * Whether this computer has the face: words set in it are a different width from the same words in the browser's
   * stand-in faces. A style whose face is missing is not offered, since it would print as some other lettering.
   */
  function hasFace(family) {
    var ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return true;
    var words = 'Cowboy Creek Raw Honey 0123456789';
    return ['monospace', 'serif', 'sans-serif'].some(function (base) {
      ctx.font = '72px ' + base;
      var plain = ctx.measureText(words).width;
      ctx.font = '72px "' + family + '", ' + base;
      return ctx.measureText(words).width !== plain;
    });
  }

  /** The three lines of a style measured at one scale: each line's font, its ink above and below the baseline, and its reach either side of centre. */
  function measureRows(ctx, style, texts, scale) {
    return texts.map(function (text, i) {
      var px = LINE_SIZES[i] * (i === 0 && style.topSize ? style.topSize : 1) * scale;
      var font = style.lines[i][0] + ' ' + px.toFixed(2) + 'px ' + style.lines[i][1];
      ctx.font = font;
      ctx.textAlign = 'center';
      // The weight's line is measured with every digit, so the lines do not shift as the weight changes.
      var tall = ctx.measureText(i === 1 ? text + '0123456789' : text);
      var wide = ctx.measureText(text);
      return {
        text: text,
        font: font,
        up: Math.ceil(tall.actualBoundingBoxAscent),
        down: Math.ceil(tall.actualBoundingBoxDescent),
        reach: Math.max(wide.actualBoundingBoxLeft, wide.actualBoundingBoxRight, wide.width / 2),
      };
    });
  }

  function inkTall(rows) {
    return rows.reduce(function (sum, row) { return sum + row.up + row.down; }, 0);
  }

  /**
   * Draws the label on the canvas at the printer's dots and hands back its raster lines. What is on the canvas is
   * exactly what prints: every pixel is forced to black or white, since the printer has no grey.
   */
  function drawLabel(canvas, oz, style) {
    var texts = [LABEL_TOP, weightLine(oz), LABEL_BOTTOM];
    canvas.height = HEAD_DOTS;
    canvas.width = 10;
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    // Measure once at the lines' own sizes, then scale the whole label so its ink and its gaps fill the tape's height.
    var room = HEAD_DOTS - LINE_GAP_DOTS * (texts.length + 1);
    var scale = room / inkTall(measureRows(ctx, style, texts, 1));
    var rows = measureRows(ctx, style, texts, scale);
    // Whole dots round up, so a label may come out a dot or two tall: step down until it fits.
    for (var tries = 0; tries < 20 && inkTall(rows) > room; tries++) {
      scale *= 0.99;
      rows = measureRows(ctx, style, texts, scale);
    }
    var widthOf = function (measured) {
      var reach = measured.reduce(function (most, row) { return Math.max(most, row.reach); }, 0);
      return Math.ceil(reach) * 2 + SIDE_DOTS * 2;
    };
    // A face with wide letters would make a label too long for the jar: set it smaller until it is not.
    for (tries = 0; tries < 60 && widthOf(rows) > MAX_LABEL_DOTS; tries++) {
      scale *= 0.99;
      rows = measureRows(ctx, style, texts, scale);
    }
    var gap = (HEAD_DOTS - inkTall(rows)) / (rows.length + 1);
    var width = widthOf(rows);

    canvas.width = width;
    ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, HEAD_DOTS);
    ctx.fillStyle = '#000000';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'center';
    var y = 0;
    rows.forEach(function (row) {
      y += gap + row.up;
      ctx.font = row.font;
      ctx.fillText(row.text, width / 2, Math.round(y));
      y += row.down;
    });

    var image = ctx.getImageData(0, 0, width, HEAD_DOTS);
    var px = image.data;
    for (var i = 0; i < px.length; i += 4) {
      var ink = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000 < 128;
      px[i] = px[i + 1] = px[i + 2] = ink ? 0 : 255;
      px[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    return { width: width, lines: rasterLines(px, width, HEAD_DOTS) };
  }

  /**
   * A drawing as raster lines. The drawing's x runs along the tape, one line a column; its height runs across the
   * head, with the bottom row on pin 0. Each line is 16 bytes, pin 0 the lowest bit of the last byte.
   */
  function rasterLines(rgba, width, height) {
    var offset = Math.floor(HEAD_DOTS / 2) - Math.floor(height / 2);
    var lines = [];
    for (var x = 0; x < width; x++) {
      var line = new Uint8Array(LINE_BYTES);
      for (var i = 0; i < height; i++) {
        var y = height - 1 - i;
        if (rgba[(y * width + x) * 4] !== 0) continue;
        var pin = offset + i;
        if (pin < 0 || pin >= HEAD_DOTS) continue;
        line[LINE_BYTES - 1 - (pin >> 3)] |= 1 << (pin & 7);
      }
      lines.push(line);
    }
    return lines;
  }

  // ── the printer's raster language ───────────────────────────────────────────────────────────

  /** Invalidate (100 zero bytes), then initialize (ESC @). */
  function cmdInit() {
    var b = new Uint8Array(102);
    b[100] = 0x1b;
    b[101] = 0x40;
    return b;
  }

  /** ESC i S: ask for the 32-byte status. Never while a label is printing. */
  function cmdStatusRequest() {
    return Uint8Array.of(0x1b, 0x69, 0x53);
  }

  /** G, the length, then the line's dots. */
  function cmdRasterLine(line) {
    var b = new Uint8Array(3 + line.length);
    b[0] = 0x47;
    b[1] = line.length & 255;
    b[2] = (line.length >> 8) & 255;
    b.set(line, 3);
    return b;
  }

  /** One label as one whole job, in the order the printer takes it. `chain` is for a label another follows. */
  function labelJob(lines, tapeMm, chain) {
    var n = lines.length;
    return [
      Uint8Array.of(0x1b, 0x69, 0x61, 0x01), // raster mode
      // print information: the tape's width, the count of lines, and page flag 2 (a label that is a whole job)
      Uint8Array.of(0x1b, 0x69, 0x7a, 0x00, 0x00, tapeMm & 255, 0x00, n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255, 0x02, 0x00),
      Uint8Array.of(0x1b, 0x69, 0x64, 0x01, 0x00, 0x4d, 0x00), // a 1 dot margin, lines sent uncompressed
      Uint8Array.of(0x1b, 0x69, 0x4d, 0x40), // cut each label
      Uint8Array.of(0x1b, 0x69, 0x4b, chain ? 0x00 : 0x08), // chain to the next, or feed out and cut
    ].concat(lines.map(cmdRasterLine), [Uint8Array.of(0x1a)]); // Control-Z: print
  }

  var ERROR_1 = [
    [0x01, 'There is no tape in the printer.'],
    [0x04, 'The cutter is jammed.'],
    [0x08, 'The printer’s batteries are weak.'],
    [0x40, 'The wrong power adapter is plugged in.'],
  ];
  var ERROR_2 = [
    [0x01, 'The tape was changed. Check the cassette.'],
    [0x10, 'The printer’s cover is open.'],
    [0x20, 'The printer is too hot. Let it cool.'],
  ];

  /** A 32-byte status as the printer sends it, or null when the bytes are not one. */
  function parseStatus(bytes) {
    if (bytes.length < 32 || bytes[0] !== 0x80 || bytes[1] !== 0x20) return null;
    var e1 = bytes[8];
    var e2 = bytes[9];
    var errors = [];
    var known1 = 0;
    var known2 = 0;
    ERROR_1.forEach(function (e) { known1 |= e[0]; if (e1 & e[0]) errors.push(e[1]); });
    ERROR_2.forEach(function (e) { known2 |= e[0]; if (e2 & e[0]) errors.push(e[1]); });
    if ((e1 & ~known1) || (e2 & ~known2) || (bytes[18] === 0x02 && errors.length === 0)) errors.push('The printer reported an error.');
    // statusType: 0 a reply to a request, 1 printing completed, 2 an error, 6 a phase change
    return { tapeMm: bytes[10], statusType: bytes[18], errors: errors };
  }

  /** How long a label takes at the least: the lead-in, the print at about 20 mm a second, and the cut. */
  function labelPrintMs(lines) {
    return Math.round(((dotsToMm(lines) + LEAD_IN_MM) / 20) * 1000) + 1500;
  }

  /** Why a connected printer cannot print as it stands, or '' when it can. */
  function cannotPrintWords(status) {
    if (status.errors.length > 0) return status.errors.join(' ');
    if (status.tapeMm === 0) return 'There is no tape in the printer.';
    if (status.tapeMm !== TAPE_MM) return 'The printer has ' + status.tapeMm + ' mm tape in it. Load ' + TAPE_MM + ' mm tape.';
    return '';
  }

  // ── the printer over USB ────────────────────────────────────────────────────────────────────

  function usb() {
    return typeof navigator !== 'undefined' && 'usb' in navigator && navigator.usb ? navigator.usb : null;
  }

  function sleep(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }

  /** A transfer that gives up: a printer left mid-job stops reading, and without this the page would wait for ever. */
  function within(promise, ms) {
    return Promise.race([promise, new Promise(function (_, no) { setTimeout(function () { no(new Error(NOT_ANSWERING)); }, ms); })]);
  }

  function isPtouch(device) {
    return /^PT-|P-touch/i.test(device.productName || '');
  }

  async function openLink(device) {
    try {
      if (!device.opened) await device.open();
      if (!device.configuration) await device.selectConfiguration(1);
      var faces = device.configuration ? device.configuration.interfaces : [];
      var iface = faces.find(function (f) { return f.alternate.interfaceClass === 7; }) || faces[0];
      var ends = iface ? iface.alternate.endpoints : [];
      var out = ends.find(function (e) { return e.direction === 'out' && e.type === 'bulk'; });
      var inn = ends.find(function (e) { return e.direction === 'in' && e.type === 'bulk'; });
      if (!iface || !out || !inn) throw new Error('This USB device is not a label printer this page knows.');
      try {
        await device.claimInterface(iface.interfaceNumber);
      } catch (e) {
        throw new Error(BUSY);
      }
      var send = function (bytes) { return within(device.transferOut(out.endpointNumber, bytes), 5000); };
      /** One status if the printer has one waiting, else null. */
      var readOne = async function () {
        var r = await within(device.transferIn(inn.endpointNumber, 32), 5000);
        if (!r.data || r.data.byteLength < 32) return null;
        return parseStatus(new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength));
      };
      /** Ask, then wait for the answer: the printer does not answer while it prints, so this is also the gate before a label. */
      var ask = async function (tries) {
        for (var attempt = 0; attempt < tries; attempt++) {
          await send(cmdInit());
          await send(cmdStatusRequest());
          var until = Date.now() + 2500;
          while (Date.now() < until) {
            var st = await readOne();
            if (st && (st.statusType === 0 || st.errors.length > 0)) return st;
            await sleep(100);
          }
          await sleep(1000);
        }
        throw new Error(NOT_ANSWERING);
      };
      var link = {
        device: device,
        model: device.productName || 'P-touch',
        status: await ask(1),
        /** Prints the labels one at a time; `onLabel` is told how many are done, `stopAsked` is read before each. */
        print: async function (labels, onLabel, stopAsked) {
          for (var n = 0; n < labels.length; n++) {
            var lines = labels[n];
            var before = await ask(n === 0 ? 2 : 8);
            link.status = before;
            var wrong = cannotPrintWords(before);
            if (wrong) throw new Error(wrong);
            // A run that is asked to stop makes this label its last, so it is fed out and cut like any run's end.
            var last = n === labels.length - 1 || (stopAsked ? stopAsked() : false);
            var job = labelJob(lines, before.tapeMm, !last);
            for (var c = 0; c < job.length; c++) await send(job[c]);
            // Wait out the print. The printer may say when it is done; when it does not, the label's own time is the wait.
            var until = Date.now() + labelPrintMs(lines.length);
            while (Date.now() < until) {
              var st = await readOne();
              if (st && (st.statusType === 2 || st.errors.length > 0)) throw new Error(st.errors.join(' ') || 'The printer reported an error.');
              if (st && st.statusType === 1) break;
              await sleep(150);
            }
            await sleep(600);
            if (onLabel) onLabel(n + 1);
            if (last) break;
          }
        },
        refresh: async function () {
          link.status = await ask(1);
          return link.status;
        },
        close: async function () {
          try { await device.close(); } catch (e) { /* already gone */ }
        },
      };
      return link;
    } catch (e) {
      try { await device.close(); } catch (e2) { /* nothing to close */ }
      throw e;
    }
  }

  /**
   * Connect to the P-touch. With `ask` Chrome shows its device list (a press must have called this); without it,
   * only a printer Chrome already has leave to use is opened, and null means there is none.
   */
  async function connectPtouch(ask) {
    var api = usb();
    if (!api) return null;
    var known = (await api.getDevices()).find(isPtouch);
    if (known) return openLink(known);
    if (!ask) return null;
    var device;
    try {
      device = await api.requestDevice({ filters: [{ vendorId: BROTHER_USB_VENDOR_ID }] });
    } catch (e) {
      return null; // the list was closed without a pick
    }
    return openLink(device);
  }

  // ── the page ────────────────────────────────────────────────────────────────────────────────

  var el = {
    canvas: document.getElementById('label-canvas'),
    tape: document.getElementById('tape'),
    tapeSize: document.getElementById('tape-size'),
    styles: document.getElementById('styles'),
    weight: document.getElementById('weight-oz'),
    weightNote: document.getElementById('weight-note'),
    copies: document.getElementById('copies'),
    copiesNote: document.getElementById('copies-note'),
    printerLine: document.getElementById('printer-line'),
    printerHelp: document.getElementById('printer-help'),
    message: document.getElementById('message'),
    connect: document.getElementById('connect'),
    print: document.getElementById('print'),
    stop: document.getElementById('stop'),
  };

  var style = STYLES[0]; // the lettering picked
  var link = null; // the connected printer
  var drawn = null; // the label as it stands on the canvas
  var printing = false;
  var connecting = false;
  var stopAsked = false;
  var progress = '';
  var recheckTimer = null;

  function say(words, wrong) {
    el.message.hidden = !words;
    el.message.textContent = words || '';
    el.message.classList.toggle('is-wrong', !!wrong);
  }

  function labelsWord(n) {
    return n === 1 ? '1 label' : n + ' labels';
  }

  /** Redraws the label from the fields and sets every line and press to match. */
  function render() {
    var oz = readOunces(el.weight.value);
    var copies = readCopies(el.copies.value);

    if (oz != null) {
      drawn = drawLabel(el.canvas, oz, style);
      el.weightNote.textContent = 'Prints as: ' + weightLine(oz);
      el.weightNote.classList.remove('is-wrong');
    } else {
      drawn = null;
      el.weightNote.textContent = 'Type the weight in ounces, like 9.5';
      el.weightNote.classList.add('is-wrong');
    }

    var labelMm = drawn ? dotsToMm(drawn.width) : 0;
    // On screen the tape is 80 px tall where there is room, and shrinks to fit a narrow window.
    if (drawn) el.tape.style.width = Math.round((drawn.width * 80) / HEAD_DOTS) + 'px';
    el.tapeSize.textContent = drawn ? 'Each label is ' + inches(labelMm) + ' long (' + Math.round(labelMm) + ' mm).' : '';

    if (copies == null) {
      el.copiesNote.textContent = 'Type a number from 1 to ' + MAX_COPIES + '.';
      el.copiesNote.classList.add('is-wrong');
    } else {
      el.copiesNote.textContent = drawn ? 'Uses about ' + inches(labelMm * copies + LEAD_IN_MM) + ' of tape.' : '';
      el.copiesNote.classList.remove('is-wrong');
    }

    var wrong = link ? cannotPrintWords(link.status) : '';
    if (!usb()) {
      el.printerLine.textContent = 'This browser cannot print to the label printer.';
      el.printerHelp.textContent = 'Open this page in Chrome on a computer. Safari, Firefox and phones cannot reach a USB printer.';
    } else if (!link) {
      el.printerLine.textContent = connecting ? 'Connecting…' : 'Not connected yet.';
      el.printerHelp.textContent = 'Plug the printer in with its USB cable, switch it on, then press Connect the printer.';
    } else if (printing) {
      el.printerLine.textContent = progress;
      el.printerHelp.textContent = stopAsked ? 'Stopping. One more label prints, so the printer can cut the tape.' : '';
    } else if (wrong) {
      el.printerLine.textContent = link.model + ' · ' + wrong;
      el.printerHelp.textContent = 'Fix it at the printer and close the cover. This page checks the printer by itself.';
    } else {
      el.printerLine.textContent = link.model + ' · ' + link.status.tapeMm + ' mm tape · ready';
      el.printerHelp.textContent = '';
    }

    el.connect.hidden = !!link;
    el.connect.disabled = !usb() || connecting;
    el.print.hidden = printing;
    el.print.textContent = 'Print ' + labelsWord(copies || 1);
    el.print.disabled = !link || !!wrong || !drawn || copies == null;
    el.stop.hidden = !printing;
    el.stop.disabled = stopAsked;
    el.stop.textContent = stopAsked ? 'Stopping…' : 'Stop printing';
    el.weight.disabled = printing;
    el.copies.disabled = printing;
    el.styles.disabled = printing;

    // A connected printer that cannot print is asked again every few seconds, so a new cassette is seen with no press.
    var needsRecheck = !!link && !printing && !!wrong;
    if (needsRecheck && recheckTimer == null) recheckTimer = setInterval(recheck, RECHECK_MS);
    if (!needsRecheck && recheckTimer != null) { clearInterval(recheckTimer); recheckTimer = null; }
  }

  async function dropLink() {
    var old = link;
    link = null;
    if (old) await old.close();
  }

  var rechecking = false;
  async function recheck() {
    if (!link || printing || rechecking) return;
    rechecking = true;
    try {
      await link.refresh();
    } catch (e) {
      await dropLink();
      say(e.message, true);
    }
    rechecking = false;
    render();
  }

  async function connect(ask) {
    if (link || connecting || !usb()) return;
    connecting = true;
    if (ask) say('');
    render();
    try {
      link = await connectPtouch(ask);
    } catch (e) {
      // A page that only looked for a printer it knows says nothing when that printer is off or busy.
      if (ask) say(e.message, true);
    }
    connecting = false;
    render();
  }

  async function print() {
    var oz = readOunces(el.weight.value);
    var copies = readCopies(el.copies.value);
    if (!link || printing || oz == null || copies == null) return;
    drawn = drawLabel(el.canvas, oz, style);
    if (!drawn) return;
    try { localStorage.setItem(SAVED_WEIGHT, String(oz)); } catch (e) { /* private window */ }

    var labels = [];
    for (var i = 0; i < copies; i++) labels.push(drawn.lines);
    var done = 0;
    printing = true;
    stopAsked = false;
    progress = 'Printing 1 of ' + copies + '…';
    say('');
    render();
    try {
      await link.print(labels, function (n) {
        done = n;
        if (n < copies && !stopAsked) progress = 'Printing ' + (n + 1) + ' of ' + copies + '…';
        render();
      }, function () { return stopAsked; });
      say(done < copies ? 'Stopped. Printed ' + done + ' of ' + labelsWord(copies) + '.' : 'Printed ' + labelsWord(done) + '.');
    } catch (e) {
      var words = e.message + ' Printed ' + done + ' of ' + labelsWord(copies) + '.';
      // A run that breaks part way leaves a chained label short of the cutter.
      if (done > 0 && done < copies) words += ' ' + STRIP_INSIDE;
      say(words, true);
      try {
        await link.refresh();
      } catch (e2) {
        await dropLink();
      }
    }
    printing = false;
    stopAsked = false;
    render();
  }

  // ── start ───────────────────────────────────────────────────────────────────────────────────

  try {
    var saved = readOunces(localStorage.getItem(SAVED_WEIGHT) || '');
    if (saved != null) el.weight.value = String(saved);
  } catch (e) { /* private window */ }

  // One press for each style this computer has the face for, its name set in its own lettering.
  var offered = STYLES.filter(function (st) { return !st.needs || hasFace(st.needs); });
  // The page opens on the style last picked here; with none picked yet, on the favourite; failing both, on the first.
  var remembered = null;
  try { remembered = styleById(localStorage.getItem(SAVED_STYLE)); } catch (e) { /* private window */ }
  var favourite = offered.find(function (st) { return st.favourite; });
  style = offered.indexOf(remembered) >= 0 ? remembered : favourite || offered[0];
  offered.forEach(function (st) {
    var label = document.createElement('label');
    label.className = st.favourite ? 'style-pick is-favourite' : 'style-pick';
    if (st.favourite) label.title = 'Cassie’s favourite';
    var input = document.createElement('input');
    input.type = 'radio';
    input.name = 'style';
    input.value = st.id;
    input.checked = st === style;
    input.addEventListener('change', function () {
      style = st;
      try { localStorage.setItem(SAVED_STYLE, st.id); } catch (e) { /* private window */ }
      render();
    });
    var name = document.createElement('span');
    name.textContent = st.name;
    name.style.font = st.lines[0][0] + ' ' + (1.2 * (st.topSize || 1)).toFixed(2) + 'rem ' + st.lines[0][1];
    label.appendChild(input);
    label.appendChild(name);
    el.styles.appendChild(label);
  });

  el.weight.addEventListener('input', render);
  el.copies.addEventListener('input', render);
  el.connect.addEventListener('click', function () { connect(true); });
  el.print.addEventListener('click', print);
  el.stop.addEventListener('click', function () { stopAsked = true; render(); });

  var api = usb();
  if (api && api.addEventListener) {
    // Plugged in or switched on: a printer Chrome already knows connects by itself.
    api.addEventListener('connect', function () { connect(false); });
    api.addEventListener('disconnect', function (ev) {
      if (!link || ev.device !== link.device) return;
      link = null;
      if (!printing) { say('The printer was unplugged or switched off.', true); render(); }
    });
  }

  render();
  // The fonts may not be ready on the first draw; draw again once they are.
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(render);
  connect(false);
})();
