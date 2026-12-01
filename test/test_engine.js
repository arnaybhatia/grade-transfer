/* Run with: node test/test_engine.js   (all data here is made up) */
const assert = require('assert');
const path = require('path');
const GB = require(path.join(__dirname, '..', 'src', 'engine.js'));

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; }
  catch (e) { console.error('FAIL: ' + name + '\n  ' + e.message); process.exitCode = 1; }
}
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, (msg || '') + ' expected ' + b + ' got ' + a);

/* ---------- helpers that build a state the way the page does ---------- */
function load(st, slotId, rows, headerRow) {
  const table = GB.makeTable(rows, headerRow == null ? null : headerRow);
  st.files[slotId] = { name: slotId, table, an: GB.analyzeSource(table), manual: {} };
  const best = GB.suggestKey(st.roster, table)[0];
  const slot = st.scheme.slots.find(s => s.id === slotId);
  if (best) { slot.keyHeaders = best.keyCols.map(c => table.headers[c]); slot.keyField = best.field; }
  return best;
}
function baseState(scheme, canvasRows) {
  const rosterTable = GB.makeTable(canvasRows, 1);
  return { rosterTable, roster: GB.analyzeCanvas(rosterTable), files: {}, excluded: {}, scheme };
}
function sampleState() {
  const d = GB.sampleData();
  const st = baseState(GB.templateScheme(), d.canvas);
  const k1 = load(st, 'gs', d.gradescope), k2 = load(st, 'final', d.final), k3 = load(st, 'sec', d.sections), k4 = load(st, 'jam', d.jam);
  st.scheme.bonus.items[1].valueHeader = 'Section points';
  st.scheme.export = [
    { name: 'Homework (30%) (1001)', c: 6, kind: 'component', comp: 'HW', outOf: 30, canvasPoints: 30 },
    { name: 'Best of midterms (15%) (1003)', c: 8, kind: 'component', comp: 'BEST', outOf: 15, canvasPoints: 15 },
    { name: 'Course grade (percentage) (1006)', c: 11, kind: 'percent', outOf: 100, canvasPoints: 100 },
    { name: 'Course letter (with bonus) (1008)', c: 13, kind: 'finalLetter' }
  ];
  return { st, d, keys: [k1, k2, k3, k4] };
}

/* ---------- CSV ---------- */
test('csv: quotes, commas, newlines, escaped quotes, BOM, CRLF', () => {
  const p = GB.parseDelimited('﻿a,b,c\r\n"x, y","line1\nline2","say ""hi"""\r\n1,,3\r\n');
  assert.deepStrictEqual(p.rows, [['a', 'b', 'c'], ['x, y', 'line1\nline2', 'say "hi"'], ['1', '', '3']]);
  assert.strictEqual(p.unterminatedQuote, false);
});
test('csv: tab and semicolon detection, quoted empty field, missing final newline', () => {
  assert.deepStrictEqual(GB.parseDelimited('Name\tPts\nDoe, Jo\t3').rows, [['Name', 'Pts'], ['Doe, Jo', '3']]);
  assert.deepStrictEqual(GB.parseDelimited('a;b\n1,5;2').rows, [['a', 'b'], ['1,5', '2']]);
  assert.deepStrictEqual(GB.parseDelimited('a,b\n"",x').rows, [['a', 'b'], ['', 'x']]);
  assert.strictEqual(GB.parseDelimited('a,b\n"open,x').unterminatedQuote, true);
});
test('csv: round trip keeps tricky cells', () => {
  const rows = [['Student', 'ID'], ['Doe, "JJ" Jo', '007'], ['    Points Possible', ''], ['multi\nline', 'x']];
  assert.deepStrictEqual(GB.parseDelimited(GB.toCSV(rows)).rows, rows);
});

/* ---------- numbers, names, formatting ---------- */
test('num: strict parsing', () => {
  assert.strictEqual(GB.num(''), null); assert.strictEqual(GB.num('  '), null);
  assert.strictEqual(GB.num(' 12.50 '), 12.5); assert.strictEqual(GB.num('-3'), -3); assert.strictEqual(GB.num('.5'), 0.5);
  ['abc', '12a', '1,234', 'EX', '90%', '--1'].forEach(s => assert.ok(Number.isNaN(GB.num(s)), s));
});
test('names: order, case, punctuation and accents do not matter', () => {
  assert.strictEqual(GB.normName('Alder, Avery'), GB.normName('avery  ALDER'));
  assert.strictEqual(GB.normName("O'Neil-Peña, José"), GB.normName('Jose O Neil Pena'));
  assert.notStrictEqual(GB.normName('王小明'), '');
});
test('fmt: half rounds up, no float noise, no trailing zeros', () => {
  assert.strictEqual(GB.fmt(1.005, 2), '1.01'); assert.strictEqual(GB.fmt(28.5, 2), '28.5');
  assert.strictEqual(GB.fmt(0.1 + 0.2, 2), '0.3'); assert.strictEqual(GB.fmt(89.995, 2), '90');
  assert.strictEqual(GB.fmt(-0.004, 2), '0'); assert.strictEqual(GB.fmt(100, 2), '100');
  assert.strictEqual(GB.fmt(1e-7, 2), '0'); assert.strictEqual(GB.fmt(null, 2), '');
});
test('keys: case, trailing .0, email local part', () => {
  assert.deepStrictEqual(GB.keyVariants(' JDoe01 '), ['jdoe01']);
  assert.deepStrictEqual(GB.keyVariants('1234567.0'), ['1234567']);
  assert.deepStrictEqual(GB.keyVariants('JDoe@Example.edu'), ['jdoe@example.edu', 'jdoe']);
  assert.deepStrictEqual(GB.keyVariants('0012'), ['0012'], 'leading zeros are kept');
});

/* ---------- formulas ---------- */
test('formula: precedence, functions, percent, unknowns', () => {
  const ev = (s, env) => GB.evalFormula(GB.parseFormula(s), env || {});
  close(ev('1 + 2 * 3'), 7); close(ev('(1 + 2) * 3'), 9); close(ev('-2 * -3'), 6);
  close(ev('max(A, avg(B, C))', { A: 0.5, B: 0.4, C: 0.8 }), 0.6);
  close(ev('min(A, 50%)', { A: 0.7 }), 0.5); close(ev('sum(A, B) / 2', { A: 1, B: 0 }), 0.5);
  assert.strictEqual(ev('max(A, B)', { A: 1, B: null }), null, 'unknown stays unknown');
  assert.deepStrictEqual(GB.formulaVars(GB.parseFormula('max(MT1, avg(MT2, FINAL)) + MT1')), ['MT1', 'MT2', 'FINAL']);
  ['', '1 +', 'max()', 'foo(1)', '(1', '1 2', 'a $ b', 'max(1,'].forEach(s => assert.throws(() => GB.parseFormula(s), null, s));
  assert.throws(() => ev('1 / A', { A: 0 }));
});

