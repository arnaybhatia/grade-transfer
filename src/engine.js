/* Grade Transfer engine. Pure functions, no DOM, so it can be tested outside the browser. */
(function (root) {
  'use strict';
  const GB = {};
  const EPS = 1e-9;
  GB.VERSION = '1.5.0';       // shown in the page and written into saved files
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
    let rows = (rawRows || []).map(r => r.map(c => (c == null ? '' : String(c))));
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
    const body = [], rowNos = [];
    for (let r = start; r < rows.length; r++) if (rows[r].some(c => c.trim() !== '')) { body.push(rows[r]); rowNos.push(r + 1); }
    return { headers, rawHeaders, body, rowNos, width, headerRow: h, dupHeaders, preview: rows.slice(0, 6) };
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
        isTest: GB.normName(name) === 'student test'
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
        readOnly: /read only/i.test(ptsCell) || READONLY_RE.test(h),
        blankHeader: /^Column [A-Z]+$/.test(h) && !t.rawHeaders[c].trim()
      });
    });
    return { looksCanvas, cols, metaRows, pointsRow, students, assignments };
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
        if (v === null) nBlank++; else if (isNaN(v)) nText++; else nNum++;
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

  function lookupStudent(idx, value, isName) {
    const vars = GB.keyVariants(value, isName);
    for (const v of vars) { const s = idx.exact.get(v); if (s != null && s >= 0) return { s, loose: false }; }
    for (const v of vars) {
      const s = idx.loose.get(v); if (s != null && s >= 0) return { s, loose: true };
      const e = idx.exact.get(v); if (e != null && e >= 0) return { s: e, loose: true };
    }
    return null;
  }

  GB.keyValue = function (table, r, keyCols) { return keyCols.map(c => table.body[r][c]).join(' ').trim(); };

  /** Try every sensible (sheet column, roster field) pair and rank by how many rows match. */
  GB.suggestKey = function (roster, table) {
    const an = GB.analyzeSource(table);
    const lower = table.headers.map(h => h.trim().toLowerCase());
    const cands = [];
    table.headers.forEach((h, c) => { if (an.cols[c].nBlank < table.body.length) cands.push([c]); });
    const fi = lower.indexOf('first name'), li = lower.indexOf('last name');
    if (fi >= 0 && li >= 0) cands.push([fi, li]);
    const out = [];
    GB.ROSTER_FIELDS.forEach(([field], order) => {
      const idx = GB.buildRosterIndex(roster, field);
      if (!idx.exact.size) return;
      cands.forEach(keyCols => {
        if (field !== 'name' && keyCols.length > 1) return;
        const hit = new Set();
        let matched = 0;
        for (let r = 0; r < table.body.length; r++) {
          const m = lookupStudent(idx, GB.keyValue(table, r, keyCols), field === 'name');
          if (m) { matched++; hit.add(m.s); }
        }
        if (matched) out.push({ keyCols, field, matched, students: hit.size, order });
      });
    });
    out.sort((a, b) => b.students - a.students || b.matched - a.matched || a.order - b.order);
    return out;
  };

  /** Link every row of a sheet to a roster student. manual: { rowIndex: studentIndex | -1 (ignore) }. */
  GB.link = function (roster, table, keyCols, field, manual) {
    const idx = GB.buildRosterIndex(roster, field);
    const isName = field === 'name';
    const rowsByStudent = new Map();
    const unmatched = [], ignored = [];
    let viaLoose = 0, viaManual = 0;
    manual = manual || {};
    for (let r = 0; r < table.body.length; r++) {
      let s = null;
      if (manual[r] != null) {
        if (manual[r] < 0) { ignored.push(r); continue; }
        s = manual[r]; viaManual++;
      } else {
        const m = lookupStudent(idx, GB.keyValue(table, r, keyCols), isName);
        if (m) { s = m.s; if (m.loose) viaLoose++; }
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
    return { rowsByStudent, unmatched, ignored, missing, dup, rosterDupes: idx.dupes, viaLoose, viaManual,
      matchedRows: table.body.length - unmatched.length - ignored.length };
  };

  /* ================= formulas ================= */

  const FUNCS = { max: 1, min: 1, avg: 1, average: 1, mean: 1, sum: 1 };

  GB.parseFormula = function (src) {
    const toks = [];
    const s = String(src == null ? '' : src);
    if (s.length > 500) throw new Error('The formula is too long (500 characters at most)');
    let i = 0, depth = 0;
    const deeper = () => { if (++depth > 60) throw new Error('The formula is nested too deeply'); };
    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) { i++; continue; }
      let m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
      if (m) { toks.push({ t: 'num', v: Number(m[1]) }); i += m[1].length; if (s[i] === '%') { toks[toks.length - 1].v /= 100; i++; } continue; }
      m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
      if (m) { toks.push({ t: 'id', v: m[0] }); i += m[0].length; continue; }
      if ('+-*/(),'.indexOf(ch) >= 0) { toks.push({ t: ch }); i++; continue; }
      throw new Error('Unexpected character "' + ch + '"');
    }
    if (!toks.length) throw new Error('The formula is empty');
    let p = 0;
    const peek = () => toks[p], next = () => toks[p++];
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
      if (k.t === '(') { const e = expr(); if (!peek() || next().t !== ')') throw new Error('Missing ")"'); return e; }
      if (k.t === 'id') {
        if (peek() && peek().t === '(') {
          next();
          const fn = k.v.toLowerCase();
          if (!FUNCS[fn]) throw new Error('Unknown function "' + k.v + '" (use max, min, avg or sum)');
          const args = [];
          if (peek() && peek().t === ')') throw new Error(k.v + '() needs at least one value');
          for (;;) {
            args.push(expr());
            const d = next();
            if (!d) throw new Error('Missing ")"');
            if (d.t === ')') break;
            if (d.t !== ',') throw new Error('Expected "," or ")"');
          }
          return { t: 'call', fn, args };
        }
        return { t: 'var', name: k.v };
      }
      throw new Error('Unexpected "' + k.t + '"');
    }
    const ast = expr();
    if (p < toks.length) throw new Error('Unexpected "' + (toks[p].v != null ? toks[p].v : toks[p].t) + '"');
    return ast;
  };

  GB.formulaVars = function (ast, out) {
    out = out || [];
    if (ast.t === 'var') { if (out.indexOf(ast.name) < 0) out.push(ast.name); }
    else if (ast.t === 'bin') { GB.formulaVars(ast.a, out); GB.formulaVars(ast.b, out); }
    else if (ast.t === 'neg') GB.formulaVars(ast.a, out);
    else if (ast.t === 'call') ast.args.forEach(a => GB.formulaVars(a, out));
    return out;
  };

  /** Returns a number, or null when any value it needs is unknown. Throws on division by zero. */
  GB.evalFormula = function (ast, env) {
    switch (ast.t) {
      case 'num': return ast.v;
      case 'var': return env[ast.name];
      case 'neg': { const a = GB.evalFormula(ast.a, env); return a == null ? null : -a; }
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
        const v = ast.args.map(a => GB.evalFormula(a, env));
        if (v.some(x => x == null)) return null;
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
      bonus: { items: [], rule: { mode: 'none', op: '>', threshold: null, steps: 1, bumpLowest: null, pointsPer: null, cap: null } },
      scale: GB.defaultScale(), rounding: { mode: 'none', decimals: 2 }, nearMargin: 0.5, exportDecimals: 2,
      export: [], acks: {}
    };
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
    sc.bonus.rule = { mode: 'step', op: '>', threshold: 30, steps: 1, bumpLowest: null, pointsPer: null, cap: null };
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
  GB.compute = function (st) {
    const sc = st.scheme;
    const issues = [];
    const out = { issues, students: [], links: {}, order: [], ready: false };
    const add = (level, step, key, title, detail, extra) => {
      if (level === 'warn' && sc.acks && sc.acks[key]) level = 'info';
      issues.push(Object.assign({ level, step, key, title, detail: detail || '' }, extra || {}));
    };
    const roster = st.roster;
    if (!roster) { add('block', 'roster', 'no-roster', 'Add your Canvas gradebook export', 'It is the class list everything else is matched against.'); return out; }
    if (!roster.looksCanvas) add('block', 'roster', 'not-canvas', 'This file does not look like a Canvas gradebook export', 'It needs a "Student" column and at least one of ID, SIS User ID, SIS Login ID.');
    if (roster.pointsRow < 0) add('warn', 'roster', 'no-points-row', 'No "Points Possible" row was found', 'Canvas exports normally have one under the column names. The upload file will be written without it. Confirm if that is expected.');
    if (!roster.students.length) add('block', 'roster', 'no-students', 'The Canvas export has no students in it', '');

    const active = roster.students.filter(s => !st.excluded[s.i]);
    const slotById = dict();
    sc.slots.forEach(s => { slotById[s.id] = s; });
    const comps = sc.components;

    /* ---- which sheets are used, and how ---- */
    const usedGraded = dict(), usedBonus = dict(), usedCount = dict(), pendingSlots = dict();
    comps.forEach(c => { if (c.type === 'columns' && c.slot) usedGraded[c.slot] = true; });
    sc.bonus.items.forEach(b => { if (b.slot) { usedBonus[b.slot] = true; if (b.type === 'count') usedCount[b.slot] = true; } });

    /* ---- link every loaded sheet ---- */
    sc.slots.forEach(slot => {
      const f = st.files[slot.id];
      const used = usedGraded[slot.id] || usedBonus[slot.id];
      if (!f) {
        if (used && slot.absentPolicy === 'zero') add('info', 'files', 'absent:' + slot.id, '"' + slot.label + '" is not added yet, so everything from it counts as 0',
          'Every student gets 0 for the parts that use this file until you add it.', { slot: slot.id });
        else if (used && slot.absentPolicy === 'pending') {
          pendingSlots[slot.id] = true;
          add('info', 'files', 'absent:' + slot.id, '"' + slot.label + '" is marked as not done yet',
            'Nothing that needs this file is worked out. In the Canvas file those cells keep the placeholder Canvas already has, and no final letter is given. Add the file when it exists.', { slot: slot.id });
        } else if (used) add('block', 'files', 'nofile:' + slot.id, 'Add the file for "' + slot.label + '"', 'Your setup uses scores from it. If it does not exist yet, mark it as not done yet.', { slot: slot.id });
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
          'For example "' + roster.students[a].name + '" and "' + roster.students[b].name + '" both have "' + key + '". Match by a different column, or match those students by hand.', { slot: slot.id });
      }
      if (lk.matchedRows === 0) add('block', 'files', 'nomatch:' + slot.id, 'No row in "' + slot.label + '" matches a student', 'The chosen columns do not line up. Pick a different pair.', { slot: slot.id });
      else if (lk.unmatched.length) add('block', 'files', 'unmatched:' + slot.id, lk.unmatched.length + ' row(s) in "' + slot.label + '" match nobody in Canvas',
        'Usually students who dropped. Match each one to a student or mark it as not in the class.', { slot: slot.id, rows: lk.unmatched });
      const missingActive = lk.missing.filter(i => !st.excluded[i] && !roster.students[i].isTest);
      if (missingActive.length && usedGraded[slot.id]) {
        add('info', 'files', 'missing:' + slot.id, missingActive.length + ' student(s) have no row in "' + slot.label + '" and are counted as 0',
          'Their scores from this file are 0. If they are not really in the class, leave them out of the upload instead.', { slot: slot.id, students: missingActive });
      }
      const dupActive = lk.dup.filter(i => !st.excluded[i]);
      const needsDupPolicy = usedGraded[slot.id] || sc.bonus.items.some(b => b.slot === slot.id && b.type !== 'count');
      if (dupActive.length && needsDupPolicy && !slot.dupPolicy) add('block', 'files', 'dup:' + slot.id, dupActive.length + ' student(s) appear more than once in "' + slot.label + '"',
        'Choose which row counts: the first, the last, the highest score, or the rows added together.', { slot: slot.id, students: dupActive });
    });

    /* ---- cell access with duplicate policy ---- */
    const colCache = dict();
    function colIndex(slotId, header) {
      const k = slotId + '\u0000' + header;
      if (!(k in colCache)) colCache[k] = st.files[slotId] ? st.files[slotId].table.headers.indexOf(header) : -1;
      return colCache[k];
    }
    const badCells = dict(); // slot|header -> [{row, value}]
    /** -> undefined (student has no row), null (blank), number, or NaN (unreadable cell) */
    function cell(slotId, sIdx, header) {
      const lk = out.links[slotId];
      if (!lk) return undefined;
      const rows = lk.rowsByStudent.get(sIdx);
      if (!rows) return undefined;
      const c = colIndex(slotId, header);
      if (c < 0) return NaN;
      const body = st.files[slotId].table.body;
      const pol = slotById[slotId].dupPolicy || 'first';
      const pick = rows.length === 1 || pol === 'first' ? [rows[0]] : pol === 'last' ? [rows[rows.length - 1]] : rows;
      let acc = null;
      for (const r of pick) {
        const raw = String(body[r][c]).trim();
        const v = /^[-\u2010-\u2015\u2212]+$/.test(raw) ? null : GB.num(raw);     // "-" or "--" is how some exports show an empty score
        if (v === null) continue;
        if (isNaN(v)) {
          const k = slotId + '\u0000' + header;
          (badCells[k] = badCells[k] || []).push({ row: st.files[slotId].table.rowNos[r], value: body[r][c] });
          if (!(sc.acks && sc.acks['bad:' + slotId + ':' + header])) return NaN;
          continue;
        }
        acc = acc === null ? v : pol === 'sum' ? acc + v : Math.max(acc, v);
      }
      return acc;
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
          'The first is kept as "' + twice[0] + '" and later ones are numbered. Check that "' + label + '" uses the right one, then confirm.', where);
        let noMax = [], varies = [];
        info.cols = c.cols.map(col => {
          const a = f.an.byHeader[col.h];
          const max = col.max != null && col.max !== '' ? Number(col.max) : a.max;
          if (max == null || !isFinite(max) || max <= 0) noMax.push(col.h);
          if (a.maxVaries && (col.max == null || col.max === '')) varies.push(col.h);
          return { h: col.h, max };
        });
        const drop = Number(c.drop) || 0;
        const customDenom = c.denom != null && c.denom !== '' ? Number(c.denom) : null;
        if (customDenom != null && (!isFinite(customDenom) || customDenom <= 0)) { add('block', 'formula', 'denom:' + n, 'The "out of" value for "' + label + '" must be a positive number', '', where); info.ok = false; compsOk = false; }
        if (noMax.length && (customDenom == null || drop > 0)) {
          add('block', 'formula', 'nomax:' + n, 'How many points is "' + label + '" out of?',
            'The file does not say what ' + noMax.slice(0, 4).join(', ') + (noMax.length > 4 ? ', ...' : '') + ' is out of. Enter the maximum points.', where);
          info.ok = false; compsOk = false;
        }
        if (varies.length) add('warn', 'formula', 'maxvaries:' + c.id, 'Max points differ between students for ' + varies.slice(0, 3).join(', '),
          'The most common value is used for everyone in "' + label + '". Confirm, or type the max points yourself.', where);
        if (drop < 0 || drop >= c.cols.length || Math.floor(drop) !== drop) { add('block', 'formula', 'drop:' + n, '"' + label + '" drops ' + c.drop + ' of ' + c.cols.length + ' scores', 'The number dropped must be a whole number smaller than the number of columns.', where); info.ok = false; compsOk = false; }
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
    if (sc.rounding.mode === 'round' && !(Number(sc.rounding.decimals) >= 0 && Number(sc.rounding.decimals) <= 6)) { add('block', 'scale', 'round-dec', 'Rounding needs between 0 and 6 decimal places', ''); scaleOk = false; }
    const roundPct = p => sc.rounding.mode === 'round' ? Number(GB.fmt(p, Number(sc.rounding.decimals))) : p;
    const letterIdx = p => {
      const pr = roundPct(p);
      for (let i = 0; i < scale.length; i++) if (pr + EPS >= Number(scale[i].min)) return i;
      return scale.length - 1;
    };

    /* ---- validate bonus ---- */
    const rule = sc.bonus.rule;
    let bonusOk = true;
    sc.bonus.items.forEach((b, n) => {
      const where = { bonus: n };
      const label = b.name || 'Bonus ' + (n + 1);
      const scaleNum = Number(b.scale);
      if (b.scale === '' || b.scale == null || !isFinite(scaleNum)) { add('block', 'bonus', 'bscale:' + n, 'Enter how many points each unit of "' + label + '" is worth', '', where); bonusOk = false; }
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
      if (!sc.bonus.items.length) add('warn', 'bonus', 'rule-noitems', 'The bonus rule is on, but nothing earns bonus points', 'Add a bonus source or turn the rule off.');
    } else if (rule.mode === 'points') {
      if (rule.pointsPer === '' || rule.pointsPer == null || !isFinite(Number(rule.pointsPer))) { add('block', 'bonus', 'rule-per', 'Enter how many percentage points one bonus point adds', ''); bonusOk = false; }
      if (rule.cap !== '' && rule.cap != null && !(Number(rule.cap) >= 0)) { add('block', 'bonus', 'rule-cap', 'The bonus cap must be a number, or left empty for no cap', ''); bonusOk = false; }
    }

    /* ---- per student ---- */
    const lowest = scale.length - 1;
    let bumpLowestAffected = 0;
    const blanks = dict(), negCells = dict(), overCells = dict(), bonusNeg = dict(), bonusOver = dict();
    roster.students.forEach(s => {
      const res = { i: s.i, name: s.name, section: s.section, ids: s.ids, isTest: s.isTest, excluded: !!st.excluded[s.i],
        comps: dict(), percent: null, letterIdx: null, letter: '', bonus: { total: null, items: dict() }, bonusPct: 0,
        finalPercent: null, finalLetterIdx: null, finalLetter: '', bumped: false, qualifies: false, near: null, notes: [], soFar: null };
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
          } else if (info.absent) {
            r.value = 0; r.points = 0; r.note = 'File not added yet: counted as zero';
          } else if (info.ok) {
            const slot = slotById[c.slot];
            let unreadable = false, noRow = false;
            const items = info.cols.map(col => {
              let v = cell(c.slot, s.i, col.h);
              let blank = false;
              if (v === undefined) { noRow = true; v = 0; }
              else if (v === null) { v = 0; blank = true; (blanks[id] = blanks[id] || new Set()).add(s.i); }
              else if (isNaN(v)) { unreadable = true; v = null; }
              else if (v < 0) (negCells[id] = negCells[id] || new Set()).add(s.i);
              else if (col.max != null && isFinite(col.max) && v > col.max + EPS) (overCells[id] = overCells[id] || new Set()).add(s.i);
              return { h: col.h, v, max: col.max, blank };
            });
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
              r.value = r.points / r.denom;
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
              const x = cell(b.slot, s.i, h);
              if (x != null && isNaN(x)) { known = false; continue; }
              if (x == null) continue;
              v += x;
              const a = st.files[b.slot].an.byHeader[h];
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
        res.letter = scale[res.letterIdx].letter;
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
        }
        if (rule.mode !== 'none' && !(bonusOk && bonusKnown)) { res.finalLetterIdx = null; res.finalPercent = null; }
        if (res.finalLetterIdx != null) {
          res.finalLetter = scale[res.finalLetterIdx].letter;
          res.bumped = res.finalLetterIdx < res.letterIdx;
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
      const list = badCells[k];
      const acked = sc.acks && sc.acks['bad:' + slotId + ':' + header];
      add(acked ? 'info' : 'block', 'files', 'bad:' + slotId + ':' + header,
        list.length + ' cell(s) in "' + header + '" are not numbers' + (acked ? ' and are counted as zero' : ''),
        'In "' + slotById[slotId].label + '", for example row ' + list[0].row + ' contains "' + String(list[0].value).slice(0, 60) + '". Cell contents are never run as formulas. Fix the file, or count those cells as zero.',
        { slot: slotId, header, ackable: !acked });
    });
    const compAt = id => comps.findIndex(x => x.id === id);
    Object.keys(negCells).forEach(id => {
      const n = compAt(id), c = comps[n];
      add('warn', 'formula', 'neg:' + id + ':' + negCells[id].size, negCells[id].size + ' student(s) have a negative score in "' + (c.name || id) + '"',
        'A negative score lowers the grade. Confirm that it is intended, or fix the file.', { comp: n, students: Array.from(negCells[id]) });
    });
    Object.keys(overCells).forEach(id => {
      const n = compAt(id), c = comps[n];
      add('warn', 'formula', 'overcell:' + id + ':' + overCells[id].size, overCells[id].size + ' student(s) have a score above the maximum in "' + (c.name || id) + '"',
        'A score is higher than what its column is out of. Confirm that this is extra credit, or fix the file.', { comp: n, students: Array.from(overCells[id]) });
    });
    sc.bonus.items.forEach((b, n) => {
      if (bonusNeg[b.id]) add('warn', 'bonus', 'bneg:' + b.id + ':' + bonusNeg[b.id].size, bonusNeg[b.id].size + ' student(s) have negative bonus points in "' + (b.name || b.id) + '"',
        'Negative bonus takes points away. Confirm that it is intended, or fix the file.', { bonus: n, students: Array.from(bonusNeg[b.id]) });
      if (bonusOver[b.id]) add('warn', 'bonus', 'bover:' + b.id + ':' + bonusOver[b.id].size, bonusOver[b.id].size + ' student(s) have more bonus than a column allows in "' + (b.name || b.id) + '"',
        'A value is higher than what its column is out of. Confirm that it is intended, or fix the file.', { bonus: n, students: Array.from(bonusOver[b.id]) });
    });
    const odd = roster.students.filter(x => x.formulaLike && !st.excluded[x.i]);
    if (odd.length) add('warn', 'roster', 'formula-text:' + odd.length, odd.length + ' student(s) have a name, ID or section that starts with =, +, - or @',
      'This page treats it as plain text and never runs it. A spreadsheet program could read it as a formula, so the results file writes those cells with a leading apostrophe. The Canvas file keeps them exactly as Canvas wrote them. Confirm to continue.',
      { students: odd.map(x => x.i) });
    if (bumpLowestAffected) add('block', 'bonus', 'bump-lowest', bumpLowestAffected + ' student(s) have the lowest letter (' + scale[lowest].letter + ') and enough bonus to move up',
      'Should the bonus lift a ' + scale[lowest].letter + ' to ' + scale[Math.max(0, lowest - (Number(rule.steps) || 1))].letter + '? Answer yes or no.', { question: 'bump-lowest' });
    const tests = active.filter(s => s.isTest);
    if (tests.length) add('warn', 'roster', 'test-student', 'The Canvas "Test Student" is on the class list', 'It is normally left out. Leave it out on the Review step, or confirm to keep it.', { students: tests.map(s => s.i) });

    /* ---- export mapping ---- */
    const ex = sc.export.filter(e => e.kind && e.kind !== 'none');
    if (!ex.length) add('block', 'export', 'noexport', 'Choose what goes into which Canvas column', 'Nothing is mapped yet.');
    const tseen = dict();
    sc.export.forEach((e, n) => {
      if (!e.kind || e.kind === 'none') return;
      const label = e.name || 'Column ' + (n + 1);
      if (!String(e.name || '').trim()) add('block', 'export', 'ename:' + n, 'An upload column has no name', '', { exp: n });
      const key = String(e.name || '').trim().toLowerCase();
      if (key && tseen[key]) add('block', 'export', 'edup:' + n, 'Two upload columns are both called "' + label + '"', '', { exp: n });
      tseen[key] = true;
      if (!e.isNew && (e.c == null || e.c < 0)) add('block', 'export', 'elost:' + n, 'The Canvas column "' + label + '" is not in this Canvas export', 'It was in the setup you loaded. Pick the column again or remove it.', { exp: n });
      if (e.kind === 'component' && !comps.some(c => c.id === e.comp)) add('block', 'export', 'ecomp:' + n, '"' + label + '" is set to a part that no longer exists', 'Pick what to put in this column again.', { exp: n });
      if (e.kind === 'component' || e.kind === 'percent' || e.kind === 'finalPercent') {
        if (e.outOf === '' || e.outOf == null || !(Number(e.outOf) > 0)) add('block', 'export', 'eout:' + n, 'How many points is "' + label + '" out of in Canvas?', 'The value is scaled to that many points.', { exp: n });
        else if (e.canvasPoints != null && Math.abs(Number(e.outOf) - e.canvasPoints) > 1e-9) add('warn', 'export', 'eoutdiff:' + n + ':' + e.outOf, '"' + label + '" is scaled to ' + e.outOf + ' points, but Canvas says it is out of ' + e.canvasPoints, 'Confirm that the difference is intended.', { exp: n });
      }
      if ((e.kind === 'letter' || e.kind === 'finalLetter') && !e.isNew) add('warn', 'export', 'eletter:' + key, '"' + label + '" will receive letters',
        'Canvas only accepts letters in a column whose "Display Grade as" is Letter Grade, and only letters from that column\'s grading scheme. Confirm that this column is set up that way.', { exp: n });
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
      if (idsOk) (e.kind === 'component' ? [e.comp] : whole ? weightedIds : []).forEach(id => closure(id).forEach(x => { if (ids.indexOf(x) < 0) ids.push(x); }));
      const idxs = ids.map(id => comps.findIndex(c => c.id === id));
      const slots = dict();
      ids.forEach(id => { const c = comps.find(x => x.id === id); if (c && c.type === 'columns' && c.slot) slots[c.slot] = true; });
      if (usesBonus) sc.bonus.items.forEach(b => { if (b.slot) slots[b.slot] = true; });
      const waiting = issues.filter(i => i.level !== 'info' && (
        i.step === 'roster' || i.exp === n || (i.comp != null && idxs.indexOf(i.comp) >= 0) || (i.slot && slots[i.slot]) ||
        (letters && i.step === 'scale') || (usesBonus && i.step === 'bonus') ||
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
      bumped: graded.filter(r => r.bumped).length, qualifies: graded.filter(r => r.qualifies).length,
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
  };

  /* ================= output files ================= */

  function exportValue(e, r, sc) {
    const d = Number(sc.exportDecimals);
    switch (e.kind) {
      case 'component': { const c = r.comps[e.comp]; return c && c.value != null ? GB.fmt(c.value * Number(e.outOf), d) : null; }
      case 'percent': return r.percent != null ? GB.fmt(r.percent / 100 * Number(e.outOf), d) : null;
      case 'finalPercent': return r.finalPercent != null ? GB.fmt(r.finalPercent / 100 * Number(e.outOf), d) : null;
      case 'letter': return r.letter || null;
      case 'finalLetter': return r.finalLetter || null;
      case 'bonus': return r.bonus.total != null ? GB.fmt(r.bonus.total, d) : null;
    }
    return null;
  }
  GB.exportValue = exportValue;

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
    const width = t.rawHeaders.length;
    const rows = [t.rawHeaders.concat(added.map(x => x.e.name))];
    const studentAt = new Map();
    an.students.forEach(x => studentAt.set(x.r, x.i));
    let count = 0;
    const skipped = [];
    t.body.forEach((src, r) => {
      const row = src.slice(0, width).concat(added.map(() => ''));
      if (r === an.pointsRow) added.forEach((x, k) => { row[width + k] = x.e.kind === 'letter' || x.e.kind === 'finalLetter' ? '0' : x.e.kind === 'bonus' ? '' : String(x.e.outOf); });
      const sIdx = studentAt.get(r);
      const rs = sIdx == null ? null : res.students[sIdx];
      if (rs && !rs.excluded) {
        let unknown = false;
        existing.forEach(x => { const v = exportValue(x.e, rs, sc); if (v == null) unknown = true; else row[x.e.c] = v; });
        added.forEach((x, k) => { const v = exportValue(x.e, rs, sc); if (v == null) unknown = true; else row[width + k] = v; });
        if (unknown) skipped.push(sIdx); else count++;
      }
      rows.push(row);
    });
    return { rows, count, skipped, columns: use.length, written: existing.map(x => x.e.c).concat(added.map((x, k) => width + k)), csv: GB.toCSV(rows) };
  };

  /** Everything the tool computed, one row per student, for the instructor's records. */
  GB.buildResultsCSV = function (st, res) {
    const sc = st.scheme;
    const head = ['Student', 'Canvas ID', 'SIS User ID', 'SIS Login ID', 'Section', 'Left out'];
    sc.components.forEach(c => head.push((c.name || c.id) + ' (%)'));
    head.push('Course grade (%)', 'Letter before bonus');
    sc.bonus.items.forEach(b => head.push('Bonus: ' + (b.name || b.id)));
    head.push('Total bonus', 'Course grade with bonus (%)', 'Final letter', 'Grade so far (%)', 'Notes');
    const rows = [head];
    res.students.forEach(r => {
      const row = [r.name, r.ids.id, r.ids.sisUserId, r.ids.sisLoginId, r.section, r.excluded ? 'yes' : ''];
      sc.components.forEach(c => row.push(r.comps[c.id] && r.comps[c.id].value != null ? GB.fmt(r.comps[c.id].value * 100, 4) : ''));
      row.push(r.percent != null ? GB.fmt(r.percent, 4) : '', r.letter);
      sc.bonus.items.forEach(b => row.push(r.bonus.items[b.id] ? GB.fmt(r.bonus.items[b.id].worth, 4) : ''));
      const notes = [];
      if (r.bumped) notes.push('letter raised by bonus');
      if (r.near) notes.push(GB.fmt(r.near.gap, 2) + ' below ' + r.near.letter);
      Object.keys(r.comps).forEach(id => { if (r.comps[id].note) notes.push(r.comps[id].note); });
      row.push(r.bonus.total != null ? GB.fmt(r.bonus.total, 4) : '', r.finalPercent != null ? GB.fmt(r.finalPercent, 4) : '', r.finalLetter,
        r.percent == null && r.soFar ? GB.fmt(r.soFar.percent, 4) : '', notes.join('; '));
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
    head.push('Total bonus', 'Course grade with bonus (%)', 'Final letter', 'Grade so far (%)', 'Share of grade counted (%)', 'Notes');
    const grades = [head];
    res.students.forEach(r => {
      const row = [r.name, r.ids.id, r.ids.sisUserId, r.ids.sisLoginId, r.section, r.excluded ? 'no' : 'yes'];
      sc.components.forEach(c => row.push(r.comps[c.id] && r.comps[c.id].value != null ? n4(r.comps[c.id].value * 100) : ''));
      row.push(n4(r.percent), r.letter);
      sc.bonus.items.forEach(b => row.push(r.bonus.items[b.id] ? n4(r.bonus.items[b.id].worth) : ''));
      const notes = [];
      if (r.bumped) notes.push('letter raised by bonus');
      if (r.near) notes.push(GB.fmt(r.near.gap, 2) + ' below ' + r.near.letter);
      Object.keys(r.comps).forEach(id => { if (r.comps[id].note) notes.push(r.comps[id].note); });
      row.push(n4(r.bonus.total), n4(r.finalPercent), r.finalLetter, r.soFar ? n4(r.soFar.percent) : '', r.soFar ? n4(r.soFar.weight) : '', notes.join('; '));
      grades.push(row);
    });

    const up = GB.buildCanvasCSV(st, res, res.readyColumns || []);
    const meta = st.roster ? st.roster.metaRows.length : 0;
    const upload = up.columns ? up.rows.map((row, r) => row.map((v, c) => { const x = GB.num(v); return r > meta && up.written.indexOf(c) >= 0 && x != null && !isNaN(x) ? x : v; })) : [['No Canvas column is ready yet.']];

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
    sum.push(['Rule', rule.mode === 'step' ? 'If total bonus is ' + (rule.op === '>=' ? 'at least ' : 'more than ') + rule.threshold + ', the letter moves up ' + rule.steps + ' step(s)' + (rule.bumpLowest === false ? ', except the lowest letter' : '')
      : rule.mode === 'points' ? 'Each bonus point adds ' + rule.pointsPer + ' percentage points' + (rule.cap != null && rule.cap !== '' ? ', up to ' + rule.cap : '') : 'Bonus is reported only']);
    const open = res.issues.filter(i => i.level !== 'info');
    sum.push([]); bold.push(sum.length); sum.push([open.length ? 'Open questions when this file was made' : 'No open questions when this file was made']);
    open.forEach(i => sum.push([i.level === 'block' ? 'Needs an answer' : 'Please confirm', i.title]));
    res.issues.filter(i => i.key.indexOf('absent:') === 0).forEach(i => sum.push(['Note', i.title]));
    return [{ name: 'Grades', rows: grades, bold: [0], freeze: 1 }, { name: 'Canvas upload', rows: upload, bold: [0], freeze: 1 }, { name: 'Summary', rows: sum, bold }];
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
    try { o = JSON.parse(JSON.stringify(raw)); } catch (e) { throw new Error('This setup file is damaged or was not made by this page.'); }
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
      headerRow: typeof x.headerRow === 'number' && x.headerRow >= 0 ? x.headerRow : null,
      dupPolicy: oneOf(x.dupPolicy, ['first', 'last', 'max', 'sum'], null),
      missingPolicy: null,                                               // no longer used: a student with no row counts as 0
      absentPolicy: keep ? oneOf(x.absentPolicy, ['zero', 'pending'], null) : null
    }));
    sc.components = o.components.map(x => Object.assign({}, x, {
      id: text(x.id, ''), name: text(x.name, ''), type: x.type === 'formula' ? 'formula' : 'columns', slot: typeof x.slot === 'string' ? x.slot : null,
      cols: (Array.isArray(x.cols) ? x.cols : []).filter(c => typeof c === 'string' || (isObj(c) && typeof c.h === 'string'))
        .map(c => (typeof c === 'string' ? { h: c, max: null } : Object.assign({}, c, { max: c.max === undefined ? null : c.max }))),
      denom: x.denom === undefined ? null : x.denom, drop: x.drop == null ? 0 : x.drop, formula: text(x.formula, ''), weight: x.weight === undefined ? '' : x.weight
    }));
    sc.bonus = {
      items: items.map(x => Object.assign({}, x, {
        name: text(x.name, ''), type: oneOf(x.type, ['columns', 'lookup', 'count'], 'columns'), slot: typeof x.slot === 'string' ? x.slot : null,
        cols: (Array.isArray(x.cols) ? x.cols : []).filter(h => typeof h === 'string'),
        valueHeader: typeof x.valueHeader === 'string' ? x.valueHeader : null, distinctHeader: typeof x.distinctHeader === 'string' ? x.distinctHeader : null,
        scale: x.scale === undefined ? 1 : x.scale
      })),
      rule: Object.assign({}, b.bonus.rule, isObj(o.bonus) && isObj(o.bonus.rule) ? o.bonus.rule : {})
    };
    sc.bonus.rule.mode = oneOf(sc.bonus.rule.mode, ['none', 'step', 'points'], 'none');
    sc.bonus.rule.op = oneOf(sc.bonus.rule.op, ['>', '>='], '>');
    if (sc.bonus.rule.bumpLowest !== true && sc.bonus.rule.bumpLowest !== false) sc.bonus.rule.bumpLowest = null;
    sc.scale = Array.isArray(o.scale) && o.scale.length ? o.scale.map(x => Object.assign({}, x, { letter: text(x.letter, ''), min: x.min === undefined ? '' : x.min })) : b.scale;
    sc.rounding = Object.assign({}, b.rounding, isObj(o.rounding) ? o.rounding : {});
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
        rosterRows: o.rosterRows ? cells(o.rosterRows) : null, files, excluded, scheme: got.scheme },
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
      const hit = cols.find(x => x.header === e.name) || cols.find(x => base(x.header) === base(e.name));
      if (hit) { e.name = hit.header; e.c = hit.c; e.canvasPoints = hit.points; } else e.c = null;
    });
  };

  /** What "Save setup" writes. The markers come first; every field of the setup follows unchanged. */
  GB.packSetup = scheme => Object.assign({ app: 'grade-transfer-setup', v: GB.FILE_FORMAT, savedWith: GB.VERSION }, scheme, { v: GB.FILE_FORMAT });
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
