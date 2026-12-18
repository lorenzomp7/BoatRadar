// QA del punto 41 (public/embed.js): casi limite non coperti da test/pagina-embed.test.js. JSON guasto, coordinate non valide,
// risposta con un'altra nave, MMSI ripetuto o strano, una richiesta che fallisce con la scheda già mostrata, attribuzioni per
// ogni fonte della nave (ow, dt, bw, ky, aisstream), stop(), nessuna richiesta fuori dagli indirizzi di apiList. Stub come
// in test/pagina-embed.test.js (copiati: quel file non esporta il suo setup).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');
const { startEmbed } = require('../public/embed');

const MMSI = 247123450;
const T0 = Date.UTC(2026, 11, 18, 12, 0, 0);
const flush = () => new Promise(r => setImmediate(r));

const feature = (props = {}, lon = 12.3355, lat = 45.4312) => ({ type: 'Feature', mmsi: MMSI, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi: MMSI, name: 'LAGUNA PRIMA', shipType: 70, sog: 8.4, cog: 123.4, heading: 120, navStat: 0, destination: 'VENEZIA',
    timestampExternal: T0 - 60000, ...props } });
const fc = features => ({ type: 'FeatureCollection', total: features.length, features });

// handler(url, n) → corpo JSON, Error (rifiuto), 'hang' (mai una risposta) o { status }
function setup({ search = `?mmsi=${MMSI}`, apis, hidden = false, handler } = {}) {
  let t = T0, seq = 0;
  const timers = new Map(), requests = [], log = { views: [], pans: [], attrs: [], removed: [], tiles: [], icons: [], moved: [], markers: [], zoomCtl: 0 };
  const listeners = [];
  const trap = name => { throw new Error(`${name} usato dall'embed`); };
  const window = {
    location: { search }, BOATRADAR_APIS: apis,
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { fn, at: t + ms }); return id; },
    clearTimeout: id => { timers.delete(id); },
    get localStorage() { return trap('localStorage'); }, get sessionStorage() { return trap('sessionStorage'); },
    navigator: { get geolocation() { return trap('geolocation'); } },
  };
  const els = new Map();
  const el = id => { if (!els.has(id)) els.set(id, { id, innerHTML: '', textContent: '', hidden: false, style: {} }); return els.get(id); };
  const document = {
    hidden, title: '', getElementById: el,
    createElement: tag => ({ tag, className: '', style: {} }),
    addEventListener: (type, fn) => listeners.push({ type, fn }),
    get cookie() { return trap('document.cookie'); },
  };
  let inView = true;
  const map = {
    setView(c, z) { log.views.push([c, z]); return this; }, panTo(c) { log.pans.push(c); return this; },
    getBounds: () => ({ contains: () => inView }), removeLayer(m) { log.removed.push(m); return this; },
    attributionControl: { addAttribution: h => log.attrs.push(['+', h]), removeAttribution: h => log.attrs.push(['-', h]), setPrefix() {} },
  };
  const L = {
    map: () => map,
    tileLayer: url => { log.tiles.push(url); return { addTo() { return this; } }; },
    control: { zoom: () => { log.zoomCtl++; return { addTo() { return this; } }; } },
    divIcon: o => { log.icons.push(o); return { opts: o }; },
    marker: (ll, o) => { const m = { ll, o, addTo() { log.markers.push(m); return m; }, setLatLng(l) { m.ll = l; log.moved.push(l); return m; } }; return m; },
  };
  const fetch = (url) => {
    requests.push(url);
    const r = handler(url, requests.length);
    if (r === 'hang') return new Promise(() => {});
    if (r === 'badjson') return Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('Unexpected token')) });
    if (r instanceof Error) return Promise.reject(r);
    if (r && r.status) return Promise.resolve({ ok: false, status: r.status, json: async () => ({}) });
    return Promise.resolve({ ok: true, status: 200, json: async () => r });
  };
  const e = startEmbed({ window, document, L, AisLogic: AL, fetch, now: () => t });
  const advance = async ms => {
    const end = t + ms;
    for (;;) {
      await flush();
      const due = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]); t = Math.max(t, due[1].at); due[1].fn();
    }
    t = end; await flush();
  };
  return { e, window, document, el, requests, log, advance, listeners, setInView: v => { inView = v; }, setHidden: v => { document.hidden = v; },
    now: () => t };
}
const okHandler = (statusBody = { sources: ['aisstream'], credits: ['aisstream'] }, features = [feature()]) => url => (url.includes('/status') ? statusBody : fc(features));

