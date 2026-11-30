// Lotto A (media-4, punto 17): ObjectStore di objects.js (boe e fari, stazioni base, aerei SAR, radiofari di emergenza e
// messaggi di sicurezza, in memoria fuori da positions/vessels). Tetti per tipo, conservazione, testi deduplicati, scelta
// per riquadro (anche attraverso l'antimeridiano) e radiofari attivi. Server: test/oltre-server.test.js. Esegui con: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ObjectStore, OBJECT_BYTES } = require('../objects');

const ROOT = path.join(__dirname, '..');
const T = 1_800_000_000_000, MIN = 60000;
// inBox di server.js: bbox [w, s, e, n], con w > e attraverso l'antimeridiano
function inBox(box, p) {
  if (!box) return true;
  const [w, s, e, n] = box;
  if (p.lat < s || p.lat > n) return false;
  return w <= e ? p.lon >= w && p.lon <= e : p.lon >= w || p.lon <= e;
}

test('punto 17: tetti per tipo → escono i meno recenti (ordine dell\'ultimo messaggio) e evicted', () => {
  const s = new ObjectStore({ max: { aton: 3, base: 2 } });
  for (let i = 1; i <= 3; i++) s.update('aton', 992000000 + i, { lat: 45, lon: 12 + i / 100 }, T + i);
  s.update('aton', 992000001, { lat: 45, lon: 12.01 }, T + 10);   // di nuovo: torna in fondo
  s.update('aton', 992000004, { lat: 45, lon: 12.04 }, T + 11);
  const ids = s.select({ kinds: ['aton'], now: T + 20, inBox }).rows.map(o => o.mmsi);
  assert.deepEqual(ids.sort(), [992000001, 992000003, 992000004], 'uscita la 992000002, aggiornata meno di recente');
  assert.equal(s.stats().evicted, 1);
  s.update('base', 2470001, { lat: 44, lon: 9 }, T);
  s.update('base', 2470002, { lat: 44, lon: 9 }, T);
  s.update('base', 2470003, { lat: 44, lon: 9 }, T);
  assert.equal(s.stats().base, 2);
  assert.equal(s.stats().evicted, 2);
  assert.equal(s.stats().aton, 3, 'i tetti sono per tipo');
});

test('punto 17: update unisce i campi (il nome resta), kind sconosciuto o coordinate non valide ignorati', () => {
  const s = new ObjectStore();
  s.update('aton', 992471001, { lat: 45.4, lon: 12.3, name: 'BOA PROVA', sub: 24, virtual: false }, T);
  s.update('aton', 992471001, { lat: 45.41, lon: 12.31 }, T + MIN);
  const [o] = s.select({ kinds: ['aton'], now: T + MIN, inBox }).rows;
  assert.equal(o.name, 'BOA PROVA');
  assert.equal(o.lat, 45.41);
  assert.equal(o.ts, T + MIN);
  assert.equal(s.update('nave', 1, { lat: 1, lon: 1 }, T), false);
  s.update('base', 2470009, { lat: NaN, lon: 1 }, T);
  assert.equal(s.stats().base, 0);
});

test('punto 17: prune per tipo (AtoN 60 min, base 30 min, aerei 10 min, radiofari 30 min, testi 6 h)', () => {
  const s = new ObjectStore();
  s.update('aton', 992000001, { lat: 1, lon: 1 }, T);
  s.update('base', 2470001, { lat: 1, lon: 1 }, T);
  s.update('air', 111247001, { lat: 1, lon: 1 }, T);
  s.update('beacon', 970247001, { lat: 1, lon: 1, sub: 'sart', navStat: 14 }, T);
  s.text(2470001, 'NAV WARNING', T);
  s.prune(T + 11 * MIN);
  assert.deepEqual(s.stats(), { aton: 1, base: 1, air: 0, beacon: 1, texts: 1, evicted: 0 });
  s.prune(T + 31 * MIN);
  assert.deepEqual(s.stats(), { aton: 1, base: 0, air: 0, beacon: 0, texts: 1, evicted: 0 });
  s.prune(T + 61 * MIN);
  assert.equal(s.stats().aton, 0);
  s.prune(T + 6 * 60 * MIN + 1);
  assert.equal(s.stats().texts, 0);
  // gli scaduti non escono nelle risposte anche prima della pulizia
  s.update('air', 111247002, { lat: 1, lon: 1 }, T);
  assert.equal(s.select({ kinds: ['air'], now: T + 11 * MIN, inBox }).total, 0);
});

