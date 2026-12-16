// Terzo giro QA (voci 100 e 102): casi che le mutazioni sulle ultime correzioni hanno lasciato scoperti.
'use strict';
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openArchive } = require('../archive');

const T0 = Date.UTC(2026, 11, 12, 10, 0, 0);
const HOUR = 3600e3;
const dirs = [], opened = [];
const tmpDir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-qa3-')); dirs.push(d); return d; };
const tmpFile = () => path.join(tmpDir(), 'archive.sqlite');
const open = (file = tmpFile(), opts = {}) => { const ar = openArchive(file, opts); opened.push(ar); return ar; };
afterEach(() => {
  while (opened.length) { try { opened.pop().close(); } catch { /* già chiuso */ } }
  while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true });
});
const rows = (ar, sql, ...a) => ar.db.prepare(sql).all(...a);
const seed = file => {
  const ar = open(file);
  const v = new Map();
  for (let i = 0; i < 400; i++) { const m = 247000000 + i; v.set(m, { name: 'NAVE ' + i, callSign: 'C' + i, destination: 'GENOVA'.repeat(5), staticTs: T0 }); ar.touch(m, T0); }
  ar.flush(T0 + 1000, v);
  return ar;
};
const corruptLeaf = file => { const b = fs.readFileSync(file); const p = b.length / 4096 - 3; b.fill(0xA5, p * 4096 + 8, p * 4096 + 200); fs.writeFileSync(file, b); };

test('100: dopo una chiusura pulita una pagina rovinata NON viene cercata all\'avvio (quick_check non gira, nessuna quarantena)', () => {
  const file = tmpFile();
  seed(file).close();
  assert.ok(!fs.existsSync(file + '.open'));
  assert.ok(!fs.existsSync(file + '-wal') || fs.statSync(file + '-wal').size === 0);
  corruptLeaf(file);
  const ar = open(file);
  assert.equal(ar.ok, true);
  assert.equal(ar.stats().quickCheck, 'saltato');
  assert.ok(!fs.readdirSync(path.dirname(file)).some(n => n.includes('.bad')), 'nessuna quarantena');
});

test('100: nessun file .pre resta accanto all\'archivio dopo un\'apertura non pulita (sana, con quarantena, con quarantena e .backup)', async () => {
  const leftovers = file => fs.readdirSync(path.dirname(file)).filter(n => n.endsWith('.pre'));
  // 1) segnale rimasto, file sano
  let file = tmpFile();
  seed(file).close();
  fs.writeFileSync(file + '.open', '');
  fs.writeFileSync(file + '-wal', 'x');   // un -wal non valido accanto: viene copiato in .pre e poi tolto
  let ar = open(file);
  assert.equal(ar.ok, true);
  assert.deepEqual(leftovers(file), [], 'file sano');
  ar.close();
  // 2) file guasto, nessuna copia: quarantena e archivio vuoto
  file = tmpFile();
  fs.writeFileSync(file, Buffer.from('non è un database '.repeat(200)));
  fs.writeFileSync(file + '-wal', 'w'); fs.writeFileSync(file + '.open', '');
  ar = open(file);
  assert.equal(ar.ok, true);
  assert.deepEqual(leftovers(file), [], 'quarantena senza copia');
  ar.close();
  // 3) file guasto con .backup valida
  file = tmpFile();
  let s = seed(file);
  assert.equal((await s.backup(T0 + 2000)).ok, true);
  s.close();
  fs.writeFileSync(file, Buffer.from('non è un database '.repeat(200)));
  fs.writeFileSync(file + '-wal', 'w'); fs.writeFileSync(file + '.open', '');
  ar = open(file);
  assert.equal(ar.ok, true);
  assert.equal(rows(ar, 'SELECT COUNT(*) AS n FROM navi')[0].n, 400);
  assert.deepEqual(leftovers(file), [], 'quarantena con backup');
});

test('100: due quarantene nello stesso millisecondo non si sovrascrivono', () => {
  const file = tmpFile();
  const real = Date.now;
  Date.now = () => 1800000000000;
  try {
    const a = Buffer.from('primo guasto '.repeat(300)), b = Buffer.from('secondo guasto '.repeat(300));
    fs.writeFileSync(file, a);
    open(file).close();
    fs.rmSync(file, { force: true }); fs.rmSync(file + '.open', { force: true });
    for (const x of ['-wal', '-shm', '.backup']) fs.rmSync(file + x, { force: true });
    fs.writeFileSync(file, b);
    open(file).close();
  } finally { Date.now = real; }
  const bad = fs.readdirSync(path.dirname(file)).filter(n => /\.bad-\d+$/.test(n));
  assert.equal(bad.length, 2, bad.join(','));
  const contents = bad.map(n => fs.readFileSync(path.join(path.dirname(file), n)).toString().slice(0, 12)).sort();
  assert.deepEqual(contents, ['primo guasto', 'secondo guas']);
});

test('100: stats().rows.passaggi resta uguale al numero vero di righe dopo scritture a pezzi (non contate due volte)', () => {
  const ar = open(tmpFile(), { flushMaxNavi: 5 });
  const cells = new Map();
  for (let i = 0; i < 12; i++) cells.set(i, 2);
  ar.ready.push({ ora: T0, cells });
  ar.ready.push({ ora: T0 + HOUR, cells: new Map([[1, 7], [2, 1]]) });
  for (let i = 0; i < 4; i++) ar.flush(T0 + 3 * HOUR, new Map());
  const n = rows(ar, 'SELECT COUNT(*) AS n FROM passaggi')[0].n;
  assert.equal(n, 14);
  assert.equal(ar.stats().rows.passaggi, n);
});
