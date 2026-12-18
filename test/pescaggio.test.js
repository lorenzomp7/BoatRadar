// Voce 49: cambi di pescaggio con ora e posizione (tabella pescaggi), carico e scarico per sosta (viaggi().soste), rada e banchina
// scritte nelle soste, migrazione e pulizia. archive.js con PortIndex vero (Genova), ora finta, senza rete.
'use strict';
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openArchive, PortIndex } = require('../archive');
const L = require('../public/ais-logic');

const T0 = Date.UTC(2026, 11, 12, 6, 0, 0);
const MIN = 60000, HOUR = 3600e3, DAY = 24 * HOUR;
const ports = PortIndex.fromFile(path.join(__dirname, '..', 'vendor', 'unlocode', 'porti.json'));
const GOA = ports.byCode('ITGOA');
const M = 247300001;
const dirs = [], opened = [];
afterEach(() => {
  while (opened.length) { try { opened.pop().close(); } catch { /* già chiuso */ } }
  while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true });
});
function tmp() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-pesc-')); dirs.push(d); return d; }
function open(opts = {}, file = path.join(tmp(), 'a.sqlite')) {
  const ar = openArchive(file, opts);
  opened.push(ar);
  return ar;
}
const still = (t, p = GOA) => ({ t, lat: p.lat, lon: p.lon, sog: 0, cog: 0, navStat: 5 });
const moving = (t, p) => ({ t, lat: p.lat, lon: p.lon, sog: 15, cog: 90, navStat: 0 });
const feed = (ar, fixes) => { for (const f of fixes) ar.position(M, f, f.t); };
// Genova ferma per 24 h (un fix ogni 3 min), poi parte a 15 kn
function sosta24h(ar) {
  const fixes = [];
  for (let m = 0; m <= 24 * 60; m += 3) fixes.push(still(T0 + m * MIN));
  const end = T0 + 24 * HOUR;
  fixes.push(moving(end + 10 * MIN, { lat: GOA.lat + 0.2, lon: GOA.lon }));
  feed(ar, fixes);
  return { end, fixes };
}
const rowsOf = ar => ar.db.prepare('SELECT mmsi, t, lat, lon, prima, dopo FROM pescaggi ORDER BY t, id').all().map(r => ({ ...r }));

test('caso della voce: 7,2 m all\'arrivo, 11,8 m a metà sosta → ha caricato; la riga ha ora e posizione del cambio', () => {
  const ar = open();
  ar.draught(M, 7.2, T0 - HOUR, null);                       // riferimento prima dell'arrivo
  const { end } = sosta24h(ar);
  const tMid = T0 + 12 * HOUR;
  ar.draught(M, 11.8, tMid, { lat: GOA.lat, lon: GOA.lon });
  ar.flush(end + HOUR, new Map());
  const so = ar.viaggi(M, { now: end + HOUR }).soste;
  assert.equal(so.length, 1);
  assert.deepEqual(so[0].pesc, [7.2, 11.8]);
  assert.equal(so[0].carico, 'caricato');
  assert.equal(so[0].code, 'ITGOA');
  assert.equal(so[0].arr, T0);
  assert.ok(so[0].dep >= end - 3 * MIN && so[0].dep <= end);
  assert.ok(so[0].radaMs === 0 && so[0].banchinaMs > 23.9 * HOUR, `banchina ${so[0].banchinaMs / HOUR} h`);
  assert.deepEqual(rowsOf(ar), [{ mmsi: M, t: tMid, lat: Math.round(GOA.lat * 1e5) / 1e5, lon: Math.round(GOA.lon * 1e5) / 1e5, prima: 7.2, dopo: 11.8 }]);
});

test('specchio: 11,8 → 7,2 = ha scaricato; un cambio sotto 0,5 m in tutto = nessun carico', () => {
  const ar = open();
  ar.draught(M, 11.8, T0 - HOUR, null);
  const { end } = sosta24h(ar);
  ar.draught(M, 7.2, T0 + 12 * HOUR, null);
  ar.flush(end + HOUR, new Map());
  const s = ar.viaggi(M, { now: end + HOUR }).soste[0];
  assert.equal(s.carico, 'scaricato');
  assert.deepEqual(s.pesc, [11.8, 7.2]);
  const b = open();
  b.draught(M, 7.2, T0 - HOUR, null);
  const e2 = sosta24h(b).end;
  b.draught(M, 7.5, T0 + 12 * HOUR, null);
  b.flush(e2 + HOUR, new Map());
  const s2 = b.viaggi(M, { now: e2 + HOUR }).soste[0];
  assert.deepEqual(s2.pesc, [7.2, 7.5]);
  assert.equal(s2.carico, null);
});

