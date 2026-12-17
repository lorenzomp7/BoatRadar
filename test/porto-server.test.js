// Pagina del porto e rade (punti 38, 70, 98) nel server: /api/porto/<codice> e /api/rade, vero server.js contro un finto
// aisstream, con ARCHIVE_FILE in una cartella temporanea. Logica dell'archivio: test/archivio-rade.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, waitFor } = require('./helpers');
const { openArchive } = require('../archive');

const tmpDir = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-porto-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
async function send(s, msg) {
  const before = (await s.getJson('/api/status')).messages;
  s.socket.send(JSON.stringify(msg));
  await waitFor(async () => (await s.getJson('/api/status')).messages > before, 'messaggio elaborato');
}
const posMsg = (mmsi, lat, lon, sog = 0, navStat = sog ? 0 : 5) => ({ MetaData: { MMSI: mmsi, ShipName: `NAVE ${mmsi}` },
  Message: { PositionReport: { Latitude: lat, Longitude: lon, Sog: sog, Cog: 90, NavigationalStatus: navStat } } });
const staticMsg = (mmsi, name, destination, eta) => ({ MetaData: { MMSI: mmsi, ShipName: name },
  Message: { ShipStaticData: { Name: name, ImoNumber: 9074729, CallSign: 'IABC', Type: 70, Destination: destination, Dimension: { A: 100, B: 20, C: 10, D: 8 },
    Eta: eta } } });
const FAST = { PORTO_CACHE_MS: '0', ARCHIVE_FLUSH_MS: '100', ARCHIVE_SEEN_STEP_MS: '0', ARCHIVE_STOP_MS: '150' };   // solo per i test
const GOA = { lat: 44.41, lon: 8.93 };
const SEA = { lat: 40.0, lon: 5.0 };

test('senza ARCHIVE_FILE: /api/porto e /api/rade rispondono archive: false, con CORS', async t => {
  const s = await startServer();
  t.after(() => s.stop());
  let r = await s.get('/api/porto/ITGOA');
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(r.body.toString()), { code: 'ITGOA', archive: false });
  assert.equal(r.headers['access-control-allow-origin'], '*');
  r = await s.get('/api/rade?bbox=4,39,6,41');
  assert.deepEqual(JSON.parse(r.body.toString()), { archive: false });
  assert.equal(r.headers['access-control-allow-origin'], '*');
  assert.equal((await s.getJson('/api/status')).archive, null);
});

test('codice non valido → 400 con { error } e CORS; codici validi (porto e zona) accettati', async t => {
  const s = await startServer();
  t.after(() => s.stop());
  for (const c of ['itgoa', 'ITGO', 'ITGOAA', 'IT0OA', 'IT1OA', 'Z', 'Zabc', 'Z12345678901', 'ZZ1', 'IT%20OA']) {
    const r = await s.get(`/api/porto/${c}`);
    assert.equal(r.status, 400, c);
    assert.equal(typeof JSON.parse(r.body.toString()).error, 'string');
    assert.equal(r.headers['access-control-allow-origin'], '*');
  }
  for (const c of ['ITGOA', 'ESBCN', 'Z123', 'Z4294967295']) assert.equal((await s.get(`/api/porto/${c}`)).status, 200, c);
  assert.equal((await s.get('/api/porto/')).status, 404);
  assert.equal((await s.get('/api/porto/ITGOA/altro')).status, 404);
});

test('archivio che non si apre: ok false', async t => {
  const dir = tmpDir(t);   // una cartella al posto del file
  const s = await startServer({ ARCHIVE_FILE: dir });
  t.after(() => s.stop());
  assert.deepEqual(await s.getJson('/api/porto/ITGOA'), { code: 'ITGOA', archive: true, ok: false });
  assert.deepEqual(await s.getJson('/api/rade'), { archive: true, ok: false });
});

