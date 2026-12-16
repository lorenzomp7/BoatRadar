// Voce 102: sezione «Viaggi e storico» (#history) della scheda nave in boatradar.html, senza browser (test/pagina-helpers.js).
// Dati da /api/nave/<mmsi>/storia e /viaggi del server principale; con archive:false (Render) o un errore, i testi di ripiego.
// Nel browser vero: history_check di tools/smoke-browser.sh.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const MAIN = 247300001;
const T = (d, h = 12, mi = 0) => Date.UTC(2026, 11, d, h, mi);
const feature = now => ({ type: 'Feature', mmsi: MAIN, geometry: { type: 'Point', coordinates: [8.9, 44.4] },
  properties: { mmsi: MAIN, name: 'ARCHIVIO', shipType: 70, sog: 0, navStat: 5, timestampExternal: now() - 1000 } });
const mk = (storia, viaggi, calls = []) => (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 1, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 1, features: [feature(now)] }) };
  if (url === `/api/nave/${MAIN}/storia`) { calls.push(url); return storia; }
  if (url === `/api/nave/${MAIN}/viaggi`) { calls.push(url); return viaggi; }
};
const body = page => page.el('history-body').innerHTML;
const opened = async (page) => {
  await until(() => page.markers().size === 1, 'una nave');
  page.get(`select(${MAIN})`);
};

test('scheda con archivio: prima e ultima volta, cambi, «In porto», viaggi con tratto non visto e destinazione', async () => {
  const calls = [];
  const storia = { body: { mmsi: MAIN, archive: true, ok: true, first: T(1), last: T(12), cambi: [[T(12), 'destinazione', 'GENOVA', 'LIVORNO'], [T(10), 'nome', 'A <b>', 'B']] } };
  const viaggi = { body: { mmsi: MAIN, archive: true, ok: true, inPort: { code: 'ITGOA', name: 'Genova', cc: 'IT', since: Date.now() - 2 * 86400e3 }, viaggi: [
    { from: { code: 'ITGOA', name: 'Genova' }, to: { code: 'ESBCN', name: 'Barcelona' }, dep: T(10, 8), arr: T(11, 6), durMs: 22 * 3600e3, distM: 350 * 1852, unseen: true, dest: { text: 'BARCELONA', code: 'ESBCN' } }] } };
  const page = startPage({ routes: mk(storia, viaggi, calls) });
  await opened(page);
  await until(() => /Viaggi recenti|In porto/.test(body(page)) && /Vista la prima volta/.test(body(page)), 'storico e viaggi');
  const html = body(page);
  assert.match(html, /Vista la prima volta il 1 dic 2026, ultima il 12 dic 2026\./);
  assert.match(html, /12 dic 2026 · Destinazione: GENOVA → LIVORNO/);
  assert.match(html, /In porto a Genova \(ITGOA\) da 2 g/);
  assert.match(html, /<ol[^>]*>\s*<li>GOA → BCN · partito/);
  assert.match(html, /350 NM/);
  assert.match(html, /tratto non visto/);
  assert.match(html, /dichiarata: BARCELONA ✓/);
  // dati AIS sempre con esc()
  assert.doesNotMatch(html, /A <b>/);
  assert.match(html, /A &lt;b&gt;/);
  assert.match(page.el('content').innerHTML, /<section id="history" aria-labelledby="history-title"><h3 id="history-title">Viaggi e storico<\/h3>/);
  // una sola richiesta per tipo a scheda, anche dopo altri giri
  await page.tick();
  assert.equal(calls.filter(u => u.endsWith('/storia')).length, 1);
  assert.equal(calls.filter(u => u.endsWith('/viaggi')).length, 1);
});

test('server senza archivio (Render): «solo sul server principale»', async () => {
  const page = startPage({ routes: mk({ body: { mmsi: MAIN, archive: false } }, { body: { mmsi: MAIN, archive: false } }) });
  await opened(page);
  await until(() => /Storico solo sul server principale/.test(body(page)), 'testo di ripiego');
  assert.match(body(page), /Viaggi solo sul server principale/);
});

test('errore o archivio non disponibile: «Storico non disponibile ora»; nessun viaggio: «Nessun viaggio registrato»', async () => {
  let page = startPage({ routes: mk({ status: 500, body: { error: 'x' } }, { body: { mmsi: MAIN, archive: true, ok: false } }) });
  await opened(page);
  await until(() => /Storico non disponibile ora/.test(body(page)), 'errore');
  assert.match(body(page), /Viaggi non disponibili ora/);
  page.stop(); open.pop();
  page = startPage({ routes: mk({ body: { mmsi: MAIN, archive: true, ok: true, first: T(1), last: T(2), cambi: [] } },
    { body: { mmsi: MAIN, archive: true, ok: true, inPort: null, viaggi: [] } }) });
  await opened(page);
  await until(() => /Nessun viaggio registrato/.test(body(page)), 'nessun viaggio');
  assert.doesNotMatch(body(page), /In porto/);
});

test('chiudere la scheda annulla le richieste e una risposta tardiva non scrive su un\'altra nave', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const storia = { body: () => gate.then(() => ({ mmsi: MAIN, archive: true, ok: true, first: T(1), last: T(2), cambi: [] })) };
  const page = startPage({ routes: mk(storia, { body: { mmsi: MAIN, archive: true, ok: true, inPort: null, viaggi: [] } }) });
  await opened(page);
  assert.match(body(page), /Carico/);
  page.get('deselect()');
  release();
  await new Promise(r => setTimeout(r, 50));
  assert.equal(page.get('voyages.mmsi'), null);
});