test('punto 17: testo uguale dallo stesso MMSI entro 10 min ignorato, dopo accettato; gravità; tetto dei mittenti', () => {
  const s = new ObjectStore({ textMax: 2 });
  assert.equal(s.text(970247002, 'SART TEST', T), 'test');
  assert.equal(s.text(970247002, 'SART TEST', T + 9 * MIN), null);
  assert.equal(s.text(970247002, 'SART TEST', T + 21 * MIN), 'test', 'dopo 10 dall\'ultimo accettato');
  assert.equal(s.text(970247002, 'SART ACTIVE', T + 22 * MIN), 'alarm', 'testo diverso subito');
  assert.equal(s.text(970247002, '  @@ ', T), null, 'vuoto');
  assert.equal(s.text(2470001, 'X'.repeat(300), T).length > 0, true);
  assert.equal(s.texts.get(2470001).text.length, 162, 'al più 162 caratteri');
  s.text(2470002, 'Y', T);
  assert.equal(s.stats().texts, 2, 'al più textMax mittenti');
});

test('punto 17: stato del radiofaro dal testo recente; alarms solo active/unknown, nel riquadro, i più recenti prima', () => {
  const s = new ObjectStore();
  assert.equal(s.update('beacon', 970247001, { lat: 45.425, lon: 12.35, sub: 'sart', navStat: 14, name: 'SART ACTIVE' }, T), true);
  s.text(970247002, 'SART TEST', T);
  assert.equal(s.update('beacon', 970247002, { lat: 44.4, lon: 8.9, sub: 'sart', navStat: 0 }, T + 1000), false, 'in prova: nessun allarme');
  s.update('beacon', 974000001, { lat: 45.42, lon: 12.36, sub: 'epirb', navStat: 0 }, T + 2000);
  const b2 = s.select({ kinds: ['beacon'], now: T + 3000, inBox }).rows.find(o => o.mmsi === 970247002);
  assert.equal(b2.state, 'test');
  assert.equal(b2.text, 'SART TEST');
  assert.equal(b2.textTs, T);
  const venezia = [12, 45, 13, 46];
  assert.deepEqual(s.alarms(venezia, T + 3000, inBox).map(o => [o.mmsi, o.state]), [[974000001, 'unknown'], [970247001, 'active']]);
  assert.deepEqual(s.alarms([8, 44, 9.5, 45], T + 3000, inBox), [], 'Genova: solo quello in prova');
  // il testo «SART ACTIVE» rende attivo un radiofaro già noto: cambia l'insieme degli allarmi
  assert.equal(s.text(970247002, 'SART ACTIVE', T + 4000), 'alarm');
  assert.equal(s.select({ kinds: ['beacon'], now: T + 4000, inBox }).rows.find(o => o.mmsi === 970247002).state, 'active');
  assert.equal(s.alarmsChanged, 1, 'contatore dei cambi di allarme dovuti ai testi');
  assert.equal(s.alarms(null, T + 31 * MIN + 5000, inBox).length, 0, 'scaduti dopo 30 min');
});

