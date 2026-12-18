// Voce 61 (traffico passato nel server): vero server.js contro un finto aisstream, con REPLAY_DIR in una cartella temporanea e
// REPLAY_STEP_MS piccolo (solo test). /api/replay, /api/status.replay e il comportamento senza REPLAY_DIR.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, waitFor } = require('./helpers');

const tmpDir = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-rp-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
async function send(s, msg) {
  const before = (await s.getJson('/api/status')).messages;
  s.socket.send(JSON.stringify(msg));
  await waitFor(async () => (await s.getJson('/api/status')).messages > before, 'messaggio elaborato');
}
const staticMsg = (mmsi, name) => ({ MetaData: { MMSI: mmsi, ShipName: name }, Message: { ShipStaticData: { Name: name, Type: 70, Destination: 'X' } } });
const posMsg = (mmsi, lat, lon, sog = 10) => ({ MetaData: { MMSI: mmsi }, Message: { PositionReport: { Latitude: lat, Longitude: lon, Sog: sog, Cog: 90, NavigationalStatus: sog ? 0 : 5 } } });
const COLS = ['mmsi', 'lon', 'lat', 'sog', 'cog', 'navStat', 'ago', 'approx', 'shipType'];

test('senza REPLAY_DIR: /api/replay = { replay: false } con CORS, status.replay null, t non valido comunque 400', async t => {
  const s = await startServer();
  t.after(() => s.stop());
  const r = await s.get('/api/replay');
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(r.body.toString()), { replay: false });
  assert.equal(r.headers['access-control-allow-origin'], '*');
  assert.equal((await s.getJson('/api/status')).replay, null);
  assert.equal((await s.get('/api/replay?t=abc')).status, 400);
});

test('con REPLAY_DIR: giri ogni REPLAY_STEP_MS, /api/replay con le righe giuste, t non valido 400, rotte vicine sbagliate 404 JSON, stato senza percorsi', async t => {
  const dir = tmpDir(t);
  const s = await startServer({ REPLAY_DIR: dir, REPLAY_STEP_MS: '400' });
  t.after(() => s.stop());
  await send(s, staticMsg(247111111, 'ALFA <b>'));
  await send(s, posMsg(247111111, 44.4, 8.9, 0));
  await send(s, posMsg(247222222, 41.35, 2.17, 12));
  await waitFor(async () => (await s.getJson('/api/status')).replay?.chunks >= 2, 'due giri scritti');
  const st = (await s.getJson('/api/status')).replay;
  assert.equal(st.ok, true);
  assert.equal(st.files, 1);
  assert.ok(st.bytes > 0 && st.round.n === 2);
  assert.ok(!JSON.stringify(st).includes(dir) && !JSON.stringify(st).includes(os.tmpdir()), 'mai percorsi');
  const now = st.round.at;   // l'istante dell'ultimo giro scritto: non dipende dall'orologio né dal timer del prossimo giro
  const r = await s.getJson(`/api/replay?bbox=-180,-90,180,90&t=${now}`);
  assert.equal(r.replay, true); assert.equal(r.ok, true);
  assert.deepEqual(r.cols, COLS);
  assert.equal(r.stepMs, 400);
  assert.ok(r.from <= now && r.to >= r.from && r.round <= now);
  assert.equal(r.total, 2); assert.equal(r.sampled, false);
  const a = r.rows.find(x => x[0] === 247111111), b = r.rows.find(x => x[0] === 247222222);
  assert.deepEqual([a[1], a[2], a[3], a[8]], [8.9, 44.4, 0, 70]);
  assert.equal(a.length, COLS.length, 'nessun nome nelle righe: la pagina non lo usa');
  assert.ok(Math.abs(b[2] - 41.35) < 0.01 && b[3] === 12);
  assert.equal(a[7], 0);
  // riquadro: solo la nave dentro
  const only = await s.getJson(`/api/replay?bbox=8,44,9,45&t=${now}`);
  assert.deepEqual(only.rows.map(x => x[0]), [247111111]);
  // t assente = ultimo giro; t fuori dall'intervallo = nessun dato
  assert.equal((await s.getJson('/api/replay')).ok, true);
  assert.equal((await s.getJson('/api/replay?t=1000')).total, 0);
  assert.deepEqual((await s.getJson('/api/replay?t=1000')).rows, []);
  for (const bad of ['abc', '1.5', '-', '1e3x', 'Infinity']) assert.equal((await s.get(`/api/replay?t=${bad}`)).status, 400, bad);
  assert.equal((await s.get('/api/replay?t=abc')).headers['access-control-allow-origin'], '*');
  assert.equal((await s.get('/api/replays')).status, 404);
  assert.equal((await s.get('/api/replay/x')).status, 404);
  assert.deepEqual(JSON.parse((await s.get('/api/replays')).body.toString()), { error: 'non trovato' });
});