test('QA 41: JSON guasto (res.json rifiuta): come un errore, si passa al server successivo', async () => {
  const apis = ['https://uno.example/api', 'https://due.example/api'];
  const s = setup({ apis, handler: url => (url.startsWith('https://uno.') ? 'badjson' : okHandler()(url)) });
  await s.advance(0);
  assert.match(s.el('card').innerHTML, /LAGUNA PRIMA/);
  assert.equal(s.el('msg').hidden, true);
  s.e.stop();
  const all = setup({ handler: () => 'badjson' });
  await all.advance(0);
  assert.equal(all.el('msg').innerHTML, AL.esc('Server non raggiungibile, riprovo…'));
  assert.equal(all.log.markers.length, 0);
  all.e.stop();
});

test('QA 41: corpo non da FeatureCollection (null, array, stringa, features non array) → messaggio, nessun errore non gestito', async () => {
  for (const body of [null, [], 'x', 42, {}, { features: 'no' }, { features: null }]) {
    const s = setup({ handler: url => (url.includes('/status') ? { credits: ['aisstream'] } : body) });
    await s.advance(0);
    assert.equal(s.log.markers.length, 0, JSON.stringify(body));
    assert.equal(s.el('msg').hidden, false, JSON.stringify(body));
    s.e.stop();
  }
});

test('QA 41: coordinate non valide (stringhe, null, mancanti, oggetto) o proprietà mancanti: nessun marcatore, «Nessuna posizione recente»', async () => {
  const bad = [
    { type: 'Feature', mmsi: MMSI, geometry: { type: 'Point', coordinates: ['12.3', '45.4'] }, properties: { mmsi: MMSI } },
    { type: 'Feature', mmsi: MMSI, geometry: { type: 'Point', coordinates: [null, null] }, properties: { mmsi: MMSI } },
    { type: 'Feature', mmsi: MMSI, geometry: { type: 'Point', coordinates: {} }, properties: { mmsi: MMSI } },
    { type: 'Feature', mmsi: MMSI, geometry: null, properties: { mmsi: MMSI } },
    { type: 'Feature', mmsi: MMSI, geometry: { type: 'Point', coordinates: [12.3, 45.4] }, properties: null },
    null, 7, 'x',
  ];
  for (const f of bad) {
    const s = setup({ handler: url => (url.includes('/status') ? {} : fc([f])) });
    await s.advance(0);
    assert.equal(s.log.markers.length, 0, JSON.stringify(f));
    assert.equal(s.el('msg').innerHTML, AL.esc(`Nessuna posizione recente per la nave MMSI ${MMSI}`), JSON.stringify(f));
    s.e.stop();
  }
});

test('QA 41: coordinate che JSON non può dare ma un server guasto sì (1e999 → Infinity): scartate', async () => {
  const s = setup({ handler: url => (url.includes('/status') ? {} : JSON.parse('{"features":[{"geometry":{"coordinates":[1e999,45]},"properties":{"mmsi":247123450}}]}')) });
  await s.advance(0);
  assert.equal(s.log.markers.length, 0);
  s.e.stop();
});

test('QA 41: la risposta contiene solo un\'altra nave → «Nessuna posizione recente», mai la scheda dell\'altra', async () => {
  const s = setup({ handler: url => (url.includes('/status') ? {} : fc([feature({ mmsi: 366999001, name: 'ALTRA' }, 10, 40)].map(f => ({ ...f, mmsi: 366999001 })))) });
  await s.advance(0);
  assert.equal(s.log.markers.length, 0);
  assert.doesNotMatch(s.el('card').innerHTML, /ALTRA/);
  assert.equal(s.el('msg').hidden, false);
  s.e.stop();
});

