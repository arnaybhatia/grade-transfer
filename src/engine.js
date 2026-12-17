/* Grade Transfer engine. Pure functions, no DOM, so it can be tested outside the browser. */
(function (root) {
  'use strict';
  const GB = {};
  const EPS = 1e-9;
  GB.VERSION = '1.7.9';       // shown in the page and written into saved files
  GB.FILE_FORMAT = 1;         // format of setup and work files. See the compatibility rule near readSetup.
  /** A plain lookup table with no inherited keys, so a column called "constructor" is just a column. */
  const dict = () => Object.create(null);
  /** Text a spreadsheet program would run as a formula if the cell were opened there. */
  const FORMULA_LIKE = /^[=+\-@\t\r]/;
  GB.looksLikeFormula = v => typeof v === 'string' && FORMULA_LIKE.test(v) && !(GB.num(v) != null && !isNaN(GB.num(v)));
  /** Make a cell safe to open in a spreadsheet program: formula-like text gets a leading apostrophe. */
  GB.safeCell = v => (GB.looksLikeFormula(v) ? "'" + v : v);

  /* ================= delimited text ================= */

  function detectDelimiter(text) {
    const counts = { ',': 0, '\t': 0, ';': 0 };
    let inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '"') inQ = !inQ;
      else if (!inQ) {
        if (ch === '\n' || ch === '\r') { if (counts[','] + counts['\t'] + counts[';'] > 0) break; }
        else if (ch in counts) counts[ch]++;
      }
    }
    if (counts['\t'] > 0 && counts['\t'] >= counts[','] && counts['\t'] >= counts[';']) return '\t';
    if (counts[';'] > counts[',']) return ';';
    return ',';
  }

  /** Parse CSV / TSV text into rows of strings. Handles quotes, embedded newlines, BOM, CRLF. */
  GB.parseDelimited = function (text) {
    text = String(text == null ? '' : text);
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const delim = detectDelimiter(text);
    const rows = [];
    let row = [], field = '', inQ = false, wasQuoted = false, i = 0;
    const n = text.length;
    while (i < n) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; } else { inQ = false; i++; }
        } else { field += ch; i++; }
      } else if (ch === '"' && field === '' && !wasQuoted) { inQ = true; wasQuoted = true; i++; }
      else if (ch === delim) { row.push(field); field = ''; wasQuoted = false; i++; }
      else if (ch === '\r' || ch === '\n') {
        row.push(field); rows.push(row); row = []; field = ''; wasQuoted = false;
        i += (ch === '\r' && text[i + 1] === '\n') ? 2 : 1;
      } else { field += ch; i++; }
    }
    if (field !== '' || wasQuoted || row.length) { row.push(field); rows.push(row); }
    return { rows, delimiter: delim, unterminatedQuote: inQ };
  };

  GB.toCSV = function (rows) {
    return rows.map(r => r.map(c => {
      const s = c == null ? '' : String(c);
      return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(',')).join('\r\n') + '\r\n';
  };

  /* ================= small helpers ================= */

  /** null = blank, NaN = not a number, otherwise the number. Strict on purpose: no guessing. */
  GB.num = function (s) {
    if (s == null) return null;
    const t = String(s).trim();
    if (t === '') return null;
    if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return NaN;
    const v = Number(t);
    return isFinite(v) ? v : NaN;          // "1e999" overflows to Infinity: that is not a score
  };

  /** "85%" or "85.5 %" -> 85 / 85.5; anything else -> null. The number in front of the sign, nothing more. */
  GB.pct = function (s) {
    const m = /^([+-]?(?:\d+\.?\d*|\.\d+))\s*%$/.exec(String(s == null ? '' : s).trim());
    if (!m) return null;
    const v = Number(m[1]);
    return isFinite(v) ? v : null;
  };

  /**
   * Is an Excel number format a percentage? Excel stores a cell shown as "85%" as the number 0.85 plus this
   * format, so the reader needs to know. Built-in formats 9 and 10 are percentages; a custom one is when its
   * code has a % outside quoted text, escaped characters and [bracketed] parts.
   */
  GB.isPercentFormat = function (id, code) {
    if (Number(id) === 9 || Number(id) === 10) return true;
    if (code == null) return false;
    return String(code).replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/\[[^\]]*\]/g, '').indexOf('%') >= 0;
  };

  /** The text Excel shows for a percent-formatted number: 0.85 -> "85%", 0.855 -> "85.5%". */
  GB.percentText = v => String(Number((Number(v) * 100).toPrecision(12))) + '%';

  GB.normName = function (s) {
    return String(s == null ? '' : s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
  };

  GB.keyVariants = function (v, isName) {
    if (isName) { const k = GB.normName(v); return k ? [k] : []; }
    let t = String(v == null ? '' : v).trim().toLowerCase();
    if (!t) return [];
    if (/^\d+\.0+$/.test(t)) t = t.replace(/\.0+$/, '');
    const out = [t];
    const at = t.indexOf('@');
    if (at > 0) out.push(t.slice(0, at));
    return out;
  };

  /** Round half away from zero to d decimals and print without trailing zeros or exponent. */
  GB.fmt = function (x, d) {
    if (x == null || !isFinite(x)) return '';
    const f = Math.pow(10, d);
    let r = Math.round((Math.abs(x) + EPS) * f) / f;
    if (x < 0) r = -r;
    let s = r.toFixed(d);
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s === '-0' ? '0' : s;
  };

  function colLetter(i) {
    let s = '';
    for (i = i + 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
    return s;
  }
  GB.colLetter = colLetter;

  function dedupe(names, dupes) {
    const seen = new Map();
    return names.map(n => {
      if (!seen.has(n)) { seen.set(n, 1); return n; }
      if (dupes && dupes.indexOf(n) < 0) dupes.push(n);
      seen.set(n, seen.get(n) + 1);
      let c = n + ' (' + seen.get(n) + ')';
      while (seen.has(c)) { seen.set(n, seen.get(n) + 1); c = n + ' (' + seen.get(n) + ')'; }
      seen.set(c, 1);
      return c;
    });
  }

  /* ================= tables ================= */

  GB.guessHeaderRow = function (rows) {
    const lim = Math.min(rows.length, 10);
    let max = 0;
    const counts = [];
    for (let r = 0; r < lim; r++) { const c = rows[r].filter(x => String(x).trim() !== '').length; counts.push(c); if (c > max) max = c; }
    for (let r = 0; r < lim; r++) if (counts[r] > 0 && counts[r] >= 0.6 * max) return r + 1;
    return 1;
  };

  /** headerRow: 1-based row holding the column names, 0 = the sheet has no header row, null = guess. */
  GB.makeTable = function (rawRows, headerRow) {
    const raw = (rawRows || []).map(r => r.map(c => (c == null ? '' : String(c))));     // every row exactly as it was read
    let rows = raw;
    let width = 0;
    rows.forEach(r => { for (let i = r.length - 1; i >= 0; i--) if (r[i].trim() !== '') { if (i + 1 > width) width = i + 1; break; } });
    if (!width) return null;
    rows = rows.map(r => { const o = r.slice(0, width); while (o.length < width) o.push(''); return o; });
    let h = headerRow == null ? GB.guessHeaderRow(rows) : headerRow;
    if (h > rows.length) h = 1;
    let headers, rawHeaders, start;
    const dupHeaders = [];
    if (h === 0) {
      headers = Array.from({ length: width }, (_, i) => 'Column ' + colLetter(i));
      rawHeaders = headers.slice(); start = 0;
    } else {
      rawHeaders = rows[h - 1].slice();
      headers = dedupe(rawHeaders.map((s, i) => s.trim() || 'Column ' + colLetter(i)), dupHeaders);
      start = h;
    }
    const body = [], rowNos = [], rawIdx = [];
    for (let r = start; r < rows.length; r++) if (rows[r].some(c => c.trim() !== '')) { body.push(rows[r]); rowNos.push(r + 1); rawIdx.push(r); }
    // Cells to the right of the last named column. In a hand-made CSV that usually means an unquoted comma pushed
    // a row's values one column over, so its scores would be read from the wrong columns.
    const wideRows = [];
    if (h > 0) {
      let last = -1;
      rawHeaders.forEach((x, i) => { if (x.trim() !== '') last = i; });
      body.forEach((row, k) => { for (let i = last + 1; i < row.length; i++) if (row[i].trim() !== '') { wideRows.push(rowNos[k]); break; } });
    }
    return { headers, rawHeaders, body, rowNos, rawIdx, raw, headerIdx: h - 1, width, headerRow: h, guessed: headerRow == null, dupHeaders, wideRows, preview: rows.slice(0, 6) };
  };

  // Canvas's own totals. The words must be adjacent ("Final Score"), so an assignment the instructor
  // named "Final course grade" is still an ordinary, writable column.
  const READONLY_RE = /\b(current|final) (score|points|grade)\b|\boverride (score|grade|status)\b/i;

  /** Understand a Canvas gradebook export. */
  GB.analyzeCanvas = function (t) {
    const H = t.headers.map(h => h.trim().toLowerCase());
    const find = n => H.indexOf(n);
    const cols = {
      student: find('student'), id: find('id'), sisUserId: find('sis user id'), sisLoginId: find('sis login id'),
      integrationId: find('integration id'), rootAccount: find('root account'), section: find('section')
    };
    const idFields = ['id', 'sisUserId', 'sisLoginId', 'integrationId'];
    const looksCanvas = cols.student >= 0 && idFields.some(f => cols[f] >= 0);
    const identCols = Object.keys(cols).map(k => cols[k]).filter(c => c >= 0);
    const sCol = cols.student >= 0 ? cols.student : 0;

    const metaRows = [];
    let pointsRow = -1;
    for (let r = 0; r < Math.min(t.body.length, 4); r++) {
      const first = t.body[r][sCol].trim().toLowerCase();
      if (first.indexOf('points possible') === 0) { pointsRow = r; metaRows.push(r); break; }
      const idsEmpty = idFields.every(f => cols[f] < 0 || t.body[r][cols[f]].trim() === '');
      if (first === '' && idsEmpty) metaRows.push(r); else break;
    }
    if (pointsRow < 0) metaRows.length = 0;
    const firstStudent = metaRows.length ? metaRows[metaRows.length - 1] + 1 : 0;

    const students = [];
    for (let r = firstStudent; r < t.body.length; r++) {
      const row = t.body[r];
      const ids = {};
      idFields.forEach(f => { ids[f] = cols[f] >= 0 ? row[cols[f]].trim() : ''; });
      const name = row[sCol].trim();
      if (!name && idFields.every(f => !ids[f])) continue;
      students.push({
        i: students.length, r, rowNo: t.rowNos[r], name, ids,
        formulaLike: [name].concat(idFields.map(f => ids[f]), cols.section >= 0 ? [row[cols.section].trim()] : []).some(GB.looksLikeFormula),
        section: cols.section >= 0 ? row[cols.section].trim() : '',
        isTest: GB.normName(name) === 'student test' && !ids.sisUserId && !ids.sisLoginId      // Canvas's own test student has no school IDs
      });
    }

    const assignments = [];
    t.headers.forEach((h, c) => {
      if (identCols.indexOf(c) >= 0) return;
      const m = /^(.*\S)\s*\((\d+)\)$/.exec(h);
      const ptsCell = pointsRow >= 0 ? t.body[pointsRow][c].trim() : '';
      const pts = GB.num(ptsCell);
      assignments.push({
        c, header: h, name: m ? m[1] : h, canvasId: m ? m[2] : null,
        points: pts != null && !isNaN(pts) ? pts : null,
        readOnly: /read only/i.test(ptsCell) || (!m && READONLY_RE.test(h)),
        blankHeader: /^Column [A-Z]+$/.test(h) && !t.rawHeaders[c].trim()
      });
    });
    return { looksCanvas, cols, metaRows, pointsRow, students, assignments, wideRows: t.wideRows || [] };
  };

  const ID_HEADERS = ['first name', 'last name', 'name', 'full name', 'preferred name', 'student', 'student name', 'sid',
    'student id', 'id', 'user id', 'sis user id', 'sis login id', 'integration id', 'login', 'netid', 'net id', 'email',
    'e-mail', 'email address', 'perm', 'perm number', 'perm #', 'section', 'sections', 'timestamp'];
  const META_HEADERS = ['max points', 'submission id', 'submission time', 'lateness (h:m:s)', 'view count',
    'submission count', 'status', 'total lateness (h:m:s)'];
  const META_SUFFIX = /\s-\s(max points|submission time|lateness \(h:m:s\))$/i;

  /** Understand any other sheet: which columns hold scores, what each is out of. */
  GB.analyzeSource = function (t) {
    const lower = t.headers.map(h => h.trim().toLowerCase());
    const cols = t.headers.map((h, c) => {
      let nNum = 0, nText = 0, nBlank = 0;
      for (let r = 0; r < t.body.length; r++) {
        const v = GB.num(t.body[r][c]);
        if (v === null) nBlank++; else if (isNaN(v) && GB.pct(t.body[r][c]) == null) nText++; else nNum++;
      }
      const l = lower[c];
      return {
        c, header: h, nNum, nText, nBlank,
        identity: ID_HEADERS.indexOf(l) >= 0,
        meta: META_HEADERS.indexOf(l) >= 0 || META_SUFFIX.test(h),
        maxCol: -1, max: null, maxVaries: false
      };
    });
    cols.forEach(col => {
      let mc = lower.indexOf(col.header.trim().toLowerCase() + ' - max points');
      if (mc < 0 && lower[col.c] === 'total score') mc = lower.indexOf('max points');
      if (mc >= 0) {
        const freq = {};
        t.body.forEach(row => { const v = GB.num(row[mc]); if (v != null && !isNaN(v)) freq[v] = (freq[v] || 0) + 1; });
        const keys = Object.keys(freq);
        if (keys.length) {
          keys.sort((a, b) => freq[b] - freq[a] || Number(b) - Number(a));
          col.maxCol = mc; col.max = Number(keys[0]); col.maxVaries = keys.length > 1;
        }
      } else {
        const m = /\(([\d.]+)\s*pts?\)\s*$/i.exec(col.header);
        if (m && !isNaN(Number(m[1]))) col.max = Number(m[1]);
      }
      col.score = col.nNum > 0 && !col.identity && !col.meta;
    });
    const byHeader = dict();
    cols.forEach(c => { byHeader[c.header] = c; });
    return { cols, byHeader };
  };

  /* ================= matching students ================= */

  GB.ROSTER_FIELDS = [
    ['sisLoginId', 'SIS Login ID'], ['sisUserId', 'SIS User ID'], ['integrationId', 'Integration ID'],
    ['id', 'Canvas ID'], ['name', 'Student name']
  ];

  function rosterValue(s, field) { return field === 'name' ? s.name : s.ids[field]; }

  GB.buildRosterIndex = function (roster, field) {
    const exact = new Map(), loose = new Map(), dupes = [];
    roster.students.forEach(s => {
      const vars = GB.keyVariants(rosterValue(s, field), field === 'name');
      vars.forEach((v, k) => {
        const map = k === 0 ? exact : loose;
        if (map.has(v) && map.get(v) !== s.i) { if (k === 0) dupes.push([map.get(v), s.i, v]); map.set(v, -2); }
        else if (!map.has(v)) map.set(v, s.i);
      });
    });
    return { exact, loose, dupes };
  };

  /**
   * Find the roster student for one value. Only an identical value (after trimming and lower-casing) is an exact match.
   * Anything found through the part of an email before the @ is a loose match: jsmith@gmail.com is not proof of being
   * the Canvas login jsmith, so the caller must have the user confirm those.
   */
  function lookupStudent(idx, value, isName) {
    const vars = GB.keyVariants(value, isName);
    if (!vars.length) return null;
    const e = idx.exact.get(vars[0]);
    if (e != null && e >= 0) return { s: e, loose: false };
    for (const v of vars) { const l = idx.loose.get(v); if (l != null && l >= 0) return { s: l, loose: true }; }
    for (const v of vars.slice(1)) { const x = idx.exact.get(v); if (x != null && x >= 0) return { s: x, loose: true }; }
    return null;
  }

  /**
   * True when a header row that was only guessed looks like a row of data: it holds a number, an e-mail address,
   * a date with a time, or something that matches a student (exactly, by the part of an address before the @,
   * or as a first and a last name in neighbouring cells). Column names are none of those. It is also true when
   * the column that identifies the students is "named" something that does not read like the name of such a
   * column: in a list with no column names, that "name" is the first entry (a nickname, a mistyped ID).
   */
  // Words a column that identifies students is named with. A student's own name or login used as a "column name"
  // (a list with no row of column names) almost always has a word that is none of these.
  const KEY_STRONG = /^(names?|students?|e-?mails?|mail|address|ids?|sid|perm|logins?|netids?|users?|usernames?|uid|fullname|firstname|lastname|studentid|studentname|studentnumber|emailaddress|permnumber|userid|loginid|#)$/;
  const KEY_WEAK = /^(first|last|full|given|family|surname|middle|preferred|legal|nickname|sign|signed|signature|signin|attend\w*|roster|attendees?|participants?|person|people|members?|who|numbers?|no|code|handle|account)$/;
  const KEY_FILLER = /^(the|a|an|of|on|as|in|by|for|to|is|are|you|your|my|our|this|that|and|or|with|here|sheet|print|printed|please|enter|type|school|campus|university|college|canvas|gradescope|sis|integration|official|net)$/;
  /**
   * Does a column name read like the name of a column that identifies students? Every word has to be one such a
   * name is made of ("Student ID", "Last, First", "Signed in by", "Full name (as on Canvas)", "XYZ NetID"); an
   * all-capitals word passes as an acronym. "StudentID" and "student_id" are read as two words. "Sid Lee",
   * "Roster Smith" and "#u1003" do not pass.
   */
  GB.keyLikeName = function (h) {
    const text = String(h == null ? '' : h).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/[_.]+/g, ' ');
    const words = text.split(/[^\p{L}\p{N}#-]+/u).filter(Boolean);
    let key = false;
    for (const w0 of words) {
      const w = w0.toLowerCase();
      if (KEY_STRONG.test(w) || KEY_WEAK.test(w)) { key = true; continue; }
      if (KEY_FILLER.test(w) || /^[A-Z]{2,6}$/.test(w0)) continue;
      return false;
    }
    return key;
  };
  /** Where the first and last name are, when a sheet keeps them in two columns. */
  GB.nameCols = function (lower) {
    const tidy = lower.map(x => String(x).replace(/[_.\s]+/g, ' ').trim());
    const find = names => { for (const n of names) { const i = tidy.indexOf(n); if (i >= 0) return i; } return -1; };
    return { fi: find(['first name', 'first', 'firstname', 'given name', 'givenname']), li: find(['last name', 'last', 'lastname', 'surname', 'family name', 'familyname']) };
  };
  GB.headerLooksLikeData = function (table, roster) {
    if (!table || !table.guessed || table.headerRow === 0) return false;
    if (table._looks && table._looks.roster === roster) return table._looks.v;        // worked out once per file and class list
    const v = looksLikeData(table, roster);
    Object.defineProperty(table, '_looks', { value: { roster, v }, enumerable: false, writable: true, configurable: true });
    return v;
  };
  function looksLikeData(table, roster) {
    const cells = table.rawHeaders.map(x => String(x).trim()).filter(Boolean);
    if (cells.some(c => { const v = GB.num(c); return v != null && !isNaN(v); })) return true;
    if (cells.some(c => /\S@\S/.test(c))) return true;
    if (cells.some(c => /\d{1,4}[\/.-]\d{1,2}[\/.-]\d{1,4}\D+\d{1,2}:\d{2}/.test(c))) return true;      // 2026-11-03 18:00, 11/3/2026 6:05:22 PM
    if (!roster) return false;
    const raw = table.rawHeaders.map(x => String(x).trim());
    const pairs = [];
    for (let i = 0; i + 1 < raw.length; i++) if (raw[i] && raw[i + 1]) pairs.push(raw[i] + ' ' + raw[i + 1]);
    const real = m => !!m && !roster.students[m.s].isTest;          // "Student | Test | Quiz" is not Canvas's test student
    const hit = GB.ROSTER_FIELDS.some(([field]) => {
      const idx = GB.buildRosterIndex(roster, field);
      if (!idx.exact.size) return false;
      if (cells.some(c => real(lookupStudent(idx, c, field === 'name')))) return true;
      return field === 'name' && pairs.some(c => real(lookupStudent(idx, c, true)));
    });
    if (hit) return true;
    // Every column (or first + last name pair) that identifies at least half of the rows. In a sheet with real column
    // names, at least one of them is named like such a column. A blank name says nothing either way.
    const bar = 0.5 * Math.min(roster.students.length, table.body.length);
    const keys = GB.suggestKey(roster, table).filter(k => k.matched >= bar);
    // A column with no name at all says nothing either way, so it neither clears the row nor condemns it.
    const name = c => String(table.rawHeaders[c] || '').trim();
    const judged = keys.map(k => k.keyCols.filter(c => name(c))).filter(cols => cols.length);
    if (!judged.length) return false;
    return !judged.some(cols => cols.every(c => GB.keyLikeName(name(c))));
  }

  GB.keyValue = function (table, r, keyCols) { return keyCols.map(c => table.body[r][c]).join(' ').trim(); };

  /** Try every sensible (sheet column, roster field) pair and rank by how many rows match. */
  GB.suggestKey = function (roster, table) {
    const an = GB.analyzeSource(table);
    const lower = table.headers.map(h => h.trim().toLowerCase());
    const cands = [];
    table.headers.forEach((h, c) => { if (an.cols[c].nBlank < table.body.length) cands.push([c]); });
    const { fi, li } = GB.nameCols(lower);
    if (fi >= 0 && li >= 0) cands.push([fi, li]);
    const out = [];
    GB.ROSTER_FIELDS.forEach(([field], order) => {
      const idx = GB.buildRosterIndex(roster, field);
      if (!idx.exact.size) return;
      cands.forEach(keyCols => {
        if (field !== 'name' && keyCols.length > 1) return;
        const hit = new Set(), sure = new Set();
        let matched = 0;
        for (let r = 0; r < table.body.length; r++) {
          const m = lookupStudent(idx, GB.keyValue(table, r, keyCols), field === 'name');
          if (m) { matched++; hit.add(m.s); if (!m.loose) sure.add(m.s); }
        }
        if (matched) out.push({ keyCols, field, matched, students: hit.size, exact: sure.size, order });
      });
    });
    // Students matched on an identical value count first; email-prefix matches only break ties.
    out.sort((a, b) => b.exact - a.exact || b.students - a.students || b.matched - a.matched || a.order - b.order);
    return out;
  };

  /** Link every row of a sheet to a roster student. manual: { rowIndex: studentIndex | -1 (ignore) }. */
  GB.link = function (roster, table, keyCols, field, manual) {
    const idx = GB.buildRosterIndex(roster, field);
    const isName = field === 'name';
    const rowsByStudent = new Map();
    const unmatched = [], ignored = [], looseRows = [];
    let viaLoose = 0, viaManual = 0;
    manual = manual || {};
    for (let r = 0; r < table.body.length; r++) {
      let s = null;
      if (manual[r] != null) {
        if (manual[r] < 0) { ignored.push(r); continue; }
        s = manual[r]; viaManual++;
      } else {
        const m = lookupStudent(idx, GB.keyValue(table, r, keyCols), isName);
        if (m) { s = m.s; if (m.loose) { viaLoose++; looseRows.push(r); } }
      }
      if (s == null || !roster.students[s]) { unmatched.push(r); continue; }
      if (!rowsByStudent.has(s)) rowsByStudent.set(s, []);
      rowsByStudent.get(s).push(r);
    }
    const missing = [], dup = [];
    roster.students.forEach(s => {
      const rows = rowsByStudent.get(s.i);
      if (!rows) missing.push(s.i); else if (rows.length > 1) dup.push(s.i);
    });
    return { rowsByStudent, unmatched, ignored, missing, dup, rosterDupes: idx.dupes, viaLoose, looseRows, viaManual,
      matchedRows: table.body.length - unmatched.length - ignored.length };
  };

  /* ================= formulas ================= */

  const FUNCS = { max: 1, min: 1, avg: 1, average: 1, mean: 1, sum: 1 };
  // Only in bonus rules and custom export columns (opts.logic). The number is how many values each one takes.
  const LOGIC_FUNCS = { if: [3, 3], abs: [1, 1], floor: [1, 1], ceil: [1, 1], round: [1, 2] };
  const LOGIC_WORDS = { and: 1, or: 1, not: 1 };
  const CMP_OPS = { '>=': '>=', '<=': '<=', '!=': '!=', '<>': '!=', '==': '=', '>': '>', '<': '<', '=': '=' };

  /**
   * Read a formula. A grade part's formula is arithmetic only. With opts.logic (bonus rules, custom export columns)
   * it can also compare (> >= < <= = !=), join tests with and / or / not, and use if, abs, round, floor, ceil.
   */
  GB.parseFormula = function (src, opts) {
    const logic = !!(opts && opts.logic);
    const toks = [];
    const s = String(src == null ? '' : src);
    if (s.length > 500) throw new Error('The formula is too long (500 characters at most)');
    let i = 0, depth = 0;
    const deeper = () => { if (++depth > 60) throw new Error('The formula is nested too deeply'); };
    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) { i++; continue; }
      let m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
      if (m) { toks.push({ t: 'num', v: Number(m[1]), src: m[1] }); i += m[1].length; if (s[i] === '%') { toks[toks.length - 1].v /= 100; toks[toks.length - 1].pct = true; toks[toks.length - 1].src += '%'; i++; } continue; }
      m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
      if (m) {
        if (logic && LOGIC_WORDS[m[0].toLowerCase()] === 1) toks.push({ t: m[0].toLowerCase() }); else toks.push({ t: 'id', v: m[0] });
        i += m[0].length; continue;
      }
      if ('+-*/(),'.indexOf(ch) >= 0) { toks.push({ t: ch }); i++; continue; }
      if (logic) {
        const two = s.substr(i, 2);
        if (two === '&&') { toks.push({ t: 'and' }); i += 2; continue; }
        if (two === '||') { toks.push({ t: 'or' }); i += 2; continue; }
        if (CMP_OPS[two]) { toks.push({ t: 'cmp', v: CMP_OPS[two] }); i += 2; continue; }
        if (CMP_OPS[ch]) { toks.push({ t: 'cmp', v: CMP_OPS[ch] }); i++; continue; }
        if (ch === '!') { toks.push({ t: 'not' }); i++; continue; }
        if (ch === '&' || ch === '|') throw new Error('Write "' + (ch === '&' ? 'and' : 'or') + '" instead of "' + ch + '"');
      }
      throw new Error('Unexpected character "' + ch + '"');
    }
    if (!toks.length) throw new Error('The formula is empty');
    let p = 0;
    const peek = () => toks[p], next = () => toks[p++];
    const top = () => (logic ? orExpr() : expr());
    function orExpr() {
      let a = andExpr();
      while (peek() && peek().t === 'or') { next(); a = { t: 'or', a, b: andExpr() }; }
      return a;
    }
    function andExpr() {
      let a = notExpr();
      while (peek() && peek().t === 'and') { next(); a = { t: 'and', a, b: notExpr() }; }
      return a;
    }
    function notExpr() {
      if (peek() && peek().t === 'not') { deeper(); next(); const r = { t: 'not', a: notExpr() }; depth--; return r; }
      return cmpExpr();
    }
    function cmpExpr() {
      const a = expr();
      if (!peek() || peek().t !== 'cmp') return a;
      const op = next().v, b = expr();
      if (peek() && peek().t === 'cmp') throw new Error('Two comparisons in a row. Join them with "and", for example A > 1 and A < 5');
      return { t: 'cmp', op, a, b };
    }
    function expr() {
      let a = term();
      while (peek() && (peek().t === '+' || peek().t === '-')) { const op = next().t; a = { t: 'bin', op, a, b: term() }; }
      return a;
    }
    function term() {
      let a = unary();
      while (peek() && (peek().t === '*' || peek().t === '/')) { const op = next().t; a = { t: 'bin', op, a, b: unary() }; }
      return a;
    }
    function unary() {
      deeper();
      let r;
      if (peek() && peek().t === '-') { next(); r = { t: 'neg', a: unary() }; }
      else if (peek() && peek().t === '+') { next(); r = unary(); }
      else r = primary();
      depth--;
      return r;
    }
    function primary() {
      const k = next();
      if (!k) throw new Error('The formula ends too early');
      if (k.t === 'num') return k;
      if (k.t === '(') { const e = top(); if (!peek() || next().t !== ')') throw new Error('Missing ")"'); return e; }
      if (k.t === 'id') {
        if (peek() && peek().t === '(') {
          next();
          const fn = k.v.toLowerCase();
          const extra = logic && Object.prototype.hasOwnProperty.call(LOGIC_FUNCS, fn) ? LOGIC_FUNCS[fn] : null;
          if (!FUNCS[fn] && !extra) throw new Error('Unknown function "' + k.v + '" (use max, min, avg or sum' + (logic ? ', or if, abs, round, floor, ceil' : '') + ')');
          const args = [];
          if (peek() && peek().t === ')') throw new Error(k.v + '() needs at least one value');
          for (;;) {
            args.push(top());
            const d = next();
            if (!d) throw new Error('Missing ")"');
            if (d.t === ')') break;
            if (d.t !== ',') throw new Error('Expected "," or ")"');
          }
          if (extra && (args.length < extra[0] || args.length > extra[1]))
            throw new Error(fn === 'if' ? 'if() takes three values: a test, the result when it holds, and the result when it does not' : fn + '() takes ' + (extra[0] === extra[1] ? 'one value' : 'one or two values'));
          return { t: 'call', fn, args };
        }
        return { t: 'var', name: k.v };
      }
      throw new Error(k.t === 'cmp' ? 'Unexpected "' + k.v + '"' : 'Unexpected "' + k.t + '"');
    }
    const ast = top();
    if (p < toks.length) throw new Error('Unexpected "' + (toks[p].v != null ? toks[p].v : toks[p].t) + '"');
    return ast;
  };

  GB.formulaVars = function (ast, out) {
    out = out || [];
    if (ast.t === 'var') { if (out.indexOf(ast.name) < 0) out.push(ast.name); }
    else if (ast.t === 'bin' || ast.t === 'cmp' || ast.t === 'and' || ast.t === 'or') { GB.formulaVars(ast.a, out); GB.formulaVars(ast.b, out); }
    else if (ast.t === 'neg' || ast.t === 'not') GB.formulaVars(ast.a, out);
    else if (ast.t === 'call') ast.args.forEach(a => GB.formulaVars(a, out));
    return out;
  };

  /**
   * What a formula gives: 'num' or 'bool' (a yes/no test). Throws a plain-language Error when numbers and tests are
   * mixed up, for example "A > 1 and B" or "(A > 1) + 2".
   */
  GB.formulaType = function (ast) {
    const T = GB.formulaType;
    const num = (x, what) => { if (T(x) !== 'num') throw new Error(what + ' works on numbers, not on a yes/no test'); };
    const bool = (x, what) => { if (T(x) !== 'bool') throw new Error('"' + what + '" joins yes/no tests such as A > 1. One side of it is a plain number'); };
    switch (ast.t) {
      case 'num': case 'var': return 'num';
      case 'neg': num(ast.a, 'A minus sign'); return 'num';
      case 'bin': num(ast.a, '"' + ast.op + '"'); num(ast.b, '"' + ast.op + '"'); return 'num';
      case 'cmp':
        if (T(ast.a) !== 'num' || T(ast.b) !== 'num') throw new Error('A comparison cannot be compared again. Join two comparisons with "and", for example A > 1 and A < 5');
        return 'bool';
      case 'and': case 'or': bool(ast.a, ast.t); bool(ast.b, ast.t); return 'bool';
      case 'not': bool(ast.a, 'not'); return 'bool';
      case 'call': {
        if (ast.fn === 'if') {
          if (T(ast.args[0]) !== 'bool') throw new Error('The first value of if() must be a yes/no test such as A > 1');
          const a = T(ast.args[1]), b = T(ast.args[2]);
          if (a !== b) throw new Error('The two results of if() must both be numbers or both be yes/no tests');
          return a;
        }
        ast.args.forEach(a => num(a, ast.fn + '()'));
        return 'num';
      }
    }
    throw new Error('The formula cannot be read');
  };

  /**
   * The mistake of comparing a share with a plain number. Parts and the course grade are shares (50% = 0.5), bonus
   * sources are points. "FINAL > 50" can never hold and "HANDOUTS >= 20%" means a fifth of a point, so both are
   * reported. Every value is followed through arithmetic and functions as a share, points or a constant, with
   * the most it can be when each share is at 100% (hi). The rules, each with a way to write the same thing clearly:
   *   - a plain number more than twice that bound next to a share, in a comparison, a sum, a function or an if:
   *     avg(HW, FINAL) >= 65, (2 * HW + 3 * FINAL) / 5 >= 90, FINAL >= HW + 10, GRADE >= if(X, 85, 90%)
   *   - a plain number of 1 or more compared with a share that cannot pass 1: FINAL >= 1 has to be written 100%
   *   - a share multiplied up to the percent scale next to a % number or a plain fraction: FINAL * 100 > 50%
   *   - a share on the percent scale next to one that is not: FINAL * 100 > HW
   *   - points next to a % number: HANDOUTS >= 20%
   *   - points added to a share on the 0..1 scale unless a point is worth a hundredth or less: GRADE + BONUS,
   *     GRADE + HANDOUTS / 10 (GRADE + BONUS / 100 and GRADE * 100 + BONUS are fine)
   * kindOf(name) gives 'share' or 'points'. Returns a list of plain-language messages.
   * This check reads the formula only. The other half is in compute: a part of a rule that comes out the same
   * for every student is asked about, whatever its shape (crule-part).
   */
  function unitInfo(ast, kindOf) {
    const out = [];
    const PCT = 20;          // a share whose bound has reached this is on the percent scale: it was multiplied by about 100
    const say = m => { if (out.indexOf(m) < 0) out.push(m); };
    const uniq = a => a.filter((v, i) => a.indexOf(v) === i);
    const listed = a => (a.length === 1 ? a[0] : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
    const are = (names, one, many) => { const n = uniq(names); return listed(n) + (n.length === 1 ? one : many); };
    const plain = v => String(Math.round(v * 1e6) / 1e6);
    const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
    const flat = xs => [].concat.apply([], xs.map(a => a.names));
    const constVal = x => { try { const v = GB.evalFormula(x, dict()); return typeof v === 'number' && isFinite(v) ? v : null; } catch (e) { return null; } };
    const OTHER = names => ({ kind: 'other', names: names || [] });
    const BOOL = { kind: 'bool', names: [] };
    // A constant: 'pct' when it is written with a % sign (a share), 'plain' otherwise. val is its value when it can be
    // worked out, max the most it can be in size when it cannot (if(HANDOUTS >= 20, 85, 90) is 90 at most).
    const mag = c => (c.val != null ? Math.abs(c.val) : c.max);
    const shown = c => (c.val != null ? c.val : c.max);

    const sharePlain = (v, vNode, k, cmp) => {
      const n = uniq(v.names);
      if (v.hi > 2 + 1e-9) return say(listed(n) + ' can be at most about ' + plain(v.hi) + ' here (with every share at 100%), which is far from ' + plain(k) + '. Check the number');
      if (cmp && vNode && vNode.t === 'var') return say(n[0] + ' is a share from 0% to 100%, so it is never compared with ' + plain(k) + '. Write ' + plain(k) + '% if you mean ' + plain(k) + ' percent');
      return say(are(n, ' is a share', ' are shares') + ' from 0% to 100% (100% is 1), so ' +
        (cmp ? 'this side is never compared with ' + plain(k) : 'the plain number ' + plain(k) + ' does not go with ' + (n.length === 1 ? 'it' : 'them')) + '. Write ' + plain(k) + '% if you mean ' + plain(k) + ' percent');
    };
    const shareOne = (v, k) => say(are(v.names, ' is a share', ' are shares') + ', where 1 means 100%. Write ' + plain(k * 100) + '% to say that, so the number cannot be read as ' + plain(k) + ' points or ' + plain(k) + ' percent');
    const pcPct = (v, k) => say(are(v.names, ' is', ' are') + ' multiplied up to the percent scale here, so the value is already in percent. Write ' + plain(k * 100) + ' without the % sign');
    const pcSmall = (v, k) => say(are(v.names, ' is', ' are') + ' multiplied up to the percent scale here, so ' + plain(k) + ' means ' + plain(k) + ' percent. Write ' + plain(k * 100) + ' if you mean ' + plain(k * 100) +
      ' percent. If ' + plain(k) + ' percent is what you mean, leave out the * 100 and compare with ' + plain(k) + '%');
    const pointsPct = (v, cNode) => {
      const lit = cNode && (cNode.t === 'num' ? cNode : cNode.t === 'neg' && cNode.a.t === 'num' ? cNode.a : null);
      say(are(v.names, ' is', ' are') + ' a number of points, not a percentage. Write ' + (lit ? GB.fmt(lit.v * 100, 6) : 'the number') + ' without the % sign');
    };
    const twoScales = (big, small) => say(are(big.names, ' is', ' are') + ' multiplied up to the percent scale here and ' + are(small.names, ' is still a share', ' are still shares') +
      ' (100% is 1). Put both on the same scale, for example ' + small.names[0] + ' * 100');
    const mix = (sh, pt, how) => say(are(sh.names, ' is a share', ' are shares') + ' (100% is 1) and ' + are(pt.names, ' is', ' are') + ' a number of points, so ' + how + ' them mixes two scales' +
      (pt.scaled && isFinite(pt.g) ? ' (one point would count as ' + plain(pt.g * 100) + ' percentage points)' : '') + '. Multiply the share by 100 to work in percent, for example ' + uniq(sh.names)[0] + ' * 100' +
      (pt.scaled ? '. If the points are meant as a fraction of their maximum, multiply that fraction by 100 as well' : ''));
    const constMix = k => say('The plain number ' + plain(k) + ' is next to a percentage. Write ' + plain(k) + '% if you mean ' + plain(k) + ' percent');

    // A share (or something built from shares) next to a constant, in a comparison (cmp) or in a sum, a largest, an if.
    const shareConst = (v, vNode, c, cmp) => {
      const k = mag(c);
      if (!isFinite(k) || !isFinite(v.hi)) return;
      if (c.unit === 'pct') { if (v.hi >= PCT) pcPct(v, shown(c)); return; }
      if (k > 2 * v.hi + 1e-9) sharePlain(v, vNode, shown(c), cmp);
      else if (cmp && v.hi <= 1 + 1e-9 && k >= 1 - 1e-9) shareOne(v, shown(c));          // FINAL >= 1: 100%, or one point?
      else if (cmp && v.hi >= PCT && k > 1e-9 && k < 1 - 1e-9) pcSmall(v, shown(c));      // GRADE * 100 >= 0.9
    };
    // Several values that end up on one scale: a sum (agg 'sum') or a largest, smallest, average or choice (agg 'max').
    const join = (x, xs, agg, how) => {
      const cs = xs.filter(a => a.kind === 'const'), vs = xs.filter(a => a.kind !== 'const'), names = flat(xs);
      const total = list => list.reduce((t, h) => (agg === 'sum' ? t + h : Math.max(t, h)), 0);
      if (vs.some(a => a.kind !== 'share' && a.kind !== 'points')) return OTHER(names);
      const pcts = cs.filter(c => c.unit === 'pct');
      if (!vs.length) {
        // constants only, as in if(test, 85, 90%): a plain number far above the percentages next to it lost its % sign
        const lim = 2 * Math.max(1, total(pcts.map(mag)));
        if (pcts.length) cs.forEach(c => { if (c.unit === 'plain' && isFinite(mag(c)) && mag(c) > lim + 1e-9) constMix(shown(c)); });
        return { kind: 'const', unit: pcts.length ? 'pct' : 'plain', val: constVal(x), max: total(cs.map(mag)), names: [] };
      }
      const sh = vs.filter(a => a.kind === 'share'), pt = vs.filter(a => a.kind === 'points');
      if (!sh.length) {
        const p1 = pt.find(a => !a.scaled);
        if (p1 && pcts.length) pointsPct(p1, null);
        return { kind: 'points', g: Math.max.apply(null, pt.map(a => a.g)), names, scaled: pt.some(a => a.scaled) };
      }
      const hiSh = total(sh.map(a => a.hi)), all = { names: flat(sh), hi: hiSh };
      const big = sh.find(a => isFinite(a.hi) && a.hi >= PCT), small = sh.find(a => !a.scaled);
      if (big && small) twoScales(big, small);
      // Points next to a share that is still on the 0..1 scale: only a point worth a hundredth or less (BONUS / 100) fits there.
      if (hiSh <= 2 + 1e-9) pt.forEach(q => { if (!(q.g <= 0.01 + 1e-12)) mix(all, q, how); });
      cs.forEach(c => shareConst(all, null, c, false));
      const hiC = total(cs.map(mag));
      return { kind: 'share', hi: (agg === 'sum' ? hiSh + hiC : Math.max(hiSh, hiC)) * (pt.length ? 2 : 1), names, scaled: pt.length > 0 || sh.some(a => a.scaled) };
    };
    const info = x => {
      switch (x.t) {
        case 'num': return { kind: 'const', unit: x.pct ? 'pct' : 'plain', val: x.v, max: Math.abs(x.v), names: [] };
        case 'var': {
          const k = kindOf(x.name);
          return k === 'share' ? { kind: 'share', hi: 1, names: [x.name], scaled: false } : k === 'points' ? { kind: 'points', g: 1, names: [x.name], scaled: false } : OTHER([x.name]);
        }
        case 'neg': { const a = info(x.a); return a.kind === 'const' ? Object.assign({}, a, { val: a.val == null ? null : -a.val }) : a; }
        case 'and': case 'or': info(x.a); info(x.b); return BOOL;
        case 'not': info(x.a); return BOOL;
        case 'cmp': {
          const a = info(x.a), b = info(x.b);
          [[a, x.a, b, x.b], [b, x.b, a, x.a]].forEach(q => {
            const v = q[0], c = q[2];
            if (c.kind !== 'const') return;
            if (v.kind === 'share') shareConst(v, q[1], c, true);
            if (v.kind === 'points' && !v.scaled && c.unit === 'pct') pointsPct(v, q[3]);
          });
          const sp = (sh, pt) => { if (sh.kind === 'share' && pt.kind === 'points' && sh.hi <= 2 + 1e-9 && !pt.scaled) mix(sh, pt, 'comparing'); };
          sp(a, b); sp(b, a);
          const ss = (big, small) => { if (big.kind === 'share' && small.kind === 'share' && isFinite(big.hi) && big.hi >= PCT && !small.scaled) twoScales(big, small); };
          ss(a, b); ss(b, a);
          return BOOL;
        }
        case 'bin': {
          const a = info(x.a), b = info(x.b);
          if (x.op === '+' || x.op === '-') return join(x, [a, b], 'sum', 'adding');
          const names = a.names.concat(b.names), times = x.op === '*';
          if (a.kind === 'const' && b.kind === 'const') {
            const val = constVal(x), ap = a.unit === 'pct', bp = b.unit === 'pct';
            const unit = times ? (ap && bp ? 'pct' : ap || bp ? (near(mag(ap ? b : a), 100) ? 'plain' : 'pct') : 'plain') : (ap && !bp ? (near(mag(b), 0.01) ? 'plain' : 'pct') : 'plain');
            return { kind: 'const', unit, val, max: val != null ? Math.abs(val) : times ? a.max * b.max : Infinity, names: [] };
          }
          if (times && a.kind === 'share' && b.kind === 'share') return { kind: 'share', hi: a.hi * b.hi, names, scaled: true };
          const c = b.kind === 'const' ? b : times && a.kind === 'const' ? a : null, v = c === b ? a : b;
          if (!c || (v.kind !== 'share' && v.kind !== 'points')) return OTHER(names);
          let k;
          if (times) k = mag(c);
          else { if (c.val == null || near(c.val, 0)) return OTHER(names); k = 1 / Math.abs(c.val); }
          if (!isFinite(k) || !(k > 0)) return OTHER(names);
          const same = near(k, 1);                 // times 1 changes nothing: (90% - GRADE) * 1 is still a bare share
          if (v.kind === 'points') return { kind: 'points', g: v.g * k, names, scaled: v.scaled || !same };
          return { kind: 'share', hi: v.hi * k, names, scaled: v.scaled || !same };
        }
        case 'call': {
          const xs = (x.args || []).map(info);
          if (!xs.length) return OTHER([]);
          if (x.fn === 'if') return xs.length === 3 ? join(x, [xs[1], xs[2]], 'max', 'choosing between') : OTHER(flat(xs));
          if (x.fn === 'abs' || x.fn === 'round' || x.fn === 'floor' || x.fn === 'ceil') {
            const a = xs[0], up = h => (x.fn === 'abs' ? h : Math.max(h, Math.ceil(h - 1e-9)));
            if (a.kind === 'const') { const val = constVal(x); return Object.assign({}, a, { val, max: val != null ? Math.abs(val) : up(a.max) }); }
            if (a.kind === 'share') return Object.assign({}, a, { hi: up(a.hi) });
            return a.kind === 'points' ? a : OTHER(a.names);
          }
          return join(x, xs, x.fn === 'sum' ? 'sum' : 'max', x.fn === 'sum' ? 'adding' : 'putting');      // max, min, avg, average, mean
        }
        default: return OTHER([]);
      }
    };
    const top = info(ast);
    return { problems: out, info: top };
  }
  GB.formulaUnitProblems = (ast, kindOf) => unitInfo(ast, kindOf).problems;

  /** A formula written out again from what was read, for messages. */
  GB.formulaText = function (ast) {
    const P = { or: 1, and: 2, not: 3, cmp: 4, add: 5, mul: 6, neg: 7, atom: 8 };
    const go = x => {
      switch (x.t) {
        case 'num': return [typeof x.src === 'string' ? x.src : x.pct ? String(Math.round(x.v * 1e11) / 1e9) + '%' : String(x.v), P.atom];
        case 'var': return [x.name, P.atom];
        case 'call': return [x.fn + '(' + x.args.map(a => go(a)[0]).join(', ') + ')', P.atom];
        case 'neg': return ['-' + wrap(x.a, P.neg), P.neg];
        case 'not': return ['not ' + wrap(x.a, P.not), P.not];
        case 'and': return [wrap(x.a, P.and) + ' and ' + wrap(x.b, P.not), P.and];
        case 'or': return [wrap(x.a, P.or) + ' or ' + wrap(x.b, P.and), P.or];
        case 'cmp': return [wrap(x.a, P.add) + ' ' + x.op + ' ' + wrap(x.b, P.add), P.cmp];
        case 'bin': return x.op === '+' || x.op === '-' ? [wrap(x.a, P.add) + ' ' + x.op + ' ' + wrap(x.b, P.mul), P.add] : [wrap(x.a, P.mul) + ' ' + x.op + ' ' + wrap(x.b, P.neg), P.mul];
        default: return ['?', P.atom];
      }
    };
    const wrap = (x, min) => { const r = go(x); return r[1] < min ? '(' + r[0] + ')' : r[0]; };
    return go(ast)[0];
  };

  /**
   * Read a rule or export formula and check it completely: it parses, numbers and tests are not mixed up, every
   * name exists, and no share is compared with a plain number. want = 'bool', 'num' or 'any'.
   * Returns { ast, vars, type }. Throws a plain-language Error otherwise.
   */
  GB.checkFormula = function (src, want, names) {
    if (String(src == null ? '' : src).trim() === '') throw new Error('It is empty');
    const ast = GB.parseFormula(src, { logic: true });
    const type = GB.formulaType(ast);
    if (want === 'bool' && type !== 'bool') throw new Error('This gives a number, not a yes or a no. Compare it with something, for example ' + String(src).trim().slice(0, 30) + ' > 0');
    if (want === 'num' && type !== 'num') throw new Error('This is a yes/no test, not a number');
    const kindOf = dict();
    names.forEach(x => { kindOf[x.name] = x.kind; });
    const vars = GB.formulaVars(ast);
    const unknown = vars.filter(v => !kindOf[v]);
    if (unknown.length) {
      const near = names.find(x => x.name.toLowerCase() === unknown[0].toLowerCase());
      throw new Error('Nothing is called "' + unknown[0] + '"' + (near ? '. Did you mean ' + near.name + '? Capital letters matter' : '') + '. Names you can use: ' + names.map(x => x.name).join(', '));
    }
    const units = unitInfo(ast, v => kindOf[v]);
    if (units.problems.length) throw new Error(units.problems[0]);
    return { ast, vars, type, scale: units.info };
  };

  /** Returns a number (or true/false for a test), or null when any value it needs is unknown. Throws on division by zero. */
  GB.evalFormula = function (ast, env) {
    switch (ast.t) {
      case 'num': return ast.v;
      case 'var': return env[ast.name];
      case 'neg': { const a = GB.evalFormula(ast.a, env); return a == null ? null : -a; }
      case 'cmp': {
        const a = GB.evalFormula(ast.a, env), b = GB.evalFormula(ast.b, env);
        if (a == null || b == null) return null;
        // Letters allow 1e-9 on a percentage. Relative to the size of the numbers, that is the same allowance for a
        // grade written as a share (93%) and as a percentage (93), so a rule and the letter agree at a cutoff.
        const tol = 1e-11 * Math.min(100, Math.max(1, Math.abs(a), Math.abs(b)));
        switch (ast.op) {
          case '>': return a > b + tol;
          case '>=': return a + tol >= b;
          case '<': return a + tol < b;
          case '<=': return a <= b + tol;
          case '=': return Math.abs(a - b) <= tol;
          default: return Math.abs(a - b) > tol;
        }
      }
      case 'and': case 'or': {
        // The right side is only worked out when the left side leaves the answer open, so a guard works:
        // HW > 0 and FINAL / HW >= 1.1 does not divide by zero. An unknown left side stays unknown.
        const a = GB.evalFormula(ast.a, env);
        if (a == null) return null;
        if (a === (ast.t === 'or')) return a;
        const b = GB.evalFormula(ast.b, env);
        return b == null ? null : !!b;
      }
      case 'not': { const a = GB.evalFormula(ast.a, env); return a == null ? null : !a; }
      case 'bin': {
        const a = GB.evalFormula(ast.a, env), b = GB.evalFormula(ast.b, env);
        if (a == null || b == null) return null;
        if (ast.op === '+') return a + b;
        if (ast.op === '-') return a - b;
        if (ast.op === '*') return a * b;
        if (b === 0) throw new Error('division by zero');
        return a / b;
      }
      case 'call': {
        if (ast.fn === 'if') {      // only the branch that is used is worked out, so if(B > 0, A / B, 0) never divides by zero
          const c = GB.evalFormula(ast.args[0], env);
          return c == null ? null : GB.evalFormula(ast.args[c ? 1 : 2], env);
        }
        const v = ast.args.map(a => GB.evalFormula(a, env));
        if (v.some(x => x == null)) return null;
        if (ast.fn === 'abs') return Math.abs(v[0]);
        if (ast.fn === 'floor') return Math.floor(v[0] + EPS);
        if (ast.fn === 'ceil') return Math.ceil(v[0] - EPS);
        if (ast.fn === 'round') {
          const d = v.length > 1 ? v[1] : 0;
          if (!Number.isInteger(d) || d < 0 || d > 6) throw new Error('round() needs a whole number of decimal places from 0 to 6');
          return Number(GB.fmt(v[0], d));
        }
        if (ast.fn === 'max') return Math.max.apply(null, v);
        if (ast.fn === 'min') return Math.min.apply(null, v);
        const sum = v.reduce((p, c) => p + c, 0);
        return ast.fn === 'sum' ? sum : sum / v.length;
      }
    }
    return null;
  };

  /* ================= grading scheme ================= */

  GB.defaultScale = function () {
    return [['A', 93], ['A-', 90], ['B+', 87], ['B', 83], ['B-', 80], ['C+', 77], ['C', 73], ['C-', 70],
      ['D+', 67], ['D', 63], ['D-', 60], ['F', 0]].map(([letter, min]) => ({ letter, min }));
  };

  GB.blankScheme = function () {
    return {
      v: 1, name: 'My grading setup',
      slots: [{ id: 's1', label: 'Gradescope scores', keyHeaders: null, keyField: null, headerRow: null, dupPolicy: null, missingPolicy: null }],
      components: [],
      bonus: { items: [], rule: { mode: 'none', op: '>', threshold: null, steps: 1, bumpLowest: null, pointsPer: null, cap: null, rules: [], combine: 'all' } },
      scale: GB.defaultScale(), rounding: { mode: 'none', decimals: 2 }, nearMargin: 0.5, exportDecimals: 2,
      export: [], reports: [], acks: {}
    };
  };

  /* ================= names a bonus rule or a custom export column can use ================= */

  /** The name a bonus source goes by in rules: its own short name when it has one, otherwise its id (b1, b2, ...). */
  GB.bonusKey = b => (typeof b.key === 'string' && b.key.trim() !== '' ? b.key.trim() : b.id);
  const RULE_WORDS = ['GRADE', 'BONUS', 'GRADE_WITH_BONUS'];
  /**
   * Every name and what it stands for. Parts and the course grade are shares (0 to 1, written 50%); bonus sources
   * and the bonus total are points. withFinal adds the grade with bonus, which a bonus rule itself cannot use.
   */
  GB.ruleNames = function (sc, withFinal) {
    const list = [];
    sc.components.forEach(c => list.push({ name: c.id, kind: 'share', what: (c.name || c.id) + ': share of its points earned', from: 'part' }));
    list.push({ name: 'GRADE', kind: 'share', what: 'Course grade before bonus', from: 'grade' });
    sc.bonus.items.forEach(b => list.push({ name: GB.bonusKey(b), kind: 'points', what: 'Bonus points from "' + (b.name || b.id) + '"', from: 'bonus', id: b.id }));
    list.push({ name: 'BONUS', kind: 'points', what: 'Total bonus points', from: 'total' });
    if (withFinal) list.push({ name: 'GRADE_WITH_BONUS', kind: 'share', what: 'Course grade with bonus added', from: 'final' });
    return list;
  };
  /** Names that cannot work: a word the formula language uses itself, or one name for two things. */
  GB.ruleNameProblems = function (sc) {
    const out = [], seen = dict();
    const taken = n => LOGIC_WORDS[n.toLowerCase()] === 1 || FUNCS[n.toLowerCase()] === 1 || Object.prototype.hasOwnProperty.call(LOGIC_FUNCS, n.toLowerCase()) || RULE_WORDS.indexOf(n) >= 0;
    sc.components.forEach(c => {
      const id = String(c.id || '');
      if (id && taken(id)) out.push({ title: 'The short name "' + id + '" of a graded part is a word that rules use', detail: 'Rules read ' + id + ' as their own word. Give "' + (c.name || id) + '" another short name on the Course grade step.' });
      seen[id] = 'the graded part "' + (c.name || id) + '"';
    });
    sc.bonus.items.forEach((b, n) => {
      const k = GB.bonusKey(b), label = b.name || 'Bonus ' + (n + 1);
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(k) || /^(__proto__|constructor|prototype)$/.test(k))
        out.push({ bonus: n, title: 'The short name of "' + label + '" cannot be used in a rule', detail: 'It is "' + k.slice(0, 30) + '". Use letters, digits and underscores only, starting with a letter, for example HANDOUTS.' });
      else if (taken(k)) out.push({ bonus: n, title: 'The short name "' + k + '" of "' + label + '" is a word that rules use', detail: 'Pick another short name.' });
      else if (seen[k]) out.push({ bonus: n, title: 'The short name "' + k + '" is used twice', detail: 'It is the short name of "' + label + '" and of ' + seen[k] + '. Each needs its own.' });
      seen[k] = 'the bonus source "' + label + '"';
    });
    return out;
  };
  /** One student's values under those names. Anything not known yet is null. */
  GB.studentEnv = function (sc, r, withFinal) {
    const env = dict();
    sc.components.forEach(c => { env[c.id] = r.comps[c.id] && r.comps[c.id].value != null ? r.comps[c.id].value : null; });
    const known = r.bonus.total != null;
    sc.bonus.items.forEach(b => { env[GB.bonusKey(b)] = known && r.bonus.items[b.id] ? r.bonus.items[b.id].worth : null; });
    // With rounding on, the rounded percentage is the grade: it decides the letter, so a rule sees the same number.
    env.GRADE = r.percent != null ? roundForLetter(sc, r.percent) / 100 : null;
    env.BONUS = known ? r.bonus.total : null;
    if (withFinal) env.GRADE_WITH_BONUS = r.finalPercent != null ? roundForLetter(sc, r.finalPercent) / 100 : null;
    return env;
  };
  const RULE_THEN = ['up', 'points', 'atleast', 'atmost'];
  const BIG_AMOUNT = 10;        // a rule that adds more percentage points than this to one student is asked about
  const TINY_AMOUNT = 0.5;      // a rule that adds less than this to every student it is used for is asked about
  /** Does the bonus rule add to the course percentage? Does it change letters? */
  GB.bonusAddsPercent = rule => rule.mode === 'points' || (rule.mode === 'custom' && (rule.rules || []).some(q => q.then === 'points'));
  /** The bonus rule in words, one line per rule, for the summary sheet and the page. */
  GB.ruleText = function (rule) {
    if (rule.mode === 'step') return ['If total bonus is ' + (rule.op === '>=' ? 'at least ' : 'more than ') + rule.threshold + ', the letter moves up ' + rule.steps + ' step(s)' + (rule.bumpLowest === false ? ', except the lowest letter' : '')];
    if (rule.mode === 'points') return ['Each bonus point adds ' + rule.pointsPer + ' percentage points' + (rule.cap != null && rule.cap !== '' ? ', up to ' + rule.cap : '')];
    if (rule.mode !== 'custom') return ['Bonus is reported only'];
    const lines = (rule.rules || []).map((q, n) => (q.name || 'Rule ' + (n + 1)) + ': when ' + String(q.when || '').trim() + ', ' +
      (q.then === 'up' ? 'the letter moves up ' + q.steps + ' step(s)' + (q.lowest === false ? ', except the lowest letter' : '')
        : q.then === 'points' ? 'add ' + String(q.amount || '').trim() + ' percentage points'
          : q.then === 'atleast' ? 'the letter is at least ' + q.letter : q.then === 'atmost' ? 'the letter is at most ' + q.letter : 'nothing is set'));
    lines.push(rule.combine === 'first' ? 'Only the first rule that fits a student counts.' : rule.combine === 'all' ? 'Every rule that fits a student counts.' : 'What happens when several rules fit a student is not chosen yet.');
    return lines;
  };

  /** Example setup: homework, two midterms, final, and a bonus that can raise the letter. */
  GB.templateScheme = function () {
    const two = n => (n < 10 ? '0' : '') + n;
    const slot = (id, label) => ({ id, label, keyHeaders: null, keyField: null, headerRow: null, dupPolicy: null, missingPolicy: null });
    const sc = GB.blankScheme();
    sc.name = 'Homework, two midterms, final, bonus bump';
    sc.slots = [slot('gs', 'Gradescope: all assignments'), slot('final', 'Gradescope: final exam'),
      slot('sec', 'Section attendance'), slot('jam', 'Review session sign-ins')];
    const cols = hs => hs.map(h => ({ h, max: null }));
    sc.components = [
      { id: 'HW', name: 'Homework', type: 'columns', slot: 'gs', cols: cols([1, 2, 3, 4, 5, 6, 7, 8].map(n => 'hw' + two(n))), denom: null, drop: 0, formula: '', weight: 30 },
      { id: 'MT1', name: 'Midterm 1', type: 'columns', slot: 'gs', cols: cols(['Midterm I']), denom: null, drop: 0, formula: '', weight: 0 },
      { id: 'MT2', name: 'Midterm 2', type: 'columns', slot: 'gs', cols: cols(['Midterm II']), denom: null, drop: 0, formula: '', weight: 25 },
      { id: 'FINAL', name: 'Final exam', type: 'columns', slot: 'final', cols: cols(['Total Score']), denom: null, drop: 0, formula: '', weight: 30 },
      { id: 'BEST', name: 'Best of midterms', type: 'formula', slot: null, cols: [], denom: null, drop: 0, formula: 'max(MT1, avg(MT2, FINAL))', weight: 15 }
    ];
    const hand = [];
    for (let n = 1; n <= 15; n++) hand.push('Handout' + two(n));
    hand.push('Participation');
    sc.bonus.items = [
      { id: 'b1', name: 'Handouts and participation', type: 'columns', slot: 'gs', cols: hand, valueHeader: null, distinctHeader: null, scale: 1 },
      { id: 'b2', name: 'Section attendance', type: 'lookup', slot: 'sec', cols: [], valueHeader: null, distinctHeader: null, scale: 1 },
      { id: 'b3', name: 'Review sessions', type: 'count', slot: 'jam', cols: [], valueHeader: null, distinctHeader: null, scale: 5 }
    ];
    sc.bonus.rule = Object.assign(sc.bonus.rule, { mode: 'step', op: '>', threshold: 30, steps: 1 });
    return sc;
  };

  /* ================= statistics ================= */

  GB.stats = function (values) {
    const v = values.filter(x => x != null && isFinite(x)).slice().sort((a, b) => a - b);
    const n = v.length;
    if (!n) return { n: 0 };
    const q = p => { const pos = (n - 1) * p, lo = Math.floor(pos), hi = Math.ceil(pos); return v[lo] + (v[hi] - v[lo]) * (pos - lo); };
    const mean = v.reduce((a, b) => a + b, 0) / n;
    const sd = n > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (n - 1)) : 0;
    return { n, mean, sd, min: v[0], max: v[n - 1], q1: q(0.25), median: q(0.5), q3: q(0.75) };
  };

  /* ================= the computation ================= */

  /**
   * st = { roster, files: { slotId: { name, table, an, manual } }, excluded: { studentIndex: true }, scheme }
   * Returns { issues, students, links, order, letterCounts, stats }.
   * Issue levels: block = must be fixed, warn = must be confirmed, info = for your information.
   */
  /** A short fingerprint of a situation (which students, which cells, which numbers). */
  function hashText(t) {
    let a = 0x811c9dc5, b = 0x1b873593;
    for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = (Math.imul(b ^ c, 0x85ebca6b) + 0x9e3779b9) | 0; }
    return (a >>> 0).toString(36) + '.' + (b >>> 0).toString(36);
  }
  /** Has this question been answered with a yes, for exactly the situation it is about now? */
  GB.acked = function (scheme, key, sig) { const a = scheme.acks && scheme.acks[key]; return sig != null ? a === sig : !!a; };
  /** What to store in scheme.acks[issue.key] when the person confirms that issue. */
  GB.ackValue = issue => (issue && issue.sig != null ? issue.sig : true);

  GB.compute = function (st) {
    let out = computeOnce(st, null);
    // "Count those cells as zero" was answered for a set of cells that is no longer the set in front of us:
    // work it out again without that answer, so nothing is counted as zero that nobody agreed to.
    if (out.staleBad.length) out = computeOnce(st, out.staleBad);
    return out;
  };

  function computeOnce(st, staleBad) {
    const sc = st.scheme;
    const issues = [];
    const out = { issues, students: [], links: {}, order: [], ready: false, staleBad: [] };
    const add = (level, step, key, title, detail, extra) => {
      const e = Object.assign({}, extra || {});
      // sig = everything the question depends on. The yes is stored with its fingerprint, so it stops counting
      // the moment a different student, cell or number is involved, even when the count happens to be the same.
      if (e.sig != null) e.sig = hashText(JSON.stringify(e.sig));
      if (level === 'warn' && GB.acked(sc, key, e.sig)) level = 'info';
      issues.push(Object.assign({ level, step, key, title, detail: detail || '' }, e));
    };
    const badAck = key => !!(sc.acks && sc.acks[key]) && !(staleBad && staleBad.indexOf(key) >= 0);
    const roster = st.roster;
    if (!roster) { add('block', 'roster', 'no-roster', 'Add your Canvas gradebook export', 'It is the class list everything else is matched against.'); return out; }
    if (!roster.looksCanvas) add('block', 'roster', 'not-canvas', 'This file does not look like a Canvas gradebook export', 'It needs a "Student" column and at least one of ID, SIS User ID, SIS Login ID.');
    if (roster.pointsRow < 0) add('warn', 'roster', 'no-points-row', 'No "Points Possible" row was found', 'Canvas exports normally have one under the column names. The upload file will be written without it. Confirm if that is expected.');
    if (!roster.students.length) add('block', 'roster', 'no-students', 'The Canvas export has no students in it', '');
    if (roster.wideRows && roster.wideRows.length) add('warn', 'roster', 'wide-roster', roster.wideRows.length + ' row(s) of the Canvas export have cells to the right of the last column name',
      'For example row ' + roster.wideRows[0] + '. Canvas does not write files like that, so the file may have been edited and a row may have shifted. Check it, or export the gradebook again.', { sig: roster.wideRows });

    const active = roster.students.filter(s => !st.excluded[s.i]);
    const slotById = dict();
    sc.slots.forEach(s => { slotById[s.id] = s; });
    const comps = sc.components;

    /* ---- which sheets are used, and how ---- */
    const usedGraded = dict(), usedBonus = dict(), usedCount = dict(), pendingSlots = dict();
    comps.forEach(c => { if (c.type === 'columns' && c.slot) usedGraded[c.slot] = true; });
    sc.bonus.items.forEach(b => { if (b.slot) { usedBonus[b.slot] = true; if (b.type === 'count') usedCount[b.slot] = true; } });

    /* ---- typed settings must be plain decimal numbers ---- */
    // The page keeps anything else as text. Number() would still read "0x10" as 16, so such text is refused here.
    const notPlain = v => typeof v === 'boolean' || (typeof v === 'object' && v !== null) ||
      (typeof v === 'string' && v.trim() !== '' && !(GB.num(v) != null && !isNaN(GB.num(v))) && isFinite(Number(v)));
    const oddMsg = v => 'It is set to "' + String(v).slice(0, 12) + '". Type it with digits and a decimal point only.';
    comps.forEach((c, n) => {
      const bad = [['the weight', c.weight], ['"Drop the lowest"', c.drop], ['"Out of"', c.denom]].concat((Array.isArray(c.cols) ? c.cols : []).map(col => ['the maximum of "' + col.h + '"', col.max])).filter(x => notPlain(x[1]));
      // A weight changes the whole course grade, so that question is not tied to one part's columns only.
      if (bad.length) add('block', 'formula', 'notnum:c' + n, 'In "' + (c.name || c.id || 'Part ' + (n + 1)) + '", ' + bad[0][0] + ' is not a plain number', oddMsg(bad[0][1]), notPlain(c.weight) ? {} : { comp: n });
    });
    sc.bonus.items.forEach((b, n) => { if (notPlain(b.scale)) add('block', 'bonus', 'notnum:b' + n, 'The multiplier of "' + (b.name || 'Bonus ' + (n + 1)) + '" is not a plain number', oddMsg(b.scale), { bonus: n }); });
    [['cutoff', sc.bonus.rule.threshold], ['number of steps', sc.bonus.rule.steps], ['points per bonus point', sc.bonus.rule.pointsPer], ['cap', sc.bonus.rule.cap]].forEach(x => {
      if (notPlain(x[1])) add('block', 'bonus', 'notnum:rule:' + x[0], 'The bonus ' + x[0] + ' is not a plain number', oddMsg(x[1]));
    });
    sc.scale.forEach((row, i) => { if (notPlain(row.min)) add('block', 'scale', 'notnum:s' + i, 'The cutoff for "' + row.letter + '" is not a plain number', oddMsg(row.min)); });
    if (sc.rounding && notPlain(sc.rounding.decimals)) add('block', 'scale', 'notnum:round', 'The number of decimals for rounding is not a plain number', oddMsg(sc.rounding.decimals));
    if (notPlain(sc.exportDecimals)) add('block', 'export', 'edec', 'Decimal places in the file must be a whole number from 0 to 6', oddMsg(sc.exportDecimals));
    sc.export.forEach((e, n) => { if (e.kind && e.kind !== 'none' && notPlain(e.outOf)) add('block', 'export', 'notnum:e' + n, 'What "' + (e.name || 'Column ' + (n + 1)) + '" is scaled to is not a plain number', oddMsg(e.outOf), { exp: n }); });

    /* ---- link every loaded sheet ---- */
    sc.slots.forEach(slot => {
      const f = st.files[slot.id];
      const used = usedGraded[slot.id] || usedBonus[slot.id];
      if (!f) {
        if (used && slot.absentPolicy === 'zero') {
          const parts = comps.filter(c => c.type === 'columns' && c.slot === slot.id).map(c => c.name || c.id);
          // For a bonus sheet nobody signed this is a note. For a file that grades come from it changes every student's grade.
          add(parts.length ? 'warn' : 'info', 'files', 'absent:' + slot.id, '"' + slot.label + '" is not added yet, so everything from it counts as 0',
            parts.length ? 'Every student gets 0 for ' + parts.slice(0, 4).join(', ') + ', and the grades and letters are worked out with that 0 as if it were final. Confirm only if that is really what you want to send; if the scores are still to come, choose "Not done yet" instead.'
              : 'Every student gets 0 for the parts that use this file until you add it.', { slot: slot.id, sig: parts.length ? [slot.id, parts] : null });
        }
        else if (used && slot.absentPolicy === 'pending') {
          pendingSlots[slot.id] = true;
          add('info', 'files', 'absent:' + slot.id, '"' + slot.label + '" is marked as not done yet',
            'Nothing that needs this file is worked out. In the Canvas file those cells keep the placeholder Canvas already has, and no final letter is given. Add the file when it exists.', { slot: slot.id });
        } else if (used) add('block', 'files', 'nofile:' + slot.id, 'Add the file for "' + slot.label + '"', 'Your setup uses scores from it. If it does not exist yet, mark it as not done yet.', { slot: slot.id });
        return;
      }
      const pickedOdd = f.table.guessed && f.table.headerRow > 0 && slot.keyHeaders && slot.keyHeaders.length &&
        slot.keyHeaders.every(h => f.table.headers.indexOf(h) >= 0 && String(f.table.rawHeaders[f.table.headers.indexOf(h)] || '').trim() && !GB.keyLikeName(h));
      if (GB.headerLooksLikeData(f.table, roster) || pickedOdd) {
        add('block', 'files', 'header:' + slot.id, 'Is row ' + f.table.headerRow + ' of "' + slot.label + '" really the column names?',
          'It holds ' + f.table.rawHeaders.filter(x => String(x).trim()).slice(0, 3).map(x => '"' + String(x).trim().slice(0, 20) + '"').join(', ') +
          ', which looks like a student or a score. If the sheet has no row of column names, say so, otherwise that first student is lost.', { slot: slot.id });
        return;
      }
      const headers = f.table.headers;
      const keyCols = (slot.keyHeaders || []).map(h => headers.indexOf(h));
      if (!slot.keyHeaders || !slot.keyHeaders.length || keyCols.some(c => c < 0) || !slot.keyField) {
        add('block', 'files', 'nokey:' + slot.id, 'Choose how "' + slot.label + '" identifies students', 'Pick the column that holds the student ID or name, and which Canvas column it matches.', { slot: slot.id });
        return;
      }
      const lk = GB.link(roster, f.table, keyCols, slot.keyField, f.manual);
      out.links[slot.id] = lk;
      if (lk.rosterDupes.length) {
        const [a, b, key] = lk.rosterDupes[0];
        add('block', 'files', 'rosterdupe:' + slot.id, lk.rosterDupes.length + ' pair(s) of Canvas students share the same ' + (slot.keyField === 'name' ? 'name' : 'ID'),
          'For example "' + roster.students[a].name + '" and "' + roster.students[b].name + '" both have "' + key + '", so a row with that value could belong to either. Match this file on a different column.', { slot: slot.id });
      }
      if (used && f.table.wideRows && f.table.wideRows.length) add('warn', 'files', 'wide:' + slot.id, f.table.wideRows.length + ' row(s) in "' + slot.label + '" have cells to the right of the last column name',
        'For example row ' + f.table.wideRows[0] + '. If a comma inside an unquoted cell pushed that row over, its scores are being read from the wrong columns. Fix the file, or confirm if those extra cells are only notes.',
        { slot: slot.id, sig: f.table.wideRows });
      if (lk.matchedRows === 0) add('block', 'files', 'nomatch:' + slot.id, 'No row in "' + slot.label + '" matches a student', 'The chosen columns do not line up. Pick a different pair.', { slot: slot.id });
      else if (lk.unmatched.length) add('block', 'files', 'unmatched:' + slot.id, lk.unmatched.length + ' row(s) in "' + slot.label + '" match nobody in Canvas',
        'Usually students who dropped. Match each one to a student or mark it as not in the class.', { slot: slot.id, rows: lk.unmatched });
      if (lk.viaLoose) add('warn', 'files', 'loose:' + slot.id + ':' + lk.viaLoose, lk.viaLoose + ' row(s) in "' + slot.label + '" were matched only by the part of an email before the @',
        'For example an address like jsmith@gmail.com was taken to be the Canvas login jsmith. That can be a different person. Check the rows tagged "close match" below, then confirm, or match on an ID column instead.',
        { slot: slot.id, rows: lk.looseRows, sig: lk.looseRows });
      const missingActive = lk.missing.filter(i => !st.excluded[i] && !roster.students[i].isTest);
      if (missingActive.length && used) {
        // A row that matches nobody and a student with no row may be the same person under another name or ID,
        // so that combination has to be looked at. With no stray rows there is nothing ambiguous and a note is enough.
        // That holds for bonus sheets too: a sign-in under a mistyped ID is a lost bonus, and maybe a lost letter.
        const nobody = lk.unmatched.concat(lk.ignored).sort((a, b) => a - b);
        // So may a second row for a student who already has one: a mistyped ID puts one student's row under another's name.
        // (In a sign-in list, where rows are counted, several rows per student are normal and say nothing.)
        const second = [];
        if (usedGraded[slot.id] || sc.bonus.items.some(b => b.slot === slot.id && b.type !== 'count')) {
          lk.dup.forEach(i => { lk.rowsByStudent.get(i).slice(1).forEach(r => second.push(r)); });
        }
        const stray = nobody.length + second.length;
        const what = [nobody.length ? nobody.length + ' row(s) of that file match nobody' : '', second.length ? second.length + ' row(s) are a second row for a student who already has one' : ''].filter(Boolean).join(' and ');
        if (stray) add('warn', 'files', 'missing:' + slot.id + ':' + missingActive.length + ':' + stray, missingActive.length + ' student(s) will get 0 from "' + slot.label + '", and ' + what,
          (nobody.length ? 'A row that matches nobody may really be one of these students under another name or ID. ' : '') +
          (second.length ? 'A second row for one student may really belong to one of these students, entered under the wrong ID. ' : '') + 'Compare the lists. Confirm only if they are different people.',
          { slot: slot.id, students: missingActive, second, graded: !!usedGraded[slot.id], sig: [missingActive, nobody, second] });
        else if (usedGraded[slot.id]) add('info', 'files', 'missing:' + slot.id, missingActive.length + ' student(s) have no row in "' + slot.label + '" and are counted as 0',
          'Their scores from this file are 0. If they are not really in the class, leave them out of the upload instead.', { slot: slot.id, students: missingActive, graded: true });
        else add('info', 'files', 'missing:' + slot.id, missingActive.length + ' student(s) have no row in "' + slot.label + '" and get no bonus from it',
          'That is normal for a sheet that only lists the students who earned something.', { slot: slot.id, students: missingActive, graded: false });
      }
      if (used && slot.keyField !== 'name') {
        const H = headers.map(h => h.trim().toLowerCase());
        const { fi, li } = GB.nameCols(H);
        let ni = -1;
        ['name', 'full name', 'student name', 'student'].some(k => (ni = H.indexOf(k)) >= 0);
        if ((fi >= 0 && li >= 0) || ni >= 0) {
          const fold = t => String(t).replace(/[äÄ]/g, 'ae').replace(/[öÖ]/g, 'oe').replace(/[üÜ]/g, 'ue').replace(/ß/g, 'ss');
          const words = t => GB.normName(t).split(' ').concat(GB.normName(fold(t)).split(' ')).filter(Boolean);      // Müller is Muller and Mueller
          const off = [];
          lk.rowsByStudent.forEach((rows, sIdx) => {
            if (st.excluded[sIdx]) return;
            const b = words(roster.students[sIdx].name);
            rows.forEach(r => {
              const fn = fi >= 0 && li >= 0 ? f.table.body[r][fi] + ' ' + f.table.body[r][li] : f.table.body[r][ni];
              const a = /\p{L}/u.test(String(fn)) ? words(fn) : [];          // a cell with no letters is not a name
              if (a.length && b.length && !a.some(x => b.indexOf(x) >= 0)) off.push([r, String(fn).trim(), sIdx]);
            });
          });
          // A preferred first name shares the family name and passes. Nothing in common means the ID landed on someone else.
          if (off.length) add('warn', 'files', 'namediff:' + slot.id + ':' + off.length, off.length + ' row(s) in "' + slot.label + '" have a name with nothing in common with the Canvas student they were matched to',
            'For example row ' + f.table.rowNos[off[0][0]] + ': "' + off[0][1].slice(0, 40) + '" was matched by its ID to "' + roster.students[off[0][2]].name + '". A mistyped ID gives one student another student\'s scores. ' +
            'Check those rows in "Check the matching" (tagged "name differs"), fix the match, or confirm that they are the same people.', { slot: slot.id, rows: off.map(x => x[0]), sig: off });
        }
      }
      if (usedGraded[slot.id]) {
        const inUse = dict();
        comps.forEach(c => { if (c.type === 'columns' && c.slot === slot.id) (c.cols || []).forEach(col => { inUse[col.h] = true; }); });
        sc.bonus.items.forEach(b => { if (b.slot === slot.id) { (b.cols || []).forEach(h => { inUse[h] = true; }); if (b.valueHeader) inUse[b.valueHeader] = true; } });
        (slot.keyHeaders || []).forEach(h => { inUse[h] = true; });
        const spare = f.an.cols.filter(c => c.score && !inUse[c.header] && !/^(total score|max points|total lateness)/i.test(c.header.trim())).map(c => c.header);
        if (spare.length) add('info', 'files', 'unused:' + slot.id, spare.length + ' score column(s) in "' + slot.label + '" are not used by any part of the grade',
          'Not counted: ' + spare.slice(0, 8).join(', ') + (spare.length > 8 ? ', and ' + (spare.length - 8) + ' more' : '') + '. If one of them is new this term and should count, add it on the Course grade step.', { slot: slot.id });
      }
      const dupActive = lk.dup.filter(i => !st.excluded[i]);
      const needsDupPolicy = usedGraded[slot.id] || sc.bonus.items.some(b => b.slot === slot.id && b.type !== 'count');
      if (dupActive.length && needsDupPolicy && !slot.dupPolicy) add('block', 'files', 'dup:' + slot.id, dupActive.length + ' student(s) appear more than once in "' + slot.label + '"',
        'Choose which row counts: the first, the last, the highest score, or the rows added together.', { slot: slot.id, students: dupActive });
      else if (dupActive.length && needsDupPolicy) {
        // The choice was made for the students and rows that were there at the time. A student who turns up with
        // several rows later (put back into the upload, matched by hand, saved by an older version) needs a new look.
        const how = { first: 'The first row', last: 'The last row', max: 'The highest value in each column', sum: 'The sum of the rows' }[slot.dupPolicy];
        const who = dupActive.map(i => [i, lk.rowsByStudent.get(i)]);
        add('warn', 'files', 'duprows:' + slot.id, how + ' is used for ' + dupActive.length + ' student(s) who appear more than once in "' + slot.label + '"',
          'These students: ' + who.slice(0, 8).map(x => roster.students[x[0]].name + ' (rows ' + x[1].map(r => f.table.rowNos[r]).join(', ') + ')').join('; ') + (who.length > 8 ? '; and ' + (who.length - 8) + ' more' : '') +
          '. Check that this is right for each of them, or choose another way under "Students listed more than once".', { slot: slot.id, students: dupActive, sig: [slot.dupPolicy, who] });
      }
    });

    /* ---- cell access with duplicate policy ---- */
    const colCache = dict();
    function colIndex(slotId, header) {
      const k = slotId + '\u0000' + header;
      if (!(k in colCache)) colCache[k] = st.files[slotId] ? st.files[slotId].table.headers.indexOf(header) : -1;
      return colCache[k];
    }
    const badCells = dict(); // slot|header -> Map(row -> {row, value})
    const pctCells = dict(); // slot|header -> Map(row -> text) of cells written as percentages
    /** -> undefined (student has no row), null (blank), number, or NaN (unreadable cell) */
    function cell(slotId, sIdx, header, max) {
      const lk = out.links[slotId];
      if (!lk) return undefined;
      const rows = lk.rowsByStudent.get(sIdx);
      if (!rows) return undefined;
      const c = colIndex(slotId, header);
      if (c < 0) return NaN;
      const body = st.files[slotId].table.body;
      const pol = slotById[slotId].dupPolicy || 'first';
      const pick = rows.length === 1 || pol === 'first' ? [rows[0]] : pol === 'last' ? [rows[rows.length - 1]] : rows;
      let acc = null, unreadable = false;
      for (const r of pick) {
        const raw = String(body[r][c]).trim();
        let v = /^[-\u2010-\u2015\u2212]+$/.test(raw) ? null : GB.num(raw);     // "-" or "--" is how some exports show an empty score
        if (v === null) continue;
        const of = max != null && isFinite(max) && max > 0 ? Number(max) : null;
        if (isNaN(v) && GB.pct(raw) != null && of != null) {
          // "85%" means 85% of what the column is out of, and the person has to confirm that reading. With nothing
          // to be a percentage of, it is not a number this page can read: it is reported like any other bad cell.
          v = GB.pct(raw) / 100 * of;
          const k = slotId + '\u0000' + header;
          (pctCells[k] = pctCells[k] || new Map()).set(r, { text: raw, of, as: v });
        }
        if (isNaN(v)) {
          const k = slotId + '\u0000' + header;
          (badCells[k] = badCells[k] || new Map()).set(r, { row: st.files[slotId].table.rowNos[r], value: body[r][c] });
          if (!badAck('bad:' + slotId + ':' + header)) unreadable = true;      // keep reading: every bad cell is listed, whatever the answer was
          continue;
        }
        acc = acc === null ? v : pol === 'sum' ? acc + v : Math.max(acc, v);
      }
      return unreadable ? NaN : acc;
    }

    /* ---- validate components ---- */
    const idSeen = dict();
    const compInfo = dict();
    let compsOk = true;      // kept for the validations below; the gates are idsOk / weightsOk / gradeOk
    let idsOk = true, weightsOk = true;
    if (!comps.length) { add('block', 'formula', 'nocomps', 'Describe how the course grade is built', 'Add at least one graded part, such as Homework or Final exam.'); compsOk = false; }
    comps.forEach((c, n) => {
      const where = { comp: n };
      const label = c.name || c.id || 'Part ' + (n + 1);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(c.id || '')) { add('block', 'formula', 'badid:' + n, '"' + label + '" needs a short name', 'Letters, digits and underscores only, starting with a letter, for example HW or FINAL.', where); compsOk = false; idsOk = false; }
      else if (FUNCS[c.id.toLowerCase()] === 1 || /^(__proto__|constructor|prototype)$/.test(c.id)) { add('block', 'formula', 'badid:' + n, 'The short name "' + c.id + '" is reserved', 'max, min, avg and sum are formula words. Pick another short name.', where); compsOk = false; idsOk = false; }
      else if (idSeen[c.id]) { add('block', 'formula', 'dupid:' + n, 'Two parts share the short name "' + c.id + '"', 'Each part needs its own short name.', where); compsOk = false; idsOk = false; }
      idSeen[c.id] = true;
      const w = Number(c.weight);
      if (c.weight === '' || c.weight == null || !isFinite(w) || w < 0) { add('block', 'formula', 'weight:' + n, 'Enter a weight for "' + label + '"', 'Use 0 if it is shown for information only.', where); compsOk = false; weightsOk = false; }
      const info = compInfo[c.id] = { deps: [], ast: null, cols: [], denom: null, ok: true };
      if (c.type === 'formula') {
        try { info.ast = GB.parseFormula(c.formula); info.deps = GB.formulaVars(info.ast); }
        catch (e) { add('block', 'formula', 'formula:' + n, 'The formula for "' + label + '" cannot be read', e.message + '.', where); info.ok = false; compsOk = false; }
      } else {
        if (!c.slot || !slotById[c.slot]) { add('block', 'formula', 'noslot:' + n, 'Choose which file "' + label + '" comes from', '', where); info.ok = false; compsOk = false; return; }
        if (!c.cols || !c.cols.length) { add('block', 'formula', 'nocols:' + n, 'Choose the score columns for "' + label + '"', '', where); info.ok = false; compsOk = false; return; }
        const f = st.files[c.slot];
        if (!f) {                                            // reported as a missing file
          if (slotById[c.slot].absentPolicy === 'zero') info.absent = true; else { info.ok = false; compsOk = false; }
          return;
        }
        const lost = c.cols.filter(col => f.table.headers.indexOf(col.h) < 0).map(col => col.h);
        if (lost.length) {
          add('block', 'formula', 'lostcol:' + n, '"' + label + '" uses ' + lost.length + ' column(s) that are not in "' + slotById[c.slot].label + '"',
            'Missing: ' + lost.slice(0, 6).join(', ') + (lost.length > 6 ? ', ...' : '') + '. Pick the columns again.', where);
          info.ok = false; compsOk = false; return;
        }
        const twice = c.cols.map(col => col.h.replace(/ \(\d+\)$/, '')).filter(h => (f.table.dupHeaders || []).indexOf(h) >= 0);
        if (twice.length) add('warn', 'formula', 'dupcol:' + c.id + ':' + twice[0], '"' + slotById[c.slot].label + '" has more than one column named "' + twice[0] + '"',
          'The first is kept as "' + twice[0] + '" and later ones are numbered. Check that "' + label + '" uses the right one, then confirm.', Object.assign({ sig: [c.slot, c.cols.map(col => col.h)] }, where));
        let noMax = [], varies = [];
        const badMax = [], maxDiff = [];
        info.cols = c.cols.map(col => {
          const a = f.an.byHeader[col.h];
          const typed = col.max != null && col.max !== '';
          if (typed && !(isFinite(Number(col.max)) && Number(col.max) > 0)) badMax.push(col.h);
          else if (typed && a.max != null && isFinite(a.max) && Math.abs(Number(col.max) - a.max) > 1e-9) maxDiff.push([col.h, Number(col.max), a.max]);
          const max = typed ? Number(col.max) : a.max;
          if (max == null || !isFinite(max) || max <= 0) noMax.push(col.h);
          if (a.maxVaries) varies.push(col.h);
          return { h: col.h, max };
        });
        if (badMax.length) {
          add('block', 'formula', 'colmax:' + n, 'The maximum typed for ' + badMax.slice(0, 3).map(h => '"' + h + '"').join(', ') + ' in "' + label + '" is not a positive number',
            'Type the points that column is out of using digits and a decimal point, for example 8.5, or clear the box to use the value from the file.', where);
          info.ok = false; compsOk = false;
        }
        if (maxDiff.length) add('warn', 'formula', 'maxdiff:' + c.id, 'In "' + label + '", the maximum you typed for "' + maxDiff[0][0] + '" is ' + maxDiff[0][1] + ', but the file says ' + maxDiff[0][2],
          (maxDiff.length > 1 ? 'The same goes for ' + (maxDiff.length - 1) + ' more column(s). ' : '') + 'The typed value is used. If it was typed for an earlier file, clear the box to use what this file says. Confirm only if the typed value is right.',
          Object.assign({ sig: [c.slot, maxDiff] }, where));
        const dropTyped = !(c.drop === '' || c.drop == null);
        const dropOk = !dropTyped || (typeof c.drop !== 'boolean' && String(c.drop).trim() !== '' && Number.isInteger(Number(c.drop)) && Number(c.drop) >= 0);
        const drop = dropTyped && dropOk ? Number(c.drop) : 0;
        const twiceSel = c.cols.map(col => col.h).filter((h, i, a) => a.indexOf(h) !== i);
        if (twiceSel.length) {
          add('block', 'formula', 'colsdup:' + n, '"' + label + '" lists the column "' + twiceSel[0] + '" more than once', 'It would be counted twice. Pick the columns again.', where);
          info.ok = false; compsOk = false;
        }
        const customDenom = c.denom != null && c.denom !== '' ? Number(c.denom) : null;
        if (customDenom != null && drop > 0) {
          add('block', 'formula', 'denomdrop:' + n, '"' + label + '" has both an "Out of" value and "Drop the lowest"',
            'When a score is dropped, what the rest is out of comes from the columns that remain, so the typed value would be ignored. Clear one of the two.', where);
          info.ok = false; compsOk = false;
        }
        if (customDenom != null && (!isFinite(customDenom) || customDenom <= 0)) { add('block', 'formula', 'denom:' + n, 'The "out of" value for "' + label + '" must be a positive number', '', where); info.ok = false; compsOk = false; }
        if (noMax.length && (customDenom == null || drop > 0)) {
          add('block', 'formula', 'nomax:' + n, 'How many points is "' + label + '" out of?',
            'The file does not say what ' + noMax.slice(0, 4).join(', ') + (noMax.length > 4 ? ', ...' : '') + ' is out of. Enter the maximum points.', where);
          info.ok = false; compsOk = false;
        }
        if (varies.length) add('warn', 'formula', 'maxvaries:' + c.id, 'Max points differ between students for ' + varies.slice(0, 3).join(', '),
          'In the file, different students have different maximums in that column. For everyone in "' + label + '" the page uses one value: the one you typed, or the most common one in the file when nothing is typed. Confirm that one maximum for everyone is right.',
          Object.assign({ sig: [c.slot, varies, info.cols] }, where));
        if (drop > 0 && !noMax.length && info.cols.some(col => col.max !== info.cols[0].max)) add('warn', 'formula', 'dropmix:' + c.id, '"' + label + '" drops the lowest of scores that are out of different amounts',
          'The score dropped is the one with the lowest percentage. When columns are out of different amounts that is not always the choice that gives the highest grade, and other gradebooks may drop a different one. Confirm that this is the rule you want.',
          Object.assign({ sig: [drop, info.cols] }, where));
        if (!dropOk || drop >= c.cols.length) { add('block', 'formula', 'drop:' + n, '"' + label + '" drops ' + String(c.drop).slice(0, 12) + ' of ' + c.cols.length + ' scores', 'The number dropped must be a whole number, 0 or more, and smaller than the number of columns.', where); info.ok = false; compsOk = false; }
        info.drop = drop; info.customDenom = customDenom;
      }
    });

    /* ---- order formulas so each is computed after what it needs ---- */
    // A part that cannot be worked out (missing file, missing column, broken formula) is skipped on its own;
    // every other part is still computed, so partial results stay available.
    const order = [];
    if (idsOk) {
      const state = dict();
      const visit = (id, trail) => {          // true when this part can be computed
        const info = compInfo[id];
        if (state[id] === 2) return info.ok;
        if (state[id] === 1) {
          if (!issues.some(x => x.key === 'cycle')) add('block', 'formula', 'cycle', 'Formulas refer to each other in a circle', trail.concat(id).join(' -> ') + '.');
          info.ok = false;
          return false;
        }
        state[id] = 1;
        for (const d of info.deps) {
          if (!compInfo[d]) {
            const n = comps.findIndex(c => c.id === id);
            if (!issues.some(x => x.key === 'unknownvar:' + n)) add('block', 'formula', 'unknownvar:' + n, 'The formula for "' + (comps[n].name || id) + '" mentions "' + d + '"', 'No part has that short name. Short names available: ' + comps.map(c => c.id).join(', ') + '.', { comp: n });
            info.ok = false;
          } else if (!visit(d, trail.concat(id))) info.ok = false;
        }
        state[id] = 2;
        if (info.ok) order.push(id);
        return info.ok;
      };
      comps.forEach(c => visit(c.id, []));
    }
    out.order = order;

    const wsum = comps.reduce((a, c) => a + (Number(c.weight) || 0), 0);
    let gradeOk = idsOk && weightsOk && comps.length > 0;      // can the whole course grade be worked out?
    if (gradeOk) {
      if (wsum <= 0) { add('block', 'formula', 'noweights', 'Every part has a weight of 0', 'At least one part must count toward the grade.'); gradeOk = false; }
      else if (Math.abs(wsum - 100) > 1e-6) add('warn', 'formula', 'wsum:' + GB.fmt(wsum, 4), 'The weights add up to ' + GB.fmt(wsum, 4) + '%, not 100%',
        'Grades are computed exactly as entered, so the best possible grade is ' + GB.fmt(wsum, 4) + '%. Confirm if that is intended.');
    }
    if (gradeOk) gradeOk = comps.every(c => !(Number(c.weight) > 0) || compInfo[c.id].ok);
    out.gradeOk = gradeOk;

    /* ---- validate the letter scale ---- */
    const scale = sc.scale;
    let scaleOk = scale.length >= 2;
    if (!scaleOk) add('block', 'scale', 'scale-short', 'The letter scale needs at least two letters', '');
    const lseen = dict();
    scale.forEach((row, i) => {
      const m = Number(row.min);
      if (!String(row.letter || '').trim()) { add('block', 'scale', 'scale-letter:' + i, 'Row ' + (i + 1) + ' of the letter scale has no letter', ''); scaleOk = false; }
      else if (lseen[row.letter.trim()]) { add('block', 'scale', 'scale-dup:' + i, 'The letter "' + row.letter + '" is listed twice', ''); scaleOk = false; }
      lseen[String(row.letter || '').trim()] = true;
      if (row.min === '' || row.min == null || !isFinite(m)) { add('block', 'scale', 'scale-min:' + i, 'Enter the cutoff for "' + (row.letter || 'row ' + (i + 1)) + '"', ''); scaleOk = false; }
      else if (i > 0 && isFinite(Number(scale[i - 1].min)) && m >= Number(scale[i - 1].min)) { add('block', 'scale', 'scale-order:' + i, 'Cutoffs must go from highest to lowest', '"' + row.letter + '" (' + m + ') is not below "' + scale[i - 1].letter + '" (' + scale[i - 1].min + ').'); scaleOk = false; }
    });
    if (scaleOk && Number(scale[scale.length - 1].min) > 0) {
      add('block', 'scale', 'scale-bottom', 'What letter does a grade below ' + scale[scale.length - 1].min + '% get?', 'The lowest row must have a cutoff of 0 so every grade gets a letter.'); scaleOk = false;
    }
    if (sc.rounding.mode === 'round' && !validDecimals(sc.rounding.decimals)) { add('block', 'scale', 'round-dec', 'Rounding needs a whole number of decimal places from 0 to 6', ''); scaleOk = false; }
    const roundPct = p => roundForLetter(sc, p);
    const letterIdx = p => exactLetterIndex(scale, roundPct(p));

    /* ---- validate bonus ---- */
    const rule = sc.bonus.rule;
    let bonusOk = true;
    sc.bonus.items.forEach((b, n) => {
      const where = { bonus: n };
      const label = b.name || 'Bonus ' + (n + 1);
      const scaleNum = Number(b.scale);
      if (b.scale === '' || b.scale == null || !isFinite(scaleNum)) { add('block', 'bonus', 'bscale:' + n, 'Enter how many points each unit of "' + label + '" is worth', '', where); bonusOk = false; }
      else if (scaleNum < 0) add('warn', 'bonus', 'bscaleneg:' + b.id, '"' + label + '" is multiplied by a negative number', 'Every point of it takes bonus away. Confirm that ' + scaleNum + ' is intended.', Object.assign({ sig: scaleNum }, where));
      if (!b.slot || !slotById[b.slot]) { add('block', 'bonus', 'bslot:' + n, 'Choose which file "' + label + '" comes from', '', where); bonusOk = false; return; }
      const f = st.files[b.slot];
      if (!f) { if (slotById[b.slot].absentPolicy !== 'zero') bonusOk = false; return; }
      if (b.type === 'columns') {
        if (!b.cols || !b.cols.length) { add('block', 'bonus', 'bcols:' + n, 'Choose the columns for "' + label + '"', '', where); bonusOk = false; return; }
        const lost = b.cols.filter(h => f.table.headers.indexOf(h) < 0);
        if (lost.length) { add('block', 'bonus', 'blost:' + n, '"' + label + '" uses ' + lost.length + ' column(s) that are not in "' + slotById[b.slot].label + '"', 'Missing: ' + lost.slice(0, 6).join(', ') + (lost.length > 6 ? ', ...' : '') + '. Pick the columns again.', where); bonusOk = false; }
      } else if (b.type === 'lookup') {
        if (!b.valueHeader || f.table.headers.indexOf(b.valueHeader) < 0) { add('block', 'bonus', 'bvalue:' + n, 'Which column of "' + slotById[b.slot].label + '" holds the points for "' + label + '"?', '', where); bonusOk = false; }
      } else if (b.type === 'count') {
        if (b.distinctHeader && f.table.headers.indexOf(b.distinctHeader) < 0) { add('block', 'bonus', 'bdistinct:' + n, '"' + label + '" counts once per "' + b.distinctHeader + '", but that column is not in the file', '', where); bonusOk = false; }
      }
    });
    if (rule.mode === 'step') {
      if (rule.threshold === '' || rule.threshold == null || !isFinite(Number(rule.threshold))) { add('block', 'bonus', 'rule-threshold', 'Enter the bonus cutoff', 'How many bonus points does a student need for the letter to move up?'); bonusOk = false; }
      if (!(Number(rule.steps) >= 1) || Math.floor(Number(rule.steps)) !== Number(rule.steps)) { add('block', 'bonus', 'rule-steps', 'Enter how many steps the letter moves up', 'A whole number, usually 1.'); bonusOk = false; }
      const thr = Number(rule.threshold);
      if (rule.threshold !== '' && rule.threshold != null && isFinite(thr) && (rule.op === '>=' ? thr <= 0 : thr < 0)) add('warn', 'bonus', 'rule-low', 'With a bonus cutoff of ' + thr + ', every student moves up',
        'A student with no bonus points at all has ' + (rule.op === '>=' ? 'at least ' : 'more than ') + thr + ', so every letter is raised. Confirm only if that is what you want.', { sig: [rule.op, thr] });
      if (!sc.bonus.items.length) add('warn', 'bonus', 'rule-noitems', 'The bonus rule is on, but nothing earns bonus points', 'Add a bonus source or turn the rule off.', { sig: [rule.mode, rule.op, rule.threshold, rule.steps] });
    } else if (rule.mode === 'points') {
      if (rule.pointsPer === '' || rule.pointsPer == null || !isFinite(Number(rule.pointsPer))) { add('block', 'bonus', 'rule-per', 'Enter how many percentage points one bonus point adds', ''); bonusOk = false; }
      else if (Number(rule.pointsPer) < 0) add('warn', 'bonus', 'rule-perneg', 'One bonus point is set to take percentage points away', 'It is set to ' + Number(rule.pointsPer) + ', so bonus lowers the grade. Confirm that this is intended.', { sig: Number(rule.pointsPer) });
      if (rule.cap !== '' && rule.cap != null && !(Number(rule.cap) >= 0)) { add('block', 'bonus', 'rule-cap', 'The bonus cap must be a number, or left empty for no cap', ''); bonusOk = false; }
    }

    /* ---- custom rules: each one says when it fits a student and what it then does ---- */
    const custom = rule.mode === 'custom';
    const cRules = custom && Array.isArray(rule.rules) ? rule.rules : [];
    const ruleInfo = [], ruleDeps = [];
    // What the names in a rule stand for: every part (a formula part and GRADE depend on the others) and every bonus source.
    const ruleDefs = [(sc.components || []).map(c => c && [c.id, c.type, c.slot, c.cols, c.denom, c.drop, c.formula, c.weight]),
      ((sc.bonus && sc.bonus.items) || []).map(b => b && [b.id, b.key, b.type, b.slot, b.cols, b.valueHeader, b.distinctHeader, b.scale]), sc.rounding];
    const ruleLabel = n => (cRules[n].name || 'Rule ' + (n + 1));
    let customOk = true;
    if (custom) {
      const names = GB.ruleNames(sc);
      GB.ruleNameProblems(sc).forEach((p, k) => { add('block', 'bonus', 'cname:' + k, p.title, p.detail, p.bonus != null ? { bonus: p.bonus } : {}); customOk = false; });
      if (!idsOk) customOk = false;      // the parts' own short names are broken: that question is on the Course grade step
      if (!cRules.length) { add('block', 'bonus', 'crule-none', 'Add at least one rule', 'The bonus is set to custom rules, but there are none yet. Add a rule, or choose another option.'); customOk = false; }
      if (rule.combine !== 'all' && rule.combine !== 'first') { add('block', 'bonus', 'crule-combine', 'Choose what happens when more than one rule fits a student', ''); customOk = false; }
      const idSeen2 = dict();
      cRules.forEach((q, n) => {
        const where = { rule: n }, label = ruleLabel(n);
        const info = ruleInfo[n] = { ok: true, ast: null, vars: [], amount: null, idx: null, steps: null, clauses: [], parts: [] };
        const fail = (key, title, detail) => { add('block', 'bonus', key + ':' + n, title, detail, where); info.ok = false; customOk = false; };
        if (!q || typeof q !== 'object' || !okId(q.id) || idSeen2[q.id]) { fail('crule-id', '"' + label + '" is damaged', 'Remove it and add it again.'); return; }
        idSeen2[q.id] = true;
        if (String(q.when == null ? '' : q.when).trim() === '') fail('crule-when', 'Say when "' + label + '" applies', 'For example: BONUS > 30 and ' + (comps[0] && okId(comps[0].id) ? comps[0].id : 'FINAL') + ' > 0');
        else {
          try {
            const got = GB.checkFormula(q.when, 'bool', names); info.ast = got.ast; info.vars = got.vars;
            // every single test in the rule, to see later whether one of them is the same for the whole class
            (function walk(x) { if (!x) return; if (x.t === 'cmp') info.clauses.push({ node: x, text: GB.formulaText(x), yes: 0, no: 0, bad: false }); walk(x.a); walk(x.b); (x.args || []).forEach(walk); })(got.ast);
          }
          catch (e) { fail('crule-when', 'The "when" of "' + label + '" cannot be used', e.message + '.'); }
        }
        if (q.then === 'up') {
          if (notPlain(q.steps) || !(Number(q.steps) >= 1) || !Number.isInteger(Number(q.steps)) || q.steps === '' || q.steps == null) fail('crule-steps', 'Enter how many steps "' + label + '" moves the letter up', 'A whole number, usually 1.');
          else info.steps = Number(q.steps);
        } else if (q.then === 'points') {
          try {
            const got = GB.checkFormula(q.amount, 'num', names);
            info.amount = got;
            // Every test inside the amount, and every min / max against a fixed number, to see later whether one of them
            // comes out the same for everyone the rule is used for: if(HANDOUTS >= 200, 2, 1), min(HANDOUTS, 2).
            (function walk(x) {
              if (!x) return;
              if (x.t === 'cmp') info.parts.push({ cmp: true, node: x, text: GB.formulaText(x), yes: 0, no: 0, seen: 0 });
              else if (x.t === 'call' && (x.fn === 'min' || x.fn === 'max')) {
                const fixed = (x.args || []).filter(a => !GB.formulaVars(a).length);
                if (fixed.length && fixed.length < x.args.length) info.parts.push({ cmp: false, node: x, text: GB.formulaText(x), fixed, hit: 0, seen: 0, val: null });
              }
              walk(x.a); walk(x.b); (x.args || []).forEach(walk);
            })(got.ast);
            const sc0 = got.scale, typed = String(q.amount).trim();
            // every number written with % that is part of the amount itself (not of a test inside an if)
            const pctLits = [];
            const kOf = dict(); names.forEach(x => { kOf[x.name] = x.kind; });
            (function walk(x) {
              if (!x || x.t === 'cmp') return;
              if (x.t === 'num') { if (x.pct) pctLits.push(typeof x.src === 'string' ? x.src : GB.fmt(x.v * 100, 6) + '%'); return; }
              if (x.t !== 'var' && unitInfo(x, v => kOf[v]).info.kind === 'share') return;      // share arithmetic such as 100% - GRADE
              walk(x.a); walk(x.b); (x.args || []).forEach(walk);
            })(got.ast);
            // A share on its own (FINAL, 90% - GRADE) is at most about one percentage point: the * 100 is missing.
            if (sc0.kind === 'share' && !sc0.scaled) fail('crule-amount', 'What "' + label + '" adds is a share, not a number of percentage points',
              'The amount is in percentage points of the course grade. ' + typed + ' is a share (100% is 1), so it would add about one point at most. Multiply it by 100: (' + typed + ') * 100');
            // A share times a small number (GRADE * 5%, FINAL * 2): possible, and also what a forgotten * 100 looks like.
            else if (sc0.kind === 'share' && isFinite(sc0.hi) && sc0.hi <= 2 + 1e-9 && (info.asked = true)) add('warn', 'bonus', 'crule-small:' + q.id,
              '"' + label + '" can add at most about ' + GB.fmt(sc0.hi, 4) + (sc0.hi < 1 - 1e-9 ? ' of a percentage point' : sc0.hi <= 1 + 1e-9 ? ' percentage point' : ' percentage points'),
              'The amount ' + typed + ' is built from a share (100% is 1), so it stays about that small for every student. If you meant percent of the grade, multiply by 100. Confirm if this small amount is what you mean.', Object.assign({ sig: [typed, ruleDefs] }, where));
            // "2%" is 0.02 of a percentage point: almost certainly meant as 2. The same goes for min(HANDOUTS / 10, 2%),
            // HANDOUTS * 0.1% and HANDOUTS / 10 + 1%. Only share arithmetic that is then multiplied up, such as
            // (90% - GRADE) * 100, uses a % number as it should.
            // BONUS / 100, HANDOUTS * 0.01, min(HANDOUTS / 10, 2) / 100: a bonus point worth a hundredth of a percentage point
            // or less. That is how "1% per bonus point" comes out when it is written as a share.
            else if (!pctLits.length && sc0.kind === 'points' && sc0.g <= 0.01 + 1e-12 && (info.asked = true)) add('warn', 'bonus', 'crule-tiny:' + q.id,
              '"' + label + '" adds ' + GB.fmt(sc0.g, 6) + ' of a percentage point for each point',
              'The amount ' + typed + ' is in percentage points of the course grade: BONUS / 10 adds one point of grade for ten bonus points. Here a hundred points or more are needed for one point of grade. If you meant percent, the amount is about 100 times too small. Confirm if this is what you mean.',
              Object.assign({ sig: [typed, ruleDefs] }, where));
            else if (pctLits.length && sc0.kind !== 'share' && (info.asked = true)) add('warn', 'bonus', 'crule-pct:' + q.id,
              sc0.kind === 'const' && sc0.val != null && got.ast.t !== 'call' ? '"' + label + '" adds ' + typed + ', which is ' + GB.fmt(sc0.val, 6) + ' of a percentage point'
                : '"' + label + '" has ' + pctLits.slice(0, 3).join(', ') + ' in its amount, and a number written with % is a fraction of a percentage point',
              'The amount is already in percentage points: write 2 to add two points to the course grade, not 2%. Here ' + pctLits[0] + ' counts as ' + GB.fmt(Number(pctLits[0].replace('%', '')) / 100, 6) + '. Confirm only if a fraction of a point is what you mean.', Object.assign({ sig: [String(q.amount), ruleDefs] }, where));
          } catch (e) { fail('crule-amount', 'How many percentage points "' + label + '" adds cannot be used', e.message + '.'); }
        } else if (q.then === 'atleast' || q.then === 'atmost') {
          const want = String(q.letter == null ? '' : q.letter).trim();
          const at = scaleOk ? scale.findIndex(x => String(x.letter).trim() === want) : -1;
          if (want === '' || (scaleOk && at < 0)) fail('crule-letter', 'Choose the letter for "' + label + '"', want === '' ? '' : 'It is set to "' + want.slice(0, 12) + '", which is not a letter on the Letter grades step.');
          else info.idx = at;
        } else fail('crule-then', 'Choose what "' + label + '" does', '');
        info.vars.concat(info.amount ? info.amount.vars : []).forEach(v => { if (comps.some(c => c.id === v) && ruleDeps.indexOf(v) < 0) ruleDeps.push(v); });
      });
    }

    /* ---- per student ---- */
    const lowest = scale.length - 1;
    let bumpLowestAffected = 0;
    // per custom rule: who it fits, who it is used for, who could not be decided, and what needs asking
    const ruleStats = cRules.map(() => ({ fits: [], used: [], unknown: 0, atLowest: [], negative: [], big: [], most: 0, error: '', paid: 0, top: 0, adds: dict() }));
    const sumBig = []; let sumMost = 0;          // students whose rules add more than BIG_AMOUNT together, though no rule does alone
    const ruleClash = [];
    let ruleJudged = 0;             // students every rule could be decided for
    const filled = dict();          // part|column -> how many students have a row, and how many of them a score
    const mostCols = dict();        // part -> how many students have a score in any of its columns, and in more than one
    const blanks = dict(), negCells = dict(), overCells = dict(), bonusNeg = dict(), bonusOver = dict(), formulaRange = dict(), partRange = dict(), availMax = dict();
    roster.students.forEach(s => {
      const res = { i: s.i, name: s.name, section: s.section, ids: s.ids, isTest: s.isTest, excluded: !!st.excluded[s.i],
        comps: dict(), percent: null, letterIdx: null, letter: '', bonus: { total: null, items: dict() }, bonusPct: 0,
        finalPercent: null, finalLetterIdx: null, finalLetter: '', bumped: false, lowered: false, qualifies: false, rules: [], near: null, notes: [], soFar: null };
      out.students.push(res);
      if (res.excluded) return;

      /* graded parts */
      const env = dict();
      {
        for (const id of order) {
          const c = comps.find(x => x.id === id), info = compInfo[id];
          const r = res.comps[id] = { value: null, points: null, denom: null, detail: [], dropped: [], note: '' };
          if (c.type === 'formula') {
            try { r.value = GB.evalFormula(info.ast, env); }
            catch (e) {
              r.value = null; r.note = e.message;
              if (!issues.some(x => x.key === 'feval:' + id)) add('block', 'formula', 'feval:' + id, 'The formula "' + (c.name || id) + '" divides by zero for at least one student', 'First seen for ' + s.name + '.');
            }
            if (r.value != null && !isFinite(r.value)) r.value = null;
            if (r.value != null && (r.value < -EPS || r.value > 1 + EPS)) (formulaRange[id] = formulaRange[id] || new Set()).add(s.i);
          } else if (info.absent) {
            r.value = 0; r.points = 0; r.note = 'File not added yet: counted as zero';
          } else if (info.ok) {
            const slot = slotById[c.slot];
            let unreadable = false, noRow = false;
            const items = info.cols.map(col => {
              let v = cell(c.slot, s.i, col.h, col.max);
              let blank = false;
              let none = false;
              if (v !== undefined) { const k = id + '\u0000' + col.h, seen = filled[k] || (filled[k] = { rows: 0, n: 0 }); seen.rows++; if (v !== null) seen.n++; }
              if (v === undefined) { noRow = true; none = true; v = 0; }
              else if (v === null) { v = 0; blank = true; (blanks[id] = blanks[id] || new Set()).add(s.i); }
              else if (isNaN(v)) { unreadable = true; v = null; }
              else if (v < 0) (negCells[id] = negCells[id] || new Set()).add(s.i);
              else if (col.max != null && isFinite(col.max) && v > col.max + EPS) (overCells[id] = overCells[id] || new Set()).add(s.i);
              return { h: col.h, v, max: col.max, blank, none };
            });
            if (!noRow) {
              const have = items.filter(it => !it.blank && !it.none).length;
              const m = mostCols[id] || (mostCols[id] = { any: 0, multi: 0 });
              if (have >= 1) m.any++;
              if (have >= 2) m.multi++;
            }
            r.detail = items;
            if (noRow) r.note = 'No row in "' + slot.label + '": counted as zero';
            if (!unreadable && items.every(it => it.v != null)) {
              let kept = items;
              if (info.drop > 0) {
                const sorted = items.slice().sort((a, b) => a.v / a.max - b.v / b.max);
                r.dropped = sorted.slice(0, info.drop).map(it => it.h);
                kept = items.filter(it => r.dropped.indexOf(it.h) < 0);
              }
              r.points = kept.reduce((a, it) => a + it.v, 0);
              r.denom = info.customDenom != null && info.drop === 0 ? info.customDenom : kept.reduce((a, it) => a + it.max, 0);
              if (info.customDenom != null) {      // the most any one student could have scored in the columns they have a score in
                const avail = items.reduce((a, it) => a + (it.blank || it.none ? 0 : it.max), 0);
                if (!(availMax[id] >= avail)) availMax[id] = avail;
              }
              r.value = r.points / r.denom;
              // A part worth more than all of itself, or less than nothing. Without a typed "Out of" that can only come
              // from a cell above its maximum or below zero, which has its own question. With a typed "Out of" it is
              // asked about on its own, because the typed number may simply be too small.
              const explained = info.customDenom == null && ((overCells[id] && overCells[id].has(s.i)) || (negCells[id] && negCells[id].has(s.i)));
              if ((r.value > 1 + EPS || r.value < -EPS) && !explained) (partRange[id] = partRange[id] || new Map()).set(s.i, r.value);
            }
          }
          env[id] = r.value;
        }
        let pct = 0, known = gradeOk, sw = 0, sp = 0;
        for (const c of comps) {
          const w = Number(c.weight) || 0;
          if (!(w > 0)) continue;
          const v = res.comps[c.id] ? res.comps[c.id].value : null;
          if (v == null) { known = false; continue; }
          pct += w * v; sw += w; sp += w * v;
        }
        if (known) res.percent = pct;
        // What the grade looks like from the parts that exist so far, re-scaled to 100.
        if (idsOk && weightsOk && sw > 0) res.soFar = { percent: sp / sw * 100, weight: sw };
      }

      /* bonus */
      if (bonusOk) {
        let total = 0, known = true;
        sc.bonus.items.forEach(b => {
          let v = 0;
          if (b.type === 'columns') {
            for (const h of b.cols) {
              const a = st.files[b.slot] ? st.files[b.slot].an.byHeader[h] : null;      // no file and "count it as 0": every cell is absent
              const x = cell(b.slot, s.i, h, a ? a.max : null);
              if (x != null && isNaN(x)) { known = false; continue; }
              if (x == null) continue;
              v += x;
              if (x < 0) (bonusNeg[b.id] = bonusNeg[b.id] || new Set()).add(s.i);
              else if (a && a.max != null && x > a.max + EPS) (bonusOver[b.id] = bonusOver[b.id] || new Set()).add(s.i);
            }
          } else if (b.type === 'lookup') {
            const x = cell(b.slot, s.i, b.valueHeader);
            if (x != null && isNaN(x)) known = false;
            else if (x != null) { v = x; if (x < 0) (bonusNeg[b.id] = bonusNeg[b.id] || new Set()).add(s.i); }
          } else {
            const lk = out.links[b.slot], rows = lk ? lk.rowsByStudent.get(s.i) : null;
            if (rows) {
              if (b.distinctHeader) { const c = colIndex(b.slot, b.distinctHeader); v = new Set(rows.map(r => st.files[b.slot].table.body[r][c].trim().toLowerCase())).size; }
              else v = rows.length;
            }
          }
          const worth = v * Number(b.scale);
          res.bonus.items[b.id] = { raw: v, worth };
          total += worth;
        });
        if (known && sc.bonus.items.every(b => out.links[b.slot] || slotById[b.slot].absentPolicy === 'zero')) res.bonus.total = total;
      }

      /* letters */
      if (res.percent != null && scaleOk) {
        res.letterIdx = letterIdx(res.percent);
        res.letter = String(scale[res.letterIdx].letter).trim();
        res.finalPercent = res.percent; res.finalLetterIdx = res.letterIdx;
        const bonusKnown = res.bonus.total != null;
        if (rule.mode === 'step' && bonusOk && bonusKnown) {
          const t = Number(rule.threshold);
          res.qualifies = rule.op === '>=' ? res.bonus.total + EPS >= t : res.bonus.total > t + EPS;
          if (res.qualifies) {
            if (res.letterIdx === lowest && rule.bumpLowest !== true) { if (rule.bumpLowest == null) bumpLowestAffected++; }
            else res.finalLetterIdx = Math.max(0, res.letterIdx - Number(rule.steps));
          }
        } else if (rule.mode === 'points' && bonusOk && bonusKnown) {
          let extra = res.bonus.total * Number(rule.pointsPer);
          if (rule.cap !== '' && rule.cap != null) extra = Math.min(extra, Number(rule.cap));
          res.bonusPct = extra;
          res.finalPercent = res.percent + extra;
          res.finalLetterIdx = letterIdx(res.finalPercent);
        } else if (custom && bonusOk && customOk) {
          const env2 = GB.studentEnv(sc, res, false);
          const count = !s.isTest;                 // the test student never decides whether a rule "fits everyone"
          let unknown = false;
          const used = [];
          const run = (n, ast) => {                // a value, or null when it cannot be worked out for this student
            try { const v = GB.evalFormula(ast, env2); return typeof v === 'number' && !isFinite(v) ? null : v; }
            catch (e) { if (!ruleStats[n].error) ruleStats[n].error = e.message + ' (first seen for ' + s.name + ')'; return null; }
          };
          cRules.forEach((q, n) => {
            const info = ruleInfo[n];
            if (count) info.clauses.forEach(c => { let v = null; try { v = GB.evalFormula(c.node, env2); } catch (e) { c.bad = true; } if (v === true) c.yes++; else if (v === false) c.no++; });
            const fits = info.vars.some(v => env2[v] == null) ? null : run(n, info.ast);
            if (fits == null) { unknown = true; ruleStats[n].unknown++; return; }
            if (!fits) return;
            if (count) ruleStats[n].fits.push(s.i);
            if (rule.combine === 'first' && used.length) return;
            used.push(n);
          });
          let extra = 0, oneBig = false;
          if (!unknown) used.forEach(n => {
            if (cRules[n].then !== 'points') return;
            const a = ruleInfo[n].amount.vars.some(v => env2[v] == null) ? null : run(n, ruleInfo[n].amount.ast);
            if (a == null) { unknown = true; ruleStats[n].unknown++; return; }
            extra += a;
            if (a < -EPS && count) ruleStats[n].negative.push(s.i);
            if (a > BIG_AMOUNT + EPS) oneBig = true;
            if (count) {
              ruleStats[n].paid++; ruleStats[n].top = Math.max(ruleStats[n].top, a); ruleStats[n].adds[s.i] = a;
              // Count each test and each min / max only for the students whose amount actually goes through it: the walk
              // takes the same branch of an if, and stops at the same and / or, as the calculation did. This only feeds
              // the "same for everyone" question, so nothing here can change a grade.
              const parts = ruleInfo[n].parts;
              if (parts.length) try {
                (function walk(x) {
                  if (!x) return;
                  const c = parts.find(k => k.node === x);
                  if (c) {
                    const v = GB.evalFormula(x, env2);
                    if (c.cmp) { if (v === true || v === false) { c.seen++; if (v) c.yes++; else c.no++; } }
                    else if (typeof v === 'number') {
                      c.seen++;
                      if (c.fixed.some(k => { const kv = GB.evalFormula(k, env2); return typeof kv === 'number' && Math.abs(kv - v) <= 1e-9 * Math.max(1, Math.abs(kv)); })) { c.hit++; c.val = v; }
                    }
                  }
                  if (x.t === 'call' && x.fn === 'if' && x.args && x.args.length === 3) {
                    walk(x.args[0]);
                    const t = GB.evalFormula(x.args[0], env2);
                    if (t === true || t === false) walk(t ? x.args[1] : x.args[2]);
                  } else if (x.t === 'and' || x.t === 'or') {
                    walk(x.a);
                    const l = GB.evalFormula(x.a, env2);
                    if ((l === true || l === false) && l !== (x.t === 'or')) walk(x.b);
                  } else { walk(x.a); walk(x.b); (x.args || []).forEach(walk); }
                })(ruleInfo[n].amount.ast);
              } catch (e) { /* the amount itself was worked out; a part that cannot be counted is only not asked about */ }
            }
            if (a > BIG_AMOUNT + EPS && count) { ruleStats[n].big.push(s.i); ruleStats[n].most = Math.max(ruleStats[n].most, a); }
          });
          if (!unknown && count && !oneBig && extra > BIG_AMOUNT + EPS) { sumBig.push(s.i); sumMost = Math.max(sumMost, extra); }
          if (unknown) { res.finalLetterIdx = null; res.finalPercent = null; }
          else {
            if (count) ruleJudged++;
            res.bonusPct = extra;
            res.finalPercent = res.percent + extra;
            // Fixed order, whatever order the rules are listed in: percentage points first, then steps up,
            // then "at least", and "at most" last, so a cap always holds.
            // Whether a student "has the lowest letter" is decided once, from the letter after the points and before
            // any step, so two rules that answer the lowest-letter question differently do not depend on their order.
            const base = letterIdx(res.finalPercent);
            let at = base, floor = null, cap = null;
            used.forEach(n => {
              const q = cRules[n];
              if (count) ruleStats[n].used.push(s.i);
              if (q.then === 'up') {
                if (base === lowest && q.lowest !== true) { if (q.lowest == null && count) ruleStats[n].atLowest.push(s.i); }
                else at = Math.max(0, at - ruleInfo[n].steps);
              } else if (q.then === 'atleast') floor = floor == null ? ruleInfo[n].idx : Math.min(floor, ruleInfo[n].idx);
              else if (q.then === 'atmost') cap = cap == null ? ruleInfo[n].idx : Math.max(cap, ruleInfo[n].idx);
            });
            if (floor != null && at > floor) at = floor;
            if (cap != null && at < cap) at = cap;
            if (floor != null && cap != null && floor < cap && count) ruleClash.push(s.i);
            res.finalLetterIdx = at;
            res.qualifies = used.length > 0;
            res.rules = used.map(n => cRules[n].id);
          }
        }
        if (rule.mode !== 'none' && !(bonusOk && (custom ? customOk : bonusKnown))) { res.finalLetterIdx = null; res.finalPercent = null; }
        if (res.finalLetterIdx != null) {
          res.finalLetter = String(scale[res.finalLetterIdx].letter).trim();
          res.bumped = res.finalLetterIdx < res.letterIdx;
          res.lowered = res.finalLetterIdx > res.letterIdx;
          const margin = Number(sc.nearMargin);
          if (margin > 0 && res.finalLetterIdx > 0 && res.finalLetterIdx === res.letterIdx) {
            const gap = Number(scale[res.letterIdx - 1].min) - roundPct(res.finalPercent);
            if (gap > EPS && gap <= margin + EPS) res.near = { letter: scale[res.letterIdx - 1].letter, gap };
          }
        }
      }
    });

    /* ---- issues that depend on the data ---- */
    Object.keys(badCells).forEach(k => {
      const [slotId, header] = k.split('\u0000');
      const list = Array.from(badCells[k].values());
      const key = 'bad:' + slotId + ':' + header;
      // The answer "count those cells as zero" is about these cells and no others.
      const sig = hashText(JSON.stringify(list.map(x => [x.row, String(x.value)])));
      const acked = badAck(key) && sc.acks[key] === sig;
      if (badAck(key) && !acked) out.staleBad.push(key);
      const isPct = GB.pct(list[0].value) != null;
      issues.push({ level: acked ? 'info' : 'block', step: 'files', key, sig, slot: slotId, header, ackable: !acked,
        title: list.length + ' cell(s) in "' + header + '" are not numbers' + (acked ? ' and are counted as zero' : ''),
        detail: 'In "' + slotById[slotId].label + '", for example row ' + list[0].row + ' contains "' + String(list[0].value).slice(0, 60) + '". ' +
          (isPct ? 'A percentage can only be read when the page knows what the column is out of, and nothing says so here. Give the column a maximum, fix the file, or count those cells as zero.'
            : 'Cell contents are never run as formulas. Fix the file, or count those cells as zero.') });
    });
    Object.keys(pctCells).forEach(k => {
      const [slotId, header] = k.split('\u0000');
      const n = pctCells[k].size, first = pctCells[k].entries().next().value, p = first[1];
      const shown = p.text.slice(0, 20);
      add('warn', 'files', 'pct:' + slotId + ':' + n + ':' + header,
        n + ' cell(s) in "' + header + '" are written as percentages',
        'In "' + slotById[slotId].label + '", for example row ' + st.files[slotId].table.rowNos[first[0]] + ' contains "' + shown + '". ' +
        'Each one is counted as that share of what the column is out of: "' + shown + '" of ' + GB.fmt(p.of, 4) + ' is ' + GB.fmt(p.as, 4) + ' points. Confirm if that is what the cells mean, or fix the file.',
        { slot: slotId, header, sig: Array.from(pctCells[k].entries()).map(x => [x[0], x[1].text, x[1].of]) });
    });
    const compAt = id => comps.findIndex(x => x.id === id);
    const colsOf = id => (compInfo[id] ? compInfo[id].cols : []);
    comps.forEach((c, n) => {
      if (c.type !== 'columns' || !compInfo[c.id] || !compInfo[c.id].ok) return;
      const empty = compInfo[c.id].cols.map(col => col.h).filter(h => { const x = filled[c.id + '\u0000' + h]; return x && x.rows > 0 && x.n === 0; });
      if (empty.length) add('warn', 'formula', 'allblank:' + c.id, 'Nobody has a score in ' + empty.slice(0, 3).map(h => '"' + h + '"').join(', ') + (empty.length > 3 ? ' and ' + (empty.length - 3) + ' more' : ''),
        'A blank counts as 0, so every student gets 0 for it in "' + (c.name || c.id) + '". If it has not been graded yet, wait for the scores or take the column out of this part. Confirm only if everyone should get 0.',
        { comp: n, sig: [c.slot, empty] });
      const info = compInfo[c.id], seen = info.cols.map(col => filled[c.id + '\u0000' + col.h]).filter(Boolean);
      // Several columns, and (almost) no student has a score in more than one of them: versions of one exam. With no
      // "Out of", each student is graded out of all the versions together, which halves (or thirds) every score.
      // One or two students with a score in two versions (a submission to the wrong one) do not change the picture.
      const mc = mostCols[c.id] || { any: 0, multi: 0 };
      if (info.customDenom == null && info.drop === 0 && seen.filter(x => x.n > 0).length >= 2 && mc.any >= 2 && mc.multi <= Math.max(mc.any >= 10 ? 1 : 0, Math.floor(0.05 * mc.any))) {
        add('warn', 'formula', 'versions:' + c.id, (mc.multi ? 'Only ' + mc.multi + ' of ' + mc.any + ' students have' : 'No student has') + ' a score in more than one column of "' + (c.name || c.id) + '"',
          'That is what versions of one exam look like. As set up, each student is graded out of ' + GB.fmt(info.cols.reduce((a, col) => a + col.max, 0), 4) + ', the columns added together. ' +
          'If each student sat one version, type what one version is out of in "Out of". Confirm only if these really are separate assignments that each student did one of.', { comp: n, sig: [c.slot, info.cols] });
      }
      const few = info.cols.map(col => col.h).filter(h => { const x = filled[c.id + '\u0000' + h]; return x && x.rows >= 20 && x.n > 0 && x.n < 0.1 * x.rows; });
      if (few.length) {
        const x = filled[c.id + '\u0000' + few[0]];
        add('warn', 'formula', 'fewscores:' + c.id, 'Only ' + x.n + ' of ' + x.rows + ' students have a score in "' + few[0] + '"' + (few.length > 1 ? ' (and ' + (few.length - 1) + ' more column(s) are like that)' : ''),
          'Everyone else is blank there, and a blank counts as 0. If grading is not finished, wait for the scores. Confirm only if the others should get 0.', { comp: n, sig: [c.slot, few.map(h => [h, filled[c.id + '\u0000' + h].n])] });
      }
    });
    comps.forEach((c, n) => {
      const info = compInfo[c.id];
      if (!info || !info.ok || c.type !== 'columns' || info.customDenom == null || !(c.id in availMax)) return;
      if (info.cols.some(col => !(col.max != null && isFinite(col.max) && col.max > 0))) return;      // nothing known to compare the typed total with
      const total = info.cols.reduce((a, col) => a + col.max, 0), d = info.customDenom, most = availMax[c.id];
      // Fine: the typed total is what the columns add up to. Also fine: no student has scores worth more than it and
      // someone has scores worth exactly it (two versions of an exam in two columns, each student sitting one).
      if (Math.abs(d - total) < 1e-9 || Math.abs(d - most) < 1e-9) return;
      add('warn', 'formula', 'denomdiff:' + c.id, '"' + (c.name || c.id) + '" is out of ' + d + ', but its columns add up to ' + GB.fmt(total, 4),
        'The most any one student could have scored in the columns they have a score in is ' + GB.fmt(most, 4) + '. If "Out of" was typed for an earlier file, clear it to use what the columns add up to. Confirm only if ' + d + ' is right.',
        { comp: n, sig: [d, info.cols, most] });
    });
    Object.keys(partRange).forEach(id => {
      const n = compAt(id), c = comps[n], m = partRange[id];
      const first = m.entries().next().value;
      add('warn', 'formula', 'crange:' + id + ':' + m.size, m.size + ' student(s) get below 0% or above 100% for "' + (c.name || id) + '"',
        'For example ' + roster.students[first[0]].name + ' gets ' + GB.fmt(first[1] * 100, 2) + '%. Check the "Out of" value and the maximum of each column. Confirm only if that is intended.',
        { comp: n, students: Array.from(m.keys()), sig: [Array.from(m.entries()), colsOf(id), c.denom] });
    });
    Object.keys(formulaRange).forEach(id => {
      const n = compAt(id), c = comps[n];
      add('warn', 'formula', 'frange:' + id + ':' + formulaRange[id].size, formulaRange[id].size + ' student(s) get a result below 0% or above 100% from the formula "' + (c.name || id) + '"',
        'A formula such as A + B adds two full parts together. If you meant an average, use avg(A, B). Confirm if a result outside 0 to 100% is intended.', { comp: n, students: Array.from(formulaRange[id]), sig: [Array.from(formulaRange[id]), c.formula] });
    });
    Object.keys(negCells).forEach(id => {
      const n = compAt(id), c = comps[n];
      add('warn', 'formula', 'neg:' + id + ':' + negCells[id].size, negCells[id].size + ' student(s) have a negative score in "' + (c.name || id) + '"',
        'A negative score lowers the grade. Confirm that it is intended, or fix the file.', { comp: n, students: Array.from(negCells[id]), sig: [Array.from(negCells[id]), c.slot, colsOf(id)] });
    });
    Object.keys(overCells).forEach(id => {
      const n = compAt(id), c = comps[n];
      add('warn', 'formula', 'overcell:' + id + ':' + overCells[id].size, overCells[id].size + ' student(s) have a score above the maximum in "' + (c.name || id) + '"',
        'A score is higher than what its column is out of. Confirm that this is extra credit, or fix the file.', { comp: n, students: Array.from(overCells[id]), sig: [Array.from(overCells[id]), c.slot, colsOf(id)] });
    });
    sc.bonus.items.forEach((b, n) => {
      if (bonusNeg[b.id]) add('warn', 'bonus', 'bneg:' + b.id + ':' + bonusNeg[b.id].size, bonusNeg[b.id].size + ' student(s) have negative bonus points in "' + (b.name || b.id) + '"',
        'Negative bonus takes points away. Confirm that it is intended, or fix the file.', { bonus: n, students: Array.from(bonusNeg[b.id]), sig: [Array.from(bonusNeg[b.id]), b.slot, b.type, b.cols, b.valueHeader] });
      if (bonusOver[b.id]) add('warn', 'bonus', 'bover:' + b.id + ':' + bonusOver[b.id].size, bonusOver[b.id].size + ' student(s) have more bonus than a column allows in "' + (b.name || b.id) + '"',
        'A value is higher than what its column is out of. Confirm that it is intended, or fix the file.', { bonus: n, students: Array.from(bonusOver[b.id]), sig: [Array.from(bonusOver[b.id]), b.slot, b.type, b.cols, b.valueHeader] });
    });
    const odd = roster.students.filter(x => x.formulaLike && !st.excluded[x.i]);
    if (odd.length) add('warn', 'roster', 'formula-text:' + odd.length, odd.length + ' student(s) have a name, ID or section that starts with =, +, - or @',
      'This page treats it as plain text and never runs it. A spreadsheet program could read it as a formula, so the results file writes those cells with a leading apostrophe. The Canvas file keeps them exactly as Canvas wrote them. Confirm to continue.',
      { students: odd.map(x => x.i), sig: odd.map(x => x.i) });
    if (bumpLowestAffected) add('block', 'bonus', 'bump-lowest', bumpLowestAffected + ' student(s) have the lowest letter (' + scale[lowest].letter + ') and enough bonus to move up',
      'Should the bonus lift a ' + scale[lowest].letter + ' to ' + scale[Math.max(0, lowest - (Number(rule.steps) || 1))].letter + '? Answer yes or no.', { question: 'bump-lowest' });
    /* ---- custom rules: what the class as a whole says about each one ---- */
    out.ruleStats = ruleStats.map(x => ({ fits: x.fits.length, used: x.used.length, unknown: x.unknown }));
    out.ruleWho = ruleStats.map(x => x.fits.slice());        // who each rule fits, for the page's "Show who"
    out.ruleAdds = ruleStats.map(x => x.adds);               // student index -> percentage points a rule added
    if (custom && bonusOk && customOk) {
      const judgeable = active.filter(s => !s.isTest).length;
      const all = judgeable > 0 && ruleJudged === judgeable;        // every student's rules could be decided
      cRules.forEach((q, n) => {
        const x = ruleStats[n], where = { rule: n }, label = ruleLabel(n);
        const defs = ruleDefs;
        const what = [q.when, q.then, q.steps, q.amount, q.letter, rule.combine, defs];
        if (x.error) add('block', 'bonus', 'crule-eval:' + n, '"' + label + '" cannot be worked out for at least one student', x.error + '.', where);
        if (x.atLowest.length) add('block', 'bonus', 'crule-lowest:' + n, x.atLowest.length + ' student(s) have the lowest letter (' + scale[lowest].letter + ') and fit "' + label + '"',
          'Should this rule lift a ' + scale[lowest].letter + ' to ' + scale[Math.max(0, lowest - ruleInfo[n].steps)].letter + '? Answer yes or no.', Object.assign({ question: 'crule-lowest', students: x.atLowest }, where));
        if (x.negative.length) add('warn', 'bonus', 'crule-neg:' + q.id, '"' + label + '" takes percentage points away from ' + x.negative.length + ' student(s)',
          'The amount comes out below zero for them, so their course grade goes down. Confirm that this is intended.', Object.assign({ students: x.negative, sig: [what, x.negative] }, where));
        if (x.big.length) add('warn', 'bonus', 'crule-big:' + q.id, '"' + label + '" adds more than ' + BIG_AMOUNT + ' percentage points for ' + x.big.length + ' student(s)',
          'The most it adds is ' + GB.fmt(x.most, 2) + ' percentage points of the course grade. The amount is in percentage points, not bonus points, so an amount such as BONUS adds one whole point of grade per bonus point. Confirm that this is intended.',
          Object.assign({ students: x.big, sig: [what, x.big, GB.fmt(x.most, 6)] }, where));
        // An amount that is a fraction of a point for everyone it is used for: 0.02, BONUS / 100, HANDOUTS / 1000. The amount
        // is in percentage points, so this is what "2%" or "1% per bonus point" looks like when written as a share.
        const tiny = q.then === 'points' && ruleInfo[n].ok && !ruleInfo[n].asked && !x.error && x.paid && !x.negative.length && x.top < TINY_AMOUNT - EPS;
        if (tiny)
          add('warn', 'bonus', 'crule-tiny:' + q.id, x.top <= EPS ? '"' + label + '" adds nothing to any student' : '"' + label + '" adds at most ' + GB.fmt(x.top, 4) + ' of a percentage point to any student',
            'The amount ' + String(q.amount).trim() + ' is in percentage points of the course grade: 2 adds two points, and 0.02 or BONUS / 100 adds a small fraction of one point. ' +
            (x.top <= EPS ? 'For the ' + x.paid + ' student(s) this rule is used for it comes out as 0. ' : 'If you meant percent, the amount is about 100 times too small. ') + 'Confirm if this is what you mean.',
            Object.assign({ sig: [what, GB.fmt(x.top, 6), x.paid] }, where));
        // A test inside the amount, or a min / max against a fixed number, that comes out the same for every student the
        // rule is used for: everyone gets the same branch. A typo in a tier looks exactly like this.
        // A cap that all but a few reach is asked about too: min(HANDOUTS, 2) where HANDOUTS / 10 was meant gives nearly
        // everyone the 2, and one student with a single handout must not hide that.
        const stuck = c => c.seen > 1 && (c.cmp ? c.yes === c.seen || c.no === c.seen : c.hit === c.seen || (c.seen >= 10 && c.hit >= 0.9 * c.seen));
        const same = q.then === 'points' && ruleInfo[n].ok && !ruleInfo[n].asked && !x.error && !tiny && x.paid > 1 ? ruleInfo[n].parts.filter(stuck) : [];
        const said = c => (c.cmp || c.hit === c.seen ? 'all ' + c.seen : c.hit + ' of the ' + c.seen) + ' students ' + (c.seen === x.paid ? 'the rule is used for' : 'whose amount goes through it');
        if (same.length) add('warn', 'bonus', 'crule-same:' + q.id, 'Part of what "' + label + '" adds is the same for ' + (same.some(c => c.cmp || c.hit === c.seen) ? 'every student' : 'nearly every student'),
          same.map(c => '"' + c.text + '" ' + (c.cmp ? 'is ' + (c.yes === c.seen ? 'true' : 'false') : 'comes out as ' + GB.fmt(c.val, 4)) + ' for ' + said(c)).join('; ') +
          '. So that part of the amount ' + String(q.amount).trim() + ' makes ' + (same.every(c => c.cmp || c.hit === c.seen) ? 'no' : 'little or no') + ' difference between them. That can be right in this class, and it is also what a wrong number looks like (200 where 20 was meant, HANDOUTS where HANDOUTS / 10 was meant). Confirm that the amount is written as you mean it.',
          Object.assign({ sig: [what, x.paid, same.map(c => [c.text, c.seen, c.cmp ? c.yes === c.seen : [c.hit, GB.fmt(c.val, 6)]])] }, where));
        if (!all) return;
        if (x.fits.length === judgeable) add('warn', 'bonus', 'crule-all:' + q.id, '"' + label + '" fits every student',
          'All ' + judgeable + ' students meet "' + String(q.when).trim() + '". Confirm only if the rule is meant for everyone.', Object.assign({ sig: [what, judgeable] }, where));
        else if (!x.fits.length) add('warn', 'bonus', 'crule-nobody:' + q.id, '"' + label + '" fits no student',
          'Nobody meets "' + String(q.when).trim() + '". That can be right, and it can also be a typo in a number or a name. Confirm that the rule is written as you mean it.', Object.assign({ sig: [what, judgeable] }, where));
        else if (!x.used.length) add('warn', 'bonus', 'crule-shadow:' + q.id, '"' + label + '" never takes effect',
          'It fits ' + x.fits.length + ' student(s), but each of them already fits a rule above it, and only the first rule that fits counts. Move it up, or confirm.', Object.assign({ students: x.fits, sig: [what, x.fits] }, where));
        // One test inside the rule that comes out the same for everyone. A wrong scale (65 for 65%, in any shape) looks exactly like this.
        const fixed = ruleInfo[n].clauses.length > 1 && judgeable > 1 ? ruleInfo[n].clauses.filter(c => !c.bad && (c.yes === judgeable || c.no === judgeable)) : [];
        if (fixed.length && x.fits.length && x.fits.length !== judgeable) add('warn', 'bonus', 'crule-part:' + q.id, 'Part of "' + label + '" is the same for every student',
          fixed.map(c => '"' + c.text + '" is ' + (c.yes === judgeable ? 'true' : 'false') + ' for all ' + judgeable + ' students').join('; ') +
          '. A part that is the same for everyone changes nothing in this class. That is normal for a safety check such as FINAL > 0, and it is also what a wrong number looks like (65 where 65% was meant). Confirm that the rule is written as you mean it.',
          Object.assign({ sig: [what, judgeable, fixed.map(c => [c.text, c.yes === judgeable])] }, where));
      });
      if (sumBig.length) add('warn', 'bonus', 'crule-sum', 'Together the rules add more than ' + BIG_AMOUNT + ' percentage points for ' + sumBig.length + ' student(s)',
        'No rule adds that much on its own, but every rule that fits a student counts, and the most one student gets is ' + GB.fmt(sumMost, 2) + ' percentage points. If the rules are tiers and only one should count, choose "only the first one counts" above the rules. Confirm if adding them up is intended.',
        { students: sumBig, sig: [cRules.map(q => [q.when, q.then, q.amount]), rule.combine, sumBig, GB.fmt(sumMost, 6)] });
      if (ruleClash.length) add('warn', 'bonus', 'crule-clash', ruleClash.length + ' student(s) fit an "at least" rule and an "at most" rule that disagree',
        'The "at most" rule wins, so their letter is capped. Confirm that this is what you want.', { students: ruleClash, sig: [ruleClash, cRules.map(q => [q.when, q.then, q.letter])] });
    }
    const tests = active.filter(s => s.isTest);
    if (tests.length) add('warn', 'roster', 'test-student', 'The Canvas "Test Student" is on the class list', 'It is normally left out. Leave it out on the Review step, or confirm to keep it.', { students: tests.map(s => s.i) });

    /* ---- export mapping ---- */
    const ex = sc.export.filter(e => e.kind && e.kind !== 'none');
    if (!ex.length) add('block', 'export', 'noexport', 'Choose what goes into which Canvas column', 'Nothing is mapped yet.');
    if (!validDecimals(sc.exportDecimals)) add('block', 'export', 'edec', 'Decimal places in the file must be a whole number from 0 to 6', 'It is set to "' + String(sc.exportDecimals == null ? '' : sc.exportDecimals).slice(0, 12) + '".');
    const tseen = dict();
    sc.export.forEach((e, n) => {
      if (!e.kind || e.kind === 'none') return;
      const label = e.name || 'Column ' + (n + 1);
      if (!String(e.name || '').trim()) add('block', 'export', 'ename:' + n, 'An upload column has no name', '', { exp: n });
      const key = String(e.name || '').trim().toLowerCase();
      if (key && tseen[key]) add('block', 'export', 'edup:' + n, 'Two upload columns are both called "' + label + '"', '', { exp: n });
      tseen[key] = true;
      if (e.isNew && key) {
        // Canvas matches columns by name and by the ID in brackets. A "new" column with the name of an existing one
        // would be read by Canvas as that existing assignment.
        const base = h => { const m = /^(.*\S)\s*\((\d+)\)$/.exec(h); return (m ? m[1] : h).trim().toLowerCase(); };
        const clash = (st.rosterTable ? st.rosterTable.headers : roster.assignments.map(a => a.header)).find(h => h.trim().toLowerCase() === key || base(h) === key || base(h) === base(key));
        if (clash) add('block', 'export', 'eclash:' + n, 'The new column "' + label + '" has the name of a column already in Canvas', 'Canvas would put these values into "' + clash + '". Map that column instead, or give the new column a different name.', { exp: n });
      }
      if (!e.isNew && (e.c == null || e.c < 0)) add('block', 'export', 'elost:' + n, 'The Canvas column "' + label + '" is not in this Canvas export', 'It was in the setup you loaded. Pick the column again or remove it.', { exp: n });
      const usable = kind => ex.some(x => x.kind === kind && String(x.name || '').trim() && (x.isNew || (x.c != null && x.c >= 0)));
      if (e.kind === 'letter' && rule.mode !== 'none' && !usable('finalLetter')) add('warn', 'export', 'ebefore:' + key, '"' + label + '" gets the letter before bonus, and no column gets the final letter',
        'The bonus rule can change letters, so Canvas would only ever see the letter without bonus. Set a column to "Final letter (with bonus)", or confirm that the letter before bonus is what you want to send.', { exp: n, sig: [key, e.kind, rule.mode] });
      if (e.kind === 'percent' && GB.bonusAddsPercent(rule) && !usable('finalPercent')) add('warn', 'export', 'ebefore:' + key, '"' + label + '" gets the grade before bonus, and no column gets the grade with bonus',
        'The bonus rule adds to the percentage, so Canvas would only ever see the grade without bonus. Set a column to "Course grade % with bonus", or confirm that the grade before bonus is what you want to send.', { exp: n, sig: [key, e.kind, rule.mode] });
      if (e.kind === 'bonus' && !sc.bonus.items.length) add('warn', 'export', 'ebonusnone:' + key, '"' + label + '" gets the bonus total, but nothing earns bonus points', 'Every student would get 0. Add a bonus source, or confirm.', { exp: n, sig: [key] });
      if (e.kind === 'finalPercent' && !GB.bonusAddsPercent(rule)) add('block', 'export', 'ekind:' + n, '"' + label + '" is set to the grade with bonus added, but the bonus rule no longer adds to the grade',
        'It would be filled with the grade without bonus. Pick what goes in this column again, or set it to "Leave unchanged".', { exp: n });
      if (e.kind === 'finalLetter' && rule.mode === 'none') add('block', 'export', 'ekind:' + n, '"' + label + '" is set to the letter with bonus, but the bonus rule is switched off',
        'It would be filled with the letter without bonus. Pick what goes in this column again, or set it to "Leave unchanged".', { exp: n });
      if (e.kind === 'component' && !comps.some(c => c.id === e.comp)) add('block', 'export', 'ecomp:' + n, '"' + label + '" is set to a part that no longer exists', 'Pick what to put in this column again.', { exp: n });
      if (e.kind === 'component' || e.kind === 'percent' || e.kind === 'finalPercent') {
        if (e.outOf === '' || e.outOf == null || !(Number(e.outOf) > 0)) add('block', 'export', 'eout:' + n, 'How many points is "' + label + '" out of in Canvas?', 'The value is scaled to that many points.', { exp: n });
        else if (!e.isNew && e.canvasPoints == null) add('warn', 'export', 'epoints:' + key, 'Canvas does not say how many points "' + label + '" is out of',
          'Its Points Possible cell is empty or not a number, so the page cannot check the scaling. The values are scaled to ' + e.outOf + ' points. Confirm that this is what the column is out of in Canvas.', { exp: n, sig: [key, e.kind, e.comp || '', Number(e.outOf)] });
        else if (e.canvasPoints != null && Math.abs(Number(e.outOf) - e.canvasPoints) > 1e-9) add('warn', 'export', 'eoutdiff:' + key, '"' + label + '" is scaled to ' + e.outOf + ' points, but Canvas says it is out of ' + e.canvasPoints, 'Confirm that the difference is intended.', { exp: n, sig: [key, e.kind, e.comp || '', Number(e.outOf), e.canvasPoints] });
      }
      if (e.kind === 'letter' || e.kind === 'finalLetter') add('warn', 'export', 'eletter:' + key, '"' + label + '" will receive letters',
        e.isNew ? 'Canvas creates a new column as an ordinary points column, and a points column does not take letters. Create the column in Canvas first, set its "Display Grade as" to Letter Grade, export the gradebook again and map that column. Confirm only if you are sure your Canvas accepts letters in a new column.'
          : 'Canvas only accepts letters in a column whose "Display Grade as" is Letter Grade, and only letters from that column\'s grading scheme. Confirm that this column is set up that way.', { exp: n });
    });

    /* ---- which upload columns are ready on their own ---- */
    const closure = id => { const seen = []; const walk = x => { if (seen.indexOf(x) >= 0 || !compInfo[x]) return; seen.push(x); compInfo[x].deps.forEach(walk); }; walk(id); return seen; };
    const weightedIds = comps.filter(c => Number(c.weight) > 0).map(c => c.id);
    out.columns = sc.export.map((e, n) => {
      if (!e.kind || e.kind === 'none') return null;
      const letters = e.kind === 'letter' || e.kind === 'finalLetter';
      const usesBonus = e.kind === 'finalLetter' || e.kind === 'finalPercent' || e.kind === 'bonus';
      const whole = e.kind !== 'component' && e.kind !== 'bonus';
      const ids = [];
      if (idsOk) (e.kind === 'component' ? [e.comp] : whole ? weightedIds.concat(e.kind === 'finalLetter' || e.kind === 'finalPercent' ? ruleDeps : []) : []).forEach(id => closure(id).forEach(x => { if (ids.indexOf(x) < 0) ids.push(x); }));
      const idxs = ids.map(id => comps.findIndex(c => c.id === id));
      const slots = dict();
      ids.forEach(id => { const c = comps.find(x => x.id === id); if (c && c.type === 'columns' && c.slot) slots[c.slot] = true; });
      if (usesBonus) sc.bonus.items.forEach(b => { if (b.slot) slots[b.slot] = true; });
      const waiting = issues.filter(i => i.level !== 'info' && (
        i.step === 'roster' || i.exp === n || (i.key === 'edec' && !letters) || (i.comp != null && idxs.indexOf(i.comp) >= 0) || (i.slot && slots[i.slot]) ||
        ((letters || e.kind === 'percent' || e.kind === 'finalPercent') && i.step === 'scale') || (usesBonus && i.step === 'bonus') ||
        (i.step === 'formula' && i.comp == null && (whole || !idsOk)))).map(i => i.title);
      const missing = active.filter(x => exportValue(e, out.students[x.i], sc) == null).length;
      const notDone = Object.keys(slots).filter(id => pendingSlots[id]).map(id => slotById[id].label);
      const pending = !waiting.length && missing > 0 && notDone.length > 0;      // held up only by something marked as not done yet
      if (pending) waiting.push('"' + notDone.join('", "') + '" is not done yet');
      else if (!waiting.length && missing) waiting.push(missing === active.length ? 'It cannot be worked out yet' : missing + ' student(s) have no value yet');
      return { ready: waiting.length === 0 && active.length > 0, waiting, pending };
    });
    out.readyColumns = out.columns.map((c, n) => (c && c.ready ? n : -1)).filter(n => n >= 0);

    /* ---- summary ---- */
    const graded = out.students.filter(r => !r.excluded && !r.isTest);
    const unresolved = out.students.filter(r => !r.excluded && (r.percent == null || r.finalLetterIdx == null));
    out.unresolved = unresolved.map(r => r.i);
    out.letterCounts = scale.map((row, i) => ({
      letter: row.letter, min: Number(row.min),
      before: graded.filter(r => r.letterIdx === i).length, after: graded.filter(r => r.finalLetterIdx === i).length
    }));
    out.stats = {
      percent: GB.stats(graded.map(r => r.percent)), finalPercent: GB.stats(graded.map(r => r.finalPercent)),
      bonus: GB.stats(graded.map(r => r.bonus.total)),
      soFar: GB.stats(graded.map(r => (r.soFar ? r.soFar.percent : null))),
      soFarWeight: graded.reduce((a, r) => Math.max(a, r.soFar ? r.soFar.weight : 0), 0), totalWeight: wsum,
      comps: comps.reduce((o, c) => { o[c.id] = GB.stats(graded.map(r => (r.comps[c.id] ? r.comps[c.id].value : null))); return o; }, dict()),
      graded: graded.length, excluded: out.students.filter(r => r.excluded).length,
      bumped: graded.filter(r => r.bumped).length, lowered: graded.filter(r => r.lowered).length, qualifies: graded.filter(r => r.qualifies).length,
      near: graded.filter(r => r.near).length
    };
    const near = graded.filter(r => r.near);
    if (near.length) add('info', 'review', 'near', near.length + ' student(s) are within ' + sc.nearMargin + ' points below a cutoff', 'They are marked in the table so you can look at them before uploading.', { students: near.map(r => r.i) });
    Object.keys(blanks).forEach(id => {
      const c = comps.find(x => x.id === id);
      add('info', 'review', 'blank:' + id, blanks[id].size + ' student(s) have at least one blank score in "' + (c.name || id) + '"', 'A blank means nothing was submitted, and counts as zero.', { students: Array.from(blanks[id]) });
    });
    out.blocking = issues.filter(i => i.level === 'block').length;
    out.toConfirm = issues.filter(i => i.level === 'warn').length;
    out.ready = out.blocking === 0 && out.toConfirm === 0 && unresolved.length === 0;
    out.notDone = Object.keys(pendingSlots).map(id => slotById[id].label);
    // Everything that can be finished is finished; what is left is only waiting for something marked as not done yet.
    out.readyExceptNotDone = !out.ready && out.blocking === 0 && out.toConfirm === 0 && out.notDone.length > 0 && out.readyColumns.length > 0 &&
      out.columns.every(c => !c || c.ready || c.pending);
    return out;
  }

  /* ================= output files ================= */

  const validDecimals = v => v !== '' && v != null && typeof v !== 'boolean' && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 6;
  /** The percentage a letter is read from: the exact value, or the rounded one when the instructor chose rounding. */
  function roundForLetter(sc, p) { return sc.rounding && sc.rounding.mode === 'round' && validDecimals(sc.rounding.decimals) ? Number(GB.fmt(p, Number(sc.rounding.decimals))) : p; }
  /** Position in the scale of the first letter whose cutoff x reaches. */
  function exactLetterIndex(scale, x) {
    for (let i = 0; i < scale.length; i++) if (x + EPS >= Number(scale[i].min)) return i;
    return scale.length - 1;
  }
  /**
   * Write percent p (scaled by factor) with d decimals so that the written number never claims a better letter than
   * the grade earned: 92.996 with an A cutoff of 93 is written 92.99, not 93.
   */
  function roundBelowCutoff(sc, p, factor, d) {
    const base = roundForLetter(sc, p), scale = sc.scale || [];
    let out = GB.fmt(base * factor, d);
    const usable = scale.length > 1 && scale.every(x => isFinite(Number(x.min))) && factor > 0;
    if (usable && exactLetterIndex(scale, Number(out) / factor) < exactLetterIndex(scale, base)) {
      const f = Math.pow(10, d);
      out = GB.fmt(Math.floor(base * factor * f + EPS) / f, d);
    }
    return out;
  }
  /** A course percentage as text for a table or file. */
  GB.shownPercent = function (sc, p, d) { return p == null || !isFinite(p) ? '' : roundBelowCutoff(sc, p, 1, d); };

  /** What goes into one cell of the upload, or null when it cannot be worked out. Never an empty string or "NaN". */
  function exportValue(e, r, sc) {
    const v = exportValueRaw(e, r, sc);
    return v == null || v === '' || /NaN|Infinity/.test(String(v)) ? null : v;
  }
  function exportValueRaw(e, r, sc) {
    const d = validDecimals(sc.exportDecimals) ? Number(sc.exportDecimals) : 2;
    switch (e.kind) {
      case 'component': { const c = r.comps[e.comp]; return c && c.value != null ? GB.fmt(c.value * Number(e.outOf), d) : null; }
      case 'percent': return r.percent != null ? roundBelowCutoff(sc, r.percent, Number(e.outOf) / 100, d) : null;
      case 'finalPercent': return r.finalPercent != null ? roundBelowCutoff(sc, r.finalPercent, Number(e.outOf) / 100, d) : null;
      case 'letter': return r.letter || null;
      case 'finalLetter': return r.finalLetter || null;
      case 'bonus': return r.bonus.total != null ? GB.fmt(r.bonus.total, d) : null;
    }
    return null;
  }
  GB.exportValue = exportValue;
  /** How far below a cutoff, as text. A gap smaller than a hundredth is not shown as 0. */
  GB.gapText = gap => (gap < 0.005 ? 'less than 0.01' : GB.fmt(gap, 2));

  /**
   * The file to upload to Canvas. It is the Canvas export itself: every column and every row, in the same order,
   * with only the mapped grade cells filled in. The posting and points rows, read-only columns, columns that are
   * not mapped and students who are left out stay exactly as Canvas wrote them. New columns go at the far right.
   * `only` limits which mapped columns are filled in (positions in the setup's column list).
   */
  GB.buildCanvasCSV = function (st, res, only) {
    const t = st.rosterTable, an = st.roster, sc = st.scheme;
    const use = sc.export.map((e, n) => ({ e, n })).filter(x => x.e.kind && x.e.kind !== 'none' && (!only || only.indexOf(x.n) >= 0));
    const existing = use.filter(x => !x.e.isNew && x.e.c != null && x.e.c >= 0);
    const added = use.filter(x => x.e.isNew);
    // Start from the rows exactly as they were read: blank lines, trailing empty columns and all.
    const rows = t.raw.map(r => r.slice());
    const full = rows.reduce((a, r) => Math.max(a, r.length), 0);
    const cell = (r, c, v) => { while (rows[r].length <= c) rows[r].push(''); rows[r][c] = v; };
    if (added.length) {
      rows.forEach((r, i) => { if (r.length === full || i === t.headerIdx) { while (r.length < full + added.length) r.push(''); } });
      added.forEach((x, k) => {
        cell(t.headerIdx, full + k, x.e.name);
        if (an.pointsRow >= 0) cell(t.rawIdx[an.pointsRow], full + k, x.e.kind === 'letter' || x.e.kind === 'finalLetter' ? '0' : x.e.kind === 'bonus' ? '' : String(x.e.outOf));
      });
    }
    let count = 0;
    const skipped = [], studentRows = [];
    an.students.forEach(stu => {
      const rs = res.students[stu.i];
      if (!rs || rs.excluded) return;
      const r = t.rawIdx[stu.r];
      let unknown = false;
      existing.forEach(x => { const v = exportValue(x.e, rs, sc); if (v == null) unknown = true; else cell(r, x.e.c, v); });
      added.forEach((x, k) => { const v = exportValue(x.e, rs, sc); if (v == null) unknown = true; else cell(r, full + k, v); });
      studentRows.push(r);
      if (unknown) skipped.push(stu.i); else count++;
    });
    return { rows, count, skipped, columns: use.length, studentRows, written: existing.map(x => x.e.c).concat(added.map((x, k) => full + k)), csv: GB.toCSV(rows) };
  };

  /** Which custom rules were used for a student, as notes. */
  function ruleNotes(sc, r) {
    const rules = sc.bonus.rule.mode === 'custom' ? sc.bonus.rule.rules || [] : [];
    return (r.rules || []).map(id => { const n = rules.findIndex(q => q.id === id); return n < 0 ? null : 'rule used: ' + (rules[n].name || 'Rule ' + (n + 1)); }).filter(Boolean);
  }
  GB.ruleNotes = ruleNotes;

  /** Everything the tool computed, one row per student, for the instructor's records. */
  GB.buildResultsCSV = function (st, res) {
    const sc = st.scheme;
    const head = ['Student', 'Canvas ID', 'SIS User ID', 'SIS Login ID', 'Section', 'Left out'];
    sc.components.forEach(c => head.push((c.name || c.id) + ' (%)'));
    head.push('Course grade (%)', 'Letter before bonus');
    sc.bonus.items.forEach(b => head.push('Bonus: ' + (b.name || b.id)));
    head.push('Total bonus', 'Course grade with bonus (%)', 'Final letter', 'Grade so far (%)', 'Notes', 'Status');
    const rows = [head];
    const status = r => (r.excluded ? 'left out of the upload' : res.ready ? 'final' : 'NOT FINAL: questions were still open when this file was made');
    res.students.forEach(r => {
      const row = [r.name, r.ids.id, r.ids.sisUserId, r.ids.sisLoginId, r.section, r.excluded ? 'yes' : ''];
      sc.components.forEach(c => row.push(r.comps[c.id] && r.comps[c.id].value != null ? GB.fmt(r.comps[c.id].value * 100, 4) : ''));
      row.push(GB.shownPercent(sc, r.percent, 4), r.letter);
      sc.bonus.items.forEach(b => row.push(r.bonus.items[b.id] ? GB.fmt(r.bonus.items[b.id].worth, 4) : ''));
      const notes = GB.studentNotes(sc, r);
      row.push(r.bonus.total != null ? GB.fmt(r.bonus.total, 4) : '', GB.shownPercent(sc, r.finalPercent, 4), r.finalLetter,
        r.percent == null && r.soFar ? GB.fmt(r.soFar.percent, 4) : '', notes.join('; '), status(r));
      rows.push(row.map(GB.safeCell));
    });
    return GB.toCSV(rows);
  };

  /* ================= Excel workbook (.xlsx) writer, no dependencies ================= */

  const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  GB.crc32 = function (u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const utf8 = s => new TextEncoder().encode(s);

  /** A plain zip archive (stored, not compressed) from [{ name, data: Uint8Array }]. */
  function zipFiles(files) {
    const parts = [], central = [];
    let offset = 0;
    files.forEach(f => {
      const name = utf8(f.name), crc = GB.crc32(f.data), size = f.data.length;
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(12, 0x21, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, name.length, true);
      parts.push(new Uint8Array(lh.buffer), name, f.data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(14, 0x21, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, size, true); ch.setUint32(24, size, true); ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + size;
    });
    const csize = central.reduce((a, b) => a + b.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, csize, true); end.setUint32(16, offset, true);
    const all = parts.concat(central, [new Uint8Array(end.buffer)]);
    const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
    let at = 0;
    all.forEach(b => { out.set(b, at); at += b.length; });
    return out;
  }

  const xmlEsc = v => String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function sheetXml(sheet) {
    const widths = [];
    let body = '';
    sheet.rows.forEach((row, r) => {
      body += '<row r="' + (r + 1) + '">';
      row.forEach((v, c) => {
        if (v == null || v === '') return;
        const ref = colLetter(c) + (r + 1), bold = (sheet.bold || []).indexOf(r) >= 0 ? ' s="1"' : '';
        const len = String(v).length;
        if (!widths[c] || len > widths[c]) widths[c] = len;
        // Text is always written as text, never as a formula, so nothing in a name can run in Excel.
        if (typeof v === 'number' && isFinite(v)) body += '<c r="' + ref + '"' + bold + '><v>' + v + '</v></c>';
        else body += '<c r="' + ref + '"' + bold + ' t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(v) + '</t></is></c>';
      });
      body += '</row>';
    });
    const cols = widths.length ? '<cols>' + Array.from(widths, (w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + Math.min(60, Math.max(9, (w || 0) + 2)) + '" customWidth="1"/>').join('') + '</cols>' : '';
    const pane = sheet.freeze ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="' + sheet.freeze + '" topLeftCell="A' + (sheet.freeze + 1) + '" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : '';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + pane + cols + '<sheetData>' + body + '</sheetData></worksheet>';
  }

  /** sheets: [{ name, rows: [[text | number]], bold: [row indexes], freeze: rows to freeze }] -> Uint8Array of an .xlsx file. */
  GB.buildXlsx = function (sheets) {
    const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const names = [];
    sheets.forEach((sh, i) => {
      let n = String(sh.name || 'Sheet' + (i + 1)).replace(/[\[\]:*?\/\\]/g, ' ').slice(0, 31).trim() || 'Sheet' + (i + 1);
      while (names.indexOf(n.toLowerCase()) >= 0) n = n.slice(0, 28) + ' ' + (i + 1);
      names.push(n.toLowerCase()); sh.safeName = n;
    });
    const files = [
      { name: '[Content_Types].xml', text: X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        sheets.map((sh, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>' },
      { name: '_rels/.rels', text: X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + rel + '/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', text: X + '<workbook xmlns="' + main + '" xmlns:r="' + rel + '"><sheets>' + sheets.map((sh, i) => '<sheet name="' + xmlEsc(sh.safeName) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', text: X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets.map((sh, i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + rel + '/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
        '<Relationship Id="rId' + (sheets.length + 1) + '" Type="' + rel + '/styles" Target="styles.xml"/></Relationships>' },
      { name: 'xl/styles.xml', text: X + '<styleSheet xmlns="' + main + '"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' }
    ].concat(sheets.map((sh, i) => ({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', text: sheetXml(sh) })));
    return zipFiles(files.map(f => ({ name: f.name, data: utf8(f.text) })));
  };

  /** The results as a three-sheet workbook: every student, the Canvas upload, and a summary of the setup. */
  GB.buildResultsWorkbook = function (st, res, madeOn) {
    const sc = st.scheme, n4 = x => (x == null || !isFinite(x) ? '' : Number(GB.fmt(x, 4)));
    const head = ['Student', 'Canvas ID', 'SIS User ID', 'SIS Login ID', 'Section', 'In upload'];
    sc.components.forEach(c => head.push((c.name || c.id) + ' (%)'));
    head.push('Course grade (%)', 'Letter before bonus');
    sc.bonus.items.forEach(b => head.push('Bonus: ' + (b.name || b.id)));
    head.push('Total bonus', 'Course grade with bonus (%)', 'Final letter', 'Grade so far (%)', 'Share of grade counted (%)', 'Notes', 'Status');
    const grades = [head];
    const status = r => (r.excluded ? 'left out of the upload' : res.ready ? 'final' : 'NOT FINAL: questions were still open when this file was made');
    res.students.forEach(r => {
      const row = [r.name, r.ids.id, r.ids.sisUserId, r.ids.sisLoginId, r.section, r.excluded ? 'no' : 'yes'];
      sc.components.forEach(c => row.push(r.comps[c.id] && r.comps[c.id].value != null ? n4(r.comps[c.id].value * 100) : ''));
      row.push(r.percent == null ? '' : Number(GB.shownPercent(sc, r.percent, 4)), r.letter);
      sc.bonus.items.forEach(b => row.push(r.bonus.items[b.id] ? n4(r.bonus.items[b.id].worth) : ''));
      const notes = GB.studentNotes(sc, r);
      row.push(n4(r.bonus.total), r.finalPercent == null ? '' : Number(GB.shownPercent(sc, r.finalPercent, 4)), r.finalLetter, r.soFar ? n4(r.soFar.percent) : '', r.soFar ? n4(r.soFar.weight) : '', notes.join('; '), status(r));
      grades.push(row);
    });

    const up = GB.buildCanvasCSV(st, res, res.readyColumns || []);
    const upload = up.columns ? up.rows.map((row, r) => row.map((v, c) => { const x = GB.num(v); return up.studentRows.indexOf(r) >= 0 && up.written.indexOf(c) >= 0 && x != null && !isNaN(x) ? x : v; })) : [['No Canvas column is ready yet.']];

    const s = res.stats || {}, p = s.percent || {}, sf = s.soFar || {};
    const sum = [['Grade Transfer results'], ['Made on', madeOn || ''], [], ['Students graded', s.graded || 0], ['Left out', s.excluded || 0]];
    if (p.n) sum.push(['Course grade: average (%)', n4(p.mean)], ['Course grade: median (%)', n4(p.median)], ['Course grade: lowest (%)', n4(p.min)], ['Course grade: highest (%)', n4(p.max)], ['Course grade: standard deviation', n4(p.sd)]);
    else if (sf.n) sum.push(['The course grade is not complete yet.'], ['Grade so far: average (%)', n4(sf.mean)], ['Grade so far: median (%)', n4(sf.median)], ['Share of the grade counted so far (%)', n4(s.soFarWeight)]);
    const bold = [0];
    sum.push([]); bold.push(sum.length); sum.push(['Part', 'Short name', 'Weight (%)', 'Average (%)', 'Median (%)', 'Students with a value']);
    sc.components.forEach(c => { const x = (s.comps && s.comps[c.id]) || {}; sum.push([c.name || c.id, c.id, Number(c.weight) || 0, x.n ? n4(x.mean * 100) : '', x.n ? n4(x.median * 100) : '', x.n || 0]); });
    if (res.letterCounts && res.letterCounts.length && p.n) {
      sum.push([]); bold.push(sum.length); sum.push(['Letter', 'Cutoff (%)', 'Before bonus', 'Final']);
      res.letterCounts.forEach(x => sum.push([x.letter, x.min, x.before, x.after]));
    }
    const rule = sc.bonus.rule;
    sum.push([]); bold.push(sum.length); sum.push(['Bonus']);
    sc.bonus.items.forEach(b => sum.push([b.name || b.id, b.type === 'count' ? 'points per appearance' : 'multiplied by', Number(b.scale)]));
    GB.ruleText(rule).forEach((line, k) => sum.push([k ? '' : 'Rule', line]));
    const open = res.issues.filter(i => i.level !== 'info');
    sum.push([]); bold.push(sum.length); sum.push([open.length ? 'Open questions when this file was made' : 'No open questions when this file was made']);
    open.forEach(i => sum.push([i.level === 'block' ? 'Needs an answer' : 'Please confirm', i.title]));
    res.issues.filter(i => i.key.indexOf('absent:') === 0).forEach(i => sum.push(['Note', i.title]));
    return [{ name: 'Grades', rows: grades, bold: [0], freeze: 1 }, { name: 'Canvas upload', rows: upload, bold: [0], freeze: 1 }, { name: 'Summary', rows: sum, bold }];
  };

  /* ================= custom exports: the person picks the columns and the rows ================= */

  const REPORT_KINDS = ['name', 'id', 'sisUserId', 'sisLoginId', 'section', 'inUpload', 'part', 'partPoints', 'partOutOf', 'score',
    'grade', 'letter', 'bonusItem', 'bonus', 'gradeBonus', 'finalLetter', 'rules', 'notes', 'status', 'formula', 'text'];
  const REPORT_ROWS = ['upload', 'all', 'out', 'changed', 'when'];

  /** Everything a column of a custom export can hold, in the order the page lists it. */
  GB.reportFields = function (sc) {
    const f = [];
    const put = (group, kind, label, ref, col) => f.push({ group, kind, label, ref: ref || '', col: col || '' });
    put('Student', 'name', 'Student name'); put('Student', 'sisLoginId', 'SIS Login ID'); put('Student', 'sisUserId', 'SIS User ID');
    put('Student', 'id', 'Canvas ID'); put('Student', 'section', 'Section'); put('Student', 'inUpload', 'In the upload (yes / no)');
    sc.components.forEach(c => {
      const n = c.name || c.id;
      put('Parts of the grade', 'part', n + ' (%)', c.id);
      if (c.type !== 'formula') { put('Parts of the grade', 'partPoints', n + ': points', c.id); put('Parts of the grade', 'partOutOf', n + ': out of', c.id); }
    });
    put('Results', 'grade', 'Course grade (%)'); put('Results', 'letter', 'Letter before bonus');
    put('Results', 'gradeBonus', 'Course grade with bonus (%)'); put('Results', 'finalLetter', 'Final letter');
    sc.bonus.items.forEach(b => put('Bonus', 'bonusItem', 'Bonus: ' + (b.name || b.id), b.id));
    put('Bonus', 'bonus', 'Total bonus'); put('Bonus', 'rules', 'Bonus rules used');
    put('Other', 'notes', 'Notes'); put('Other', 'status', 'Status (final or not)'); put('Other', 'formula', 'A formula you write'); put('Other', 'text', 'The same text on every row');
    sc.components.forEach(c => { if (c.type !== 'formula') (c.cols || []).forEach(x => put('Single scores: ' + (c.name || c.id), 'score', x.h, c.id, x.h)); });
    return f;
  };
  /** The title a column gets when the person has not typed one. */
  GB.reportTitle = function (sc, c) {
    if (c.kind === 'formula') return String(c.formula || '').trim().slice(0, 40) || 'Formula';
    if (c.kind === 'text') return 'Text';
    const hit = GB.reportFields(sc).find(f => f.kind === c.kind && f.ref === (c.ref || '') && f.col === (c.col || ''));
    return hit ? hit.label.replace(/ \(yes \/ no\)$| \(final or not\)$/, '') : '';
  };
  /** The columns of the standard results file, as a starting point. */
  GB.standardReportColumns = function (sc) {
    const col = (kind, ref) => { const c = { kind, ref: ref || '', col: '', title: '', formula: '', text: '', as: 'number' }; c.title = GB.reportTitle(sc, c); return c; };
    return [col('name'), col('sisLoginId'), col('section')].concat(sc.components.map(c => col('part', c.id)), [col('grade'), col('letter')],
      sc.bonus.items.map(b => col('bonusItem', b.id)), [col('bonus'), col('gradeBonus'), col('finalLetter'), col('notes')]);
  };
  GB.newReport = function (sc, id) {
    return { id, name: 'My export', columns: GB.standardReportColumns(sc), rows: 'upload', when: '', sortBy: null, desc: false, decimals: 2 };
  };

  /** Notes about one student, as the results files write them. */
  GB.studentNotes = function (sc, r) {
    const notes = [];
    if (r.bumped) notes.push('letter raised by bonus');
    if (r.lowered) notes.push('letter lowered by a rule');
    ruleNotes(sc, r).forEach(x => notes.push(x));
    if (r.near) notes.push(GB.gapText(r.near.gap) + ' below ' + r.near.letter);
    Object.keys(r.comps).forEach(id => { if (r.comps[id].note) notes.push(r.comps[id].note); });
    return notes;
  };

  /**
   * Build one custom export. Returns { errors, head, rows, typed, count, skipped }.
   * rows holds every cell as text (for CSV); typed holds numbers as numbers (for Excel).
   * Nothing is built while errors is not empty: a column that cannot be read is never written as blanks.
   */
  GB.buildReport = function (st, res, rep) {
    const sc = st.scheme, errors = [];
    const out = { errors, head: [], rows: [], typed: [], count: 0, skipped: 0 };
    const cols = Array.isArray(rep.columns) ? rep.columns : [];
    const d = validDecimals(rep.decimals) ? Number(rep.decimals) : null;
    if (d == null) errors.push({ msg: 'Decimal places must be a whole number from 0 to 6.' });
    if (!cols.length) errors.push({ msg: 'Add at least one column.' });
    const names = GB.ruleNames(sc, true);
    const nameTrouble = GB.ruleNameProblems(sc)[0];
    const readFormula = (src, want, where, what) => {
      if (nameTrouble) { errors.push(Object.assign({ msg: what + ' cannot be used yet: ' + nameTrouble.title + '. ' + nameTrouble.detail }, where)); return null; }
      try { return GB.checkFormula(src, want, names); }
      catch (e) { errors.push(Object.assign({ msg: what + ' cannot be used: ' + e.message + '.' }, where)); return null; }
    };
    const comp = id => sc.components.find(c => c.id === id);
    const seen = dict();
    const prep = cols.map((c, n) => {
      const where = { col: n }, title = String(c.title == null ? '' : c.title).trim();
      const p = { title, f: null };
      const fail = msg => { errors.push(Object.assign({ msg }, where)); };
      if (title === '') fail('Column ' + (n + 1) + ' has no title.');
      else if (seen[title.toLowerCase()]) fail('Two columns are both titled "' + title + '".');
      seen[title.toLowerCase()] = true;
      const label = title || 'Column ' + (n + 1);
      if (REPORT_KINDS.indexOf(c.kind) < 0) fail('Choose what goes in "' + label + '".');
      else if (['part', 'partPoints', 'partOutOf', 'score'].indexOf(c.kind) >= 0) {
        const x = comp(c.ref);
        if (!x) fail('"' + label + '" shows a part of the grade that no longer exists. Choose what goes in it again.');
        else if (c.kind !== 'part' && x.type === 'formula') fail('"' + label + '" asks for points of "' + (x.name || x.id) + '", which is a formula and has none.');
        else if (c.kind === 'score' && !(x.cols || []).some(k => k.h === c.col)) fail('"' + label + '" shows the score column "' + String(c.col).slice(0, 40) + '", which "' + (x.name || x.id) + '" no longer uses.');
      } else if (c.kind === 'bonusItem' && !sc.bonus.items.some(b => b.id === c.ref)) fail('"' + label + '" shows a bonus source that no longer exists. Choose what goes in it again.');
      else if (c.kind === 'formula') {
        p.f = readFormula(c.formula, 'any', where, 'The formula of "' + label + '"');
        if (p.f && c.as === 'percent' && p.f.scale && p.f.scale.kind === 'share' && isFinite(p.f.scale.hi) && p.f.scale.hi >= 20)
          fail('"' + label + '" is already multiplied by 100 in its formula, so showing it "times 100, as a %" would multiply it twice. Choose "as it is", or take the * 100 out of the formula.');
      }
      return p;
    });
    const rowsKind = REPORT_ROWS.indexOf(rep.rows) >= 0 ? rep.rows : null;
    if (!rowsKind) errors.push({ msg: 'Choose which students go in the file.' });
    const cond = rowsKind === 'when' ? readFormula(rep.when, 'bool', { when: true }, 'The condition for which students go in the file') : null;
    const sortBy = rep.sortBy == null || rep.sortBy === '' ? null : Number(rep.sortBy);
    if (sortBy != null && !(Number.isInteger(sortBy) && sortBy >= 0 && sortBy < cols.length)) errors.push({ msg: 'The column to sort by is no longer in the export. Choose it again.' });
    out.head = prep.map(p => p.title);
    if (errors.length) return out;

    const numCell = x => { if (x == null || !isFinite(x)) return { t: '', v: null }; const t = GB.fmt(x, d); return { t, v: Number(t) }; };
    const pctCell = p => { const t = GB.shownPercent(sc, p, d); return t === '' ? { t: '', v: null } : { t, v: Number(t) }; };
    const txt = s => ({ t: s == null ? '' : String(s), v: null });
    const status = r => (r.excluded ? 'left out of the upload' : res.ready ? 'final' : 'NOT FINAL: questions were still open when this file was made');
    const failed = dict();
    const run = (ast, vars, env, what, r) => {
      if (vars.some(v => env[v] == null)) return null;
      try { const v = GB.evalFormula(ast, env); return typeof v === 'number' && !isFinite(v) ? null : v; }
      catch (e) { if (!failed[what]) { failed[what] = true; errors.push({ msg: what + ' cannot be worked out for ' + r.name + ': ' + e.message + '.' }); } return null; }
    };
    const picked = [];
    res.students.forEach(r => {
      if (rowsKind === 'upload' && r.excluded) return;
      if (rowsKind === 'out' && !r.excluded) return;
      if (rowsKind === 'changed' && !(r.bumped || r.lowered)) return;
      const env = GB.studentEnv(sc, r, true);
      if (rowsKind === 'when') {
        if (r.excluded) return;
        const ok = run(cond.ast, cond.vars, env, 'The condition for which students go in the file', r);
        if (ok == null) { out.skipped++; return; }
        if (!ok) return;
      }
      const cells = cols.map((c, n) => {
        const x = r.comps[c.ref];
        switch (c.kind) {
          case 'name': return txt(r.name);
          case 'id': return txt(r.ids.id);
          case 'sisUserId': return txt(r.ids.sisUserId);
          case 'sisLoginId': return txt(r.ids.sisLoginId);
          case 'section': return txt(r.section);
          case 'inUpload': return txt(r.excluded ? 'no' : 'yes');
          case 'part': return numCell(x && x.value != null ? x.value * 100 : null);
          case 'partPoints': return numCell(x ? x.points : null);
          case 'partOutOf': return numCell(x ? x.denom : null);
          case 'score': { const it = x ? x.detail.find(k => k.h === c.col) : null; return numCell(it ? it.v : null); }
          case 'grade': return pctCell(r.percent);
          case 'letter': return txt(r.letter);
          case 'bonusItem': return numCell(r.bonus.items[c.ref] ? r.bonus.items[c.ref].worth : null);
          case 'bonus': return numCell(r.bonus.total);
          case 'gradeBonus': return pctCell(r.finalPercent);
          case 'finalLetter': return txt(r.finalLetter);
          case 'rules': return txt(ruleNotes(sc, r).map(s => s.replace(/^rule used: /, '')).join('; '));
          case 'notes': return txt(GB.studentNotes(sc, r).join('; '));
          case 'status': return txt(status(r));
          case 'text': return txt(c.text);
          default: {
            const v = run(prep[n].f.ast, prep[n].f.vars, env, 'The formula of "' + prep[n].title + '"', r);
            if (v == null) return txt('');
            if (typeof v === 'boolean') return txt(v ? 'yes' : 'no');
            // The course grade itself, written as a formula, follows the same rule as the grade column (never rounded up
            // across a letter cutoff). Every other formula is the number it works out to.
            const f = prep[n].f.ast, isGrade = a => a.t === 'var' && (a.name === 'GRADE' || a.name === 'GRADE_WITH_BONUS'), is100 = a => a.t === 'num' && !a.pct && a.v === 100;
            if (c.as === 'percent' && isGrade(f)) return pctCell(v * 100);
            if (c.as !== 'percent' && f.t === 'bin' && f.op === '*' && ((isGrade(f.a) && is100(f.b)) || (is100(f.a) && isGrade(f.b)))) return pctCell(v);
            return numCell(c.as === 'percent' ? v * 100 : v);
          }
        }
      });
      picked.push(cells);
    });
    if (errors.length) return out;
    if (sortBy != null) {
      const dir = rep.desc ? -1 : 1;
      picked.forEach((cells, i) => { cells.at = i; });
      picked.sort((a, b) => {
        const x = a[sortBy], y = b[sortBy];
        if ((x.t === '') !== (y.t === '')) return x.t === '' ? 1 : -1;         // empty cells go last either way
        const c = x.v != null && y.v != null ? x.v - y.v : x.t.toLowerCase() < y.t.toLowerCase() ? -1 : x.t.toLowerCase() > y.t.toLowerCase() ? 1 : 0;
        return c ? c * dir : a.at - b.at;
      });
    }
    out.rows = picked.map(cells => cells.map(c => c.t));
    out.typed = picked.map(cells => cells.map(c => (c.v != null ? c.v : c.t)));
    out.count = picked.length;
    return out;
  };
  /** A built export as CSV text. Text that a spreadsheet would run as a formula gets a leading apostrophe. */
  GB.reportCSV = built => GB.toCSV([built.head.map(GB.safeCell)].concat(built.rows.map(r => r.map(GB.safeCell))));
  /** A built export as the sheets of a workbook. */
  GB.reportSheets = built => [{ name: 'Export', rows: [built.head].concat(built.typed), bold: [0], freeze: 1 }];

  /** Custom exports as saved in a setup. Unknown settings are kept in place with nothing chosen, so the page asks. */
  GB.readReports = function (raw, notes) {
    const list = Array.isArray(raw) ? raw.filter(isObj) : [];
    if (list.length > 50 || list.some(x => Array.isArray(x.columns) && x.columns.length > 400)) throw new Error('This setup file is larger than this page accepts.');
    const ids = dict();
    let odd = 0;
    const reports = list.map((x, n) => {
      let id = okId(x.id) && !ids[x.id] ? x.id : null;
      for (let k = n + 1; !id; k++) if (!ids['x' + k] && !list.some(y => y.id === 'x' + k)) id = 'x' + k;
      ids[id] = true;
      const columns = (Array.isArray(x.columns) ? x.columns : []).filter(isObj).map(c => {
        if (c.kind != null && REPORT_KINDS.indexOf(c.kind) < 0) odd++;
        return Object.assign({}, c, { kind: oneOf(c.kind, REPORT_KINDS, ''), ref: text(c.ref, ''), col: text(c.col, ''), title: text(c.title, ''),
          formula: text(c.formula, ''), text: text(c.text, ''), as: oneOf(c.as, ['number', 'percent'], 'number') });
      });
      const sortBy = typeof x.sortBy === 'number' && Number.isInteger(x.sortBy) && x.sortBy >= 0 && x.sortBy < columns.length ? x.sortBy : null;
      return Object.assign({}, x, { id, name: text(x.name, 'My export'), columns, rows: x.rows === undefined ? 'upload' : oneOf(x.rows, REPORT_ROWS, ''), when: text(x.when, ''),
        sortBy, desc: x.desc === true, decimals: x.decimals === undefined ? 2 : x.decimals });
    });
    if (odd && notes) notes.push(odd + ' column(s) of a custom export used a setting this version does not know. Choose what goes in them again.');
    return reports;
  };

  /* ================= saved files: the one place that reads and writes them ================= */
  //
  // COMPATIBILITY RULE. A setup file or work file written by any released version must open in every
  // later version. To keep that true:
  //   1. Never rename or remove a saved field. New fields are optional and get a default in readSetup.
  //   2. If a field's meaning has to change, raise GB.FILE_FORMAT by one and add a step to MIGRATIONS
  //      that rewrites the old shape into the new one. Never edit a step that has shipped.
  //   3. Save a setup and a work file with the released page and add them to test/fixtures.
  //      The tests open every file in that folder and check the grades that come out.
  //
  const MIGRATIONS = {
    // 1: old => { ...the same data, in format 2...; return old; },
  };
  const ID_RE = /^[A-Za-z_][A-Za-z0-9_]{0,40}$/, RESERVED_ID = /^(__proto__|constructor|prototype)$/;
  const okId = v => typeof v === 'string' && ID_RE.test(v) && !RESERVED_ID.test(v);
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const oneOf = (v, list, dflt) => (list.indexOf(v) >= 0 ? v : dflt);
  const text = (v, dflt) => (typeof v === 'string' ? v : v == null ? dflt : String(v));

  function migrate(o, notes, what) {
    let f = Number(o.v);
    if (!(f >= 1)) f = 1;                              // files from before the field existed are format 1
    if (f > GB.FILE_FORMAT) {
      notes.push('This ' + what + ' was saved by a newer version of Grade Transfer. Anything this version does not know about is ignored, so look over the settings. Updating the page avoids this.');
      return o;
    }
    while (f < GB.FILE_FORMAT) {
      if (!MIGRATIONS[f]) throw new Error('This ' + what + ' is in an old format that this version cannot convert.');
      o = MIGRATIONS[f](o); f++;
    }
    return o;
  }

  /**
   * Read a setup (grading rules, no student data) saved by this or any earlier version.
   * Returns { scheme, notes }. Missing fields get defaults, unknown fields are kept, the caller's object is not touched.
   * opts.keepAnswers keeps the answers that belong to one set of files (confirmations, "count as 0" choices);
   * a plain setup file drops them, because the next term's files need their own answers.
   */
  GB.readSetup = function (raw, opts) {
    const keep = !!(opts && opts.keepAnswers), notes = [];
    if (isObj(raw) && raw.app === 'grade-transfer-work') throw new Error('This is a work file, not a setup file. Open it with Open work.');
    if (!isObj(raw) || !Array.isArray(raw.slots) || !Array.isArray(raw.components)) throw new Error('This is not a Grade Transfer setup file.');
    let o;
    try { o = JSON.parse(JSON.stringify(raw), (k, v) => (k === '__proto__' ? undefined : v)); } catch (e) { throw new Error('This setup file is damaged or was not made by this page.'); }
    o = migrate(o, notes, 'setup file');
    const items = isObj(o.bonus) && Array.isArray(o.bonus.items) ? o.bonus.items : [];
    if (o.slots.length > 60 || o.components.length > 200 || items.length > 200 || (Array.isArray(o.scale) && o.scale.length > 60) || (Array.isArray(o.export) && o.export.length > 400))
      throw new Error('This setup file is larger than this page accepts.');
    if (!o.slots.every(x => isObj(x) && okId(x.id)) || !items.every(x => isObj(x) && okId(x.id)) || !o.components.every(isObj) ||
        (Array.isArray(o.scale) && !o.scale.every(isObj)) || (Array.isArray(o.export) && !o.export.every(isObj)))
      throw new Error('This setup file is damaged or was not made by this page.');
    if (new Set(o.slots.map(x => x.id)).size !== o.slots.length) throw new Error('This setup file lists the same file slot twice.');

    const b = GB.blankScheme();
    const sc = Object.assign({}, b, o);
    delete sc.app; delete sc.savedWith;
    sc.v = GB.FILE_FORMAT;
    sc.name = text(o.name, b.name);
    sc.slots = o.slots.map(x => Object.assign({}, x, {
      label: text(x.label, x.id),
      keyHeaders: Array.isArray(x.keyHeaders) && x.keyHeaders.length && x.keyHeaders.every(h => typeof h === 'string') ? x.keyHeaders : null,
      keyField: oneOf(x.keyField, GB.ROSTER_FIELDS.map(f => f[0]), null),
      headerRow: keep && typeof x.headerRow === 'number' && x.headerRow >= 0 ? x.headerRow : null,      // about one file: a setup never carries it
      dupPolicy: keep ? oneOf(x.dupPolicy, ['first', 'last', 'max', 'sum'], null) : null,      // an answer about one file's duplicate rows, not a rule
      missingPolicy: null,                                               // no longer used: a student with no row counts as 0
      absentPolicy: keep ? oneOf(x.absentPolicy, ['zero', 'pending'], null) : null
    }));
    sc.components = o.components.map(x => Object.assign({}, x, {
      id: text(x.id, ''), name: text(x.name, ''), type: x.type === 'formula' ? 'formula' : 'columns', slot: typeof x.slot === 'string' ? x.slot : null,
      cols: (Array.isArray(x.cols) ? x.cols : []).filter(c => typeof c === 'string' || (isObj(c) && typeof c.h === 'string'))
        .map(c => (typeof c === 'string' ? { h: c, max: null } : Object.assign({}, c, { max: c.max === undefined ? null : c.max })))
        .filter((c, i, a) => a.findIndex(q => q.h === c.h) === i),
      denom: x.denom === undefined ? null : x.denom, drop: x.drop == null ? 0 : x.drop, formula: text(x.formula, ''), weight: x.weight === undefined ? '' : x.weight
    }));
    sc.bonus = {
      items: items.map(x => Object.assign({}, x, {
        name: text(x.name, ''), type: oneOf(x.type, ['columns', 'lookup', 'count'], 'columns'), slot: typeof x.slot === 'string' ? x.slot : null,
        cols: (Array.isArray(x.cols) ? x.cols : []).filter(h => typeof h === 'string'),
        valueHeader: typeof x.valueHeader === 'string' ? x.valueHeader : null, distinctHeader: typeof x.distinctHeader === 'string' ? x.distinctHeader : null,
        scale: x.scale === undefined ? 1 : x.scale, key: typeof x.key === 'string' ? x.key : ''
      })),
      rule: Object.assign({}, b.bonus.rule, isObj(o.bonus) && isObj(o.bonus.rule) ? o.bonus.rule : {})
    };
    if (sc.bonus.rule.mode != null && ['none', 'step', 'points', 'custom'].indexOf(sc.bonus.rule.mode) < 0)
      notes.push('The bonus rule in this file ("' + String(sc.bonus.rule.mode).slice(0, 20) + '") is not one this version knows, so the bonus is set to do nothing. Set it again on the Bonus step.');
    sc.bonus.rule.mode = oneOf(sc.bonus.rule.mode, ['none', 'step', 'points', 'custom'], 'none');
    // Custom rules. A rule whose effect this version does not know keeps its place with no effect chosen, and the page asks.
    const rawRules = Array.isArray(sc.bonus.rule.rules) ? sc.bonus.rule.rules.filter(isObj) : [];
    if (rawRules.length > 100) throw new Error('This setup file is larger than this page accepts.');
    const ruleIds = dict();
    sc.bonus.rule.rules = rawRules.map((x, n) => {
      let id = okId(x.id) && !ruleIds[x.id] ? x.id : null;
      for (let k = n + 1; !id; k++) if (!ruleIds['r' + k] && !rawRules.some(y => y.id === 'r' + k)) id = 'r' + k;
      ruleIds[id] = true;
      return Object.assign({}, x, { id, name: text(x.name, ''), when: text(x.when, ''), then: oneOf(x.then, RULE_THEN, ''), steps: x.steps === undefined ? 1 : x.steps,
        amount: text(x.amount, ''), letter: text(x.letter, ''), lowest: x.lowest === true || x.lowest === false ? x.lowest : null });
    });
    if (rawRules.some(x => x.then != null && RULE_THEN.indexOf(x.then) < 0)) notes.push('A bonus rule in this file does something this version does not know. Choose what it does again on the Bonus step.');
    if (sc.bonus.rule.combine != null && ['all', 'first'].indexOf(sc.bonus.rule.combine) < 0 && sc.bonus.rule.mode === 'custom')
      notes.push('This file says what happens when several bonus rules fit a student in a way this version does not know. Choose it again on the Bonus step.');
    sc.bonus.rule.combine = sc.bonus.rule.combine == null ? 'all' : oneOf(sc.bonus.rule.combine, ['all', 'first'], '');
    sc.reports = GB.readReports(o.reports, notes);
    sc.bonus.rule.op = oneOf(sc.bonus.rule.op, ['>', '>='], '>');
    if (sc.bonus.rule.bumpLowest !== true && sc.bonus.rule.bumpLowest !== false) sc.bonus.rule.bumpLowest = null;
    sc.scale = Array.isArray(o.scale) && o.scale.length ? o.scale.map(x => Object.assign({}, x, { letter: text(x.letter, ''), min: x.min === undefined ? '' : x.min })) : b.scale;
    sc.rounding = Object.assign({}, b.rounding, isObj(o.rounding) ? o.rounding : {});
    if (sc.rounding.mode != null && ['none', 'round'].indexOf(sc.rounding.mode) < 0)
      notes.push('The rounding rule in this file ("' + String(sc.rounding.mode).slice(0, 20) + '") is not one this version knows, so no rounding is applied. Check it on the Letter grades step.');
    sc.rounding.mode = oneOf(sc.rounding.mode, ['none', 'round'], 'none');
    if (o.nearMargin === undefined) sc.nearMargin = b.nearMargin;
    if (o.exportDecimals === undefined) sc.exportDecimals = b.exportDecimals;
    const kinds = ['none', 'component', 'percent', 'finalPercent', 'letter', 'finalLetter', 'bonus'];
    let unknownKinds = 0;
    sc.export = (Array.isArray(o.export) ? o.export : []).map(x => {
      if (x.kind != null && kinds.indexOf(x.kind) < 0) unknownKinds++;
      return Object.assign({}, x, { name: text(x.name, ''), isNew: !!x.isNew, kind: oneOf(x.kind, kinds, 'none'), comp: typeof x.comp === 'string' ? x.comp : null,
        c: keep && typeof x.c === 'number' ? x.c : null, canvasPoints: typeof x.canvasPoints === 'number' ? x.canvasPoints : null });
    });
    if (unknownKinds) notes.push(unknownKinds + ' Canvas column(s) used a setting this version does not know. They are set to "Leave unchanged".');
    sc.acks = keep && isObj(o.acks) ? o.acks : {};
    return { scheme: sc, notes };
  };

  /**
   * Read a work file or an autosaved session (everything, student data included) from this or any earlier version.
   * Returns { session, notes } with every cell as text. Throws a plain-language Error when the file cannot be used.
   */
  GB.readWork = function (raw) {
    const bad = () => { throw new Error('This file is damaged or was not made by this page.'); };
    if (isObj(raw) && Array.isArray(raw.slots) && Array.isArray(raw.components) && !raw.scheme) throw new Error('This is a setup file, not a work file. Open it with Load setup.');
    if (!isObj(raw) || !isObj(raw.scheme)) bad();
    const notes = [];
    const o = migrate(Object.assign({}, raw), notes, 'work file');
    const rowsOk = r => Array.isArray(r) && r.length <= 200000 && r.every(x => Array.isArray(x) && x.length <= 5000);
    const cells = r => r.map(x => x.map(c => (c == null ? '' : String(c))));
    if (o.rosterRows != null && !rowsOk(o.rosterRows)) bad();
    if (o.files != null && !isObj(o.files)) bad();
    if (o.excluded != null && !isObj(o.excluded)) bad();
    const got = GB.readSetup(o.scheme, { keepAnswers: true });
    const files = {};
    Object.keys(o.files || {}).forEach(id => {
      const f = o.files[id];
      if (!okId(id) || !isObj(f) || !rowsOk(f.rows) || (f.manual != null && !isObj(f.manual))) bad();
      const manual = {};
      Object.keys(f.manual || {}).forEach(k => { const v = Number(f.manual[k]); if (/^\d+$/.test(k) && Number.isInteger(v)) manual[k] = v; });
      files[id] = { name: text(f.name, 'file'), rows: cells(f.rows), manual };
    });
    const excluded = {};
    Object.keys(o.excluded || {}).forEach(k => { if (/^\d+$/.test(k) && o.excluded[k]) excluded[k] = true; });
    return {
      session: { v: GB.FILE_FORMAT, at: typeof o.at === 'number' && isFinite(o.at) ? o.at : 0, step: text(o.step, 'roster'), rosterName: text(o.rosterName, 'Canvas export'),
        rosterRows: o.rosterRows ? cells(o.rosterRows) : null, rosterBom: o.rosterBom === true, files, excluded, scheme: got.scheme },
      notes: notes.concat(got.notes)
    };
  };

  /**
   * Point each saved Canvas column at the matching column of this term's export: first by exact header,
   * then by name without the Canvas ID in brackets (the ID changes every term). Unmatched ones get c = null.
   */
  GB.relinkExport = function (scheme, roster) {
    const base = h => { const m = /^(.*\S)\s*\((\d+)\)$/.exec(h); return (m ? m[1] : h).trim().toLowerCase(); };
    const cols = roster.assignments.filter(x => !x.readOnly);
    scheme.export.forEach(e => {
      if (e.isNew) return;
      let hit = cols.find(x => x.header === e.name);
      if (!hit) {
        const same = cols.filter(x => base(x.header) === base(e.name));
        if (same.length === 1) hit = same[0];          // two columns with that name: the page cannot know which, so it asks
      }
      if (hit) { e.name = hit.header; e.c = hit.c; e.canvasPoints = hit.points; } else e.c = null;
    });
  };

  /**
   * Forget every answer that was given about one file: "count those cells as zero", confirmed negative or
   * oversized scores, confirmed zeros and matches. Called when that file is replaced, removed or re-matched,
   * because the answer was about data that is no longer there.
   */
  GB.dropAnswersFor = function (scheme, slotId) {
    const acks = scheme.acks || {};
    const slot = (scheme.slots || []).find(x => x.id === slotId);
    if (slot) slot.dupPolicy = null;          // which of a student's rows counts was decided for the old file's rows
    const parts = scheme.components.filter(c => c.type === 'columns' && c.slot === slotId).map(c => c.id);
    const bonus = ((scheme.bonus && scheme.bonus.items) || []).filter(b => b.slot === slotId).map(b => b.id);
    Object.keys(acks).forEach(k => {
      const seg = k.split(':');
      const about = (['bad', 'missing', 'loose', 'pct', 'wide', 'absent', 'namediff', 'duprows'].indexOf(seg[0]) >= 0 && seg[1] === slotId) ||
        (['neg', 'overcell', 'dupcol', 'maxvaries', 'crange', 'dropmix', 'maxdiff', 'denomdiff', 'allblank', 'versions', 'fewscores'].indexOf(seg[0]) >= 0 && parts.indexOf(seg[1]) >= 0) ||
        (['bneg', 'bover'].indexOf(seg[0]) >= 0 && bonus.indexOf(seg[1]) >= 0) ||
        seg[0].indexOf('crule-') === 0;          // what a rule does to the class was confirmed for the old file's numbers
      if (about) delete acks[k];
    });
  };

  /** What "Save setup" writes. The markers come first; every field of the setup follows unchanged. */
  GB.packSetup = scheme => Object.assign({ app: 'grade-transfer-setup', v: GB.FILE_FORMAT, savedWith: GB.VERSION }, scheme,
    { v: GB.FILE_FORMAT, acks: {}, slots: (scheme.slots || []).map(x => Object.assign({}, x, { headerRow: null, dupPolicy: null, absentPolicy: null, missingPolicy: null })) });      // answers are about one class's data: they stay out of a setup
  /** What "Save work" and autosave write. */
  GB.packWork = snap => Object.assign({ app: 'grade-transfer-work', v: GB.FILE_FORMAT, savedWith: GB.VERSION }, snap, { v: GB.FILE_FORMAT });

  /* ================= made-up sample data ================= */

  GB.sampleData = function () {
    let seed = 20261201;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const pick = a => a[Math.floor(rnd() * a.length)];
    const two = n => (n < 10 ? '0' : '') + n;
    const firsts = ['Avery', 'Blake', 'Casey', 'Devon', 'Emery', 'Finley', 'Gray', 'Harper', 'Indigo', 'Jules', 'Kai', 'Lane', 'Morgan', 'Noel', 'Oakley', 'Parker', 'Quinn', 'Reese', 'Sage', 'Tatum'];
    const lasts = ['Alder', 'Birch', 'Cedar', 'Dogwood', 'Elm', 'Fir', 'Ginkgo', 'Hazel', 'Ironwood', 'Juniper', 'Koa', 'Larch', 'Maple', 'Nutmeg', 'Oak', 'Pine', 'Quince', 'Rowan', 'Spruce', 'Teak', 'Walnut', 'Yew', 'Zelkova'];
    const N = 72;
    const people = [];
    for (let i = 0; i < N + 2; i++) {
      const first = firsts[i % firsts.length], last = lasts[(i * 7 + Math.floor(i / lasts.length)) % lasts.length] + (i >= lasts.length ? '-' + lasts[(i * 3) % lasts.length] : '');
      people.push({ first, last, net: (first[0] + last.replace(/[^A-Za-z]/g, '')).toLowerCase().slice(0, 9) + two(i), perm: String(7000000 + i * 137), cid: String(50000 + i * 3),
        skill: Math.min(0.99, Math.max(0.25, 0.42 + 0.5 * Math.sqrt(rnd()) + (rnd() - 0.5) * 0.15)), effort: rnd() });
    }
    people[0].skill = 0.4; people[0].effort = 1;      // failing grade but lots of bonus
    people[1].skill = 0.925; people[1].effort = 0.95; // close to a cutoff
    const roster = people.slice(0, N), dropped = people.slice(N);
    const score = (p, max, step) => { const v = Math.max(0, Math.min(1, p.skill + (rnd() - 0.5) * 0.3)) * max; return String(Math.round(v / step) * step); };

    const canvasHead = ['Student', 'ID', 'SIS User ID', 'SIS Login ID', 'Integration ID', 'Section',
      'Homework (30%) (1001)', 'Midterm 1 (for information) (1002)', 'Best of midterms (15%) (1003)', 'Midterm 2 (25%) (1004)', 'Final Exam (30%) (1005)',
      'Course grade (percentage) (1006)', 'Course letter (without bonus) (1007)', 'Course letter (with bonus) (1008)',
      'Current Score', 'Unposted Current Score', 'Final Score', 'Unposted Final Score'];
    const canvas = [canvasHead,
      ['', '', '', '', '', '', 'Manual Posting', 'Manual Posting', 'Manual Posting', 'Manual Posting', 'Manual Posting', 'Manual Posting', 'Manual Posting', 'Manual Posting', '', '', '', ''],
      ['    Points Possible', '', '', '', '', '', '30', '15', '15', '25', '30', '100', '0', '0', '(read only)', '(read only)', '(read only)', '(read only)']];
    roster.forEach((p, i) => canvas.push([p.last + ', ' + p.first, p.cid, p.perm, p.net, '', 'CS 101 - ' + (i % 2 ? '0200' : '0100'), '', '', '', '', '', '', '', '', '0', '0', '0', '0']));
    canvas.push(['Student, Test', '99999', '', '', '', 'CS 101 - 0100', '', '', '', '', '', '', '', '', '0', '0', '0', '0']);

    const gsHead = ['First Name', 'Last Name', 'SID', 'Email', 'Sections'];
    const assigns = [];
    for (let n = 1; n <= 8; n++) assigns.push(['hw' + two(n), 100, 1]);
    assigns.push(['Midterm I', 30, 0.5], ['Midterm II', 35, 0.5]);
    for (let n = 1; n <= 15; n++) assigns.push(['Handout' + two(n), n === 4 ? 4 : 2, 0.5]);
    assigns.push(['Participation', 2, 1]);
    assigns.forEach(a => gsHead.push(a[0], a[0] + ' - Max Points'));
    const gs = [gsHead];
    const absentFromGS = 9;
    roster.concat(dropped).forEach((p, i) => {
      if (i === absentFromGS) return;
      const row = [p.first, p.last, i === 5 ? p.net.toUpperCase() : p.net, p.net + '@example.edu', 'Section ' + (i % 2 + 1)];
      assigns.forEach(a => {
        const isBonus = /^Handout|^Participation/.test(a[0]);
        let v;
        if (isBonus) v = rnd() < 0.25 + 0.7 * p.effort ? String(a[1]) : (rnd() < 0.3 ? '' : '0');
        else v = rnd() < 0.04 && i > 1 ? '' : score(p, a[1], a[2]);
        if (i >= N && rnd() < 0.6) v = '';
        row.push(v, String(a[1]));
      });
      gs.push(row);
    });

    const qs = [10, 10, 10, 10, 10, 10];
    const finalHead = ['First Name', 'Last Name', 'SID', 'Email', 'Sections', 'Total Score', 'Max Points', 'Status', 'Submission ID', 'Submission Time', 'Lateness (H:M:S)', 'View Count', 'Submission Count']
      .concat(qs.map((q, k) => (k + 1) + ': Q' + (k + 1) + ' (' + q + '.0 pts)'));
    const fin = [finalHead];
    roster.forEach((p, i) => {
      if (i === absentFromGS) return;
      if (i === 17) { fin.push([p.first, p.last, p.net, p.net + '@example.edu', 'Section ' + (i % 2 + 1), '', '60.0', 'Missing', '', '', '', '', ''].concat(qs.map(() => ''))); return; }
      const parts = qs.map(q => Number(score(p, q, 0.25)));
      fin.push([p.first, p.last, p.net, p.net + '@example.edu', 'Section ' + (i % 2 + 1), String(parts.reduce((a, b) => a + b, 0)), '60.0', 'Graded', String(300000000 + i * 911),
        '2026-12-08 19:16:16 -0800', '00:00:00', String(Math.floor(rnd() * 4)), '1'].concat(parts.map(String)));
    });

    const sec = [['Name', 'Section points']];
    roster.forEach((p, i) => { if (i % 6 !== 4) sec.push([p.first + ' ' + p.last, String(Math.round(p.effort * 10))]); });

    const jam = [['Review session sign-ins (made-up data)', '', ''], ['Timestamp', 'NetID', 'Event']];
    ['Session 1', 'Session 2', 'Session 3'].forEach((ev, k) => roster.forEach((p, i) => { if (rnd() < p.effort * 0.75) jam.push(['12/0' + (k + 1) + '/2026 18:0' + (i % 10), p.net, ev]); }));
    jam.push(['12/03/2026 18:59', dropped[0].net, 'Session 3']);
    return { canvas, gradescope: gs, final: fin, sections: sec, jam };
  };

  root.GB = GB;
  if (typeof module !== 'undefined' && module.exports) module.exports = GB;
})(typeof globalThis !== 'undefined' ? globalThis : this);
