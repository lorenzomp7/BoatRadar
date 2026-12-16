// QA della voce 102: la sezione «Viaggi e storico» con dati ostili o malformati dal server (XSS, tipi sbagliati), senza browser.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const MAIN = 247300001;
const T = (d, h = 12) => Date.UTC(2026, 11, d, h, 0);
const feature = now => ({ type: 'Feature', mmsi: MAIN, geometry: { type: 'Point', coordinates: [8.9, 44.4] },
  properties: { mmsi: MAIN, name: 'ARCHIVIO', shipType: 70, sog: 0, navStat: 5, timestampExternal: now() - 1000 } });
const mk = (storia, viaggi) => (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 1, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 1, features: [feature(now)] }) };
  if (url === `/api/nave/${MAIN}/storia`) return storia;
  if (url === `/api/nave/${MAIN}/viaggi`) return viaggi;
};
const body = page => page.el('history-body').innerHTML;
const opened = async page => { await until(() => page.markers().size === 1, 'una nave'); page.get(`select(${MAIN})`); };
const HOSTILE = '<img src=x onerror=alert(1)>';

test('testi ostili da /storia e /viaggi (destinazione, nome del porto, cambi): mai HTML vero nella scheda', async () => {
  const storia = { body: { mmsi: MAIN, archive: true, ok: true, first: T(1), last: T(12), cambi: [[T(12), 'destinazione', HOSTILE, '<script>x()</script>'], [T(11), 'bandiera', HOSTILE, 'Italia']] } };
  const viaggi = { body: { mmsi: MAIN, archive: true, ok: true, inPort: { code: 'ITGOA', name: HOSTILE, since: Date.now() - 3600e3 }, viaggi: [
    { from: { code: 'ITGOA' }, to: { code: 'ESBCN' }, dep: T(10), arr: T(11), durMs: 24 * 3600e3, distM: 1000, unseen: false, dest: { text: HOSTILE, code: null } }] } };
  const page = startPage({ routes: mk(storia, viaggi) });
  await opened(page);
  await until(() => /dichiarata/.test(body(page)) && /Vista la prima volta/.test(body(page)), 'storico e viaggi');
  const html = body(page);
  assert.doesNotMatch(html, /<img|<script/i);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.equal((html.match(/&lt;script&gt;/g) || []).length, 1);
});

test('risposte malformate (tipi sbagliati, array mancanti, MMSI di un\'altra nave): nessuna eccezione e testi di ripiego', async () => {
  const cases = [
    [{ body: { mmsi: MAIN, archive: true, ok: true, first: 'ieri', last: null, cambi: 'x' } }, { body: { mmsi: MAIN, archive: true, ok: true, inPort: 'porto', viaggi: 'x' } }],
    [{ body: { mmsi: 999, archive: true, ok: true, first: T(1), last: T(2), cambi: [] } }, { body: { mmsi: 999, archive: true, ok: true, viaggi: [] } }],
    [{ body: [] }, { body: null }],
    [{ body: { mmsi: MAIN, archive: true, ok: true, first: T(1), last: T(2), cambi: [] } },
     { body: { mmsi: MAIN, archive: true, ok: true, inPort: null, viaggi: [null, 5, { from: null, to: {} }, { from: { code: 'ITGOA' }, to: { code: 'ESBCN' }, dep: 'x', arr: 'y' }] } }],
  ];
  for (const [storia, viaggi] of cases) {
    const page = startPage({ routes: mk(storia, viaggi) });
    await opened(page);
    await until(() => !/Carico lo storico/.test(body(page)), 'risposta elaborata');
    assert.doesNotMatch(body(page), /undefined|NaN|\[object|null/);
    assert.match(page.el('content').innerHTML, /id="history"/);
    page.stop(); open.pop();
  }
});
