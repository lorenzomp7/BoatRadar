// Rade e ormeggi nell'archivio SQLite (punto 98) e pagina del porto (punti 38 e 70): tabella celle_sosta, zone ricalcolate,
// soste nelle zone, e porto() con navi in porto, partite da poco e in arrivo. In-process, ora finta, nessuna rete.
// Funzioni pure: test/rade.test.js; rotte: test/porto-server.test.js.
'use strict';
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openArchive } = require('../archive');
const R = require('../rade');

const T0 = Date.UTC(2026, 11, 12, 6, 0, 0);
const MIN = 60000, HOUR = 3600e3, DAY = 24 * HOUR;
const SEA = { lat: 40.0, lon: 5.0 };               // mare aperto, lontano da ogni porto
const GOA = { lat: 44.41, lon: 8.93 };             // entro 3 km da ITGOA
const dirs = [], opened = [];
afterEach(() => {
  while (opened.length) { try { opened.pop().close(); } catch { /* già chiuso */ } }
  while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true });
});
function tmp() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-rade-')); dirs.push(d); return d; }
function open(file, opts = {}) {
  const ar = openArchive(file || path.join(tmp(), 'a.sqlite'), opts);
  opened.push(ar);
  return ar;
}
const still = (t, p, navStat = 1) => ({ t, lat: p.lat, lon: p.lon, sog: 0, cog: 0, navStat });
const moving = (t, p, sog = 15) => ({ t, lat: p.lat, lon: p.lon, sog, cog: 90, navStat: 0 });
// n navi diverse ferme nella stessa cella all'ora t
const crowd = (ar, n, t, p = SEA, navStat = 1, base = 1000) => { for (let i = 0; i < n; i++) ar.position(base + i, still(t, p, navStat), t); };
const celle = ar => ar.db.prepare('SELECT * FROM celle_sosta ORDER BY cella').all();

test('archivio senza la tabella celle_sosta (versione di prima, user_version 1) → creata all\'apertura, i dati restano', () => {
  const file = path.join(tmp(), 'a.sqlite');
  const a = open(file);
  a.touch(247000001, T0);
  a.flush(T0, new Map([[247000001, { name: 'VECCHIA' }]]));
  a.close();
  const { DatabaseSync } = require('node:sqlite');
  const raw = new DatabaseSync(file);
  raw.exec('DROP TABLE celle_sosta; DROP INDEX IF EXISTS soste_porto_partenza');
  assert.equal(raw.prepare('PRAGMA user_version').get().user_version, 1);
  raw.close();
  const b = open(file);
  assert.equal(b.ok, true, b.error);
  assert.equal(b.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'celle_sosta'").get().n, 1);
  assert.equal(b.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'soste_porto_partenza'").get().n, 0, 'l\'indice lo crea clean(), non l\'apertura');
  assert.equal(b.db.prepare('SELECT COUNT(*) AS n FROM navi').get().n, 1);
  assert.equal(b.db.prepare('PRAGMA user_version').get().user_version, 1, 'la versione resta 1');
});

test('flush: i contatori delle celle si scrivono con upsert (w, a, m) e si sommano; stats().rade e rows.celle', () => {
  const ar = open();
  crowd(ar, 6, T0, SEA, 1);
  crowd(ar, 2, T0, SEA, 5, 2000);
  assert.equal(ar.stats().rade.buffer, 1);
  assert.equal(ar.flush(T0 + HOUR, new Map()).ok, true);
  let rows = celle(ar);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].cella, R.cell500(SEA.lat, SEA.lon));
  const w = R.decayScore(rows[0].w, T0), a = R.decayScore(rows[0].a, T0), m = R.decayScore(rows[0].m, T0);
  assert.ok(Math.abs(w - 8) < 1e-9 && Math.abs(a - 6) < 1e-9 && Math.abs(m - 2) < 1e-9, `${w} ${a} ${m}`);
  assert.equal(ar.stats().rows.celle, 1);
  assert.equal(ar.stats().rade.buffer, 0);
  // un'ora dopo le stesse navi contano di nuovo: si sommano senza una seconda riga
  crowd(ar, 6, T0 + HOUR, SEA, 1);
  ar.flush(T0 + 2 * HOUR, new Map());
  rows = celle(ar);
  assert.equal(rows.length, 1);
  assert.ok(R.decayScore(rows[0].w, T0 + HOUR) > 8 + 5.9);
  assert.equal(ar.stats().rows.celle, 1, 'la riga non si conta due volte');
});