/* ---------- tables ---------- */
test('table: header guess skips a title row; duplicate and empty headers get names', () => {
  const t = GB.makeTable([['Sign-ins', '', ''], ['Time', 'NetID', 'NetID'], ['1', 'a', ''], ['', '', ''], ['2', 'b', '']]);
  assert.strictEqual(t.headerRow, 2);
  assert.deepStrictEqual(t.headers, ['Time', 'NetID', 'NetID (2)']);
  assert.deepStrictEqual(t.rowNos, [3, 5]);
  assert.deepStrictEqual(GB.makeTable([['x1'], ['x2']], 0).headers, ['Column A']);
  assert.strictEqual(GB.makeTable([['', ''], ['']]), null);
});
test('canvas: meta rows, test student, ids kept as text, read-only columns', () => {
  const d = GB.sampleData();
  const t = GB.makeTable(d.canvas, 1), an = GB.analyzeCanvas(t);
  assert.ok(an.looksCanvas); assert.deepStrictEqual(an.metaRows, [0, 1]); assert.strictEqual(an.pointsRow, 1);
  assert.strictEqual(an.students.length, 73);
  assert.strictEqual(an.students.filter(s => s.isTest).length, 1);
  const hw = an.assignments.find(a => a.name === 'Homework (30%)');
  assert.strictEqual(hw.canvasId, '1001'); assert.strictEqual(hw.points, 30); assert.strictEqual(hw.readOnly, false);
  assert.ok(an.assignments.find(a => a.header === 'Final Score').readOnly);
  const t2 = GB.makeTable([['Student', 'ID', 'SIS User ID'], ['Doe, Jo', '0042', '007']], 1);
  const a2 = GB.analyzeCanvas(t2);
  assert.strictEqual(a2.pointsRow, -1); assert.strictEqual(a2.students[0].ids.id, '0042'); assert.strictEqual(a2.students[0].ids.sisUserId, '007');
});
test('canvas: only Canvas totals are read-only, not assignments with similar names', () => {
  const head = ['Student', 'ID', 'SIS User ID', 'SIS Login ID', 'Section', 'Final Exam (30%) (11)', 'Final Course Grade (without bonus, percentage) (12)',
    'Final course grade (with bonus) (13)', 'Assignments Current Score', 'Assignments Unposted Final Score', 'Final Class Grades Final Score', 'Current Grade', 'Unposted Final Grade', 'Final Points', 'Override Score', 'Override Status', 'Notes'];
  const pts = ['    Points Possible', '', '', '', '', '30', '100', '0', '(read only)', '(read only)', '(read only)', '(read only)', '(read only)', '(read only)', '', '', ''];
  const an = GB.analyzeCanvas(GB.makeTable([head, pts, ['Doe, Jo', '1', '2', 'jdoe', 'A'].concat(new Array(12).fill(''))], 1));
  const ro = Object.fromEntries(an.assignments.map(a => [a.header, a.readOnly]));
  ['Final Exam (30%) (11)', 'Final Course Grade (without bonus, percentage) (12)', 'Final course grade (with bonus) (13)', 'Notes'].forEach(h => assert.strictEqual(ro[h], false, h));
  ['Assignments Current Score', 'Assignments Unposted Final Score', 'Final Class Grades Final Score', 'Current Grade', 'Unposted Final Grade', 'Final Points', 'Override Score', 'Override Status'].forEach(h => assert.strictEqual(ro[h], true, h));
  assert.strictEqual(an.assignments.find(a => a.canvasId === '12').points, 100);
});

test('source: score columns, max points from pair, from header, identity excluded', () => {
  const d = GB.sampleData();
  const an = GB.analyzeSource(GB.makeTable(d.gradescope, 1));
  assert.strictEqual(an.byHeader['hw01'].max, 100); assert.ok(an.byHeader['hw01'].score);
  assert.ok(!an.byHeader['hw01 - Max Points'].score); assert.ok(!an.byHeader['SID'].score);
  assert.strictEqual(an.byHeader['Handout04'].max, 4);
  const fa = GB.analyzeSource(GB.makeTable(d.final, 1));
  assert.strictEqual(fa.byHeader['Total Score'].max, 60); assert.strictEqual(fa.byHeader['1: Q1 (10.0 pts)'].max, 10);
  assert.ok(!fa.byHeader['Submission ID'].score); assert.ok(!fa.byHeader['View Count'].score);
});

/* ---------- the whole flow on the made-up class ---------- */
test('matching: best key is found for each kind of sheet', () => {
  const { st, keys } = sampleState();
  assert.strictEqual(st.scheme.slots[0].keyField, 'sisLoginId'); assert.deepStrictEqual(st.scheme.slots[0].keyHeaders, ['SID']);
  assert.strictEqual(st.scheme.slots[2].keyField, 'name'); assert.deepStrictEqual(st.scheme.slots[2].keyHeaders, ['Name']);
  assert.strictEqual(st.scheme.slots[3].keyField, 'sisLoginId'); assert.deepStrictEqual(st.scheme.slots[3].keyHeaders, ['NetID']);
  assert.strictEqual(st.files.jam.table.headerRow, 2);
  assert.strictEqual(keys[0].students, 71);
});

test('questions: every unknown blocks until answered', () => {
  const { st } = sampleState();
  let res = GB.compute(st);
  const keysOf = lvl => res.issues.filter(i => i.level === lvl).map(i => i.key).sort();
  assert.deepStrictEqual(keysOf('block'), ['bump-lowest', 'unmatched:gs', 'unmatched:jam'].sort());
  assert.ok(keysOf('info').indexOf('missing:gs') >= 0 && keysOf('info').indexOf('missing:final') >= 0, 'a student with no row is counted as zero and reported');
  assert.ok(!res.ready);
  // answer them
  res.links.gs.unmatched.forEach(r => { st.files.gs.manual[r] = -1; });
  res.links.jam.unmatched.forEach(r => { st.files.jam.manual[r] = -1; });
  res = GB.compute(st);
  assert.deepStrictEqual(keysOf('block'), ['bump-lowest'], 'now it asks about lifting the lowest letter');
  assert.deepStrictEqual(keysOf('warn'), ['eletter:course letter (with bonus) (1008)', 'test-student']);
  st.scheme.bonus.rule.bumpLowest = true; st.excluded[72] = true; st.scheme.acks['eletter:course letter (with bonus) (1008)'] = true;
  res = GB.compute(st);
  assert.strictEqual(res.blocking, 0); assert.strictEqual(res.toConfirm, 0); assert.ok(res.ready);
});

function readySample() {
  const { st, d } = sampleState();
  let res = GB.compute(st);
  res.links.gs.unmatched.forEach(r => { st.files.gs.manual[r] = -1; });
  res.links.jam.unmatched.forEach(r => { st.files.jam.manual[r] = -1; });
  st.scheme.slots[0].missingPolicy = 'zero'; st.scheme.slots[1].missingPolicy = 'zero';
  st.scheme.bonus.rule.bumpLowest = true; st.excluded[72] = true; st.scheme.acks['eletter:course letter (with bonus) (1008)'] = true;
  return { st, d, res: GB.compute(st) };
}

test('math: every student matches an independent spreadsheet-style calculation', () => {
  const { st, d, res } = readySample();
  const head = d.gradescope[0];
  const gsBy = {}; d.gradescope.slice(1).forEach(r => { gsBy[r[2].toLowerCase()] = r; });
  const finBy = {}; d.final.slice(1).forEach(r => { finBy[r[2].toLowerCase()] = r; });
  const secBy = {}; d.sections.slice(1).forEach(r => { secBy[r[0].toLowerCase().split(' ').sort().join(' ')] = Number(r[1]); });
  const v = (row, name) => (row ? Number(row[head.indexOf(name)] || 0) : 0);
  const two = n => (n < 10 ? '0' : '') + n;
  const scale = GB.defaultScale();
  let checked = 0, bumped = 0, lifted = 0;
  d.canvas.slice(3, 3 + 72).forEach((c, i) => {
    const net = c[3].toLowerCase(), g = gsBy[net], f = finBy[net];
    let hw = 0; for (let n = 1; n <= 8; n++) hw += v(g, 'hw' + two(n));
    const L = hw / 800, M = v(g, 'Midterm I') / 30, N = v(g, 'Midterm II') / 35, O = f ? Number(f[5] || 0) / 60 : 0;
    const P = Math.max(M, (N + O) / 2);
    const pct = (L * 0.3 + P * 0.15 + N * 0.25 + O * 0.3) * 100;
    let bonus = 0; for (let n = 1; n <= 15; n++) bonus += v(g, 'Handout' + two(n));
    bonus += v(g, 'Participation');
    const nm = c[0].toLowerCase().replace(',', '').split(' ').sort().join(' ');
    bonus += secBy[nm] || 0;
    bonus += 5 * d.jam.slice(2).filter(r => r[1].toLowerCase() === net).length;
    let li = scale.findIndex(row => pct >= row.min);
    const fi = bonus > 30 ? Math.max(0, li - 1) : li;
    const r = res.students[i];
    close(r.comps.HW.value, L, c[0] + ' HW'); close(r.comps.BEST.value, P, c[0] + ' BEST');
    close(r.percent, pct, c[0] + ' percent'); close(r.bonus.total, bonus, c[0] + ' bonus');
    assert.strictEqual(r.letter, scale[li].letter, c[0] + ' letter');
    assert.strictEqual(r.finalLetter, scale[fi].letter, c[0] + ' final letter');
    checked++; if (fi < li) bumped++; if (li === scale.length - 1 && fi < li) lifted++;
  });
  assert.strictEqual(checked, 72);
  assert.ok(bumped > 3, 'some students are bumped: ' + bumped);
  assert.ok(lifted >= 1, 'the sample includes a lowest letter lifted by bonus');
  assert.strictEqual(res.stats.bumped, bumped);
  assert.strictEqual(res.stats.graded, 72);
});

