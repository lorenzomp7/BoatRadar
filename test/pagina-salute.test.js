// Gruppo 5, lotto A, punto 34: riquadro «Stato del server» nella legenda (boatradar.html senza browser, test/pagina-helpers.js).
// /api/status solo con il riquadro aperto e la scheda visibile, subito e ogni 60 s; testo, grafico e avvisi dalla voce health.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until, sleep } = require('./pagina-helpers');
const AL = require('../public/ais-logic');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const T0 = Date.UTC(2026, 11, 1, 12, 0), SHIP = 247123450;
const SCALE = 200;   // 60 s della pagina = 0,3 s veri
const HEALTH = { lastMin: 4120, thisMin: 900, avg60: 4300, avg24h: 3950, minutes: Array.from({ length: 60 }, (_, i) => 3900 + (i % 7) * 100),
  hours: Array(24).fill(0), unique24h: 28400, unique24hPartial: false, availability24h: 0.996, reconnects1h: 0, rejectRate1h: 0.004,
  alerts: [{ code: 'silent', since: T0, text: 'Nessun messaggio da <b>aisstream</b> da 3 min' }] };
HEALTH.minutes[59] = 4120;
function routes({ health = HEALTH } = {}) {
  return (url, now) => {
    if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
    if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 1, serverTime: now(), ...(health && { health }) }) };
    if (url.startsWith('/api/locations?')) {
      return { body: () => AL.encodeLocations({ filter: '', total: 1, features: [{ type: 'Feature', mmsi: SHIP,
        geometry: { type: 'Point', coordinates: [11, 44] }, properties: { mmsi: SHIP, name: 'NAVE', timestampExternal: now() - 1000, sog: 8, cog: 90 } }] },
      { time: now(), boot: 'b1', status: { hasKey: true, connected: true, vessels: 1 } }) };
    }
  };
}
const statusReqs = page => page.requests.filter(r => r.url === '/api/status').length;
const setOpen = (page, on) => { page.el('health-box').open = on; page.fireEl('health-box', 'toggle'); };

test('salute: riquadro chiuso → nessuna /status in 3 giri; aperto → una subito e una dopo 60 s; chiuso → più nessuna', async () => {
  const page = startPage({ routes: routes(), manualTime: T0, raf: false, timeScale: SCALE });
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  const base = statusReqs(page);
  for (let i = 0; i < 3; i++) await page.tick();
  await sleep(700);   // più di 120 s della pagina
  assert.equal(statusReqs(page), base, 'chiuso: nessuna /status (gli elementi finti nascono open: conta lo stato della pagina)');
  setOpen(page, true);
  assert.equal(statusReqs(page), base + 1, 'aperto: una subito');
  await until(() => /4\.120 messaggi al minuto/.test(page.el('health-body').innerHTML), 'testo del riquadro');
  await sleep(100);
  assert.equal(statusReqs(page), base + 1, 'prima di 60 s nessun\'altra');
  await until(() => statusReqs(page) === base + 2, 'una dopo 60 s', 2000);
  setOpen(page, false);
  await sleep(700);
  assert.equal(statusReqs(page), base + 2, 'chiuso: niente');
});

test('salute: scheda nascosta → nessuna /status; di nuovo visibile → una subito', async () => {
  const page = startPage({ routes: routes(), manualTime: T0, raf: false, timeScale: SCALE });
  await until(() => page.markers().has(SHIP), 'primo giro');
  setOpen(page, true);
  await until(() => /messaggi al minuto/.test(page.el('health-body').innerHTML), 'testo');
  const n = statusReqs(page);
  page.setHidden(true);
  await sleep(700);
  assert.equal(statusReqs(page), n, 'nascosta: nessuna');
  page.setHidden(false);
  await until(() => statusReqs(page) >= n + 1, 'visibile: una');
});

test('salute: testo, grafico con role="img" e aria-label, avvisi come testo (esc)', async () => {
  const page = startPage({ routes: routes(), manualTime: T0, raf: false, timeScale: SCALE });
  await until(() => page.markers().has(SHIP), 'primo giro');
  setOpen(page, true);
  await until(() => /messaggi al minuto/.test(page.el('health-body').innerHTML), 'testo');
  const html = page.el('health-body').innerHTML;
  assert.match(html, /4\.120 messaggi al minuto \(media dell&#39;ultima ora 4\.300, delle 24 h 3\.950\) · 28\.400 navi nelle ultime 24 h · connessione 99,6 % nelle 24 h · 0,4 % delle posizioni scartate nell&#39;ultima ora/);
  assert.match(html, /<svg[^>]*role="img"[^>]*aria-label="Messaggi al minuto nell&#39;ultima ora: da 3\.900 a 4\.500, ultimo 4\.120"/);
  assert.match(html, /<path class="hline" d="M0,/);
  assert.match(html, /<path class="havg" d="M0,[\d.]+H240"/);
  assert.match(html, /Nessun messaggio da &lt;b&gt;aisstream&lt;\/b&gt; da 3 min/, 'testo del server sempre con esc()');
  assert.doesNotMatch(html, /<b>/);
});

test('salute: server senza health → «Il server non dà questi dati.»; server irraggiungibile → detto', async () => {
  const page = startPage({ routes: routes({ health: null }), manualTime: T0, raf: false, timeScale: SCALE });
  await until(() => page.markers().has(SHIP), 'primo giro');
  setOpen(page, true);
  await until(() => /Il server non dà questi dati\./.test(page.el('health-body').innerHTML), 'testo fisso');
  assert.doesNotMatch(page.el('health-body').innerHTML, /<svg/);
  const down = startPage({ routes: (url, now) => (url === '/api/status' ? { fail: true } : routes()(url, now)), manualTime: T0, raf: false, timeScale: SCALE });
  await until(() => down.markers().has(SHIP), 'primo giro');
  setOpen(down, true);
  await until(() => /Server non raggiungibile/.test(down.el('health-body').innerHTML), 'server non raggiungibile');
});