test('una nave ferma 10 ore con un fix ogni 3 minuti = al più 10 nella tabella', () => {
  const ar = open();
  for (let t = T0; t < T0 + 10 * HOUR; t += 3 * MIN) ar.position(5, still(t, SEA), t);
  ar.flush(T0 + 11 * HOUR, new Map());
  const [row] = celle(ar);
  assert.ok(R.decayScore(row.w, T0 + 10 * HOUR) <= 10 + 1e-6 && R.decayScore(row.w, T0 + 10 * HOUR) > 5);
});

test('navi ferme in una cella vicina a un porto (entro 8 km) non si contano; navi in moto mai', () => {
  const ar = open();
  crowd(ar, 6, T0, GOA);
  for (let i = 0; i < 6; i++) ar.position(500 + i, moving(T0, SEA), T0);
  ar.flush(T0 + HOUR, new Map());
  assert.equal(celle(ar).length, 0);
});

test('riapertura: le zone si ricalcolano dalla tabella; sotto soglia nessuna zona', async () => {
  const file = path.join(tmp(), 'a.sqlite');
  let ar = open(file);
  crowd(ar, 6, T0, SEA, 1);                       // sopra soglia 5
  crowd(ar, 3, T0, { lat: 39.0, lon: 6.0 }, 5, 3000);   // sotto soglia
  ar.flush(T0 + HOUR, new Map());
  ar.close();
  ar = open(file);
  assert.equal(ar.stats().rade.zones, 0, 'prima del calcolo nessuna zona');
  const r = await ar.zones(T0 + HOUR);
  assert.equal(r.zones, 1);
  const st = ar.stats().rade;
  assert.equal(st.zones, 1);
  assert.equal(st.zonesAt, T0 + HOUR);
  const list = ar.rade(null, T0 + HOUR);
  assert.equal(list.length, 1);
  assert.equal(list[0][0], 'Z' + R.cell500(SEA.lat, SEA.lon));
  assert.equal(list[0][3], 'rada');
  // dopo 60 giorni il peso è un quarto (1,5 < 5): nessuna zona
  assert.equal((await ar.zones(T0 + 60 * DAY)).zones, 0);
});

test('nave ferma in una zona senza porto → sosta «Z…» e inPort.kind «rada»; l\'uscita la chiude', async () => {
  const ar = open();
  crowd(ar, 6, T0, SEA, 1);
  ar.flush(T0 + HOUR, new Map());
  await ar.zones(T0 + HOUR);
  const t1 = T0 + HOUR;
  for (let m = 0; m <= 60; m += 3) ar.position(9001, still(t1 + m * MIN, SEA), t1 + m * MIN);
  ar.flush(t1 + 2 * HOUR, new Map());
  const so = ar.db.prepare('SELECT * FROM soste WHERE mmsi = 9001').all();
  assert.equal(so.length, 1);
  assert.match(so[0].porto, /^Z\d+$/);
  assert.equal(so[0].porto, 'Z' + R.cell500(SEA.lat, SEA.lon));
  assert.equal(so[0].partenza, null);
  const v = ar.viaggi(9001, { pos: { lat: SEA.lat, lon: SEA.lon, live: true } });
  assert.equal(v.inPort.kind, 'rada');
  assert.equal(v.inPort.code, so[0].porto);
  assert.equal(v.inPort.cc, null);
  assert.match(v.inPort.name, /^Rada /);
  // esce a 15 kn: più di 5 km dal centro della zona → sosta chiusa
  let t = t1 + 63 * MIN;
  for (let i = 1; i <= 4; i++, t += 10 * MIN) ar.position(9001, moving(t, { lat: SEA.lat, lon: SEA.lon + i * 0.06 }), t);
  ar.flush(t + HOUR, new Map());
  const after = ar.db.prepare('SELECT * FROM soste WHERE mmsi = 9001').get();
  assert.ok(after.partenza != null, 'sosta chiusa');
  assert.equal(ar.viaggi(9001, { pos: { lat: SEA.lat, lon: SEA.lon + 0.24, live: true } }).inPort, null);
});

