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
/** Answer yes to an open question the way the page does: the answer is stored with what it was about. */
function yes(st, key) { const is = GB.compute(st).issues.find(i => i.key === key); assert.ok(is, 'there is no question ' + key); st.scheme.acks[key] = GB.ackValue(is); }
function yesAll(st) { for (let k = 0; k < 5; k++) { const w = GB.compute(st).issues.filter(i => i.level === 'warn'); if (!w.length) return; w.forEach(i => { st.scheme.acks[i.key] = GB.ackValue(i); }); } }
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
  assert.ok(keysOf('warn').indexOf('missing:gs:1:2') >= 0, 'a zero for a student, in a file that also has rows matching nobody, must be confirmed');
  assert.ok(keysOf('info').indexOf('missing:final') >= 0, 'with no stray rows a note is enough');
  assert.ok(!res.ready);
  // answer them
  res.links.gs.unmatched.forEach(r => { st.files.gs.manual[r] = -1; });
  res.links.jam.unmatched.forEach(r => { st.files.jam.manual[r] = -1; });
  res = GB.compute(st);
  assert.deepStrictEqual(keysOf('block'), ['bump-lowest'], 'now it asks about lifting the lowest letter');
  assert.deepStrictEqual(keysOf('warn'), ['eletter:course letter (with bonus) (1008)', 'missing:gs:1:2', 'missing:jam:28:1', 'test-student']);
  st.scheme.bonus.rule.bumpLowest = true; st.excluded[72] = true; yes(st, 'eletter:course letter (with bonus) (1008)'); yes(st, 'missing:gs:1:2'); yes(st, 'missing:jam:28:1');
  res = GB.compute(st);
  assert.strictEqual(res.blocking, 0); assert.strictEqual(res.toConfirm, 0); assert.ok(res.ready);
});

function readySample() {
  const { st, d } = sampleState();
  let res = GB.compute(st);
  res.links.gs.unmatched.forEach(r => { st.files.gs.manual[r] = -1; });
  res.links.jam.unmatched.forEach(r => { st.files.jam.manual[r] = -1; });
  st.scheme.slots[0].missingPolicy = 'zero'; st.scheme.slots[1].missingPolicy = 'zero';
  st.scheme.bonus.rule.bumpLowest = true; st.excluded[72] = true;
  yesAll(st);                                                    // confirm everything that asks for a yes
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
  yes(st, 'bad:s1:hw');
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
  st.scheme.slots[0].missingPolicy = 'zero'; st.excluded[72] = true; st.scheme.bonus.rule.bumpLowest = true; yes(st, 'missing:gs:1:2'); yes(st, 'missing:jam:28:1');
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
  st.scheme.slots[1].absentPolicy = 'zero'; yes(st, 'eletter:course letter (with bonus) (1008)');
  assert.deepStrictEqual(GB.compute(st).issues.filter(i => i.level === 'warn').map(i => i.key), ['absent:final'], 'zeros for a graded file are a decision that has to be confirmed');
  yes(st, 'absent:final');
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
  for (const cell of ['Max(100,score)', '=MAX(100,A1)', '=100', '=1+1', '=HYPERLINK("http://x","y")', '1e999', '100%%', '=100%', '1,000', '0x64', 'Infinity', 'NaN', '@SUM(A1:A9)', '+cmd|calc']) {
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
  yes(st, 'neg:HW:1'); yes(st, 'overcell:HW:1');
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
  yes(st, 'formula-text:2');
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
const RELEASES = ['8706b52', '1ce7304', 'c510553', '9229007', 'e0d8386', '38a5d22', '6c3273f', 'e11fb08'];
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
    yesAll(st);
    res = GB.compute(st);
    assert.ok(res.ready, sha + ' ' + JSON.stringify(res.issues.filter(i => i.level !== 'info').map(i => i.key)));
    sameAsExpected(res, 'setup ' + sha);
  });
});

test('compat: work files and autosaved sessions from released versions reopen with identical grades', () => {
  // Files saved from v1.6.0 on store each confirmation together with what it was about, so they reopen with nothing to ask.
  const V16 = ['work_6c3273f.json', 'autosave_6c3273f.json', 'work_e11fb08.json', 'autosave_e11fb08.json'];
  ['work_9229007.json', 'work_e0d8386.json', 'work_38a5d22.json', 'autosave_1ce7304.json', 'autosave_e0d8386.json', 'autosave_38a5d22.json'].concat(V16).forEach(name => {
    const got = GB.readWork(fixture(name));
    assert.deepStrictEqual(got.notes, [], name);
    const x = got.session;
    assert.strictEqual(x.step, V16.indexOf(name) >= 0 ? 'export' : 'review', name + ': it reopens on the step it was saved on');
    assert.deepStrictEqual(Object.keys(x.files), ['gs', 'final', 'sec', 'jam'], name);
    assert.deepStrictEqual(x.excluded, { 72: true }, name);
    assert.strictEqual(Object.keys(x.files.gs.manual).length, 2, name + ': rows marked as not in the class are remembered');
    const st = stateFromSession(x);
    let res = GB.compute(st);
    // Sessions saved before v1.6 never confirmed the zeros of students with no row. They reopen with those two
    // questions and nothing else. Sessions saved by v1.6.0 or later carry the answers and reopen ready.
    const open = res.issues.filter(i => i.level !== 'info').map(i => i.level + ' ' + i.key).sort();
    if (V16.indexOf(name) >= 0) { assert.deepStrictEqual(open, [], name + ': every answer is still there'); assert.ok(res.ready, name); }
    else assert.deepStrictEqual(open, ['warn missing:gs:1:2', 'warn missing:jam:28:1'], name + ': only the two safety questions that older versions did not ask');
    yesAll(st);
    res = GB.compute(st);
    assert.ok(res.ready, name + ' ' + JSON.stringify(res.issues.filter(i => i.level !== 'info').map(i => i.key)));
    assert.strictEqual(res.stats.graded, 72, name);
    sameAsExpected(res, name);
  });
});

test('compat: a setup and a work file saved by v1.7.1 with a custom bonus rule and a custom export keep both', () => {
  // The same sample class, saved after switching the bonus to custom rules (BONUS > 30, one step, lowest letter: yes)
  // and building an export with a formula column and a condition on the rows. The grades are the same as ever.
  const checkScheme = (sc, name) => {
    assert.strictEqual(sc.bonus.rule.mode, 'custom', name); assert.strictEqual(sc.bonus.rule.combine, 'all', name);
    assert.deepStrictEqual(sc.bonus.rule.rules, [{ id: 'r1', name: 'Bonus above 30', when: 'BONUS > 30', then: 'up', steps: 1, amount: '', letter: '', lowest: true }], name);
    assert.strictEqual(sc.bonus.items[0].key, 'HANDOUTS', name);
    assert.strictEqual(sc.reports.length, 1, name);
    const rep = sc.reports[0];
    assert.strictEqual(rep.rows, 'when', name); assert.strictEqual(rep.when, 'GRADE < 70% or FINAL = 0', name);
    assert.deepStrictEqual(rep.columns[rep.columns.length - 1], { kind: 'formula', ref: '', col: '', title: 'Passed final with handouts', formula: 'FINAL >= 60% and HANDOUTS >= 10', text: '', as: 'number' }, name);
  };
  const export_ = (st, res, name) => {
    const b = GB.buildReport(st, res, st.scheme.reports[0]);
    assert.deepStrictEqual(b.errors, [], name);
    assert.strictEqual(b.head[b.head.length - 1], 'Passed final with handouts', name);
    assert.ok(b.rows.length > 0 && b.rows.length < 72, name + ': only the students who meet the condition');
    assert.ok(b.rows.every(r => r[b.head.length - 1] === 'yes' || r[b.head.length - 1] === 'no'), name);
  };
  // the work file reopens ready, with nothing to ask
  let raw = fixture('work_e11fb08_custom.json'), before = JSON.stringify(raw);
  let got = GB.readWork(raw);
  assert.strictEqual(JSON.stringify(raw), before, 'reading does not change the file contents');
  assert.deepStrictEqual(got.notes, []);
  checkScheme(got.session.scheme, 'work');
  let st = stateFromSession(got.session), res = GB.compute(st);
  assert.deepStrictEqual(res.issues.filter(i => i.level !== 'info').map(i => i.key), [], 'every answer is still there');
  assert.ok(res.ready); sameAsExpected(res, 'custom work'); export_(st, res, 'work');
  // the setup file, used on this term's files
  raw = fixture('setup_e11fb08_custom.json'); before = JSON.stringify(raw);
  got = GB.readSetup(raw);
  assert.strictEqual(JSON.stringify(raw), before); assert.deepStrictEqual(got.notes, []);
  checkScheme(got.scheme, 'setup');
  const d = GB.sampleData();
  st = stateFromSession({ rosterRows: d.canvas, excluded: { 72: true }, scheme: got.scheme,
    files: { gs: { name: 'a', rows: d.gradescope, manual: {} }, final: { name: 'b', rows: d.final, manual: {} }, sec: { name: 'c', rows: d.sections, manual: {} }, jam: { name: 'd', rows: d.jam, manual: {} } } });
  res = GB.compute(st);
  assert.deepStrictEqual(blocksOf(res), ['unmatched:gs', 'unmatched:jam'], 'only this term\'s data questions are open');
  res.links.gs.unmatched.forEach(r => { st.files.gs.manual[r] = -1; });
  res.links.jam.unmatched.forEach(r => { st.files.jam.manual[r] = -1; });
  yesAll(st);
  res = GB.compute(st);
  assert.ok(res.ready, JSON.stringify(res.issues.filter(i => i.level !== 'info').map(i => i.key)));
  sameAsExpected(res, 'custom setup'); export_(st, res, 'setup');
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
  yesAll(st);
  const z = GB.compute(st);
  assert.ok(z.ready && !z.readyExceptNotDone && z.students[1].percent != null);
  // when the file arrives, the choice no longer matters
  const full = readySample(); full.st.scheme.slots[1].absentPolicy = 'pending';
  const done = GB.compute(full.st);
  assert.ok(done.ready && !done.issues.some(i => i.key === 'absent:final')); sameAsExpected(done, 'final added');
});

/* ---------- findings of the independent review: each one must stay fixed ---------- */
const CANVAS3 = [['Student', 'ID', 'SIS User ID', 'SIS Login ID'], ['    Points Possible', '', '', ''], ['Smith, John', '1', '11', 'jsmith'], ['Smith, Jane', '2', '22', 'jsmith2'], ['Poe, Ann', '3', '33', 'apoe']];

test('review F1: a match on the part of an email before the @ is never treated as exact', () => {
  // Jane uses a personal address whose first part happens to be John's login
  const sheet = [['Name', 'Email', 'hw', 'hw - Max Points'], ['Jane', 'jsmith@gmail.com', '95', '100'], ['Ann', 'apoe@school.edu', '70', '100']];
  const st = tiny([part('HW', 'hw', 100, null)], sheet, CANVAS3);
  st.scheme.slots[0].keyHeaders = ['Email']; st.scheme.slots[0].keyField = 'sisLoginId';
  const r = GB.compute(st);
  assert.ok(!r.ready, 'it must not say Ready');
  assert.strictEqual(r.links.s1.viaLoose, 2, 'both rows matched only by the part before the @');
  const w = r.issues.find(i => i.key.indexOf('loose:s1') === 0);
  assert.ok(w && w.level === 'warn', 'and that has to be confirmed: ' + JSON.stringify(r.issues.map(i => i.level + ' ' + i.key)));
  // an identical value is still an exact match and needs no confirmation
  const st2 = tiny([part('HW', 'hw', 100, null)], [['Login', 'hw', 'hw - Max Points'], ['JSMITH2', '95', '100'], ['apoe', '70', '100'], ['jsmith', '60', '100']], CANVAS3);
  const r2 = GB.compute(st2);
  assert.strictEqual(r2.links.s1.viaLoose, 0); assert.ok(!r2.issues.some(i => i.key.indexOf('loose:') === 0));
  assert.deepStrictEqual(r2.students.map(x => x.percent), [60, 95, 70]);
  // when choosing columns by itself, the page prefers identical values over email prefixes
  const best = GB.suggestKey(GB.analyzeCanvas(GB.makeTable(CANVAS3, 1)), GB.makeTable([['SID', 'Email', 'hw'], ['jsmith', 'a@x.edu', '1'], ['jsmith2', 'jsmith@gmail.com', '2'], ['apoe', 'apoe@x.edu', '3']], 1))[0];
  assert.deepStrictEqual([best.keyCols, best.field], [[0], 'sisLoginId']);
});

test('review F2: students who would get 0 while rows of the same file match nobody must be confirmed', () => {
  // "Bob Smith" in the file is "Smith, Robert" in Canvas: the row matches nobody and Robert has no row
  const canvas = [['Student', 'ID'], ['    Points Possible', ''], ['Smith, Robert', '1'], ['Poe, Ann', '2']];
  const st = tiny([part('HW', 'hw', 100, null)], [['Name', 'hw', 'hw - Max Points'], ['Bob Smith', '90', '100'], ['Ann Poe', '70', '100']], canvas);
  let r = GB.compute(st);
  assert.deepStrictEqual(blocksOf(r), ['unmatched:s1']);
  st.files.s1.manual[r.links.s1.unmatched[0]] = -1;              // "Mark all as not in this class"
  r = GB.compute(st);
  const w = r.issues.find(i => i.key.indexOf('missing:s1') === 0);
  assert.ok(w && w.level === 'warn' && w.students.length === 1, 'the zero for Robert must be confirmed: ' + JSON.stringify(r.issues.map(i => i.level + ' ' + i.key)));
  assert.ok(!r.ready);
  st.scheme.acks[w.key] = GB.ackValue(w);
  r = GB.compute(st);
  assert.ok(r.ready); assert.strictEqual(r.students[0].percent, 0);
  // with no stray rows in the file there is nothing ambiguous: a note is enough
  const st2 = tiny([part('HW', 'hw', 100, null)], [['Name', 'hw', 'hw - Max Points'], ['Ann Poe', '70', '100']], canvas);
  const r2 = GB.compute(st2);
  assert.ok(r2.ready && r2.issues.some(i => i.key.indexOf('missing:s1') === 0 && i.level === 'info'));
});

test('review F3: a sheet whose first row looks like data is asked about, not read as column names', () => {
  const st = tiny([part('HW', 'Column B', 100, 100)], [['jsmith', '95'], ['jsmith2', '80'], ['apoe', '70']], CANVAS3);
  assert.ok(GB.headerLooksLikeData(st.files.s1.table, st.roster), 'the guessed header row holds a student login and a number');
  const r = GB.compute(st);
  assert.ok(blocksOf(r).indexOf('header:s1') >= 0, JSON.stringify(blocksOf(r)));
  // answering "there is no header row" keeps every student
  const table = GB.makeTable([['jsmith', '95'], ['jsmith2', '80'], ['apoe', '70']], 0);
  st.files.s1 = { name: 's1', table, an: GB.analyzeSource(table), manual: {} };
  st.scheme.slots[0].headerRow = 0; st.scheme.slots[0].keyHeaders = ['Column A']; st.scheme.slots[0].keyField = 'sisLoginId';
  const r2 = GB.compute(st);
  assert.deepStrictEqual(blocksOf(r2), []); assert.deepStrictEqual(r2.students.map(x => x.percent), [95, 80, 70]);
  // a real header row is not questioned
  assert.ok(!GB.headerLooksLikeData(GB.makeTable([['SID', 'hw'], ['jsmith', '95']]), st.roster));
  assert.ok(!GB.headerLooksLikeData(GB.makeTable(GB.sampleData().gradescope), GB.analyzeCanvas(GB.makeTable(GB.sampleData().canvas, 1))));
});

test('review F4: the decimal places setting is checked', () => {
  ['x', '2,5', '', null, -1, 7, 150, 1.5].forEach(v => {
    const { st } = readySample(); st.scheme.exportDecimals = v;
    let r;
    assert.doesNotThrow(() => { r = GB.compute(st); }, 'decimals ' + JSON.stringify(v));
    assert.ok(!r.ready && blocksOf(r).indexOf('edec') >= 0, 'decimals ' + JSON.stringify(v) + ' -> ' + JSON.stringify(blocksOf(r)));
    assert.ok(!/NaN/.test(GB.buildCanvasCSV(st, r, r.readyColumns).csv));
  });
  const { st } = readySample(); st.scheme.exportDecimals = '3';
  assert.ok(GB.compute(st).ready);
});

test('review F5: answers about one file do not carry over to the file that replaces it', () => {
  const sc = GB.blankScheme();
  sc.components = [part('HW', 'hw', 100), part('QZ', 'quiz', 0)]; sc.components[1].slot = 's2';
  sc.slots.push({ id: 's2', label: 'Other' });
  sc.bonus.items = [{ id: 'b1', name: 'x', type: 'lookup', slot: 's1', valueHeader: 'hw', cols: [], scale: 1 }];
  sc.acks = { 'bad:s1:hw': true, 'neg:HW:1': true, 'overcell:HW:2': true, 'missing:s1:1:2': true, 'loose:s1:3': true, 'bneg:b1:1': true, 'dupcol:HW:hw': true, 'maxvaries:HW': true,
    'bad:s2:quiz': true, 'neg:QZ:1': true, 'wsum:95': true, 'eletter:final': true };
  GB.dropAnswersFor(sc, 's1');
  assert.deepStrictEqual(Object.keys(sc.acks).sort(), ['bad:s2:quiz', 'eletter:final', 'neg:QZ:1', 'wsum:95'], 'only the answers about that file are forgotten');
});

test('review F6: a shown or exported percentage never rounds up across a cutoff the grade did not reach', () => {
  const st = tiny([part('HW', 'hw', 100, 100000)], [['ID', 'hw'], ['1', '92996'], ['2', '93000'], ['3', '89999.9']],
    [['Student', 'ID'], ['    Points Possible', ''], ['One, S', '1'], ['Two, S', '2'], ['Three, S', '3']]);
  const r = GB.compute(st);
  assert.deepStrictEqual(r.students.map(x => x.letter), ['A-', 'A', 'B+']);
  assert.strictEqual(GB.shownPercent(st.scheme, r.students[0].percent, 2), '92.99', 'not 93');
  assert.strictEqual(GB.shownPercent(st.scheme, r.students[1].percent, 2), '93');
  assert.strictEqual(GB.shownPercent(st.scheme, r.students[2].percent, 2), '89.99', 'not 90');
  assert.strictEqual(GB.shownPercent(st.scheme, r.students[0].percent, 0), '92');
  const rows = GB.parseDelimited(GB.buildCanvasCSV(st, r).csv).rows;
  assert.deepStrictEqual(rows.slice(2).map(x => x[2]), ['92.99', '93', '89.99'], 'the Canvas percentage agrees with the letter');
  // when the instructor chose to round before lettering, the rounded value is the truth
  st.scheme.rounding = { mode: 'round', decimals: 2 };
  const r2 = GB.compute(st);
  assert.strictEqual(r2.students[0].letter, 'A'); assert.strictEqual(GB.shownPercent(st.scheme, r2.students[0].percent, 2), '93');
});

test('review F7: a formula result outside 0 to 100% must be confirmed', () => {
  const st = tiny([part('A', 'a', 0), part('B', 'b', 0), { id: 'S', name: 'Sum', type: 'formula', formula: 'A + B', weight: 100 }], [['ID', 'a', 'b'], ['1', '9', '10'], ['2', '4', '3']]);
  const r = GB.compute(st);
  assert.ok(!r.ready);
  const w = r.issues.find(i => i.key.indexOf('frange:S') === 0);
  assert.ok(w && w.level === 'warn' && w.students.length === 1, JSON.stringify(r.issues.map(i => i.level + ' ' + i.key)));
  const st2 = tiny([part('A', 'a', 0), part('B', 'b', 0), { id: 'S', name: 'Diff', type: 'formula', formula: 'A - B', weight: 100 }], [['ID', 'a', 'b'], ['1', '9', '10'], ['2', '4', '3']]);
  assert.ok(GB.compute(st2).issues.some(i => i.key.indexOf('frange:S') === 0), 'below zero too');
  const st3 = tiny([part('A', 'a', 0), part('B', 'b', 0), { id: 'S', name: 'Avg', type: 'formula', formula: 'avg(A, B)', weight: 100 }], [['ID', 'a', 'b'], ['1', '9', '10'], ['2', '4', '3']]);
  assert.ok(GB.compute(st3).ready);
});

test('review F8: "out of" together with "drop the lowest" is asked about, not silently ignored', () => {
  const sc = GB.blankScheme();
  sc.components = [{ id: 'Q', name: 'Quizzes', type: 'columns', slot: 's1', cols: [{ h: 'q1', max: 100 }, { h: 'q2', max: 100 }, { h: 'q3', max: 100 }], weight: 100, drop: 1, denom: 250 }];
  sc.export = [{ name: 'Grade', kind: 'percent', outOf: 100, isNew: true }];
  const st = baseState(sc, [['Student', 'ID'], ['    Points Possible', ''], ['One, S', '1']]);
  load(st, 's1', [['ID', 'q1', 'q2', 'q3'], ['1', '100', '100', '0']]);
  const r = GB.compute(st);
  assert.ok(blocksOf(r).some(k => k.indexOf('denomdrop') === 0), JSON.stringify(blocksOf(r)));
  assert.strictEqual(r.students[0].percent, null);
});

test('review F9: the Canvas file keeps blank lines and trailing empty columns of the export', () => {
  const canvas = [['Student', 'ID', 'HW (5)', 'Notes', '', ''], ['    Points Possible', '', '10', '', '', ''], ['One, S', '1', '', 'keep me', '', ''], ['', '', '', '', '', ''], ['Two, S', '2', '', '', '', ''], []];
  const sc = GB.blankScheme();
  sc.components = [part('HW', 'hw', 100)];
  sc.export = [{ name: 'HW (5)', c: 2, kind: 'percent', outOf: 10, isNew: false }, { name: 'Extra', kind: 'percent', outOf: 100, isNew: true }];
  const st = baseState(sc, canvas);
  load(st, 's1', [['ID', 'hw'], ['1', '9'], ['2', '4']]);
  const r = GB.compute(st);
  const rows = GB.parseDelimited(GB.buildCanvasCSV(st, r).csv).rows;
  assert.deepStrictEqual(rows, [['Student', 'ID', 'HW (5)', 'Notes', '', '', 'Extra'], ['    Points Possible', '', '10', '', '', '', '100'], ['One, S', '1', '9', 'keep me', '', '', '90'],
    ['', '', '', '', '', '', ''], ['Two, S', '2', '4', '', '', '', '40'], ['']]);
});