test('special cases in the sample: absent student is zero, upper-case ID matches, missing final is zero', () => {
  const { res } = readySample();
  assert.strictEqual(res.students[9].percent, 0);
  assert.ok(/counted as zero/.test(res.students[9].comps.HW.note));
  assert.ok(res.students[5].percent > 0, 'SID typed in capitals still matches');
  assert.strictEqual(res.students[17].comps.FINAL.value, 0);
  assert.ok(res.students[72].excluded && res.students[72].percent === null);
});

test('bonus rule: not lifting the lowest letter, >= versus >, points mode, off', () => {
  const { st } = readySample();
  const failing = () => GB.compute(st).students.filter(r => !r.excluded && r.letter === 'F' && r.qualifies);
  assert.ok(failing().length >= 1);
  st.scheme.bonus.rule.bumpLowest = false;
  assert.ok(failing().every(r => r.finalLetter === 'F' && !r.bumped));
  st.scheme.bonus.rule.bumpLowest = true;
  assert.ok(failing().every(r => r.finalLetter === 'D-' && r.bumped));

  const base = GB.compute(st).students[3];
  st.scheme.bonus.rule.threshold = base.bonus.total; st.scheme.bonus.rule.op = '>';
  assert.strictEqual(GB.compute(st).students[3].qualifies, false, 'exactly at the cutoff does not pass ">"');
  st.scheme.bonus.rule.op = '>=';
  assert.strictEqual(GB.compute(st).students[3].qualifies, true, 'exactly at the cutoff passes ">="');

  st.scheme.bonus.rule = { mode: 'points', pointsPer: 0.1, cap: 2, steps: 1, op: '>', threshold: null, bumpLowest: null };
  const r = GB.compute(st).students[3];
  close(r.finalPercent, r.percent + Math.min(2, r.bonus.total * 0.1));
  st.scheme.bonus.rule.mode = 'none';
  const all = GB.compute(st).students.filter(x => !x.excluded);
  assert.ok(all.every(x => x.finalLetter === x.letter && !x.bumped));
});

test('letters: cutoffs are inclusive, float noise cannot drop a grade, rounding is optional', () => {
  const sc = GB.blankScheme();
  sc.components = [
    { id: 'A', name: 'A', type: 'columns', slot: 's1', cols: [{ h: 'a', max: 10 }], weight: 30, drop: 0, denom: null },
    { id: 'B', name: 'B', type: 'columns', slot: 's1', cols: [{ h: 'b', max: 10 }], weight: 15, drop: 0, denom: null },
    { id: 'C', name: 'C', type: 'columns', slot: 's1', cols: [{ h: 'c', max: 10 }], weight: 25, drop: 0, denom: null },
    { id: 'D', name: 'D', type: 'columns', slot: 's1', cols: [{ h: 'd', max: 10 }], weight: 30, drop: 0, denom: null }];
  sc.export = [{ name: 'Grade', kind: 'percent', outOf: 100, isNew: true }];
  const canvas = [['Student', 'ID'], ['    Points Possible', ''], ['One, S', '1'], ['Two, S', '2'], ['Three, S', '3'], ['Four, S', '4']];
  const st = baseState(sc, canvas);
  load(st, 's1', [['ID', 'a', 'b', 'c', 'd'], ['1', '9', '9', '9', '9'], ['2', '9.3', '9.3', '9.3', '9.3'], ['3', '8.995', '8.995', '8.995', '8.995'], ['4', '5.999', '5.999', '5.999', '5.999']]);
  let res = GB.compute(st);
  assert.strictEqual(res.blocking, 0, JSON.stringify(res.issues.filter(i => i.level === 'block')));
  assert.strictEqual(res.students[0].letter, 'A-', '90 exactly is an A- even if the sum is 89.99999999999999');
  assert.strictEqual(res.students[1].letter, 'A', '93 exactly is an A');
  assert.strictEqual(res.students[2].letter, 'B+', '89.95 is a B+ without rounding');
  assert.strictEqual(res.students[3].letter, 'F');
  close(res.students[2].near.gap, 0.05); assert.strictEqual(res.students[2].near.letter, 'A-');
  st.scheme.rounding = { mode: 'round', decimals: 1 };
  res = GB.compute(st);
  assert.strictEqual(res.students[2].letter, 'A-', '89.95 rounds to 90.0 with one decimal');
  assert.strictEqual(res.students[3].letter, 'D-', '59.99 rounds to 60.0 with one decimal');
});

test('guards: bad cells, duplicate rows, lost columns, weights, cycles, scale order', () => {
  const sc = GB.blankScheme();
  sc.components = [{ id: 'HW', name: 'Homework', type: 'columns', slot: 's1', cols: [{ h: 'hw', max: null }], weight: 100, drop: 0, denom: null }];
  sc.export = [{ name: 'Grade', kind: 'percent', outOf: 100, isNew: true }];
  const canvas = [['Student', 'ID'], ['    Points Possible', ''], ['One, S', '1'], ['Two, S', '2']];
  const st = baseState(sc, canvas);
  load(st, 's1', [['ID', 'hw', 'hw - Max Points'], ['1', 'EX', '10'], ['2', '7', '10'], ['2', '9', '10']]);
  const blocks = () => GB.compute(st).issues.filter(i => i.level === 'block').map(i => i.key).sort();
  assert.deepStrictEqual(blocks(), ['bad:s1:hw', 'dup:s1']);
  assert.strictEqual(GB.compute(st).students[0].percent, null, 'an unreadable cell never becomes a grade silently');
  st.scheme.acks['bad:s1:hw'] = true;
  st.scheme.slots[0].dupPolicy = 'last';
  let res = GB.compute(st);
  assert.deepStrictEqual(blocks(), []);
  close(res.students[0].percent, 0); close(res.students[1].percent, 90);
  st.scheme.slots[0].dupPolicy = 'first'; close(GB.compute(st).students[1].percent, 70);
  st.scheme.slots[0].dupPolicy = 'max'; close(GB.compute(st).students[1].percent, 90);
  st.scheme.slots[0].dupPolicy = 'sum'; close(GB.compute(st).students[1].percent, 160);

  st.scheme.components[0].cols = [{ h: 'gone', max: null }];
  assert.deepStrictEqual(blocks(), ['lostcol:0']);
  st.scheme.components[0].cols = [{ h: 'hw', max: null }];
  st.scheme.components[0].weight = 90;
  assert.ok(GB.compute(st).issues.some(i => i.level === 'warn' && i.key.indexOf('wsum:') === 0));
  st.scheme.components[0].weight = 100;
  st.scheme.components.push({ id: 'X', name: 'X', type: 'formula', formula: 'Y + 1', weight: 0 }, { id: 'Y', name: 'Y', type: 'formula', formula: 'X', weight: 0 });
  assert.deepStrictEqual(blocks(), ['cycle']);
  st.scheme.components[2].formula = 'NOPE';
  assert.deepStrictEqual(blocks(), ['unknownvar:2']);
  st.scheme.components.length = 1;
  st.scheme.scale[3].min = 95;
  assert.ok(blocks().indexOf('scale-order:3') >= 0);
  st.scheme.scale = GB.defaultScale(); st.scheme.scale[11].min = 50;
  assert.deepStrictEqual(blocks(), ['scale-bottom']);
});