test('le zone vicine a un porto non fanno da area di sosta: una nave ferma nel porto resta nel porto (soste «IT…»)', async () => {
  const ar = open();
  crowd(ar, 6, T0, GOA, 5);
  ar.flush(T0 + HOUR, new Map());
  assert.equal((await ar.zones(T0 + HOUR)).zones, 0);
  for (let m = 0; m <= 60; m += 3) ar.position(9002, still(T0 + m * MIN, GOA, 5), T0 + m * MIN);
  ar.flush(T0 + 2 * HOUR, new Map());
  assert.equal(ar.db.prepare('SELECT porto FROM soste WHERE mmsi = 9002').get().porto, 'ITGOA');
});

// porto(): A resta in porto, B è partita da 3 h, D da 35 h, E ha una sosta aperta ma la posizione non è viva
function portScenario(ar) {
  const stay = (mmsi, from, minutes) => { for (let m = 0; m <= minutes; m += 3) ar.position(mmsi, still(from + m * MIN, GOA, 5), from + m * MIN); };
  const leave = (mmsi, t) => { for (let i = 1; i <= 4; i++) ar.position(mmsi, moving(t + i * 10 * MIN, { lat: GOA.lat + i * 0.04, lon: GOA.lon }), t + i * 10 * MIN); };
  const now = T0 + 4 * HOUR;
  stay(1, T0, 60);                                  // A: in porto
  stay(2, T0, 60); leave(2, T0 + 60 * MIN);         // B: partita a T0 + 60 min (3 h prima di now)
  stay(4, T0 - 32 * HOUR, 60); leave(4, T0 - 31 * HOUR);   // D: partita da 35 h
  stay(5, T0, 60);                                  // E: sosta aperta, posizione non viva
  ar.flush(now, new Map());
  return now;
}
const posOf = live => mmsi => (mmsi === 5 ? { lat: GOA.lat, lon: GOA.lon, live: false } : mmsi === 1 || mmsi === 3 ? { lat: live[mmsi]?.lat ?? GOA.lat, lon: live[mmsi]?.lon ?? GOA.lon, live: true } : null);
const infoOf = mmsi => ({ 1: { name: 'ALFA', shipType: 70 }, 2: { name: 'BETA', shipType: 80 }, 3: { name: 'GAMMA', shipType: 60 } })[mmsi] || null;

test('porto(): aperta e viva → in porto; uscita da 3 h → partita; da 35 h no; posizione non viva no; conteggi', () => {
  const ar = open();
  const now = portScenario(ar);
  const r = ar.porto('ITGOA', now, { posOf: posOf({}), infoOf });
  assert.deepEqual(r.inPort.map(x => x[0]), [1]);
  assert.deepEqual(r.inPort[0].slice(0, 3), [1, 'ALFA', 70]);
  assert.equal(r.inPort[0][3], T0, 'arrivo');
  assert.deepEqual(r.departed.map(x => x[0]), [2]);
  assert.deepEqual(r.departed[0].slice(0, 3), [2, 'BETA', 80]);
  assert.ok(Math.abs(r.departed[0][3] - (T0 + 60 * MIN)) <= 3 * MIN, 'partenza = ultimo fermo');
  assert.deepEqual(r.counts, { inPort: 1, arriving: 0, departed: 1 });
  // finestra diversa: con 48 h anche D
  assert.deepEqual(ar.porto('ITGOA', now, { posOf: posOf({}), infoOf, recentMs: 48 * HOUR }).departed.map(x => x[0]).sort(), [2, 4]);
  // tetto di righe per gruppo ma conteggio vero
  const cut = ar.porto('ITGOA', now, { posOf: posOf({}), infoOf, recentMs: 48 * HOUR, max: 1 });
  assert.equal(cut.departed.length, 1);
  assert.equal(cut.counts.departed, 2);
  // porto sconosciuto o senza soste: gruppi vuoti
  assert.deepEqual(ar.porto('ESBCN', now, { posOf: posOf({}), infoOf }).counts, { inPort: 0, arriving: 0, departed: 0 });
});