test('review F11: only a row with no school IDs is taken for the Canvas test student', () => {
  const an = GB.analyzeCanvas(GB.makeTable([['Student', 'ID', 'SIS User ID', 'SIS Login ID'], ['    Points Possible', '', '', ''], ['Student, Test', '9', '', ''], ['Test, Student', '10', '555', 'stest']], 1));
  assert.deepStrictEqual(an.students.map(x => x.isTest), [true, false], 'a real person called Student Test keeps their grade');
});

test('review: a setting this version does not know is reported, not silently switched off', () => {
  const got = GB.readSetup({ slots: [{ id: 's1' }], components: [], bonus: { items: [], rule: { mode: 'tiered' } }, rounding: { mode: 'bankers' } });
  assert.strictEqual(got.scheme.bonus.rule.mode, 'none'); assert.strictEqual(got.scheme.rounding.mode, 'none');
  assert.ok(got.notes.length >= 2 && got.notes.some(n => /bonus/i.test(n)) && got.notes.some(n => /round/i.test(n)), JSON.stringify(got.notes));
});

test('review F13: percent cells are counted as the number shown and must be confirmed', () => {
  // what the Excel reader needs to know: which number formats are percentages, and what Excel shows for them
  assert.ok(GB.isPercentFormat(9) && GB.isPercentFormat('10') && GB.isPercentFormat(164, '0.0%') && GB.isPercentFormat(165, '0%;[Red]-0%'));
  assert.ok(!GB.isPercentFormat(0) && !GB.isPercentFormat(2) && !GB.isPercentFormat(164, '0.00') && !GB.isPercentFormat(165, '0 "% done"') && !GB.isPercentFormat(166, '0\\%') && !GB.isPercentFormat(167, undefined));
  assert.deepStrictEqual([0.85, 0.855, 1, 0, 0.07, 0.29, 1.1, 0.333].map(GB.percentText), ['85%', '85.5%', '100%', '0%', '7%', '29%', '110%', '33.3%']);
  assert.deepStrictEqual(['85%', ' 85.5 % ', '-5%', '.5%', '85', '%', '85%%', '=85%', '1e3%', 'abc%', ''].map(GB.pct), [85, 85.5, -5, 0.5, null, null, null, null, null, null, null]);
  // a column written as percentages is offered as a score column, counted as the number shown, and asked about
  const sheet = [['Login', 'hw'], ['jsmith', '85%'], ['jsmith2', '100%'], ['apoe', '70']];
  const st = tiny([part('HW', 'hw', 100, 100)], sheet, CANVAS3);
  assert.ok(st.files.s1.an.byHeader.hw.score, 'the column counts as a score column');
  let r = GB.compute(st);
  assert.deepStrictEqual(blocksOf(r), [], 'it is not treated as text');
  assert.deepStrictEqual(r.students.map(x => x.percent), [85, 100, 70]);
  assert.deepStrictEqual(warnsOf(r), ['pct:s1:2:hw']);
  assert.ok(!r.ready, 'the download waits for the confirmation');
  yes(st, 'pct:s1:2:hw');
  r = GB.compute(st);
  assert.ok(r.ready);
  GB.dropAnswersFor(st.scheme, 's1');
  assert.deepStrictEqual(Object.keys(st.scheme.acks), [], 'and the answer is forgotten when the file is replaced');
  // a percentage is a share of what the column is out of, whatever that is
  const st2 = tiny([part('HW', 'hw', 100, 35)], [['Login', 'hw'], ['jsmith', '80%'], ['jsmith2', '20%'], ['apoe', '28']], CANVAS3);
  const r2 = GB.compute(st2);
  assert.deepStrictEqual(warnsOf(r2), ['pct:s1:2:hw']);
  [80, 20, 80].forEach((want, i) => close(r2.students[i].percent, want));
  assert.ok(/"80%" of 35 is 28 points/.test(r2.issues.find(i => i.key === 'pct:s1:2:hw').detail), r2.issues.find(i => i.key === 'pct:s1:2:hw').detail);
  // more than 100% is above the maximum and is asked about like any other score above the maximum
  const st4 = tiny([part('HW', 'hw', 100, 35)], [['Login', 'hw'], ['jsmith', '110%'], ['jsmith2', '20%'], ['apoe', '28']], CANVAS3);
  assert.deepStrictEqual(warnsOf(GB.compute(st4)), ['overcell:HW:1', 'pct:s1:2:hw']);
  // a bonus value has nothing to be a percentage of, so it is not read at all
  const st5 = tiny([part('HW', 'hw', 100, 100)], [['Login', 'hw', 'extra'], ['jsmith', '90', '5%'], ['jsmith2', '80', '2'], ['apoe', '70', '']], CANVAS3);
  st5.scheme.bonus.items = [{ id: 'b1', name: 'extra', type: 'lookup', slot: 's1', valueHeader: 'extra', cols: [], scale: 1 }];
  const r5 = GB.compute(st5);
  assert.deepStrictEqual(warnsOf(r5), []); assert.deepStrictEqual(blocksOf(r5), ['bad:s1:extra'], 'it is not guessed at');
  assert.ok(/what the column is out of/.test(r5.issues.find(i => i.key === 'bad:s1:extra').detail));
  assert.strictEqual(r5.students[0].bonus.total, null);
  // things that only look like a percentage still block
  const st3 = tiny([part('HW', 'hw', 100, 100)], [['Login', 'hw'], ['jsmith', '=85%'], ['jsmith2', '85%%'], ['apoe', '30']], CANVAS3);
  assert.deepStrictEqual(blocksOf(GB.compute(st3)), ['bad:s1:hw']);
});

/* ---------- findings of the second review ---------- */
const CANVAS4 = CANVAS3.concat([['Roe, Bo', '4', '44', 'broe']]);
const bonusState = (sheet2, item) => {
  const st = tiny([part('HW', 'hw', 100)], [['ID', 'hw'], ['1', '9'], ['2', '9']]);
  st.scheme.slots.push({ id: 's2', label: 'Bonus sheet', keyHeaders: null, keyField: null, headerRow: null, dupPolicy: null, missingPolicy: null, absentPolicy: null });
  if (sheet2) load(st, 's2', sheet2);
  st.scheme.bonus.items = [Object.assign({ id: 'b1', name: 'Extra', slot: 's2', cols: [], valueHeader: null, distinctHeader: null, scale: 1 }, item)];
  st.scheme.bonus.rule = { mode: 'step', op: '>=', threshold: 5, steps: 1, bumpLowest: true, pointsPer: null, cap: null };
  return st;
};

test('review 2.1: a student who gets no bonus while a row of the bonus sheet matches nobody must be confirmed', () => {
  for (const item of [{ type: 'lookup', valueHeader: 'pts' }, { type: 'columns', cols: ['pts'] }, { type: 'count' }]) {
    const st = bonusState([['Name', 'pts'], ['One S', '6'], ['Twoo S', '9']], item);      // "Twoo S" is Two S with a typo
    let r = GB.compute(st);
    assert.deepStrictEqual(blocksOf(r), ['unmatched:s2'], item.type);
    st.files.s2.manual[r.links.s2.unmatched[0]] = -1;                                        // "Not in this class", one row, no dialog
    r = GB.compute(st);
    assert.deepStrictEqual(warnsOf(r), ['missing:s2:1:1'], item.type + ': the lost bonus has to be confirmed');
    assert.ok(!r.ready);
    yes(st, 'missing:s2:1:1');
    assert.ok(GB.compute(st).ready, item.type);
  }
  // nobody misses out and nothing is stray: no question
  const ok = bonusState([['Name', 'pts'], ['One S', '6'], ['Two S', '9']], { type: 'lookup', valueHeader: 'pts' });
  assert.ok(GB.compute(ok).ready);
  // students without a row and no stray rows (an ordinary sign-in sheet): no question either
  const quiet = bonusState([['Name', 'pts'], ['One S', '6']], { type: 'lookup', valueHeader: 'pts' });
  assert.ok(GB.compute(quiet).ready);
});

test('review 2.2: a part that comes out above 100% is asked about, and a percentage with nothing to be a share of is not read', () => {
  const P = { id: 'P', name: 'P', type: 'columns', slot: 's1', cols: [{ h: 'a', max: null }, { h: 'b', max: null }], weight: 100, drop: 0, denom: 20 };
  const st = tiny([P], [['ID', 'a', 'b'], ['1', '15', '15'], ['2', '5', '5']]);
  let r = GB.compute(st);
  assert.deepStrictEqual(warnsOf(r), ['crange:P:1']); assert.ok(!r.ready, '150% is not sent without a yes');
  yes(st, 'crange:P:1');
  assert.ok(GB.compute(st).ready);
  // the yes was for that student and that value: another student going over asks again
  st.files.s1.table.body[1][1] = '18';
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['crange:P:2']);
  // an over-the-maximum cell already has its own question; it is not asked twice
  const st2 = tiny([part('HW', 'hw', 100)], [['ID', 'hw'], ['1', '12'], ['2', '7']]);
  assert.deepStrictEqual(warnsOf(GB.compute(st2)), ['overcell:HW:1']);
  // "85%" in a column with no maximum
  const st3 = tiny([JSON.parse(JSON.stringify(P))], [['ID', 'a', 'b'], ['1', '85%', '5'], ['2', '5', '5']]);
  const r3 = GB.compute(st3);
  assert.deepStrictEqual(blocksOf(r3), ['bad:s1:a']); assert.strictEqual(r3.students[0].percent, null);
});

test('review 2.3: a yes about how a Canvas column is scaled belongs to that column and those numbers', () => {
  const canvas = [['Student', 'ID', 'A (1)', 'B (2)'], ['    Points Possible', '', '50', '20'], ['One, S', '1', '', ''], ['Two, S', '2', '', '']];
  const st = tiny([part('HW', 'hw', 100)], [['ID', 'hw'], ['1', '7'], ['2', '8']], canvas);
  st.scheme.export = [{ name: 'A (1)', c: 2, kind: 'percent', outOf: 100, canvasPoints: 50 }];
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['eoutdiff:a (1)']);
  yesAll(st);
  assert.ok(GB.compute(st).ready);
  st.scheme.export = [{ name: 'B (2)', c: 3, kind: 'percent', outOf: 100, canvasPoints: 20 }];      // A set to "Leave unchanged", B mapped: same position in the list
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['eoutdiff:b (2)'], 'the other column is asked about');
  st.scheme.export = [{ name: 'A (1)', c: 2, kind: 'percent', outOf: 200, canvasPoints: 50 }];
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['eoutdiff:a (1)'], 'and so is a different scaling of the same column');
});

test('review 2.4: which duplicate row counts is asked again for a new file and for a setup opened next term', () => {
  const sc = GB.blankScheme();
  sc.components = [part('HW', 'hw', 100)]; sc.slots[0].dupPolicy = 'sum';
  GB.dropAnswersFor(sc, 's1');
  assert.strictEqual(sc.slots[0].dupPolicy, null);
  sc.slots[0].dupPolicy = 'sum';
  assert.strictEqual(GB.readSetup(GB.packSetup(sc)).scheme.slots[0].dupPolicy, null, 'a setup does not carry the answer');
  assert.strictEqual(GB.readSetup(sc, { keepAnswers: true }).scheme.slots[0].dupPolicy, 'sum', 'reopened work does');
  const st = tiny([part('HW', 'hw', 100)], [['ID', 'hw'], ['1', '3'], ['1', '4'], ['2', '7']]);
  assert.deepStrictEqual(blocksOf(GB.compute(st)), ['dup:s1']);
});

test('review 2.5: a yes stops counting when a different student, cell or number is involved, even with the same count', () => {
  // score above the maximum: first student 1, then student 2
  const st = tiny([part('HW', 'hw', 100)], [['ID', 'hw', 'hw2'], ['1', '12', '5'], ['2', '5', '12']]);
  yes(st, 'overcell:HW:1');
  assert.ok(GB.compute(st).ready);
  st.scheme.components[0].cols[0].h = 'hw2';
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['overcell:HW:1'], 'same count, different student');
  // max points that differ between rows: a second such column is a new question
  const mv = tiny([{ id: 'HW', name: 'HW', type: 'columns', slot: 's1', cols: [{ h: 'a', max: null }], weight: 100, drop: 0, denom: null }],
    [['ID', 'a', 'a - Max Points', 'b', 'b - Max Points'], ['1', '5', '10', '5', '10'], ['2', '5', '10', '5', '40'], ['2x', '5', '20', '5', '10']]);
  mv.files.s1.manual[2] = -1;
  let r = GB.compute(mv);
  assert.ok(warnsOf(r).indexOf('maxvaries:HW') >= 0, JSON.stringify(warnsOf(r)));
  yesAll(mv);
  assert.deepStrictEqual(warnsOf(GB.compute(mv)), []);
  mv.scheme.components[0].cols.push({ h: 'b', max: null });
  assert.ok(warnsOf(GB.compute(mv)).indexOf('maxvaries:HW') >= 0, 'the yes was about column a only');
  // students who get 0 from a file with stray rows: two students, then two other students
  const ms = tiny([part('HW', 'hw', 100)], [['Login', 'hw'], ['jsmith', '9'], ['nobody', '5']], CANVAS4);
  ms.files.s1.manual[1] = -1; ms.excluded[2] = true;
  yes(ms, 'missing:s1:2:1');
  assert.ok(GB.compute(ms).ready);
  delete ms.excluded[2]; ms.excluded[3] = true;
  assert.deepStrictEqual(warnsOf(GB.compute(ms)), ['missing:s1:2:1'], 'same numbers, a different student');
  // an answer saved by an older version (plain true) does not cover a question that now carries its situation
  ms.scheme.acks['missing:s1:2:1'] = true;
  assert.deepStrictEqual(warnsOf(GB.compute(ms)), ['missing:s1:2:1']);
});

test('review 2.5b: "count those cells as zero" covers exactly the cells it was given for', () => {
  const st = tiny([part('HW', 'hw', 100)], [['Login', 'hw'], ['jsmith', 'EX'], ['jsmith2', '8'], ['zzz', 'ABS']], CANVAS3);
  st.files.s1.manual[2] = -1;                                   // the stray row is not in the class
  let r = GB.compute(st);
  assert.deepStrictEqual(blocksOf(r), ['bad:s1:hw']);
  const q = r.issues.find(i => i.key === 'bad:s1:hw');
  st.scheme.acks[q.key] = GB.ackValue(q);                       // count that one cell as zero
  yesAll(st);
  r = GB.compute(st);
  assert.ok(r.ready); assert.strictEqual(r.students[0].percent, 0);
  st.files.s1.manual[2] = 2;                                    // the stray row is Ann after all, and her cell says ABS
  r = GB.compute(st);
  assert.deepStrictEqual(blocksOf(r), ['bad:s1:hw'], 'a second bad cell was never agreed to');
  assert.strictEqual(r.students[2].percent, null, 'so it is not quietly counted as zero');
  assert.strictEqual(r.students[0].percent, null);
  assert.ok(/2 cell/.test(r.issues.find(i => i.key === 'bad:s1:hw').title));
  // an answer from an older version (plain true) is asked again once
  st.scheme.acks['bad:s1:hw'] = true;
  assert.deepStrictEqual(blocksOf(GB.compute(st)), ['bad:s1:hw']);
});

test('review 2.7: a new column cannot take the name of a Canvas column, and letters into a new column are asked about', () => {
  const canvas = [['Student', 'ID', 'Homework (1001)'], ['    Points Possible', '', '30'], ['One, S', '1', ''], ['Two, S', '2', '']];
  for (const name of ['Homework (1001)', 'homework', 'Homework (77)', ' HOMEWORK ']) {
    const st = tiny([part('HW', 'hw', 100)], [['ID', 'hw'], ['1', '7'], ['2', '8']], canvas);
    st.scheme.export = [{ name, kind: 'percent', outOf: 100, isNew: true }];
    assert.deepStrictEqual(blocksOf(GB.compute(st)), ['eclash:0'], name);
  }
  const st = tiny([part('HW', 'hw', 100)], [['ID', 'hw'], ['1', '7'], ['2', '8']], canvas);
  st.scheme.export = [{ name: 'Course letter', kind: 'letter', isNew: true }];
  const r = GB.compute(st);
  assert.deepStrictEqual(blocksOf(r), []); assert.deepStrictEqual(warnsOf(r), ['eletter:course letter']);
  assert.ok(/points column/.test(r.issues.find(i => i.key === 'eletter:course letter').detail));
});

test('review 2.8: a bonus that adds up columns works when its file is counted as 0', () => {
  for (const type of ['columns', 'lookup', 'count']) {
    const st = bonusState(null, { type, cols: ['x'], valueHeader: 'x' });
    st.scheme.slots[1].absentPolicy = 'zero';
    let r;
    assert.doesNotThrow(() => { r = GB.compute(st); }, type);
    assert.deepStrictEqual(blocksOf(r), [], type);
    assert.deepStrictEqual(r.students.map(x => x.bonus.total), [0, 0], type);
    assert.ok(r.ready, type);
  }
});

test('review 2.9: dropping the lowest of scores that are out of different amounts is asked about', () => {
  const P = max1 => ({ id: 'P', name: 'P', type: 'columns', slot: 's1', cols: [{ h: 'h1', max: max1 }, { h: 'h2', max: 100 }, { h: 'h3', max: 100 }], weight: 100, drop: 1, denom: null });
  const sheet = [['ID', 'h1', 'h2', 'h3'], ['1', '0', '50', '100'], ['2', '1', '90', '80']];
  const st = tiny([P(1)], sheet);
  const r = GB.compute(st);
  assert.deepStrictEqual(warnsOf(r), ['dropmix:P']);
  assert.deepStrictEqual(r.students[0].comps.P.dropped, ['h1'], 'the lowest percentage is the one dropped');
  assert.deepStrictEqual(warnsOf(GB.compute(tiny([P(100)], sheet))), [], 'equal maximums: nothing to ask');
});

test('review 2.11: a row with cells to the right of the last column name is asked about', () => {
  const rows = GB.parseDelimited('ID,Comment,hw1,hw2\n1,ok,9,10\n2,late, sorry,2,9\n').rows;
  assert.deepStrictEqual(GB.makeTable(rows, 1).wideRows, [3]);
  const P = { id: 'P', name: 'P', type: 'columns', slot: 's1', cols: [{ h: 'hw1', max: 10 }, { h: 'hw2', max: 10 }], weight: 100, drop: 0, denom: null };
  const st = tiny([P], rows);
  const r = GB.compute(st);
  assert.ok(blocksOf(r).indexOf('bad:s1:hw1') >= 0 || warnsOf(r).indexOf('wide:s1') >= 0);
  assert.ok(warnsOf(r).indexOf('wide:s1') >= 0, JSON.stringify(r.issues.map(i => i.level + ' ' + i.key)));
  assert.ok(!r.ready);
  assert.deepStrictEqual(GB.makeTable(GB.sampleData().gradescope, null).wideRows, []);
  assert.deepStrictEqual(GB.makeTable(GB.sampleData().canvas, 1).wideRows, []);
});

test('review 2.12: a saved Canvas column is not re-linked by name when two columns have that name', () => {
  const mk = heads => GB.analyzeCanvas(GB.makeTable([['Student', 'ID'].concat(heads), ['    Points Possible', ''].concat(heads.map(() => '10')), ['One, S', '1'].concat(heads.map(() => ''))], 1));
  const sc = GB.blankScheme();
  sc.export = [{ name: 'Quiz 1 (999)', c: 7, kind: 'percent', outOf: 10 }];
  GB.relinkExport(sc, mk(['Quiz 1 (111)', 'Quiz 1 (222)']));
  assert.strictEqual(sc.export[0].c, null, 'ambiguous: the page asks');
  sc.export = [{ name: 'Quiz 1 (999)', c: 7, kind: 'percent', outOf: 10 }];
  GB.relinkExport(sc, mk(['Quiz 1 (111)', 'Quiz 2 (222)']));
  assert.deepStrictEqual([sc.export[0].c, sc.export[0].name], [2, 'Quiz 1 (111)']);
  sc.export = [{ name: 'Quiz 1 (222)', c: 7, kind: 'percent', outOf: 10 }];
  GB.relinkExport(sc, mk(['Quiz 1 (111)', 'Quiz 1 (222)']));
  assert.strictEqual(sc.export[0].c, 3, 'an exact header still links');
});

test('review 2.13: smaller settings are checked too', () => {
  let { st } = readySample();
  st.scheme.rounding = { mode: 'round', decimals: 0.5 };
  assert.ok(blocksOf(GB.compute(st)).indexOf('round-dec') >= 0);
  ({ st } = readySample());
  st.scheme.bonus.items[0].scale = -1;
  assert.ok(warnsOf(GB.compute(st)).some(k => k.indexOf('bscaleneg:') === 0));
  ({ st } = readySample());
  st.scheme.scale[0].letter = ' A ';
  const r = GB.compute(st);
  assert.ok(r.students.every(x => x.letter === x.letter.trim() && x.finalLetter === x.finalLetter.trim()));
  assert.ok(r.students.some(x => x.finalLetter === 'A'));
  // a setup file carries rules, never answers
  ({ st } = readySample());
  assert.ok(Object.keys(st.scheme.acks).length > 0);
  assert.deepStrictEqual(GB.packSetup(st.scheme).acks, {});
});

/* ---------- findings of the third review ---------- */
test('review 3.1: only a question about a file that grades come from may offer to leave students out of the upload', () => {
  const st = bonusState([['Name', 'pts'], ['One S', '6'], ['Twoo S', '9']], { type: 'count' });
  st.files.s2.manual[1] = -1;
  const q = GB.compute(st).issues.find(i => i.key.indexOf('missing:s2') === 0);
  assert.ok(q && q.level === 'warn' && q.graded === false, 'a sign-in sheet never removes anyone from the course grade upload');
  const g = tiny([part('HW', 'hw', 100)], [['Login', 'hw'], ['jsmith', '9'], ['nobody', '5']], CANVAS3);
  g.files.s1.manual[1] = -1;
  assert.strictEqual(GB.compute(g).issues.find(i => i.key.indexOf('missing:s1') === 0).graded, true);
  const info = tiny([part('HW', 'hw', 100)], [['Login', 'hw'], ['jsmith', '9']], CANVAS3);
  assert.strictEqual(GB.compute(info).issues.find(i => i.key === 'missing:s1').graded, true);
});