test('drop lowest and custom "out of"', () => {
  const sc = GB.blankScheme();
  sc.components = [{ id: 'Q', name: 'Quizzes', type: 'columns', slot: 's1', cols: [{ h: 'q1', max: 10 }, { h: 'q2', max: 20 }, { h: 'q3', max: 10 }], weight: 100, drop: 1, denom: null }];
  sc.export = [{ name: 'Grade', kind: 'percent', outOf: 100, isNew: true }];
  const st = baseState(sc, [['Student', 'ID'], ['    Points Possible', ''], ['One, S', '1']]);
  load(st, 's1', [['ID', 'q1', 'q2', 'q3'], ['1', '9', '4', '']]);
  let r = GB.compute(st).students[0];
  assert.deepStrictEqual(r.comps.Q.dropped, ['q3']); close(r.percent, 13 / 30 * 100);
  sc.components[0].drop = 0; sc.components[0].denom = 26;
  close(GB.compute(st).students[0].percent, 13 / 26 * 100);
});

test('count bonus: once per event when asked', () => {
  const sc = GB.blankScheme();
  sc.slots.push({ id: 'j', label: 'Sign-ins', keyHeaders: null, keyField: null, headerRow: null, dupPolicy: null, missingPolicy: null });
  sc.components = [{ id: 'HW', name: 'HW', type: 'columns', slot: 's1', cols: [{ h: 'hw', max: 10 }], weight: 100, drop: 0, denom: null }];
  sc.bonus.items = [{ id: 'b', name: 'Sessions', type: 'count', slot: 'j', cols: [], valueHeader: null, distinctHeader: null, scale: 4 }];
  sc.export = [{ name: 'Grade', kind: 'percent', outOf: 100, isNew: true }];
  const st = baseState(sc, [['Student', 'ID'], ['    Points Possible', ''], ['One, S', '1'], ['Two, S', '2']]);
  load(st, 's1', [['ID', 'hw'], ['1', '5'], ['2', '5']]);
  load(st, 'j', [['ID', 'Event'], ['1', 'A'], ['1', 'A'], ['1', 'B']]);
  let res = GB.compute(st);
  assert.strictEqual(res.blocking, 0, JSON.stringify(res.issues.filter(i => i.level === 'block')));
  close(res.students[0].bonus.total, 12); close(res.students[1].bonus.total, 0);
  sc.bonus.items[0].distinctHeader = 'Event';
  close(GB.compute(st).students[0].bonus.total, 8);
});

test('export: the Canvas file is the Canvas export with only the mapped grade cells changed', () => {
  const { st, res, d } = readySample();
  const ex = GB.buildCanvasCSV(st, res);
  const rows = GB.parseDelimited(ex.csv).rows;
  const mapped = [6, 8, 11, 13];                       // Homework, Best of midterms, Course grade %, Letter with bonus
  assert.strictEqual(rows.length, d.canvas.length, 'same number of rows');
  assert.deepStrictEqual(rows[0], d.canvas[0], 'same columns in the same order');
  assert.deepStrictEqual(rows[1], d.canvas[1], 'posting row untouched');
  assert.deepStrictEqual(rows[2], d.canvas[2], 'points row untouched');
  let changed = 0;
  rows.forEach((row, r) => {
    assert.strictEqual(row.length, d.canvas[r].length, 'row ' + r + ' keeps its width');
    row.forEach((cell, c) => {
      if (cell === d.canvas[r][c]) return;
      changed++;
      assert.ok(r >= 3 && r < 3 + 72 && mapped.indexOf(c) >= 0, 'only mapped grade cells of included students may change: row ' + r + ' column ' + c);
    });
  });
  assert.strictEqual(changed, 72 * 4, 'every included student gets exactly the four mapped cells');
  assert.deepStrictEqual(rows[3 + 72], d.canvas[3 + 72], 'the Canvas test student row is exactly as it was');
  assert.strictEqual(ex.count, 72); assert.deepStrictEqual(ex.skipped, []);
  rows.slice(3, 75).forEach((r, i) => {
    assert.ok(/^\d+(\.\d{1,2})?$/.test(r[6]) && /^\d+(\.\d{1,2})?$/.test(r[11]), 'plain numbers: ' + r[6] + ' ' + r[11]);
    assert.strictEqual(r[13], res.students[i].finalLetter);
    close(Number(r[6]), Number(GB.fmt(res.students[i].comps.HW.value * 30, 2)));
    close(Number(r[11]), Number(GB.fmt(res.students[i].percent, 2)));
  });
  const rec = GB.parseDelimited(GB.buildResultsCSV(st, res)).rows;
  assert.strictEqual(rec.length, 1 + 73);
});

test('export: new columns go at the far right, however the columns were mapped', () => {
  const { st } = readySample();
  st.scheme.export.reverse();
  st.scheme.export.unshift({ name: 'Bonus points', isNew: true, c: null, kind: 'bonus' });
  const d = GB.sampleData();
  const rows = GB.parseDelimited(GB.buildCanvasCSV(st, GB.compute(st)).csv).rows;
  const last = rows[0].length - 1;
  assert.deepStrictEqual(rows[0], d.canvas[0].concat(['Bonus points']));
  assert.strictEqual(rows[2][last], '', 'a bonus column has no points possible');
  assert.ok(/^\d+(\.\d+)?$/.test(rows[3][last]));
  assert.strictEqual(rows[3 + 72][last], '', 'nothing is written for the left-out test student');
});

test('export: a value that cannot be worked out is never written, the cell stays as Canvas had it', () => {
  const { st } = readySample();
  const col = st.files.gs.table.headers.indexOf('hw03');
  const row = GB.compute(st).links.gs.rowsByStudent.get(4)[0];
  st.files.gs.table.body[row][col] = 'see me';              // not a number, and not confirmed as zero
  const res = GB.compute(st);
  assert.ok(!res.ready && res.students[4].comps.HW.value === null);
  const ex = GB.buildCanvasCSV(st, res);
  assert.deepStrictEqual(ex.skipped, [4]); assert.strictEqual(ex.count, 71);
  const rows = GB.parseDelimited(ex.csv).rows;
  assert.strictEqual(rows[3 + 4][6], '', 'the homework cell is left as it was');
  assert.strictEqual(rows[3 + 4][11], '', 'and so is the course grade that depends on it');
  assert.ok(rows[3 + 5][6] !== '' && rows[3 + 5][11] !== '', 'other students are still written');
});

