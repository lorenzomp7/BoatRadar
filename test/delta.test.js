// Lotto C, fase C2 (punti 21 e 66): funzioni pure di delta.js per gli aggiornamenti incrementali di /api/locations
// (since=): riquadro esterno, scelta delle navi cambiate e di quelle da togliere, registro delle posizioni tolte dalla
// pulizia. Il server è in test/delta-server.test.js, la pagina in test/pagina-delta.test.js. Esegui con: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { outerBox, deltaSelect, RemovedLog, inBox } = require('../delta');

const ROOT = path.join(__dirname, '..');
const NOW = 1_800_000_000_000, SINCE = NOW - 15000;

test('outerBox: 10 % per lato, almeno 0,1°; antimeridiano; mondo e poli', () => {
  assert.deepEqual(outerBox([10, 40, 20, 50]), [9, 39, 21, 51]);
  assert.deepEqual(outerBox([10, 40, 10.2, 40.2]).map(x => Math.round(x * 1e6) / 1e6), [9.9, 39.9, 10.3, 40.3], 'minimo 0,1°');
  assert.deepEqual(outerBox([170, -10, -170, 10]), [168, -12, -168, 12], 'attraversa l\'antimeridiano: larghezza 20°');
  const o = outerBox([175, 0, 179.95, 1]).map(x => Math.round(x * 1e6) / 1e6);
  assert.deepEqual(o, [174.505, -0.1, -179.555, 1.1], 'il bordo est passa oltre 180: diventa un riquadro che attraversa');
  assert.deepEqual(outerBox([-180, -90, 180, 90]), [-180, -90, 180, 90]);
  assert.deepEqual(outerBox([-179, 80, 179, 89.95]), [-180, 79.005, 180, 90], 'quasi tutto il giro: tutto, latitudini entro ±90');
  assert.equal(outerBox(null), null, 'nessun riquadro = tutto');
  assert.deepEqual(outerBox([10, 40, 20, 50], { frac: 0.5, minDeg: 0 }), [5, 35, 25, 55]);
});

test('inBox: come server.js, con l\'antimeridiano', () => {
  assert.equal(inBox([10, 40, 20, 50], { lat: 45, lon: 15 }), true);
  assert.equal(inBox([10, 40, 20, 50], { lat: 45, lon: 25 }), false);
  assert.equal(inBox([170, -10, -170, 10], { lat: 0, lon: 179 }), true);
  assert.equal(inBox([170, -10, -170, 10], { lat: 0, lon: -175 }), true);
  assert.equal(inBox([170, -10, -170, 10], { lat: 0, lon: 0 }), false);
  assert.equal(inBox(null, { lat: 0, lon: 0 }), true);
});

const P = (lat, lon, ts, extra = {}) => ({ lat, lon, ts, ...extra });
const BOX = [10, 40, 20, 50], OUTER = outerBox(BOX);
const opts = extra => ({ box: BOX, outer: OUTER, since: SINCE, now: NOW, limit: 100, endOf: p => p.ts + 1800000, ...extra });
const ids = list => list.map(x => (Array.isArray(x) ? x[0] : x)).sort((a, b) => a - b);

test('deltaSelect: righe = cambiate dentro il riquadro; ferme non mandate; total = navi nel riquadro che passano', () => {
  const entries = new Map([
    [1, P(45, 15, NOW - 1000)],      // cambiata, dentro
    [2, P(45, 16, NOW - 60000)],     // ferma da prima di since, dentro
    [3, P(45, 25, NOW - 1000)],      // cambiata, fuori anche dal riquadro esterno
    [4, P(45, 20.5, NOW - 1000)],    // cambiata, fuori dal riquadro ma nel riquadro esterno: uscita
    [5, P(45, 17, SINCE)],           // cambiata esattamente a since: si rimanda
  ]);
  const r = deltaSelect(entries, opts());
  assert.deepEqual(ids(r.rows), [1, 5]);
  assert.equal(r.rows[0][1], entries.get(1), 'righe [mmsi, posizione]');
  assert.deepEqual(ids(r.removed), [4]);
  assert.equal(r.total, 3);
  assert.equal(r.sampled, false);
});

test('deltaSelect: cambiata = posizione o dati statici dopo since (changedAt)', () => {
  const entries = new Map([[1, P(45, 15, NOW - 60000)], [2, P(45, 16, NOW - 60000)]]);
  const staticTs = new Map([[2, NOW - 2000]]);
  const r = deltaSelect(entries, opts({ changedAt: (m, p) => Math.max(p.ts, staticTs.get(m) || 0) }));
  assert.deepEqual(ids(r.rows), [2]);
});