test('review 3.2: a column set to something the bonus rule no longer produces is blocked, not written', () => {
  const { st } = readySample();
  const n = st.scheme.export.findIndex(e => e.kind === 'finalLetter');
  assert.ok(GB.compute(st).ready);
  st.scheme.bonus.rule.mode = 'none';
  let r = GB.compute(st);
  assert.ok(blocksOf(r).indexOf('ekind:' + n) >= 0, JSON.stringify(blocksOf(r)));
  assert.ok(!r.columns[n].ready && r.readyColumns.indexOf(n) < 0, 'and it is not filled in');
  st.scheme.bonus.rule.mode = 'step';
  st.scheme.export[n].kind = 'finalPercent'; st.scheme.export[n].outOf = 100;
  r = GB.compute(st);
  assert.ok(blocksOf(r).indexOf('ekind:' + n) >= 0); assert.ok(r.readyColumns.indexOf(n) < 0);
});

test('review 3.3: with a typed "Out of", a part above 100% is asked about even when a cell question was answered', () => {
  const P = { id: 'HW', name: 'HW', type: 'columns', slot: 's1', cols: [{ h: 'a', max: 10 }, { h: 'b', max: 10 }], weight: 100, drop: 0, denom: 10 };
  const st = tiny([P], [['ID', 'a', 'b'], ['1', '11', '10'], ['2', '4', '4']]);
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['crange:HW:1', 'denomdiff:HW', 'overcell:HW:1']);
  yes(st, 'overcell:HW:1');                                  // "yes, that 11 is extra credit"
  const r = GB.compute(st);
  assert.deepStrictEqual(warnsOf(r), ['crange:HW:1', 'denomdiff:HW'], '210% still has to be confirmed');
  assert.ok(!r.ready);
  const neg = tiny([Object.assign({}, P, { denom: 5 })], [['ID', 'a', 'b'], ['1', '-1', '10'], ['2', '2', '2']]);
  yes(neg, 'neg:HW:1');
  assert.deepStrictEqual(warnsOf(GB.compute(neg)), ['crange:HW:1', 'denomdiff:HW']);
});

test('review 3.4: an undecided rounding rule holds the percentage columns back, and never crashes or writes blanks', () => {
  for (const dec of ['', 'abc', -1, 2.5, null]) {
    const { st } = readySample();
    st.scheme.rounding = { mode: 'round', decimals: dec };
    let r;
    assert.doesNotThrow(() => { r = GB.compute(st); }, 'decimals ' + JSON.stringify(dec));
    assert.ok(blocksOf(r).indexOf('round-dec') >= 0, JSON.stringify(dec));
    const pc = st.scheme.export.findIndex(e => e.kind === 'percent');
    assert.ok(r.readyColumns.indexOf(pc) < 0, 'the percentage column waits: ' + JSON.stringify(dec));
    let csv;
    assert.doesNotThrow(() => { csv = GB.buildCanvasCSV(st, r, r.readyColumns).csv; });
    assert.ok(!/NaN/.test(csv));
  }
  // a value that cannot be written is "not worked out", never an empty cell in a column that counts as ready
  const { st } = readySample();
  const pc = st.scheme.export.findIndex(e => e.kind === 'percent');
  st.scheme.export[pc].outOf = Infinity;
  const r = GB.compute(st);
  assert.ok(r.readyColumns.indexOf(pc) < 0);
  assert.strictEqual(GB.exportValue(st.scheme.export[pc], r.students[0], st.scheme), null);
});

test('review 3.6: a bonus cutoff that every student passes is asked about', () => {
  const mk = (op, threshold) => { const st = bonusState([['Name', 'pts'], ['One S', '6'], ['Two S', '0']], { type: 'lookup', valueHeader: 'pts' }); st.scheme.bonus.rule.op = op; st.scheme.bonus.rule.threshold = threshold; return GB.compute(st); };
  assert.deepStrictEqual(warnsOf(mk('>=', 0)), ['rule-low']);
  assert.deepStrictEqual(warnsOf(mk('>', -1)), ['rule-low']);
  assert.deepStrictEqual(warnsOf(mk('>', 0)), []);
  assert.deepStrictEqual(warnsOf(mk('>=', 1)), []);
});

test('review 3.7: an assignment the instructor named like a Canvas total is still an ordinary column', () => {
  const an = GB.analyzeCanvas(GB.makeTable([['Student', 'ID', 'Final Grade (123)', 'Current Points (124)', 'Final Grade', 'Current Score', 'Quiz Final Points'],
    ['    Points Possible', '', '100', '50', '(read only)', '(read only)', '(read only)'], ['One, S', '1', '', '', 'A', '90', '5']], 1));
  assert.deepStrictEqual(an.assignments.map(a => a.readOnly), [false, false, true, true, true]);
  // without the "(read only)" marker, Canvas's own totals are still recognised by name, because they never carry an ID
  const bare = GB.analyzeCanvas(GB.makeTable([['Student', 'ID', 'Final Grade (123)', 'Final Grade'], ['    Points Possible', '', '100', ''], ['One, S', '1', '', 'A']], 1));
  assert.deepStrictEqual(bare.assignments.map(a => a.readOnly), [false, true]);
});

test('review 3.9: a Canvas column with no usable Points Possible has its scaling confirmed', () => {
  const canvas = [['Student', 'ID', 'A (1)'], ['    Points Possible', '', ''], ['One, S', '1', ''], ['Two, S', '2', '']];
  const st = tiny([part('HW', 'hw', 100)], [['ID', 'hw'], ['1', '7'], ['2', '8']], canvas);
  st.scheme.export = [{ name: 'A (1)', c: 2, kind: 'percent', outOf: 100, canvasPoints: null }];
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['epoints:a (1)']);
  yesAll(st);
  assert.ok(GB.compute(st).ready);
  st.scheme.export[0].outOf = 50;
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['epoints:a (1)'], 'a different scaling is a different question');
});

test('review 3.11: a typed column maximum has to be a number', () => {
  for (const bad of ['8,5', 'abc', '0', -3]) {
    const P = { id: 'HW', name: 'HW', type: 'columns', slot: 's1', cols: [{ h: 'a', max: bad }], weight: 100, drop: 0, denom: 10 };
    const r = GB.compute(tiny([P], [['ID', 'a'], ['1', '9'], ['2', '4']]));
    assert.ok(blocksOf(r).indexOf('colmax:0') >= 0, JSON.stringify(bad) + ' ' + JSON.stringify(blocksOf(r)));
    assert.strictEqual(r.students[0].percent, null);
  }
});

/* ---------- findings of the fourth review ---------- */
test('review 4.1: a second row for one student, while another student has no row, must be confirmed', () => {
  // "jsmith 88" is really Jane's row, typed with John's login
  const st = tiny([part('HW', 'hw', 100, 100)], [['Login', 'hw'], ['jsmith', '91'], ['jsmith', '88'], ['apoe', '75']], CANVAS3);
  assert.deepStrictEqual(blocksOf(GB.compute(st)), ['dup:s1']);
  st.scheme.slots[0].dupPolicy = 'max';
  let r = GB.compute(st);
  assert.deepStrictEqual(warnsOf(r).sort(), ['duprows:s1', 'missing:s1:1:1'], 'Jane getting 0 is not just a note');
  assert.ok(/second row/.test(r.issues.find(i => i.key === 'missing:s1:1:1').title));
  assert.ok(!r.ready);
  yes(st, 'missing:s1:1:1'); yes(st, 'duprows:s1');
  assert.ok(GB.compute(st).ready);
  // a sign-in list, where rows are counted, is different: several sign-ins per student are normal
  const jam = bonusState([['Name', 'when'], ['One S', 'mon'], ['One S', 'tue']], { type: 'count' });
  assert.deepStrictEqual(warnsOf(GB.compute(jam)), []);
  // nobody missing: a duplicate is only the usual "which row counts" question
  const all = tiny([part('HW', 'hw', 100, 100)], [['Login', 'hw'], ['jsmith', '91'], ['jsmith', '88'], ['apoe', '75'], ['jsmith2', '60']], CANVAS3);
  all.scheme.slots[0].dupPolicy = 'max'; yes(all, 'duprows:s1');
  assert.ok(GB.compute(all).ready);
});

test('review 4.2: a column that gets the grade before bonus is asked about when the bonus rule changes grades and no column gets the result', () => {
  const canvas = [['Student', 'ID', 'Course letter (5)', 'Pct (6)'], ['    Points Possible', '', '0', '100'], ['One, S', '1', '', ''], ['Two, S', '2', '', '']];
  const mk = () => {
    const st = bonusState([['Name', 'pts'], ['One S', '6'], ['Two S', '6']], { type: 'lookup', valueHeader: 'pts' });
    const rosterTable = GB.makeTable(canvas, 1);
    st.rosterTable = rosterTable; st.roster = GB.analyzeCanvas(rosterTable);
    st.scheme.bonus.rule.mode = 'none';
    st.scheme.export = [{ name: 'Course letter (5)', c: 2, kind: 'letter' }, { name: 'Pct (6)', c: 3, kind: 'percent', outOf: 100, canvasPoints: 100 }];
    return st;
  };
  const st = mk();
  yesAll(st);                                              // letters into a Canvas column: confirmed while the rule is off
  assert.ok(GB.compute(st).ready);
  st.scheme.bonus.rule.mode = 'step';                      // now everyone's letter moves up, but the column still gets the old letter
  let r = GB.compute(st);
  assert.deepStrictEqual(warnsOf(r), ['ebefore:course letter (5)']);
  assert.ok(r.readyColumns.indexOf(0) < 0, 'the letter column is not sent without a yes');
  assert.ok(r.readyColumns.indexOf(1) >= 0, 'a step bonus does not touch the percentage');
  st.scheme.export[0].kind = 'finalLetter';
  yesAll(st);
  assert.ok(GB.compute(st).ready, 'mapping the final letter settles it');
  // the percentage, when the rule adds to it
  const pt = mk();
  yesAll(pt);
  pt.scheme.bonus.rule = { mode: 'points', op: '>=', threshold: null, steps: 1, bumpLowest: true, pointsPer: 1, cap: null };
  r = GB.compute(pt);
  assert.deepStrictEqual(warnsOf(r), ['ebefore:course letter (5)', 'ebefore:pct (6)']);
  // a yes given under one rule does not carry to another rule
  yesAll(pt);
  assert.ok(GB.compute(pt).ready);
  pt.scheme.bonus.rule.mode = 'step'; pt.scheme.bonus.rule.threshold = 5;
  assert.deepStrictEqual(warnsOf(GB.compute(pt)), ['ebefore:course letter (5)']);
});

test('review 4.3: "Drop the lowest" has to be a whole number', () => {
  const P = drop => ({ id: 'P', name: 'P', type: 'columns', slot: 's1', cols: [{ h: 'h1', max: 10 }, { h: 'h2', max: 10 }, { h: 'h3', max: 10 }], weight: 100, drop, denom: null });
  const sheet = [['ID', 'h1', 'h2', 'h3'], ['1', '0', '10', '10'], ['2', '5', '5', '5']];
  for (const bad of ['l', 'one', '1.5', -1, '1,0', true, 3, ' ']) {
    const r = GB.compute(tiny([P(bad)], sheet));
    assert.ok(blocksOf(r).indexOf('drop:0') >= 0, JSON.stringify(bad) + ' ' + JSON.stringify(blocksOf(r)));
    assert.strictEqual(r.students[0].percent, null, JSON.stringify(bad));
  }
  for (const good of [1, '1', 0, '', null, '2']) assert.deepStrictEqual(blocksOf(GB.compute(tiny([P(good)], sheet))), [], JSON.stringify(good));
  close(GB.compute(tiny([P('1')], sheet)).students[0].percent, 100);
});

test('review 4.4: counting a missing graded file as 0 must be confirmed; for a bonus sheet it is a note', () => {
  const st = tiny([part('HW', 'hw', 50), Object.assign(part('FIN', 'total', 50), { slot: 's2' })], [['ID', 'hw'], ['1', '9'], ['2', '8']]);
  st.scheme.slots.push({ id: 's2', label: 'Final exam', keyHeaders: null, keyField: null, headerRow: null, dupPolicy: null, missingPolicy: null, absentPolicy: 'zero' });
  let r = GB.compute(st);
  assert.deepStrictEqual(warnsOf(r), ['absent:s2']); assert.ok(!r.ready);
  yes(st, 'absent:s2');
  r = GB.compute(st);
  assert.ok(r.ready); close(r.students[0].percent, 45);
  const b = bonusState(null, { type: 'lookup', valueHeader: 'x' });
  b.scheme.slots[1].absentPolicy = 'zero';
  assert.ok(GB.compute(b).ready, 'a bonus sheet nobody signed needs no confirmation');
});

test('review 4.5: the results files say whether they are final', () => {
  const { st, res } = readySample();
  const rows = GB.parseDelimited(GB.buildResultsCSV(st, res)).rows;
  const sc = rows[0].indexOf('Status');
  assert.ok(sc === rows[0].length - 1);
  assert.ok(rows.slice(1).every(r => r[sc] === 'final' || r[sc] === 'left out of the upload'));
  st.scheme.acks = {};
  const open = GB.compute(st);
  const rows2 = GB.parseDelimited(GB.buildResultsCSV(st, open)).rows;
  assert.ok(rows2.slice(1).every(r => /^NOT FINAL/.test(r[sc]) || r[sc] === 'left out of the upload'));
  const grades = GB.buildResultsWorkbook(st, open, 'now')[0].rows;
  assert.strictEqual(grades[0][grades[0].length - 1], 'Status'); assert.ok(/^NOT FINAL/.test(grades[1][grades[1].length - 1]));
});

test('review 4.8: a column is counted once, and a bonus column with no bonus is asked about', () => {
  const P = { id: 'P', name: 'P', type: 'columns', slot: 's1', cols: [{ h: 'h1', max: 10 }, { h: 'h1', max: 10 }, { h: 'h2', max: 10 }], weight: 100, drop: 0, denom: null };
  assert.ok(blocksOf(GB.compute(tiny([P], [['ID', 'h1', 'h2'], ['1', '10', '0'], ['2', '5', '5']]))).indexOf('colsdup:0') >= 0);
  const sc = GB.blankScheme(); sc.components = [JSON.parse(JSON.stringify(P))];
  assert.deepStrictEqual(GB.readSetup(GB.packSetup(sc)).scheme.components[0].cols.map(c => c.h), ['h1', 'h2'], 'a setup file with a repeated column is read with it once');
  const st = tiny([part('HW', 'hw', 100)], [['ID', 'hw'], ['1', '7'], ['2', '8']]);
  st.scheme.export.push({ name: 'Bonus', kind: 'bonus', isNew: true });
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['ebonusnone:bonus']);
});

/* ---------- findings of the fifth review ---------- */
test('review 5.1: which row holds the column names is never carried from a setup to another file', () => {
  const sc = GB.blankScheme(); sc.components = [part('HW', 'hw', 100)]; sc.slots[0].headerRow = 2;
  assert.strictEqual(GB.readSetup(GB.packSetup(sc)).scheme.slots[0].headerRow, null, 'a setup file does not carry it');
  assert.strictEqual(GB.readSetup(sc).scheme.slots[0].headerRow, null);
  assert.strictEqual(GB.readSetup(sc, { keepAnswers: true }).scheme.slots[0].headerRow, 2, 'reopened work keeps it, because the file is the same');
  // what the remembered row would have done: the first student becomes "column names" and silently loses the bonus
  const sheet = [['NetID', 'Event'], ['one', 'R1'], ['two', 'R1'], ['two', 'R2']];
  const wrong = GB.makeTable(sheet, 2), right = GB.makeTable(sheet, null);
  assert.deepStrictEqual(wrong.headers, ['one', 'R1']); assert.deepStrictEqual(right.headers, ['NetID', 'Event']);
  assert.strictEqual(right.body.length, 3);
});

test('review 5.2: a second row counts as stray even when the student it is filed under is left out of the upload', () => {
  // "broe 95" is really Ann's row typed with Bo's login, and Bo withdrew
  const st = tiny([part('HW', 'hw', 100, 100)], [['Login', 'hw'], ['jsmith', '90'], ['jsmith2', '80'], ['broe', '50'], ['broe', '95']], CANVAS4);
  st.excluded[3] = true;
  const r = GB.compute(st);
  assert.deepStrictEqual(warnsOf(r), ['missing:s1:1:1'], JSON.stringify(r.issues.map(i => i.level + ' ' + i.key)));
  assert.deepStrictEqual(r.issues.find(i => i.key === 'missing:s1:1:1').second, [3]);
  assert.ok(!r.ready);
});

test('review 5.3: a "with bonus" column that cannot be written does not settle the before-bonus question', () => {
  const canvas = [['Student', 'ID', 'Course letter (5)'], ['    Points Possible', '', '0'], ['One, S', '1', ''], ['Two, S', '2', '']];
  const st = bonusState([['Name', 'pts'], ['One S', '6'], ['Two S', '6']], { type: 'lookup', valueHeader: 'pts' });
  st.rosterTable = GB.makeTable(canvas, 1); st.roster = GB.analyzeCanvas(st.rosterTable);
  st.scheme.export = [{ name: 'Course letter (5)', c: 2, kind: 'letter' }, { name: 'Gone (9)', c: null, kind: 'finalLetter' }];
  const r = GB.compute(st);
  assert.ok(blocksOf(r).indexOf('elost:1') >= 0);
  assert.ok(warnsOf(r).indexOf('ebefore:course letter (5)') >= 0, 'the lost column does not count');
  assert.ok(r.readyColumns.indexOf(0) < 0);
});

test('review 5.4: a typed setting is a plain decimal number or it is refused', () => {
  const sheet = [['ID', 'h1', 'h2'], ['1', '0', '10'], ['2', '5', '5']];
  const P = over => Object.assign({ id: 'P', name: 'P', type: 'columns', slot: 's1', cols: [{ h: 'h1', max: 10 }, { h: 'h2', max: 10 }], weight: 100, drop: 0, denom: null }, over);
  for (const over of [{ drop: '0x1' }, { weight: '0x64' }, { denom: '0x14' }, { cols: [{ h: 'h1', max: '0xA' }, { h: 'h2', max: 10 }] }, { weight: '0b1100100' }]) {
    const r = GB.compute(tiny([P(over)], sheet));
    assert.ok(blocksOf(r).indexOf('notnum:c0') >= 0, JSON.stringify(over) + ' ' + JSON.stringify(blocksOf(r)));
    assert.ok(!r.ready && r.readyColumns.length === 0);
  }
  let st = tiny([P({})], sheet); st.scheme.scale[0].min = '0x5D';
  assert.ok(blocksOf(GB.compute(st)).indexOf('notnum:s0') >= 0);
  st = tiny([P({})], sheet); st.scheme.export[0].outOf = '0x64';
  assert.ok(blocksOf(GB.compute(st)).indexOf('notnum:e0') >= 0);
  st = tiny([P({})], sheet); st.scheme.exportDecimals = '0x2';
  assert.ok(blocksOf(GB.compute(st)).indexOf('edec') >= 0);
  st = bonusState([['Name', 'pts'], ['One S', '6'], ['Two S', '6']], { type: 'lookup', valueHeader: 'pts' }); st.scheme.bonus.rule.threshold = '0x5';
  assert.ok(blocksOf(GB.compute(st)).some(k => k.indexOf('notnum:rule') === 0));
  // ordinary typed numbers, as text or as numbers, are fine
  for (const ok of [{ drop: '1' }, { weight: '100' }, { denom: '20' }, { weight: 100.0 }, { denom: '' }, { drop: null }]) assert.ok(!blocksOf(GB.compute(tiny([P(ok)], sheet))).some(k => k.indexOf('notnum') === 0), JSON.stringify(ok));
});

test('review 5.5: the yes to "count it as 0" is forgotten with the other answers about that file', () => {
  const sc = GB.blankScheme();
  sc.components = [part('HW', 'hw', 100)];
  sc.acks = { 'absent:s1': 'abc.def', 'absent:s2': 'x.y' };
  GB.dropAnswersFor(sc, 's1');
  assert.deepStrictEqual(Object.keys(sc.acks), ['absent:s2']);
});

/* ---------- findings of the sixth review ---------- */
test('review 6.1: a first row that holds a student, an address or a timestamp is asked about before it becomes column names', () => {
  const roster = GB.analyzeCanvas(GB.makeTable(CANVAS3, 1));
  const looks = rows => GB.headerLooksLikeData(GB.makeTable(rows, null), roster);
  assert.ok(looks([['2026-11-03 18:00', 'jsmith@school.example'], ['2026-11-03 18:01', 'apoe@school.example']]), 'a timestamp and an address');
  assert.ok(looks([['jsmith@gmail.com', 'R1'], ['apoe@gmail.com', 'R1']]), 'an address whose first part is a login');
  assert.ok(looks([['11/3/2026 6:05:22 PM', 'someone'], ['11/3/2026 6:06:00 PM', 'else']]), 'a timestamp alone');
  assert.ok(looks([['John', 'Smith', 'present'], ['Ann', 'Poe', 'present']]), 'a first and a last name in two cells');
  assert.ok(looks([['Smith, John', 'present'], ['Poe, Ann', 'present']]), 'a full name');
  // real column names are left alone, including dates used as column names on an attendance sheet
  assert.ok(!looks([['Name', 'Points'], ['John Smith', '3']]));
  assert.ok(!looks([['Timestamp', 'Email Address', 'Session'], ['2026-11-03 18:00', 'jsmith@school.example', 'R1']]));
  assert.ok(!looks([['Name', '9/30', '10/7', '10/14'], ['John Smith', 'x', 'x', '']]));
  assert.ok(!looks([['First Name', 'Last Name', 'SID', 'Email'], ['John', 'Smith', 'jsmith', 'jsmith@school.example']]));
  // and the whole path: the bonus is not quietly one sign-in short
  const st = bonusState([['2026-11-03 18:00', 'one@school.example'], ['2026-11-10 18:00', 'one@school.example'], ['2026-11-17 18:00', 'one@school.example']], { type: 'count' });
  assert.ok(blocksOf(GB.compute(st)).indexOf('header:s2') >= 0, JSON.stringify(blocksOf(GB.compute(st))));
});

test('review 6.2: a maximum typed for a column that disagrees with the file must be confirmed', () => {
  const sheet = [['ID', 'hw1', 'hw1 - Max Points'], ['1', '9', '10'], ['2', '5', '10']];
  const st = tiny([part('HW', 'hw1', 100, 20)], sheet);                 // 20 was typed for last term's file
  let r = GB.compute(st);
  assert.deepStrictEqual(warnsOf(r), ['maxdiff:HW']); assert.ok(!r.ready);
  assert.ok(/typed for "hw1" is 20, but the file says 10/.test(r.issues.find(i => i.key === 'maxdiff:HW').title));
  yes(st, 'maxdiff:HW');
  assert.ok(GB.compute(st).ready);
  st.scheme.components[0].cols[0].max = 30;                             // another number is another question
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['maxdiff:HW']);
  assert.deepStrictEqual(warnsOf(GB.compute(tiny([part('HW', 'hw1', 100, 10)], sheet))), [], 'the same number as the file: nothing to ask');
  assert.deepStrictEqual(warnsOf(GB.compute(tiny([part('HW', 'hw1', 100, null)], sheet))), [], 'nothing typed: the file is used');
  assert.deepStrictEqual(warnsOf(GB.compute(tiny([part('HW', 'hw', 100, 10)], [['ID', 'hw'], ['1', '9'], ['2', '5']]))), [], 'the file says nothing: the typed value is all there is');
});