test('più cambi nella sosta: da = prima del primo, a = dopo dell\'ultimo', () => {
  const ar = open();
  ar.draught(M, 7.2, T0 - HOUR, null);
  const { end } = sosta24h(ar);
  ar.draught(M, 9.0, T0 + 5 * HOUR, null);
  ar.draught(M, 11.8, T0 + 6 * HOUR, null);
  ar.flush(end + HOUR, new Map());
  const s = ar.viaggi(M, { now: end + HOUR }).soste[0];
  assert.deepEqual(s.pesc, [7.2, 11.8]);
  assert.equal(s.carico, 'caricato');
});

test('«ogni cambio»: due cambi a 10 minuti = due righe; sotto 0,1 m niente; n.d. non azzera il riferimento; il primo valore è solo riferimento', () => {
  const ar = open();
  ar.draught(M, 7.2, T0, null);                        // primo valore: nessuna riga
  ar.draught(M, 7.25, T0 + MIN, null);                 // sotto un decimo: niente
  ar.draught(M, 0, T0 + 2 * MIN, null);                // n.d.: ignorato
  ar.draught(M, null, T0 + 2 * MIN, null);
  ar.draught(M, NaN, T0 + 2 * MIN, null);
  ar.draught(M, 11.8, T0 + 3 * MIN, null);             // 7,2 → 11,8
  ar.draught(M, 10.0, T0 + 13 * MIN, null);            // 10 minuti dopo: un'altra riga (nessun limite orario)
  ar.flush(T0 + HOUR, new Map());
  assert.deepEqual(rowsOf(ar).map(r => [r.prima, r.dopo]), [[7.2, 11.8], [11.8, 10]]);
  assert.equal(ar.stats().rows.pescaggi, 2);
  assert.equal(rowsOf(ar)[0].lat, null, 'senza posizione viva: NULL');
});

test('cambio in mare, fuori da ogni sosta: riga in pescaggi ma nessuna sosta con pesc', () => {
  const ar = open();
  const { end } = sosta24h(ar);
  ar.draught(M, 7.2, T0 - HOUR, null);
  ar.draught(M, 11.8, end + 5 * HOUR, null);           // dopo la partenza
  ar.flush(end + 6 * HOUR, new Map());
  assert.equal(rowsOf(ar).length, 1);
  const s = ar.viaggi(M, { now: end + 6 * HOUR }).soste[0];
  assert.equal(s.pesc, null);
  assert.equal(s.carico, null);
});

test('sosta aperta: i cambi fino ad adesso contano, in inPort compaiono rada, banchina e carico', () => {
  const ar = open();
  ar.draught(M, 7.2, T0 - HOUR, null);
  const fixes = []; for (let m = 0; m <= 6 * 60; m += 3) fixes.push(still(T0 + m * MIN));
  feed(ar, fixes);
  ar.draught(M, 11.8, T0 + 3 * HOUR, null);
  const now = T0 + 6 * HOUR;
  ar.flush(now, new Map());
  const v = ar.viaggi(M, { now, pos: { lat: GOA.lat, lon: GOA.lon, live: true } });
  assert.equal(v.inPort.code, 'ITGOA');
  assert.equal(v.inPort.carico, 'caricato');
  assert.deepEqual(v.inPort.pesc, [7.2, 11.8]);
  assert.ok(v.inPort.banchinaMs > 5.9 * HOUR && v.inPort.radaMs === 0);
  assert.equal(v.soste[0].dep, null);
});

