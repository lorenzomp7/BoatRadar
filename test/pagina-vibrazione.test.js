// Gruppo 5, lotto B, punto 82: vibrazione e animazioni leggere nella pagina (boatradar.html) senza browser
// (test/pagina-helpers.js). haptic(touch): navigator.vibrate(10) solo per una scelta fatta col dito (tocco sulla mappa, riga
// del popup o dell'elenco) e senza prefers-reduced-motion; pulseMarker(m): raggio della selezionata 8 → 11 → 8 in 240 ms con
// requestAnimationFrame, poi lo stile di markerStyle; niente con prefers-reduced-motion (anche cambiato a pagina aperta)
// o senza requestAnimationFrame. Le dissolvenze CSS (avviso, toast, popup su telefono) solo con
// prefers-reduced-motion: no-preference. Nel browser la vibrazione non si prova (agent-browser non la registra).
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const A = 247300001, T0 = Date.UTC(2026, 11, 1, 10, 0, 0), RM = '(prefers-reduced-motion: reduce)';
const routes = (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 1, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 1, features: [{ type: 'Feature', mmsi: A,
    geometry: { type: 'Point', coordinates: [11, 44] }, properties: { mmsi: A, name: 'ALFA', shipType: 70, sog: 0, timestampExternal: now() - 1000 } }] }) };
};
async function ready(opts = {}) {
  const vib = [];
  const page = startPage({ routes, manualTime: T0, zoom: 12, nav: { vibrate: ms => { vib.push(ms); return true; } }, ...opts });
  await until(() => page.markers().size === 1, 'nave');
  return { page, vib };
}
// tocco o clic sul punto della nave (500, 400 nella mappa finta)
const tap = (page, pointerType) => page.map.fire('click', { originalEvent: { clientX: 500, clientY: 400, pointerType } });
const radius = page => page.get(`markers.get(${A}).marker.options.radius`);

test('tocco col dito su una nave → vibrate(10) una volta; col mouse → nessuna', async () => {
  const { page, vib } = await ready();
  tap(page, 'mouse');
  assert.equal(page.get('selected'), A);
  assert.deepEqual(vib, []);
  page.get('closePanel()');
  tap(page, 'touch');
  assert.equal(page.get('selected'), A);
  assert.deepEqual(vib, [10]);
});

test('revisione 6: su uno schermo touch il raggio del dito vale anche senza dito, la vibrazione solo con pointerType touch', async () => {
  const { page, vib } = await ready({ media: { '(pointer: coarse)': true } });
  page.map.fire('click', { containerPoint: { x: 500, y: 400 } });   // clic senza evento del puntatore (tastiera, script)
  assert.equal(page.get('selected'), A);
  page.get('closePanel()');
  tap(page, 'pen');
  assert.equal(page.get('selected'), A);
  page.get('closePanel()');
  page.fireEl('list', 'click', { pointerType: 'mouse', target: { closest: () => ({ dataset: { mmsi: String(A) } }) } });
  assert.equal(page.get('selected'), A);
  assert.deepEqual(vib, [], 'nessuna vibrazione senza un dito');
  page.get('closePanel()');
  tap(page, 'touch');
  assert.deepEqual(vib, [10]);
});

test('riga dell\'elenco toccata col dito → vibrate(10)', async () => {
  const { page, vib } = await ready();
  page.fireEl('list', 'click', { pointerType: 'touch', target: { closest: () => ({ dataset: { mmsi: String(A) } }) } });
  assert.equal(page.get('selected'), A);
  assert.deepEqual(vib, [10]);
});

test('battito della selezionata: 8 → più grande → 8 con requestAnimationFrame, poi lo stile di markerStyle', async () => {
  const { page } = await ready();
  page.get(`select(${A})`);
  assert.equal(radius(page), 8);
  const seen = [];
  for (let i = 0; i < 6 && page.rafOnly(); i++) { page.advance(60); page.frame(); seen.push(radius(page)); }
  assert.ok(Math.max(...seen) > 10 && Math.max(...seen) <= 11, JSON.stringify(seen));
  page.advance(300); page.frame();
  assert.equal(radius(page), 8, 'finito: raggio della selezionata');
  assert.deepEqual(JSON.parse(page.get(`JSON.stringify(markers.get(${A}).marker.options)`)).selected, true);
});

test('prefers-reduced-motion: nessuna vibrazione e nessun fotogramma del battito; anche se cambia a pagina aperta', async () => {
  const { page, vib } = await ready({ media: { [RM]: true } });
  const before = page.get('pulse.stats.started');
  tap(page, 'touch');
  assert.deepEqual(vib, []);
  assert.equal(page.get('pulse.stats.started'), before, 'nessun battito');
  const live = await ready();
  live.page.setMedia(RM, true);
  tap(live.page, 'touch');
  assert.deepEqual(live.vib, []);
  assert.equal(live.page.get('pulse.stats.started'), 0);
});

test('senza navigator.vibrate e senza requestAnimationFrame nessun errore', async () => {
  const page = startPage({ routes, zoom: 12 });
  await until(() => page.markers().size === 1, 'nave');
  tap(page, 'touch');
  assert.equal(page.get('selected'), A);
  assert.equal(radius(page), 8);
});

test('CSS: dissolvenze di avviso, toast e popup su telefono solo con prefers-reduced-motion: no-preference', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'boatradar.html'), 'utf8').split('<style>')[1].split('</style>')[0];
  const block = css.match(/@media \(prefers-reduced-motion: no-preference\) \{[^@]*?\/\* punto 82[\s\S]*?\n  \}/);
  assert.ok(block, 'blocco del punto 82');
  assert.match(block[0], /#toast\b[^{]*\{[^}]*animation:br-fade 150ms/);
  assert.match(block[0], /#notice\b[^{]*\{[^}]*animation:br-fade 150ms/);
  assert.match(css, /@keyframes br-fade/);
});