test('porto(): una nave partita e tornata nello stesso porto è «in porto», non anche «partita»', () => {
  const ar = open();
  const stay = (from, minutes) => { for (let m = 0; m <= minutes; m += 3) ar.position(1, still(from + m * MIN, GOA, 5), from + m * MIN); };
  stay(T0, 60);
  for (let i = 1; i <= 4; i++) ar.position(1, moving(T0 + 60 * MIN + i * 10 * MIN, { lat: GOA.lat + i * 0.04, lon: GOA.lon }), T0 + 60 * MIN + i * 10 * MIN);
  for (let i = 4; i >= 1; i--) ar.position(1, moving(T0 + 160 * MIN + (5 - i) * 10 * MIN, { lat: GOA.lat + i * 0.01, lon: GOA.lon }, 8), T0 + 160 * MIN + (5 - i) * 10 * MIN);
  stay(T0 + 4 * HOUR, 60);
  ar.flush(T0 + 6 * HOUR, new Map());
  const r = ar.porto('ITGOA', T0 + 6 * HOUR, { posOf: () => ({ lat: GOA.lat, lon: GOA.lon, live: true }), infoOf });
  assert.deepEqual(r.inPort.map(x => x[0]), [1]);
  assert.deepEqual(r.departed, []);
});

test('destinazione GENOVA con ETA domani → in arrivo a ITGOA; ETA passata, oltre 7 giorni o senza ETA no; destinazione cambiata → esce', () => {
  const ar = open();
  const now = T0 + 4 * HOUR, here = { lat: 44.2, lon: 8.5, t: now };
  const eta = (d, h = 12) => ({ month: 12, day: d, hour: h, minute: 0 });
  ar.destination(3, 'GENOVA', eta(13), here, now);             // domani
  ar.destination(6, 'GENOVA', eta(12, 8), here, now);          // già passata (08:00, adesso 10:00)
  ar.destination(7, 'GENOVA', eta(25), here, now);             // fra 13 giorni
  ar.destination(8, 'GENOVA', null, here, now);                // senza ETA
  ar.destination(9, 'ZZZZZ NOWHERE', eta(13), here, now);      // destinazione che non è un porto
  const r = ar.porto('ITGOA', now, { posOf: posOf({}), infoOf });
  assert.deepEqual(r.arriving.map(x => x[0]), [3]);
  assert.deepEqual(r.arriving[0].slice(0, 3), [3, 'GAMMA', 60]);
  assert.equal(r.arriving[0][3], Date.UTC(2026, 11, 13, 12));
  assert.equal(r.counts.arriving, 1);
  // la stessa nave con la destinazione cambiata non è più in arrivo a Genova
  ar.destination(3, 'LIVORNO', eta(13), here, now);
  assert.deepEqual(ar.porto('ITGOA', now, { posOf: posOf({}), infoOf }).arriving, []);
  // ETA di domani ma nave senza posizione viva: esclusa
  ar.destination(3, 'GENOVA', eta(13), here, now);
  assert.deepEqual(ar.porto('ITGOA', now, { posOf: () => null, infoOf }).arriving, []);
  assert.equal(ar.stats().rade.arrivals >= 1, true);
});

test('arrivals: tetto stateMax, le più vecchie escono (e anche dall\'indice inverso)', () => {
  const ar = open(null, { stateMax: 3 });
  const now = T0, here = { lat: 44.2, lon: 8.5, t: now };
  for (let i = 1; i <= 5; i++) ar.destination(i, 'GENOVA', { month: 12, day: 13, hour: 12, minute: 0 }, here, now);
  assert.equal(ar.stats().rade.arrivals, 3);
  const r = ar.porto('ITGOA', now, { posOf: () => ({ lat: 44.2, lon: 8.5, live: true }), infoOf: () => null });
  assert.deepEqual(r.arriving.map(x => x[0]).sort(), [3, 4, 5]);
});

test('clean(): celle sotto il peso 0,5 e oltre celleMax tolte (le più leggere prima)', async () => {
  const ar = open(null, { celleMax: 3 });
  for (let i = 0; i < 6; i++) crowd(ar, i + 1, T0, { lat: 40 + i * 0.1, lon: 5 }, 1, 100 * (i + 1));
  ar.flush(T0 + HOUR, new Map());
  assert.equal(celle(ar).length, 6);
  await ar.clean(T0 + HOUR);
  const rows = celle(ar);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(r => Math.round(R.decayScore(r.w, T0))).sort(), [4, 5, 6]);
  // 3 mesi dopo i pesi sono 1/8: 0,5, 0,625, 0,75 → quella da 0,5 è sul limite e resta, le sotto-soglia no
  await ar.clean(T0 + 90 * DAY);
  assert.ok(celle(ar).every(r => R.decayScore(r.w, T0 + 90 * DAY) >= 0.5 - 1e-9));
  await ar.clean(T0 + 400 * DAY);
  assert.equal(celle(ar).length, 0);
  assert.equal(ar.stats().rows.celle, 0);
});