test('punto 17: select con bbox attraverso l\'antimeridiano, kinds, limit, ordine (più recenti, poi MMSI)', () => {
  const s = new ObjectStore();
  s.update('aton', 992000001, { lat: 10, lon: 179.9 }, T);
  s.update('aton', 992000002, { lat: 10, lon: -179.9 }, T + 1000);
  s.update('aton', 992000003, { lat: 10, lon: 0 }, T + 2000);
  s.update('base', 2470001, { lat: 10, lon: 179.95 }, T + 1000);
  s.update('air', 111000001, { lat: 10, lon: -179.95 }, T + 3000);
  const box = [179, 0, -179, 20];
  const all = s.select({ box, kinds: ['aton', 'base', 'air'], now: T + 4000, inBox });
  assert.equal(all.total, 4);
  assert.deepEqual(all.rows.map(o => o.mmsi), [111000001, 2470001, 992000002, 992000001]);
  assert.deepEqual(s.select({ box, kinds: ['aton'], now: T + 4000, inBox }).rows.map(o => o.mmsi), [992000002, 992000001]);
  const lim = s.select({ box, kinds: ['aton', 'base', 'air'], limit: 2, now: T + 4000, inBox });
  assert.equal(lim.total, 4);
  assert.equal(lim.rows.length, 2);
  assert.deepEqual(s.select({ box, kinds: [], now: T + 4000, inBox }), { total: 0, rows: [] });
  assert.deepEqual(s.select({ box, kinds: ['zzz'], now: T + 4000, inBox }), { total: 0, rows: [] });
});

test('punto 17: OBJECT_BYTES stima la memoria di un oggetto (decisione 3: 250-300 B)', () => {
  assert.ok(OBJECT_BYTES >= 200 && OBJECT_BYTES <= 400);
});

test('objects.js è nell\'immagine Docker, nei paths dei workflow, nel buildFilter di Render e controllato da node --check', () => {
  const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const copied = read('Dockerfile').split('\n').filter(l => /^\s*COPY\s/i.test(l)).flatMap(l => l.trim().split(/\s+/).slice(1, -1));
  assert.ok(copied.includes('objects.js'), 'Dockerfile COPY');
  const paths = f => [...read(f).matchAll(/^\s*paths:\s*\[([^\]]*)\]/gm)].map(m => m[1].split(',').map(x => x.trim()));
  for (const f of ['.github/workflows/deploy-backend.yml', '.github/workflows/browser.yml', 'render.yaml']) {
    const all = paths(f);
    assert.ok(all.length > 0, `${f}: paths`);
    for (const list of all) assert.ok(list.includes('objects.js'), `${f}: objects.js in paths`);
  }
  assert.match(read('.github/workflows/test.yml'), /node --check objects\.js/);
  assert.match(read('test/api-pagina.test.js'), /'objects\.js'/);
});

// --- Punto 19: CoverageGrid ------------------------------------------------------------------------------------------------
const { CoverageGrid } = require('../objects');
const H = 3600e3;
const H0 = Math.floor(T / H) * H;   // inizio di un'ora

test('punto 19: tre messaggi nella stessa cella → n 3; h = ultima ora completa, null nella prima ora dopo l\'avvio', () => {
  const g = new CoverageGrid();
  g.add(45.43, 12.33, H0 + 1000); g.add(45.44, 12.34, H0 + 2000); g.add(45.45, 12.30, H0 + 3000);
  g.add(44.4, 8.9, H0 + 4000);
  assert.deepEqual(g.sum([12, 45, 13, 46], H0 + 5000, inBox), { h: null, n: 3 });
  assert.equal(g.stats().cells, 2);
  // ora dopo: h = quella appena finita, ma la prima ora era incompleta (avvio a metà): h ancora null
  assert.deepEqual(g.sum([12, 45, 13, 46], H0 + H + 1, inBox), { h: null, n: 3 });
  g.add(45.43, 12.33, H0 + H + 10);
  // due ore dopo l'avvio l'ora H0 + 1 è completa
  assert.deepEqual(g.sum([12, 45, 13, 46], H0 + 2 * H + 1, inBox), { h: 1, n: 4 });
  const c = g.cells([12, 45, 13, 46], 0.25, H0 + 2 * H + 1, 100, inBox);
  assert.equal(c.step, 0.25);
  assert.deepEqual(c.rows, [[12.25, 45.25, 4, 1]]);
});

test('punto 19: dopo 24 h senza messaggi la cella torna a zero e lo slot si libera', () => {
  const g = new CoverageGrid();
  g.add(45.43, 12.33, H0);
  g.prune(H0 + 23 * H);
  assert.equal(g.stats().cells, 1);
  assert.equal(g.sum(null, H0 + 23 * H, inBox).n, 1);
  g.prune(H0 + 24 * H);
  assert.equal(g.stats().cells, 0);
  assert.equal(g.sum(null, H0 + 24 * H, inBox).n, 0);
  g.add(44.4, 8.9, H0 + 24 * H);
  assert.equal(g.stats().cells, 1, 'slot riusato');
});

