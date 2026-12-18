// Punto 41: public/embed.js (pagina incorporabile embed.html) con stub minimi di window, document e Leaflet, senza browser.
// Richieste solo verso gli indirizzi di apiList(window), nessun archivio del browser né posizione dell'utente, niente con la
// scheda nascosta, passaggio al server successivo dopo un errore o 8 s, messaggi sempre da esc(), attribuzioni e titolo.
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
function setup({ search = `?mmsi=${MMSI}`, apis, hidden = false, handler, layout = null, markerFails = null } = {}) {
  let t = T0, seq = 0;
  const timers = new Map(), requests = [], log = { panBy: [], views: [], pans: [], attrs: [], removed: [], tiles: [], icons: [], moved: [], markers: [], zoomCtl: 0 };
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
  // layout = { map: {w, h}, box: {l, t, r, b} } (px nel contenitore): dà ai due elementi un riquadro; senza, niente getBoundingClientRect
  const el = id => {
    if (!els.has(id)) {
      const e = { id, innerHTML: '', textContent: '', hidden: false, style: {} };
      if (layout && (id === 'map' || id === 'box')) e.getBoundingClientRect = () => (id === 'map'
        ? { left: 0, top: 0, right: layout.map.w, bottom: layout.map.h } : { left: layout.box.l, top: layout.box.t, right: layout.box.r, bottom: layout.box.b });
      els.set(id, e);
    }
    return els.get(id);
  };
  const document = {
    hidden, title: '', getElementById: el,
    createElement: tag => ({ tag, className: '', style: {} }),
    addEventListener: (type, fn) => listeners.push({ type, fn }),
    get cookie() { return trap('document.cookie'); },
  };
  let inView = true;
  const shift = { x: 0, y: 0 };
  const map = {
    setView(c, z) { log.views.push([c, z]); shift.x = 0; shift.y = 0; return this; }, panTo(c) { log.pans.push(c); return this; },
    panBy(o, opts) { log.panBy.push([o, opts]); shift.x += o[0]; shift.y += o[1]; return this; },
    getSize: () => ({ x: layout ? layout.map.w : 0, y: layout ? layout.map.h : 0 }),
    latLngToContainerPoint: () => ({ x: (layout ? layout.map.w / 2 : 0) - shift.x, y: (layout ? layout.map.h / 2 : 0) - shift.y }),
    getBounds: () => ({ contains: () => inView }), removeLayer(m) { log.removed.push(m); return this; },
    attributionControl: { addAttribution: h => log.attrs.push(['+', h]), removeAttribution: h => log.attrs.push(['-', h]), setPrefix() {} },
  };
  const L = {
    map: () => map,
    tileLayer: url => { log.tiles.push(url); return { addTo() { return this; } }; },
    control: { zoom: () => { log.zoomCtl++; return { addTo() { return this; } }; } },
    divIcon: o => { log.icons.push(o); return { opts: o }; },
    marker: (ll, o) => { if (markerFails && markerFails.on) throw new Error('Invalid LatLng object'); const m = { ll, o, getLatLng: () => m.ll, addTo() { log.markers.push(m); return m; }, setLatLng(l) { m.ll = l; log.moved.push(l); return m; } }; return m; },
  };
  const fetch = (url) => {
    requests.push(url);
    const r = handler(url, requests.length);
    if (r === 'hang') return new Promise(() => {});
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

test('richieste: solo locations?include=MMSI ogni 15 s e status all\'avvio e ogni 5 min, verso gli indirizzi di apiList(window)', async () => {
  const s = setup({ handler: okHandler() });
  await s.advance(0);
  const allowed = new Set(AL.apiList(s.window).flatMap(a => [`${a.url}/locations?include=${MMSI}`, `${a.url}/status`]));
  assert.deepEqual(s.requests.slice().sort(), [`/api/locations?include=${MMSI}`, '/api/status']);
  await s.advance(5 * 60000);
  const loc = s.requests.filter(u => u.includes('/locations')), st = s.requests.filter(u => u.includes('/status'));
  assert.equal(loc.length, 21, 'una all\'avvio e una ogni 15 s in 5 min');
  assert.equal(st.length, 2, 'all\'avvio e dopo 5 min');
  for (const u of s.requests) assert.ok(allowed.has(u), u);
  s.e.stop();
});

test('richieste: con più server (BOATRADAR_APIS) solo i loro indirizzi', async () => {
  const apis = ['https://uno.example/api', 'https://due.example/api'];
  const s = setup({ apis, handler: okHandler() });
  await s.advance(60000);
  const allowed = new Set(AL.apiList({ BOATRADAR_APIS: apis }).flatMap(a => [`${a.url}/locations?include=${MMSI}`, `${a.url}/status`]));
  assert.ok(s.requests.length >= 5);
  for (const u of s.requests) assert.ok(allowed.has(u), u);
  s.e.stop();
});

test('nessun archivio del browser, cookie né posizione dell\'utente (gli stub lanciano un errore se usati)', async () => {
  const s = setup({ handler: okHandler() });
  await s.advance(20000);
  assert.ok(s.log.markers.length === 1);
  s.e.stop();
});

test('scheda nascosta: nessuna richiesta; tornata visibile (visibilitychange) una subito', async () => {
  const s = setup({ hidden: true, handler: okHandler() });
  await s.advance(120000);
  assert.deepEqual(s.requests, []);
  s.setHidden(false);
  for (const l of s.listeners.filter(x => x.type === 'visibilitychange')) l.fn();
  await s.advance(0);
  assert.ok(s.requests.some(u => u.includes('/locations')));
  s.setHidden(true);
  const n = s.requests.length;
  await s.advance(60000);
  assert.equal(s.requests.length, n, 'di nuovo nascosta: niente');
  s.e.stop();
});

test('errore: si passa al server successivo dell\'elenco nello stesso giro, e si resta lì (in memoria)', async () => {
  const apis = ['https://uno.example/api', 'https://due.example/api'];
  const s = setup({ apis, handler: url => (url.startsWith('https://uno.') ? new Error('rete') : okHandler()(url)) });
  await s.advance(0);
  assert.ok(s.requests.includes(`https://uno.example/api/locations?include=${MMSI}`));
  assert.ok(s.requests.includes(`https://due.example/api/locations?include=${MMSI}`));
  assert.equal(s.el('msg').hidden, true, 'nessun messaggio: il secondo ha risposto');
  assert.match(s.el('card').innerHTML, /LAGUNA PRIMA/);
  const n = s.requests.filter(u => u.startsWith('https://uno.')).length;
  await s.advance(15000);
  assert.equal(s.requests.filter(u => u.startsWith('https://uno.')).length, n, 'il giro dopo parte dal server che funziona');
  s.e.stop();
});

test('timeout di 8 s: si passa al server successivo', async () => {
  const apis = ['https://uno.example/api', 'https://due.example/api'];
  const s = setup({ apis, handler: url => (url.startsWith('https://uno.') && url.includes('/locations') ? 'hang' : okHandler()(url)) });
  await s.advance(7000);
  assert.ok(!s.requests.includes(`https://due.example/api/locations?include=${MMSI}`), 'prima degli 8 s si aspetta');
  await s.advance(1100);
  assert.ok(s.requests.includes(`https://due.example/api/locations?include=${MMSI}`));
  assert.match(s.el('card').innerHTML, /LAGUNA PRIMA/);
  s.e.stop();
});

test('messaggi: MMSI non valido, nessuna nave trovata, server irraggiungibile; sempre testo da esc()', async () => {
  for (const search of ['?mmsi=abc', '?mmsi=0', '']) {
    const s = setup({ search, handler: okHandler() });
    await s.advance(60000);
    assert.equal(s.el('msg').innerHTML, AL.esc('Manca un MMSI valido: usa embed.html?mmsi=123456789'), search);
    assert.equal(s.el('msg').hidden, false);
    assert.deepEqual(s.requests, [], `${search}: nessuna richiesta`);
    s.e.stop();
  }
  const none = setup({ handler: okHandler(undefined, []) });
  await none.advance(0);
  assert.equal(none.el('msg').innerHTML, AL.esc(`Nessuna posizione recente per la nave MMSI ${MMSI}`));
  assert.equal(none.el('msg').hidden, false);
  assert.equal(none.log.markers.length, 0);
  none.e.stop();
  const down = setup({ handler: () => new Error('rete') });
  await down.advance(0);
  assert.equal(down.el('msg').innerHTML, AL.esc('Server non raggiungibile, riprovo…'));
  assert.equal(down.el('msg').hidden, false);
  await down.advance(15000);
  assert.ok(down.requests.filter(u => u.includes('/locations')).length >= 2, 'riprova');
  down.e.stop();
  const http = setup({ handler: () => ({ status: 503 }) });
  await http.advance(0);
  assert.equal(http.el('msg').innerHTML, AL.esc('Server non raggiungibile, riprovo…'), 'anche con una risposta non ok');
  http.e.stop();
});

test('messaggio che sparisce quando la nave torna; scheda e marcatore', async () => {
  let features = [];
  const s = setup({ handler: url => (url.includes('/status') ? { credits: ['aisstream'] } : fc(features)) });
  await s.advance(0);
  assert.equal(s.el('msg').hidden, false);
  features = [feature()];
  await s.advance(15000);
  assert.equal(s.el('msg').hidden, true);
  assert.equal(s.el('card').hidden, false);
  assert.equal(s.el('card').innerHTML, AL.embedCard(feature().properties, s.now(), AL.parseUnits(null)));
  s.e.stop();
});

test('scheda: nome, destinazione e nominativo con HTML sono escapati; titolo della pagina dal nome', async () => {
  const evil = '<img src=x onerror=alert(1)>"\'&';
  const s = setup({ handler: okHandler(undefined, [feature({ name: evil, destination: evil, callSign: evil })]) });
  await s.advance(0);
  assert.doesNotMatch(s.el('card').innerHTML, /<img/);
  assert.match(s.el('card').innerHTML, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.equal(s.document.title, `${evil} · BoatRadar`, 'document.title è testo, non HTML');
  s.e.stop();
  const ok = setup({ handler: okHandler() });
  await ok.advance(0);
  assert.equal(ok.document.title, 'LAGUNA PRIMA · BoatRadar');
  ok.e.stop();
  const nameless = setup({ handler: okHandler(undefined, [feature({ name: undefined })]) });
  await nameless.advance(0);
  assert.equal(nameless.document.title, 'Senza nome · BoatRadar');
  nameless.e.stop();
});

test('mappa: tile OSM, pulsanti di zoom, vista sulla nave al primo dato (zoom 10), poi panTo solo se esce dalla vista', async () => {
  const s = setup({ handler: okHandler() });
  await s.advance(0);
  assert.deepEqual(s.log.tiles, ['https://tile.openstreetmap.org/{z}/{x}/{y}.png']);
  assert.equal(s.log.zoomCtl, 1);
  assert.equal(s.log.markers.length, 1);
  assert.deepEqual(s.log.views.at(-1), [[45.4312, 12.3355], 10]);
  const views = s.log.views.length;
  await s.advance(15000);
  assert.equal(s.log.views.length, views, 'nessun nuovo setView');
  assert.equal(s.log.markers.length, 1, 'lo stesso marcatore');
  assert.ok(s.log.moved.length >= 1, 'il marcatore si sposta');
  assert.equal(s.log.pans.length, 0, 'nave in vista: nessun panTo');
  s.setInView(false);
  await s.advance(15000);
  assert.ok(s.log.pans.length >= 1, 'nave fuori vista: panTo');
  assert.deepEqual(s.log.pans.at(-1), [45.4312, 12.3355]);
  s.e.stop();
});

test('marcatore: divIcon con freccia ruotata dalla prua e colorata dal tipo; senza prua un pallino', async () => {
  const s = setup({ handler: okHandler() });
  await s.advance(0);
  const html = s.log.icons.at(-1).html;
  assert.equal(html.style.transform, 'rotate(120deg)');
  assert.equal(html.style.color, AL.typeOf(70).color);
  assert.match(html.className, /emb-arrow/);
  s.e.stop();
  const dot = setup({ handler: okHandler(undefined, [feature({ heading: undefined, cog: undefined, sog: 0 })]) });
  await dot.advance(0);
  const d = dot.log.icons.at(-1).html;
  assert.match(d.className, /emb-dot/);
  assert.equal(d.style.transform, '');
  dot.e.stop();
});

test('attribuzione: «© OpenStreetMap» e creditsHtml; riga delle fonti con nomi, link e licenze sotto la scheda', async () => {
  const st = { credits: ['aisstream', 'digitraffic'], sources: ['aisstream'] };
  const s = setup({ handler: okHandler(st, [feature({ src: 'bw' })]) });
  await s.advance(0);
  const names = AL.embedSources(st, 'bw');
  assert.deepEqual(names, ['aisstream', 'digitraffic', 'barentswatch']);
  const adds = s.log.attrs.filter(a => a[0] === '+').map(a => a[1]);
  assert.ok(adds.includes('© OpenStreetMap'));
  assert.ok(adds.includes(AL.creditsHtml(names, { baltic: false })), adds.join('|'));
  assert.equal(s.el('sources').innerHTML, AL.sourcesLine(names, { baltic: false }));
  assert.equal(s.el('sources').hidden, false);
  assert.match(s.el('sources').innerHTML, /Data delivered by BarentsWatch/);
  assert.match(s.el('sources').innerHTML, /CC BY 4\.0/);
  s.e.stop();
});

test('attribuzione: senza /status la fonte della nave c\'è comunque; cambiando fonte la vecchia riga si toglie', async () => {
  let src = undefined;
  const s = setup({ handler: url => (url.includes('/status') ? new Error('no') : fc([feature({ src })])) });
  await s.advance(0);
  const first = AL.creditsHtml(AL.embedSources(null, undefined), { baltic: false });
  assert.ok(s.log.attrs.some(a => a[0] === '+' && a[1] === first));
  src = 'bw';
  await s.advance(15000);
  const second = AL.creditsHtml(AL.embedSources(null, 'bw'), { baltic: false });
  assert.notEqual(second, first);
  assert.ok(s.log.attrs.some(a => a[0] === '+' && a[1] === second));
  assert.ok(s.log.attrs.some(a => a[0] === '-' && a[1] === first), 'la riga di prima si toglie');
  s.e.stop();
});

test('scheda: con il server non raggiungibile si ricalcola con l\'ora di adesso (non resta «1 min fa» vecchio)', async () => {
  let down = false;
  const s = setup({ handler: url => (down && url.includes('/locations') ? new Error('rete') : okHandler()(url)) });
  await s.advance(0);
  assert.match(s.el('card').innerHTML, /1 min fa/);
  down = true;
  await s.advance(5 * 60000);
  assert.equal(s.el('msg').hidden, false);
  assert.match(s.el('msg').innerHTML, /Server non raggiungibile/);
  assert.equal(s.el('card').innerHTML, AL.embedCard(feature().properties, s.now() - (s.now() - T0) % 15000, AL.parseUnits(null)), 'scheda ricalcolata all\'ora dell\'ultimo tentativo');
  assert.doesNotMatch(s.el('card').innerHTML, /\b1 min fa/);
  s.e.stop();
});

test('nave non più trovata: il titolo della pagina torna «BoatRadar»', async () => {
  let features = [feature()];
  const s = setup({ handler: url => (url.includes('/status') ? {} : fc(features)) });
  await s.advance(0);
  assert.equal(s.document.title, 'LAGUNA PRIMA · BoatRadar');
  features = [];
  await s.advance(15000);
  assert.equal(s.document.title, 'BoatRadar');
  s.e.stop();
});

test('un errore in show() (es. Leaflet rifiuta le coordinate) non ferma gli aggiornamenti', async () => {
  const markerFails = { on: true };
  const s = setup({ markerFails, handler: okHandler() });
  await s.advance(0);
  assert.equal(s.log.markers.length, 0);
  markerFails.on = false;
  await s.advance(15000);
  assert.equal(s.log.markers.length, 1, 'il giro dopo la nave compare');
  s.e.stop();
});

test('layout piccolo: il marcatore al centro sotto la scheda viene spostato sopra di lei (panBy senza animazione)', async () => {
  // 400×300: scheda in basso a sinistra, 12..272 × 140..272; il marcatore parte al centro (200, 150), dentro la scheda
  const s = setup({ handler: okHandler(), layout: { map: { w: 400, h: 300 }, box: { l: 12, t: 140, r: 272, b: 272 } } });
  await s.advance(0);
  assert.equal(s.log.panBy.length, 1);
  const [[dx, dy], opts] = s.log.panBy[0];
  assert.deepEqual(opts, { animate: false });
  assert.equal(dx, 0);
  assert.equal(dy, 150 - 70, 'marcatore a metà dello spazio sopra la scheda (y = 70)');
  s.e.stop();
});

test('layout: marcatore già libero dalla scheda = nessuno spostamento; senza spazio sopra né a destra resta dov\'è', async () => {
  const free = setup({ handler: okHandler(), layout: { map: { w: 800, h: 600 }, box: { l: 12, t: 400, r: 272, b: 572 } } });
  await free.advance(0);
  assert.equal(free.log.panBy.length, 0);
  free.e.stop();
  const none = setup({ handler: okHandler(), layout: { map: { w: 200, h: 150 }, box: { l: 12, t: 10, r: 188, b: 130 } } });
  await none.advance(0);
  assert.equal(none.log.panBy.length, 0);
  none.e.stop();
});

test('layout: a destra della scheda, se lo spazio sopra è poco e a destra molto', async () => {
  const s = setup({ handler: okHandler(), layout: { map: { w: 600, h: 200 }, box: { l: 12, t: 20, r: 312, b: 172 } } });
  await s.advance(0);
  assert.equal(s.log.panBy.length, 1);
  const [[dx, dy]] = s.log.panBy[0];
  assert.equal(dx, 300 - (312 + 600) / 2);
  assert.equal(dy, 0);
  s.e.stop();
});