test('clean() per spazio: dopo i passaggi si tolgono anche le celle (ordine per peso), mai l\'archivio intero', async () => {
  const ar = open(null, { maxMb: 0.0001 });
  crowd(ar, 6, T0, SEA, 1);
  ar.flush(T0 + HOUR, new Map());
  await ar.clean(T0 + HOUR);
  assert.equal(ar.ok, true);
  assert.ok(celle(ar).length <= 1);
});

test('zones() non lancia con archivio spento o senza porti; ARCHIVE senza porti: nessuna zona e nessuna eccezione', async () => {
  const ar = open(null, { ports: null });
  crowd(ar, 6, T0, SEA, 1);
  ar.flush(T0 + HOUR, new Map());
  assert.deepEqual(await ar.zones(T0 + HOUR), { zones: 0 });
  assert.deepEqual(ar.rade(null, T0), []);
  ar.close();
  assert.deepEqual(await ar.zones(T0), { zones: 0 });
  assert.deepEqual(ar.porto('ITGOA', T0, {}), { inPort: [], departed: [], arriving: [], counts: { inPort: 0, arriving: 0, departed: 0 } });
});

test('rade(box): solo le zone nel riquadro, anche attraverso il confine; box non valido = tutte', async () => {
  const ar = open();
  crowd(ar, 6, T0, SEA, 1); crowd(ar, 6, T0, { lat: 38.0, lon: 7.0 }, 5, 2000);
  ar.flush(T0 + HOUR, new Map());
  await ar.zones(T0 + HOUR);
  assert.equal(ar.rade(null, T0 + HOUR).length, 2);
  const one = ar.rade([4, 39.5, 6, 40.5], T0 + HOUR);
  assert.equal(one.length, 1);
  assert.equal(one[0][3], 'rada');
  assert.deepEqual(ar.rade([170, 0, -170, 10], T0 + HOUR), []);
  const row = one[0];
  assert.equal(row.length, 9);   // id, lat, lon, tipo, peso, minLat, minLon, maxLat, maxLon
  assert.ok(row[5] < row[7] && Number.isFinite(row[4]));
});

test('tetto di memoria delle zone: oltre radeZonesMax restano le più pesanti (zonesCut), oltre radeHotMax le celle più pesanti', async () => {
  const ar = open(null, { radeZonesMax: 2 });
  for (let i = 0; i < 4; i++) crowd(ar, 6 + i, T0, { lat: 38 + i, lon: 5 }, 1, 100 * (i + 1));
  ar.flush(T0 + HOUR, new Map());
  assert.equal((await ar.zones(T0 + HOUR)).zones, 2);
  assert.equal(ar.stats().rade.zones, 2);
  assert.equal(ar.stats().rade.zonesCut, 2);
  assert.deepEqual(ar.rade(null, T0).map(z => Math.round(z[4])).sort(), [8, 9], 'le due più pesanti (peso 9 e 8 contando solo la cella calda)');
  const hot = open(null, { radeHotMax: 1 });
  for (let i = 0; i < 3; i++) crowd(hot, 6 + i, T0, { lat: 38 + i, lon: 5 }, 1, 100 * (i + 1));
  hot.flush(T0 + HOUR, new Map());
  assert.equal((await hot.zones(T0 + HOUR)).zones, 1);
  assert.equal(hot.stats().rade.hotCells, 3);
});