test('punto 19: contatori saturanti a 65.535; tetto di celle → dropped', () => {
  const g = new CoverageGrid({ maxCells: 2 });
  for (let i = 0; i < 70000; i++) g.add(45.43, 12.33, H0);
  assert.equal(g.sum(null, H0, inBox).n, 65535);
  g.add(44.4, 8.9, H0);
  g.add(40, 10, H0);
  assert.equal(g.stats().cells, 2);
  assert.equal(g.stats().dropped, 1);
  assert.ok(g.stats().bytes > 0);
  for (const bad of [[NaN, 1], [100, 1]]) g.add(...bad, H0);
  assert.equal(g.stats().dropped, 1, 'coordinate non valide ignorate');
});

test('punto 19: cells con bbox attraverso l\'antimeridiano (179,9 e −179,9 contate, 0 fuori), passi 1 e 4, passo più grosso oltre limit', () => {
  const g = new CoverageGrid();
  g.add(10.1, 179.9, H0); g.add(10.1, -179.9, H0); g.add(10.1, -179.9, H0); g.add(10.1, 0, H0);
  const box = [179, 0, -179, 20];
  const c = g.cells(box, 0.25, H0, 100, inBox);
  assert.deepEqual(c.rows.map(r => r.slice(0, 3)).sort((a, b) => a[0] - b[0]), [[-180, 10, 2], [179.75, 10, 1]]);
  assert.deepEqual(g.sum(box, H0, inBox), { h: null, n: 3 });
  assert.deepEqual(g.cells(box, 1, H0, 100, inBox).rows.map(r => r.slice(0, 3)).sort((a, b) => a[0] - b[0]), [[-180, 10, 2], [179, 10, 1]]);
  assert.deepEqual(g.cells(null, 4, H0, 100, inBox).rows.map(r => r.slice(0, 3)).sort((a, b) => a[0] - b[0]), [[-180, 10, 2], [0, 10, 1], [176, 10, 1]], 'passo 4 dall\'angolo -90, -180: righe 6-10, 10-14…');
  // tre celle da 0,25° in tre celle da 1° diverse ma nella stessa da 4°: con limit 2 il passo diventa 4
  const h = new CoverageGrid();
  h.add(44.1, 12.1, H0); h.add(45.1, 13.1, H0); h.add(45.9, 14.1, H0);
  assert.equal(h.cells(null, 0.25, H0, 2, inBox).step, 4);
  assert.equal(h.cells(null, 0.25, H0, 3, inBox).step, 0.25);
  assert.equal(h.cells(null, 0.25, H0, 2, inBox).rows.length, 1);
});

// --- Revisione del lotto A (media-4) ----------------------------------------------------------------------------------------
const { UptimeLog, alignBox } = require('../objects');