test('deltaSelect: filtro che non passa più → removed; mai uno stesso MMSI in righe e removed', () => {
  const entries = new Map([[1, P(45, 15, NOW - 1000, { ok: true })], [2, P(45, 16, NOW - 1000, { ok: false })],
    [3, P(45, 17, NOW - 60000, { ok: false })]]);
  const r = deltaSelect(entries, opts({ passes: (m, p) => p.ok }));
  assert.deepEqual(ids(r.rows), [1]);
  assert.deepEqual(ids(r.removed), [2], 'la 3 non è cambiata: la pagina non l\'ha mai avuta con questo filtro');
  assert.equal(r.total, 1);
  for (const id of ids(r.rows)) assert.equal(ids(r.removed).includes(id), false);
});

test('deltaSelect: scadenza (o seen) fra since e now → removed; scaduta prima di since no', () => {
  const end = new Map([[1, NOW - 5000], [2, SINCE - 1000], [3, NOW + 5000], [4, SINCE]]);
  const entries = new Map([...end.keys()].map(m => [m, P(45, 15 + m / 10, NOW - 600000)]));
  const r = deltaSelect(entries, opts({ endOf: (p, m) => end.get(m) }));
  assert.deepEqual(ids(r.removed), [1, 4]);
  assert.deepEqual(r.rows, []);
  assert.equal(r.total, 1, 'resta solo la 3');
});

test('deltaSelect: oltre limit (campione) → sampled, nessun delta', () => {
  const entries = new Map(Array.from({ length: 5 }, (_, i) => [i + 1, P(45, 15, NOW - 1000)]));
  const r = deltaSelect(entries, opts({ limit: 4 }));
  assert.equal(r.sampled, true);
  assert.equal(r.total, 5, 'il conteggio si ferma oltre limit');
  assert.deepEqual(r.rows, []);
  assert.deepEqual(r.removed, []);
});

test('deltaSelect: antimeridiano e mondo intero', () => {
  const box = [170, -10, -170, 10];
  const entries = new Map([[1, P(0, 179, NOW - 1)], [2, P(0, -175, NOW - 1)], [3, P(0, -169, NOW - 1)], [4, P(0, 0, NOW - 1)]]);
  const r = deltaSelect(entries, opts({ box, outer: outerBox(box) }));
  assert.deepEqual(ids(r.rows), [1, 2]);
  assert.deepEqual(ids(r.removed), [3], 'appena oltre il bordo est, nel riquadro esterno');
  const w = deltaSelect(entries, opts({ box: null, outer: null }));
  assert.deepEqual(ids(w.rows), [1, 2, 3, 4]);
});

test('RemovedLog: since(t, box) dà le navi tolte da t in poi nel riquadro; prune; la più recente vince', () => {
  const log = new RemovedLog();
  log.add(1, NOW - 1000, 45, 15);
  log.add(2, NOW - 20000, 45, 15);   // prima di since
  log.add(3, NOW - 1000, 45, 25);    // fuori dal riquadro
  log.add(4, SINCE, 45, 15);         // esattamente a since
  assert.deepEqual(log.since(SINCE, BOX).sort(), [1, 4]);
  assert.deepEqual(log.since(SINCE, null).sort(), [1, 3, 4]);
  assert.equal(log.size, 4);
  log.add(2, NOW - 10, 45, 15);
  assert.deepEqual(log.since(SINCE, BOX).sort(), [1, 2, 4], 'nuova rimozione della stessa nave');
  log.prune(NOW - 500);
  assert.equal(log.size, 1);
  assert.deepEqual(log.since(0, null), [2]);
});

test('delta.js è nell\'immagine Docker, nei paths dei workflow, nel buildFilter di Render e controllato da node --check', () => {
  const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const copied = read('Dockerfile').split('\n').filter(l => /^\s*COPY\s/i.test(l)).flatMap(l => l.trim().split(/\s+/).slice(1, -1));
  assert.ok(copied.includes('delta.js'), 'Dockerfile COPY');
  const paths = f => [...read(f).matchAll(/^\s*paths:\s*\[([^\]]*)\]/gm)].map(m => m[1].split(',').map(s => s.trim()));
  for (const f of ['.github/workflows/deploy-backend.yml', '.github/workflows/browser.yml', 'render.yaml']) {
    const all = paths(f);
    assert.ok(all.length > 0, `${f}: paths`);
    for (const list of all) assert.ok(list.includes('delta.js'), `${f}: delta.js in paths`);
  }
  assert.equal(paths('.github/workflows/browser.yml').length, 2, 'browser.yml: pull_request e push');
  assert.match(read('.github/workflows/test.yml'), /node --check delta\.js/);
  assert.match(read('test/api-pagina.test.js'), /'delta\.js'/);
});