/* ---------- partial results: what can be worked out is worked out ---------- */
test('partial: without the final exam file, the other parts and their columns are still ready', () => {
  const { st } = sampleState();
  let res = GB.compute(st);
  res.links.gs.unmatched.forEach(r => { st.files.gs.manual[r] = -1; });
  res.links.jam.unmatched.forEach(r => { st.files.jam.manual[r] = -1; });
  st.scheme.slots[0].missingPolicy = 'zero'; st.excluded[72] = true; st.scheme.bonus.rule.bumpLowest = true;
  delete st.files.final;                                            // the final has not happened yet
  res = GB.compute(st);
  assert.ok(!res.ready && !res.gradeOk);
  assert.ok(res.issues.some(i => i.key === 'nofile:final' && i.level === 'block'));
  const s = res.students[1];
  assert.ok(s.comps.HW.value > 0 && s.comps.MT1.value > 0 && s.comps.MT2.value > 0, 'available parts are computed');
  assert.strictEqual(s.comps.FINAL, undefined); assert.strictEqual(s.comps.BEST, undefined, 'a formula that needs the final waits too');
  assert.strictEqual(s.percent, null); assert.strictEqual(s.letter, '', 'no letter from an incomplete grade');
  close(s.soFar.weight, 55); close(s.soFar.percent, (30 * s.comps.HW.value + 25 * s.comps.MT2.value) / 55 * 100);
  // export columns: HW ready, the others wait and say why
  assert.deepStrictEqual(res.columns.map(c => c.ready), [true, false, false, false]);
  assert.deepStrictEqual(res.readyColumns, [0]);
  assert.ok(res.columns[1].waiting.some(w => /final exam/i.test(w)), JSON.stringify(res.columns[1].waiting));
  const up = GB.buildCanvasCSV(st, res, res.readyColumns);
  const rows = GB.parseDelimited(up.csv).rows;
  assert.deepStrictEqual(rows[0], GB.sampleData().canvas[0], 'every Canvas column is still there');
  assert.strictEqual(up.count, 72); assert.deepStrictEqual(up.skipped, []);
  rows.slice(3, 75).forEach((r, i) => {
    close(Number(r[6]), Number(GB.fmt(res.students[i].comps.HW.value * 30, 2)));
    assert.strictEqual(r[8] + r[11] + r[13], '', 'columns that are waiting keep what Canvas had');
  });
  // counting the missing final as 0 fills every column, the way a spreadsheet with an empty final would
  st.scheme.slots[1].absentPolicy = 'zero'; st.scheme.acks['eletter:course letter (with bonus) (1008)'] = true;
  const z = GB.compute(st);
  assert.ok(z.ready && z.gradeOk, JSON.stringify(z.issues.filter(i => i.level !== 'info').map(i => i.key)));
  assert.ok(z.issues.some(i => i.key === 'absent:final' && i.level === 'info'));
  assert.deepStrictEqual(z.columns.map(c => c.ready), [true, true, true, true]);
  const zs = z.students[1];
  assert.strictEqual(zs.comps.FINAL.value, 0);
  close(zs.comps.BEST.value, Math.max(zs.comps.MT1.value, zs.comps.MT2.value / 2));
  close(zs.percent, 30 * zs.comps.HW.value + 15 * zs.comps.BEST.value + 25 * zs.comps.MT2.value);
  const zrows = GB.parseDelimited(GB.buildCanvasCSV(st, z, z.readyColumns).csv).rows;
  assert.ok(zrows.slice(3, 75).every(r => r[6] !== '' && r[8] !== '' && r[11] !== '' && r[13] !== ''), 'all four mapped columns are filled');
  // adding the final back completes everything, and the partial numbers did not change
  const hwBefore = s.comps.HW.value;
  const full = readySample().res;
  close(full.students[1].comps.HW.value, hwBefore);
  assert.deepStrictEqual(full.columns.map(c => c.ready), [true, true, true, true]);
  close(full.students[1].soFar.percent, full.students[1].percent);
});

test('partial: a column waits when something open touches it, and only then', () => {
  const { st } = sampleState();                                    // nothing answered yet
  const res = GB.compute(st);
  assert.deepStrictEqual(res.columns.map(c => c.ready), [false, false, false, false]);
  assert.ok(res.columns[0].waiting.some(w => /match nobody/.test(w)), 'homework waits for the unmatched Gradescope rows');
  // an unanswered question about the bonus does not hold up a column that never uses bonus
  const r2 = readySample(); r2.st.scheme.bonus.rule.bumpLowest = null;
  const res2 = GB.compute(r2.st);
  assert.ok(res2.issues.some(i => i.key === 'bump-lowest'));
  assert.deepStrictEqual(res2.columns.map(c => c.ready), [true, true, true, false], 'only the letter with bonus waits');
  // a broken information-only part does not block the course grade
  const r3 = readySample(); r3.st.scheme.components.find(c => c.id === 'MT1').weight = 0;
  r3.st.scheme.components.push({ id: 'EXTRA', name: 'Extra', type: 'columns', slot: 'gs', cols: [{ h: 'no such column', max: 10 }], weight: 0, drop: 0, denom: null });
  const res3 = GB.compute(r3.st);
  assert.ok(res3.gradeOk && res3.students[1].percent != null && !res3.ready);
});