test('riavvio: il riferimento viene dai dati statici archiviati e il cambio dopo il riavvio ha il «prima» giusto', () => {
  const file = path.join(tmp(), 'a.sqlite');
  const a = open({}, file);
  a.touch(M, T0);
  a.flush(T0 + MIN, new Map([[M, { mmsi: M, name: 'X', draught: 7.2, staticTs: T0 }]]));
  a.close();
  const b = open({}, file);
  for (const block of b.loadStatic(0)) assert.ok(block.length);   // riempie known come al riavvio
  b.draught(M, 11.8, T0 + HOUR, null);
  b.flush(T0 + 2 * HOUR, new Map());
  assert.deepEqual(rowsOf(b).map(r => [r.prima, r.dopo]), [[7.2, 11.8]]);
  b.close();
  // senza loadStatic: una sola lettura della nave
  const c = open({}, file);
  c.draught(M, 9.9, T0 + 3 * HOUR, null);
  c.flush(T0 + 4 * HOUR, new Map());
  assert.deepEqual(rowsOf(c).map(r => [r.prima, r.dopo]), [[7.2, 11.8], [7.2, 9.9]], 'riferimento dalla riga della nave in archivio');
});

test('coda: oltre pendingMax = dropped.pescaggi; al più flushMaxNavi righe per flush; un errore rimette tutto in coda', () => {
  const ar = open({ pendingMax: 3, flushMaxNavi: 2 });
  let v = 5;
  ar.draught(M, v, T0, null);
  for (let i = 1; i <= 5; i++) ar.draught(M, v += 1, T0 + i * MIN, null);   // 5 cambi, la coda ne tiene 3
  assert.equal(ar.stats().dropped.pescaggi, 2);
  assert.equal(ar.stats().queued.draughts, 3);
  ar.flush(T0 + HOUR, new Map());
  assert.equal(rowsOf(ar).length, 2, 'al più flushMaxNavi righe');
  assert.equal(ar.stats().queued.draughts, 1);
  ar.flush(T0 + HOUR, new Map());
  assert.equal(rowsOf(ar).length, 3);
  // errore nella scrittura: ROLLBACK, la coda resta com'era
  const br = open({});
  br.draught(M, 5, T0, null); br.draught(M, 6, T0 + MIN, null); br.draught(M, 7, T0 + 2 * MIN, null);
  const real = br.s.pescIns;
  br.s.pescIns = { run() { throw new Error('guasto di prova'); } };
  const r = br.flush(T0 + HOUR, new Map());
  assert.equal(r.ok, false);
  assert.equal(br.stats().queued.draughts, 2);
  assert.equal(rowsOf(br).length, 0);
  br.s.pescIns = real;
  assert.equal(br.flush(T0 + HOUR, new Map()).ok, true);
  assert.deepEqual(rowsOf(br).map(x => [x.prima, x.dopo]), [[5, 6], [6, 7]]);
});

test('flush finale: continua finché la coda dei pescaggi è vuota', () => {
  const ar = open({ flushMaxNavi: 2 });
  ar.draught(M, 1, T0, null);
  for (let i = 1; i <= 7; i++) ar.draught(M, 1 + i, T0 + i * MIN, null);
  const r = ar.flush(T0 + HOUR, new Map(), { final: true });
  assert.equal(r.ok, true);
  assert.equal(rowsOf(ar).length, 7);
  assert.equal(ar.stats().queued.draughts, 0);
});

test('migrazione: archivio di prima (soste senza rada_ms e banchina_ms, senza pescaggi) si apre, aggiunge colonne e tabella; soste vecchie = divisione non nota', () => {
  const file = path.join(tmp(), 'a.sqlite');
  const a = open({}, file);
  a.db.exec('DROP TABLE pescaggi');
  a.db.exec('ALTER TABLE soste DROP COLUMN rada_ms');
  a.db.exec('ALTER TABLE soste DROP COLUMN banchina_ms');
  a.db.prepare('INSERT INTO soste (mmsi, porto, lat, lon, arrivo, partenza) VALUES (?, ?, ?, ?, ?, ?)').run(M, 'ITGOA', GOA.lat, GOA.lon, T0, T0 + HOUR);
  a.close();
  const b = open({}, file);
  assert.equal(b.ok, true, b.error);
  const cols = b.db.prepare('PRAGMA table_info(soste)').all().map(c => c.name);
  assert.ok(cols.includes('rada_ms') && cols.includes('banchina_ms'));
  assert.ok(b.db.prepare("SELECT name FROM sqlite_master WHERE name = 'pescaggi'").get());
  assert.equal(b.db.prepare('PRAGMA user_version').get().user_version, 1);
  const s = b.viaggi(M, { now: T0 + 2 * HOUR }).soste[0];
  assert.equal(s.radaMs, null);
  assert.equal(s.banchinaMs, null);
  assert.equal(b.stats().rows.pescaggi, 0);
  b.close();
  const c = open({}, file);   // seconda apertura: niente ALTER doppio
  assert.equal(c.ok, true, c.error);
});