test('revisione 1: un testo ripetuto (doppione) tiene vivo lo stato: MOB TEST ogni 3 min resta «test», nessun falso allarme', () => {
  const s = new ObjectStore();
  const MOB = 972247001;
  assert.equal(s.update('beacon', MOB, { lat: 44, lon: 9, sub: 'mob', navStat: 0 }, T), true, 'senza testo: stato non dichiarato');
  for (let m = 0; m <= 12; m += 3) s.text(MOB, 'MOB TEST', T + m * MIN);
  assert.equal(s.text(MOB, 'MOB TEST', T + 3 * MIN), null, 'il doppione resta ignorato nel valore restituito');
  // posizione al minuto 11: ultimo «MOB TEST» ricevuto al minuto 9 → in prova, nessun cambio di allarme
  const s2 = new ObjectStore();
  s2.update('beacon', MOB, { lat: 44, lon: 9, sub: 'mob', navStat: 0 }, T);
  for (const m of [0, 3, 6, 9]) s2.text(MOB, 'MOB TEST', T + m * MIN);
  assert.equal(s2.update('beacon', MOB, { lat: 44.001, lon: 9 }, T + 11 * MIN), false, 'in prova: niente allarme (era: true)');
  assert.equal(s2.update('beacon', MOB, { lat: 44.002, lon: 9 }, T + 11.5 * MIN), false);
  const o = s2.select({ kinds: ['beacon'], now: T + 11.5 * MIN, inBox }).rows[0];
  assert.equal(o.state, 'test');
  assert.equal(o.textTs, T + 9 * MIN, 'ora dell\'ultima ricezione del testo');
  assert.deepEqual(s2.alarms(null, T + 11.5 * MIN, inBox), []);
  // «SART ACTIVE» ripetuto resta attivo (non diventa «stato non dichiarato» dopo 10 min dal primo)
  const s3 = new ObjectStore(), SART = 970247009;
  s3.update('beacon', SART, { lat: 44, lon: 9, sub: 'sart', navStat: 0 }, T);
  for (const m of [0, 4, 8, 12]) s3.text(SART, 'SART ACTIVE', T + m * MIN);
  s3.update('beacon', SART, { lat: 44, lon: 9 }, T + 13 * MIN);
  assert.equal(s3.alarms(null, T + 13 * MIN, inBox)[0].state, 'active');
  // la pulizia conta dall'ultima ricezione: un testo ripetuto non scade 6 h dopo il primo
  s3.prune(T + 6 * 60 * MIN + 5 * MIN);
  assert.equal(s3.stats().texts, 1);
});

test('revisione 3 e 5: passo scelto subito dal numero di celle (niente 200.000 righe a 0,25°); bbox allineato al passo', () => {
  const g = new CoverageGrid();
  for (let i = 0; i < 50; i++) g.add(-60 + i * 2.1, -170 + i * 6.7, H0);
  let calls = 0;
  const each = g.each.bind(g);
  g.each = (box, fn) => each(box, (...a) => { calls++; fn(...a); });
  const c = g.cells(null, 0.25, H0, 10, inBox);
  assert.equal(calls, 0, 'nessuna cella scorsa al passo 0,25');
  assert.equal(c.step, 4);
  assert.ok(c.rows.length <= 10);
  assert.equal(g.cells(null, 0.25, H0, 50, inBox).step, 0.25, '50 celle in tutto: il passo chiesto basta');
  // riquadro di 40° × 40° a 0,25° (25.600 celle possibili) ma solo 50 celle in memoria: il passo chiesto
  assert.equal(g.cells([0, 0, 40, 40], 0.25, H0, 4000, inBox).step, 0.25, 'le celle in memoria (50) sono meno di limit');
  // allineamento: [lon, lat] dall'angolo -180, -90; passo 4 → multipli di 4 per la longitudine, 2 + 4k per la latitudine
  assert.deepEqual(alignBox([8, 44, 13, 46], 4), [8, 42, 16, 46]);
  assert.deepEqual(alignBox([8.3, 44.2, 12.9, 45.7], 1), [8, 44, 13, 46]);
  assert.deepEqual(alignBox([179, 0, -179, 20], 4), [176, -2, -176, 22]);
  assert.deepEqual(alignBox([-181, -95, 190, 99], 4), [-180, -90, 180, 90]);
  assert.equal(alignBox(null, 4), null);
  assert.deepEqual(alignBox([8.3, 44.2, 12.9, 45.7], 0.25), [8.3, 44.2, 12.9, 45.7], 'a 0,25 il riquadro resta');
  // con il riquadro allineato la cella da 4° conta tutta: la cella a 177 dentro quella di 176-180
  const h = new CoverageGrid();
  h.add(10.1, 177, H0); h.add(10.1, 179.9, H0);
  assert.deepEqual(h.cells([179, 0, -179, 20], 4, H0, 100, inBox).rows.map(r => r.slice(0, 3)), [[176, 10, 2]]);
});

