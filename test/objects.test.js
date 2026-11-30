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