test('review 6.3: a typed "Out of" that is not what the columns of a student add up to must be confirmed', () => {
  const P = denom => ({ id: 'P', name: 'P', type: 'columns', slot: 's1', cols: [{ h: 'a', max: 10 }, { h: 'b', max: 10 }, { h: 'c', max: 10 }], weight: 100, drop: 0, denom });
  const sheet = [['ID', 'a', 'b', 'c'], ['1', '6', '6', '6'], ['2', '5', '5', '']];
  assert.deepStrictEqual(warnsOf(GB.compute(tiny([P(20)], sheet))), ['denomdiff:P'], 'out of 20, but the columns add up to 30');
  assert.deepStrictEqual(warnsOf(GB.compute(tiny([P(40)], sheet))), ['denomdiff:P'], 'out of 40: nobody could reach 100%');
  assert.deepStrictEqual(warnsOf(GB.compute(tiny([P(30)], sheet))), [], 'the typed total is what the columns add up to');
  // two versions of an exam in two columns, each student sitting one, out of the one maximum: a rule, not a mistake
  const V = { id: 'MT', name: 'MT', type: 'columns', slot: 's1', cols: [{ h: 'MT A', max: 35 }, { h: 'MT B', max: 35 }], weight: 100, drop: 0, denom: 35 };
  const versions = [['ID', 'MT A', 'MT B'], ['1', '30', ''], ['2', '', '28']];
  const r = GB.compute(tiny([V], versions));
  assert.deepStrictEqual(warnsOf(r), []); assert.ok(r.ready);
  // ... until someone has a score in both
  assert.deepStrictEqual(warnsOf(GB.compute(tiny([V], [['ID', 'MT A', 'MT B'], ['1', '10', '20'], ['2', '', '28']]))), ['denomdiff:MT']);
});

test('review 6.6: a row whose name has nothing in common with the student its ID matched must be confirmed', () => {
  const sheet = [['First Name', 'Last Name', 'SID', 'hw'], ['John', 'Smith', 'jsmith', '9'], ['Jane', 'Smith', 'jsmith2', '8'], ['Carl', 'Zimmer', 'apoe', '7']];
  const st = tiny([part('HW', 'hw', 100)], sheet, CANVAS3);
  const r = GB.compute(st);
  assert.deepStrictEqual(warnsOf(r), ['namediff:s1:1']); assert.ok(!r.ready);
  assert.ok(/"Carl Zimmer" was matched by its ID to "Poe, Ann"/.test(r.issues.find(i => i.key === 'namediff:s1:1').detail));
  yes(st, 'namediff:s1:1');
  assert.ok(GB.compute(st).ready);
  // a preferred first name shares the family name and is not questioned
  const pref = tiny([part('HW', 'hw', 100)], [['First Name', 'Last Name', 'SID', 'hw'], ['Johnny', 'Smith', 'jsmith', '9'], ['Jane', 'Smith', 'jsmith2', '8'], ['Annie', 'Poe', 'apoe', '7']], CANVAS3);
  assert.deepStrictEqual(warnsOf(GB.compute(pref)), []);
  assert.ok(!GB.compute(sampleState().st).issues.some(i => i.key.indexOf('namediff') === 0), 'the built-in sample has none');
});

test('review 6.7: score columns of a graded file that nothing uses are pointed out, and setups hold rules only', () => {
  const st = tiny([part('HW', 'hw1', 100)], [['ID', 'hw1', 'hw2', 'note'], ['1', '9', '4', 'x'], ['2', '5', '6', 'y']]);
  const r = GB.compute(st);
  const u = r.issues.find(i => i.key === 'unused:s1');
  assert.ok(u && u.level === 'info' && /hw2/.test(u.detail) && !/note/.test(u.detail)); assert.ok(r.ready, 'a note, not a question');
  const sc = GB.blankScheme(); sc.slots[0].headerRow = 2; sc.slots[0].dupPolicy = 'sum'; sc.slots[0].absentPolicy = 'zero'; sc.acks = { x: true };
  const packed = GB.packSetup(sc);
  assert.deepStrictEqual([packed.slots[0].headerRow, packed.slots[0].dupPolicy, packed.slots[0].absentPolicy, packed.acks], [null, null, null, {}]);
  assert.strictEqual(sc.slots[0].headerRow, 2, 'saving does not change what is on screen');
  // settings that are not text or numbers at all
  for (const over of [{ weight: [100] }, { weight: true }, { denom: { x: 1 } }]) {
    const P = Object.assign({ id: 'P', name: 'P', type: 'columns', slot: 's1', cols: [{ h: 'hw1', max: 10 }], weight: 100, drop: 0, denom: null }, over);
    const rr = GB.compute(tiny([P], [['ID', 'hw1'], ['1', '9'], ['2', '5']]));
    assert.ok(blocksOf(rr).indexOf('notnum:c0') >= 0, JSON.stringify(over)); assert.strictEqual(rr.readyColumns.length, 0);
  }
});

/* ---------- findings of the seventh review ---------- */
test('review 7.1: a list with no column names whose first entry matches nobody is asked about, not swallowed', () => {
  // Robert signed in twice; the first time he wrote "Bob Smith". With no row of column names that entry would become the "column name".
  const canvas = [['Student', 'ID'], ['    Points Possible', ''], ['Smith, Robert', '1'], ['Nguyen, Thi Mai', '2'], ['Garcia, Ana', '3'], ['Lee, Jun', '4']];
  const mk = sheet => {
    const st = tiny([part('HW', 'hw', 100)], [['ID', 'hw'], ['1', '9'], ['2', '9'], ['3', '9'], ['4', '9']], canvas);
    st.scheme.slots.push({ id: 's2', label: 'Sign-ins', keyHeaders: null, keyField: null, headerRow: null, dupPolicy: null, missingPolicy: null, absentPolicy: null });
    load(st, 's2', sheet);
    st.scheme.bonus.items = [{ id: 'b1', name: 'Sign-ins', type: 'count', slot: 's2', cols: [], valueHeader: null, distinctHeader: null, scale: 1 }];
    st.scheme.bonus.rule = { mode: 'step', op: '>=', threshold: 2, steps: 1, bumpLowest: true, pointsPer: null, cap: null };
    return st;
  };
  const names = [['Bob Smith'], ['Thi Mai Nguyen'], ['Robert Smith'], ['Ana Garcia'], ['Ana Garcia'], ['Jun Lee']];
  const r = GB.compute(mk(names));
  assert.ok(blocksOf(r).indexOf('header:s2') >= 0, 'the first entry is not quietly taken as the column name: ' + JSON.stringify(blocksOf(r)));
  assert.ok(!r.ready);
  // answered "there are no column names": the entry is an ordinary row that matches nobody, and the page asks about it
  const st = mk(names);
  const table = GB.makeTable(names, 0);
  st.files.s2 = { name: 's2', table, an: GB.analyzeSource(table), manual: {} };
  st.scheme.slots[1].headerRow = 0; st.scheme.slots[1].keyHeaders = ['Column A']; st.scheme.slots[1].keyField = 'name';
  assert.ok(blocksOf(GB.compute(st)).indexOf('unmatched:s2') >= 0);
  // a mistyped login as the first entry
  const logins = GB.makeTable([['jsmtih'], ['jsmith2'], ['apoe'], ['jsmith']], null);
  assert.ok(GB.headerLooksLikeData(logins, GB.analyzeCanvas(GB.makeTable(CANVAS3, 1))));
  // real column names of every usual kind are not questioned
  const roster = GB.analyzeCanvas(GB.makeTable(canvas, 1));
  for (const head of [['Name'], ['Full Name'], ['Student Name'], ['Students'], ['Attendee'], ['Who are you?'], ['Your name']]) {
    assert.ok(!GB.headerLooksLikeData(GB.makeTable([head].concat(names.slice(1)), null), roster), JSON.stringify(head));
  }
  assert.ok(!GB.headerLooksLikeData(GB.makeTable([['Student', 'Test', 'Quiz'], ['Robert Smith', 'a', 'b'], ['Ana Garcia', 'a', 'b']], null),
    GB.analyzeCanvas(GB.makeTable(canvas.concat([['Student, Test', '9']]), 1))), 'a header that reads like the Canvas test student');
  assert.ok(!GB.headerLooksLikeData(GB.makeTable(GB.sampleData().gradescope, null), GB.analyzeCanvas(GB.makeTable(GB.sampleData().canvas, 1))));
  assert.ok(!GB.headerLooksLikeData(GB.makeTable(GB.sampleData().jam, null), GB.analyzeCanvas(GB.makeTable(GB.sampleData().canvas, 1))));
  assert.ok(!GB.headerLooksLikeData(GB.makeTable(GB.sampleData().sections, null), GB.analyzeCanvas(GB.makeTable(GB.sampleData().canvas, 1))));
});

test('review 7.3: an umlaut spelled out is the same name', () => {
  const canvas = [['Student', 'ID', 'SIS User ID', 'SIS Login ID'], ['    Points Possible', '', '', ''], ['Müller, Jürgen', '1', '11', 'jm'], ['Poe, Ann', '2', '22', 'apoe']];
  const st = tiny([part('HW', 'hw', 100)], [['First Name', 'Last Name', 'SID', 'hw'], ['Juergen', 'Mueller', 'jm', '9'], ['Ann', 'Poe', 'apoe', '8']], canvas);
  assert.deepStrictEqual(warnsOf(GB.compute(st)), []);
});

test('review 7.4: maximums that differ by row are asked about even when one is typed, and a column nobody has a score in is asked about', () => {
  const sheet = [['ID', 'a', 'a - Max Points'], ['1', '5', '10'], ['2', '5', '10'], ['2x', '5', '20']];
  const st = tiny([{ id: 'HW', name: 'HW', type: 'columns', slot: 's1', cols: [{ h: 'a', max: 10 }], weight: 100, drop: 0, denom: null }], sheet);
  st.files.s1.manual[2] = -1;
  assert.ok(warnsOf(GB.compute(st)).indexOf('maxvaries:HW') >= 0, 'the typed 10 is the common value, and the rows still differ');
  // a column that has not been graded yet
  const P = { id: 'P', name: 'P', type: 'columns', slot: 's1', cols: [{ h: 'h1', max: 10 }, { h: 'h2', max: 10 }], weight: 100, drop: 0, denom: null };
  const ng = tiny([P], [['ID', 'h1', 'h2'], ['1', '9', ''], ['2', '5', '-']]);
  let r = GB.compute(ng);
  assert.deepStrictEqual(warnsOf(r), ['allblank:P']); assert.ok(!r.ready);
  yes(ng, 'allblank:P');
  r = GB.compute(ng);
  assert.ok(r.ready); close(r.students[0].percent, 45);
  // one student with a score is enough for it to be an ordinary column
  assert.deepStrictEqual(warnsOf(GB.compute(tiny([JSON.parse(JSON.stringify(P))], [['ID', 'h1', 'h2'], ['1', '9', ''], ['2', '5', '3']]))), []);
});

/* ---------- findings of the eighth review ---------- */
test('review 8.1: versions of one exam in separate columns with "Out of" left empty must be confirmed', () => {
  const V = denom => ({ id: 'MT', name: 'Midterm', type: 'columns', slot: 's1', cols: [{ h: 'Midterm v1', max: 50 }, { h: 'Midterm v2', max: 50 }], weight: 100, drop: 0, denom });
  const sheet = [['ID', 'Midterm v1', 'Midterm v2'], ['1', '45', ''], ['2', '', '40']];
  let r = GB.compute(tiny([V(null)], sheet));
  assert.deepStrictEqual(warnsOf(r), ['versions:MT'], 'out of 100, every score would be halved'); assert.ok(!r.ready);
  close(r.students[0].percent, 45);
  r = GB.compute(tiny([V(50)], sheet));
  assert.deepStrictEqual(warnsOf(r), []); assert.ok(r.ready); close(r.students[0].percent, 90);
  // ordinary homework with blanks is not versions: someone has scores in more than one column
  const HW = { id: 'HW', name: 'HW', type: 'columns', slot: 's1', cols: [{ h: 'h1', max: 10 }, { h: 'h2', max: 10 }], weight: 100, drop: 0, denom: null };
  assert.deepStrictEqual(warnsOf(GB.compute(tiny([HW], [['ID', 'h1', 'h2'], ['1', '9', '8'], ['2', '', '7']]))), []);
  assert.ok(!GB.compute(sampleState().st).issues.some(i => i.key.indexOf('versions:') === 0 || i.key.indexOf('fewscores:') === 0), 'the built-in sample raises neither');
});

test('review 8.2: the header check reads column names word by word, and a nameless column neither clears nor condemns a row', () => {
  const canvas = [['Student', 'ID', 'SIS User ID', 'SIS Login ID'], ['    Points Possible', '', '', ''], ['Okafor, Robert', '1', '11', 'rokafor'], ['Lee, Jun', '2', '22', 'jlee'], ['Garcia, Ana', '3', '33', 'agarcia']];
  const roster = GB.analyzeCanvas(GB.makeTable(canvas, 1));
  const body = [['Jun Lee', 'jlee', 'A'], ['Ana Garcia', 'agarcia', 'B'], ['Robert Okafor', 'rokafor', 'A']];
  // headerless: the first entry is a nickname and its login cell is empty
  assert.ok(GB.headerLooksLikeData(GB.makeTable([['Bobby Okafor', '', 'A']].concat(body), null), roster));
  // real headers, written the ways people write them
  for (const head of [['Name', 'student_id', 'Section'], ['FullName', 'StudentID', 'Sec'], ['Last, First', 'XYZNetID', 'Sec'], ['Signed in by', 'xyz_netid', 'Sec'],
    ['Attendance', 'PermNumber', 'Sec'], ['Roster', 'EmailAddress', 'Sec'], ['First', 'Username', 'Sec'], ['Signature', 'Login', 'Sec']]) {
    assert.ok(!GB.headerLooksLikeData(GB.makeTable([head].concat(body), null), roster), JSON.stringify(head));
  }
  assert.ok(GB.keyLikeName('Perm #') && GB.keyLikeName('#') && !GB.keyLikeName('#u1003') && !GB.keyLikeName('Bobby Okafor') && !GB.keyLikeName('Points'));
  // "First" and "Last" columns are paired as a name like "First Name" and "Last Name"
  const best = GB.suggestKey(roster, GB.makeTable([['First', 'Last', 'hw'], ['Jun', 'Lee', '9'], ['Ana', 'Garcia', '8'], ['Robert', 'Okafor', '7']], 1))[0];
  assert.deepStrictEqual([best.keyCols, best.field], [[0, 1], 'name']);
  // fewer than half the rows match, the person picks the column named after a student: still asked
  const st = bonusState([['Bobby Okafor'], ['Junie'], ['Annie'], ['S One']], { type: 'count' });
  st.scheme.slots[1].keyHeaders = ['Bobby Okafor']; st.scheme.slots[1].keyField = 'name';
  assert.ok(blocksOf(GB.compute(st)).indexOf('header:s2') >= 0);
});

test('review 8.6: a column that only a handful of students have a score in is asked about', () => {
  const rows = [['ID', 'h1', 'h2']], canvas = [['Student', 'ID'], ['    Points Possible', '']];
  for (let i = 1; i <= 30; i++) { canvas.push(['S' + i + ', X', String(i)]); rows.push([String(i), '9', i <= 2 ? '8' : '']); }
  const HW = { id: 'HW', name: 'HW', type: 'columns', slot: 's1', cols: [{ h: 'h1', max: 10 }, { h: 'h2', max: 10 }], weight: 100, drop: 0, denom: null };
  const r = GB.compute(tiny([HW], rows, canvas));
  assert.deepStrictEqual(warnsOf(r), ['fewscores:HW']); assert.ok(/Only 2 of 30/.test(r.issues.find(i => i.key === 'fewscores:HW').title));
});

/* ---------- improvements from the ninth review ---------- */
test('review 9.1: the versions question survives a student or two with a score in both versions', () => {
  const V = { id: 'MT', name: 'Midterm', type: 'columns', slot: 's1', cols: [{ h: 'v1', max: 50 }, { h: 'v2', max: 50 }], weight: 100, drop: 0, denom: null };
  const mk = both => {
    const rows = [['ID', 'v1', 'v2']], canvas = [['Student', 'ID'], ['    Points Possible', '']];
    for (let i = 1; i <= 40; i++) { canvas.push(['S' + i + ', X', String(i)]); rows.push([String(i), i <= both || i % 2 ? '32' : '', i <= both || !(i % 2) ? '30' : '']); }      // the first `both` students have a score in both
    return GB.compute(tiny([JSON.parse(JSON.stringify(V))], rows, canvas));
  };
  assert.ok(warnsOf(mk(0)).indexOf('versions:MT') >= 0);
  assert.ok(warnsOf(mk(1)).indexOf('versions:MT') >= 0, 'one student submitted to both versions');
  assert.ok(/Only 1 of 40/.test(mk(1).issues.find(i => i.key === 'versions:MT').title));
  assert.ok(warnsOf(mk(2)).indexOf('versions:MT') >= 0, 'two of forty');
  assert.ok(warnsOf(mk(10)).indexOf('versions:MT') < 0, 'a quarter of the class with both: these are two assignments');
});

test('review 9.2: a column name counts as a student column only when every word of it belongs in one', () => {
  for (const yes of ['Name', 'Student', 'SID', 'Email Address', 'E-mail', 'NetID', 'XYZ NetID', 'XYZNetID', 'Perm #', 'PermNumber', 'student_id', 'StudentID', 'Full name (as on Canvas)', 'Your name',
    'Who are you?', 'Last, First', 'Signed in by', 'Attendance', 'Attendee', 'Roster', 'Signature', 'First', 'first_name', 'fullname', 'Firstname', 'SIS Login ID', 'SIS User ID', 'Integration ID', 'ID', '#', 'Username', 'Nickname']) {
    assert.ok(GB.keyLikeName(yes), yes);
  }
  for (const no of ['Faith Last', 'Roster Smith', 'Sign Li', 'First Nguyen', 'Bobby Family', 'Robert Given', 'Bob Code', 'Robert Number', 'Sid Lee', 'u1003_last', 'last.u1003', 'robFirst', '#u1003', 'Bobby Okafor', 'Points', 'Session', '']) {
    assert.ok(!GB.keyLikeName(no), no);
  }
  // so a list with no column names whose first entry is one of those is asked about
  const canvas = [['Student', 'ID'], ['    Points Possible', ''], ['Li, Sigrid', '1'], ['Lee, Jun', '2'], ['Garcia, Ana', '3']];
  const roster = GB.analyzeCanvas(GB.makeTable(canvas, 1));
  for (const first of ['Sign Li', 'Roster Smith', 'Sid Lee']) assert.ok(GB.headerLooksLikeData(GB.makeTable([[first], ['Jun Lee'], ['Ana Garcia'], ['Sigrid Li']], null), roster), first);
  // first and last name columns under more spellings
  assert.deepStrictEqual(GB.nameCols(['first_name', 'last_name', 'hw']), { fi: 0, li: 1 });
  assert.deepStrictEqual(GB.nameCols(['sid', 'firstname', 'lastname']), { fi: 1, li: 2 });
  // score columns that happen to be called First and Last are not read as names
  const st = tiny([part('HW', 'First', 100)], [['Login', 'First', 'Last'], ['jsmith', '9', '8'], ['jsmith2', '7', '6'], ['apoe', '5', '4']], CANVAS3);
  assert.ok(!GB.compute(st).issues.some(i => i.key.indexOf('namediff') === 0));
});

/* ---------- custom bonus rules ---------- */
// Six made-up students. Letters before bonus: A-, B-, F (final 0), F, C-, A. Bonus points: 25, 25, 25, 25, 5, 0.
const CANVAS6 = [['Student', 'ID'], ['    Points Possible', ''], ['One, S', '1'], ['Two, S', '2'], ['Three, S', '3'], ['Four, S', '4'], ['Five, S', '5'], ['Six, S', '6']];
function ruleState(rules, combine) {
  const st = tiny([part('HW', 'hw', 50), part('FINAL', 'final', 50)],
    [['ID', 'hw', 'final'], ['1', '9', '9'], ['2', '8', '8'], ['3', '8', '0'], ['4', '5', '5'], ['5', '7', '7'], ['6', '10', '10']], CANVAS6);
  st.scheme.slots.push({ id: 's2', label: 'Handouts', keyHeaders: null, keyField: null, headerRow: null, dupPolicy: null, missingPolicy: null, absentPolicy: null });
  load(st, 's2', [['ID', 'pts'], ['1', '25'], ['2', '25'], ['3', '25'], ['4', '25'], ['5', '5'], ['6', '0']]);
  st.scheme.bonus.items = [{ id: 'b1', key: 'HANDOUTS', name: 'Handouts', type: 'lookup', slot: 's2', cols: [], valueHeader: 'pts', distinctHeader: null, scale: 1 }];
  st.scheme.bonus.rule = Object.assign(GB.blankScheme().bonus.rule, { mode: 'custom', combine: combine || 'all',
    rules: rules.map((q, n) => Object.assign({ id: 'r' + (n + 1), name: '', when: '', then: 'up', steps: 1, amount: '', letter: '', lowest: null }, q)) });
  st.scheme.export = [{ name: 'Final', kind: 'finalLetter', isNew: true }];
  st.scheme.acks['eletter:final'] = true;      // "this column takes letters" is not what these tests are about
  return st;
}
const finals = r => r.students.map(x => x.finalLetter);