test('revisione 5: aggregato a 1° e 4° ricalcolato al più ogni aggMs (60 s), poi filtrato per riquadro', () => {
  const g = new CoverageGrid({ aggMs: 60000 });
  g.add(45.43, 12.33, H0);
  assert.deepEqual(g.cells(null, 1, H0, 100, inBox).rows, [[12, 45, 1, 0]]);
  g.add(45.43, 12.33, H0 + 1000);
  assert.deepEqual(g.cells(null, 1, H0 + 2000, 100, inBox).rows, [[12, 45, 1, 0]], 'entro un minuto: lo stesso aggregato');
  assert.deepEqual(g.cells(null, 1, H0 + 61000, 100, inBox).rows, [[12, 45, 2, 0]], 'dopo un minuto: ricalcolato');
  assert.deepEqual(g.cells([0, 0, 10, 10], 1, H0 + 61000, 100, inBox).rows, [], 'filtrato per riquadro');
  assert.deepEqual(g.cells([12, 45, 13, 46], 4, H0 + 61000, 100, inBox).rows, [[12, 42, 2, 0]]);
  // ora nuova: l'aggregato dell'ora che non c'è più si rifà subito (h dell'ultima ora completa)
  g.add(45.43, 12.33, H0 + H + 10);
  g.add(45.43, 12.33, H0 + 2 * H + 10);
  assert.deepEqual(g.cells(null, 1, H0 + 2 * H + 20, 100, inBox).rows, [[12, 45, 4, 1]]);
});

test('revisione 6: la pulizia scorre le celle solo quando l\'ora è cambiata', () => {
  const g = new CoverageGrid();
  g.add(45.43, 12.33, H0);
  g.prune(H0 + 1000);
  const runs = g.pruneRuns;
  for (let i = 2; i < 60; i++) g.prune(H0 + i * MIN);
  assert.equal(g.pruneRuns, runs, 'stessa ora: nessuna scansione');
  g.prune(H0 + H + 1);
  assert.equal(g.pruneRuns, runs + 1);
  g.prune(H0 + 24 * H + 1);
  assert.equal(g.stats().cells, 0, 'la cella a zero da 24 h si libera ancora');
  assert.equal(g.pruneRuns, runs + 2);
});

test('revisione 10: bytes conta anche gli array ids e free (8 byte per voce)', () => {
  const g = new CoverageGrid();
  for (let i = 0; i < 100; i++) g.add(-60 + i * 0.25, 10, H0);
  const before = g.stats().bytes;
  assert.equal(before, g.counts.length * 2 + g.tot.length * 4 + 100 * 40 + 100 * 8);
  g.prune(H0 + 24 * H + 1);
  assert.equal(g.stats().bytes, g.counts.length * 2 + g.tot.length * 4 + 100 * 8 + 100 * 8, 'slot liberi: ids resta, free cresce');
});

test('revisione 8: UptimeLog dice se aisstream era collegato per tutta l\'ultima ora completa (al più 5 min di buco)', () => {
  const u = new UptimeLog();
  assert.equal(u.lastHourOk(H0 + 30 * MIN), false, 'mai collegato');
  u.up(H0 - 2 * H);
  assert.equal(u.lastHourOk(H0 + 30 * MIN), true, 'collegato da due ore');
  u.down(H0 + 10 * MIN); u.up(H0 + 20 * MIN);   // 10 min staccato nell'ora H0
  assert.equal(u.msIn(Math.floor(H0 / H), H0 + H + 1), H - 10 * MIN);
  assert.equal(u.lastHourOk(H0 + H + 1), false, '10 min di buco nell\'ultima ora completa');
  assert.equal(u.lastHourOk(H0 + 2 * H + 1), true, 'l\'ora dopo è intera');
  u.down(H0 + 2 * H + 10 * MIN); u.up(H0 + 2 * H + 14 * MIN);   // 4 min: tollerati
  assert.equal(u.lastHourOk(H0 + 3 * H + 1), true);
  u.down(H0 + 3 * H + 30 * MIN);   // staccato da mezz'ora, l'ora in corso non conta ancora
  assert.equal(u.lastHourOk(H0 + 3 * H + 50 * MIN), true);
  assert.equal(u.lastHourOk(H0 + 4 * H + 1), false);
  u.down(H0 + 5 * H);   // già staccato: niente
  // span di più giorni: le ore oltre le 26 si dimenticano
  const v = new UptimeLog();
  v.up(H0); v.down(H0 + 72 * H);
  assert.ok(v.hours.size <= 27);
  assert.equal(v.lastHourOk(H0 + 72 * H), true);
});