test('in porto e partite da poco: navi con la posizione viva vicino al porto; nome e tipo della nave viva; conteggi', async t => {
  const dir = tmpDir(t), file = path.join(dir, 'archive.sqlite');
  const ar = openArchive(file);
  const now = Date.now(), H = 3600e3;
  const ins = ar.db.prepare('INSERT INTO soste (mmsi, porto, lat, lon, arrivo, partenza) VALUES (?, ?, ?, ?, ?, ?)');
  ins.run(247000001, 'ITGOA', 44.4167, 8.95, now - 5 * H, null);          // in porto, posizione viva
  ins.run(247000002, 'ITGOA', 44.4167, 8.95, now - 30 * H, now - 3 * H);  // partita da 3 h
  ins.run(247000003, 'ITGOA', 44.4167, 8.95, now - 40 * H, now - 30 * H); // partita da 30 h
  ins.run(247000004, 'ITGOA', 44.4167, 8.95, now - 5 * H, null);          // sosta aperta, nave oltre 5 km
  ar.close();
  const s = await startServer({ ARCHIVE_FILE: file });
  t.after(() => s.stop());
  await send(s, posMsg(247000001, 44.42, 8.95));
  await send(s, posMsg(247000004, 44.9, 8.95));
  const r = await s.get('/api/porto/ITGOA');
  assert.equal(r.status, 200);
  assert.equal(r.headers['access-control-allow-origin'], '*');
  const j = JSON.parse(r.body.toString());
  assert.equal(j.code, 'ITGOA'); assert.equal(j.archive, true); assert.equal(j.ok, true);
  assert.match(j.name, /Genova|Genoa/i);
  assert.ok(Math.abs(j.time - Date.now()) < 5000);
  assert.deepEqual(j.inPort.map(x => x[0]), [247000001]);
  assert.deepEqual(j.inPort[0].slice(1, 3), ['NAVE 247000001', null]);
  assert.ok(Math.abs(j.inPort[0][3] - (now - 5 * H)) < 1000);
  assert.deepEqual(j.departed.map(x => x[0]), [247000002]);
  assert.deepEqual(j.arriving, []);
  assert.deepEqual(j.counts, { inPort: 1, arriving: 0, departed: 1 });
  const un = await s.getJson('/api/porto/ESBCN');
  assert.deepEqual(un.counts, { inPort: 0, arriving: 0, departed: 0 });
});

test('in arrivo: destinazione GENOVA con ETA domani e posizione viva; ETA passata o senza ETA no; destinazione cambiata → esce', async t => {
  const dir = tmpDir(t), file = path.join(dir, 'archive.sqlite');
  const s = await startServer({ ARCHIVE_FILE: file, ...FAST });
  t.after(() => s.stop());
  const d = new Date(Date.now() + 86400e3);
  const eta = { Month: d.getUTCMonth() + 1, Day: d.getUTCDate(), Hour: d.getUTCHours(), Minute: 0 };
  const past = new Date(Date.now() - 2 * 86400e3);
  await send(s, staticMsg(247000010, 'IN ARRIVO', 'GENOVA', eta));         // prima i dati statici, poi la posizione
  await send(s, posMsg(247000010, 44.2, 8.5, 12));
  await send(s, posMsg(247000011, 44.2, 8.5, 12));
  await send(s, staticMsg(247000011, 'ETA PASSATA', 'GENOVA', { Month: past.getUTCMonth() + 1, Day: past.getUTCDate(), Hour: 0, Minute: 0 }));
  await send(s, posMsg(247000012, 44.2, 8.5, 12));
  await send(s, staticMsg(247000012, 'SENZA ETA', 'GENOVA', { Month: 0, Day: 0, Hour: 24, Minute: 60 }));
  const j = await s.getJson('/api/porto/ITGOA');
  assert.deepEqual(j.arriving.map(x => x[0]), [247000010]);
  assert.deepEqual(j.arriving[0].slice(1, 3), ['NAVE 247000010', 70]);
  assert.ok(Math.abs(j.arriving[0][3] - Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), 0)) < 1000);
  assert.equal(j.counts.arriving, 1);
  await send(s, staticMsg(247000010, 'IN ARRIVO', 'LIVORNO', eta));
  assert.deepEqual((await s.getJson('/api/porto/ITGOA')).arriving, []);
  const st = await s.getJson('/api/status');
  assert.ok(st.archive.rade.arrivals >= 1);
});

test('sosta in porto dai messaggi: ferma oltre ARCHIVE_STOP_MS vicino a Genova → in porto; riparte veloce → partita', async t => {
  const dir = tmpDir(t), file = path.join(dir, 'archive.sqlite');
  const s = await startServer({ ARCHIVE_FILE: file, ...FAST });
  t.after(() => s.stop());
  await send(s, posMsg(247000020, GOA.lat, GOA.lon, 0));
  await new Promise(r => setTimeout(r, 300));
  await send(s, posMsg(247000020, GOA.lat, GOA.lon, 0));
  await waitFor(async () => (await s.getJson('/api/porto/ITGOA')).inPort.some(x => x[0] === 247000020), 'in porto');
  // un salto impossibile in 300 ms si accetta solo se confermato da una seconda posizione (position-check.js)
  await send(s, posMsg(247000020, GOA.lat + 0.1, GOA.lon, 15));
  await send(s, posMsg(247000020, GOA.lat + 0.1, GOA.lon, 15));
  await waitFor(async () => (await s.getJson('/api/porto/ITGOA')).departed.some(x => x[0] === 247000020), 'partita');
  assert.ok(!(await s.getJson('/api/porto/ITGOA')).inPort.some(x => x[0] === 247000020));
});