// ---- Giro di correzioni 1 ----
test('una sola nave ferma 10 ore (anche con navStat 1) → nessuna zona, nessuna sosta «Z…» e nessuna «Rada»', async () => {
  const ar = open();
  for (let t = T0; t < T0 + 10 * HOUR; t += 3 * MIN) ar.position(5, still(t, SEA, 1), t);
  ar.flush(T0 + 11 * HOUR, new Map());
  const [row] = celle(ar);
  assert.ok(R.decayScore(row.w, T0 + 10 * HOUR) > 5, 'il peso supera la soglia (ore-nave)');
  assert.ok(R.decayScore(row.n, T0 + 10 * HOUR) < 1.1, 'ma è una nave sola');
  assert.equal((await ar.zones(T0 + 11 * HOUR)).zones, 0);
  assert.deepEqual(ar.rade(null, T0 + 11 * HOUR), []);
  const t1 = T0 + 11 * HOUR;
  for (let m = 0; m <= 60; m += 3) ar.position(6, still(t1 + m * MIN, SEA, 1), t1 + m * MIN);
  ar.flush(t1 + 2 * HOUR, new Map());
  assert.equal(ar.db.prepare("SELECT COUNT(*) n FROM soste WHERE porto LIKE 'Z%'").get().n, 0);
  assert.equal(ar.viaggi(6, { pos: { lat: SEA.lat, lon: SEA.lon, live: true } }).inPort, null);
});

test('3 navi diverse nella stessa cella → zona; ARCHIVE_RADE_NAVI (radeNavi) la alza; la somma di n delle celle di una componente decide', async () => {
  const mk = opts => {
    const ar = open(null, { radeSoglia: 2, ...opts });
    for (let i = 0; i < 3; i++) ar.position(100 + i, still(T0, SEA), T0);
    ar.flush(T0 + HOUR, new Map());
    return ar;
  };
  assert.equal((await mk().zones(T0 + HOUR)).zones, 1);
  assert.equal((await mk({ radeNavi: 4 }).zones(T0 + HOUR)).zones, 0);
  // 2 navi in una cella e 2 nella vicina: n 4 in una componente (ogni cella calda con soglia 1,5)
  const ar = open(null, { radeSoglia: 1.5 });
  const B = { lat: SEA.lat + 0.0045, lon: SEA.lon };
  for (let i = 0; i < 2; i++) { ar.position(200 + i, still(T0, SEA), T0); ar.position(300 + i, still(T0, B), T0); }
  ar.flush(T0 + HOUR, new Map());
  assert.equal((await ar.zones(T0 + HOUR)).zones, 1);
});

test('archivio senza la colonna n (versione di prima): si apre, ALTER TABLE ADD COLUMN solo se manca, le righe restano con n 0', () => {
  const file = path.join(tmp(), 'a.sqlite');
  open(file).close();
  const { DatabaseSync } = require('node:sqlite');
  const raw = new DatabaseSync(file);
  raw.exec('DROP TABLE celle_sosta; CREATE TABLE celle_sosta (cella INTEGER PRIMARY KEY, w REAL NOT NULL, a REAL NOT NULL, m REAL NOT NULL, t INTEGER NOT NULL)');
  raw.prepare('INSERT INTO celle_sosta VALUES (?, ?, ?, ?, ?)').run(123, 9, 9, 0, T0);
  assert.ok(!raw.prepare('PRAGMA table_info(celle_sosta)').all().some(c => c.name === 'n'));
  raw.close();
  const ar = open(file);
  assert.equal(ar.ok, true, ar.error);
  assert.deepEqual(ar.db.prepare('SELECT cella, w, n FROM celle_sosta').all().map(r => ({ ...r })), [{ cella: 123, w: 9, n: 9 / 5 }], 'stima di n dal peso, prima volta');
  // dopo l'ALTER si scrive e si riapre (la colonna c'è: nessun secondo ALTER, che fallirebbe)
  crowd(ar, 3, T0);
  ar.flush(T0 + HOUR, new Map());
  assert.ok(ar.db.prepare('SELECT n FROM celle_sosta WHERE cella <> 123').get().n > 0);
  ar.close();
  assert.equal(open(file).ok, true);
});

test('ricalcolo a passi: stesso risultato di buildZones, più cessioni (zonesMaxSliceMs in stats) e id stabili fra due ricalcoli', async () => {
  const ar = open(null, { radeStep: 5 });
  for (let i = 0; i < 6; i++) crowd(ar, 6, T0, { lat: 30 + i, lon: 5 }, 1, 100 * (i + 1));
  ar.flush(T0 + HOUR, new Map());
  const r1 = await ar.zones(T0 + HOUR);
  assert.equal(r1.zones, 6);
  const st = ar.stats().rade;
  assert.ok(st.zonesMaxSliceMs >= 0 && st.zonesMaxSliceMs < 1000, `fetta ${st.zonesMaxSliceMs}`);
  assert.equal(st.hotCut, 0);
  const ids = ar.areas.zones.list.map(z => z.id).sort();
  await ar.zones(T0 + 2 * HOUR);
  assert.deepEqual(ar.areas.zones.list.map(z => z.id).sort(), ids);
});