test('formulas: comparisons, and / or / not, if and rounding are read only where rules allow them', () => {
  const ev = (src, env) => GB.evalFormula(GB.parseFormula(src, { logic: true }), env || {});
  assert.strictEqual(ev('3 > 2'), true); assert.strictEqual(ev('2 >= 2'), true); assert.strictEqual(ev('2 < 2'), false); assert.strictEqual(ev('2 <= 2'), true);
  assert.strictEqual(ev('2 = 2'), true); assert.strictEqual(ev('2 == 2'), true); assert.strictEqual(ev('2 != 2'), false); assert.strictEqual(ev('2 <> 3'), true);
  assert.strictEqual(ev('0.1 + 0.2 = 0.3'), true, 'float noise does not decide a comparison');
  assert.strictEqual(ev('1 > 2 or 3 > 2 and 5 > 4'), true); assert.strictEqual(ev('(1 > 2 or 3 > 2) and 4 > 5'), false, 'and binds tighter than or');
  assert.strictEqual(ev('not 1 > 2'), true); assert.strictEqual(ev('!(1 > 2) && 2 > 1 || 1 > 2'), true); assert.strictEqual(ev('NOT (1 > 2) AND 2 > 1'), true);
  assert.strictEqual(ev('if(A > 0, B / A, 0)', { A: 0, B: 5 }), 0, 'the unused branch is not worked out');
  assert.strictEqual(ev('round(2.345, 2)'), 2.35); assert.strictEqual(ev('round(2.5)'), 3); assert.strictEqual(ev('abs(-2) + floor(2.9) + ceil(2.1)'), 7);
  assert.strictEqual(ev('A > 1 and B > 1', { A: 2, B: null }), null, 'an unknown value makes the test unknown');
  assert.strictEqual(ev('50% = 0.5'), true);
  // a grade part's own formula stays arithmetic only, exactly as before
  ['A > 1', 'A and B', 'if(A, 1, 2)', 'round(A)', 'not A'].forEach(src => assert.throws(() => GB.parseFormula(src), src));
  assert.deepStrictEqual(GB.formulaVars(GB.parseFormula('and + or + not')), ['and', 'or', 'not'], 'those words are ordinary names outside rules');
  // mistakes are refused in words
  assert.throws(() => GB.parseFormula('1 < A < 5', { logic: true }), /Join them with "and"/);
  assert.throws(() => GB.parseFormula('A > 1 & B > 1', { logic: true }), /Write "and"/);
  assert.throws(() => GB.parseFormula('if(A > 1, 2)', { logic: true }), /three values/);
  assert.throws(() => GB.formulaType(GB.parseFormula('A > 1 and B', { logic: true })), /plain number/);
  assert.throws(() => GB.formulaType(GB.parseFormula('(A > 1) + 2', { logic: true })), /works on numbers/);
  assert.throws(() => GB.formulaType(GB.parseFormula('(A > 1) = (B > 1)', { logic: true })), /cannot be compared again/);
  assert.throws(() => GB.parseFormula('not '.repeat(80) + 'A > 1', { logic: true }), /nested too deeply/);
});

test('custom rule: enough handout points and a final that is not 0 moves the letter up one step', () => {
  const st = ruleState([{ name: 'Handouts', when: 'HANDOUTS >= 20 and FINAL > 0' }]);
  let r = GB.compute(st);
  assert.deepStrictEqual(r.students.map(x => x.letter), ['A-', 'B-', 'F', 'F', 'C-', 'A']);
  assert.deepStrictEqual(blocksOf(r), ['crule-lowest:0'], 'a student at the lowest letter fits the rule: the page asks');
  assert.deepStrictEqual(r.issues.find(i => i.key === 'crule-lowest:0').students, [3]);
  assert.deepStrictEqual(finals(r), ['A', 'B', 'F', 'F', 'C-', 'A'], 'the final of 0 keeps student three out, whatever their handouts');
  assert.deepStrictEqual(r.ruleStats, [{ fits: 3, used: 3, unknown: 0 }]);
  st.scheme.bonus.rule.rules[0].lowest = true;
  r = GB.compute(st);
  assert.deepStrictEqual(finals(r), ['A', 'B', 'F', 'D-', 'C-', 'A']);
  assert.ok(r.ready, JSON.stringify(r.issues.filter(i => i.level !== 'info').map(i => i.key)));
  assert.deepStrictEqual(r.students.map(x => x.bumped), [true, true, false, true, false, false]);
  assert.deepStrictEqual(r.students[0].rules, ['r1']);
  st.scheme.bonus.rule.rules[0].lowest = false;
  r = GB.compute(st);
  assert.deepStrictEqual(finals(r), ['A', 'B', 'F', 'F', 'C-', 'A']);
  assert.ok(r.ready);
  const csv = GB.parseDelimited(GB.buildResultsCSV(st, r)).rows;
  assert.ok(/rule used: Handouts/.test(csv[1][csv[0].indexOf('Notes')]) && !/rule used/.test(csv[3][csv[0].indexOf('Notes')]));
  assert.deepStrictEqual(GB.ruleText(st.scheme.bonus.rule), ['Handouts: when HANDOUTS >= 20 and FINAL > 0, the letter moves up 1 step(s), except the lowest letter', 'Every rule that fits a student counts.']);
  assert.deepStrictEqual(GB.parseDelimited(GB.buildCanvasCSV(st, r).csv).rows.slice(2).map(x => x[2]), ['A', 'B', 'F', 'F', 'C-', 'A']);
});

test('custom rule: a share compared with a plain number, or points written as a percentage, is refused', () => {
  let st = ruleState([{ when: 'HANDOUTS >= 20 and FINAL > 50', lowest: true }]);
  let r = GB.compute(st);
  assert.deepStrictEqual(blocksOf(r), ['crule-when:0']);
  assert.ok(/Write 50% if you mean 50 percent/.test(r.issues.find(i => i.key === 'crule-when:0').detail));
  assert.deepStrictEqual(finals(r), ['', '', '', '', '', ''], 'no final letter while a rule cannot be read');
  st = ruleState([{ when: 'HANDOUTS >= 20%', lowest: true }]);
  r = GB.compute(st);
  assert.ok(/Write 20 without the % sign/.test(r.issues.find(i => i.key === 'crule-when:0').detail));
  st = ruleState([{ when: 'GRADE >= 79.5', lowest: true }]);
  assert.deepStrictEqual(blocksOf(GB.compute(st)), ['crule-when:0']);
  st = ruleState([{ when: '50 < FINAL', lowest: true }]);
  assert.deepStrictEqual(blocksOf(GB.compute(st)), ['crule-when:0'], 'either way round');
  st = ruleState([{ when: 'HANDOUTS >= 20 and FINAL > 50% and GRADE >= 79.5%', lowest: true }]);
  r = GB.compute(st);
  assert.deepStrictEqual(blocksOf(r), []);
  assert.deepStrictEqual(finals(r), ['A', 'B', 'F', 'F', 'C-', 'A']);
});

test('custom rule: a name that does not exist, an empty rule and a number where a test belongs are all asked about', () => {
  let r = GB.compute(ruleState([{ when: 'Handouts >= 20' }]));
  assert.ok(/Did you mean HANDOUTS\? Capital letters matter/.test(r.issues.find(i => i.key === 'crule-when:0').detail));
  r = GB.compute(ruleState([{ when: 'QUIZ > 0' }]));
  assert.ok(/Names you can use: HW, FINAL, GRADE, HANDOUTS, BONUS/.test(r.issues.find(i => i.key === 'crule-when:0').detail));
  r = GB.compute(ruleState([{ when: '  ' }]));
  assert.ok(/Say when/.test(r.issues.find(i => i.key === 'crule-when:0').title));
  r = GB.compute(ruleState([{ when: 'HANDOUTS + 1' }]));
  assert.ok(/gives a number, not a yes or a no/.test(r.issues.find(i => i.key === 'crule-when:0').detail));
  r = GB.compute(ruleState([{ when: 'GRADE_WITH_BONUS > 50%' }]));
  assert.deepStrictEqual(blocksOf(r), ['crule-when:0'], 'a bonus rule cannot depend on its own result');
  r = GB.compute(ruleState([]));
  assert.deepStrictEqual(blocksOf(r), ['crule-none']);
  for (const steps of [0, 1.5, '', null, 'two', -1]) assert.deepStrictEqual(blocksOf(GB.compute(ruleState([{ when: 'BONUS > 20', steps }]))), ['crule-steps:0'], String(steps));
  r = GB.compute(ruleState([{ when: 'BONUS > 20', then: 'sideways' }]));
  assert.deepStrictEqual(blocksOf(r), ['crule-then:0']);
  r = GB.compute(ruleState([{ when: 'BONUS > 20', then: 'atleast', letter: 'Z' }]));
  assert.deepStrictEqual(blocksOf(r), ['crule-letter:0']);
  r = GB.compute(ruleState([{ when: 'HW / FINAL > 1', lowest: true }]));
  assert.deepStrictEqual(blocksOf(r), ['crule-eval:0'], 'a final of 0 divides by zero for one student');
  assert.ok(/division by zero \(first seen for Three, S\)/.test(r.issues.find(i => i.key === 'crule-eval:0').detail));
  assert.strictEqual(r.students[2].finalLetter, '');
});

test('custom rule: short names that cannot work in a rule are refused', () => {
  const tryKey = key => { const st = ruleState([{ when: 'BONUS > 20', lowest: true }]); st.scheme.bonus.items[0].key = key; return GB.compute(st); };
  assert.deepStrictEqual(blocksOf(tryKey('FINAL')), ['cname:0'], 'the name of a graded part');
  assert.deepStrictEqual(blocksOf(tryKey('and')), ['cname:0']);
  assert.deepStrictEqual(blocksOf(tryKey('BONUS')), ['cname:0']);
  assert.deepStrictEqual(blocksOf(tryKey('hand outs')), ['cname:0']);
  assert.deepStrictEqual(blocksOf(tryKey('constructor')), ['cname:0']);
  assert.deepStrictEqual(blocksOf(tryKey('')), [], 'no short name: the source goes by b1');
  const st = ruleState([{ when: 'b1 >= 20 and FINAL > 0', lowest: true }]);
  st.scheme.bonus.items[0].key = '';
  assert.deepStrictEqual(finals(GB.compute(st)), ['A', 'B', 'F', 'D-', 'C-', 'A']);
  // a part called IF would be read as the function: asked about, only when custom rules are on
  const st2 = ruleState([{ when: 'BONUS > 20', lowest: true }]);
  st2.scheme.components[0].id = 'Not';
  assert.ok(blocksOf(GB.compute(st2)).indexOf('cname:0') >= 0);
  st2.scheme.bonus.rule.mode = 'none'; st2.scheme.export = [{ name: 'Grade', kind: 'percent', outOf: 100, isNew: true }];
  assert.deepStrictEqual(blocksOf(GB.compute(st2)), []);
});

test('custom rules: every rule that fits counts, or only the first one', () => {
  const tiers = [{ when: 'HANDOUTS >= 20', steps: 2, lowest: true }, { when: 'HANDOUTS >= 5', steps: 1, lowest: true }];
  let st = ruleState(tiers, 'all');
  let r = GB.compute(st);
  assert.deepStrictEqual(finals(r), ['A', 'A-', 'D+', 'D+', 'C', 'A'], 'three steps for the first four, one for the fifth');
  st = ruleState(tiers, 'first');
  r = GB.compute(st);
  assert.deepStrictEqual(finals(r), ['A', 'B+', 'D', 'D', 'C', 'A'], 'two steps for the first four, one for the fifth');
  assert.deepStrictEqual(r.ruleStats, [{ fits: 4, used: 4, unknown: 0 }, { fits: 5, used: 1, unknown: 0 }]);
  // the same tiers the other way round: the second rule can never be used, and the page says so
  st = ruleState([tiers[1], tiers[0]], 'first');
  r = GB.compute(st);
  assert.deepStrictEqual(warnsOf(r), ['crule-shadow:r2']);
  assert.ok(!r.ready);
  yes(st, 'crule-shadow:r2');
  assert.ok(GB.compute(st).ready);
  st.scheme.bonus.rule.combine = 'sometimes';
  assert.deepStrictEqual(blocksOf(GB.compute(st)), ['crule-combine']);
});

test('custom rules: percentage points from a formula, and the columns that may carry the result', () => {
  const st = ruleState([{ when: 'FINAL > 0', then: 'points', amount: 'min(BONUS / 10, 2)' }]);
  st.scheme.export = [{ name: 'With bonus', kind: 'finalPercent', outOf: 100, isNew: true }, { name: 'Final', kind: 'finalLetter', isNew: true }];
  let r = GB.compute(st);
  assert.deepStrictEqual(blocksOf(r), []);
  [92, 82, 40, 52, 70.5, 100].forEach((p, i) => close(r.students[i].finalPercent, p, 'student ' + (i + 1)));
  assert.deepStrictEqual(finals(r), ['A-', 'B-', 'F', 'F', 'C-', 'A']);
  assert.strictEqual(GB.bonusAddsPercent(st.scheme.bonus.rule), true);
  // a column that would get the grade without the bonus has to be confirmed, as with the built-in rule
  st.scheme.export = [{ name: 'Grade', kind: 'percent', outOf: 100, isNew: true }];
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['ebefore:grade']);
  // a rule that only moves letters does not produce a grade with bonus
  st.scheme.bonus.rule.rules[0] = Object.assign(st.scheme.bonus.rule.rules[0], { then: 'up', steps: 1, lowest: true });
  st.scheme.export = [{ name: 'With bonus', kind: 'finalPercent', outOf: 100, isNew: true }];
  assert.deepStrictEqual(blocksOf(GB.compute(st)), ['ekind:0']);
  // amounts that are wrong or surprising
  const amt = amount => GB.compute(ruleState([{ when: 'FINAL > 0', then: 'points', amount }]));
  assert.deepStrictEqual(blocksOf(amt('')), ['crule-amount:0']);
  assert.deepStrictEqual(blocksOf(amt('BONUS > 2')), ['crule-amount:0']);
  assert.deepStrictEqual(warnsOf(amt('2%')), ['crule-pct:r1'], '2% of a percentage point is almost never meant');
  assert.deepStrictEqual(warnsOf(amt('BONUS - 30')), ['crule-neg:r1'], 'a negative amount lowers grades');
  assert.deepStrictEqual(warnsOf(amt('BONUS - 10')), ['crule-big:r1', 'crule-neg:r1'], 'and one above 10 percentage points is asked about too');
  assert.deepStrictEqual(amt('BONUS - 10').issues.find(i => i.key === 'crule-neg:r1').students, [4, 5]);
});

test('custom rules: "at least" and "at most" a letter, and the cap wins', () => {
  const st = ruleState([{ when: 'FINAL >= 90%', then: 'atleast', letter: 'A' }, { when: 'HANDOUTS < 10', then: 'atmost', letter: 'D' }]);
  const r = GB.compute(st);
  assert.deepStrictEqual(blocksOf(r), []);
  assert.deepStrictEqual(finals(r), ['A', 'B-', 'F', 'F', 'D', 'D'], 'one is lifted to A; five and six are capped at D; an F is not raised by a cap');
  assert.deepStrictEqual(r.students.map(x => x.lowered), [false, false, false, false, true, true]);
  assert.deepStrictEqual(warnsOf(r), ['crule-clash'], 'student six fits both, and they disagree');
  assert.deepStrictEqual(r.issues.find(i => i.key === 'crule-clash').students, [5]);
  assert.strictEqual(r.stats.lowered, 2);
  const csv = GB.parseDelimited(GB.buildResultsCSV(st, r)).rows;
  assert.ok(/letter lowered by a rule/.test(csv[6][csv[0].indexOf('Notes')]));
  // the order of the rules does not change the outcome
  const st2 = ruleState([{ when: 'HANDOUTS < 10', then: 'atmost', letter: 'D' }, { when: 'FINAL >= 90%', then: 'atleast', letter: 'A' }]);
  assert.deepStrictEqual(finals(GB.compute(st2)), finals(r));
});

test('custom rules: a rule that fits everyone or nobody must be confirmed, and the yes is for that rule only', () => {
  let st = ruleState([{ when: 'BONUS >= 0', lowest: true }]);
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['crule-all:r1']);
  yes(st, 'crule-all:r1');
  assert.ok(GB.compute(st).ready);
  st.scheme.bonus.rule.rules[0].steps = 2;
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['crule-all:r1'], 'a different rule is a different question');
  st = ruleState([{ when: 'BONUS > 250' }]);
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['crule-nobody:r1']);
  yes(st, 'crule-nobody:r1');
  assert.ok(GB.compute(st).ready);
  GB.dropAnswersFor(st.scheme, 's2');
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['crule-nobody:r1'], 'a new file means the class is asked about again');
  // the Canvas test student does not decide whether a rule fits everyone
  st = ruleState([{ when: 'BONUS >= 5', lowest: true }]);
  st.roster.students[5].isTest = true;
  assert.ok(warnsOf(GB.compute(st)).indexOf('crule-all:r1') >= 0);
});

test('custom rules: nothing is decided while a value a rule needs is not known', () => {
  let st = ruleState([{ when: 'HANDOUTS >= 20 and FINAL > 0', lowest: true }]);
  delete st.files.s2;
  st.scheme.slots[1].absentPolicy = 'pending';
  let r = GB.compute(st);
  assert.deepStrictEqual(finals(r), ['', '', '', '', '', '']);
  assert.ok(!r.ready && r.columns[0].pending, 'the final letter waits for the file that is not done yet');
  // one unreadable bonus cell: that student is unknown, the others are worked out
  st = ruleState([{ when: 'HANDOUTS >= 20 and FINAL > 0', lowest: true }]);
  load(st, 's2', [['ID', 'pts'], ['1', '25'], ['2', 'lots'], ['3', '25'], ['4', '25'], ['5', '5'], ['6', '0']]);
  r = GB.compute(st);
  assert.deepStrictEqual(finals(r), ['A', '', 'F', 'D-', 'C-', 'A']);
  assert.ok(!r.ready);
  assert.strictEqual(r.ruleStats[0].unknown, 1);
  // a rule on a part with no weight waits for that part's file too
  st = ruleState([{ when: 'QUIZ >= 50%', lowest: true }]);
  st.scheme.slots.push({ id: 's3', label: 'Quiz', keyHeaders: null, keyField: null, headerRow: null, dupPolicy: null, missingPolicy: null, absentPolicy: 'pending' });
  st.scheme.components.push({ id: 'QUIZ', name: 'Quiz', type: 'columns', slot: 's3', cols: [{ h: 'q', max: 10 }], weight: 0, drop: 0, denom: null });
  r = GB.compute(st);
  assert.deepStrictEqual(finals(r), ['', '', '', '', '', '']);
  assert.ok(r.columns[0].pending, 'marked as not done yet, not as broken');
});

test('custom rules: the same rule as the built-in one gives the same letters for the whole sample class', () => {
  const a = readySample();
  const b = readySample();
  b.st.scheme.bonus.rule = Object.assign(GB.blankScheme().bonus.rule, { mode: 'custom', combine: 'all',
    rules: [{ id: 'r1', name: '', when: 'BONUS > 30', then: 'up', steps: 1, amount: '', letter: '', lowest: true }] });
  yesAll(b.st);
  const rb = GB.compute(b.st);
  assert.ok(rb.ready, JSON.stringify(rb.issues.filter(i => i.level !== 'info').map(i => i.key)));
  assert.deepStrictEqual(rb.students.map(x => x.finalLetter), a.res.students.map(x => x.finalLetter));
  assert.ok(rb.students.some(x => x.bumped));
  assert.strictEqual(GB.buildCanvasCSV(b.st, rb).csv, GB.buildCanvasCSV(a.st, a.res).csv, 'and the same Canvas file, byte for byte');
});

test('custom rules and exports survive Save setup and Save work, and an unknown effect is asked about', () => {
  const st = ruleState([{ name: 'Handouts', when: 'HANDOUTS >= 20 and FINAL > 0', lowest: false }]);
  st.scheme.reports = [GB.newReport(st.scheme, 'x1')];
  const before = finals(GB.compute(st));
  const setup = GB.readSetup(JSON.parse(JSON.stringify(GB.packSetup(st.scheme))));
  assert.deepStrictEqual(setup.notes, []);
  assert.deepStrictEqual(setup.scheme.bonus.rule.rules, st.scheme.bonus.rule.rules);
  assert.strictEqual(setup.scheme.bonus.rule.combine, 'all');
  assert.strictEqual(setup.scheme.bonus.items[0].key, 'HANDOUTS');
  assert.deepStrictEqual(setup.scheme.reports, st.scheme.reports);
  st.scheme = GB.readSetup(JSON.parse(JSON.stringify(st.scheme)), { keepAnswers: true }).scheme;
  assert.deepStrictEqual(finals(GB.compute(st)), before);
  // a setup from before these features opens with no rules, no exports and no short names
  const old = GB.readSetup(JSON.parse(JSON.stringify(Object.assign(GB.packSetup(GB.templateScheme()), { reports: undefined })))).scheme;
  assert.deepStrictEqual([old.bonus.rule.rules, old.bonus.rule.combine, old.reports, old.bonus.items[0].key], [[], 'all', [], '']);
  // things a later version might write
  const odd = JSON.parse(JSON.stringify(GB.packSetup(st.scheme)));
  odd.bonus.rule.rules[0].then = 'double';
  odd.bonus.rule.rules.push({ id: 'r1', when: 'BONUS > 1', then: 'up' }, { when: 7 });
  odd.reports[0].columns[0].kind = 'photo'; odd.reports[0].rows = 'alumni'; odd.reports[0].sortBy = 99;
  const got = GB.readSetup(odd);
  assert.strictEqual(got.notes.length, 2);
  assert.deepStrictEqual(got.scheme.bonus.rule.rules.map(q => [q.id, q.then]), [['r1', ''], ['r2', 'up'], ['r3', '']], 'ids are made unique, and nothing is guessed');
  assert.deepStrictEqual([got.scheme.reports[0].columns[0].kind, got.scheme.reports[0].rows, got.scheme.reports[0].sortBy], ['', '', null]);
  st.scheme = got.scheme;
  assert.ok(blocksOf(GB.compute(st)).indexOf('crule-then:0') >= 0);
  assert.ok(GB.buildReport(st, GB.compute(st), st.scheme.reports[0]).errors.length >= 2);
});

/* ---------- custom exports ---------- */
const col = (kind, extra) => Object.assign({ kind, ref: '', col: '', title: '', formula: '', text: '', as: 'number' }, extra);
function reportState() {
  const st = ruleState([{ name: 'Handouts', when: 'HANDOUTS >= 20 and FINAL > 0', lowest: true }]);
  return { st, res: GB.compute(st) };
}