test('QA 41: con due navi in risposta si usa quella con l\'MMSI della pagina; MMSI ripetuto nell\'indirizzo: vale il primo', async () => {
  const other = feature({ mmsi: 366999001, name: 'ALTRA' }, 10, 40);
  const s = setup({ search: `?mmsi=${MMSI}&mmsi=366999001`, handler: okHandler(undefined, [other, feature()]) });
  await s.advance(0);
  assert.deepEqual(s.requests.filter(u => u.includes('/locations')), [`/api/locations?include=${MMSI}`]);
  assert.match(s.el('card').innerHTML, /LAGUNA PRIMA/);
  assert.doesNotMatch(s.el('card').innerHTML, /ALTRA/);
  s.e.stop();
});

test('QA 41: MMSI strani dall\'indirizzo: nessuna richiesta e messaggio, senza iniettare nulla nell\'URL delle richieste', async () => {
  for (const q of ['?mmsi=1e8', '?mmsi=%3Cimg%3E', '?mmsi=247123450%26x%3D1', '?mmsi=-1', '?mmsi=0', '?mmsi=2471234500', '?mmsi=247123450 ', '?mmsi[]=247123450', '?MMSI=247123450', '?mmsi']) {
    const s = setup({ search: q, handler: okHandler() });
    await s.advance(30000);
    assert.deepEqual(s.requests, [], q);
    assert.equal(s.el('msg').hidden, false, q);
    s.e.stop();
  }
});

test('QA 41: se un giro fallisce con la scheda già mostrata, la scheda resta e compare il messaggio; il giro dopo lo toglie', async () => {
  let fail = false;
  const s = setup({ handler: url => (url.includes('/status') ? {} : fail ? new Error('rete') : fc([feature()])) });
  await s.advance(0);
  assert.equal(s.log.markers.length, 1);
  fail = true;
  await s.advance(15000);
  assert.equal(s.log.markers.length, 1, 'il marcatore non sparisce per un errore di rete');
  assert.equal(s.el('msg').hidden, false);
  fail = false;
  await s.advance(15000);
  assert.equal(s.el('msg').hidden, true);
  s.e.stop();
});

test('QA 41: nave che esce dalla vista → panTo; poi la nave sparisce dalla risposta → marcatore tolto e scheda nascosta; e ritorna → vista di nuovo centrata', async () => {
  let features = [feature()];
  const s = setup({ handler: url => (url.includes('/status') ? {} : fc(features)) });
  await s.advance(0);
  const v0 = s.log.views.length;   // setView iniziale della mappa + quella sulla nave
  features = [feature({}, 20, 50)];
  s.setInView(false);
  await s.advance(15000);
  assert.deepEqual(s.log.pans, [[50, 20]]);
  features = [];
  await s.advance(15000);
  assert.equal(s.log.removed.length, 1);
  assert.equal(s.el('card').hidden, true);
  assert.equal(s.el('sources').hidden, true);
  features = [feature({}, 8, 40)];
  await s.advance(15000);
  assert.equal(s.log.views.length, v0 + 1, 'nuovo marcatore: setView di nuovo');
  assert.equal(s.el('card').hidden, false);
  s.e.stop();
});