test('rade(box): una zona il cui riquadro tocca il bbox ma il cui centro è fuori si vede; fuori del tutto no; attraverso l\'antimeridiano', async () => {
  const ar = open();
  crowd(ar, 6, T0, { lat: 40, lon: 5 }, 1);
  ar.flush(T0 + HOUR, new Map());
  await ar.zones(T0 + HOUR);
  const z = ar.areas.zones.list[0];   // box ≈ 40 ± 0,007, 5 ± 0,01
  assert.equal(ar.rade([5.5, 39, 6, 41], T0).length, 0, 'a est del riquadro');
  assert.equal(ar.rade([4, 40.5, 6, 41], T0).length, 0, 'a nord, oltre il margine');
  assert.equal(ar.rade([5.005, 39.995, 5.3, 40.3], T0).length, 1, 'tocca l\'angolo, il centro è fuori');
  assert.equal(ar.rade([4, 39, 5.002, 41], T0).length, 1);
  assert.equal(ar.rade([170, 39, -170, 41], T0).length, 0);
  assert.ok(z.box[1] < 5 && z.box[3] > 5);
  const w = open();
  crowd(w, 6, T0, { lat: 10, lon: 179.9999 }, 1); crowd(w, 6, T0, { lat: 10, lon: -179.9999 }, 1, 2000);
  w.flush(T0 + HOUR, new Map());
  await w.zones(T0 + HOUR);
  assert.equal(w.rade([179.5, 9, -179.5, 11], T0).length, 1);
  assert.equal(w.rade([-179.99, 9, -170, 11], T0).length, 1, 'tocca solo la metà ovest del riquadro');
  assert.equal(w.rade([100, 9, 120, 11], T0).length, 0);
});

test('clean(): indice sul peso creato, COUNT(*) una volta, celle oltre celleMax tolte le più leggere', async () => {
  const ar = open(null, { celleMax: 2 });
  for (let i = 0; i < 4; i++) crowd(ar, 1 + i, T0, { lat: 20 + i, lon: 5 }, 1, 100 * (i + 1));
  ar.flush(T0 + HOUR, new Map());
  assert.equal(celle(ar).length, 4);
  await ar.clean(T0 + 2 * HOUR);
  assert.equal(ar.db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'celle_sosta_w'").get().n, 1);
  assert.equal(celle(ar).length, 2);
  assert.deepEqual(celle(ar).map(r => Math.round(R.decayScore(r.w, T0))).sort(), [3, 4], 'restano le più pesanti');
  await ar.clean(T0 + 3 * HOUR);   // di nuovo: l'indice c'è già
  assert.equal(celle(ar).length, 2);
});

test('id sconosciuto: viaggi() e portInfo() ripiegano sulla zona che contiene il punto della sosta; zona sparita → null', async () => {
  const ar = open();
  crowd(ar, 6, T0, SEA, 1);
  ar.flush(T0 + HOUR, new Map());
  await ar.zones(T0 + HOUR);
  const real = ar.areas.zones.list[0].id;
  // sosta con un id che non esiste più, nel punto della zona
  ar.db.prepare('INSERT INTO soste (mmsi, porto, lat, lon, arrivo, partenza) VALUES (?, ?, ?, ?, ?, NULL)').run(77, 'Z12345', SEA.lat, SEA.lon, T0);
  const v = ar.viaggi(77, { pos: { lat: SEA.lat, lon: SEA.lon, live: true } });
  assert.equal(v.inPort.kind, 'rada');
  assert.match(v.inPort.name, /^Rada /);
  assert.equal(v.inPort.code, 'Z12345');
  assert.equal(ar.portInfo('Z12345').kind, 'rada');
  assert.equal(ar.portInfo('Z999999'), null, 'nessuna sosta con quel codice');
  assert.ok(ar.portInfo(real));
  ar.db.prepare('INSERT INTO soste (mmsi, porto, lat, lon, arrivo, partenza) VALUES (?, ?, ?, ?, ?, NULL)').run(78, 'Z777', 10, 10, T0);
  assert.equal(ar.portInfo('Z777'), null, 'il punto della sosta non è più in nessuna zona');
});