test('/api/rade: la zona nasce dalle navi ferme in mare, con soglia e ricalcolo di prova; riquadro e tipo; codice Z… per la pagina', async t => {
  const dir = tmpDir(t), file = path.join(dir, 'archive.sqlite');
  const s = await startServer({ ARCHIVE_FILE: file, ...FAST, ARCHIVE_RADE_SOGLIA: '2', ARCHIVE_RADE_RECOMPUTE: '150' });
  t.after(() => s.stop());
  for (const m of [247000031, 247000032, 247000033]) await send(s, posMsg(m, SEA.lat, SEA.lon, 0, 1));
  await waitFor(async () => (await s.getJson('/api/rade?bbox=4,39,6,41')).zones?.length === 1, 'zona calcolata', 10000);
  const j = await s.getJson('/api/rade?bbox=4,39,6,41');
  assert.equal(j.archive, true); assert.equal(j.ok, true);
  const [id, lat, lon, kind, w] = j.zones[0];
  assert.match(id, /^Z\d+$/);
  assert.equal(kind, 'rada');
  assert.ok(Math.abs(lat - SEA.lat) < 0.01 && Math.abs(lon - SEA.lon) < 0.01);
  assert.ok(w >= 2);
  assert.deepEqual((await s.getJson('/api/rade?bbox=-10,-10,-9,-9')).zones, []);
  assert.equal((await s.getJson('/api/rade?bbox=non,valido')).zones.length, 1, 'bbox non valido = nessun filtro');
  const p = await s.getJson(`/api/porto/${id}`);
  assert.equal(p.ok, true);
  assert.match(p.name, /^Rada /);
  assert.equal(p.kind, 'rada');
  assert.ok((await s.getJson('/api/status')).archive.rade.zones >= 1);
  assert.ok(!JSON.stringify(await s.getJson('/api/status')).includes(dir));
});

test('/api/porto: codice Z sconosciuto o scaduto → 404 JSON con CORS (gone), nessuna risposta vuota ok:true; i porti restano 200', async t => {
  const dir = tmpDir(t), file = path.join(dir, 'archive.sqlite');
  const s = await startServer({ ARCHIVE_FILE: file, ...FAST });
  t.after(() => s.stop());
  const r = await s.get('/api/porto/Z123456');
  assert.equal(r.status, 404);
  assert.equal(r.headers['access-control-allow-origin'], '*');
  const j = JSON.parse(r.body.toString());
  assert.equal(j.gone, true); assert.equal(j.code, 'Z123456'); assert.equal(j.archive, true); assert.notEqual(j.ok, true);
  assert.equal((await s.get('/api/porto/ITGOA')).status, 200);
});

test('/api/porto: cache di pochi secondi per codice (X-Cache miss poi hit, stesso corpo); PORTO_CACHE_MS=0 la spegne', async t => {
  const dir = tmpDir(t), file = path.join(dir, 'archive.sqlite');
  const s = await startServer({ ARCHIVE_FILE: file, ARCHIVE_FLUSH_MS: '100' });
  t.after(() => s.stop());
  const a = await s.get('/api/porto/ITGOA'), b = await s.get('/api/porto/ITGOA'), c = await s.get('/api/porto/ESBCN');
  assert.equal(a.headers['x-cache'], 'miss');
  assert.equal(b.headers['x-cache'], 'hit');
  assert.equal(c.headers['x-cache'], 'miss', 'un altro codice ha la sua voce');
  assert.equal(a.body.toString(), b.body.toString());
  assert.equal(b.headers['access-control-allow-origin'], '*');
  const off = await startServer({ ARCHIVE_FILE: path.join(dir, 'b.sqlite'), PORTO_CACHE_MS: '0' });
  t.after(() => off.stop());
  assert.equal((await off.get('/api/porto/ITGOA')).headers['x-cache'], 'miss');
  assert.equal((await off.get('/api/porto/ITGOA')).headers['x-cache'], 'miss');
});

test('/api/rade: stats con zonesMaxSliceMs e hotCut; la risposta dice quante zone e celle sono state tagliate', async t => {
  const dir = tmpDir(t), file = path.join(dir, 'archive.sqlite');
  const s = await startServer({ ARCHIVE_FILE: file, ...FAST, ARCHIVE_RADE_SOGLIA: '2', ARCHIVE_RADE_RECOMPUTE: '150' });
  t.after(() => s.stop());
  for (const m of [247000041, 247000042]) await send(s, posMsg(m, SEA.lat, SEA.lon, 0, 1));
  await new Promise(r => setTimeout(r, 600));
  assert.deepEqual((await s.getJson('/api/rade')).zones, [], 'due navi diverse non bastano (ARCHIVE_RADE_NAVI 3)');
  await send(s, posMsg(247000043, SEA.lat, SEA.lon, 0, 1));
  await waitFor(async () => (await s.getJson('/api/rade')).zones?.length === 1, 'zona con tre navi', 10000);
  const j = await s.getJson('/api/rade');
  assert.equal(j.zonesCut, 0); assert.equal(j.hotCut, 0);
  const st = (await s.getJson('/api/status')).archive.rade;
  assert.equal(st.hotCut, 0);
  assert.equal(typeof st.zonesMaxSliceMs, 'number');
});