test('clean: pescaggi più vecchi di cambiDays tolti; oltre il tetto di spazio si tolgono dopo i cambi', async () => {
  const ar = open();
  const ins = ar.db.prepare('INSERT INTO pescaggi (mmsi, t, lat, lon, prima, dopo) VALUES (?, ?, NULL, NULL, 1, 2)');
  const now = T0 + 400 * DAY;
  ins.run(M, now - 400 * DAY); ins.run(M, now - 10 * DAY);
  await ar.clean(now);
  assert.deepEqual(ar.db.prepare('SELECT t FROM pescaggi').all().map(r => r.t), [now - 10 * DAY]);
  const big = open({ maxMb: 0.2 });
  const ins2 = big.db.prepare('INSERT INTO pescaggi (mmsi, t, lat, lon, prima, dopo) VALUES (?, ?, 1.5, 2.5, 1, 2)');
  big.db.exec('BEGIN');
  for (let i = 0; i < 20000; i++) ins2.run(M + (i % 50), now - i * 1000);
  big.db.exec('COMMIT');
  big.db.prepare('INSERT INTO navi (mmsi, first_seen, last_seen) VALUES (?, ?, ?)').run(M, now - DAY, now);
  await big.clean(now);
  const left = big.db.prepare('SELECT COUNT(*) AS n FROM pescaggi').get().n;
  assert.ok(left < 20000, `restano ${left}`);
  assert.equal(big.db.prepare('SELECT COUNT(*) AS n FROM navi').get().n, 1, 'le navi restano: pescaggi prima');
});

test('loadKind è la stessa regola della pagina (public/ais-logic.js) e archive.js la usa', () => {
  assert.equal(typeof L.loadKind, 'function');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'archive.js'), 'utf8'), /L\.loadKind\(/);
});

test('600 oscillazioni 7,0 ↔ 7,3 e poi 11,8: il cambio più recente non si perde (nessun tetto che taglia la sosta)', () => {
  const ar = open();
  ar.draught(M, 7.0, T0 - HOUR, null);
  for (let m = 0; m <= 20 * 60; m += 3) ar.position(M, still(T0 + m * MIN), T0 + m * MIN);
  let v = 7.0;
  for (let i = 0; i < 600; i++) { v = v === 7.0 ? 7.3 : 7.0; ar.draught(M, v, T0 + 30 * MIN + i * MIN, null); }
  ar.draught(M, 11.8, T0 + 18 * HOUR, null);
  ar.position(M, moving(T0 + 20 * HOUR + 10 * MIN, { lat: GOA.lat + 0.2, lon: GOA.lon }), T0 + 20 * HOUR + 10 * MIN);
  ar.flush(T0 + 22 * HOUR, new Map());
  assert.equal(ar.db.prepare('SELECT COUNT(*) n FROM pescaggi').get().n, 601);
  const s = ar.viaggi(M, { now: T0 + 22 * HOUR }).soste[0];
  assert.deepEqual(s.pesc, [7.0, 11.8]);
  assert.equal(s.carico, 'caricato');
});

test('sosta aperta con più di 500 cambi: il «dopo» è l\'ultimo, ad adesso', () => {
  const ar = open();
  ar.draught(M, 7.0, T0 - HOUR, null);
  for (let m = 0; m <= 12 * 60; m += 3) ar.position(M, still(T0 + m * MIN), T0 + m * MIN);
  let v = 7.0;
  for (let i = 0; i < 600; i++) { v = v === 7.0 ? 7.3 : 7.0; ar.draught(M, v, T0 + 10 * MIN + i * MIN, null); }
  ar.draught(M, 11.8, T0 + 11 * HOUR, null);
  ar.flush(T0 + 12 * HOUR, new Map());
  const v2 = ar.viaggi(M, { now: T0 + 12 * HOUR, pos: { lat: GOA.lat, lon: GOA.lon, live: true } });
  assert.deepEqual(v2.inPort.pesc, [7.0, 11.8]);
  assert.equal(v2.inPort.carico, 'caricato');
});