test('custom export: the columns you choose, in your order, with numbers as numbers', () => {
  const { st, res } = reportState();
  const rep = { id: 'x1', name: 'Mine', rows: 'upload', when: '', sortBy: null, desc: false, decimals: 2, columns: [
    col('name', { title: 'Who' }), col('sisLoginId', { title: 'Login' }), col('part', { ref: 'HW', title: 'HW %' }), col('partPoints', { ref: 'FINAL', title: 'Final pts' }),
    col('partOutOf', { ref: 'FINAL', title: 'Final max' }), col('score', { ref: 'HW', col: 'hw', title: 'hw raw' }), col('grade', { title: 'Grade' }), col('letter', { title: 'Before' }),
    col('bonusItem', { ref: 'b1', title: 'Handouts' }), col('bonus', { title: 'Bonus' }), col('gradeBonus', { title: 'With bonus' }), col('finalLetter', { title: 'Final' }),
    col('rules', { title: 'Rules' }), col('inUpload', { title: 'In' }), col('status', { title: 'Status' }), col('text', { title: 'Term', text: 'Fall' }),
    col('formula', { title: 'Passed final', formula: 'FINAL >= 60% and HW > 0' }), col('formula', { title: 'Best', formula: 'max(HW, FINAL)', as: 'percent' }),
    col('formula', { title: 'Gain', formula: 'round((GRADE_WITH_BONUS - GRADE) * 100, 1) + BONUS / 100' })] };
  const b = GB.buildReport(st, res, rep);
  assert.deepStrictEqual(b.errors, []);
  assert.strictEqual(b.count, 6);
  assert.deepStrictEqual(b.head.slice(0, 4), ['Who', 'Login', 'HW %', 'Final pts']);
  assert.deepStrictEqual(b.rows[0], ['One, S', '', '90', '9', '10', '9', '90', 'A-', '25', '25', '90', 'A', 'Handouts', 'yes', 'final', 'Fall', 'yes', '90', '0.25']);
  assert.deepStrictEqual(b.rows[2].slice(16), ['no', '80', '0.25']);
  assert.deepStrictEqual(b.typed[0].slice(2, 7), [90, 9, 10, 9, 90], 'Excel gets numbers');
  assert.strictEqual(b.typed[0][7], 'A-');
  const csv = GB.parseDelimited(GB.reportCSV(b)).rows;
  assert.deepStrictEqual(csv[0], b.head); assert.deepStrictEqual(csv[6], b.rows[5]);
  const zip = GB.buildXlsx(GB.reportSheets(b));
  assert.ok(zip.length > 500 && zip[0] === 0x50 && zip[1] === 0x4b);
  // the standard columns are a ready-made start
  const std = GB.buildReport(st, res, GB.newReport(st.scheme, 'x2'));
  assert.deepStrictEqual(std.errors, []);
  assert.deepStrictEqual(std.head, ['Student name', 'SIS Login ID', 'Section', 'HW (%)', 'FINAL (%)', 'Course grade (%)', 'Letter before bonus', 'Bonus: Handouts', 'Total bonus', 'Course grade with bonus (%)', 'Final letter', 'Notes']);
});

test('custom export: which students, and in what order', () => {
  const { st, res } = reportState();
  const rep = { id: 'x1', name: '', rows: 'when', when: 'GRADE >= 70% and HANDOUTS > 0', sortBy: 1, desc: true, decimals: 1, columns: [col('name', { title: 'Who' }), col('grade', { title: 'Grade' })] };
  let b = GB.buildReport(st, res, rep);
  assert.deepStrictEqual(b.rows, [['One, S', '90'], ['Two, S', '80'], ['Five, S', '70']]);
  rep.desc = false;
  assert.deepStrictEqual(GB.buildReport(st, res, rep).rows.map(r => r[0]), ['Five, S', 'Two, S', 'One, S']);
  rep.rows = 'changed'; rep.sortBy = 0;
  assert.deepStrictEqual(GB.buildReport(st, res, rep).rows.map(r => r[0]), ['Four, S', 'One, S', 'Two, S']);
  st.excluded[1] = true;
  const res2 = GB.compute(st);
  rep.rows = 'out'; rep.sortBy = null;
  assert.deepStrictEqual(GB.buildReport(st, res2, rep).rows, [['Two, S', '']]);
  rep.rows = 'upload';
  assert.strictEqual(GB.buildReport(st, res2, rep).count, 5);
  rep.rows = 'all';
  assert.strictEqual(GB.buildReport(st, res2, rep).count, 6);
  // numbers sort as numbers, and empty cells go last in both directions
  rep.sortBy = 1; rep.desc = true;
  assert.deepStrictEqual(GB.buildReport(st, res2, rep).rows.map(r => r[1]), ['100', '90', '70', '50', '40', '']);
  rep.desc = false;
  assert.deepStrictEqual(GB.buildReport(st, res2, rep).rows.map(r => r[1]), ['40', '50', '70', '90', '100', '']);
  // a student the condition cannot be decided for is left out and counted
  load(st, 's2', [['ID', 'pts'], ['1', '25'], ['2', '25'], ['3', 'lots'], ['4', '25'], ['5', '5'], ['6', '0']]);
  delete st.excluded[1];
  rep.rows = 'when'; rep.when = 'BONUS >= 0';
  b = GB.buildReport(st, GB.compute(st), rep);
  assert.deepStrictEqual([b.count, b.skipped], [5, 1]);
});

test('custom export: anything that cannot be read stops the file instead of writing blanks', () => {
  const { st, res } = reportState();
  const errs = (columns, extra) => GB.buildReport(st, res, Object.assign({ id: 'x1', name: '', rows: 'upload', when: '', sortBy: null, desc: false, decimals: 2, columns }, extra)).errors.map(e => e.msg);
  assert.ok(/no title/.test(errs([col('name')])[0]));
  assert.ok(/both titled "a"/.test(errs([col('name', { title: 'A' }), col('grade', { title: 'a' })])[0]));
  assert.ok(/at least one column/.test(errs([])[0]));
  assert.ok(/no longer exists/.test(errs([col('part', { ref: 'QUIZ', title: 'Q' })])[0]));
  assert.ok(/no longer uses/.test(errs([col('score', { ref: 'HW', col: 'hw9', title: 'Q' })])[0]));
  assert.ok(/bonus source that no longer exists/.test(errs([col('bonusItem', { ref: 'b9', title: 'Q' })])[0]));
  assert.ok(/Choose what goes in "Q"/.test(errs([col('', { title: 'Q' })])[0]));
  assert.ok(/Write 50% if you mean 50 percent/.test(errs([col('formula', { title: 'Q', formula: 'FINAL > 50' })])[0]));
  assert.ok(/It is empty/.test(errs([col('formula', { title: 'Q' })])[0]));
  assert.ok(/division by zero/.test(errs([col('formula', { title: 'Q', formula: 'HW / FINAL' })])[0]));
  assert.ok(/Decimal places/.test(errs([col('name', { title: 'A' })], { decimals: 9 })[0]));
  assert.ok(/which students/.test(errs([col('name', { title: 'A' })], { rows: '' })[0]));
  assert.ok(/condition for which students/.test(errs([col('name', { title: 'A' })], { rows: 'when', when: 'BONUS' })[0]));
  assert.ok(/sort by/.test(errs([col('name', { title: 'A' })], { sortBy: 3 })[0]));
  assert.deepStrictEqual(GB.buildReport(st, res, { rows: 'upload', decimals: 2, columns: [col('name')] }).rows, [], 'no rows while there is an error');
  // text a spreadsheet would run is written as text
  st.roster.students[0].name = '=HYPERLINK("x")';
  const b = GB.buildReport(st, GB.compute(st), { rows: 'all', decimals: 2, columns: [col('name', { title: '+Who' }), col('text', { title: 'T', text: '@x' })] });
  assert.deepStrictEqual(GB.parseDelimited(GB.reportCSV(b)).rows.slice(0, 2), [["'+Who", 'T'], ["'=HYPERLINK(\"x\")", "'@x"]]);
});

test('custom export: a grade just under a cutoff is never written as the cutoff, and partial results leave blanks', () => {
  const st = tiny([part('HW', 'hw', 100, 100000)], [['ID', 'hw'], ['1', '92996'], ['2', '50000']]);
  const rep = { rows: 'upload', decimals: 2, columns: [col('grade', { title: 'G' }), col('letter', { title: 'L' }), col('formula', { title: 'F', formula: 'GRADE * 100' })] };
  assert.deepStrictEqual(GB.buildReport(st, GB.compute(st), rep).rows[0], ['92.99', 'A-', '92.99'], 'the grade column follows the same rule as the Canvas file, and so does a formula that shows the grade in percent');
  delete st.files.s1;
  st.scheme.slots[0].absentPolicy = 'pending';
  const b = GB.buildReport(st, GB.compute(st), rep);
  assert.deepStrictEqual(b.errors, []);
  assert.deepStrictEqual(b.rows, [['', '', ''], ['', '', '']]);
});

/* ---------- v1.7.1: what an independent review of the custom rules found ---------- */
test('custom rules: a share wrapped in arithmetic or a function is still checked against plain numbers', () => {
  const names = GB.ruleNames(ruleState([]).scheme);
  const bad = src => { try { GB.checkFormula(src, 'bool', names); return ''; } catch (e) { return e.message; } };
  ['avg(HW, FINAL) >= 65', '(HW + FINAL) / 2 >= 65', 'max(FINAL, HW) > 50', 'round(GRADE, 2) >= 69.5', 'FINAL + 0 > 50', '50 <= FINAL', 'not FINAL > 50',
    'FINAL > 50.0', 'FINAL > 25 + 25', 'if(HW > 0, FINAL, HW) > 50', 'abs(FINAL - HW) > 5', 'HANDOUTS >= 20 or avg(HW, FINAL) >= 65'].forEach(src =>
    assert.ok(/never compared with/.test(bad(src)), src + ' -> ' + bad(src)));
  assert.strictEqual(bad('FINAL > 50'), 'FINAL is a share from 0% to 100%, so it is never compared with 50. Write 50% if you mean 50 percent');
  assert.ok(/HW and FINAL are shares.*Write 65%/.test(bad('avg(HW, FINAL) >= 65')), bad('avg(HW, FINAL) >= 65'));
  ['HANDOUTS + 0 >= 20%', 'max(HANDOUTS, BONUS) >= 20%', 'round(HANDOUTS) = 20%'].forEach(src => assert.ok(/not a percentage/.test(bad(src)), src + ' -> ' + bad(src)));
  // a bare share and bare points do not go together
  ['GRADE + BONUS >= 90', 'FINAL > HANDOUTS', 'max(FINAL, HANDOUTS) > 0', 'sum(HW, BONUS) > 1'].forEach(src => assert.ok(/mixes two scales/.test(bad(src)), src + ' -> ' + bad(src)));
  // written correctly, including the deliberate conversions, nothing is refused
  ['avg(HW, FINAL) >= 65%', '(HW + FINAL) / 2 >= 0.65', 'FINAL * 100 > 50', 'GRADE * 100 + BONUS >= 90', 'GRADE + BONUS / 100 >= 90%', 'HW + FINAL > 1.5', 'HANDOUTS / 25 >= 80%',
    'HANDOUTS >= 20 and FINAL > 0', 'BONUS > 35 or HANDOUTS >= 8', 'GRADE >= 59.5% and not (FINAL = 0)', 'FINAL > 100%', 'FINAL >= 0.5', 'round(GRADE * 100) >= 90', 'if(FINAL > 0, BONUS, 0) > 30',
    'FINAL / HW > 2', 'HANDOUTS * 2 > 40', 'abs(HW - FINAL) < 10%'].forEach(src => assert.strictEqual(bad(src), '', src));
  // the rule the review used: it is refused instead of quietly never applying its second half
  const r = GB.compute(ruleState([{ when: 'HANDOUTS >= 20 or avg(HW, FINAL) >= 65', lowest: true }]));
  assert.deepStrictEqual(blocksOf(r), ['crule-when:0']); assert.strictEqual(r.ready, false);
  assert.deepStrictEqual(finals(GB.compute(ruleState([{ when: 'HANDOUTS >= 20 or avg(HW, FINAL) >= 65%', lowest: true }]))), ['A', 'B', 'D-', 'D-', 'C', 'A']);
  // an export formula is checked the same way
  const st = ruleState([{ when: 'BONUS > 100' }]); st.scheme.acks['crule-nobody:r1'] = true;
  const rep = GB.newReport(st.scheme, 'x1'); rep.columns = [{ kind: 'formula', ref: '', col: '', title: 'T', formula: 'avg(HW, FINAL) >= 65', text: '', as: 'number' }];
  assert.ok(/never compared with 65/.test(GB.buildReport(st, GB.compute(st), rep).errors[0].msg));
});

test('custom rules: GRADE is the grade the letters are decided on, so it follows the rounding rule', () => {
  const mk = round => {
    const st = tiny([part('HW', 'hw', 100)], [['ID', 'hw'], ['1', '89.46'], ['2', '89.5'], ['3', '70']],
      [['Student', 'ID', 'SIS User ID', 'SIS Login ID', 'Section'], ['    Points Possible', '', '', '', ''], ['One, S', '11', '1', 'one', 'A'], ['Two, S', '12', '2', 'two', 'A'], ['Three, S', '13', '3', 'three', 'A']]);
    st.scheme.components[0].denom = 100;
    st.scheme.rounding = round ? { mode: 'round', decimals: 1 } : { mode: 'exact', decimals: 2 };
    st.scheme.bonus.rule = Object.assign(GB.blankScheme().bonus.rule, { mode: 'custom', combine: 'all',
      rules: [{ id: 'r1', name: '', when: 'GRADE >= 89.5%', then: 'atleast', steps: 1, amount: '', letter: 'A-', lowest: null }] });
    st.scheme.export = [{ name: 'Final', kind: 'finalLetter', isNew: true }];
    return st;
  };
  let st = mk(true), r = GB.compute(st);
  assert.deepStrictEqual(r.students.map(x => GB.shownPercent(st.scheme, x.percent, 2)), ['89.5', '89.5', '70'], 'both students show 89.5');
  assert.deepStrictEqual(finals(r).slice(0, 2), ['A-', 'A-'], 'and both get what a rule on 89.5% gives');
  st = mk(false); r = GB.compute(st);
  assert.deepStrictEqual(finals(r).slice(0, 2), ['B+', 'A-'], 'without rounding the exact grade decides');
  // the export builder agrees with the grade it prints next to it
  st = mk(true); r = GB.compute(st);
  const rep = GB.newReport(st.scheme, 'x1'); rep.rows = 'all';
  rep.columns = [{ kind: 'grade', ref: '', col: '', title: 'G', formula: '', text: '', as: 'number' }, { kind: 'formula', ref: '', col: '', title: 'T', formula: 'GRADE >= 89.5%', text: '', as: 'number' },
    { kind: 'formula', ref: '', col: '', title: 'W', formula: 'GRADE_WITH_BONUS * 100', text: '', as: 'number' }];
  const b = GB.buildReport(st, r, rep);
  assert.deepStrictEqual(b.errors, []);
  assert.deepStrictEqual(b.rows.slice(0, 2).map(x => x.slice(0, 2)), [['89.5', 'yes'], ['89.5', 'yes']]);
  assert.strictEqual(Number(b.rows[0][2]), 89.5);
});

test('custom rules: two "move up" rules with different lowest-letter answers give the same letters in either order', () => {
  const a = { when: 'HANDOUTS >= 20', lowest: false }, b = { when: 'HANDOUTS >= 20', lowest: true };
  const one = GB.compute(ruleState([a, b])), two = GB.compute(ruleState([b, a]));
  assert.deepStrictEqual(finals(one), finals(two));
  assert.deepStrictEqual(finals(one), ['A', 'B+', 'D-', 'D-', 'C-', 'A'], 'a student at F is lifted by the rule that says so, once; everyone else moves two steps (A is the top)');
  assert.strictEqual(one.ready, true);
  // still asked for each rule that has no answer
  assert.deepStrictEqual(blocksOf(GB.compute(ruleState([{ when: 'HANDOUTS >= 20' }, b]))), ['crule-lowest:0']);
  assert.deepStrictEqual(blocksOf(GB.compute(ruleState([b, { when: 'HANDOUTS >= 20' }]))), ['crule-lowest:1']);
});

test('custom rules: a large amount is asked about, and a confirmation does not outlive a change to what a name stands for', () => {
  let st = ruleState([{ when: 'FINAL > 0', then: 'points', amount: 'BONUS' }]);
  let r = GB.compute(st);
  assert.deepStrictEqual(warnsOf(r), ['crule-big:r1']); assert.strictEqual(r.ready, false);
  assert.ok(/25/.test(r.issues.find(i => i.key === 'crule-big:r1').detail));
  yesAll(st); assert.strictEqual(GB.compute(st).ready, true);
  st.scheme.bonus.items[0].scale = 2;                    // the same rule text now means twice as much
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['crule-big:r1'], 'so it is asked again');
  assert.deepStrictEqual(warnsOf(GB.compute(ruleState([{ when: 'FINAL > 0', then: 'points', amount: 'min(BONUS / 10, 2)' }]))), []);
  assert.deepStrictEqual(warnsOf(GB.compute(ruleState([{ when: 'FINAL > 0', then: 'points', amount: '10' }]))), [], 'ten points is not over the line');
  // "fits nobody" confirmed for one meaning of HANDOUTS is asked again for another
  st = ruleState([{ when: 'HANDOUTS > 100' }]);
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['crule-nobody:r1']);
  yesAll(st); assert.strictEqual(GB.compute(st).ready, true);
  st.scheme.bonus.items[0].scale = 0.5;
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['crule-nobody:r1']);
});