test('REPLAY_DIR che non si apre: ok false e un codice, la rotta risponde { replay: true, ok: false }, il server continua', async t => {
  const dir = tmpDir(t), file = path.join(dir, 'file');
  fs.writeFileSync(file, 'x');   // una cartella sotto un file: mkdir fallisce
  const s = await startServer({ REPLAY_DIR: path.join(file, 'sotto') });
  t.after(() => s.stop());
  const st = (await s.getJson('/api/status')).replay;
  assert.equal(st.ok, false);
  assert.equal(typeof st.error, 'string');
  assert.ok(!JSON.stringify(st).includes(dir));
  assert.deepEqual(await s.getJson('/api/replay'), { replay: true, ok: false });
  await send(s, posMsg(247111111, 44.4, 8.9));
  assert.equal((await s.getJson('/api/locations')).features.length, 1);
});

test('REPLAY_DIR senza ARCHIVE_FILE funziona (replay e archivio sono indipendenti)', async t => {
  const dir = tmpDir(t);
  const s = await startServer({ REPLAY_DIR: path.join(dir, 'replay'), REPLAY_STEP_MS: '400' });
  t.after(() => s.stop());
  await send(s, posMsg(247333333, 10, 10, 0));
  await waitFor(async () => (await s.getJson('/api/status')).replay?.chunks >= 1, 'un giro');
  assert.equal((await s.getJson('/api/status')).archive, null);
});

test('deploy/compose.yml ha REPLAY_DIR nel volume dei dati; render.yaml no (disco effimero: nessun replay)', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.match(read('deploy/compose.yml'), /^\s*REPLAY_DIR: \/data\/replay$/m);
  assert.doesNotMatch(read('render.yaml'), /REPLAY_DIR/);
});

test('REPLAY_MAX_CONCURRENT: oltre il tetto di richieste in corso 503 con Retry-After breve; poi la rotta risponde di nuovo', async t => {
  const dir = tmpDir(t);
  const s = await startServer({ REPLAY_DIR: dir, REPLAY_STEP_MS: '400', REPLAY_MAX_CONCURRENT: '1' });
  t.after(() => s.stop());
  await send(s, posMsg(247111111, 44.4, 8.9, 0));
  await waitFor(async () => (await s.getJson('/api/status')).replay?.chunks >= 2, 'due giri scritti');
  const to = (await s.getJson('/api/replay')).to;
  const all = await Promise.all(Array.from({ length: 60 }, (_, i) => s.get(`/api/replay?bbox=-180,-90,180,90&t=${to - (i % 2) * 400}`)));
  const busy = all.filter(r => r.status === 503), okk = all.filter(r => r.status === 200);
  assert.ok(okk.length >= 1, 'almeno una risposta normale');
  assert.ok(busy.length >= 1, 'almeno una richiesta oltre il tetto');
  assert.equal(busy.length + okk.length, 60);
  for (const r of busy) {
    assert.equal(r.headers['retry-after'], '2');
    assert.equal(r.headers['access-control-allow-origin'], '*');
    assert.deepEqual(JSON.parse(r.body.toString()), { error: 'troppe richieste, riprova' });
  }
  assert.equal((await s.get('/api/replay')).status, 200, 'finite le altre, la rotta risponde');
});

test('REPLAY_MAX_CONCURRENT è documentata in AGENTS.md e deploy/README.md', () => {
  for (const f of ['AGENTS.md', 'deploy/README.md']) assert.match(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), /REPLAY_MAX_CONCURRENT/, f);
});

test('la rotta /api/replay ha il .catch di /api/track: un errore non esce mai dal server', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const line = src.split('\n').findIndex(l => l.includes("url === '/api/replay'"));
  assert.ok(line > 0);
  assert.match(src.split('\n').slice(line, line + 6).join('\n'), /sendReplay\(req, res, query\)\.catch\(err =>/);
  assert.ok(!/void sendReplay\(req, res, query\);/.test(src));
});
