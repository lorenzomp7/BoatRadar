// QA punto 98, secondo giro: archivio vecchio senza colonna n, righe con n=0, nave che oscilla fra celle vicine (limite noto), XSS e 404.
'use strict';
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const R = require('../rade');
const { openArchive } = require('../archive');

const HOUR = 3600e3, T0 = Date.UTC(2026, 11, 12, 6, 0, 0);
const still = (t, lat, lon) => ({ t, lat, lon, sog: 0, cog: 0, navStat: 1 });
const dirs = [], opened = [];
afterEach(() => { while (opened.length) try { opened.pop().close(); } catch { /* */ } while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-qa2-')); dirs.push(d); return d; };

test('soglia navi con decadimento: 3 navi valgono 2,9 dopo ~1 giorno (entro NAVI_TOL), non dopo una settimana', () => {
  const mk = days => { const c = new R.StillCounter(); for (let i = 0; i < 3; i++) c.add(100 + i, still(T0, 40, 5));
    const now = T0 + days * 24 * HOUR;
    return R.buildZones(new Map(c.take(10).map(([k, e]) => [k, { w: 99, a: 99, m: 0, n: R.decayScore(e.n, now) }])), { ports: null }); };
  assert.equal(mk(0.5).length, 1);
  assert.equal(mk(60).length, 0);
});

test('una sola nave che oscilla fra due celle vicine a ogni ora per 40 h: n resta 1 e nessuna zona', () => {
  const c = new R.StillCounter();
  for (let h = 0; h < 40; h++) c.add(777, still(T0 + h * HOUR, h % 2 ? 40.0045 : 40, 5));
  const now = T0 + 40 * HOUR;
  const list = c.take(10);
  const cells = new Map(list.map(([k, e]) => [k, { w: R.decayScore(e.w, now), a: R.decayScore(e.a, now), m: 0, n: R.decayScore(e.n, now) }]));
  assert.ok([...cells.values()].reduce((x, e) => x + e.w, 0) > 5, 'peso alto');
  assert.ok([...cells.values()].reduce((x, e) => x + e.n, 0) <= 1.01, 'n non sale');
  assert.equal(R.buildZones(cells, { ports: null }).length, 0);
});

test('una nave unica ormeggiata con l\'archivio riaperto 5 volte (contatore ricreato): nessuna zona; 3 navi diverse: zona', async () => {
  const d = tmp(), f = path.join(d, 'a.sqlite');
  let t = T0;
  for (let k = 0; k < 5; k++) {
    const ar = openArchive(f, {}); assert.ok(ar.ok);
    for (let h = 0; h < 6; h++) { t += HOUR; ar.position(247000777, still(t, 40, 5), t); }
    ar.flush(t, new Map(), { final: true });
    ar.close();
  }
  const ar = openArchive(f, {}); opened.push(ar);
  await ar.zones(t + HOUR);
  assert.ok(ar.db.prepare('SELECT SUM(w) AS w FROM celle_sosta').get().w > 0);
  assert.equal(ar.areas.zones.list.length, 0, 'una nave sola, anche dopo 5 riavvii');
  for (let i = 0; i < 3; i++) for (let h = 0; h < 2; h++) ar.position(247000100 + i, still(t + (h + 1) * HOUR, 40, 5), t);
  ar.flush(t + 3 * HOUR, new Map());
  await ar.zones(t + 3 * HOUR);
  assert.equal(ar.areas.zones.list.length, 1, 'con altre 3 navi la zona nasce');
});

test('30 navi in due gruppi lontani → 2 zone; il distinte vale anche con una frazione di navi che oscilla', () => {
  const c = new R.StillCounter();
  for (let i = 0; i < 15; i++) for (let h = 0; h < 4; h++) { c.add(1000 + i, still(T0, 43, 8)); c.add(2000 + i, still(T0, 40, 5)); }
  for (let i = 0; i < 5; i++) for (let h = 0; h < 30; h++) c.add(3000 + i, still(T0 + h * HOUR, 10 + i + (h % 2 ? 0.0045 : 0), 20 + i * 2));
  const cells = new Map(c.take(1e6).map(([k, e]) => [k, { w: R.decayScore(e.w, T0 + 30 * HOUR), a: R.decayScore(e.a, T0 + 30 * HOUR), m: 0, n: R.decayScore(e.n, T0 + 30 * HOUR) }]));
  assert.equal(R.buildZones(cells, { ports: null }).length, 2);
});

test('migrazione: archivio senza colonna n, cella con peso alto → n stimata > 0 e zona che resta; cella con poco peso non basta da sola', async () => {
  const d = tmp(), f = path.join(d, 'a.sqlite');
  const ar = openArchive(f, {}); opened.push(ar);
  ar.db.exec('DROP TABLE celle_sosta; CREATE TABLE celle_sosta (cella INTEGER PRIMARY KEY, w REAL NOT NULL, a REAL NOT NULL, m REAL NOT NULL, t INTEGER NOT NULL)');
  const sc = R.scoreAt(T0), ins = ar.db.prepare('INSERT INTO celle_sosta VALUES (?, ?, ?, 0, ?)');
  ins.run(R.cell500(40, 5), 50 * sc, 50 * sc, T0);
  ins.run(R.cell500(43, 8), 5 * sc, 5 * sc, T0);
  ar.close(); opened.pop();
  const again = openArchive(f, {}); opened.push(again);
  assert.ok(again.ok);
  const n = Object.fromEntries(again.db.prepare('SELECT cella, n FROM celle_sosta').all().map(r => [r.cella, r.n / sc]));
  assert.ok(Math.abs(n[R.cell500(40, 5)] - 3) < 1e-6);
  assert.ok(Math.abs(n[R.cell500(43, 8)] - 1) < 1e-6);
  await again.zones(T0 + HOUR);
  assert.equal(again.areas.zones.list.length, 1, 'la zona con peso alto resta; quella da 5 no');
  // seconda apertura: nessuna nuova stima
  again.db.prepare('UPDATE celle_sosta SET n = 0').run(); again.close(); opened.pop();
  const third = openArchive(f, {}); opened.push(third);
  assert.equal(third.db.prepare('SELECT MAX(n) AS n FROM celle_sosta').get().n, 0);
});

test('indice soste_porto_partenza: non nello schema d\'apertura, creato da clean(); porto() funziona anche senza', async () => {
  const d = tmp(), f = path.join(d, 'a.sqlite');
  const ar = openArchive(f, {}); opened.push(ar);
  const idx = () => ar.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'soste_porto_partenza'").all().length;
  assert.equal(idx(), 0, 'non creato all\'apertura');
  assert.doesNotThrow(() => ar.porto('ITGOA', T0, { posOf: () => null, infoOf: () => null }));
  await ar.clean(T0);
  assert.equal(idx(), 1, 'creato da clean()');
});

test('XSS: nome della zona e codici con markup non passano il controllo del codice', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'boatradar.html'), 'utf8');
  const m = html.match(/PORT_CODE_RE\s*=\s*([^;\n]+)/);
  assert.ok(m, 'PORT_CODE_RE esiste');
  const re = eval(m[1]);
  for (const bad of ['Z1"><img src=x onerror=alert(1)>', '<script>', 'Z12 ', 'z12', 'Z-1', 'ITGOA"onclick="x']) assert.equal(re.test(bad), false, bad);
  assert.equal(re.test('Z123'), true);
});