test('QA 41: attribuzioni per ogni fonte della nave (src ow, dt, bw, ky, aisstream o assente): «© OpenStreetMap», parte AIS e riga delle fonti con il suo nome', async () => {
  const want = { ow: 'Open Waters AIS', dt: 'Fintraffic / digitraffic.fi', bw: 'Data delivered by BarentsWatch', ky: 'Kystverket', aisstream: 'aisstream.io', undefined: 'aisstream.io' };
  for (const [src, name] of Object.entries(want)) {
    // /status senza dati: la fonte della nave deve comparire comunque
    const s = setup({ handler: url => (url.includes('/status') ? {} : fc([feature({ src: src === 'undefined' ? undefined : src })])) });
    await s.advance(0);
    assert.match(s.el('sources').innerHTML, new RegExp(name.replace(/[/.]/g, '\\$&')), `src ${src}: riga delle fonti`);
    assert.equal(s.el('sources').hidden, false, src);
    const added = s.log.attrs.filter(a => a[0] === '+').map(a => a[1]);
    assert.ok(added.includes('© OpenStreetMap'), `${src}: OSM`);
    assert.ok(added.some(h => h.includes(name.replace('Data delivered by ', '').replace('Open Waters AIS', 'Open Waters'))), `${src}: attribuzione AIS ${added.join(' | ')}`);
    s.e.stop();
  }
});

test('QA 41: fonte della nave sconosciuta o nome di Object.prototype (src «constructor», «__proto__») → solo le fonti di sempre, nessun errore', async () => {
  for (const src of ['constructor', '__proto__', 'toString', 5, null, {}]) {
    const s = setup({ handler: url => (url.includes('/status') ? { sources: { aisstream: { active: true }, __proto__: null } } : fc([feature({ src })])) });
    await s.advance(0);
    assert.equal(s.log.markers.length, 1, String(src));
    assert.doesNotMatch(s.el('sources').innerHTML, /undefined|\[object/, String(src));
    s.e.stop();
  }
});

test('QA 41: stop() ferma tutte le richieste (anche quelle di /status) e una risposta tardiva non disegna più nulla', async () => {
  const s = setup({ handler: url => (url.includes('/status') ? {} : 'hang') });
  s.e.stop();
  const n = s.requests.length;
  await s.advance(10 * 60000);
  assert.equal(s.requests.length, n, 'nessuna richiesta dopo stop()');
  assert.equal(s.log.markers.length, 0);
});

test('QA 41: tutte le richieste di un\'ora vanno solo agli indirizzi di apiList (due server, uno che cade e ritorna), mai altrove', async () => {
  const apis = ['https://uno.example/api', 'https://due.example/api'];
  let downUntil = 20 * 60000;
  const s = setup({ apis, handler: url => (url.startsWith('https://uno.') && s_now() < downUntil ? new Error('rete') : okHandler()(url)) });
  const s_now = () => s.now();
  await s.advance(60 * 60000);
  const allowed = new Set(AL.apiList(s.window).flatMap(a => [`${a.url}/locations?include=${MMSI}`, `${a.url}/status`]));
  assert.ok(s.requests.length > 100);
  for (const u of s.requests) assert.ok(allowed.has(u), u);
  s.e.stop();
});

// BUG trovato dal QA (non corretto: il QA non tocca il codice): `valid` in public/embed.js fa coordinates.slice(0, 2).every(...), quindi
// con UNA sola coordinata ([12.3]) la feature passa, L.marker riceve [undefined, 12.3] e Leaflet lancia «Invalid LatLng object»:
// l\'eccezione esce da poll() prima del setTimeout successivo e l\'aggiornamento si ferma per sempre. Con `todo` il test gira e
// resta visibile ma non fa fallire npm test; quando il bug è corretto togliere `todo`.
test('QA 41 [BUG noto]: una feature con una sola coordinata è scartata (coordinates.length === 2) e l\'aggiornamento continua', { todo: 'valid() accetta [12.3]' }, async () => {
  let bad = true;
  const s = setup({ handler: url => (url.includes('/status') ? {} : fc(bad ? [{ type: 'Feature', mmsi: MMSI, geometry: { type: 'Point', coordinates: [12.3] }, properties: { mmsi: MMSI } }] : [feature()])) });
  await s.advance(0);
  assert.equal(s.log.markers.length, 0, 'nessun marcatore con una coordinata sola');
  bad = false;
  await s.advance(15000);
  assert.equal(s.log.markers.length, 1, 'il giro dopo la nave giusta compare');
  s.e.stop();
});