test('saved files: an unknown way of combining rules is asked about, and a __proto__ key stays harmless', () => {
  const st = ruleState([{ when: 'HANDOUTS >= 20', lowest: true }, { when: 'FINAL = 0', then: 'atmost', letter: 'F' }]);
  const raw = JSON.parse(JSON.stringify(GB.packSetup(st.scheme)));
  raw.bonus.rule.combine = 'best';
  const got = GB.readSetup(raw);
  assert.strictEqual(got.scheme.bonus.rule.combine, '', 'not turned into "every rule counts"');
  assert.ok(got.notes.some(n => /several bonus rules/.test(n)));
  st.scheme = got.scheme;
  const r = GB.compute(st);
  assert.ok(blocksOf(r).indexOf('crule-combine') >= 0); assert.strictEqual(r.ready, false);
  assert.ok(r.students.every(x => x.finalLetter == null || x.finalLetter === ''), 'no final letter is worked out until it is chosen');
  // a file without the field (every earlier version) still means "every rule counts", and the built-in rules never ask
  const old = JSON.parse(JSON.stringify(GB.packSetup(st.scheme))); delete old.bonus.rule.combine;
  assert.strictEqual(GB.readSetup(old).scheme.bonus.rule.combine, 'all');
  const step = JSON.parse(JSON.stringify(GB.packSetup(GB.templateScheme()))); step.bonus.rule.combine = 'best';
  assert.deepStrictEqual(GB.readSetup(step).notes.filter(n => /several bonus rules/.test(n)), []);
  // __proto__ as a key of a rule, a part or the file itself
  const evil = JSON.parse(JSON.stringify(GB.packSetup(ruleState([{ when: 'HANDOUTS >= 20', lowest: true }]).scheme))
    .replace('"when":', '"__proto__":{"x":1},"when":').replace('"components":[{', '"components":[{"__proto__":{"y":1},').replace(/^\{/, '{"__proto__":{"z":1},'));
  const sc = GB.readSetup(evil).scheme;
  assert.strictEqual(Object.getPrototypeOf(sc.bonus.rule.rules[0]), Object.prototype);
  assert.strictEqual(Object.getPrototypeOf(sc.components[0]), Object.prototype);
  assert.strictEqual(sc.bonus.rule.rules[0].x, undefined); assert.strictEqual(sc.components[0].y, undefined); assert.strictEqual(sc.z, undefined);
});

/* ---------- v1.7.2: what the second independent review of the custom rules found ---------- */
test('custom rules: the share/points check covers every function name, weighted sums, added constants and amounts', () => {
  const names = GB.ruleNames(ruleState([]).scheme);
  const bad = (src, want) => { try { GB.checkFormula(src, want || 'bool', names); return ''; } catch (e) { return e.message; } };
  const refused = (list, re) => list.forEach(src => assert.ok(re.test(bad(src)), src + ' -> ' + (bad(src) || 'accepted')));
  // every way of writing an average, a largest or a sum
  ['avg', 'average', 'mean', 'max', 'min', 'sum', 'AVERAGE', 'Mean'].forEach(fn => refused([fn + '(HW, FINAL) >= 90 or HANDOUTS >= 3'], /never compared with 90|far from 90/));
  // a share times or divided by something is still a share
  refused(['(2 * HW + 3 * FINAL) / 5 >= 90 or HANDOUTS >= 3', 'FINAL * 1.05 >= 90', 'HW * 0.4 + FINAL * 0.6 >= 60', 'FINAL / 2 > 30', '-FINAL < -50', 'FINAL * 100 > 250'], /never compared with|far from/);
  // a plain number added to a share, or put next to it in a function
  refused(['FINAL >= HW + 10 or HANDOUTS >= 3', 'GRADE + 5 >= 90% and HANDOUTS >= 3', 'FINAL - 50 > 0', 'max(FINAL, 50) > HW', 'if(HW > 0, FINAL, 50) > HW', 'HW >= FINAL - 10'], /does not go with/);
  // points next to a percentage
  refused(['HANDOUTS + 50% >= 2', 'BONUS >= HANDOUTS + 20%', 'max(HANDOUTS, 20%) > 1', 'HANDOUTS - 10% > 0'], /not a percentage/);
  // a share already turned into percent next to a % number, or next to a share that was not
  refused(['FINAL * 100 > 50%', 'GRADE * 100 + BONUS >= 90%', 'FINAL / 0.01 >= 50%'], /already in percent/);
  refused(['FINAL * 100 > HW', 'HW * 100 + FINAL > 50'], /same scale/);
  refused(['GRADE + BONUS / 100 >= 90', 'if(HW > 0, FINAL, BONUS) >= 50', 'if(HW > 0, FINAL, HANDOUTS) > 0'], /never compared with|mixes two scales/);
  // the sign of the number is kept in the message
  assert.ok(/compared with -50\. Write -50%/.test(bad('GRADE > -50')), bad('GRADE > -50'));
  // what an instructor may write is accepted, extra credit above 100% included
  ['FINAL >= 105%', 'HW + FINAL > 1.5', 'GRADE <= 200%', 'FINAL >= HW + 10%', 'FINAL >= HW + 0.1', 'GRADE + 5% >= 90%', 'GRADE + 0.05 >= 0.9', 'FINAL - 50% > 0', '(2 * HW + 3 * FINAL) / 5 >= 90%',
    'average(HW, FINAL) >= 0.9', 'mean(HW, FINAL) >= 90%', 'FINAL * 1.05 >= 90%', 'HW * 0.4 + FINAL * 0.6 >= 60%', 'FINAL * 100 > 50', 'FINAL * 100 >= HW * 100 + 10', 'GRADE * 100 + BONUS >= 90',
    'GRADE + BONUS / 100 >= 90%', 'HANDOUTS / 25 >= 80%', 'HANDOUTS + 5 >= 20', 'HANDOUTS >= 1', 'BONUS >= 0.5', 'HANDOUTS >= BONUS - 5', '1 - GRADE < 10%', 'abs(HW - FINAL) <= 0.2', 'round(GRADE, 3) >= 0.895',
    'max(FINAL, 0.5) > HW', 'FINAL > 0', 'FINAL = 100%', 'HW != 0 and FINAL < 100%', 'FINAL / HW >= 1.5', 'HANDOUTS * 100 / 25 >= 80', 'if(FINAL > 0, HANDOUTS, 0) >= 20', 'FINAL * 100 / 100 > 50%',
    'floor(GRADE * 100) >= 90', 'GRADE * 100 >= 89.5', '-FINAL < -50%'].forEach(src => assert.strictEqual(bad(src), '', src));
  // amounts: percentage points, so a share on its own is the * 100 that was forgotten
  const amt = amount => GB.compute(ruleState([{ when: 'FINAL > 0', then: 'points', amount }]));
  ['90% - GRADE', 'FINAL', '1 - GRADE', 'max(HW, FINAL)', 'GRADE - 50%'].forEach(a => {
    const r = amt(a); assert.deepStrictEqual(blocksOf(r), ['crule-amount:0'], a); assert.ok(/Multiply it by 100/.test(r.issues.find(i => i.key === 'crule-amount:0').detail), a);
  });
  ['(90% - GRADE) * 100', 'FINAL * 5', 'FINAL * 2', 'min(BONUS / 10, 2)', '2', 'if(HW > 50%, 2, 1)', 'HANDOUTS / 10', '(1 - GRADE) * 10'].forEach(a => assert.deepStrictEqual(blocksOf(amt(a)), [], a));
  assert.deepStrictEqual(warnsOf(amt('2%')), ['crule-pct:r1']); assert.deepStrictEqual(warnsOf(amt('1% + 1%')), ['crule-pct:r1'], 'also when the % number is written as a sum');
  // the rule from the review is now refused, and its correct form moves the right student
  assert.deepStrictEqual(blocksOf(GB.compute(ruleState([{ when: 'average(HW, FINAL) >= 90 or HANDOUTS >= 30', lowest: true }]))), ['crule-when:0']);
  assert.deepStrictEqual(finals(GB.compute(ruleState([{ when: 'average(HW, FINAL) >= 90% or HANDOUTS >= 30', lowest: true }]))), ['A', 'B-', 'F', 'F', 'C-', 'A'], 'only the two students at 90% or above fit; the top letter stays');
  // the text of a rule can be written out again
  const text = src => GB.formulaText(GB.parseFormula(src, { logic: true }));
  [['(HW + FINAL) / 2 >= 65%', '(HW + FINAL) / 2 >= 65%'], ['not (FINAL = 0) and HW>0.5 or BONUS>3', 'not FINAL = 0 and HW > 0.5 or BONUS > 3'], ['a and (b > 1 or c < 2)', 'a and (b > 1 or c < 2)'],
    ['-(a - b) * 2 >= if(a > 0, max(a, b), 59.5%)', '-(a - b) * 2 >= if(a > 0, max(a, b), 59.5%)'], ['a - (b - c) != a / (b * c)', 'a - (b - c) != a / (b * c)']].forEach(x => {
    assert.strictEqual(text(x[0]), x[1]);
    assert.strictEqual(text(text(x[0])), x[1], 'and reading the written text gives the same formula');
  });
});

test('custom rules: a part of a rule that is the same for every student is asked about, whatever its shape', () => {
  // HW / FINAL is a ratio the formula check cannot judge; nobody reaches 50, so that half of the rule does nothing
  let st = ruleState([{ when: 'HW / max(FINAL, 0.01) >= 50 and HANDOUTS < 0 or HANDOUTS >= 20', lowest: true }]);
  let r = GB.compute(st);
  assert.deepStrictEqual(blocksOf(r), []);
  assert.deepStrictEqual(warnsOf(r), ['crule-part:r1']); assert.strictEqual(r.ready, false, 'not ready until it is confirmed');
  const is = r.issues.find(i => i.key === 'crule-part:r1');
  assert.ok(/"HANDOUTS < 0" is false for all 6 students/.test(is.detail), is.detail);
  assert.ok(!/HANDOUTS >= 20" is/.test(is.detail), 'the part that does differ between students is not listed');
  yesAll(st); assert.strictEqual(GB.compute(st).ready, true);
  // the answer belongs to this rule and this class: a change to either asks again
  st.scheme.bonus.rule.rules[0].when = 'HW / max(FINAL, 0.01) >= 50 and HANDOUTS < 0 or HANDOUTS >= 25';
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['crule-part:r1']);
  // a part that is true for everyone is listed too: it is what "GRADE + 0.5 >= 90%"-style slips look like
  r = GB.compute(ruleState([{ when: 'GRADE + 0.9 >= 90% and HANDOUTS >= 20', lowest: true }]));
  assert.deepStrictEqual(warnsOf(r), ['crule-part:r1']);
  assert.ok(/"GRADE \+ 0\.9 >= 90%" is true for all 6 students/.test(r.issues.find(i => i.key === 'crule-part:r1').detail));
  // the ordinary rule, where each part divides the class, asks nothing
  assert.deepStrictEqual(warnsOf(GB.compute(ruleState([{ when: 'HANDOUTS >= 20 and FINAL > 0', lowest: true }]))), []);
  // one test only: "fits everyone" and "fits nobody" already cover it, so it is not asked twice
  assert.deepStrictEqual(warnsOf(GB.compute(ruleState([{ when: 'HANDOUTS >= 100' }]))), ['crule-nobody:r1']);
  assert.deepStrictEqual(warnsOf(GB.compute(ruleState([{ when: 'HANDOUTS >= 100 and FINAL > 0' }]))), ['crule-nobody:r1']);
  // a test that cannot be worked out for someone (division by zero in a branch that is not used) is left out, not guessed
  r = GB.compute(ruleState([{ when: 'if(FINAL > 0, HW / FINAL, 0) >= 1 and HANDOUTS >= 20', lowest: true }]));
  assert.deepStrictEqual(blocksOf(r), []); assert.deepStrictEqual(warnsOf(r), []);
});

test('custom rules: confirmations follow every part and weight, and an export formula in percent agrees with the letter', () => {
  // "fits nobody" was confirmed for one way of building the grade
  const st = ruleState([{ when: 'GRADE > 100%' }]);
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['crule-nobody:r1']);
  yesAll(st); assert.strictEqual(GB.compute(st).ready, true);
  st.scheme.components[0].weight = 40; st.scheme.components[1].weight = 60;
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['crule-nobody:r1'], 'changed weights: asked again');
  yesAll(st);
  st.scheme.rounding = { mode: 'round', decimals: 0 };
  assert.ok(warnsOf(GB.compute(st)).indexOf('crule-nobody:r1') >= 0, 'changed rounding: asked again');
  // export: with no rounding, 92.996 is A-, and no column may print 93 next to it
  const t = tiny([part('HW', 'hw', 100, 100000)], [['ID', 'hw'], ['1', '92996'], ['2', '89500']]);
  const c = (formula, as) => ({ kind: 'formula', ref: '', col: '', title: formula + (as || ''), formula, text: '', as: as || 'number' });
  const b = GB.buildReport(t, GB.compute(t), { rows: 'upload', decimals: 2, columns: [c('GRADE', 'percent'), c('GRADE * 100'), c('100 * GRADE'), c('GRADE_WITH_BONUS', 'percent'), c('GRADE'), c('round(GRADE * 100, 1)')] });
  assert.deepStrictEqual(b.errors, []);
  assert.deepStrictEqual(b.rows[0].slice(0, 4), ['92.99', '92.99', '92.99', '92.99']);
  assert.strictEqual(b.rows[0][4], '0.93', 'a bare share is shown as the number it is');
  assert.strictEqual(b.rows[0][5], '93', 'rounding that the formula itself asks for is done');
  const b0 = GB.buildReport(t, GB.compute(t), { rows: 'upload', decimals: 0, columns: [c('GRADE', 'percent'), c('GRADE * 100')] });
  assert.deepStrictEqual(b0.rows, [['92', '92'], ['89', '89']], 'with no decimals 89.5 (B+) is not written as 90');
});

/* ---------- v1.7.3: what the third independent review of the custom rules found ---------- */
test('custom rules: points added to a share, numbers inside if, and 1 standing for 100% are not guessed at', () => {
  const names = GB.ruleNames(ruleState([]).scheme);
  const bad = (src, want) => { try { GB.checkFormula(src, want || 'bool', names); return ''; } catch (e) { return e.message; } };
  const refused = (list, re) => list.forEach(src => assert.ok(re.test(bad(src)), src + ' -> ' + (bad(src) || 'accepted')));
  // points next to a share on the 0..1 scale: only a point worth a hundredth or less belongs there
  refused(['GRADE + HANDOUTS / 10 >= 90%', 'GRADE + HANDOUTS * 0.1 >= 90%', 'GRADE + BONUS / 50 >= 90%', 'max(FINAL, HANDOUTS / 25) >= 80%', 'HW * 0.5 + FINAL * 0.5 + BONUS / 10 >= 90%'], /mixes two scales/);
  assert.ok(/one point would count as 10 percentage points/.test(bad('GRADE + HANDOUTS / 10 >= 90%')), bad('GRADE + HANDOUTS / 10 >= 90%'));
  // a number without its % sign inside if, max or min
  refused(['GRADE >= if(HANDOUTS >= 20, 85, 90%)', 'GRADE >= max(85, 90%)', 'GRADE >= if(HANDOUTS >= 20, 85%, 90)', 'FINAL >= 50% + 10'], /next to a percentage/);
  refused(['GRADE >= if(HANDOUTS >= 20, 85, 90)', 'GRADE >= 90 - if(HANDOUTS >= 20, 5, 0)'], /never compared with|does not go with/);
  // 1 and above next to a bare share: 100%, or one point?
  refused(['FINAL >= 1', 'HANDOUTS >= 20 and FINAL >= 1', 'FINAL > 1', 'FINAL = 1', 'FINAL >= 1.05', 'GRADE <= 2', 'max(HW, FINAL) >= 1', 'FINAL * 0.5 >= 1'], /where 1 means 100%/);
  assert.ok(/Write 105%/.test(bad('FINAL >= 1.05')), bad('FINAL >= 1.05'));
  // a share on the percent scale next to a plain fraction
  refused(['GRADE * 100 >= 0.9', '(HW + FINAL) * 50 > 0.5'], /means 0\.[59] percent/);
  // the two refusals the review found contradicting each other now agree: this is a share again
  assert.strictEqual(bad('(HW * 100 + FINAL * 100) / 200 >= 90%'), '');
  assert.ok(/Write 90%/.test(bad('(HW * 100 + FINAL * 100) / 200 >= 90')), bad('(HW * 100 + FINAL * 100) / 200 >= 90'));
  // what an instructor may write
  ['GRADE + BONUS / 100 >= 90%', 'GRADE + HANDOUTS / 1000 >= 90%', 'GRADE * 100 + HANDOUTS / 10 >= 90', 'GRADE * 100 + HANDOUTS * 2 >= 90', 'GRADE >= if(HANDOUTS >= 20, 85%, 90%)', 'GRADE >= if(HANDOUTS >= 20, 0.85, 90%)',
    'GRADE * 100 >= if(HANDOUTS >= 20, 85, 90)', 'GRADE * 100 >= 90 * max(HW, FINAL)', 'HW * 100 >= FINAL * 95', 'HW * 0.98 + FINAL * 0.02 >= 60%', 'GRADE * 100 + FINAL * 2 >= 90', 'FINAL * 100 >= 1', 'GRADE * 100 > 0',
    'FINAL >= 100%', 'FINAL < 100%', 'HW + FINAL >= 1', '1 - GRADE <= 10%', 'HW * FINAL >= 50%', 'GRADE * if(HANDOUTS >= 20, 1.05, 1) >= 90%', 'HANDOUTS / 25 >= FINAL', 'FINAL * 5 + HANDOUTS / 10 >= 3',
    'GRADE * 100 >= BONUS + 60', 'HANDOUTS >= if(FINAL > 0, 20, 25)'].forEach(src => assert.strictEqual(bad(src), '', src));
  // the rules from the review, on its seven students
  const st7 = rules => {
    const st = tiny([part('HW', 'hw', 50), part('FINAL', 'final', 50)], [['ID', 'hw', 'final'], ['1', '9', '9'], ['2', '8', '8'], ['3', '5', '5'], ['4', '7', '7'], ['5', '6', '6'], ['6', '10', '10'], ['7', '9', '10']],
      CANVAS6.concat([['Seven, S', '7']]));
    st.scheme.slots.push({ id: 's2', label: 'Handouts', keyHeaders: null, keyField: null, headerRow: null, dupPolicy: null, missingPolicy: null, absentPolicy: null });
    load(st, 's2', [['ID', 'pts'], ['1', '25'], ['2', '10'], ['3', '3'], ['4', '0'], ['5', '0'], ['6', '2'], ['7', '25']]);
    st.scheme.bonus.items = [{ id: 'b1', key: 'HANDOUTS', name: 'Handouts', type: 'lookup', slot: 's2', cols: [], valueHeader: 'pts', distinctHeader: null, scale: 1 }];
    st.scheme.bonus.rule = Object.assign(GB.blankScheme().bonus.rule, { mode: 'custom', combine: 'all', rules: rules.map((q, n) => Object.assign({ id: 'r' + (n + 1), name: '', when: '', then: 'up', steps: 1, amount: '', letter: '', lowest: true }, q)) });
    st.scheme.export = [{ name: 'Final', kind: 'finalLetter', isNew: true }]; st.scheme.acks['eletter:final'] = true;
    return st;
  };
  assert.deepStrictEqual(blocksOf(GB.compute(st7([{ when: 'GRADE + HANDOUTS / 10 >= 90%' }]))), ['crule-when:0']);
  assert.deepStrictEqual(blocksOf(GB.compute(st7([{ when: 'GRADE >= if(HANDOUTS >= 20, 85, 90%)' }]))), ['crule-when:0']);
  let r = GB.compute(st7([{ when: 'GRADE * 100 + HANDOUTS / 10 >= 90' }]));
  assert.deepStrictEqual(blocksOf(r), []); assert.strictEqual(r.students[1].finalLetter, 'B-', 'the student at 80% with 10 handouts is not moved');
  r = GB.compute(st7([{ when: 'GRADE >= if(HANDOUTS >= 20, 85%, 90%)' }]));
  assert.strictEqual(r.students[0].letter, 'A-'); assert.strictEqual(r.students[0].finalLetter, 'A', 'the student at 90% with 25 handouts is moved');
});

test('custom rules: a small amount built from a share is asked about, and a guard before a division works', () => {
  const amt = amount => GB.compute(ruleState([{ when: 'HANDOUTS >= 20', then: 'points', amount }]));
  ['GRADE * 5%', 'GRADE * 0.05', '(1 - GRADE) * 0.2', 'FINAL * 2', 'FINAL * 100 / 100'].forEach(a => { const r = amt(a); assert.deepStrictEqual(blocksOf(r), [], a); assert.deepStrictEqual(warnsOf(r), ['crule-small:r1'], a); assert.strictEqual(r.ready, false, a); });
  assert.ok(/at most about 0\.05 of a percentage point$/.test(amt('GRADE * 5%').issues.find(i => i.key === 'crule-small:r1').title));
  assert.ok(/at most about 2 percentage points$/.test(amt('FINAL * 2').issues.find(i => i.key === 'crule-small:r1').title));
  ['(90% - GRADE) * 1', '1 * FINAL', 'FINAL / 1'].forEach(a => assert.deepStrictEqual(blocksOf(amt(a)), ['crule-amount:0'], a + ': times one is still a bare share'));
  ['GRADE * 100 * 5%', 'GRADE * 5', 'FINAL * 2.5', '(1 - GRADE) * 10'].forEach(a => { const r = amt(a); assert.deepStrictEqual(blocksOf(r), [], a); assert.deepStrictEqual(warnsOf(r), [], a); });
  // a % number inside an if is still a fraction of a point
  assert.deepStrictEqual(warnsOf(amt('if(FINAL > 50%, 2%, 1)')), ['crule-pct:r1']);
  assert.deepStrictEqual(warnsOf(amt('if(FINAL > 50%, 2, 1)')), []);
  // and / or stop as soon as the answer is known
  const ev = (src, env) => GB.evalFormula(GB.parseFormula(src, { logic: true }), env);
  assert.strictEqual(ev('A > 0 and B / A >= 2', { A: 0, B: 5 }), false); assert.strictEqual(ev('A = 0 or B / A >= 2', { A: 0, B: 5 }), true);
  assert.strictEqual(ev('A > 0 and B / A >= 2', { A: 2, B: 5 }), true); assert.strictEqual(ev('A > 0 and B / A >= 2', { A: null, B: 5 }), null, 'an unknown left side stays unknown');
  assert.throws(() => ev('B / A >= 2 and A > 0', { A: 0, B: 5 }), /division by zero/);
  let r = GB.compute(ruleState([{ when: 'FINAL > 0 and HW / FINAL >= 110%', lowest: true }]));      // student 3 has 0 on the final
  assert.deepStrictEqual(blocksOf(r), [], 'the guard keeps the division from ever running for that student');
  r = GB.compute(ruleState([{ when: 'HW / FINAL >= 110% and FINAL > 0', lowest: true }]));
  assert.deepStrictEqual(blocksOf(r), ['crule-eval:0'], 'written the other way round it is still reported, not guessed');
  // a rule and the letter agree for a grade a hair under a cutoff, whichever scale the rule is written on
  const hair = when => {
    const st = tiny([part('HW', 'hw', 100, 100)], [['ID', 'hw'], ['1', '92.99999995'], ['2', '92.9999999995'], ['3', '50']], CANVAS6.slice(0, 5));
    st.scheme.bonus.rule = Object.assign(GB.blankScheme().bonus.rule, { mode: 'custom', combine: 'all', rules: [{ id: 'r1', name: '', when, then: 'atleast', steps: 1, amount: '', letter: 'A', lowest: null }] });
    st.scheme.export = [{ name: 'Final', kind: 'finalLetter', isNew: true }]; st.scheme.acks['eletter:final'] = true;
    const r = GB.compute(st); return r.students.slice(0, 2).map(x => x.letter + '>' + x.finalLetter);
  };
  assert.deepStrictEqual(hair('GRADE >= 93%'), ['A->A-', 'A>A']); assert.deepStrictEqual(hair('GRADE * 100 >= 93'), ['A->A-', 'A>A']);
});

test('custom export: only the grade itself follows the grade rounding; other formula columns are the number they work out to', () => {
  const st = tiny([part('HW', 'hw', 50, 1000), part('FINAL', 'final', 50, 1000)], [['ID', 'hw', 'final'], ['1', '894', '926'], ['2', '500', '500']]);
  st.scheme.rounding = { mode: 'round', decimals: 0 };
  const c = (formula, as) => ({ kind: 'formula', ref: '', col: '', title: formula + (as || ''), formula, text: '', as: as || 'number' });
  const cols = [{ kind: 'part', ref: 'FINAL', col: '', title: 'P', formula: '', text: '', as: 'number' }, c('FINAL * 100'), c('FINAL', 'percent'), c('FINAL * 100 / 4'), c('FINAL * 25'), c('(FINAL - HW) * 100'),
    { kind: 'grade', ref: '', col: '', title: 'G', formula: '', text: '', as: 'number' }, c('GRADE * 100'), c('GRADE', 'percent')];
  const b = GB.buildReport(st, GB.compute(st), { rows: 'upload', decimals: 2, columns: cols });
  assert.deepStrictEqual(b.errors, []);
  assert.deepStrictEqual(b.rows[0], ['92.6', '92.6', '92.6', '23.15', '23.15', '3.2', '91', '91', '91']);
  assert.ok(b.typed[0].slice(0, 9).every(v => typeof v === 'number'), 'and they are numbers in the Excel file');
  // the rule in words says so when the way of combining rules is not chosen
  const sc = ruleState([{ when: 'HANDOUTS >= 20' }]).scheme; sc.bonus.rule.combine = '';
  assert.ok(/not chosen yet/.test(GB.ruleText(sc.bonus.rule).join(' ')) || /not chosen yet/.test(String(GB.ruleText(sc.bonus.rule))));
  // a formula is written back exactly as its numbers were typed
  const text = src => GB.formulaText(GB.parseFormula(src, { logic: true }));
  assert.strictEqual(text('A >= 33.333333333333% and B > 0.000000001'), 'A >= 33.333333333333% and B > 0.000000001');
});

/* ---------- v1.7.4: what the fourth independent review found ---------- */
test('custom rules: a % number anywhere in an amount is asked about, unless the amount is share arithmetic multiplied up', () => {
  const amt = amount => GB.compute(ruleState([{ when: 'HANDOUTS >= 20', then: 'points', amount }]));
  ['2%', 'min(HANDOUTS / 10, 2%)', 'HANDOUTS * 0.1%', 'HANDOUTS / 10 + 1%', 'HANDOUTS * 2%', 'min(BONUS, 30) * 0.1%', 'if(HANDOUTS >= 25, HANDOUTS / 10, 1%)', 'if(FINAL > 50%, 2%, 1)', 'max(1%, 2%)', 'HANDOUTS * FINAL * 10%'].forEach(a => {
    const r = amt(a); assert.deepStrictEqual(blocksOf(r), [], a); assert.deepStrictEqual(warnsOf(r), ['crule-pct:r1'], a); assert.strictEqual(r.ready, false, a);
  });
  const is = amt('min(HANDOUTS / 10, 2%)').issues.find(i => i.key === 'crule-pct:r1');
  assert.ok(/has 2% in its amount/.test(is.title), is.title); assert.ok(/2% counts as 0\.02/.test(is.detail), is.detail);
  assert.ok(/adds 2%, which is 0\.02 of a percentage point/.test(amt('2%').issues.find(i => i.key === 'crule-pct:r1').title));
  // a % that is part of a test, or of share arithmetic that is multiplied up, is how it should be written
  ['min(HANDOUTS / 10, 3)', 'HANDOUTS * 0.1', 'HANDOUTS / 10 + 1', 'if(FINAL >= 90%, 1, 0)', 'if(FINAL >= 90% and HW >= 50%, 2, 1)', '(90% - GRADE) * 10', 'max(0, 60% - GRADE) * 10', 'GRADE * 100 * 5%']
    .forEach(a => { const r = amt(a); assert.deepStrictEqual(blocksOf(r), [], a); assert.deepStrictEqual(warnsOf(r).filter(k => /pct|small|tiny/.test(k)), [], a); });
  // confirming is for this exact amount
  const st = ruleState([{ when: 'HANDOUTS >= 20', then: 'points', amount: 'HANDOUTS * 0.1%' }]);
  yesAll(st); assert.strictEqual(GB.compute(st).ready, true);
  st.scheme.bonus.rule.rules[0].amount = 'HANDOUTS * 0.2%';
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['crule-pct:r1'], 'a changed amount is asked about again');
});