test('excel: the workbook is a valid zip with the three sheets and plain-text cells', () => {
  const { st, res } = readySample();
  st.roster.students[0].name = '=HYPERLINK("http://x","click") & <b>';
  const res2 = GB.compute(st);
  const u8 = GB.buildXlsx(GB.buildResultsWorkbook(st, res2, 'today'));
  assert.ok(u8 instanceof Uint8Array && u8[0] === 0x50 && u8[1] === 0x4b);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), td = new TextDecoder();
  const eocd = u8.length - 22;
  assert.strictEqual(dv.getUint32(eocd, true), 0x06054b50);
  const count = dv.getUint16(eocd + 10, true); let off = dv.getUint32(eocd + 16, true);
  const files = {};
  for (let n = 0; n < count; n++) {
    assert.strictEqual(dv.getUint32(off, true), 0x02014b50);
    const size = dv.getUint32(off + 20, true), nlen = dv.getUint16(off + 28, true), lho = dv.getUint32(off + 42, true), crc = dv.getUint32(off + 16, true);
    const name = td.decode(u8.subarray(off + 46, off + 46 + nlen));
    const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
    const data = u8.subarray(start, start + size);
    assert.strictEqual(GB.crc32(data), crc, 'checksum of ' + name);
    files[name] = td.decode(data); off += 46 + nlen;
  }
  ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml'].forEach(n => assert.ok(files[n], n));
  assert.ok(/<sheet name="Grades"[^>]*\/><sheet name="Canvas upload"[^>]*\/><sheet name="Summary"/.test(files['xl/workbook.xml']));
  const g = files['xl/worksheets/sheet1.xml'];
  assert.ok(g.indexOf('=HYPERLINK(&quot;http://x&quot;,&quot;click&quot;) &amp; &lt;b&gt;') > 0, 'hostile name is escaped text');
  assert.ok(!/<f>/.test(g), 'no formulas are written');
  assert.strictEqual((g.match(/<row /g) || []).length, 1 + 73);
  assert.ok(/<c r="[A-Z]+2"><v>[\d.]+<\/v><\/c>/.test(g), 'percentages are real numbers');
  assert.ok(/<c r="C2"[^>]*t="inlineStr"/.test(g), 'IDs stay text so leading zeros survive');
  assert.strictEqual(GB.crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

/* ---------- hostile or broken data: nothing in a file is ever executed ---------- */
function tiny(comps, sheet, canvas) {
  const sc = GB.blankScheme();
  sc.components = comps;
  sc.export = [{ name: 'Grade', kind: 'percent', outOf: 100, isNew: true }];
  const st = baseState(sc, canvas || [['Student', 'ID'], ['    Points Possible', ''], ['One, S', '1'], ['Two, S', '2']]);
  load(st, 's1', sheet);
  return st;
}
const part = (id, h, weight, max) => ({ id, name: id, type: 'columns', slot: 's1', cols: [{ h, max: max === undefined ? 10 : max }], weight, drop: 0, denom: null });
const blocksOf = r => r.issues.filter(i => i.level === 'block').map(i => i.key).sort();
const warnsOf = r => r.issues.filter(i => i.level === 'warn').map(i => i.key).sort();

test('zero rules: a blank, a dash and a student with no row all count as 0', () => {
  const st = tiny([part('HW', 'hw', 100)], [['ID', 'hw', 'hw - Max Points'], ['1', '-', '10'], ['2', '—', '10'], ['3', '', '10'], ['4', '7', '10'], ['5', '--', '10']],
    [['Student', 'ID'], ['    Points Possible', ''], ['One, S', '1'], ['Two, S', '2'], ['Three, S', '3'], ['Four, S', '4'], ['Five, S', '5'], ['Six, S', '6']]);
  const r = GB.compute(st);
  assert.deepStrictEqual(blocksOf(r), [], 'nothing blocks');
  assert.deepStrictEqual(r.students.map(x => x.percent), [0, 0, 0, 70, 0, 0]);
  assert.ok(r.issues.some(i => i.key === 'missing:s1' && i.level === 'info' && i.students.length === 1), 'the student with no row is reported');
  assert.ok(/counted as zero/.test(r.students[5].comps.HW.note));
  assert.ok(r.ready);
  const rows = GB.parseDelimited(GB.buildCanvasCSV(st, r).csv).rows;
  assert.deepStrictEqual(rows.slice(2).map(x => x[2]), ['0', '0', '0', '70', '0', '0'], 'they are written as 0, not left blank');
  // but text that only looks a bit like a dash is still not a number
  const st2 = tiny([part('HW', 'hw', 100)], [['ID', 'hw'], ['1', '-x'], ['2', '7']]);
  assert.deepStrictEqual(blocksOf(GB.compute(st2)), ['bad:s1:hw']);
});

test('hostile: numbers that overflow are not numbers', () => {
  ['1e999', '-1e999', '9'.repeat(400), '1e309'].forEach(s => assert.ok(Number.isNaN(GB.num(s)), s.slice(0, 12)));
  assert.strictEqual(GB.num('1e2'), 100); assert.strictEqual(GB.num('1e308'), 1e308);
});

test('hostile: formula-looking or overflowing score cells block, and never become a grade', () => {
  for (const cell of ['Max(100,score)', '=MAX(100,A1)', '=100', '=1+1', '=HYPERLINK("http://x","y")', '1e999', '100%', '1,000', '0x64', 'Infinity', 'NaN', '@SUM(A1:A9)', '+cmd|calc']) {
    const st = tiny([part('HW', 'hw', 100)], [['ID', 'hw'], ['1', cell], ['2', '7']]);
    const r = GB.compute(st);
    assert.deepStrictEqual(blocksOf(r), ['bad:s1:hw'], cell);
    assert.strictEqual(r.students[0].percent, null, cell + ' must not produce a grade');
    assert.strictEqual(r.students[0].letter, '', cell);
    close(r.students[1].percent, 70);
    assert.ok(!r.ready);
    assert.deepStrictEqual(GB.buildCanvasCSV(st, r).skipped, [0], cell + ' student is not written');
  }
});

test('hostile: negative scores and scores above the maximum must be confirmed', () => {
  const st = tiny([part('HW', 'hw', 100)], [['ID', 'hw'], ['1', '100000'], ['2', '-50']]);
  let r = GB.compute(st);
  assert.deepStrictEqual(warnsOf(r), ['neg:HW:1', 'overcell:HW:1']);
  assert.ok(!r.ready, 'not ready until someone has looked');
  st.scheme.acks['neg:HW:1'] = true; st.scheme.acks['overcell:HW:1'] = true;
  r = GB.compute(st);
  assert.ok(r.ready); close(r.students[0].percent, 1000000); close(r.students[1].percent, -500);
  assert.strictEqual(r.students[0].letter, 'A'); assert.strictEqual(r.students[1].letter, 'F');
});

test('hostile: negative or oversized bonus must be confirmed', () => {
  const st = tiny([part('HW', 'hw', 100)], [['ID', 'hw', 'extra', 'extra - Max Points', 'gift'], ['1', '5', '9', '2', '-3'], ['2', '5', '1', '2', '4']]);
  st.scheme.bonus.items = [{ id: 'b1', name: 'Extra', type: 'columns', slot: 's1', cols: ['extra'], scale: 1 }, { id: 'b2', name: 'Gift', type: 'lookup', slot: 's1', valueHeader: 'gift', cols: [], scale: 1 }];
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['bneg:b2:1', 'bover:b1:1']);
});

test('hostile: columns and parts named like JavaScript internals behave like any other name', () => {
  const t = GB.makeTable([['SID', 'constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf'], ['a', '1', '2', '3', '4', '5']], 1);
  assert.deepStrictEqual(t.headers, ['SID', 'constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']);
  const an = GB.analyzeSource(t);
  assert.strictEqual(an.byHeader.isPrototypeOf, undefined, 'no inherited keys');
  assert.strictEqual(an.byHeader['__proto__'].header, '__proto__');
  const st = tiny([part('toString', '__proto__', 50), part('hasOwnProperty', 'constructor', 50)], [['ID', '__proto__', 'constructor'], ['1', '9', '7'], ['2', '4', '4']]);
  const r = GB.compute(st);
  assert.deepStrictEqual(blocksOf(r), []); close(r.students[0].percent, 80); close(r.students[1].percent, 40);
  for (const id of ['constructor', '__proto__', 'prototype', 'max', 'AVG']) {
    assert.ok(blocksOf(GB.compute(tiny([part(id, 'hw', 100)], [['ID', 'hw'], ['1', '9'], ['2', '4']]))).some(k => k.indexOf('badid') === 0), id + ' is reserved');
  }
});

test('hostile: formulas cannot crash the calculation', () => {
  const run = f => GB.compute(tiny([part('HW', 'hw', 100), { id: 'F', name: 'F', type: 'formula', formula: f, weight: 0 }], [['ID', 'hw'], ['1', '9'], ['2', '4']]));
  assert.deepStrictEqual(blocksOf(run('toString + constructor + __proto__')), ['unknownvar:1']);
  assert.deepStrictEqual(blocksOf(run('('.repeat(20000) + '1' + ')'.repeat(20000))), ['formula:1']);
  assert.deepStrictEqual(blocksOf(run('('.repeat(200) + '1' + ')'.repeat(200))), ['formula:1'], 'nested too deeply');
  assert.deepStrictEqual(blocksOf(run('-'.repeat(300) + '1')), ['formula:1']);
  assert.deepStrictEqual(blocksOf(run('alert(1)')), ['formula:1'], 'only max, min, avg and sum are functions');
  assert.deepStrictEqual(blocksOf(run('HW; process.exit()')), ['formula:1']);
  assert.deepStrictEqual(blocksOf(run('HW / (HW - HW)')), ['feval:F'], 'division by zero is reported');
  assert.deepStrictEqual(blocksOf(run('max(HW, 0.5)')), []);
});

test('hostile: formula-like names are flagged, and neutralised in the results file', () => {
  const canvas = [['Student', 'ID', 'Section'], ['    Points Possible', '', ''], ['=HYPERLINK("http://x","click")', '1', '@SUM(1)'], ['+cmd|calc', '2', 'A'], ['Fine, Name', '3', '-12']];
  const st = tiny([part('HW', 'hw', 100)], [['ID', 'hw'], ['1', '9'], ['2', '4'], ['3', '6']], canvas);
  let r = GB.compute(st);
  assert.deepStrictEqual(warnsOf(r), ['formula-text:2'], 'two students; a plain number like -12 is not a formula');
  st.scheme.acks['formula-text:2'] = true;
  r = GB.compute(st);
  const rec = GB.parseDelimited(GB.buildResultsCSV(st, r)).rows;
  assert.strictEqual(rec[1][0], "'=HYPERLINK(\"http://x\",\"click\")"); assert.strictEqual(rec[1][4], "'@SUM(1)");
  assert.strictEqual(rec[2][0], "'+cmd|calc"); assert.strictEqual(rec[3][0], 'Fine, Name'); assert.strictEqual(rec[3][4], '-12');
  rec.slice(1).forEach(row => row.forEach(cell => assert.ok(!/^[=+@]/.test(cell), 'no cell starts a formula: ' + cell)));
  const up = GB.parseDelimited(GB.buildCanvasCSV(st, r).csv).rows;
  assert.strictEqual(up[2][0], '=HYPERLINK("http://x","click")', 'the Canvas file keeps identity cells exactly as Canvas wrote them');
});

test('hostile: two columns with the same name must be confirmed', () => {
  const st = tiny([part('HW', 'hw', 100)], [['ID', 'hw', 'hw'], ['1', '9', '0'], ['2', '4', '10']]);
  const r = GB.compute(st);
  assert.deepStrictEqual(warnsOf(r), ['dupcol:HW:hw']);
  close(r.students[0].percent, 90, 'the first column keeps the name');
});

test('hostile: random garbage never throws and never yields a grade from a non-number', () => {
  const junk = ['', ' ', '=1+1', 'Max(100,score)', '1e999', '-1', '0', '10', '7.5', 'NaN', 'null', 'undefined', '<img src=x onerror=alert(1)>', '"', "'", ',', '\n', '\t', '__proto__', 'constructor',
    '9'.repeat(50), '١٢', '1.2.3', '+5', '5-', '\u0000', 'true', '[object Object]', '${1+1}', '{{7*7}}', "'; DROP TABLE students;--"];
  let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pick = () => junk[Math.floor(rnd() * junk.length)];
  for (let n = 0; n < 300; n++) {
    const head = ['ID', pick() || 'hw', 'hw2'];
    const rows = [head]; for (let i = 1; i <= 4; i++) rows.push([rnd() < 0.8 ? String(i) : pick(), pick(), pick()]);
    const canvas = [['Student', 'ID'], ['    Points Possible', '']]; for (let i = 1; i <= 4; i++) canvas.push([pick() || 'S' + i, String(i)]);
    let st, r;
    assert.doesNotThrow(() => {
      st = tiny([part('HW', GB.makeTable(rows, 1).headers[1], 60), part('H2', 'hw2', 40), { id: 'F', name: 'F', type: 'formula', formula: rnd() < 0.5 ? pick() : 'max(HW, H2)', weight: 0 }], rows, canvas);
      r = GB.compute(st); GB.buildCanvasCSV(st, r); GB.buildResultsCSV(st, r);
    }, 'round ' + n);
    r.students.forEach(s => { if (s.percent != null) assert.ok(Number.isFinite(s.percent), 'round ' + n + ' gave ' + s.percent); });
  }
});

/* ---------- files saved by earlier versions must keep opening ---------- */
// test/fixtures holds real files, saved by clicking Save setup / Save work in each released version of the
// page (named by the commit they came from), with the made-up sample class. Never edit them: add new ones.
const fs = require('fs');
const FIX = path.join(__dirname, 'fixtures');
const fixture = name => JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8'));
const RELEASES = ['8706b52', '1ce7304', 'c510553', '9229007', 'e0d8386', '38a5d22'];
const EXPECTED = fixture('expected_sample.json');

/** Rebuild the page's state from a saved session, the way the page does when it opens one. */
function stateFromSession(x) {
  const rosterTable = GB.makeTable(x.rosterRows, 1);
  const st = { rosterTable, roster: GB.analyzeCanvas(rosterTable), files: {}, excluded: Object.assign({}, x.excluded), scheme: x.scheme };
  Object.keys(x.files).forEach(id => {
    const slot = x.scheme.slots.find(q => q.id === id);
    if (!slot) return;
    const table = GB.makeTable(x.files[id].rows, slot.headerRow == null ? null : slot.headerRow);
    st.files[id] = { name: x.files[id].name, table, an: GB.analyzeSource(table), manual: x.files[id].manual };
  });
  GB.relinkExport(st.scheme, st.roster);
  return st;
}
function sameAsExpected(res, label) {
  assert.strictEqual(res.students.length, EXPECTED.length, label);
  res.students.forEach((r, i) => {
    const e = EXPECTED[i];
    assert.strictEqual(r.ids.sisLoginId, e.login, label + ' student ' + i);
    assert.strictEqual(!!r.excluded, e.excluded, label + ' ' + e.login + ' left out');
    if (e.excluded) return;
    close(r.percent, e.percent, label + ' ' + e.login + ' percent');
    close(r.bonus.total, e.bonus, label + ' ' + e.login + ' bonus');
    assert.strictEqual(r.letter, e.letter, label + ' ' + e.login + ' letter');
    assert.strictEqual(r.finalLetter, e.final, label + ' ' + e.login + ' final letter');
  });
}

test('compat: a setup file from every released version opens and grades the class the same way', () => {
  RELEASES.forEach(sha => {
    const raw = fixture('setup_' + sha + '.json'), before = JSON.stringify(raw);
    const got = GB.readSetup(raw);
    assert.strictEqual(JSON.stringify(raw), before, sha + ': reading does not change the file contents');
    assert.deepStrictEqual(got.notes, [], sha);
    const sc = got.scheme;
    assert.deepStrictEqual(sc.slots.map(x => x.id), ['gs', 'final', 'sec', 'jam'], sha);
    assert.deepStrictEqual(sc.components.map(c => c.id + ':' + c.weight), ['HW:30', 'MT1:0', 'MT2:25', 'FINAL:30', 'BEST:15'], sha);
    assert.strictEqual(sc.bonus.rule.threshold, 30); assert.strictEqual(sc.bonus.rule.bumpLowest, true); assert.strictEqual(sc.export.length, 8);
    assert.deepStrictEqual(sc.acks, {}, sha + ': confirmations are not carried into a new term');
    // use it on this term's files: the saved column choices and match columns still apply
    const d = GB.sampleData();
    const st = stateFromSession({ rosterRows: d.canvas, excluded: { 72: true }, scheme: sc,
      files: { gs: { name: 'a', rows: d.gradescope, manual: {} }, final: { name: 'b', rows: d.final, manual: {} }, sec: { name: 'c', rows: d.sections, manual: {} }, jam: { name: 'd', rows: d.jam, manual: {} } } });
    assert.ok(sc.export.every(e => e.c != null), sha + ': every saved Canvas column was found again');
    let res = GB.compute(st);
    assert.deepStrictEqual(blocksOf(res), ['unmatched:gs', 'unmatched:jam'], sha + ': only this term\'s data questions are open');
    res.links.gs.unmatched.forEach(r => { st.files.gs.manual[r] = -1; });
    res.links.jam.unmatched.forEach(r => { st.files.jam.manual[r] = -1; });
    warnsOf(GB.compute(st)).forEach(k => { st.scheme.acks[k] = true; });
    res = GB.compute(st);
    assert.ok(res.ready, sha + ' ' + JSON.stringify(res.issues.filter(i => i.level !== 'info').map(i => i.key)));
    sameAsExpected(res, 'setup ' + sha);
  });
});

test('compat: work files and autosaved sessions from released versions reopen with identical grades', () => {
  ['work_9229007.json', 'work_e0d8386.json', 'work_38a5d22.json', 'autosave_1ce7304.json', 'autosave_e0d8386.json', 'autosave_38a5d22.json'].forEach(name => {
    const got = GB.readWork(fixture(name));
    assert.deepStrictEqual(got.notes, [], name);
    const x = got.session;
    assert.strictEqual(x.step, 'review', name + ': it reopens on the step it was saved on');
    assert.deepStrictEqual(Object.keys(x.files), ['gs', 'final', 'sec', 'jam'], name);
    assert.deepStrictEqual(x.excluded, { 72: true }, name);
    assert.strictEqual(Object.keys(x.files.gs.manual).length, 2, name + ': rows marked as not in the class are remembered');
    const res = GB.compute(stateFromSession(x));
    assert.ok(res.ready, name + ' ' + JSON.stringify(res.issues.filter(i => i.level !== 'info').map(i => i.key)));
    assert.strictEqual(res.stats.graded, 72, name);
    sameAsExpected(res, name);
  });
});

test('compat: what this version saves reads back unchanged, and keeps the fields older versions look for', () => {
  const { st } = readySample();
  const packed = JSON.parse(JSON.stringify(GB.packSetup(st.scheme)));
  assert.strictEqual(packed.app, 'grade-transfer-setup'); assert.strictEqual(packed.v, GB.FILE_FORMAT); assert.strictEqual(packed.savedWith, GB.VERSION);
  assert.ok(Array.isArray(packed.slots) && Array.isArray(packed.components), 'the first release only checked for these two lists');
  const again = GB.readSetup(packed).scheme;
  assert.deepStrictEqual(again.components, GB.readSetup(st.scheme).scheme.components);
  assert.strictEqual(again.app, undefined); assert.strictEqual(again.savedWith, undefined);
  assert.deepStrictEqual(GB.readSetup(JSON.parse(JSON.stringify(GB.packSetup(again)))).scheme, again, 'saving and loading twice changes nothing');
  const d = GB.sampleData();
  const snap = { at: 5, step: 'export', rosterName: 'c.csv', rosterRows: d.canvas, excluded: { 72: true }, scheme: st.scheme,
    files: { gs: { name: 'g', rows: d.gradescope, manual: st.files.gs.manual }, final: { name: 'f', rows: d.final, manual: {} }, sec: { name: 's', rows: d.sections, manual: {} }, jam: { name: 'j', rows: d.jam, manual: st.files.jam.manual } } };
  const work = JSON.parse(JSON.stringify(GB.packWork(snap)));
  assert.strictEqual(work.app, 'grade-transfer-work'); assert.strictEqual(work.v, GB.FILE_FORMAT);
  const back = GB.readWork(work).session;
  assert.deepStrictEqual(back.scheme.acks, st.scheme.acks, 'a work file keeps its confirmations');
  const res = GB.compute(stateFromSession(back));
  assert.ok(res.ready); sameAsExpected(res, 'round trip');
});

test('compat: sparse, newer and wrong files are handled without guessing or crashing', () => {
  // the least a setup can contain: everything else is filled in, and the page then asks for what is missing
  const tinySetup = GB.readSetup({ slots: [{ id: 's1' }], components: [{ id: 'A' }] }).scheme;
  assert.strictEqual(tinySetup.slots[0].label, 's1'); assert.deepStrictEqual(tinySetup.components[0].cols, []);
  assert.strictEqual(tinySetup.components[0].weight, ''); assert.strictEqual(tinySetup.bonus.rule.mode, 'none');
  assert.strictEqual(tinySetup.scale.length, 12); assert.strictEqual(tinySetup.exportDecimals, 2); assert.strictEqual(tinySetup.nearMargin, 0.5);
  const st = baseState(tinySetup, [['Student', 'ID'], ['    Points Possible', ''], ['One, S', '1']]);
  assert.doesNotThrow(() => GB.compute(st));
  assert.ok(blocksOf(GB.compute(st)).some(k => k.indexOf('weight:') === 0), 'a missing weight is asked for, not assumed');
  // older spelling tolerated: columns given as plain names
  assert.deepStrictEqual(GB.readSetup({ slots: [{ id: 's1' }], components: [{ id: 'A', cols: ['hw1', { h: 'hw2', max: 5 }, 7, null] }] }).scheme.components[0].cols, [{ h: 'hw1', max: null }, { h: 'hw2', max: 5 }]);
  // a file from a newer version opens with a warning; what it does not understand is kept or neutralised
  const future = GB.readSetup({ v: 99, slots: [{ id: 's1', hologram: true }], components: [], export: [{ name: 'X', kind: 'hologram' }], shinyNewThing: { a: 1 } });
  assert.ok(future.notes.length >= 2 && /newer version/.test(future.notes[0]), JSON.stringify(future.notes));
  assert.strictEqual(future.scheme.slots[0].hologram, true); assert.deepStrictEqual(future.scheme.shinyNewThing, { a: 1 });
  assert.strictEqual(future.scheme.export[0].kind, 'none');
  // the wrong kind of file says which button to use
  assert.throws(() => GB.readSetup(fixture('work_e0d8386.json')), /Open work/);
  assert.throws(() => GB.readWork(fixture('setup_e0d8386.json')), /Load setup/);
  [null, 5, 'x', [], {}, { slots: 5, components: [] }, { slots: [{ id: '__proto__' }], components: [] }, { slots: [{ id: 'a' }, { id: 'a' }], components: [] }].forEach(v => assert.throws(() => GB.readSetup(v), Error, JSON.stringify(v)));
  [null, {}, { scheme: 5 }, { scheme: { slots: [], components: [] }, rosterRows: 'no' }, { scheme: { slots: [], components: [] }, files: { s1: { rows: 7 } } }, { scheme: { slots: [], components: [] }, files: { constructor: { rows: [] } } }]
    .forEach(v => assert.throws(() => GB.readWork(v), Error, JSON.stringify(v)));
  // a setup forgets one term's answers; a work file keeps them
  const withAnswers = { slots: [{ id: 's1', absentPolicy: 'zero' }], components: [], acks: { 'wsum:95': true }, export: [{ name: 'HW (5)', kind: 'percent', c: 9 }] };
  const asSetup = GB.readSetup(withAnswers).scheme, asWork = GB.readWork({ scheme: withAnswers }).session.scheme;
  assert.deepStrictEqual([asSetup.acks, asSetup.slots[0].absentPolicy, asSetup.export[0].c], [{}, null, null]);
  assert.deepStrictEqual([asWork.acks, asWork.slots[0].absentPolicy, asWork.export[0].c], [{ 'wsum:95': true }, 'zero', 9]);
  // numbers saved by a spreadsheet as numbers come back as text cells
  assert.deepStrictEqual(GB.readWork({ scheme: { slots: [], components: [] }, rosterRows: [['Student', 'ID'], ['A, B', 7, null]] }).session.rosterRows, [['Student', 'ID'], ['A, B', '7', '']]);
});

test('not done yet: a missing file leaves placeholders instead of zeros', () => {
  const { st, d } = readySample();
  delete st.files.final;
  st.scheme.slots[1].absentPolicy = 'pending';
  const res = GB.compute(st);
  assert.deepStrictEqual(blocksOf(res), [], 'marking it as not done yet answers the question');
  assert.ok(res.issues.some(i => i.key === 'absent:final' && i.level === 'info' && /not done yet/.test(i.title)));
  assert.deepStrictEqual(res.notDone, ['Gradescope: final exam']);
  assert.deepStrictEqual(res.columns.map(c => [c.ready, !!c.pending]), [[true, false], [false, true], [false, true], [false, true]]);
  assert.ok(/not done yet/.test(res.columns[1].waiting[0]));
  assert.ok(!res.ready && res.readyExceptNotDone, 'nothing is open, only the final is outstanding');
  const s1 = res.students[1];
  assert.strictEqual(s1.percent, null); assert.strictEqual(s1.letter, '', 'no letter while the final is not done');
  assert.ok(s1.soFar.percent > 0 && s1.soFar.weight === 55);
  const rows = GB.parseDelimited(GB.buildCanvasCSV(st, res, res.readyColumns).csv).rows;
  rows.slice(3, 75).forEach((r, i) => {
    assert.ok(r[6] !== '', 'homework is filled in');
    assert.deepStrictEqual([r[8], r[11], r[13]], [d.canvas[3 + i][8], d.canvas[3 + i][11], d.canvas[3 + i][13]], 'not-done columns keep the placeholder from the Canvas export, not a 0');
  });
  // counting it as 0 instead is still possible, and is a different result
  st.scheme.slots[1].absentPolicy = 'zero';
  const z = GB.compute(st);
  assert.ok(z.ready && !z.readyExceptNotDone && z.students[1].percent != null);
  // when the file arrives, the choice no longer matters
  const full = readySample(); full.st.scheme.slots[1].absentPolicy = 'pending';
  const done = GB.compute(full.st);
  assert.ok(done.ready && !done.issues.some(i => i.key === 'absent:final')); sameAsExpected(done, 'final added');
});

console.log(process.exitCode ? 'SOME TESTS FAILED' : 'all ' + passed + ' tests passed');
