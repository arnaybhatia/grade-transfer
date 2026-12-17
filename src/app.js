/* Grade Transfer page: everything the user sees. All grading logic lives in engine.js. */
(function () {
  'use strict';
  const GB = window.GB;
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STORE = 'grade-transfer-setup-v1';
  const STEPS = [['roster', 'Class list'], ['files', 'Score files'], ['formula', 'Course grade'], ['bonus', 'Bonus'],
    ['scale', 'Letter grades'], ['review', 'Review'], ['export', 'Send to Canvas']];
  const stepName = id => (STEPS.find(s => s[0] === id) || ['', id])[1];
  const pct = v => (v == null ? '–' : GB.fmt(v * 100, 1) + '%');
  const num = (v, d) => (v == null ? '–' : GB.fmt(v, d == null ? 2 : d));
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');

  const S = {
    step: 'roster', welcome: true, rosterName: '', rosterTable: null, roster: null, files: {}, excluded: {},
    scheme: null, res: null, rosterRows: null, restoredAt: null, save: { on: false, asked: false, at: null, error: false, gen: 0 },
    ui: { sort: { k: 'name', d: 1 }, q: '', filter: 'all', picker: null, pickQ: '', pickAll: false }
  };

  /* ================= light and dark ================= */
  const THEME_KEY = 'grade-transfer-theme';
  let themeMem = 'auto';
  try { const t = localStorage.getItem(THEME_KEY); if (t === 'light' || t === 'dark') themeMem = t; } catch (e) { /* storage unavailable */ }
  function applyTheme() {
    const dark = themeMem === 'dark' || (themeMem === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const b = $('#themeBtn');
    if (b) b.textContent = 'Theme: ' + (themeMem === 'auto' ? 'Auto' : themeMem === 'dark' ? 'Dark' : 'Light');
  }
  if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());

  /* ================= setup (no student data) ================= */

  /** Read a setup saved by this or any earlier version (see GB.readSetup). Notes for the user are collected in `notes`. */
  function normalizeScheme(o, notes) {
    const got = GB.readSetup(o);
    if (notes) got.notes.forEach(n => notes.push(n));
    return got.scheme;
  }
  function showNotes(title, notes) { if (notes && notes.length) dialog(title, '<ul>' + notes.map(n => '<li>' + esc(n) + '</li>').join('') + '</ul>'); }
  // The remembered setup is rules only: answers about one class's data are left out, exactly as in a saved setup file.
  function persist() { try { localStorage.setItem(STORE, JSON.stringify(GB.packSetup(S.scheme))); } catch (e) { /* storage may be unavailable */ } }
  function restore() {
    try { const raw = localStorage.getItem(STORE); if (raw) { S.scheme = normalizeScheme(JSON.parse(raw)); S.welcome = false; return; } } catch (e) { /* ignore */ }
    S.scheme = GB.blankScheme();
  }
  const slotOf = id => S.scheme.slots.find(s => s.id === id);
  const stateForEngine = () => ({ rosterTable: S.rosterTable, roster: S.roster, files: S.files, excluded: S.excluded, scheme: S.scheme });

  /* ================= saving work in this browser ================= */
  /* The opened files and every answer are kept in this browser's own storage on this computer,
     so closing the page does not lose work. Nothing is sent anywhere. */
  const AUTOSAVE_PREF = 'grade-transfer-autosave', SESSION_LS = 'grade-transfer-session-v1';
  function idb(mode, fn) {
    return new Promise((resolve, reject) => {
      let req;
      try { req = indexedDB.open('grade-transfer', 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        try {
          const tx = db.transaction('kv', mode), r = fn(tx.objectStore('kv'));
          tx.oncomplete = () => { db.close(); resolve(r.result); };
          tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
        } catch (e) { db.close(); reject(e); }
      };
    });
  }
  async function storeWrite(v) {
    try { await idb('readwrite', s => s.put(v, 'session')); try { localStorage.removeItem(SESSION_LS); } catch (e) { /* ignore */ } }
    catch (e) { localStorage.setItem(SESSION_LS, JSON.stringify(v)); }
  }
  async function storeRead() {
    try { const v = await idb('readonly', s => s.get('session')); if (v) return v; } catch (e) { /* fall through */ }
    try { const raw = localStorage.getItem(SESSION_LS); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }
  async function storeErase() {
    try { await idb('readwrite', s => s.delete('session')); } catch (e) { /* ignore */ }
    try { localStorage.removeItem(SESSION_LS); } catch (e) { /* ignore */ }
  }
  const hasWork = () => !!S.roster || Object.keys(S.files).length > 0;
  function snapshot() {
    const files = {};
    Object.keys(S.files).forEach(id => { const f = S.files[id]; files[id] = { name: f.name, rows: f.rows, manual: f.manual }; });
    return { v: 1, at: Date.now(), step: S.step, rosterName: S.rosterName, rosterRows: S.rosterRows, rosterBom: !!S.rosterBom, files, excluded: S.excluded, scheme: S.scheme };
  }
  let saveTimer = null;
  function eraseSaved() { S.save.gen++; clearTimeout(saveTimer); saveTimer = null; S.save.at = null; S.save.error = false; return storeErase(); }
  function saveSoon() {
    if (S.save.on && hasWork()) { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 500); }
    else if (S.save.at) eraseSaved();
    showSaveStatus();
  }
  async function saveNow() {
    clearTimeout(saveTimer); saveTimer = null;
    if (!S.save.on || !hasWork()) return;
    const gen = S.save.gen;
    try {
      const snap = JSON.parse(JSON.stringify(GB.packWork(snapshot())));
      await storeWrite(snap);
      if (gen !== S.save.gen) { await storeErase(); return; }
      S.save.at = snap.at; S.save.error = false;
    } catch (e) { S.save.error = true; }
    showSaveStatus();
  }
  const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  function showSaveStatus() {
    const el = $('#saveStatus');
    if (!el) return;
    $('#saveText').textContent = !S.save.asked ? 'Autosave: not chosen' : !S.save.on ? 'Autosave is off' : S.save.error ? 'Could not save' : (S.save.at && hasWork()) ? 'Saved at ' + clock(S.save.at) : 'Autosave is on';
    el.dataset.state = !S.save.on ? 'off' : S.save.error ? 'error' : 'on';
  }
  /** Open a work file or autosaved session from this or any earlier version (see GB.readWork). Throws when it is not usable. */
  function applySession(raw, notes) {
    const got = GB.readWork(raw), x = got.session;
    // Whatever is open stays exactly as it is unless the new work loads completely.
    const before = { scheme: S.scheme, files: S.files, rosterName: S.rosterName, rosterTable: S.rosterTable, roster: S.roster, rosterRows: S.rosterRows, rosterBom: S.rosterBom, excluded: S.excluded };
    let ok = false;
    try {
      S.scheme = x.scheme; S.files = {};
      S.rosterName = ''; S.rosterTable = null; S.roster = null; S.rosterRows = null; S.excluded = {}; S.rosterBom = false;
      if (x.rosterRows) { loadRoster(x.rosterName, x.rosterRows, true); S.rosterBom = !!x.rosterBom; }
      Object.keys(x.files).forEach(id => { const f = x.files[id]; if (slotOf(id) && loadSlot(id, f.name, f.rows, true)) S.files[id].manual = f.manual; });
      if (S.roster) S.excluded = x.excluded;
      ok = hasWork();
    } finally { if (!ok) Object.assign(S, before); }
    if (!ok) return false;
    if (notes) got.notes.forEach(n => notes.push(n));
    S.step = STEPS.some(q => q[0] === x.step) ? x.step : 'roster';
    S.welcome = false; S.save.at = x.at || null; S.restoredAt = x.at || Date.now();
    return true;
  }
  function loadSetup(data) {
    const notes = [];
    S.scheme = normalizeScheme(data, notes); S.welcome = false;
    if (S.roster) relinkExport();
    Object.keys(S.files).forEach(id => {
      if (!slotOf(id)) { delete S.files[id]; return; }
      // The file on screen was read with a header row the person saw. The setup's remembered row was for last term's file.
      const t = S.files[id].table;
      slotOf(id).headerRow = t.guessed ? null : t.headerRow;
      autoKey(id); autoValue(id);
    });
    refresh();
    showNotes('Your setup is loaded, with a note', notes);
  }
  /** How much was decided by hand about one file: hand matches, rows set aside, answered questions. */
  function decidedAbout(id) {
    const f = S.files[id];
    if (!f) return 0;
    // exactly what GB.dropAnswersFor would forget, worked out on a copy
    const copy = JSON.parse(JSON.stringify({ acks: S.scheme.acks || {}, slots: S.scheme.slots, components: S.scheme.components, bonus: S.scheme.bonus }));
    const before = Object.keys(copy.acks).length, hadDup = !!(slotOf(id) && slotOf(id).dupPolicy) && !copy.acks['duprows:' + id];      // the choice and its confirmation are one decision
    GB.dropAnswersFor(copy, id);
    return Object.keys(f.manual || {}).length + (before - Object.keys(copy.acks).length) + (hadDup ? 1 : 0);
  }
  /** Run go() at once when nothing would be lost; otherwise ask first. */
  function guardFile(id, what, go) {
    const n = decidedAbout(id);
    if (!n) return go();
    S.ui.pendingGo = go;
    dialog(what + '?', '<p>That matches this file to the class again from scratch. <b>' + plural(n, 'thing') + '</b> you decided by hand for this file (rows matched or set aside, confirmed questions, which duplicate row counts) will be forgotten.</p>' +
      '<div class="row mt">' + btn('Leave it as it is', 'closeDlg', {}, 'primary') + btn('Go ahead', 'guardGo') + '</div>');
  }
  function openWork(data) {
    const notes = [];
    try {
      if (!applySession(data, notes)) { dialog('That work file could not be opened', '<p>It has no class list or score files in it. Nothing was changed.</p>'); return; }
    } catch (err) { dialog('That work file could not be opened', '<p>' + esc(err.message) + '</p><p class="mt">Nothing was changed.</p>'); return; }
    S.restoredAt = null;
    refresh();
    showNotes('Your work is open, with a note', notes);
  }

  /* ================= reading files ================= */

  async function readXlsx(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf), td = new TextDecoder();
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65600); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('This file is not a readable Excel workbook.');
    const count = dv.getUint16(eocd + 10, true);
    let off = dv.getUint32(eocd + 16, true);
    const entries = {};
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      const nlen = dv.getUint16(off + 28, true), elen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true);
      entries[td.decode(u8.subarray(off + 46, off + 46 + nlen))] = { method: dv.getUint16(off + 10, true), csize: dv.getUint32(off + 20, true), lho: dv.getUint32(off + 42, true) };
      off += 46 + nlen + elen + clen;
    }
    async function file(name) {
      const e = entries[name];
      if (!e) return null;
      const start = e.lho + 30 + dv.getUint16(e.lho + 26, true) + dv.getUint16(e.lho + 28, true);
      const data = u8.subarray(start, start + e.csize);
      if (e.method === 0) return td.decode(data);
      if (e.method !== 8) throw new Error('This workbook uses a compression this page cannot read. Save it as CSV instead.');
      return await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    const xml = s => new DOMParser().parseFromString(s, 'application/xml');
    const wbText = await file('xl/workbook.xml');
    if (!wbText) throw new Error('This file is not an Excel workbook.');
    const rels = {};
    const relText = await file('xl/_rels/workbook.xml.rels');
    if (relText) for (const r of xml(relText).getElementsByTagName('Relationship')) rels[r.getAttribute('Id')] = r.getAttribute('Target');
    const shared = [];
    const ssText = await file('xl/sharedStrings.xml');
    if (ssText) for (const si of xml(ssText).getElementsByTagName('si')) {
      let t = '';
      for (const node of si.getElementsByTagName('t')) if (node.parentNode.localName !== 'rPh') t += node.textContent;
      shared.push(t);
    }
    // Excel keeps a cell shown as "85%" as the number 0.85 plus a percent format. Find which cell styles are percentages.
    const pctStyle = [];
    const stText = await file('xl/styles.xml');
    if (stText) {
      const st = xml(stText), codes = {};
      for (const nf of st.getElementsByTagName('numFmt')) codes[nf.getAttribute('numFmtId')] = nf.getAttribute('formatCode');
      const xfs = st.getElementsByTagName('cellXfs')[0];
      if (xfs) for (const xf of Array.from(xfs.children).filter(x => x.localName === 'xf')) {
        const id = xf.getAttribute('numFmtId');
        pctStyle.push(GB.isPercentFormat(id, codes[id]));
      }
    }
    const colOf = ref => { let c = 0; for (const ch of ref) { const k = ch.charCodeAt(0); if (k >= 65 && k <= 90) c = c * 26 + (k - 64); else break; } return c - 1; };
    const sheets = [];
    for (const sh of xml(wbText).getElementsByTagName('sheet')) {
      const rid = sh.getAttribute('r:id') || sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      let target = rels[rid];
      if (!target) continue;
      target = target.replace(/^\//, '');
      if (target.indexOf('xl/') !== 0) target = 'xl/' + target;
      const text = await file(target);
      if (!text) continue;
      const rows = [];
      for (const rowEl of xml(text).getElementsByTagName('row')) {
        const rn = Number(rowEl.getAttribute('r'));
        const r = rn > 0 ? rn - 1 : rows.length;
        const out = rows[r] = rows[r] || [];
        let ci = 0;
        for (const c of rowEl.getElementsByTagName('c')) {
          const ref = c.getAttribute('r');
          if (ref) ci = colOf(ref);
          const t = c.getAttribute('t'), vEl = c.getElementsByTagName('v')[0];
          let val = '';
          if (t === 'inlineStr') val = Array.from(c.getElementsByTagName('t')).map(x => x.textContent).join('');
          else if (vEl) {
            val = vEl.textContent;
            if (t === 's') {
              // The cell points at an entry in the workbook's list of texts. A pointer to nothing means the file is
              // damaged, and reading it as an empty cell would turn a name or a score into a blank.
              const k = val.trim();
              if (!/^\d+$/.test(k) || Number(k) >= shared.length) {
                throw new Error('This workbook is damaged: on sheet "' + (sh.getAttribute('name') || 'Sheet') + '", cell ' + (ref || 'in row ' + (r + 1)) +
                  ' points at text that is not in the file. Open it in Excel, save it again, and add the new copy.');
              }
              val = shared[Number(k)];
            }
            else if (t === 'b') val = val === '1' ? 'TRUE' : 'FALSE';
            else if (!t || t === 'n') {
              const x = Number(val);
              if (val.trim() !== '' && isFinite(x)) val = pctStyle[Number(c.getAttribute('s'))] ? GB.percentText(x) : String(x);
            }
          } else if (c.getElementsByTagName('f')[0]) val = '#NO SAVED VALUE';   // a formula Excel never calculated: must not read as an empty score
          out[ci++] = val;
        }
      }
      const full = [];
      for (let i = 0; i < rows.length; i++) full.push(rows[i] ? Array.from(rows[i], x => (x == null ? '' : x)) : []);
      // Formatting far below or beside the data makes Excel record empty rows and cells. They are not data.
      full.forEach(r => { while (r.length && String(r[r.length - 1]).trim() === '') r.pop(); });
      while (full.length && !full[full.length - 1].length) full.pop();
      sheets.push({ name: sh.getAttribute('name') || 'Sheet', rows: full });
    }
    return sheets;
  }

  async function readAny(file) {
    const name = file.name.toLowerCase();
    if (/\.xls$/.test(name)) throw new Error('Old .xls files cannot be read. Open it in Excel and save it as .xlsx or .csv.');
    const buf = await file.arrayBuffer();
    const u8 = new Uint8Array(buf);
    if (!u8.length) throw new Error('The file is empty.');
    if (u8[0] === 0x50 && u8[1] === 0x4b) return await readXlsx(buf);
    let text, western = false;
    if (u8[0] === 0xff && u8[1] === 0xfe) text = new TextDecoder('utf-16le').decode(buf);
    else if (u8[0] === 0xfe && u8[1] === 0xff) text = new TextDecoder('utf-16be').decode(buf);
    else {
      // Almost every export is UTF-8. A CSV saved by Excel on Windows may be in the older Western encoding instead;
      // reading that as UTF-8 would turn every accented letter into a question mark and break name matching.
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
      catch (e) { text = new TextDecoder('windows-1252').decode(buf); western = true; }
    }
    const p = GB.parseDelimited(text);
    if (p.unterminatedQuote) throw new Error('A quotation mark in this file is never closed, so it cannot be read safely. Export it again.');
    return [{ name: file.name, rows: p.rows, bom: u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf, western }];
  }

  function chooseSheet(sheets) {
    const useful = sheets.filter(s => s.rows.some(r => r.some(c => String(c).trim() !== '')));
    if (!useful.length) return Promise.reject(new Error('The file has no data in it.'));
    if (useful.length === 1) return Promise.resolve(useful[0]);
    return new Promise(resolve => {
      dialog('Which sheet?', '<p class="muted">This workbook has several sheets. Pick the one to use.</p><div class="welcome mt">' +
        useful.map((s, i) => '<button data-sheet="' + i + '"><b>' + esc(s.name) + '</b><span>' + plural(s.rows.filter(r => r.some(c => String(c).trim() !== '')).length, 'row') + '</span></button>').join('') + '</div>');
      $('#dlg').onclick = e => { const b = e.target.closest('[data-sheet]'); if (b) { $('#dlg').onclick = null; $('#dlg').close(); resolve(useful[Number(b.dataset.sheet)]); } };
    });
  }

  async function takeFile(target, file) {
    try {
      const sheet = await chooseSheet(await readAny(file));
      accept(target, file.name + (sheet.name !== file.name ? ' – ' + sheet.name : '') + (sheet.western ? ' (not UTF-8: read as Western Windows text, check accented names)' : ''), sheet.rows, sheet.bom);
    } catch (e) { dialog('That file could not be read', '<p>' + esc(e.message) + '</p>'); }
  }

  function accept(target, name, rows, bom) {
    const ok = target === 'roster' ? loadRoster(name, rows) : loadSlot(target, name, rows);
    if (!ok) { dialog('That file could not be read', '<p>It has no data in it.</p>'); return; }
    if (target === 'roster') S.rosterBom = !!bom;        // the upload file starts the way the export did
    S.welcome = false;
    refresh();
  }

  /* ================= loading data into the state ================= */

  /** keep = true only when reopening saved work, where the saved answers still describe these same files. */
  function loadRoster(name, rows, keep) {
    const t = GB.makeTable(rows, 1);
    if (!t) return false;
    if (!keep) { S.scheme.acks = {}; S.scheme.slots.forEach(x => { x.dupPolicy = null; }); }      // a different class list makes every earlier answer stale
    S.rosterName = name; S.rosterRows = rows; S.rosterTable = t; S.roster = GB.analyzeCanvas(t); S.rosterBom = false;
    S.excluded = {};
    S.roster.students.forEach(s => { if (s.isTest) S.excluded[s.i] = true; });
    Object.keys(S.files).forEach(id => { S.files[id].manual = {}; autoKey(id); });
    relinkExport();
    return true;
  }

  function loadSlot(id, name, rows, keep) {
    const slot = slotOf(id);
    // Answers about the old file do not apply to the new one. That includes which row holds the column names:
    // a remembered "row 2" would swallow the first student of a file that has no title row.
    if (!keep) { GB.dropAnswersFor(S.scheme, id); slot.headerRow = null; }
    const t = GB.makeTable(rows, slot.headerRow == null ? null : slot.headerRow);
    if (!t) return false;
    S.files[id] = { name, rows, table: t, an: GB.analyzeSource(t), manual: {} };
    autoKey(id); autoValue(id);
    return true;
  }

  function autoKey(id) {
    const slot = slotOf(id), f = S.files[id];
    if (!S.roster || !f) return;
    const valid = slot.keyHeaders && slot.keyHeaders.length && slot.keyField && slot.keyHeaders.every(h => f.table.headers.indexOf(h) >= 0);
    if (valid) return;
    slot.keyHeaders = null; slot.keyField = null;
    if (GB.headerLooksLikeData(f.table, S.roster)) return;   // do not pick columns named after a student: the page asks about the header row first
    const best = GB.suggestKey(S.roster, f.table)[0];
    if (best && best.students >= 0.5 * Math.min(S.roster.students.length, f.table.body.length)) {
      slot.keyHeaders = best.keyCols.map(c => f.table.headers[c]); slot.keyField = best.field;
    }
  }

  function autoValue(id) {
    const f = S.files[id];
    S.scheme.bonus.items.forEach(b => {
      if (b.slot !== id || b.type !== 'lookup') return;
      if (b.valueHeader && f.table.headers.indexOf(b.valueHeader) >= 0) return;
      b.valueHeader = null;          // the setup's column is not in this file: the page asks which column holds the points
    });
  }

  function relinkExport() { GB.relinkExport(S.scheme, S.roster); }

  function loadSample() {
    const d = GB.sampleData();
    S.scheme = GB.templateScheme(); S.files = {};
    loadRoster('canvas_gradebook_SAMPLE.csv', d.canvas);
    loadSlot('gs', 'gradescope_all_assignments_SAMPLE.csv', d.gradescope);
    loadSlot('final', 'gradescope_final_exam_SAMPLE.csv', d.final);
    loadSlot('sec', 'section_attendance_SAMPLE.csv', d.sections);
    loadSlot('jam', 'review_sessions_SAMPLE.csv', d.jam);
    S.scheme.bonus.items.forEach(b => { if (b.type === 'lookup' && b.slot === 'sec') b.valueHeader = 'Section points'; });      // the sample knows its own sheet
    const map =[['Homework (30%)', 'component', 'HW'], ['Midterm 1 (for information)', 'component', 'MT1'], ['Best of midterms (15%)', 'component', 'BEST'],
      ['Midterm 2 (25%)', 'component', 'MT2'], ['Final Exam (30%)', 'component', 'FINAL'], ['Course grade (percentage)', 'percent'],
      ['Course letter (without bonus)', 'letter'], ['Course letter (with bonus)', 'finalLetter']];
    S.scheme.export = map.map(([n, kind, comp]) => {
      const a = S.roster.assignments.find(x => x.name === n);
      return { name: a.header, c: a.c, canvasPoints: a.points, isNew: false, kind, comp: comp || null, outOf: a.points > 0 ? a.points : null };
    });
    S.welcome = false; S.step = 'files';
    refresh();
  }

  /* ================= small HTML builders ================= */

  const btn = (label, act, data, cls) => '<button class="btn ' + (cls || '') + '" data-act="' + act + '"' +
    Object.keys(data || {}).map(k => ' data-' + k + '="' + esc(data[k]) + '"').join('') + '>' + esc(label) + '</button>';
  const opt = (value, label, cur) => '<option value="' + esc(value) + '"' + (String(value) === String(cur == null ? '' : cur) ? ' selected' : '') + '>' + esc(label) + '</option>';
  const field = (label, inner, cls) => '<label class="f ' + (cls || '') + '"><span>' + esc(label) + '</span>' + inner + '</label>';
  const inp = (path, value, o) => '<input ' + ((o && o.type) ? 'type="' + o.type + '" ' : '') + 'class="' + ((o && o.cls) || '') + '" data-set="' + path + '"' +
    ((o && o.num) ? ' data-num inputmode="decimal"' : '') + ((o && o.nul) ? ' data-null' : '') + ((o && o.ph) ? ' placeholder="' + esc(o.ph) + '"' : '') +
    ((o && o.title) ? ' title="' + esc(o.title) + '"' : '') + ' value="' + esc(value == null ? '' : value) + '">';
  const head = (title, lead) => { S.ui.head = { title, lead }; return ''; };
  const dropzone = (target, title, hint) => '<label class="drop" tabindex="0" data-drop="' + esc(target) + '"><span class="up" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18"><path d="M10 13.5V4.5M6.5 7.8L10 4.3l3.5 3.5M4.5 13.5v1.2c0 .7.6 1.3 1.3 1.3h8.4c.7 0 1.3-.6 1.3-1.3v-1.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span><b>' + esc(title) + '</b><span class="muted">' + hint +
    '</span><input type="file" data-file="' + esc(target) + '" accept=".csv,.tsv,.txt,.xlsx,.xlsm"></label>' +
    '<div class="small mt">' + btn('Or paste cells copied from a spreadsheet', 'paste', { target }, 'ghost') + '</div>';

  function dialog(title, body) {
    const d = $('#dlg');
    d.onclick = null;
    d.innerHTML = '<div class="dlg-head"><h3>' + esc(title) + '</h3>' + btn('Close', 'closeDlg') + '</div><div class="dlg-body">' + body + '</div>';
    if (!d.open) d.showModal();
  }

  const sym = (inner, cls, size) => '<svg class="sym ' + cls + '" viewBox="0 0 20 20" width="' + (size || 20) + '" height="' + (size || 20) + '" aria-hidden="true">' + inner + '</svg>';
  const SYM = {
    block: s => sym('<circle cx="10" cy="10" r="9"/><rect class="g" x="9" y="4.8" width="2" height="6.8" rx="1"/><circle class="g" cx="10" cy="14.3" r="1.2"/>', 'red', s),
    warn: s => sym('<path d="M10 1.6c.75 0 1.4.4 1.78 1.05l6.9 12.1c.75 1.3-.2 2.95-1.78 2.95H3.1c-1.58 0-2.53-1.65-1.78-2.95l6.9-12.1C8.6 2 9.25 1.6 10 1.6z"/><rect class="g" x="9" y="6.6" width="2" height="5.8" rx="1"/><circle class="g" cx="10" cy="14.7" r="1.15"/>', 'orange', s),
    info: s => sym('<circle cx="10" cy="10" r="9"/><circle class="g" cx="10" cy="5.9" r="1.2"/><rect class="g" x="9" y="8.5" width="2" height="6.6" rx="1"/>', 'gray', s),
    part: s => sym('<circle cx="10" cy="10" r="9"/><circle class="g" cx="6" cy="10" r="1.4"/><circle class="g" cx="10" cy="10" r="1.4"/><circle class="g" cx="14" cy="10" r="1.4"/>', 'orange', s),
    good: s => sym('<circle cx="10" cy="10" r="9"/><path class="s" d="M5.9 10.4l2.8 2.8 5.5-6.1"/>', 'green', s)
  };
  const ICON = { block: [SYM.block(), 'Needs an answer'], warn: [SYM.warn(), 'Please confirm'], info: [SYM.info(), 'For your information'] };
  function issueHtml(is, here) {
    const pre = is.key.split(':')[0];
    const a = [];
    if (is.level === 'warn') a.push(btn('Confirm', 'ack', { key: is.key }, 'primary'));
    if (pre === 'unmatched') a.push(btn('Mark all ' + is.rows.length + ' as not in this class', 'ignoreAll', { slot: is.slot }));
    if (pre === 'missing' && is.graded) a.push(btn('Leave them out of the upload instead', 'excludeMissing', { slot: is.slot }));
    if (pre === 'header') a.push(btn('No, this sheet has no column names', 'headerNone', { slot: is.slot }, 'primary'), btn('Yes, that row is the column names', 'headerYes', { slot: is.slot }));
    if (pre === 'nofile') a.push(btn('Not done yet', 'absentPending', { slot: is.slot }, 'primary'), btn('Count it as 0', 'absentZero', { slot: is.slot }));
    if (pre === 'absent') a.push(btn('Undo', 'absentUndo', { slot: is.slot }));
    if (pre === 'bad' && is.ackable) a.push(btn('Count those cells as zero', 'ack', { key: is.key }));
    if (is.key === 'bump-lowest') a.push(btn('Yes, lift it', 'bumpLowest', { v: '1' }, 'primary'), btn('No, it stays', 'bumpLowest', { v: '0' }));
    if (is.question === 'crule-lowest') a.push(btn('Yes, lift it', 'ruleLowest', { n: is.rule, v: '1' }, 'primary'), btn('No, it stays', 'ruleLowest', { n: is.rule, v: '0' }));
    if (is.key === 'test-student') a.push(btn('Leave it out', 'excludeTest'));
    if (is.students && is.students.length) a.push(btn('Show who', 'showStudents', { key: is.key }));
    if (is.step !== here && is.step !== 'review') a.push(btn('Go to "' + stepName(is.step) + '"', 'go', { step: is.step }));
    return '<div class="issue ' + is.level + '"><div class="ico">' + ICON[is.level][0] + '</div><div><div class="kind">' + ICON[is.level][1] +
      '</div><div class="title">' + esc(is.title) + '</div>' + (is.detail ? '<div class="detail">' + esc(is.detail) + '</div>' : '') +
      (a.length ? '<div class="acts">' + a.join('') + '</div>' : '') + '</div></div>';
  }
  const rank = { block: 0, warn: 1, info: 2 };
  function issuesFor(step, skip) {
    return S.res.issues.filter(i => i.step === step && !(skip && skip.indexOf(i.key.split(':')[0]) >= 0))
      .sort((a, b) => rank[a.level] - rank[b.level]).map(i => issueHtml(i, step)).join('');
  }
  function openQuestions(here) {
    const list = S.res.issues.filter(i => i.level !== 'info').sort((a, b) => rank[a.level] - rank[b.level]);
    if (!list.length) return '';
    return '<div class="card"><h3>' + plural(list.length, 'open question') + ' before grades can be sent</h3>' + list.map(i => issueHtml(i, here)).join('') + '</div>';
  }

  /* ================= navigation ================= */

  const CHECK = '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 6.4l2.3 2.3 4.7-5.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function renderNav() {
    $('#nav').innerHTML = STEPS.map(([id, label], n) => {
      const mine = S.res.issues.filter(i => i.step === id && i.key !== 'no-roster');
      const b = mine.filter(i => i.level === 'block').length, w = mine.filter(i => i.level === 'warn').length;
      let state = 'todo', note = '', dot = String(n + 1);
      if (b) { state = 'bad'; note = b + ' to answer'; dot = '!'; }
      else if (w) { state = 'warn'; note = w + ' to confirm'; dot = '!'; }
      else if (S.roster && S.res.notDone && S.res.notDone.length && (id === 'files' || (id === 'export' && S.res.readyExceptNotDone))) {
        state = 'part'; dot = '\u2026';
        note = id === 'files' ? plural(S.res.notDone.length, 'file') + ' not done yet' : 'not everything is done';
      }
      else if (S.roster && (id !== 'export' || S.res.ready)) { state = 'done'; dot = CHECK; }
      return '<button class="st ' + state + '" data-act="go" data-step="' + id + '"' + (S.step === id ? ' aria-current="step"' : '') + '><span class="dot">' + dot +
        '</span><span class="st-text"><span class="st-name">' + label + '</span>' + (note ? '<span class="st-note">' + note + '</span>' : '') + '</span></button>';
    }).join('');
  }

  function slotPill(id) {
    const lk = S.res.links[id];
    const open = S.res.issues.filter(x => x.slot === id && x.level !== 'info');
    if (open.length) return '<span class="pill ' + (open.some(x => x.level === 'block') ? 'bad' : 'warn') + '">' + plural(open.length, 'thing') + ' to sort out</span>';
    if (lk) return '<span class="pill ok">' + plural(lk.rowsByStudent.size, 'student') + ' matched</span>';
    return '';
  }

  function weightsCard(wsum) {
    const parts = S.scheme.components.filter(c => Number(c.weight) > 0);
    if (!parts.length) return '';
    let bar = '<div class="wbar" role="img" aria-label="How the weights add up">';
    parts.forEach(c => {
      const w = Number(c.weight);
      bar += '<div class="wseg" style="flex:' + w + ' 1 0" data-tip="' + esc((c.name || c.id) + ': ' + num(w, 2) + '% of the grade') + '"><span>' + esc(c.id) + '</span><b>' + num(w, 2) + '%</b></div>';
    });
    if (wsum < 100 - 1e-6) bar += '<div class="wseg empty" style="flex:' + (100 - wsum) + ' 1 0" data-tip="' + esc('Not assigned: ' + num(100 - wsum, 2) + '%') + '"><span>not assigned</span></div>';
    return '<div class="card"><div class="row mid"><h3 class="grow" style="margin:0">How the grade adds up</h3><span class="bar-total">' + num(wsum, 4) + '% in total</span></div>' + bar + '</div></div>';
  }

  /* ================= step 1: class list ================= */

  function viewRoster() {
    let h = head('Class list', 'Start with the gradebook export from Canvas. It is the list of students everything else is matched against, and the same file goes back to Canvas at the end.');
    if (S.welcome && !S.roster) {
      h += '<div class="card"><h3>How do you want to start?</h3><div class="welcome">' +
        '<button data-act="sample"><b>Try it with made-up data</b><span>Loads a pretend class of 72 so you can see every step first.</span></button>' +
        '<button data-act="useTemplate"><b>Use the example setup</b><span>Homework, two midterms, a final and a bonus that can raise the letter. Change anything.</span></button>' +
        '<button data-act="useBlank"><b>Start from nothing</b><span>Describe your own grading from scratch.</span></button>' +
        '<label style="cursor:pointer"><button data-act="pickSetup"><b>Open a saved setup</b><span>A setup file you saved in an earlier term.</span></button></label></div></div>';
    }
    h += issuesFor('roster', ['no-roster']);
    if (!S.roster) {
      return h + '<div class="card"><h3>Canvas gradebook export</h3>' + dropzone('roster', 'Drop the Canvas export here, or click to choose it',
        'In Canvas: Grades, then Export, then Export Entire Gradebook.') + '</div>';
    }
    const r = S.roster, kept = r.students.filter(s => !S.excluded[s.i]).length;
    const sections = Object.create(null);
    r.students.forEach(s => { if (!S.excluded[s.i]) sections[s.section || '(no section)'] = (sections[s.section || '(no section)'] || 0) + 1; });
    const idNames = { id: 'ID', sisUserId: 'SIS User ID', sisLoginId: 'SIS Login ID', integrationId: 'Integration ID' };
    const have = Object.keys(idNames).filter(k => r.cols[k] >= 0 && r.students.some(s => s.ids[k])).map(k => idNames[k]);
    const writable = r.assignments.filter(a => !a.readOnly && !a.blankHeader);
    h += '<div class="card"><div class="row mid"><h3 class="grow" style="margin:0">' + esc(S.rosterName) + '</h3>' + btn('Use a different file', 'clearRoster') + '</div>' +
      '<dl class="kv mt"><dt>Students</dt><dd>' + kept + (r.students.length - kept ? ' (plus ' + (r.students.length - kept) + ' left out: ' + esc(r.students.filter(x => S.excluded[x.i]).slice(0, 4).map(x => x.name + (x.isTest ? ', the Canvas test student' : '')).join('; ')) +
        (r.students.length - kept > 4 ? '; ...' : '') + ')' : '') + '</dd>' +
      '<dt>Sections</dt><dd>' + Object.keys(sections).map(k => esc(k) + ': ' + sections[k]).join(', ') + '</dd>' +
      '<dt>Student IDs found</dt><dd>' + (have.length ? have.join(', ') : 'none') + '</dd>' +
      '<dt>Grade columns</dt><dd>' + writable.length + ' that can be changed, ' + r.assignments.filter(a => a.readOnly).length + ' read-only totals</dd>' +
      '<dt>Points Possible row</dt><dd>' + (r.pointsRow >= 0 ? 'found' : 'not found') + '</dd></dl>' +
      '<details class="nums"><summary>Show the class list</summary><div class="scroll tall mt"><table><thead><tr><th>In upload</th><th>Student</th><th>SIS Login ID</th><th>SIS User ID</th><th>Section</th></tr></thead><tbody>' +
      r.students.map(s => '<tr class="' + (S.excluded[s.i] ? 'out' : '') + '"><td><input type="checkbox" data-change="include" data-i="' + s.i + '"' + (S.excluded[s.i] ? '' : ' checked') + ' aria-label="Include ' + esc(s.name) + '"></td><td>' +
        esc(s.name) + (s.isTest ? ' <span class="tag">Canvas test student</span>' : '') + '</td><td>' + esc(s.ids.sisLoginId) + '</td><td>' + esc(s.ids.sisUserId) + '</td><td>' + esc(s.section) + '</td></tr>').join('') +
      '</tbody></table></div></details></div>';
    return h;
  }

  /* ================= step 2: score files ================= */

  function usedBy(id) {
    const out = [];
    S.scheme.components.forEach(c => { if (c.type === 'columns' && c.slot === id) out.push(c.name || c.id); });
    S.scheme.bonus.items.forEach(b => { if (b.slot === id) out.push('Bonus: ' + (b.name || '')); });
    return out;
  }

  /** Side-by-side proof of the matching: what the file says next to the Canvas student it was linked to. */
  function matchSample(slot, f, lk) {
    const t = f.table, keyCols = slot.keyHeaders.map(h => t.headers.indexOf(h));
    const lower = t.headers.map(x => x.trim().toLowerCase());
    const { fi, li } = GB.nameCols(lower);
    const ni = ['name', 'full name', 'student', 'student name'].map(n => lower.indexOf(n)).filter(i => i >= 0)[0];
    const byName = slot.keyField === 'name';
    const hasName = !byName && ((fi >= 0 && li >= 0) || ni != null);
    const fileName = r => (fi >= 0 && li >= 0 ? (t.body[r][fi] + ' ' + t.body[r][li]).trim() : ni != null ? t.body[r][ni] : '');
    const canvasVal = st => (byName ? st.name : st.ids[slot.keyField]);
    const pairs = [];
    lk.rowsByStudent.forEach((rows, sIdx) => rows.forEach(r => pairs.push({ r, st: S.roster.students[sIdx] })));
    if (!pairs.length) return '';
    pairs.sort((a, b) => a.r - b.r);
    pairs.forEach(x => {
      x.key = GB.keyValue(t, x.r, keyCols);
      x.hand = f.manual[x.r] != null;
      x.exact = GB.keyVariants(x.key, byName)[0] === GB.keyVariants(canvasVal(x.st), byName)[0];
      x.differs = hasName && !!fileName(x.r) && GB.normName(fileName(x.r)) !== GB.normName(x.st.name);
    });
    const odd = pairs.filter(x => x.differs || x.hand || !x.exact);
    const all = S.ui.matchAll === slot.id;
    const shown = all ? odd.concat(pairs.filter(x => odd.indexOf(x) < 0)) : odd.slice(0, 4).concat(pairs.filter(x => odd.indexOf(x) < 0).slice(0, Math.max(2, 6 - Math.min(4, odd.length))));
    const field = (GB.ROSTER_FIELDS.find(x => x[0] === slot.keyField) || ['', ''])[1];
    const nDiff = pairs.filter(x => x.differs).length;
    let h = '<h4>Check the matching</h4><p class="small muted" style="margin-bottom:8px">Each line is a row of this file next to the Canvas student it was linked to.' +
      (nDiff ? ' <b>' + plural(nDiff, 'row') + '</b> ' + (nDiff === 1 ? 'has' : 'have') + ' a different name in this file than in Canvas, shown first. That is often a preferred name, but look.' : hasName ? ' Every name in this file agrees with Canvas.' : '') + '</p>' +
      '<div class="scroll' + (all ? ' tall' : '') + '" data-keep="match-' + esc(slot.id) + '"><table><thead><tr><th>Row</th><th>This file: ' + esc(slot.keyHeaders.join(' + ')) + '</th>' + (hasName ? '<th>This file: name</th>' : '') +
      '<th></th><th>Canvas: ' + esc(field) + '</th>' + (byName ? '' : '<th>Canvas: student</th>') + '<th></th></tr></thead><tbody>';
    shown.forEach(x => {
      h += '<tr><td class="n">' + t.rowNos[x.r] + '</td><td>' + esc(x.key) + '</td>' + (hasName ? '<td>' + esc(fileName(x.r)) + '</td>' : '') + '<td class="muted" aria-hidden="true">→</td><td>' + esc(canvasVal(x.st)) + '</td>' +
        (byName ? '' : '<td>' + esc(x.st.name) + '</td>') + '<td>' + (x.hand ? '<span class="tag">matched by hand</span> ' + btn('Undo', 'unmatch', { slot: slot.id, row: x.r }, 'ghost sm') : '') + (!x.hand && !x.exact ? '<span class="tag">close match</span>' : '') +
        (x.differs ? '<span class="tag near">name differs</span>' : '') + '</td></tr>';
    });
    h += '</tbody></table></div>';
    if (pairs.length > shown.length || all) h += '<div class="small mt">' + btn(all ? 'Show fewer' : 'Show all ' + pairs.length + ' matches', 'matchAll', { slot: slot.id }, 'ghost') + '</div>';
    return h;
  }

  function slotCard(slot, i) {
    const f = S.files[slot.id], lk = S.res.links[slot.id], users = usedBy(slot.id);
    let h = '<div class="card"><div class="row">' + field('What this file is', inp('scheme.slots.' + i + '.label', slot.label), 'grow') +
      (!users.length ? btn('Remove', 'rmSlot', { i }, 'danger right') : '') + '</div>' +
      '<p class="small muted mt">' + (users.length ? 'Used for: ' + users.map(esc).join(', ') : 'Not used by any part of the grade yet.') + '</p>';
    h += S.res.issues.filter(x => x.slot === slot.id && x.step === 'files').sort((a, b) => rank[a.level] - rank[b.level]).map(x => issueHtml(x, 'files')).join('');
    if (!f) return h + '<div class="mt">' + dropzone(slot.id, 'Drop the file here, or click to choose it', 'CSV from Gradescope, or any CSV or Excel sheet.') + '</div></div>';

    const t = f.table;
    h += '<div class="row mid mt"><div class="grow"><b>' + esc(f.name) + '</b> <span class="muted">· ' + plural(t.body.length, 'row') + ', ' + plural(t.headers.length, 'column') + '</span></div>' + slotPill(slot.id) +
      btn('Use a different file', 'clearSlot', { slot: slot.id }) + '</div>';
    h += '<div class="row mt">' + field('Column names are on row', '<input class="num" type="number" min="0" max="50" data-change="headerRow" data-slot="' + esc(slot.id) + '" value="' + t.headerRow + '" title="0 means the sheet has no row of column names">') +
      '<div class="grow scroll"><table><thead><tr>' + t.headers.slice(0, 7).map(x => '<th>' + esc(x) + '</th>').join('') + (t.headers.length > 7 ? '<th>…</th>' : '') + '</tr></thead><tbody>' +
      t.body.slice(0, 2).map(r => '<tr>' + r.slice(0, 7).map(c => '<td>' + esc(c.length > 28 ? c.slice(0, 27) + '…' : c) + '</td>').join('') + (t.headers.length > 7 ? '<td>…</td>' : '') + '</tr>').join('') +
      '</tbody></table></div></div>';

    if (!S.roster) return h + '<p class="muted mt">Add the Canvas class list to match these rows to students.</p></div>';
    const lower = t.headers.map(x => x.trim().toLowerCase());
    const keyOpts = t.headers.map(x => [JSON.stringify([x]), x]);
    const { fi, li } = GB.nameCols(lower);
    if (fi >= 0 && li >= 0) keyOpts.push([JSON.stringify([t.headers[fi], t.headers[li]]), t.headers[fi] + ' + ' + t.headers[li]]);
    const curKey = slot.keyHeaders ? JSON.stringify(slot.keyHeaders) : '';
    h += '<h4>Matching rows to students</h4><div class="sentence">Each row is identified by ' +
      '<select data-change="keyCols" data-slot="' + esc(slot.id) + '" class="' + (curKey ? '' : 'bad') + '">' + opt('', 'Choose a column…', curKey) + keyOpts.map(([v, l]) => opt(v, l, curKey)).join('') + '</select>' +
      ' which matches Canvas <select data-change="keyField" data-slot="' + esc(slot.id) + '" class="' + (slot.keyField ? '' : 'bad') + '">' + opt('', 'Choose…', slot.keyField) +
      GB.ROSTER_FIELDS.map(([v, l]) => opt(v, l, slot.keyField)).join('') + '</select></div>';
    if (!lk) return h + '</div>';

    h += '<p class="small mt"><b>' + lk.matchedRows + ' of ' + t.body.length + '</b> rows matched a student' +
      (lk.viaLoose ? ' (' + lk.viaLoose + ' by the part before the @)' : '') + (lk.viaManual ? ' (' + lk.viaManual + ' by hand)' : '') +
      (lk.ignored.length ? ' · ' + plural(lk.ignored.length, 'row') + ' marked as not in this class ' + btn('Undo', 'unignore', { slot: slot.id }, 'ghost') : '') + '</p>';

    h += matchSample(slot, f, lk);

    if (lk.unmatched.length) {
      const free = lk.missing.map(x => S.roster.students[x]).sort((a, b) => a.name.localeCompare(b.name));
      const idCols = t.headers.map((x, c) => c).filter(c => f.an.cols[c].identity || (slot.keyHeaders || []).indexOf(t.headers[c]) >= 0).slice(0, 4);
      h += '<h4>Rows that match nobody (' + lk.unmatched.length + ')</h4><div class="scroll"><table><thead><tr><th>Row</th>' + idCols.map(c => '<th>' + esc(t.headers[c]) + '</th>').join('') + '<th>Who is this?</th></tr></thead><tbody>' +
        lk.unmatched.slice(0, 40).map(r => '<tr><td class="n">' + t.rowNos[r] + '</td>' + idCols.map(c => '<td>' + esc(t.body[r][c]) + '</td>').join('') +
          '<td><select data-change="manual" data-slot="' + esc(slot.id) + '" data-row="' + r + '">' + opt('', 'Choose…', '') + free.map(s => opt(s.i, s.name + (s.ids.sisLoginId ? ' (' + s.ids.sisLoginId + ')' : ''), '')).join('') + opt('-1', 'Not in this class', '') + '</select></td></tr>').join('') +
        '</tbody></table></div>' + (lk.unmatched.length > 40 ? '<p class="small muted">Showing the first 40.</p>' : '');
    }
    const dupActive = lk.dup.filter(x => !S.excluded[x]);
    if (dupActive.length) {
      h += '<h4>Students listed more than once (' + dupActive.length + ')</h4><div class="sentence">When a student has several rows, use ' +
        '<select data-set="scheme.slots.' + i + '.dupPolicy" data-null class="' + (slot.dupPolicy ? '' : 'bad') + '">' + opt('', 'Choose…', slot.dupPolicy) + opt('first', 'the first row', slot.dupPolicy) +
        opt('last', 'the last row', slot.dupPolicy) + opt('max', 'the highest value in each column', slot.dupPolicy) + opt('sum', 'the rows added together', slot.dupPolicy) + '</select></div>';
    }
    return h + '</div>';
  }

  function viewFiles() {
    return head('Score files', 'Add each file that holds scores: Gradescope exports, attendance sheets, sign-in lists. The page works out which column identifies the student and shows you who did not match.') +
      S.res.issues.filter(x => x.step === 'files' && !x.slot).map(x => issueHtml(x, 'files')).join('') +
      S.scheme.slots.map(slotCard).join('') +
      '<div class="row">' + btn('Add another file', 'addSlot') + '</div>';
  }

  /* ================= column picker (shared by grade parts and bonus) ================= */

  function pickerHtml(kind, n, slotId, selected) {
    const f = S.files[slotId];
    if (!f) return '<div class="picker"><p class="muted small">Add the file on the Score files step first, then choose its columns here.</p></div>';
    const cols = f.an.cols.filter(c => S.ui.pickAll || c.score);
    const q = S.ui.pickQ.trim().toLowerCase();
    return '<div class="picker"><div class="row mid"><input class="grow" data-pickq placeholder="Filter, for example hw" value="' + esc(S.ui.pickQ) + '" aria-label="Filter columns">' +
      btn('Select all shown', 'pickShown', { kind, n }) + btn('Clear', 'pickClear', { kind, n }) + btn('Done', 'pickDone', {}, 'primary') + '</div>' +
      '<label class="small"><input type="checkbox" data-change="pickAll"' + (S.ui.pickAll ? ' checked' : '') + '> Also show columns that do not look like scores</label>' +
      '<div class="list" data-keep="picklist">' + cols.map(c => '<label class="' + (q && c.header.toLowerCase().indexOf(q) < 0 ? 'hidden' : '') + '" data-name="' + esc(c.header.toLowerCase()) + '"><input type="checkbox" data-change="pickCol" data-kind="' + kind +
        '" data-n="' + n + '" data-h="' + esc(c.header) + '"' + (selected.indexOf(c.header) >= 0 ? ' checked' : '') + '> ' + esc(c.header) + (c.max != null ? ' <span class="muted">out of ' + num(c.max, 2) + '</span>' : '') + '</label>').join('') +
      (cols.length ? '' : '<p class="muted small">No score columns were found in this file.</p>') + '</div></div>';
  }

  const slotSelect = (path, cur) => '<select data-set="' + path + '" data-null class="' + (cur && slotOf(cur) ? '' : 'bad') + '">' + opt('', 'Choose a file…', cur) +
    S.scheme.slots.map(s => opt(s.id, s.label, cur)).join('') + '</select>';

  /* ================= step 3: course grade ================= */

  function compCard(c, n) {
    const st = S.res.stats && S.res.stats.comps[c.id];
    const mine = S.res.issues.filter(x => x.comp === n && x.step === 'formula');
    let h = '<div class="card"><div class="row">' + field('Name', inp('scheme.components.' + n + '.name', c.name), 'grow') +
      field('Short name', inp('scheme.components.' + n + '.id', c.id, { cls: 'short', title: 'Used in formulas. Letters, digits and underscores.' })) +
      field('Weight %', inp('scheme.components.' + n + '.weight', c.weight, { cls: 'num', num: true, title: 'Use 0 if it is for information only' })) +
      field('Comes from', '<select data-change="compType" data-n="' + n + '">' + opt('columns', 'Score columns in a file', c.type) + opt('formula', 'A formula of other parts', c.type) + '</select>') +
      btn('Remove', 'rmComp', { n }, 'danger right') + '</div>' + mine.map(x => issueHtml(x, 'formula')).join('');
    if (c.type === 'formula') {
      h += '<div class="mt">' + field('Formula', inp('scheme.components.' + n + '.formula', c.formula, { ph: 'max(MT1, avg(MT2, FINAL))' })) +
        '<p class="small muted mt">Use the short names of other parts (' + (S.scheme.components.filter(x => x !== c).map(x => esc(x.id)).join(', ') || 'none yet') +
        '), numbers, + − * / and max, min, avg, sum. Every part is a fraction between 0 and 1, so 50% is written 0.5 or 50%.</p></div>';
    } else {
      const f = S.files[c.slot];
      const total = c.cols.reduce((a, col) => { const m = col.max != null && col.max !== '' ? Number(col.max) : (f && f.an.byHeader[col.h] ? f.an.byHeader[col.h].max : null); return m == null || a == null ? null : a + m; }, 0);
      h += '<div class="row mt">' + field('File', slotSelect('scheme.components.' + n + '.slot', c.slot)) +
        field('Out of (total points)', inp('scheme.components.' + n + '.denom', c.denom, { cls: 'num', num: true, nul: true, ph: total == null ? '?' : num(total, 2), title: 'Leave empty to add up the max points of the chosen columns' })) +
        field('Drop the lowest', inp('scheme.components.' + n + '.drop', c.drop || 0, { cls: 'num', num: true })) + '</div>' +
        '<h4>Score columns (' + c.cols.length + ')</h4><div class="chips">' + c.cols.map((col, k) => {
          const a = f && f.an.byHeader[col.h];
          return '<span class="chip' + (f && !a ? ' lost' : '') + '">' + esc(col.h) + (f && !a ? ' (not in file)' : ' <span class="muted">out of</span> ' +
            inp('scheme.components.' + n + '.cols.' + k + '.max', col.max, { num: true, nul: true, ph: a && a.max != null ? num(a.max, 2) : '?', title: 'Max points. Leave empty to use the value from the file.' })) +
            '<button data-act="rmCol" data-kind="c" data-n="' + n + '" data-k="' + k + '" aria-label="Remove ' + esc(col.h) + '">×</button></span>';
        }).join('') + btn(S.ui.picker === 'c' + n ? 'Hide columns' : 'Choose columns', 'picker', { id: 'c' + n }) + '</div>';
      if (S.ui.picker === 'c' + n) h += pickerHtml('c', n, c.slot, c.cols.map(x => x.h));
    }
    if (st && st.n) h += '<p class="small muted mt">Class average ' + pct(st.mean) + ' · median ' + pct(st.median) + ' · lowest ' + pct(st.min) + ' · highest ' + pct(st.max) + '</p>';
    return h + '</div>';
  }

  function viewFormula() {
    const sc = S.scheme, wsum = sc.components.reduce((a, c) => a + (Number(c.weight) || 0), 0);
    return head('Course grade', 'List the parts of the grade and what each one is worth. A part is either score columns from a file, or a formula built from other parts.') +
      S.res.issues.filter(x => x.step === 'formula' && x.comp == null).sort((a, b) => rank[a.level] - rank[b.level]).map(x => issueHtml(x, 'formula')).join('') +
      weightsCard(wsum) + sc.components.map(compCard).join('') +
      '<div class="row">' + btn('Add a part', 'addComp') + '</div>';
  }

  /* ================= step 4: bonus ================= */

  function bonusCard(b, n) {
    const f = S.files[b.slot];
    const mine = S.res.issues.filter(x => x.bonus === n && x.step === 'bonus');
    let h = '<div class="card"><div class="row">' + field('Name', inp('scheme.bonus.items.' + n + '.name', b.name), 'grow') +
      field('How it is counted', '<select data-change="bonusType" data-n="' + n + '">' + opt('columns', 'Add up score columns', b.type) + opt('lookup', 'Points listed per student in a sheet', b.type) +
        opt('count', 'Count how many times a student appears', b.type) + '</select>') +
      field('File', slotSelect('scheme.bonus.items.' + n + '.slot', b.slot)) +
      field(b.type === 'count' ? 'Points per appearance' : 'Multiply by', inp('scheme.bonus.items.' + n + '.scale', b.scale, { cls: 'num', num: true })) +
      field('Short name', inp('scheme.bonus.items.' + n + '.key', b.key, { cls: 'short code', ph: b.id, title: 'The name this source goes by in custom rules and custom exports. Letters, digits and underscores, for example HANDOUTS.' })) +
      btn('Remove', 'rmBonus', { n }, 'danger right') + '</div>' + mine.map(x => issueHtml(x, 'bonus')).join('');
    if (b.type === 'columns') {
      h += '<h4>Columns (' + b.cols.length + ')</h4><div class="chips">' + b.cols.map((x, k) => '<span class="chip' + (f && f.table.headers.indexOf(x) < 0 ? ' lost' : '') + '">' + esc(x) +
        (f && f.table.headers.indexOf(x) < 0 ? ' (not in file)' : '') + '<button data-act="rmCol" data-kind="b" data-n="' + n + '" data-k="' + k + '" aria-label="Remove ' + esc(x) + '">×</button></span>').join('') +
        btn(S.ui.picker === 'b' + n ? 'Hide columns' : 'Choose columns', 'picker', { id: 'b' + n }) + '</div>';
      if (S.ui.picker === 'b' + n) h += pickerHtml('b', n, b.slot, b.cols);
    } else if (f) {
      const heads = f.table.headers;
      if (b.type === 'lookup') h += '<div class="row mt">' + field('Column that holds the points', '<select data-set="scheme.bonus.items.' + n + '.valueHeader" data-null class="' + (b.valueHeader ? '' : 'bad') + '">' +
        opt('', 'Choose a column…', b.valueHeader) + heads.map(x => opt(x, x, b.valueHeader)).join('') + '</select>') + '</div>';
      else h += '<div class="row mt">' + field('Count at most once per', '<select data-set="scheme.bonus.items.' + n + '.distinctHeader" data-null>' + opt('', 'every row counts', b.distinctHeader) +
        heads.map(x => opt(x, 'different "' + x + '"', b.distinctHeader)).join('') + '</select>') + '</div>';
    } else h += '<p class="muted small mt">Add this file on the Score files step.</p>';
    return h + '</div>';
  }

  /** The names a rule or an export formula can use, as a small table. */
  function namesTable(withFinal) {
    const list = GB.ruleNames(S.scheme, withFinal);
    return '<div class="scroll"><table class="names"><thead><tr><th>Name</th><th>What it is</th><th>How to compare it</th></tr></thead><tbody>' +
      list.map(x => '<tr><td><code>' + esc(x.name) + '</code></td><td>' + esc(x.what) + '</td><td class="muted">' +
        (x.kind === 'share' ? 'a share: <code>' + esc(x.name) + ' &gt;= 50%</code>, <code>' + esc(x.name) + ' &gt; 0</code>' : 'points: <code>' + esc(x.name) + ' &gt;= 20</code>') + '</td></tr>').join('') + '</tbody></table></div>';
  }
  const FORMULA_HELP = 'Compare with <code>&gt;</code> <code>&gt;=</code> <code>&lt;</code> <code>&lt;=</code> <code>=</code> <code>!=</code>, join tests with <code>and</code>, <code>or</code>, <code>not</code> and brackets. ' +
    'Arithmetic works too: <code>+ - * /</code>, <code>max</code>, <code>min</code>, <code>avg</code>, <code>sum</code>, <code>abs</code>, <code>round</code>, <code>floor</code>, <code>ceil</code> and <code>if(test, then, otherwise)</code>. Capital letters in names matter.';

  function ruleCard(q, n) {
    const sc = S.scheme, r = sc.bonus.rule, low = sc.scale[sc.scale.length - 1], base = 'scheme.bonus.rule.rules.' + n;
    const mine = S.res.issues.filter(x => x.rule === n && x.step === 'bonus');
    const stat = S.res.ruleStats && S.res.ruleStats[n], whenBad = mine.some(x => x.key.indexOf('crule-when') === 0);
    const letters = '<select data-set="' + base + '.letter" class="' + (sc.scale.some(x => String(x.letter).trim() === String(q.letter || '').trim()) ? '' : 'bad') + '">' + opt('', 'Choose…', q.letter) +
      sc.scale.map(x => opt(String(x.letter).trim(), String(x.letter).trim(), String(q.letter || '').trim())).join('') + '</select>';
    let then = '';
    if (q.then === 'up') {
      const lv = q.lowest == null ? '' : q.lowest ? '1' : '0';
      then = inp(base + '.steps', q.steps, { cls: 'num', num: true }) + ' step(s). A student at the lowest letter (' + esc(low ? low.letter : '') + ') <select data-change="ruleLowSel" data-n="' + n + '" class="' + (q.lowest == null ? 'bad' : '') + '">' +
        opt('', 'not decided yet', lv) + opt('1', 'also moves up', lv) + opt('0', 'stays at ' + (low ? low.letter : ''), lv) + '</select>';
    } else if (q.then === 'points') {
      then = inp(base + '.amount', q.amount, { cls: 'code amount' + (mine.some(x => x.key.indexOf('crule-amount') === 0) ? ' bad' : ''), ph: 'for example 2, or min(BONUS / 10, 2)' }) + ' percentage points';
    } else if (q.then === 'atleast' || q.then === 'atmost') then = letters;
    let h = '<div class="card rule"><div class="row mid"><span class="rule-no">' + (n + 1) + '</span>' + field('Name (optional)', inp(base + '.name', q.name, { ph: 'Rule ' + (n + 1) }), 'grow') +
      '<div class="row right" style="gap:6px">' + (n > 0 ? btn('Move up', 'ruleMove', { n, by: -1 }, 'sm') : '') + (n < r.rules.length - 1 ? btn('Move down', 'ruleMove', { n, by: 1 }, 'sm') : '') + btn('Remove', 'rmRule', { n }, 'sm danger') + '</div></div>' +
      '<div class="mt">' + field('When', inp(base + '.when', q.when, { cls: 'code wide' + (whenBad ? ' bad' : ''), ph: 'for example HANDOUTS >= 20 and FINAL > 0' })) + '</div>' +
      '<div class="sentence mt">Then <select data-change="ruleThen" data-n="' + n + '" class="' + (q.then ? '' : 'bad') + '">' + opt('', 'Choose…', q.then) + opt('up', 'move the letter up', q.then) +
      opt('points', 'add to the course grade', q.then) + opt('atleast', 'make the letter at least', q.then) + opt('atmost', 'make the letter at most', q.then) + '</select> ' + then + '</div>';
    if (stat && S.res.stats && S.res.stats.graded && !mine.some(x => x.level === 'block'))
      h += '<p class="small muted">Fits ' + stat.fits + ' of ' + S.res.stats.graded + ' students' + (stat.used !== stat.fits ? ', used for ' + stat.used : '') + (stat.unknown ? '. Not known yet for ' + stat.unknown : '') + '. ' + (stat.fits ? btn('Show who', 'ruleWho', { n }, 'sm') : '') + '</p>';
    return h + mine.sort((a, b) => rank[a.level] - rank[b.level]).map(x => issueHtml(x, 'bonus')).join('') + '</div>';
  }

  function viewBonus() {
    const sc = S.scheme, r = sc.bonus.rule, st = S.res.stats, low = sc.scale[sc.scale.length - 1];
    const radio = (v, label) => '<label class="row mid" style="gap:8px"><input type="radio" name="bmode" data-change="bonusMode" value="' + v + '"' + (r.mode === v ? ' checked' : '') + '> ' + label + '</label>';
    let rule = '<div class="card"><h3>What the bonus does</h3>' + radio('none', 'Nothing. Bonus points are only reported.') + radio('step', 'It raises the letter grade when a student has enough bonus points.') +
      radio('points', 'It adds to the course percentage.') + radio('custom', 'Custom rules. You write when each rule applies and what it does.');
    if (r.mode === 'step') {
      rule += '<div class="sentence mt">If total bonus is <select data-set="scheme.bonus.rule.op">' + opt('>', 'more than', r.op) + opt('>=', 'at least', r.op) + '</select> ' +
        inp('scheme.bonus.rule.threshold', r.threshold, { cls: 'num', num: true, nul: true }) + ' points, the letter moves up ' + inp('scheme.bonus.rule.steps', r.steps, { cls: 'num', num: true }) + ' step(s).</div>' +
        '<div class="sentence">A student with the lowest letter (' + esc(low ? low.letter : '') + ') and enough bonus <select data-change="bumpSel" class="' + (r.bumpLowest == null ? 'bad' : '') + '">' +
        opt('', 'not decided yet', r.bumpLowest == null ? '' : r.bumpLowest ? '1' : '0') + opt('1', 'also moves up', r.bumpLowest == null ? '' : r.bumpLowest ? '1' : '0') + opt('0', 'stays at ' + (low ? low.letter : ''), r.bumpLowest == null ? '' : r.bumpLowest ? '1' : '0') + '</select>.</div>';
      if (st && st.graded) rule += '<p class="small muted">' + st.qualifies + ' of ' + st.graded + ' students have enough bonus. ' + st.bumped + ' letters go up.</p>';
    } else if (r.mode === 'points') {
      rule += '<div class="sentence mt">Each bonus point adds ' + inp('scheme.bonus.rule.pointsPer', r.pointsPer, { cls: 'num', num: true, nul: true }) + ' percentage points, up to ' +
        inp('scheme.bonus.rule.cap', r.cap, { cls: 'num', num: true, nul: true, ph: 'no limit' }) + ' percentage points.</div>';
    }
    rule += '</div>';
    if (r.mode === 'custom') {
      const rules = r.rules || [];
      rule += '<div class="card"><h3>Names you can use in a rule</h3><p class="muted small">Each part of the grade goes by its short name, and each bonus source by the short name in its box above.</p>' + namesTable(false) +
        '<p class="small muted mt">' + FORMULA_HELP + '</p>' +
        '<p class="small mt"><b>Examples.</b> <code>HANDOUTS &gt;= 20 and FINAL &gt; 0</code> · <code>BONUS &gt; 35 or SECTION &gt;= 8</code> · <code>GRADE &gt;= 59.5% and not (FINAL = 0)</code></p></div>' +
        rules.map(ruleCard).join('') +
        '<div class="row mid" style="margin-bottom:14px">' + btn('Add a rule', 'addRule') +
        (rules.length > 1 || (r.combine !== 'all' && r.combine !== 'first') ? '<label class="row mid small" style="gap:8px">When more than one rule fits a student <select data-set="scheme.bonus.rule.combine">' + (r.combine !== 'all' && r.combine !== 'first' ? opt('', 'Choose\u2026', '') : '') + opt('all', 'every rule that fits counts', r.combine) + opt('first', 'only the first one counts, top to bottom', r.combine) + '</select></label>' : '') + '</div>' +
        '<p class="small muted" style="margin:-4px 0 14px">A student\'s final letter is worked out in this order, whatever order the rules are in: percentage points are added first, then the letter moves up, then "at least" applies, and "at most" applies last.' +
        (st && st.graded && !S.res.issues.some(x => x.step === 'bonus' && x.level === 'block') ? ' Right now ' + st.bumped + ' letter(s) go up' + (st.lowered ? ' and ' + st.lowered + ' go down' : '') + '.' : '') + '</p>';
    }
    const bonusVals = S.res.students.filter(x => !x.excluded && !x.isTest && x.bonus.total != null).map(x => x.bonus.total);
    return head('Bonus', 'Bonus points come from things outside the weighted grade: handouts, section attendance, review sessions. Say where they come from, then what they do.') +
      S.res.issues.filter(x => x.step === 'bonus' && x.bonus == null && x.rule == null).sort((a, b) => rank[a.level] - rank[b.level]).map(x => issueHtml(x, 'bonus')).join('') +
      sc.bonus.items.map(bonusCard).join('') + '<div class="row" style="margin-bottom:14px">' + btn('Add a bonus source', 'addBonus') + '</div>' + rule +
      (bonusVals.length && sc.bonus.items.length ? '<div class="card chart"><h3>Total bonus points</h3><div class="sub">How many students have each amount' + (r.mode === 'step' && isFinite(Number(r.threshold)) && r.threshold !== '' && r.threshold != null ? ', and where the cutoff sits' : '') + '</div>' + bonusChart(bonusVals) + '</div>' : '');
  }

  /* ================= step 5: letter grades ================= */

  function viewScale() {
    const sc = S.scheme, lc = S.res.letterCounts || [];
    const rows = sc.scale.map((row, i) => '<tr><td>' + inp('scheme.scale.' + i + '.letter', row.letter, { cls: 'short' }) + '</td><td>' +
      (i === sc.scale.length - 1 ? '<span class="muted">everything below</span>' : inp('scheme.scale.' + i + '.min', row.min, { cls: 'num', num: true }) + ' % and up') + '</td><td class="n">' +
      (lc[i] ? lc[i].after : '') + '</td><td>' + (sc.scale.length > 2 ? '<button class="btn ghost danger" data-act="rmScale" data-i="' + i + '">Remove</button>' : '') + '</td></tr>').join('');
    return head('Letter grades', 'Set the cutoff for each letter. A grade exactly on a cutoff gets that letter.') + issuesFor('scale') +
      '<div class="card"><div class="scroll"><table><thead><tr><th>Letter</th><th>Cutoff</th><th class="n">Students</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div class="row mt">' + btn('Add a letter above the lowest', 'addScale') + btn('Reset to the standard scale', 'resetScale') + '</div></div>' +
      '<div class="card"><h3>Rounding</h3><div class="sentence">Before choosing the letter, <select data-set="scheme.rounding.mode">' + opt('none', 'use the exact percentage', sc.rounding.mode) + opt('round', 'round the percentage', sc.rounding.mode) + '</select>' +
      (sc.rounding.mode === 'round' ? ' to ' + inp('scheme.rounding.decimals', sc.rounding.decimals, { cls: 'num', num: true }) + ' decimal place(s).' : '') + '</div>' +
      '<div class="sentence">Mark students who are within ' + inp('scheme.nearMargin', sc.nearMargin, { cls: 'num', num: true }) + ' percentage points below a cutoff, so you can look at them.</div></div>' +
      (S.res.stats && S.res.stats.percent.n ? '<div class="card chart wide"><h3>Where the cutoffs fall</h3><div class="sub">Course grade before bonus, one bar per percentage point</div>' + curveChart() + '</div>' : '');
  }

  /* ================= charts ================= */

  function bar(x, y, w, hgt, cls) {
    if (hgt <= 0) return '';
    const y0 = y + hgt, r = Math.min(4, w / 2, hgt);
    return '<path class="' + cls + '" d="M' + x + ',' + y0 + 'V' + (y + r) + 'Q' + x + ',' + y + ' ' + (x + r) + ',' + y + 'H' + (x + w - r) + 'Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) + 'V' + y0 + 'Z"/>';
  }
  function yTicks(max) {
    max = Math.max(1, max);
    const raw = max / 4, pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = Math.max(1, [1, 2, 5, 10].map(m => m * pow).find(s => s >= raw));
    const top = Math.ceil(max / step) * step, out = [];
    for (let v = 0; v <= top + 1e-9; v += step) out.push(v);
    return { top, ticks: out };
  }

  /** Histogram with optional letter bands, cutoff lines and one marked value. */
  function histogram(values, o) {
    const W = o.W || 520, H = o.H || 230, m = { l: 34, r: 12, t: 26, b: 30 }, pw = W - m.l - m.r, ph = H - m.t - m.b;
    const n = Math.max(1, Math.round((o.hi - o.lo) / o.bin));
    const counts = new Array(n).fill(0);
    values.forEach(v => { counts[Math.max(0, Math.min(n - 1, Math.floor((v - o.lo + 1e-9) / o.bin)))]++; });
    const yt = yTicks(Math.max.apply(null, counts));
    const X = v => m.l + (v - o.lo) / (o.hi - o.lo) * pw, Y = c => m.t + ph - c / yt.top * ph;
    const bw = pw / n, w = Math.max(1, Math.min(24, bw - 2));
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(o.label) + '">';
    yt.ticks.forEach(t => { s += '<line class="grid" x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + Y(t) + '" y2="' + Y(t) + '"/><text x="' + (m.l - 6) + '" y="' + (Y(t) + 4) + '" text-anchor="end">' + t + '</text>'; });
    (o.cuts || []).forEach(c => { if (c > o.lo && c < o.hi) s += '<line class="cut" x1="' + X(c) + '" x2="' + X(c) + '" y1="' + (m.t - 4) + '" y2="' + (m.t + ph) + '"/>'; });
    (o.bands || []).forEach(b => { const a = Math.max(b.from, o.lo), z = Math.min(b.to, o.hi); if (X(z) - X(a) >= 15) s += '<text class="band" x="' + (X(a) + X(z)) / 2 + '" y="' + (m.t - 10) + '" text-anchor="middle">' + esc(b.label) + '</text>'; });
    counts.forEach((c, i) => {
      const x = m.l + i * bw + (bw - w) / 2, from = o.lo + i * o.bin, to = from + o.bin;
      s += bar(x, Y(c), w, m.t + ph - Y(c), 's1') + '<rect class="hit" x="' + (m.l + i * bw) + '" y="' + m.t + '" width="' + bw + '" height="' + ph + '" data-tip="' +
        esc(num(from, 2) + (o.bin === 1 && !o.unit ? '' : ' to ' + num(to, 2)) + (o.unit || '') + ': ' + plural(c, 'student')) + '"/>';
    });
    s += '<line class="base" x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + (m.t + ph) + '" y2="' + (m.t + ph) + '"/>';
    const xs = o.xstep || 10;
    for (let v = Math.ceil(o.lo / xs) * xs; v <= o.hi + 1e-9; v += xs) s += '<text x="' + X(v) + '" y="' + (H - 10) + '" text-anchor="middle">' + v + (o.unit || '') + '</text>';
    if (o.mark && o.mark.x >= o.lo && o.mark.x <= o.hi) s += '<line class="mark" x1="' + X(o.mark.x) + '" x2="' + X(o.mark.x) + '" y1="' + (m.t - 2) + '" y2="' + (m.t + ph) + '"/><text class="val" x="' +
      (X(o.mark.x) + 5) + '" y="' + (m.t + 8) + '">' + esc(o.mark.label) + '</text>';
    return '<div class="plotwrap">' + s + '</svg></div>';
  }

  function curveChart() {
    const sc = S.scheme, vals = S.res.students.filter(x => !x.excluded && !x.isTest && x.percent != null).map(x => x.percent);
    if (!vals.length) return '<p class="muted">Nothing to show yet.</p>';
    const mins = sc.scale.map(r => Number(r.min)).filter(isFinite);
    const lowestCut = mins.length > 1 ? mins[mins.length - 2] : 0;
    const lo = Math.max(0, Math.floor(Math.min(Math.min.apply(null, vals), lowestCut - 10) / 10) * 10);
    const hi = Math.max(100, Math.ceil(Math.max.apply(null, vals) / 10) * 10);
    const bands = sc.scale.map((r, i) => ({ label: r.letter, from: i === sc.scale.length - 1 ? lo : Number(r.min), to: i === 0 ? hi : Number(sc.scale[i - 1].min) }));
    return histogram(vals, { W: 1000, H: 270, lo, hi, bin: 1, unit: '%', cuts: mins.slice(0, -1), bands, label: 'Histogram of course grades with the letter cutoffs' });
  }

  function bonusChart(vals) {
    const r = S.scheme.bonus.rule, t = r.mode === 'step' && r.threshold !== '' && r.threshold != null && isFinite(Number(r.threshold)) ? Number(r.threshold) : null;
    const max = Math.max(Math.max.apply(null, vals), t == null ? 0 : t + 2, 5);
    const bin = max <= 60 ? 1 : max <= 120 ? 2 : max <= 300 ? 5 : Math.ceil(max / 60);
    const hi = Math.ceil((max + bin) / (bin * 5)) * bin * 5;
    return histogram(vals, { lo: 0, hi, bin, xstep: hi <= 60 ? 5 : hi <= 120 ? 10 : Math.ceil(hi / 12 / 5) * 5, mark: t == null ? null : { x: t, label: 'cutoff ' + num(t, 2) }, label: 'Histogram of total bonus points' });
  }

  function letterChart() {
    const lc = S.res.letterCounts, two = S.scheme.bonus.rule.mode !== 'none';
    const W = 520, H = 230, m = { l: 34, r: 12, t: 18, b: 30 }, pw = W - m.l - m.r, ph = H - m.t - m.b;
    const yt = yTicks(Math.max.apply(null, lc.map(x => Math.max(x.before, x.after))));
    const Y = c => m.t + ph - c / yt.top * ph, gw = pw / lc.length;
    const w = Math.max(3, Math.min(24, (gw - 10 - (two ? 2 : 0)) / (two ? 2 : 1)));
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Number of students with each letter grade">';
    yt.ticks.forEach(t => { s += '<line class="grid" x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + Y(t) + '" y2="' + Y(t) + '"/><text x="' + (m.l - 6) + '" y="' + (Y(t) + 4) + '" text-anchor="end">' + t + '</text>'; });
    lc.forEach((x, i) => {
      const cx = m.l + i * gw + gw / 2, x0 = two ? cx - w - 1 : cx - w / 2;
      if (two) s += bar(x0, Y(x.before), w, m.t + ph - Y(x.before), 's2');
      const xa = two ? cx + 1 : x0;
      s += bar(xa, Y(x.after), w, m.t + ph - Y(x.after), 's1');
      if (x.after) s += '<text class="val" x="' + (xa + w / 2) + '" y="' + (Y(x.after) - 5) + '" text-anchor="middle">' + x.after + '</text>';
      s += '<text x="' + cx + '" y="' + (H - 10) + '" text-anchor="middle" class="band">' + esc(x.letter) + '</text><rect class="hit" x="' + (m.l + i * gw) + '" y="' + m.t + '" width="' + gw + '" height="' + ph + '" data-tip="' +
        esc(x.letter + (two ? ': ' + x.before + ' before bonus, ' + x.after + ' final' : ': ' + plural(x.after, 'student'))) + '"/>';
    });
    s += '<line class="base" x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + (m.t + ph) + '" y2="' + (m.t + ph) + '"/></svg>';
    const table = '<details class="nums"><summary>Show the numbers</summary><table><thead><tr><th>Letter</th><th class="n">Cutoff</th>' + (two ? '<th class="n">Before bonus</th>' : '') + '<th class="n">Final</th></tr></thead><tbody>' +
      lc.map(x => '<tr><td>' + esc(x.letter) + '</td><td class="n">' + num(x.min, 2) + '%</td>' + (two ? '<td class="n">' + x.before + '</td>' : '') + '<td class="n">' + x.after + '</td></tr>').join('') + '</tbody></table></details>';
    return (two ? '<div class="legend"><span><i style="background:var(--series-2)"></i>Before bonus</span><span><i style="background:var(--series-1)"></i>Final</span></div>' : '') +
      '<div class="plotwrap">' + s + '</div>' + table;
  }

  /** Which file and which columns every part of the grade is read from, and what it is out of: the place to notice a file in the wrong slot. */
  function sourcesCard() {
    const sc = S.scheme;
    if (!sc.components.length) return '';
    const rows = sc.components.map(c => {
      const st = S.res.stats.comps[c.id], avg = st && st.n ? num(st.mean * 100, 1) + '%' : '\u2013';
      if (c.type === 'formula') return '<tr><td>' + esc(c.name || c.id) + '</td><td class="n">' + esc(c.weight) + '%</td><td class="muted">formula</td><td><code>' + esc(c.formula) + '</code></td><td class="n">\u2013</td><td class="n">' + avg + '</td></tr>';
      const f = S.files[c.slot], slot = slotOf(c.slot), cols = c.cols || [];
      const maxes = cols.map(col => (col.max != null && col.max !== '' ? Number(col.max) : f && f.an.byHeader[col.h] ? f.an.byHeader[col.h].max : null));
      const known = maxes.length > 0 && maxes.every(m => m != null && isFinite(m));
      const outOf = c.denom != null && c.denom !== '' ? esc(c.denom) + ' <span class="muted">(typed)</span>' : known ? num(maxes.reduce((a, b) => a + b, 0), 2) : '?';
      return '<tr><td>' + esc(c.name || c.id) + '</td><td class="n">' + esc(c.weight) + '%</td><td>' + esc(slot ? slot.label : '?') + '<div class="small muted">' + (f ? esc(f.name) : 'no file yet') + '</div></td><td>' +
        esc(cols.slice(0, 4).map(col => col.h).join(', ')) + (cols.length > 4 ? ' <span class="muted">and ' + (cols.length - 4) + ' more</span>' : '') + '</td><td class="n">' + outOf + '</td><td class="n">' + avg + '</td></tr>';
    }).join('');
    return '<div class="card"><h3>Where each part comes from</h3><p class="small muted" style="margin-bottom:8px">Check that every part reads the file and the columns you mean, and is out of what you expect. A class average that looks wrong is the quickest sign of a file in the wrong place.</p>' +
      '<div class="scroll"><table><thead><tr><th>Part</th><th class="n">Weight</th><th>File</th><th>Columns</th><th class="n">Out of</th><th class="n">Class average</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>';
  }

  function boxChart() {
    const comps = S.scheme.components.filter(c => S.res.stats.comps[c.id] && S.res.stats.comps[c.id].n);
    if (!comps.length) return '<p class="muted">Nothing to show yet.</p>';
    const W = 520, rowH = 34, m = { l: 150, r: 16, t: 8, b: 26 }, pw = W - m.l - m.r, H = m.t + m.b + rowH * comps.length;
    const xmax = Math.max(100, Math.ceil(Math.max.apply(null, comps.map(c => S.res.stats.comps[c.id].max * 100)) / 10) * 10);
    const X = v => m.l + v * 100 / xmax * pw;
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Spread of scores for each part of the grade">';
    for (let v = 0; v <= xmax; v += 20) s += '<line class="grid" x1="' + X(v / 100) + '" x2="' + X(v / 100) + '" y1="' + m.t + '" y2="' + (H - m.b) + '"/><text x="' + X(v / 100) + '" y="' + (H - 8) + '" text-anchor="middle">' + v + '%</text>';
    comps.forEach((c, i) => {
      const st = S.res.stats.comps[c.id], y = m.t + i * rowH + rowH / 2, name = c.name || c.id;
      s += '<text class="band" x="' + (m.l - 10) + '" y="' + (y + 4) + '" text-anchor="end">' + esc(name.length > 21 ? name.slice(0, 20) + '…' : name) + '</text>' +
        '<line class="s1l" x1="' + X(st.min) + '" x2="' + X(st.max) + '" y1="' + y + '" y2="' + y + '"/>' +
        '<rect class="s1" x="' + X(st.q1) + '" y="' + (y - 7) + '" width="' + Math.max(2, X(st.q3) - X(st.q1)) + '" height="14" rx="3"/>' +
        '<rect class="surface" x="' + (X(st.median) - 1) + '" y="' + (y - 7) + '" width="2" height="14"/>' +
        '<circle class="surface" cx="' + X(st.mean) + '" cy="' + y + '" r="6"/><circle class="ink" cx="' + X(st.mean) + '" cy="' + y + '" r="4"/>' +
        '<rect class="hit" x="' + m.l + '" y="' + (y - rowH / 2) + '" width="' + pw + '" height="' + rowH + '" data-tip="' + esc(name + '\nAverage ' + pct(st.mean) + '\nMedian ' + pct(st.median) +
          '\nMiddle half ' + pct(st.q1) + ' to ' + pct(st.q3) + '\nLowest ' + pct(st.min) + ', highest ' + pct(st.max)) + '"/>';
    });
    const table = '<details class="nums"><summary>Show the numbers</summary><table><thead><tr><th>Part</th><th class="n">Average</th><th class="n">Median</th><th class="n">Lowest</th><th class="n">Highest</th><th class="n">Std. dev.</th></tr></thead><tbody>' +
      comps.map(c => { const st = S.res.stats.comps[c.id]; return '<tr><td>' + esc(c.name || c.id) + '</td><td class="n">' + pct(st.mean) + '</td><td class="n">' + pct(st.median) + '</td><td class="n">' + pct(st.min) + '</td><td class="n">' + pct(st.max) + '</td><td class="n">' + pct(st.sd) + '</td></tr>'; }).join('') + '</tbody></table></details>';
    return '<div class="sub">Line: lowest to highest. Box: the middle half of the class. Gap in the box: median. Dot: average.</div><div class="plotwrap">' + s + '</svg></div>' + table;
  }

  /* ================= step 6: review ================= */

  function tagsFor(r) {
    const t = [];
    if (r.excluded) t.push('<span class="tag">left out</span>');
    else {
      if (r.percent == null && r.soFar) t.push('<span class="tag">partial: ' + num(r.soFar.weight, 0) + '% of the grade</span>');
      else if (r.percent == null) t.push('<span class="tag bad">not computed yet</span>');
      else if (r.finalLetterIdx == null) t.push('<span class="tag">final letter waiting</span>');
      if (r.bumped) t.push('<span class="tag up">raised by bonus</span>');
      if (r.lowered) t.push('<span class="tag near">lowered by a rule</span>');
      if (r.near) t.push('<span class="tag near">' + GB.gapText(r.near.gap) + ' below ' + esc(r.near.letter) + '</span>');
      Object.keys(r.comps).forEach(id => { if (r.comps[id].note) t.push('<span class="tag">' + esc(r.comps[id].note) + '</span>'); });
    }
    return t.join('');
  }

  function tableBody() {
    const sc = S.scheme, q = S.ui.q.trim().toLowerCase(), f = S.ui.filter, k = S.ui.sort.k, d = S.ui.sort.d;
    let rows = S.res.students.filter(r => {
      if (q && (r.name + ' ' + r.ids.sisLoginId + ' ' + r.ids.sisUserId + ' ' + r.section).toLowerCase().indexOf(q) < 0) return false;
      if (f === 'bumped') return r.bumped || r.lowered;
      if (f === 'near') return !!r.near;
      if (f === 'notes') return !r.excluded && Object.keys(r.comps).some(id => r.comps[id].note);
      if (f === 'out') return r.excluded;
      if (f === 'open') return !r.excluded && (r.percent == null || r.finalLetterIdx == null);
      return true;
    });
    const val = r => k === 'name' ? r.name.toLowerCase() : k === 'section' ? r.section : k === 'percent' ? (r.percent != null ? r.percent : r.soFar ? r.soFar.percent : null) : k === 'bonus' ? r.bonus.total :
      k === 'letter' ? (r.letterIdx == null ? null : -r.letterIdx) : k === 'final' ? (r.finalLetterIdx == null ? null : -r.finalLetterIdx) : (r.comps[k.slice(2)] ? r.comps[k.slice(2)].value : null);
    rows = rows.slice().sort((a, b) => {
      const x = val(a), y = val(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * d;
    });
    if (!rows.length) return '<tr><td colspan="' + (8 + sc.components.length) + '" class="muted">No students match.</td></tr>';
    return rows.map(r => '<tr class="click' + (r.excluded ? ' out' : '') + '" data-act="detail" data-i="' + r.i + '"><td><input type="checkbox" data-change="include" data-i="' + r.i + '"' + (r.excluded ? '' : ' checked') +
      ' aria-label="Include ' + esc(r.name) + ' in the upload"></td><td class="name">' + esc(r.name) + '<div class="small muted">' + esc(r.ids.sisLoginId || r.ids.sisUserId || r.ids.id) + '</div></td>' +
      sc.components.map(c => '<td class="n">' + (r.comps[c.id] ? pct(r.comps[c.id].value) : '–') + '</td>').join('') +
      '<td class="n"><b>' + (r.percent != null ? GB.shownPercent(S.scheme, r.percent, 2) + '%' : r.soFar ? num(r.soFar.percent, 2) + '%</b> <span class="muted small">so far</span><b>' : '\u2013') + '</b></td><td>' + esc(r.letter) + '</td><td class="n">' + num(r.bonus.total, 2) + '</td><td><b>' + esc(r.finalLetter) + '</b></td><td>' + tagsFor(r) + '</td></tr>').join('');
  }

  function viewReview() {
    const sc = S.scheme, st = S.res.stats;
    let h = head('Review', 'Check the whole class before anything goes to Canvas. Click a student to see exactly how their grade was worked out.');
    if (!S.roster) return h + issuesFor('roster');
    h += openQuestions('review');
    if (S.res.ready) h += '<div class="issue good"><div class="ico">' + SYM.good() + '</div><div><div class="kind">Ready</div><div class="title">Every student has a grade and nothing is waiting for an answer.</div></div></div>';
    else if (S.res.readyExceptNotDone) h += '<div class="issue warn"><div class="ico">' + SYM.part() + '</div><div><div class="kind">Ready so far, not everything is done</div><div class="title">Everything that can be finished is finished.</div>' +
      '<div class="detail">Still not done: ' + esc(S.res.notDone.join(', ')) + '. Those parts are left as placeholders, and letter grades wait for them.</div></div></div>';
    const notes = S.res.issues.filter(x => x.level === 'info');
    if (notes.length) h += '<details class="card nums" style="margin-top:0"><summary>' + plural(notes.length, 'note') + ' about the data (nothing you have to do)</summary><div class="mt">' + notes.map(x => issueHtml(x, 'review')).join('') + '</div></details>';
    const p = st.percent;
    if (p && p.n) {
      h += '<div class="tiles"><div class="tile"><div class="k">Students graded</div><div class="v">' + st.graded + '</div><div class="s">' + st.excluded + ' left out</div></div>' +
        '<div class="tile"><div class="k">Class average</div><div class="v">' + num(p.mean, 1) + '%</div><div class="s">std. dev. ' + num(p.sd, 1) + '</div></div>' +
        '<div class="tile"><div class="k">Median</div><div class="v">' + num(p.median, 1) + '%</div><div class="s">middle half ' + num(p.q1, 1) + ' to ' + num(p.q3, 1) + '</div></div>' +
        '<div class="tile"><div class="k">Lowest to highest</div><div class="v">' + num(p.min, 0) + ' – ' + num(p.max, 0) + '%</div><div class="s">course grade before bonus</div></div>' +
        (sc.bonus.rule.mode !== 'none' ? '<div class="tile"><div class="k">Letters raised by bonus</div><div class="v">' + st.bumped + '</div><div class="s">' + (sc.bonus.rule.mode === 'step' ? st.qualifies + ' passed the bonus cutoff' : sc.bonus.rule.mode === 'custom' ? st.qualifies + ' fit a rule' + (st.lowered ? ', ' + st.lowered + ' lowered' : '') : 'bonus adds to the percentage') + '</div></div>' : '') +
        '<div class="tile"><div class="k">Close to a cutoff</div><div class="v">' + st.near + '</div><div class="s">within ' + esc(sc.nearMargin) + ' points below</div></div></div>';
      h += sourcesCard();
      h += '<div class="charts"><div class="card chart wide"><h3>Grade curve</h3><div class="sub">Course grade before bonus, one bar per percentage point, with the letter cutoffs</div>' + curveChart() + '</div>' +
        '<div class="card chart"><h3>Letter grades</h3><div class="sub">How many students get each letter</div>' + letterChart() + '</div>' +
        '<div class="card chart"><h3>Each part of the grade</h3>' + boxChart() + '</div>';
      const bv = S.res.students.filter(x => !x.excluded && !x.isTest && x.bonus.total != null).map(x => x.bonus.total);
      if (sc.bonus.items.length && bv.length) h += '<div class="card chart"><h3>Total bonus points</h3><div class="sub">How many students have each amount</div>' + bonusChart(bv) + '</div>';
      h += '</div>';
    } else if (st.soFar && st.soFar.n) {
      const sf = st.soFar;
      const waitingParts = sc.components.filter(c => Number(c.weight) > 0 && !(st.comps[c.id] && st.comps[c.id].n === st.graded));
      h += '<div class="issue info"><div class="ico">' + SYM.info() + '</div><div><div class="kind">Partial results</div><div class="title">The course grade is not complete yet, so this shows the grade so far</div><div class="detail">' +
        'It counts the parts that are available (' + num(st.soFarWeight, 2) + '% of the grade) and re-scales them to 100. Still waiting: ' +
        esc(waitingParts.map(c => (c.name || c.id) + ' (' + num(Number(c.weight), 2) + '%)').join(', ') || 'nothing') + '. No letter grades are given until the grade is complete.</div></div></div>';
      h += '<div class="tiles"><div class="tile"><div class="k">Students graded</div><div class="v">' + st.graded + '</div><div class="s">' + st.excluded + ' left out</div></div>' +
        '<div class="tile"><div class="k">Average so far</div><div class="v">' + num(sf.mean, 1) + '%</div><div class="s">std. dev. ' + num(sf.sd, 1) + '</div></div>' +
        '<div class="tile"><div class="k">Median so far</div><div class="v">' + num(sf.median, 1) + '%</div><div class="s">middle half ' + num(sf.q1, 1) + ' to ' + num(sf.q3, 1) + '</div></div>' +
        '<div class="tile"><div class="k">Lowest to highest</div><div class="v">' + num(sf.min, 0) + ' \u2013 ' + num(sf.max, 0) + '%</div><div class="s">grade so far</div></div>' +
        '<div class="tile"><div class="k">Share of grade counted</div><div class="v">' + num(st.soFarWeight, 0) + '%</div><div class="s">of ' + num(st.totalWeight, 0) + '% in total</div></div></div>';
      const sv = S.res.students.filter(x => !x.excluded && !x.isTest && x.soFar).map(x => x.soFar.percent);
      const lo = Math.max(0, Math.floor(Math.min.apply(null, sv) / 10) * 10), hi = Math.max(100, Math.ceil(Math.max.apply(null, sv) / 10) * 10);
      h += sourcesCard();
      h += '<div class="charts"><div class="card chart wide"><h3>Grade so far</h3><div class="sub">From the parts that are available, one bar per percentage point. Letter cutoffs are not drawn because the grade is not complete.</div>' +
        histogram(sv, { W: 1000, H: 270, lo, hi, bin: 1, unit: '%', label: 'Histogram of the grade so far' }) + '</div>' +
        '<div class="card chart"><h3>Each part of the grade</h3>' + boxChart() + '</div>';
      const bv = S.res.students.filter(x => !x.excluded && !x.isTest && x.bonus.total != null).map(x => x.bonus.total);
      if (sc.bonus.items.length && bv.length) h += '<div class="card chart"><h3>Total bonus points</h3><div class="sub">How many students have each amount</div>' + bonusChart(bv) + '</div>';
      h += '</div>';
    }
    const th = (k, label, cls) => '<th class="' + (cls || '') + '"><button data-act="sort" data-k="' + esc(k) + '">' + esc(label) + (S.ui.sort.k === k ? (S.ui.sort.d > 0 ? ' ▲' : ' ▼') : '') + '</button></th>';
    h += '<div class="card"><div class="row mid" style="margin-bottom:10px"><h3 class="grow" style="margin:0">Every student</h3><input data-search placeholder="Search name or ID" value="' + esc(S.ui.q) + '" aria-label="Search students">' +
      '<select data-change="filter" aria-label="Show">' + [['all', 'Everyone'], ['bumped', S.scheme.bonus.rule.mode === 'custom' ? 'Letter changed by a rule' : 'Raised by bonus'], ['near', 'Close to a cutoff'], ['notes', 'Has a note'], ['open', 'Not computed yet'], ['out', 'Left out']].map(([v, l]) => opt(v, l, S.ui.filter)).join('') + '</select></div>' +
      '<div class="scroll tall" data-keep="students"><table><thead><tr><th title="Untick to leave a student out of the upload">In upload</th>' + th('name', 'Student') + sc.components.map(c => th('c:' + c.id, c.id, 'n')).join('') +
      th('percent', 'Grade', 'n') + th('letter', 'Letter') + th('bonus', 'Bonus', 'n') + th('final', 'Final') + '<th>Notes</th></tr></thead><tbody id="tbody">' + tableBody() + '</tbody></table></div></div>';
    return h;
  }

  function showDetail(i) {
    const r = S.res.students[i], sc = S.scheme;
    let h = '<dl class="kv"><dt>SIS Login ID</dt><dd>' + esc(r.ids.sisLoginId || '–') + '</dd><dt>SIS User ID</dt><dd>' + esc(r.ids.sisUserId || '–') + '</dd><dt>Section</dt><dd>' + esc(r.section || '–') + '</dd></dl>';
    if (r.excluded) return dialog(r.name, h + '<p class="mt">This student is left out of the upload.</p>');
    h += '<h4>Parts of the grade</h4><table><thead><tr><th>Part</th><th>How it was worked out</th><th class="n">Result</th><th class="n">Weight</th><th class="n">Adds</th></tr></thead><tbody>';
    sc.components.forEach(c => {
      const x = r.comps[c.id];
      let how = '';
      if (!x) how = 'not computed';
      else if (c.type === 'formula') how = esc(c.formula);
      else how = x.detail.map(d => '<span class="tag' + (x.dropped.indexOf(d.h) >= 0 ? ' near' : '') + '">' + esc(d.h) + ' ' + (d.v == null ? '?' : num(d.v, 2)) + '/' + num(d.max, 2) + (d.blank ? ' (blank)' : '') + (x.dropped.indexOf(d.h) >= 0 ? ' dropped' : '') + '</span>').join('') +
        (x.points != null ? '<div class="small muted">' + num(x.points, 2) + ' out of ' + num(x.denom, 2) + '</div>' : '') + (x.note ? '<div class="small">' + esc(x.note) + '</div>' : '');
      const w = Number(c.weight) || 0;
      h += '<tr><td>' + esc(c.name || c.id) + '<div class="small muted">' + esc(c.id) + '</div></td><td>' + how + '</td><td class="n">' + (x ? pct(x.value) : '–') + '</td><td class="n">' + num(w, 2) + '%</td><td class="n">' + (x && x.value != null && w ? num(w * x.value, 2) : '–') + '</td></tr>';
    });
    h += '<tr><td colspan="4"><b>' + (r.percent == null && r.soFar ? 'Grade so far, from the ' + num(r.soFar.weight, 2) + '% of the grade that is available' : 'Course grade') + '</b></td><td class="n"><b>' +
      (r.percent != null ? GB.shownPercent(S.scheme, r.percent, 4) + '%' : r.soFar ? num(r.soFar.percent, 4) + '%' : '\u2013') + '</b></td></tr></tbody></table>';
    h += '<p class="mt">Letter before bonus: <b>' + esc(r.letter || '–') + '</b></p>';
    if (sc.bonus.items.length) {
      h += '<h4>Bonus</h4><table><tbody>' + sc.bonus.items.map(b => { const x = r.bonus.items[b.id]; return '<tr><td>' + esc(b.name) + '</td><td class="n">' + (x ? num(x.raw, 2) + ' × ' + num(Number(b.scale), 2) + ' = ' + num(x.worth, 2) : '–') + '</td></tr>'; }).join('') +
        '<tr><td><b>Total bonus</b></td><td class="n"><b>' + num(r.bonus.total, 2) + '</b></td></tr></tbody></table>';
      const rule = sc.bonus.rule;
      if (rule.mode === 'step') h += '<p class="mt">' + (r.qualifies ? 'This is ' + (rule.op === '>=' ? 'at least ' : 'more than ') + esc(rule.threshold) + ', so the bonus applies' + (r.bumped ? ' and the letter moves up.' : ', but the letter does not move.') : 'This is not ' + (rule.op === '>=' ? 'at least ' : 'more than ') + esc(rule.threshold) + ', so the letter stays.') + '</p>';
      if (rule.mode === 'points') h += '<p class="mt">The bonus adds ' + num(r.bonusPct, 2) + ' percentage points, giving ' + (r.finalPercent == null ? '–' : num(r.finalPercent, 4) + '%') + '.</p>';
    }
    if (sc.bonus.rule.mode === 'custom' && (sc.bonus.rule.rules || []).length) {
      h += '<h4>Bonus rules</h4><table><tbody>' + sc.bonus.rule.rules.map((q, n) => '<tr><td>' + esc(q.name || 'Rule ' + (n + 1)) + '<div class="small muted"><code>' + esc(q.when) + '</code></div></td><td>' +
        (r.finalLetterIdx == null ? '<span class="tag">not known yet</span>' : r.rules.indexOf(q.id) >= 0 ? '<span class="tag up">used</span>' : '<span class="tag">not used</span>') + '</td></tr>').join('') + '</tbody></table>';
      if (r.finalLetterIdx != null && r.bonusPct) h += '<p class="mt">The rules add ' + num(r.bonusPct, 2) + ' percentage points, giving ' + num(r.finalPercent, 4) + '%.</p>';
    }
    h += '<p class="mt" style="font-size:18px">Final letter: <b>' + esc(r.finalLetter || '–') + '</b> ' + tagsFor(r) + '</p>';
    dialog(r.name, h);
  }

  /* ================= step 7: send to Canvas ================= */

  function kindOptions(cur) {
    const sc = S.scheme, o = [opt('none', 'Leave unchanged', cur)];
    sc.components.forEach(c => o.push(opt('component:' + c.id, (c.name || c.id) + ' (' + c.id + ')', cur)));
    o.push(opt('percent', GB.bonusAddsPercent(sc.bonus.rule) ? 'Course grade % before bonus' : 'Course grade %', cur));
    if (GB.bonusAddsPercent(sc.bonus.rule)) o.push(opt('finalPercent', 'Course grade % with bonus', cur));
    o.push(opt('letter', sc.bonus.rule.mode === 'none' ? 'Letter grade' : 'Letter before bonus', cur));
    if (sc.bonus.rule.mode !== 'none') o.push(opt('finalLetter', 'Final letter (with bonus)', cur));
    o.push(opt('bonus', 'Total bonus points', cur));
    if (cur === 'finalPercent' && !GB.bonusAddsPercent(sc.bonus.rule)) o.push(opt('finalPercent', 'Course grade % with bonus (not available with this bonus rule)', cur));
    if (cur === 'finalLetter' && sc.bonus.rule.mode === 'none') o.push(opt('finalLetter', 'Final letter with bonus (not available: the bonus rule is off)', cur));
    return o.join('');
  }
  const kindValue = e => (!e || !e.kind || e.kind === 'none' ? 'none' : e.kind === 'component' ? 'component:' + e.comp : e.kind);
  const numericKind = k => k === 'component' || k === 'percent' || k === 'finalPercent';

  function colStatus(n) {
    const c = n >= 0 && S.res.columns ? S.res.columns[n] : null;
    if (!c) return '';
    if (c.pending) return '<span class="pill warn" data-tip="' + esc(c.waiting.join('\n')) + '">Not done yet</span>';
    return c.ready ? '<span class="pill ok">Ready</span>' : '<span class="pill warn" data-tip="' + esc(c.waiting.slice(0, 6).join('\n')) + '">Waiting</span>';
  }

  function viewExport() {
    const sc = S.scheme;
    let h = head('Send to Canvas', 'Choose which result goes into which Canvas column, then download the file and import it in Canvas.');
    if (!S.roster) return h + issuesFor('roster');
    const as = S.roster.assignments.filter(a => !a.readOnly && !a.blankHeader);
    h += '<div class="card"><h3>Canvas columns</h3><div class="scroll"><table><thead><tr><th>Canvas column</th><th class="n">Points possible</th><th>What goes in it</th><th>Scaled to</th><th>Status</th></tr></thead><tbody>' +
      as.map(a => {
        const n = sc.export.findIndex(e => !e.isNew && e.c === a.c), e = n >= 0 ? sc.export[n] : null;
        return '<tr><td>' + esc(a.name) + (a.canvasId ? ' <span class="muted small">#' + esc(a.canvasId) + '</span>' : '') + '</td><td class="n">' + (a.points == null ? '–' : num(a.points, 2)) + '</td><td><select data-change="mapKind" data-c="' + a.c + '">' +
          kindOptions(kindValue(e)) + '</select></td><td>' + (e && numericKind(e.kind) ? inp('scheme.export.' + n + '.outOf', e.outOf, { cls: 'num', num: true, nul: true }) + ' points' : '') + '</td><td>' + colStatus(n) + '</td></tr>';
      }).join('') +
      sc.export.map((e, n) => (e.isNew || e.c != null || !e.kind || e.kind === 'none') ? '' : '<tr><td>' + esc(e.name || 'Unnamed column') + ' <span class="tag near">not in this Canvas export</span></td><td class="n">–</td><td>' +
        'Was set to: ' + esc(e.kind === 'component' ? 'part ' + e.comp : e.kind) + ' ' + btn('Remove', 'rmExport', { n }, 'ghost danger') + '</td><td></td><td>' + colStatus(n) + '</td></tr>').join('') +
      sc.export.map((e, n) => !e.isNew ? '' : '<tr><td>' + inp('scheme.export.' + n + '.name', e.name, { ph: 'New column name' }) + ' <span class="tag">new in Canvas</span></td><td class="n">–</td><td><select data-change="mapKindNew" data-n="' + n + '">' +
        kindOptions(kindValue(e)) + '</select> ' + btn('Remove', 'rmExport', { n }, 'ghost danger') + '</td><td>' + (numericKind(e.kind) ? inp('scheme.export.' + n + '.outOf', e.outOf, { cls: 'num', num: true, nul: true }) + ' points' : '') + '</td><td>' + colStatus(n) + '</td></tr>').join('') +
      '</tbody></table></div><div class="row mt">' + btn('Add a column that is not in Canvas yet', 'addExport') +
      '<label class="row mid small" style="gap:8px">Decimal places in the file ' + inp('scheme.exportDecimals', sc.exportDecimals, { cls: 'num', num: true }) + '</label></div>' +
      '<p class="small muted mt">Columns set to "Leave unchanged" stay in the file exactly as Canvas exported them. Read-only totals from Canvas are never written.</p></div>';
    h += issuesFor('export');
    const others = S.res.issues.filter(i => i.level !== 'info' && i.step !== 'export');
    if (others.length) h += '<div class="card"><h3>' + plural(others.length, 'open question') + ' on earlier steps</h3>' + others.sort((a, b) => rank[a.level] - rank[b.level]).map(i => issueHtml(i, 'export')).join('') + '</div>';

    const mappedIdx = sc.export.map((e, n) => (e.kind && e.kind !== 'none' ? n : -1)).filter(n => n >= 0);
    const readyIdx = S.res.readyColumns || [];
    const ex = readyIdx.length ? GB.buildCanvasCSV(stateForEngine(), S.res, readyIdx) : null;
    const partial = readyIdx.length > 0 && readyIdx.length < mappedIdx.length;
    h += '<div class="card"><h3>The Canvas file</h3><p class="muted">It is your Canvas export with data added: every column and every row, in the same order. Only the grade cells of the ready columns are filled in. ' +
      'The posting and points rows, the read-only totals, the override columns and anything you did not map stay exactly as Canvas exported them.</p>';
    if (!mappedIdx.length) h += '<p class="mt">Map at least one column to see the file.</p>';
    else if (!ex) h += '<p class="mt">No column is ready yet. Hover over a Waiting label above to see what that column needs.</p>';
    else {
      h += '<p class="mt"><b>' + plural(ex.count, 'student') + '</b> get values in ' + (partial ? '<b>' + readyIdx.length + ' of ' + mappedIdx.length + '</b> mapped columns.' : plural(readyIdx.length, 'column') + '.') + '</p>';
      if (partial) {
        const wait = mappedIdx.filter(n => readyIdx.indexOf(n) < 0);
        const allNotDone = wait.every(n => S.res.columns[n] && S.res.columns[n].pending);
        h += '<div class="issue info mt"><div class="ico">' + SYM.info() + '</div><div><div class="kind">' + (allNotDone ? 'Not done yet' : 'Some columns are waiting') + '</div><div class="title">' + plural(wait.length, 'column') +
          (wait.length === 1 ? ' keeps' : ' keep') + ' the placeholder from your Canvas export</div><div class="detail">Nothing is written into ' + (wait.length === 1 ? 'it' : 'them') + ', not even a 0: ' +
          esc(wait.map(n => (S.roster.assignments.find(a => a.c === sc.export[n].c) || { name: sc.export[n].name }).name + ' (' + ((S.res.columns[n] && S.res.columns[n].waiting[0]) || 'waiting') + ')').join('; ')) + '.</div></div></div>';
      }
      h += '<div class="scroll mt"><table><tbody>' + ex.rows.slice(0, 8).map((r, i) => '<tr>' + r.map((c, k) => (i === 0 ? '<th>' : '<td' + (ex.written.indexOf(k) >= 0 && i > S.roster.metaRows.length ? ' class="n"><b' : '') + '>') + esc(c) +
        (i === 0 ? '</th>' : (ex.written.indexOf(k) >= 0 && i > S.roster.metaRows.length ? '</b>' : '') + '</td>')).join('') + '</tr>').join('') + '</tbody></table></div>' +
        '<p class="small muted">' + (ex.rows.length > 8 ? 'First rows shown, ' + (ex.rows.length - 8) + ' more in the file. ' : '') + 'Values this page filled in are in bold.</p>';
    }
    h += '<div class="row mt"><button class="btn primary big" data-act="dlCanvas"' + (ex ? '' : ' disabled') + '>Download the Canvas file</button></div></div>';
    h += '<div class="card"><h3>Your own copy of the results</h3><p class="muted">Every number this page worked out, one row per student, plus a summary of the setup. It works with partial results too. This is for your records: Canvas cannot import it.</p><div class="row mt">' +
      '<button class="btn big" data-act="dlExcel"' + (S.res.students.length ? '' : ' disabled') + '>Download as Excel (.xlsx)</button>' +
      '<button class="btn big" data-act="dlResults"' + (S.res.students.length ? '' : ' disabled') + '>Download as CSV</button></div></div>';
    h += reportsCard();
    h += '<div class="card"><h3>Importing into Canvas</h3><ol class="how"><li><b>Start from a fresh export.</b> The file holds every column as it was when you exported the gradebook. If someone changed a grade in Canvas after that, uploading this file would put the old value back. ' +
      'If the gradebook may have changed, export it again, add the new export on step 1, and download again.</li>' +
      '<li>In Canvas, open <b>Grades</b>, then <b>Import</b>, and choose the downloaded file.</li>' +
      '<li>Canvas shows every change before saving. Grades that would go <b>down</b> are marked in red. Read that screen: it should list only the columns you filled in here. If it lists any other column, stop and start again from a fresh export.</li>' +
      '<li>A column Canvas does not recognise is offered as a new assignment. Canvas asks how many points it is worth.</li>' +
      '<li>Letters only import into a column whose "Display Grade as" is Letter Grade, using letters from that column’s grading scheme.</li>' +
      '<li>Click <b>Save Changes</b>. Students see the new grades according to each column’s posting policy.</li></ol></div>';
    return h;
  }

  /* ================= build your own export ================= */

  function reportCard(rep, r) {
    const sc = S.scheme, base = 'scheme.reports.' + r, fields = GB.reportFields(sc);
    const built = GB.buildReport(stateForEngine(), S.res, rep);
    const groups = [];
    fields.forEach(f => { let g = groups.find(x => x.name === f.group); if (!g) groups.push(g = { name: f.group, list: [] }); g.list.push(f); });
    const kindSel = (c, k) => {
      const cur = JSON.stringify([c.kind, c.ref || '', c.col || '']), known = fields.some(f => JSON.stringify([f.kind, f.ref, f.col]) === cur);
      return '<select data-change="repColKind" data-r="' + r + '" data-k="' + k + '" class="' + (known ? '' : 'bad') + '" aria-label="What goes in column ' + (k + 1) + '">' + (known ? '' : opt(cur, 'Choose…', cur)) +
        groups.map(g => '<optgroup label="' + esc(g.name) + '">' + g.list.map(f => opt(JSON.stringify([f.kind, f.ref, f.col]), f.label, cur)).join('') + '</optgroup>').join('') + '</select>';
    };
    const bad = k => built.errors.some(e => e.col === k);
    let h = '<div class="card"><div class="row mid">' + field('Name of this export', inp(base + '.name', rep.name), 'grow') + btn('Remove this export', 'rmReport', { r }, 'danger right') + '</div>' +
      '<h4>Columns (' + rep.columns.length + ')</h4><div class="scroll"><table class="cols"><thead><tr><th class="n">#</th><th>Column title</th><th>What goes in it</th><th>Details</th><th></th></tr></thead><tbody>' +
      rep.columns.map((c, k) => '<tr' + (bad(k) ? ' class="badrow"' : '') + '><td class="n">' + (k + 1) + '</td><td>' + inp(base + '.columns.' + k + '.title', c.title, { ph: 'Title' }) + '</td><td>' + kindSel(c, k) + '</td><td>' +
        (c.kind === 'formula' ? inp(base + '.columns.' + k + '.formula', c.formula, { cls: 'code wide', ph: 'for example max(MT1, MT2), or FINAL >= 60%' }) +
          ' <select data-set="' + base + '.columns.' + k + '.as" aria-label="How a number is written">' + opt('number', 'as it is', c.as) + opt('percent', 'times 100, as a %', c.as) + '</select>'
          : c.kind === 'text' ? inp(base + '.columns.' + k + '.text', c.text, { ph: 'Text for every row' }) : '') + '</td><td class="acts">' +
        '<button class="btn sm" data-act="repColMove" data-r="' + r + '" data-k="' + k + '" data-by="-1" aria-label="Move column ' + (k + 1) + ' up"' + (k === 0 ? ' disabled' : '') + '>↑</button>' +
        '<button class="btn sm" data-act="repColMove" data-r="' + r + '" data-k="' + k + '" data-by="1" aria-label="Move column ' + (k + 1) + ' down"' + (k === rep.columns.length - 1 ? ' disabled' : '') + '>↓</button>' +
        '<button class="btn sm danger" data-act="rmRepCol" data-r="' + r + '" data-k="' + k + '" aria-label="Remove column ' + (k + 1) + '">×</button></td></tr>').join('') +
      '</tbody></table></div><div class="row mt">' + btn('Add a column', 'addRepCol', { r }) + btn('Start again from the standard columns', 'repStandard', { r }, 'ghost') + '</div>' +
      '<h4>Rows</h4><div class="sentence">Include <select data-set="' + base + '.rows" class="' + (rep.rows ? '' : 'bad') + '">' + (rep.rows ? '' : opt('', 'Choose…', '')) + opt('upload', 'every student in the upload', rep.rows) + opt('all', 'every student on the class list', rep.rows) +
      opt('out', 'only students left out of the upload', rep.rows) + opt('changed', 'only students whose letter the bonus changed', rep.rows) + opt('when', 'only students who meet a condition', rep.rows) + '</select>' +
      (rep.rows === 'when' ? ' ' + inp(base + '.when', rep.when, { cls: 'code wide' + (built.errors.some(e => e.when) ? ' bad' : ''), ph: 'for example GRADE < 70% or FINAL = 0' }) : '') + '</div>' +
      '<div class="sentence">Sort by <select data-change="repSort" data-r="' + r + '">' + opt('', 'the order of the class list', rep.sortBy == null ? '' : rep.sortBy) +
      rep.columns.map((c, k) => opt(k, (k + 1) + '. ' + (String(c.title || '').trim() || 'untitled'), rep.sortBy == null ? '' : rep.sortBy)).join('') + '</select>' +
      (rep.sortBy != null ? ' <label class="row mid" style="gap:6px"><input type="checkbox" data-set="' + base + '.desc"' + (rep.desc ? ' checked' : '') + '> highest first</label>' : '') +
      ' <span>with</span> ' + inp(base + '.decimals', rep.decimals, { cls: 'num', num: true }) + ' <span>decimal places</span></div>';
    if (rep.columns.some(c => c.kind === 'formula') || rep.rows === 'when')
      h += '<details class="nums"><summary>Names you can use in a formula or a condition</summary>' + namesTable(true) + '<p class="small muted mt">' + FORMULA_HELP + ' A test such as <code>FINAL &gt;= 60%</code> is written as yes or no.</p></details>';
    if (built.errors.length) {
      h += '<div class="issue block mt"><div class="ico">' + SYM.block() + '</div><div><div class="kind">Needs an answer</div><div class="title">This export cannot be made yet</div><div class="detail"><ul class="plain">' +
        built.errors.map(e => '<li>' + esc(e.msg) + '</li>').join('') + '</ul></div></div></div>';
    } else {
      h += '<p class="mt"><b>' + plural(built.count, 'student') + '</b>, ' + plural(built.head.length, 'column') + '.' +
        (built.skipped ? ' ' + plural(built.skipped, 'student') + ' left out because the condition cannot be worked out for them yet.' : '') +
        (S.res.ready ? '' : ' <span class="tag near">not final: questions are still open</span>') + '</p>' +
        '<div class="scroll mt"><table class="preview"><thead><tr>' + built.head.map(x => '<th>' + esc(x) + '</th>').join('') + '</tr></thead><tbody>' +
        built.rows.slice(0, 5).map((row, i) => '<tr>' + row.map((c, k) => '<td' + (typeof built.typed[i][k] === 'number' ? ' class="n"' : '') + '>' + esc(c.length > 60 ? c.slice(0, 59) + '…' : c) + '</td>').join('') + '</tr>').join('') +
        '</tbody></table></div>' + (built.rows.length > 5 ? '<p class="small muted">First 5 rows shown, ' + (built.rows.length - 5) + ' more in the file.</p>' : built.rows.length ? '' : '<p class="small muted">No student matches.</p>');
    }
    const off = built.errors.length || !built.count ? ' disabled' : '';
    return h + '<div class="row mt"><button class="btn big" data-act="dlReport" data-r="' + r + '" data-as="xlsx"' + off + '>Download as Excel (.xlsx)</button>' +
      '<button class="btn big" data-act="dlReport" data-r="' + r + '" data-as="csv"' + off + '>Download as CSV</button></div></div>';
  }

  function reportsCard() {
    const list = S.scheme.reports || [];
    return '<div class="card"><h3>Build your own export</h3><p class="muted">Choose exactly which columns and which students go into a file, in your order, with your own titles. A column can also be a formula you write. ' +
      'The export is saved with your setup, so it is there again next term. Like the copy above, it holds student data and Canvas cannot import it.</p><div class="row mt">' +
      btn(list.length ? 'Add another export' : 'Build an export', 'addReport', {}, list.length ? '' : 'primary') + '</div></div>' + list.map(reportCard).join('');
  }

  /* ================= render ================= */

  const VIEWS = { roster: viewRoster, files: viewFiles, formula: viewFormula, bonus: viewBonus, scale: viewScale, review: viewReview, export: viewExport };

  function render() {
    const keep = {};
    document.querySelectorAll('[data-keep]').forEach(el => { keep[el.dataset.keep] = el.scrollTop; });
    renderNav();
    const back = S.restoredAt ? '<div class="issue good"><div class="ico">' + SYM.good() + '</div><div><div class="kind">Picked up where you left off</div><div class="title">Your files and answers were saved in this browser.</div>' +
      '<div class="detail">Last saved ' + esc(new Date(S.restoredAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })) + '. Nothing was sent anywhere.</div><div class="acts">' + btn('OK', 'dismissRestored', {}, 'primary') + btn('Start over instead', 'startOver') + '</div></div></div>' : '';
    S.ui.head = { title: '', lead: '' };
    const view = VIEWS[S.step]();
    const at = STEPS.findIndex(x => x[0] === S.step);
    const open = S.res.issues.filter(i => i.level !== 'info' && i.key !== 'no-roster').length;
    const status = !S.roster ? '' : S.res.ready ? '<span class="pill ok">Ready to send</span>' : (!open && S.res.readyExceptNotDone) ? '<span class="pill warn">Ready, except what is not done yet</span>' : open ? '<span class="pill ' + (S.res.blocking ? 'bad' : 'warn') + '">' + plural(open, 'open question') + '</span>' : '';
    $('#head').innerHTML = '<div><div class="eyebrow">Step ' + (at + 1) + ' of ' + STEPS.length + '</div><h1>' + esc(S.ui.head.title) + '</h1><p>' + S.ui.head.lead + '</p></div><div class="ph-side">' + status + '</div>';
    $('#main').innerHTML = back + view;
    $('#foot').innerHTML = (at > 0 ? btn('Back', 'go', { step: STEPS[at - 1][0] }) : '<span></span>') +
      (at < STEPS.length - 1 ? btn('Next: ' + STEPS[at + 1][1], 'go', { step: STEPS[at + 1][0] }, 'primary') : '');
    document.querySelectorAll('[data-keep]').forEach(el => { if (keep[el.dataset.keep]) el.scrollTop = keep[el.dataset.keep]; });
  }
  function refresh() {
    try { S.res = GB.compute(stateForEngine()); S.crashed = false; }
    catch (e) {
      // Should never happen. If it does, show it plainly instead of a blank page, and do not save over good work.
      S.crashed = true;
      S.res = { issues: [{ level: 'block', step: S.step, key: 'crash', title: 'Something in these files or settings could not be processed', detail: 'Nothing was calculated, so nothing can be downloaded. Undo your last change, or use Start over. Technical detail: ' + String(e && e.message).slice(0, 160) }],
        students: [], links: {}, order: [], letterCounts: [], unresolved: [], blocking: 1, toConfirm: 0, ready: false,
        stats: { percent: { n: 0 }, finalPercent: { n: 0 }, bonus: { n: 0 }, comps: {}, graded: 0, excluded: 0, bumped: 0, qualifies: 0, near: 0 } };
    }
    persist();
    try { render(); } catch (e) { $('#main').innerHTML = '<div class="issue block"><div class="ico">' + SYM.block() + '</div><div><div class="kind">Needs an answer</div><div class="title">This step could not be shown</div><div class="detail">' + esc(String(e && e.message).slice(0, 160)) + '</div><div class="acts">' + btn('Start over', 'startOver') + '</div></div></div>'; }
    if (!S.crashed) saveSoon();
  }
  let pending = false;
  function refreshSoon() {
    if (pending) return;
    pending = true;
    setTimeout(() => {
      pending = false;
      const a = document.activeElement;
      const q = v => String(v).replace(/["\\]/g, '\\$&');
      const key = a && a.dataset ? (a.dataset.set ? '[data-set="' + a.dataset.set + '"]' : a.hasAttribute('data-pickq') ? '[data-pickq]' : a.hasAttribute('data-search') ? '[data-search]' :
        a.dataset.change ? '[data-change="' + a.dataset.change + '"]' + ['slot', 'row', 'n', 'c', 'i', 'kind', 'h'].filter(k => a.dataset[k] != null).map(k => '[data-' + k + '="' + q(a.dataset[k]) + '"]').join('') : null) : null;
      refresh();
      if (key) { const el = document.querySelector(key); if (el && el.type !== 'radio') { el.focus(); if (el.select && el.tagName === 'INPUT' && el.type !== 'checkbox') { try { el.select(); } catch (e) { /* not selectable */ } } } }
    }, 0);
  }

  function setPath(path, value) {
    const parts = path.split('.');
    let o = S;
    for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]];
    o[parts[parts.length - 1]] = value;
  }

  function download(name, data, type) {
    const url = URL.createObjectURL(new Blob([data], { type: type || 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  const today = () => { const d = new Date(), p = n => (n < 10 ? '0' : '') + n; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };
  /** Forget the answers given about a part or bonus source that is being removed, so a later one with the same short name starts clean. */
  const forgetAnswers = (kinds, id) => { Object.keys(S.scheme.acks || {}).forEach(k => { const seg = k.split(':'); if (kinds.indexOf(seg[0]) >= 0 && seg[1] === id) delete S.scheme.acks[k]; }); };
  const RULE_ACKS = ['crule-all', 'crule-nobody', 'crule-neg', 'crule-pct', 'crule-shadow', 'crule-big', 'crule-part', 'crule-small', 'crule-tiny', 'crule-same'];
  const blankRule = list => ({ id: newId('r', list), name: '', when: '', then: 'up', steps: 1, amount: '', letter: '', lowest: null });
  /** A column title that no other column of the export has yet. */
  const freeTitle = (rep, want) => { let t = want, k = 2; while (rep.columns.some(c => String(c.title).trim().toLowerCase() === t.toLowerCase())) t = want + ' ' + k++; return t; };
  const newId = (prefix, list) => { let n = list.length + 1; while (list.some(x => x.id === prefix + n)) n++; return prefix + n; };
  // Like newId, but also skips a name that a rule, a formula or an export still mentions (left over from something
  // that was removed), so the new part or bonus source cannot silently take its place there.
  const unusedId = (prefix, list) => {
    const sc = S.scheme, t = [];
    sc.components.forEach(c => t.push(c.formula));
    ((sc.bonus.rule && sc.bonus.rule.rules) || []).forEach(q => { if (q) t.push(q.when, q.amount); });
    (sc.reports || []).forEach(r => { t.push(r.when); (r.columns || []).forEach(c => t.push(c.formula, c.ref)); });
    (sc.export || []).forEach(e => { if (e) t.push(e.comp); });
    const words = ' ' + t.filter(x => typeof x === 'string').join(' ').replace(/[^A-Za-z0-9_]+/g, ' ') + ' ';
    let n = list.length + 1;
    while (list.some(x => x.id === prefix + n) || words.indexOf(' ' + prefix + n + ' ') >= 0) n++;
    return prefix + n;
  };
  const colsOf = (kind, n) => (kind === 'c' ? S.scheme.components[n].cols.map(x => x.h) : S.scheme.bonus.items[n].cols);
  function setCols(kind, n, headers) {
    if (kind === 'c') { const c = S.scheme.components[n], old = new Map(c.cols.map(x => [x.h, x])); c.cols = headers.map(h => old.get(h) || { h, max: null }); }
    else S.scheme.bonus.items[n].cols = headers;
  }

  /* ================= actions ================= */

  const ACT = {
    go: d => { S.step = d.step; S.ui.picker = null; render(); window.scrollTo(0, 0); },
    closeDlg: () => $('#dlg').close(),
    theme: () => {
      themeMem = themeMem === 'auto' ? 'light' : themeMem === 'light' ? 'dark' : 'auto';
      try { if (themeMem === 'auto') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, themeMem); } catch (e) { /* ignore */ }
      applyTheme();
    },
    dismissRestored: () => { S.restoredAt = null; render(); },
    matchAll: d => { S.ui.matchAll = S.ui.matchAll === d.slot ? null : d.slot; render(); },
    eraseDamaged: () => { eraseSaved(); $('#dlg').close(); },
    saveInfo: () => dialog('Autosave',
      '<p>' + (S.save.on ? '<b>Autosave is on.</b> The files you open and every answer you give, <b>student names and grades included</b>, are kept in this browser on this computer. Close the page, open it again later, and you carry on where you stopped.'
        : '<b>Autosave is off.</b> Nothing about students is kept in this browser. If you close the page, the files you opened and your answers are gone unless you used Save work.') + '</p>' +
      '<p class="mt muted">Autosaved work never leaves this computer. On a shared computer, keep autosave off, or use Start over when you finish so the next person cannot open it.</p>' +
      (S.save.error && S.save.on ? '<p class="mt"><b>This browser refused to save.</b> It may be in private mode or out of space. Use Save work to keep a copy.</p>' : '') +
      '<div class="row mt">' + (S.save.on ? btn('Turn autosave off and erase what is stored', 'autosaveOff', {}, 'danger') : btn('Turn autosave on', 'autosaveOn', {}, 'primary')) + '</div>'),
    autosaveOff: () => { S.save.on = false; S.save.asked = true; try { localStorage.setItem(AUTOSAVE_PREF, 'off'); } catch (e) { /* ignore */ } eraseSaved(); $('#dlg').close(); showSaveStatus(); },
    autosaveOn: () => { S.save.on = true; S.save.asked = true; try { localStorage.setItem(AUTOSAVE_PREF, 'on'); } catch (e) { /* ignore */ } $('#dlg').close(); if (hasWork()) saveSoon(); else restoreSaved(); showSaveStatus(); },
    sample: () => loadSample(),
    useTemplate: () => { S.scheme = GB.templateScheme(); S.welcome = false; refresh(); },
    useBlank: () => { S.scheme = GB.blankScheme(); S.welcome = false; refresh(); },
    pickSetup: () => $('#setupFile').click(),
    saveSetup: () => download('grade_transfer_setup_' + today() + '.json', JSON.stringify(GB.packSetup(S.scheme), null, 2), 'application/json'),
    startOver: () => {
      if (!confirm('Remove the files you opened and the work saved in this browser, and start again? Your setup (weights, cutoffs, column choices) is kept.')) return;
      eraseSaved(); S.restoredAt = null; S.rosterRows = null;
      S.rosterName = ''; S.rosterTable = null; S.roster = null; S.files = {}; S.excluded = {}; S.scheme = normalizeScheme(S.scheme); S.step = 'roster'; S.welcome = true;
      refresh();
    },
    paste: d => {
      dialog('Paste cells', '<p class="muted">Copy the cells in Excel or Google Sheets, including the row of column names, and paste them here.</p><textarea class="paste mt" id="pasteBox" aria-label="Pasted cells"></textarea><div class="row mt">' +
        btn('Use these cells', 'pasteGo', { target: d.target }, 'primary') + '</div>');
      $('#pasteBox').focus();
    },
    pasteGo: d => {
      const p = GB.parseDelimited($('#pasteBox').value);
      $('#dlg').close();
      if (p.unterminatedQuote) return dialog('That could not be read', '<p>A quotation mark in the pasted text is never closed.</p>');
      accept(d.target, 'pasted cells', p.rows);
    },
    clearRoster: d => {
      const answered = Object.keys(S.scheme.acks || {}).length, left = Object.keys(S.excluded).filter(i => S.excluded[i] && S.roster && !S.roster.students[i].isTest).length;
      const hand = Object.keys(S.files).reduce((a, id) => a + Object.keys(S.files[id].manual || {}).length, 0);
      if ((answered || left || hand) && d.sure !== '1') {
        return dialog('Use a different class list?', '<p>Everything that was decided against this class list is forgotten: ' +
          [answered ? plural(answered, 'confirmed question') : '', left ? plural(left, 'student') + ' left out of the upload' : '', hand ? plural(hand, 'row') + ' matched or set aside by hand' : ''].filter(Boolean).join(', ') +
          '. The score files stay open and are matched again against the new list.</p><div class="row mt">' + btn('Keep this class list', 'closeDlg', {}, 'primary') + btn('Use a different one', 'clearRoster', { sure: '1' }) + '</div>');
      }
      if ($('#dlg').open) $('#dlg').close();
      S.rosterName = ''; S.rosterRows = null; S.rosterTable = null; S.roster = null; S.excluded = {}; S.scheme.acks = {}; refresh();
    },
    clearSlot: d => guardFile(d.slot, 'Use a different file', () => {
      delete S.files[d.slot]; GB.dropAnswersFor(S.scheme, d.slot);
      const slot = slotOf(d.slot); slot.missingPolicy = null; slot.absentPolicy = null; slot.headerRow = null;
      refresh();
    }),
    guardGo: () => { const go = S.ui.pendingGo; S.ui.pendingGo = null; if ($('#dlg').open) $('#dlg').close(); if (go) { go(); refresh(); } },
    addSlot: () => { S.scheme.slots.push({ id: newId('s', S.scheme.slots), label: 'Another file', keyHeaders: null, keyField: null, headerRow: null, dupPolicy: null, missingPolicy: null }); refresh(); },
    rmSlot: d => { const s = S.scheme.slots[Number(d.i)]; delete S.files[s.id]; GB.dropAnswersFor(S.scheme, s.id); S.scheme.slots.splice(Number(d.i), 1); refresh(); },
    // A yes is stored together with what it was about (which students, cells, numbers), so it cannot cover a later, different situation.
    ack: d => { const is = S.res.issues.find(i => i.key === d.key); S.scheme.acks[d.key] = GB.ackValue(is); refresh(); },
    ignoreAll: d => {
      const lk = S.res.links[d.slot];
      const noRow = lk.missing.filter(i => !S.excluded[i] && !S.roster.students[i].isTest);
      if (noRow.length && d.sure !== '1') {
        return dialog('Check before you mark these rows', '<p><b>' + plural(noRow.length, 'Canvas student') + '</b> ' + (noRow.length === 1 ? 'has' : 'have') + ' no row in this file and will get 0 from it:</p><ul>' +
          noRow.slice(0, 30).map(i => '<li>' + esc(S.roster.students[i].name) + ' <span class="muted">' + esc(S.roster.students[i].ids.sisLoginId) + '</span></li>').join('') + (noRow.length > 30 ? '<li>and ' + (noRow.length - 30) + ' more</li>' : '') + '</ul>' +
          '<p class="mt">If ' + (lk.unmatched.length === 1 ? 'the row that matches nobody' : 'one of the ' + lk.unmatched.length + ' rows that match nobody') + ' is really one of them (a nickname, a different ID), go back and pick that student in the "Who is this?" menu instead.</p>' +
          '<div class="row mt">' + btn('Go back', 'closeDlg', {}, 'primary') + btn('They are different people: mark all ' + lk.unmatched.length + ' as not in this class', 'ignoreAll', { slot: d.slot, sure: '1' }) + '</div>');
      }
      if ($('#dlg').open) $('#dlg').close();
      lk.unmatched.forEach(r => { S.files[d.slot].manual[r] = -1; });
      refresh();
    },
    unignore: d => { const m = S.files[d.slot].manual; Object.keys(m).forEach(r => { if (m[r] < 0) delete m[r]; }); refresh(); },
    missingZero: d => { slotOf(d.slot).missingPolicy = 'zero'; refresh(); },
    absentZero: d => { slotOf(d.slot).absentPolicy = 'zero'; refresh(); },
    headerNone: d => setHeaderRow(d.slot, 0),
    loadSetupGo: () => { const data = S.ui.pendingSetup; S.ui.pendingSetup = null; if ($('#dlg').open) $('#dlg').close(); if (data) { try { loadSetup(data); } catch (err) { dialog('That setup file could not be opened', '<p>' + esc(err.message) + '</p>'); } } },
    openWorkGo: () => { const data = S.ui.pendingWork; S.ui.pendingWork = null; if ($('#dlg').open) $('#dlg').close(); if (data) openWork(data); },
    unmatch: d => { delete S.files[d.slot].manual[d.row]; refresh(); },
    headerYes: d => setHeaderRow(d.slot, S.files[d.slot].table.headerRow),
    absentPending: d => { slotOf(d.slot).absentPolicy = 'pending'; refresh(); },
    absentUndo: d => { slotOf(d.slot).absentPolicy = null; delete S.scheme.acks['absent:' + d.slot]; refresh(); },
    missingUndo: d => { slotOf(d.slot).missingPolicy = null; refresh(); },
    excludeMissing: d => {
      const is = S.res.issues.find(i => (i.key === 'missing:' + d.slot || i.key.indexOf('missing:' + d.slot + ':') === 0) && i.slot === d.slot && i.graded);      // only for a file grades come from, and only the students the question lists
      if (!is) return;
      is.students.forEach(i => { S.excluded[i] = true; });
      refresh();
    },
    excludeTest: () => { S.roster.students.forEach(s => { if (s.isTest) S.excluded[s.i] = true; }); refresh(); },
    bumpLowest: d => { S.scheme.bonus.rule.bumpLowest = d.v === '1'; refresh(); },
    addRule: () => { const r = S.scheme.bonus.rule; r.rules = r.rules || []; r.rules.push(blankRule(r.rules)); refresh(); },
    rmRule: d => { const r = S.scheme.bonus.rule, q = r.rules[Number(d.n)]; forgetAnswers(RULE_ACKS, q.id); r.rules.splice(Number(d.n), 1); refresh(); },
    ruleMove: d => { const list = S.scheme.bonus.rule.rules, n = Number(d.n), to = n + Number(d.by); if (to < 0 || to >= list.length) return; const q = list.splice(n, 1)[0]; list.splice(to, 0, q); refresh(); },
    ruleLowest: d => { S.scheme.bonus.rule.rules[Number(d.n)].lowest = d.v === '1'; refresh(); },
    addReport: () => { const sc = S.scheme; sc.reports = sc.reports || []; sc.reports.push(GB.newReport(sc, newId('x', sc.reports))); refresh(); },
    rmReport: d => { S.scheme.reports.splice(Number(d.r), 1); refresh(); },
    repStandard: d => { const rep = S.scheme.reports[Number(d.r)]; rep.columns = GB.standardReportColumns(S.scheme); rep.sortBy = null; refresh(); },
    addRepCol: d => {
      // Start with the first thing the export does not show yet, so the new column is never a copy of another one.
      const rep = S.scheme.reports[Number(d.r)];
      const f = GB.reportFields(S.scheme).find(x => x.kind !== 'score' && !rep.columns.some(c => c.kind === x.kind && (c.ref || '') === x.ref && (c.col || '') === x.col)) || { kind: 'formula', ref: '', col: '' };
      const c = { kind: f.kind, ref: f.ref, col: f.col, title: '', formula: '', text: '', as: 'number' };
      c.title = freeTitle(rep, GB.reportTitle(S.scheme, c));
      rep.columns.push(c); refresh();
    },
    rmRepCol: d => {
      const rep = S.scheme.reports[Number(d.r)], k = Number(d.k);
      rep.columns.splice(k, 1);
      if (rep.sortBy != null) rep.sortBy = rep.sortBy === k ? null : rep.sortBy > k ? rep.sortBy - 1 : rep.sortBy;
      refresh();
    },
    repColMove: d => {
      const rep = S.scheme.reports[Number(d.r)], k = Number(d.k), to = k + Number(d.by);
      if (to < 0 || to >= rep.columns.length) return;
      const c = rep.columns.splice(k, 1)[0]; rep.columns.splice(to, 0, c);
      if (rep.sortBy === k) rep.sortBy = to; else if (rep.sortBy === to) rep.sortBy = k;
      refresh();
    },
    dlReport: d => {
      const rep = S.scheme.reports[Number(d.r)], built = GB.buildReport(stateForEngine(), S.res, rep);
      if (built.errors.length) return;
      const name = (String(rep.name || 'export').trim().replace(/[^A-Za-z0-9 _-]+/g, '').replace(/\s+/g, '_').slice(0, 40) || 'export') + '_' + (S.res.ready ? '' : 'NOT_FINAL_') + today();
      if (d.as === 'xlsx') download(name + '.xlsx', GB.buildXlsx(GB.reportSheets(built)), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      else download(name + '.csv', GB.reportCSV(built));
    },
    ruleWho: d => {
      const n = Number(d.n), who = S.res.ruleWho && S.res.ruleWho[n], q = S.scheme.bonus.rule.rules[n];
      if (!who || !q) return;
      const adds = (S.res.ruleAdds && S.res.ruleAdds[n]) || {};
      dialog('Who "' + (q.name || 'Rule ' + (n + 1)) + '" fits', '<p class="muted">' + esc(String(q.when).trim()) + '</p><ul>' + who.map(i => { const r = S.res.students[i], st = S.roster.students[i];
        return '<li>' + esc(st.name) + ' <span class="muted">' + esc(st.ids.sisLoginId) + (r && r.letter ? ' \u00b7 ' + esc(r.letter) + (r.finalLetter && r.finalLetter !== r.letter ? ' \u2192 ' + esc(r.finalLetter) : '') : '') +
          (q.then === 'points' && typeof adds[i] === 'number' ? ' \u00b7 ' + (adds[i] >= 0 ? '+' : '') + esc(GB.fmt(adds[i], 4)) + (Math.abs(adds[i]) === 1 ? ' point' : ' points') : '') + '</span></li>'; }).join('') + '</ul>');
    },
    showStudents: d => {
      const is = S.res.issues.find(x => x.key === d.key);
      if (!is) return;
      let h = '<ul>' + is.students.map(i => '<li>' + esc(S.roster.students[i].name) + ' <span class="muted">' + esc(S.roster.students[i].ids.sisLoginId) + '</span></li>').join('') + '</ul>';
      const f = is.slot && S.files[is.slot], lk = is.slot && S.res.links[is.slot];
      if (is.second && is.second.length && f && lk) {
        // the other list to compare with: second rows, and who each one is filed under
        const owner = {};
        lk.rowsByStudent.forEach((rows, sIdx) => rows.forEach(r => { owner[r] = sIdx; }));
        h += '<p class="mt"><b>Second rows</b> in this file, and the student each is filed under:</p><ul>' + is.second.slice(0, 40).map(r =>
          '<li>row ' + f.table.rowNos[r] + ': ' + esc(f.table.body[r].filter(c => String(c).trim() !== '').slice(0, 4).join(', ').slice(0, 80)) + ' <span class="muted">filed under ' + esc(S.roster.students[owner[r]] ? S.roster.students[owner[r]].name : '?') + '</span></li>').join('') +
          (is.second.length > 40 ? '<li>and ' + (is.second.length - 40) + ' more</li>' : '') + '</ul>';
      }
      dialog(is.title, h);
    },
    addComp: () => { const id = unusedId('PART', S.scheme.components); S.scheme.components.push({ id, name: '', type: 'columns', slot: S.scheme.slots[0] ? S.scheme.slots[0].id : null, cols: [], denom: null, drop: 0, formula: '', weight: 0 }); refresh(); },
    rmComp: d => { forgetAnswers(['neg', 'overcell', 'dupcol', 'maxvaries', 'crange', 'dropmix', 'frange', 'maxdiff', 'denomdiff', 'allblank', 'versions', 'fewscores'], S.scheme.components[Number(d.n)].id); S.scheme.components.splice(Number(d.n), 1); S.ui.picker = null; refresh(); },
    addBonus: () => { S.scheme.bonus.items.push({ id: unusedId('b', S.scheme.bonus.items), name: '', type: 'columns', slot: S.scheme.slots[0] ? S.scheme.slots[0].id : null, cols: [], valueHeader: null, distinctHeader: null, scale: 1 }); refresh(); },
    rmBonus: d => { forgetAnswers(['bneg', 'bover', 'bscaleneg'], S.scheme.bonus.items[Number(d.n)].id); S.scheme.bonus.items.splice(Number(d.n), 1); S.ui.picker = null; refresh(); },
    picker: d => { S.ui.picker = S.ui.picker === d.id ? null : d.id; S.ui.pickQ = ''; render(); },
    pickDone: () => { S.ui.picker = null; render(); },
    pickClear: d => { setCols(d.kind, Number(d.n), []); refresh(); },
    pickShown: d => {
      const shown = Array.from(document.querySelectorAll('.picker .list label:not(.hidden) input')).map(el => el.dataset.h);
      const cur = colsOf(d.kind, Number(d.n));
      setCols(d.kind, Number(d.n), cur.concat(shown.filter(h => cur.indexOf(h) < 0)));
      refresh();
    },
    rmCol: d => { const cur = colsOf(d.kind, Number(d.n)).slice(); cur.splice(Number(d.k), 1); setCols(d.kind, Number(d.n), cur); refresh(); },
    addScale: () => { const sc = S.scheme.scale; sc.splice(sc.length - 1, 0, { letter: '', min: '' }); refresh(); },
    rmScale: d => { S.scheme.scale.splice(Number(d.i), 1); S.scheme.scale[S.scheme.scale.length - 1].min = 0; refresh(); },
    resetScale: () => { S.scheme.scale = GB.defaultScale(); refresh(); },
    sort: d => { S.ui.sort = S.ui.sort.k === d.k ? { k: d.k, d: -S.ui.sort.d } : { k: d.k, d: d.k === 'name' || d.k === 'section' ? 1 : -1 }; render(); },
    detail: d => showDetail(Number(d.i)),
    addExport: () => { S.scheme.export.push({ name: '', isNew: true, c: null, kind: 'percent', comp: null, outOf: 100, canvasPoints: null }); refresh(); },
    rmExport: d => { S.scheme.export.splice(Number(d.n), 1); refresh(); },
    dlCanvas: () => {
      const cols = S.res.readyColumns || [];
      if (!cols.length) return;
      const mapped = S.scheme.export.filter(e => e.kind && e.kind !== 'none').length;
      download('canvas_upload_' + (cols.length < mapped ? 'PARTIAL_' : S.res.ready ? '' : 'NOT_FINAL_') + today() + '.csv', (S.rosterBom ? '\ufeff' : '') + GB.buildCanvasCSV(stateForEngine(), S.res, cols).csv);
    },
    dlResults: () => download('grade_results_' + (S.res.ready ? '' : 'NOT_FINAL_') + today() + '.csv', GB.buildResultsCSV(stateForEngine(), S.res)),
    dlExcel: () => download('grade_results_' + (S.res.ready ? '' : 'NOT_FINAL_') + today() + '.xlsx', GB.buildXlsx(GB.buildResultsWorkbook(stateForEngine(), S.res, new Date().toLocaleString())),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    saveWork: () => {
      if (!hasWork()) return dialog('Nothing to save yet', '<p>Open your Canvas export or a score file first.</p>');
      dialog('Save your work to a file', '<p>This file holds <b>everything</b>: the files you opened, your answers and your setup. That includes <b>student names, IDs and grades</b>.</p>' +
        '<p class="mt muted">Use it to carry on at another computer or to keep a backup. Keep it somewhere only you can open, and delete it when grades are done. To share only your weights and cutoffs, use Save setup instead.</p>' +
        '<div class="row mt">' + btn('Save the file', 'saveWorkGo', {}, 'primary') + btn('Cancel', 'closeDlg') + '</div>');
    },
    saveWorkGo: () => { $('#dlg').close(); download('grade_transfer_work_' + today() + '.json', JSON.stringify(GB.packWork(snapshot())), 'application/json'); },
    setupInfo: () => dialog('Setup file or work file?',
      '<h4 style="margin-top:0">Setup file</h4><p>Your grading rules only: weights, formulas, letter cutoffs, bonus rule and which columns go where. <b>No student names or grades.</b> Safe to share, and the thing to reuse next term.</p>' +
      '<h4>Work file</h4><p>Everything on this page right now: the files you opened, your answers, and the setup. <b>It contains student names, IDs and grades</b>, so treat it like the gradebook itself.</p>' +
      '<h4>Autosave</h4><p>' + (S.save.on ? 'On. Your work, student data included, is kept in this browser on this computer so closing the tab loses nothing.' : 'Off. Nothing about students is kept in this browser. Use Save work if you want to stop and continue later.') + '</p>')
  };

  function applyKind(e, value) {
    if (value.indexOf('component:') === 0) { e.kind = 'component'; e.comp = value.slice(10); } else { e.kind = value; e.comp = null; }
    if (numericKind(e.kind) && !(Number(e.outOf) > 0)) e.outOf = e.canvasPoints > 0 ? e.canvasPoints : 100;
  }

  /** Fix which row holds the column names (0 = none), then match students again from scratch. */
  function setHeaderRow(id, v) {
    const slot = slotOf(id), f = S.files[id];
    const t = GB.makeTable(f.rows, v);
    if (!t) return;
    slot.headerRow = v; slot.keyHeaders = null; slot.keyField = null;
    f.table = t; f.an = GB.analyzeSource(t); f.manual = {};
    GB.dropAnswersFor(S.scheme, id);
    autoKey(id); autoValue(id);
    refresh();
  }

  const CHANGE = {
    include: el => { if (el.checked) delete S.excluded[el.dataset.i]; else S.excluded[el.dataset.i] = true; },
    headerRow: el => {
      if (!/^\d+$/.test(String(el.value).trim())) return;      // an emptied or half-typed box changes nothing; "no header row" is the digit 0
      const id = el.dataset.slot, v = Number(String(el.value).trim());
      if (S.files[id].table.headerRow === v && !S.files[id].table.guessed) return;
      guardFile(id, 'Read the column names from a different row', () => setHeaderRow(id, v));
    },
    keyCols: el => { const id = el.dataset.slot, v = el.value; guardFile(id, 'Match on a different column', () => { slotOf(id).keyHeaders = v ? JSON.parse(v) : null; S.files[id].manual = {}; GB.dropAnswersFor(S.scheme, id); }); },
    keyField: el => { const id = el.dataset.slot, v = el.value; guardFile(id, 'Match on a different column', () => { slotOf(id).keyField = v || null; S.files[id].manual = {}; GB.dropAnswersFor(S.scheme, id); }); },
    manual: el => { if (el.value !== '') S.files[el.dataset.slot].manual[el.dataset.row] = Number(el.value); },
    compType: el => { S.scheme.components[Number(el.dataset.n)].type = el.value; S.ui.picker = null; },
    bonusType: el => { S.scheme.bonus.items[Number(el.dataset.n)].type = el.value; S.ui.picker = null; if (S.files[S.scheme.bonus.items[Number(el.dataset.n)].slot]) autoValue(S.scheme.bonus.items[Number(el.dataset.n)].slot); },
    bumpSel: el => { S.scheme.bonus.rule.bumpLowest = el.value === '' ? null : el.value === '1'; },
    bonusMode: el => {
      const r = S.scheme.bonus.rule, was = r.mode;
      r.mode = el.value;
      if (r.mode !== 'custom') return;
      r.rules = r.rules || [];
      if (r.combine == null) r.combine = 'all';        // a value this version does not know stays, and the page asks
      if (r.rules.length) return;
      // Start from the rule that was set before, so nothing has to be typed twice.
      const q = blankRule(r.rules), t = GB.num(String(r.threshold == null ? '' : r.threshold));
      if (was === 'step' && t != null && !isNaN(t)) { q.when = 'BONUS ' + (r.op === '>=' ? '>=' : '>') + ' ' + t; q.steps = r.steps; q.lowest = r.bumpLowest === true || r.bumpLowest === false ? r.bumpLowest : null; }
      r.rules.push(q);
    },
    ruleThen: el => { const q = S.scheme.bonus.rule.rules[Number(el.dataset.n)]; q.then = el.value; if (q.then === 'up' && (q.steps === '' || q.steps == null)) q.steps = 1; },
    ruleLowSel: el => { S.scheme.bonus.rule.rules[Number(el.dataset.n)].lowest = el.value === '' ? null : el.value === '1'; },
    repColKind: el => {
      const rep = S.scheme.reports[Number(el.dataset.r)], c = rep.columns[Number(el.dataset.k)];
      const was = GB.reportTitle(S.scheme, c), typed = String(c.title || '').trim();
      const v = JSON.parse(el.value);
      c.kind = v[0]; c.ref = v[1]; c.col = v[2];
      // The title follows the choice until the person types one of their own.
      if (typed === '' || typed === was || typed.replace(/ \d+$/, '') === was) { c.title = ''; c.title = freeTitle(rep, GB.reportTitle(S.scheme, c) || 'Column'); }
    },
    repSort: el => { S.scheme.reports[Number(el.dataset.r)].sortBy = el.value === '' ? null : Number(el.value); },
    pickAll: el => { S.ui.pickAll = el.checked; },
    pickCol: el => {
      const kind = el.dataset.kind, n = Number(el.dataset.n), cur = colsOf(kind, n).slice(), i = cur.indexOf(el.dataset.h);
      if (el.checked && i < 0) cur.push(el.dataset.h);
      if (!el.checked && i >= 0) cur.splice(i, 1);
      setCols(kind, n, cur);
    },
    filter: el => { S.ui.filter = el.value; },
    mapKind: el => {
      const c = Number(el.dataset.c), a = S.roster.assignments.find(x => x.c === c), ex = S.scheme.export;
      const n = ex.findIndex(e => !e.isNew && e.c === c);
      if (el.value === 'none') { if (n >= 0) ex.splice(n, 1); return; }
      const e = n >= 0 ? ex[n] : { name: a.header, c, canvasPoints: a.points, isNew: false, kind: 'none', comp: null, outOf: a.points > 0 ? a.points : null };
      applyKind(e, el.value);
      if (n < 0) ex.push(e);
    },
    mapKindNew: el => { const e = S.scheme.export[Number(el.dataset.n)]; if (el.value === 'none') e.kind = 'none'; else applyKind(e, el.value); }
  };

  /* ================= events ================= */

  let lastRemove = 0;
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    if (el.tagName === 'TR' && e.target.closest('input, select, button, a, label')) return;
    e.preventDefault();
    // Removing redraws the list, so the next row's Remove button lands under the pointer: a double click must not remove two.
    if (/^rm/.test(el.dataset.act)) { const now = Date.now(); if (now - lastRemove < 600) return; lastRemove = now; }
    ACT[el.dataset.act](el.dataset, el);
  });

  document.addEventListener('change', e => {
    const el = e.target;
    if (el.id === 'workFile') {
      const file = el.files[0];
      el.value = '';
      if (file) file.text().then(t => {
        let data;
        try { data = JSON.parse(t); } catch (e) { throw new Error('This is not a Grade Transfer work file.'); }
        if (!hasWork()) { openWork(data); return; }
        S.ui.pendingWork = data;
        dialog('Replace what is open?', '<p>Opening <b>' + esc(file.name) + '</b> replaces the class list, the score files and every answer that are open now. If you have not saved them with <b>Save work</b>, they are gone.</p>' +
          '<div class="row mt">' + btn('Keep what is open', 'closeDlg', {}, 'primary') + btn('Replace it with the file', 'openWorkGo') + '</div>');
      }).catch(err => dialog('That work file could not be opened', '<p>' + esc(err.message) + '</p><p class="mt">Nothing was changed.</p>'));
      return;
    }
    if (el.id === 'setupFile') {
      const file = el.files[0];
      el.value = '';
      if (file) file.text().then(t => {
        let data;
        try { data = JSON.parse(t); } catch (e) { throw new Error('This is not a Grade Transfer setup file.'); }
        const incoming = normalizeScheme(data, []);          // refuses a file that is not a setup before anything is asked or changed
        const sc = S.scheme, rules = sc.components.length || sc.bonus.items.length || sc.export.length || Object.keys(sc.acks || {}).length;
        if (!rules && !Object.keys(S.files).length) { loadSetup(data); return; }
        const lose = Object.keys(S.files).filter(id => !incoming.slots.some(x => x.id === id)).map(id => S.files[id].name);
        S.ui.pendingSetup = data;
        dialog('Replace your setup?', '<p>Loading <b>' + esc(file.name) + '</b> replaces the parts of the grade, weights, bonus rule, letter cutoffs and Canvas columns you have now, and every question you answered is asked again.</p>' +
          (lose.length ? '<p class="mt">' + plural(lose.length, 'open file') + ' the new setup has no place for will be closed: ' + esc(lose.join(', ')) + '.</p>' : '<p class="mt">The files you opened stay open.</p>') +
          '<div class="row mt">' + btn('Keep my setup', 'closeDlg', {}, 'primary') + btn('Replace it with the file', 'loadSetupGo') + '</div>');
      }).catch(err => dialog('That setup file could not be opened', '<p>' + esc(err.message) + '</p><p class="mt">Nothing was changed.</p>'));
      return;
    }
    if (el.dataset.file) { const file = el.files[0], target = el.dataset.file; el.value = ''; if (file) takeFile(target, file); return; }
    if (el.dataset.change) { CHANGE[el.dataset.change](el); refreshSoon(); return; }
    if (el.dataset.set) {
      let v = el.type === 'checkbox' ? el.checked : el.value;
      if (el.type === 'radio' && !el.checked) return;
      // Only a plain decimal number becomes a number. Anything else ("8,5", "0x10", "Infinity") stays text, and the page asks about it.
      if ('num' in el.dataset) { const t = String(v).trim(), x = GB.num(t); v = t === '' ? ('null' in el.dataset ? null : '') : (x == null || isNaN(x) ? t : x); }
      else if ('null' in el.dataset && v === '') v = null;
      setPath(el.dataset.set, v);
      const dup = /^scheme\.slots\.(\d+)\.dupPolicy$/.exec(el.dataset.set);
      if (dup) {
        // choosing is the answer for the students listed right now; a different set of students asks again
        const key = 'duprows:' + S.scheme.slots[Number(dup[1])].id;
        delete S.scheme.acks[key];
        const is = GB.compute(stateForEngine()).issues.find(i => i.key === key);
        if (is) S.scheme.acks[key] = GB.ackValue(is);
      }
      if (/^scheme\.slots\.\d+\.label$/.test(el.dataset.set) || /\.name$/.test(el.dataset.set)) { /* labels only */ }
      refreshSoon();
    }
  });

  document.addEventListener('input', e => {
    const el = e.target;
    if (el.hasAttribute('data-pickq')) {
      S.ui.pickQ = el.value;
      const q = el.value.trim().toLowerCase();
      document.querySelectorAll('.picker .list label').forEach(l => l.classList.toggle('hidden', !!q && l.dataset.name.indexOf(q) < 0));
    } else if (el.hasAttribute('data-search')) { S.ui.q = el.value; const tb = $('#tbody'); if (tb) tb.innerHTML = tableBody(); }
  });

  document.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('drop')) { e.preventDefault(); e.target.querySelector('input').click(); }
  });
  ['dragenter', 'dragover'].forEach(t => document.addEventListener(t, e => { const z = e.target.closest && e.target.closest('.drop'); e.preventDefault(); if (z) z.classList.add('over'); }));
  document.addEventListener('dragleave', e => { const z = e.target.closest && e.target.closest('.drop'); if (z) z.classList.remove('over'); });
  document.addEventListener('drop', e => {
    e.preventDefault();
    const z = e.target.closest && e.target.closest('.drop');
    if (z && e.dataTransfer.files[0]) { z.classList.remove('over'); takeFile(z.dataset.drop, e.dataTransfer.files[0]); }
  });

  const tip = $('#tip');
  document.addEventListener('mousemove', e => {
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (!el) { tip.style.display = 'none'; return; }
    tip.textContent = el.dataset.tip;
    tip.style.display = 'block';
    const w = tip.offsetWidth, hgt = tip.offsetHeight;
    tip.style.left = Math.max(4, Math.min(window.innerWidth - w - 4, e.clientX + 12)) + 'px';
    tip.style.top = (e.clientY + 16 + hgt > window.innerHeight ? e.clientY - hgt - 10 : e.clientY + 16) + 'px';
  });
  // Browsers show their own "Leave site?" prompt for this. A page cannot change its wording.
  window.addEventListener('beforeunload', e => { if (hasWork()) { if (saveTimer) saveNow(); e.preventDefault(); e.returnValue = ''; } });
  window.addEventListener('pagehide', () => { if (saveTimer) saveNow(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && saveTimer) saveNow(); });

  applyTheme();
  if ($('#ver')) $('#ver').textContent = 'v' + GB.VERSION;
  restore();
  try { const pref = localStorage.getItem(AUTOSAVE_PREF); S.save.on = pref === 'on'; S.save.asked = pref === 'on' || pref === 'off'; } catch (e) { /* storage unavailable */ }
  refresh();
  function restoreSaved() {
    return storeRead().then(s => {
      if (!s || hasWork()) return;
      try { if (applySession(s)) refresh(); }
      catch (e) {
        // applySession leaves everything as it was when it fails, so the setup remembered in this browser is untouched.
        dialog('Your saved work could not be reopened', '<p>The copy saved in this browser is damaged. It has not been deleted.</p><div class="row mt">' + btn('Erase it and start fresh', 'eraseDamaged', {}, 'danger') + '</div>');
      }
    });
  }
  if (S.save.on) restoreSaved();
  // The first time the page is opened, ask before keeping any student data in the browser.
  if (!S.save.asked) dialog('Keep your work in this browser?',
    '<p>This page can autosave as you go: the files you open and your answers, <b>including student names and grades</b>, are then kept in this browser on this computer, so closing the tab does not lose your work.</p>' +
    '<p class="mt muted">Nothing is ever sent anywhere either way. Choose No on a shared computer. You can change this later from the autosave status at the bottom left.</p>' +
    '<div class="row mt">' + btn('Yes, autosave on this computer', 'autosaveOn', {}, 'primary') + btn('No, do not keep student data', 'autosaveOff') + '</div>');
  window.GradeTransfer = { state: S, loadSample };   // for testing in the console
})();