test('custom rules: a refusal names a way to write the rule that is accepted and means the same', () => {
  const names = GB.ruleNames(ruleState([]).scheme);
  const bad = src => { try { GB.checkFormula(src, 'bool', names); return ''; } catch (e) { return e.message; } };
  assert.ok(/fraction of their maximum, multiply that fraction by 100 as well/.test(bad('avg(HW, HANDOUTS / 30) >= 80%')), bad('avg(HW, HANDOUTS / 30) >= 80%'));
  assert.strictEqual(bad('avg(HW * 100, HANDOUTS / 30 * 100) >= 80'), '');
  assert.ok(!/fraction of their maximum/.test(bad('GRADE + BONUS >= 90%')), 'bare points get the short hint');
  assert.ok(/leave out the \* 100 and compare with 0\.5%/.test(bad('(FINAL - HW) * 100 >= 0.5')), bad('(FINAL - HW) * 100 >= 0.5'));
  assert.strictEqual(bad('FINAL - HW >= 0.5%'), '');
  // points compare exactly, however large; shares and percentages keep the letters' allowance
  const ev = (src, env) => GB.evalFormula(GB.parseFormula(src, { logic: true }), env);
  assert.strictEqual(ev('A = 1000000', { A: 1000000.000005 }), false); assert.strictEqual(ev('A > 1000000', { A: 1000000.000005 }), true);
  assert.strictEqual(ev('A >= 28', { A: 27.9999999 }), false); assert.strictEqual(ev('A >= 28', { A: 28 - 1e-12 }), true);
  assert.strictEqual(ev('A >= 93%', { A: 0.93 - 1e-13 }), true); assert.strictEqual(ev('A * 100 >= 93', { A: 0.93 - 1e-13 }), true);
  assert.strictEqual(ev('A > 0', { A: 0 }), false); assert.strictEqual(ev('A > 0', { A: 1e-6 }), true);
});

test('custom export: a formula already in percent cannot also be shown "times 100, as a %"', () => {
  const st = tiny([part('HW', 'hw', 50, 1000), part('FINAL', 'final', 50, 1000)], [['ID', 'hw', 'final'], ['1', '894', '926'], ['2', '500', '500']]);
  const c = (formula, as) => ({ kind: 'formula', ref: '', col: '', title: formula + (as || ''), formula, text: '', as: as || 'number' });
  const errs = cols => GB.buildReport(st, GB.compute(st), { rows: 'upload', decimals: 2, columns: cols }).errors.map(e => e.msg);
  assert.ok(/already multiplied by 100/.test(errs([c('GRADE * 100', 'percent')])[0]));
  assert.ok(/already multiplied by 100/.test(errs([c('(HW + FINAL) * 50', 'percent')])[0]));
  assert.deepStrictEqual(errs([c('GRADE * 100'), c('GRADE', 'percent'), c('FINAL - HW', 'percent'), c('(HW + FINAL) / 2', 'percent'), c('FINAL * 5', 'percent')]), []);
});

/* ---------- v1.7.5: what the fifth independent review found ---------- */
test('custom rules: an amount that is a fraction of a point for everyone is asked about, however it is written', () => {
  const amt = (amount, when) => GB.compute(ruleState([{ when: when || 'HANDOUTS >= 20', then: 'points', amount }]));
  ['BONUS / 100', 'BONUS * 0.01', 'min(HANDOUTS / 10, 2) / 100', 'HANDOUTS / 1000', '0.02', 'if(FINAL >= 90%, 0.02, 0)', 'HANDOUTS * FINAL / 1000', '0.4', '0', 'HANDOUTS * 0'].forEach(a => {
    const r = amt(a); assert.deepStrictEqual(blocksOf(r), [], a); assert.deepStrictEqual(warnsOf(r), ['crule-tiny:r1'], a); assert.strictEqual(r.ready, false, a);
  });
  assert.ok(/adds at most 0\.02 of a percentage point to any student/.test(amt('0.02').issues.find(i => i.key === 'crule-tiny:r1').title));
  assert.ok(/adds nothing to any student/.test(amt('0').issues.find(i => i.key === 'crule-tiny:r1').title));
  // a bonus point worth a hundredth of a grade point or less is asked about even when the class has enough points to pass half a point
  const rich = amount => { const st = ruleState([{ when: 'HANDOUTS >= 20', then: 'points', amount }]); st.scheme.bonus.items[0].scale = 4; return GB.compute(st); };
  ['BONUS / 100', 'HANDOUTS * 0.01', 'min(HANDOUTS, 80) / 100'].forEach(a => { const r = rich(a); assert.deepStrictEqual(blocksOf(r), [], a); assert.deepStrictEqual(warnsOf(r), ['crule-tiny:r1'], a); });
  assert.ok(/adds 0\.01 of a percentage point for each point/.test(rich('BONUS / 100').issues.find(i => i.key === 'crule-tiny:r1').title));
  assert.deepStrictEqual(warnsOf(rich('BONUS / 50')), [], 'two hundredths a point is a choice, not a slip');
  // half a point and more is an ordinary amount
  ['0.5', '1', 'HANDOUTS / 20', 'HANDOUTS * 0.05', 'min(HANDOUTS / 10, 3)', 'if(FINAL >= 90%, 1, 0.5)'].forEach(a => { const r = amt(a); assert.deepStrictEqual(blocksOf(r), [], a); assert.deepStrictEqual(warnsOf(r), [], a); });
  // one question per amount: the % question and the share question are not doubled by this one
  assert.deepStrictEqual(warnsOf(amt('2%')), ['crule-pct:r1']); assert.deepStrictEqual(warnsOf(amt('GRADE * 5%')), ['crule-small:r1']);
  // confirmed for this amount and these students; a different amount is asked about again
  const st = ruleState([{ when: 'HANDOUTS >= 20', then: 'points', amount: '0.25' }]);
  yesAll(st); assert.strictEqual(GB.compute(st).ready, true);
  st.scheme.bonus.rule.rules[0].amount = '0.2';
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['crule-tiny:r1']);
  // a % inside share arithmetic is written as it should be, whatever multiplies it
  ['HANDOUTS / 30 * (100% - GRADE) * 100', 'HANDOUTS / 25 * max(0, 90% - GRADE) * 100'].forEach(a => assert.ok(warnsOf(amt(a)).indexOf('crule-pct:r1') < 0, a));
  assert.deepStrictEqual(warnsOf(amt('HANDOUTS / 10 * 1%')), ['crule-pct:r1']);
});

test('custom rules: rules that together add more than ten points are asked about', () => {
  const two = (a1, a2, combine) => GB.compute(ruleState([{ when: 'HANDOUTS >= 20', then: 'points', amount: a1 }, { when: 'HANDOUTS >= 10', then: 'points', amount: a2 }], combine));
  let r = two('8', '8');
  assert.deepStrictEqual(blocksOf(r), []); assert.deepStrictEqual(warnsOf(r), ['crule-sum']);
  assert.ok(/most one student gets is 16 percentage points/.test(r.issues.find(i => i.key === 'crule-sum').detail));
  assert.ok(warnsOf(two('8', '8', 'first')).indexOf('crule-sum') < 0, 'tiers where only the first counts add 8');
  assert.deepStrictEqual(warnsOf(two('5', '5')), [], 'ten together is not more than ten');
  assert.ok(warnsOf(two('12', '1')).indexOf('crule-sum') < 0, 'a rule that is large on its own has its own question');
});

/* ---------- v1.7.6: what the sixth independent review found ---------- */
function class12(rules, combine) {
  // twelve made-up students: grade 50..94%, handouts 0..30
  const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const st = tiny([part('HW', 'hw', 50, 100), part('FINAL', 'final', 50, 100)], [['ID', 'hw', 'final']].concat(ids.map(i => [String(i), String(46 + 4 * i), String(46 + 4 * i)])),
    [['Student', 'ID'], ['    Points Possible', '']].concat(ids.map(i => ['S' + i + ', X', String(i)])));
  st.scheme.slots.push({ id: 's2', label: 'Handouts', keyHeaders: null, keyField: null, headerRow: null, dupPolicy: null, missingPolicy: null, absentPolicy: null });
  load(st, 's2', [['ID', 'pts']].concat(ids.map(i => [String(i), String([0, 2, 5, 8, 10, 12, 15, 18, 20, 24, 27, 30][i - 1])])));
  st.scheme.bonus.items = [{ id: 'b1', key: 'HANDOUTS', name: 'Handouts', type: 'lookup', slot: 's2', cols: [], valueHeader: 'pts', distinctHeader: null, scale: 1 }];
  st.scheme.bonus.rule = Object.assign(GB.blankScheme().bonus.rule, { mode: 'custom', combine: combine || 'all', rules: rules.map((q, n) => Object.assign({ id: 'r' + (n + 1), name: '', when: '', then: 'up', steps: 1, amount: '', letter: '', lowest: true }, q)) });
  st.scheme.export = [{ name: 'Final', kind: 'finalLetter', isNew: true }]; st.scheme.acks['eletter:final'] = true;
  return st;
}
test('custom rules: a test or a cap inside an amount that is the same for everyone is asked about', () => {
  const amt = (amount, when) => GB.compute(class12([{ when: when || 'HANDOUTS >= 10', then: 'points', amount }]));
  ['if(GRADE >= 0.95%, 2, 1)', 'if(HANDOUTS >= 200, 2, 1)', 'if(HANDOUTS >= 250, 3, if(HANDOUTS >= 15, 2, 1))', 'min(HANDOUTS, 2)', 'max(HANDOUTS / 50, 1)', 'if(HANDOUTS >= 20, 2, 1) + if(FINAL > 0, 1, 0)'].forEach(a => {
    const r = amt(a); assert.deepStrictEqual(blocksOf(r), [], a); assert.deepStrictEqual(warnsOf(r), ['crule-same:r1'], a); assert.strictEqual(r.ready, false, a);
  });
  let is = amt('if(HANDOUTS >= 250, 3, if(HANDOUTS >= 15, 2, 1))').issues.find(i => i.key === 'crule-same:r1');
  assert.ok(/"HANDOUTS >= 250" is false for all 8 students the rule is used for/.test(is.detail), is.detail); assert.ok(!/HANDOUTS >= 15/.test(is.detail.split('. So that part')[0]), 'only the stuck test is named');
  is = amt('min(HANDOUTS, 2)').issues.find(i => i.key === 'crule-same:r1');
  assert.ok(/"min\(HANDOUTS, 2\)" comes out as 2 for all 8 students/.test(is.detail), is.detail);
  // tiers and caps that do tell students apart are left alone
  ['if(HANDOUTS >= 20, 2, 1)', 'if(HANDOUTS >= 25, 3, if(HANDOUTS >= 15, 2, 1))', 'min(HANDOUTS / 10, 2)', 'max(1, HANDOUTS / 10)', 'if(GRADE >= 80%, 2, 1)', 'HANDOUTS / 10', '2']
    .forEach(a => { const r = amt(a); assert.deepStrictEqual(blocksOf(r), [], a); assert.deepStrictEqual(warnsOf(r), [], a); assert.strictEqual(r.ready, true, a); });
  // counted over the students the rule is used for, not the class: with when HANDOUTS >= 20 the cap is reached by all four
  assert.deepStrictEqual(warnsOf(amt('min(HANDOUTS / 10, 2)', 'HANDOUTS >= 20')), ['crule-same:r1']);
  // one question per amount
  assert.deepStrictEqual(warnsOf(amt('min(HANDOUTS / 10, 2%)')), ['crule-pct:r1']); assert.deepStrictEqual(warnsOf(amt('if(HANDOUTS >= 200, 0.02, 0)')), ['crule-tiny:r1']);
  // confirmed for this class; asked again when the data behind it changes
  const st = class12([{ when: 'HANDOUTS >= 10', then: 'points', amount: 'if(HANDOUTS >= 28, 2, 1)' }]);
  assert.strictEqual(GB.compute(st).ready, true);
  load(st, 's2', [['ID', 'pts']].concat([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(i => [String(i), String(i + 8)])));
  assert.deepStrictEqual(warnsOf(GB.compute(st)), ['crule-same:r1']);
  yesAll(st); assert.strictEqual(GB.compute(st).ready, true);
  load(st, 's2', [['ID', 'pts']].concat([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(i => [String(i), String(i + 8)])));
  assert.ok(warnsOf(GB.compute(st)).indexOf('crule-same:r1') >= 0, 'one student fewer: asked again');
  // the points each rule added are there for the page to show
  const r = amt('if(HANDOUTS >= 20, 2, 1)');
  assert.deepStrictEqual(Object.keys(r.ruleAdds[0]).map(Number), r.ruleWho[0]); assert.deepStrictEqual(r.ruleWho[0].map(i => r.ruleAdds[0][i]), [1, 1, 1, 1, 2, 2, 2, 2]);
});

test('custom rules: a confirmed amount question comes back when the bonus source behind it changes', () => {
  ['HANDOUTS / 100', 'HANDOUTS * 1%', 'GRADE * 5%'].forEach(amount => {
    const st = class12([{ when: 'HANDOUTS >= 10', then: 'points', amount }]);
    const key = warnsOf(GB.compute(st))[0]; assert.ok(/^crule-(tiny|pct|small):r1$/.test(key), amount + ' ' + key);
    yesAll(st); assert.strictEqual(GB.compute(st).ready, true, amount);
    st.scheme.bonus.items[0].scale = 0.1;
    assert.deepStrictEqual(warnsOf(GB.compute(st)).filter(k => k === key), [key], amount + ': a changed multiplier asks again');
  });
});

/* ---------- v1.7.7: the smaller findings of the seventh independent review (which had no must-fix) ---------- */
function classN(n, handouts, rules, hw) {
  const ids = Array.from({ length: n }, (_, i) => i + 1);
  const st = tiny([part('HW', 'hw', 50, 100), part('FINAL', 'final', 50, 100)], [['ID', 'hw', 'final']].concat(ids.map(i => [String(i), String(hw ? hw(i) : 50 + (i * 7) % 45), String(50 + (i * 7) % 45)])),
    [['Student', 'ID'], ['    Points Possible', '']].concat(ids.map(i => ['S' + i + ', X', String(i)])));
  st.scheme.slots.push({ id: 's2', label: 'Handouts', keyHeaders: null, keyField: null, headerRow: null, dupPolicy: null, missingPolicy: null, absentPolicy: null });
  load(st, 's2', [['ID', 'pts']].concat(ids.map(i => [String(i), String(handouts(i))])));
  st.scheme.bonus.items = [{ id: 'b1', key: 'HANDOUTS', name: 'Handouts', type: 'lookup', slot: 's2', cols: [], valueHeader: 'pts', distinctHeader: null, scale: 1 }];
  st.scheme.bonus.rule = Object.assign(GB.blankScheme().bonus.rule, { mode: 'custom', combine: 'all', rules: rules.map((q, k) => Object.assign({ id: 'r' + (k + 1), name: '', when: '', then: 'up', steps: 1, amount: '', letter: '', lowest: true }, q)) });
  st.scheme.export = [{ name: 'Final', kind: 'finalLetter', isNew: true }]; st.scheme.acks['eletter:final'] = true;
  return st;
}
/* ---------- v1.7.9: whole-repo review ---------- */
test('the answer about duplicate rows belongs to the students and rows it was given for', () => {
  const mk = () => tiny([part('HW', 'hw', 100, 10)], [['Login', 'hw'], ['jsmith', '4'], ['jsmith', '6'], ['apoe', '3'], ['apoe', '5'], ['jsmith2', '9']], CANVAS3);
  const at = login => mk().roster.students.find(s => s.ids.sisLoginId === login).i;
  const john = at('jsmith'), ann = at('apoe');
  // Ann is left out while the question is answered for John, and put back afterwards
  let st = mk(); st.excluded[ann] = true;
  st.scheme.export = [{ name: 'HW', kind: 'component', comp: 'HW', outOf: 10, isNew: true }];
  st.scheme.slots[0].dupPolicy = 'sum'; yesAll(st);
  let r = GB.compute(st); assert.ok(r.ready); close(r.students[john].percent, 100);
  delete st.excluded[ann];
  r = GB.compute(st);
  assert.strictEqual(r.ready, false, 'Ann having two rows was never asked about'); assert.deepStrictEqual(warnsOf(r), ['duprows:s1']);
  assert.strictEqual((r.readyColumns || []).length, 0, 'the column waits for the answer');
  const is = r.issues.find(i => i.key === 'duprows:s1');
  assert.deepStrictEqual(is.students.slice().sort(), [john, ann].sort()); assert.ok(is.detail.indexOf(st.roster.students[ann].name + ' (rows 4, 5)') >= 0, is.detail);
  yes(st, 'duprows:s1'); assert.ok(GB.compute(st).ready);
  // another way of counting is another answer
  st.scheme.slots[0].dupPolicy = 'first'; assert.deepStrictEqual(warnsOf(GB.compute(st)), ['duprows:s1']);
  // a row matched by hand to a student who already has one
  st = tiny([part('HW', 'hw', 100, 10)], [['Login', 'hw'], ['jsmith', '4'], ['jsmith', '6'], ['apoe', '3'], ['zzz', '5'], ['jsmith2', '9']], CANVAS3);
  st.scheme.slots[0].dupPolicy = 'sum'; st.files.s1.manual[3] = -1; yesAll(st); assert.ok(GB.compute(st).ready);
  st.files.s1.manual[3] = ann; assert.deepStrictEqual(warnsOf(GB.compute(st)), ['duprows:s1']);
  // replacing the file forgets the confirmation together with the choice; a setup never carries it, saved work does
  assert.ok(GB.readSetup(st.scheme, { keepAnswers: true }).scheme.acks['duprows:s1']);
  assert.deepStrictEqual(GB.packSetup(st.scheme).acks, {});
  GB.dropAnswersFor(st.scheme, 's1'); assert.ok(!('duprows:s1' in st.scheme.acks)); assert.strictEqual(st.scheme.slots[0].dupPolicy, null);
});
test('students without a row in a bonus sheet are listed in a note that offers no way to drop them', () => {
  const st = bonusState([['Name', 'Points'], ['One S', '3']], { type: 'lookup', valueHeader: 'Points' });
  const is = GB.compute(st).issues.find(i => i.key.indexOf('missing:') === 0);
  assert.ok(is, 'the note is there'); assert.strictEqual(is.level, 'info'); assert.strictEqual(is.graded, false); assert.ok(/get no bonus from it/.test(is.title), is.title); assert.ok(is.students.length >= 1);
});

test('custom rules: a part of an amount is judged over the students whose amount goes through it', () => {
  // handouts 0..30 over 80 students; four of them have exactly 1
  const h80 = i => (i <= 1 ? 0 : i <= 5 ? 1 : 2 + (i * 11) % 29);
  let r = GB.compute(classN(80, h80, [{ when: 'HANDOUTS > 0', then: 'points', amount: 'min(HANDOUTS, 2)' }]));
  assert.deepStrictEqual(blocksOf(r), []); assert.deepStrictEqual(warnsOf(r), ['crule-same:r1'], 'a cap that all but four reach is asked about');
  let is = r.issues.find(i => i.key === 'crule-same:r1');
  assert.ok(/nearly every student/.test(is.title), is.title); assert.ok(/makes little or no difference between them/.test(is.detail), is.detail); assert.ok(/"min\(HANDOUTS, 2\)" comes out as 2 for 75 of the 79 students the rule is used for/.test(is.detail), is.detail);
  r = GB.compute(classN(80, h80, [{ when: 'HANDOUTS > 0', then: 'points', amount: 'min(HANDOUTS / 10, 2)' }]));
  assert.deepStrictEqual(warnsOf(r), [], 'the cap as it was meant: most students are below it'); assert.strictEqual(r.ready, true);
  // a cap inside a branch: only the students who take that branch count
  r = GB.compute(classN(80, h80, [{ when: 'HANDOUTS > 0', then: 'points', amount: 'if(HANDOUTS >= 20, min(HANDOUTS, 3), 1)' }]));
  assert.deepStrictEqual(warnsOf(r), ['crule-same:r1']);
  is = r.issues.find(i => i.key === 'crule-same:r1');
  assert.ok(/comes out as 3 for all \d+ students whose amount goes through it/.test(is.detail), is.detail);
  r = GB.compute(classN(80, h80, [{ when: 'HANDOUTS > 0', then: 'points', amount: 'if(HANDOUTS >= 20, min(HANDOUTS / 10, 3), 1)' }]));
  assert.deepStrictEqual(warnsOf(r), []);
  // tiers in the wrong order: the inner test is only reached by students below 20, and is false for all of them
  r = GB.compute(classN(80, h80, [{ when: 'HANDOUTS > 0', then: 'points', amount: 'if(HANDOUTS >= 20, 2, if(HANDOUTS >= 25, 3, 1))' }]));
  assert.deepStrictEqual(warnsOf(r), ['crule-same:r1']); assert.ok(/"HANDOUTS >= 25" is false for all \d+ students whose amount goes through it/.test(r.issues.find(i => i.key === 'crule-same:r1').detail));
  // a division by zero in a branch one student does not take no longer switches the question off
  const st = classN(30, i => 10, [{ when: 'FINAL > 52%', then: 'points', amount: 'if(HW > 0, min(FINAL / HW * 2, 2), 0)' }], i => (i === 3 ? 0 : 50 + (i * 7) % 45));
  r = GB.compute(st);
  assert.deepStrictEqual(blocksOf(r), []); assert.deepStrictEqual(warnsOf(r), ['crule-same:r1']);
  assert.ok(/comes out as 2 for all \d+ students whose amount goes through it/.test(r.issues.find(i => i.key === 'crule-same:r1').detail));
  // and the grades are what they were: the count never touches the amounts
  assert.strictEqual(r.students[2].bonusPct, 0); assert.strictEqual(r.students[0].bonusPct, 2);
});

console.log(process.exitCode ? 'SOME TESTS FAILED' : 'all ' + passed + ' tests passed');
