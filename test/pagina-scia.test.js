// Lotto A (media-3, punti 20, 65): scia della nave scelta nella pagina (boatradar.html senza browser, test/pagina-helpers.js).
// Una sola richiesta /api/track all'apertura della scheda, mai a ogni giro; tratti nel pane «trail» (zIndex 380, sotto le
// navi), via alla chiusura; 404 = nessuna scia, nessun errore; navi solo del Baltico campionate nella pagina.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const T0 = Date.now() - 60000;
const SHIP = 247123450, MIN = 60000;
const pos = { lon: 11.1, lat: 44.1, ts: T0, sog: 8 };
const feature = () => ({ type: 'Feature', mmsi: SHIP, geometry: { type: 'Point', coordinates: [pos.lon, pos.lat] },
  properties: { mmsi: SHIP, name: 'LAGUNA PRIMA', timestampExternal: pos.ts, sog: pos.sog, cog: 90, navStat: 0 } });
const TRACK = { mmsi: SHIP, boot: 'b1', time: T0, full: true, since: null, cols: ['t', 'lon', 'lat', 'sog', 'cog'],
  rows: [[T0 - 30 * MIN, 11.0, 44.1, 0.5, 90], [T0 - 20 * MIN, 11.03, 44.1, 8, 90], [T0 - 10 * MIN, 11.06, 44.1, 12, 90], [T0 - MIN, 11.09, 44.1, 21, 90]] };
const routes = (track = TRACK) => (url, now) => {
  if (url.includes('digitraffic')) return { body: url.endsWith('/vessels') ? [] : { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 1, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/track?')) return track ? { body: track } : undefined;
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 1, features: [feature()] }) };
};
const trackReqs = page => page.requests.filter(r => r.url.startsWith('/api/track?'));
const lines = page => page.layers.filter(l => l.kind === 'polyline' && l.inMap);

test('scia: select → una sola /api/track, giri dopo nessuna; tratti nel pane trail sotto le navi', async () => {
  const page = startPage({ routes: routes() });
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  assert.equal(trackReqs(page).length, 0, 'senza scheda aperta nessuna scia');
  page.get(`select(${SHIP})`);
  assert.equal(trackReqs(page).length, 1);
  assert.equal(trackReqs(page)[0].url, `/api/track?mmsi=${SHIP}`);
  await until(() => lines(page).length > 0, 'scia disegnata');
  await page.tick();
  await page.tick();
  assert.equal(trackReqs(page).length, 1, 'i giri non la richiedono');
  assert.equal(page.map.panes.get('trail').style.zIndex, '380', 'sotto le navi (overlayPane 400)');
  const ls = lines(page);
  for (const l of ls) assert.equal(l.options.pane, 'trail');
  // colori per velocità: 0,5 kn blu, 8 kn verde acqua, 12 kn verde, l'ultimo a 21 kn (tratto finale) giallo chiaro
  const colors = ls.map(l => l.options.color);
  assert.ok(colors.includes('#6886e0') && colors.includes('#3fbfa6') && colors.includes('#7fd77a'), colors.join());
  // sfumatura: il tratto più vecchio meno opaco del più recente
  const head = page.get('trail.head'), body = ls.filter(l => !l.options.fill && l !== head);
  assert.ok(body[0].options.opacity < body[body.length - 1].options.opacity);
  assert.equal(body[0].options.opacity, 0.35);
  // tratto finale dall'ultimo punto alla nave
  assert.equal(JSON.stringify(head.latlngs), JSON.stringify([[44.1, 11.09], [pos.lat, pos.lon]]));
  // riga «Scia» della scheda
  assert.match(page.get(`liveParts(${SHIP})['trail-info']`), /^4 punti negli ultimi 3\d min$/);
  assert.equal(page.canvasOptions.length, 2, 'un renderer in più, solo alla prima scia');
});

test('scia: chiusura della scheda → tratti tolti; altra scelta → richiesta nuova', async () => {
  const page = startPage({ routes: routes() });
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  page.get(`select(${SHIP})`);
  await until(() => lines(page).length > 0, 'scia disegnata');
  page.get('closePanel()');
  assert.equal(lines(page).length, 0, 'nessun tratto in mappa');
  assert.equal(page.get('trail.mmsi'), null);
  page.get(`select(${SHIP})`);
  assert.equal(trackReqs(page).length, 2);
});

test('scia: 404 (server vecchio) → nessun errore, nessun tratto, riga «non disponibile su questo server»', async () => {
  const errors = [];
  const page = startPage({ routes: routes(null) });
  const orig = page.ctx.console.error;
  page.ctx.console = { ...console, error: (...a) => { errors.push(a); orig(...a); } };
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  page.get(`select(${SHIP})`);
  await until(() => page.get('trail.state') === 'none', 'risposta 404');
  await page.tick();
  assert.equal(lines(page).length, 0);
  assert.equal(trackReqs(page).length, 1, 'nessun nuovo tentativo ai giri');
  assert.equal(page.get(`liveParts(${SHIP})['trail-info']`), 'non disponibile su questo server');
  assert.deepEqual(errors, []);
});

test('scia: nave solo del Baltico senza scia dal server → campionamento locale ai giri', async () => {
  const B = 230111222;
  const bal = { lon: 24.9, lat: 60.1, ts: T0 };
  const page = startPage({ manualTime: T0, raf: false, routes: (url, now) => {
    if (url.endsWith('/vessels')) return { body: [] };
    if (url.includes('digitraffic')) return { body: { type: 'FeatureCollection', features: [{ type: 'Feature', mmsi: B,
      geometry: { type: 'Point', coordinates: [bal.lon, bal.lat] },
      properties: { mmsi: B, sog: 10, cog: 90, navStat: 0, timestampExternal: bal.ts } }] } };
    if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 0, serverTime: now() }) };
    if (url.startsWith('/api/track?')) return { body: { ...TRACK, mmsi: B, rows: [] } };
    if (url.startsWith('/api/locations?')) return { body: { type: 'FeatureCollection', total: 0, features: [] } };
  } });
  await until(() => page.markers().has(B) && /in mappa/.test(page.status()), 'primo giro');
  page.get(`select(${B})`);
  await until(() => page.get('trail.state') === 'done', 'scia vuota dal server');
  for (let i = 1; i <= 3; i++) {
    page.advance(11 * MIN);
    bal.ts += 11 * MIN; bal.lon += 0.03;
    await page.tick();
  }
  assert.ok(page.get('trail.local.length') >= 3, `punti locali: ${page.get('trail.local.length')}`);
  assert.ok(lines(page).length > 0, 'scia disegnata');
  assert.match(page.get(`liveParts(${B})['trail-info']`), /punti/);
});

// --- Punto 65: aggiornamento con since, buchi, frecce ------------------------------------------------------------------
test('scia: dopo 60 s una richiesta con since e boot; a scheda nascosta nessuna; tornando visibile una; righe unite', async () => {
  let t = T0;
  const extra = [];
  const page = startPage({ manualTime: T0, raf: false, routes: (url, now) => {
    if (url.startsWith('/api/track?')) {
      const q = new URL(url, 'http://x').searchParams;
      return q.has('since') ? { body: { ...TRACK, full: false, since: Number(q.get('since')), rows: extra.filter(r => r[0] > Number(q.get('since'))) } }
        : { body: TRACK };
    }
    return routes()(url, now);
  } });
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  page.get(`select(${SHIP})`);
  await until(() => page.get('trail.state') === 'done', 'scia');
  await page.tick();
  assert.equal(trackReqs(page).length, 1, 'prima dei 60 s nessun aggiornamento');
  page.advance(61000);
  // il server ha una riga nuova e ripete l'ultima (stesso t): unite senza doppioni
  extra.push(TRACK.rows[3], [T0 + 30000, 11.095, 44.1, 21, 90]);
  await page.tick();
  assert.equal(trackReqs(page).length, 2);
  const q = new URL(trackReqs(page)[1].url, 'http://x').searchParams;
  assert.equal(q.get('since'), String(TRACK.rows[3][0]), 'since = t dell\'ultima riga');
  assert.equal(q.get('boot'), 'b1');
  await until(() => page.get('trail.rows.length') === 5, 'righe unite');
  assert.deepEqual(page.get('JSON.stringify(trail.rows.map(r => r[0]))'), JSON.stringify([...TRACK.rows.map(r => r[0]), T0 + 30000]));
  await page.tick();
  assert.equal(trackReqs(page).length, 2, 'un giro dopo: niente');
  // scheda nascosta: nessuna richiesta, nemmeno dopo 60 s
  page.advance(61000);
  page.setHidden(true);
  await page.tick();
  assert.equal(trackReqs(page).length, 2);
  page.setHidden(false);   // visibilitychange → un giro subito
  await until(() => trackReqs(page).length === 3, 'aggiornamento al ritorno');
});

test('scia: risposta full o boot diverso → sostituisce; cambio di server → richiesta completa', async () => {
  let reply = TRACK;
  const page = startPage({ manualTime: T0, raf: false, routes: (url, now) => (url.startsWith('/api/track?') ? { body: reply } : routes()(url, now)) });
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  page.get(`select(${SHIP})`);
  await until(() => page.get('trail.state') === 'done', 'scia');
  reply = { ...TRACK, boot: 'b2', full: true, rows: [[T0 - 5 * MIN, 11.08, 44.1, 9, 90]] };   // server ripartito
  page.advance(61000);
  await page.tick();
  await until(() => page.get('trail.rows.length') === 1, 'sostituite');
  assert.equal(page.get('trail.boot'), 'b2');
  page.get('trail.server = "https://altro.example/api"');   // la pagina è passata a un altro server
  page.advance(61000);
  await page.tick();
  const last = trackReqs(page).pop();
  assert.doesNotMatch(last.url, /since=/, 'dopo un cambio di server la richiesta è completa');
});

test('scia: buco di 3 h tratteggiato, 1 h 59 min no; frecce triangolari ridisegnate a zoomend', async () => {
  const H = 3600e3;
  const rows = [[T0 - 6 * H, 11.0, 44.1, 10, 90], [T0 - 3 * H + MIN, 11.02, 44.1, 10, 90], [T0 - 1.5 * H, 11.04, 44.1, 10, 90],
    [T0 - 2 * MIN, 11.06, 44.1, 10, 90]];
  const page = startPage({ manualTime: T0, raf: false, zoom: 15, routes: (url, now) => (url.startsWith('/api/track?') ? { body: { ...TRACK, rows } } : routes()(url, now)) });
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  page.get(`select(${SHIP})`);
  await until(() => lines(page).length > 0, 'scia');
  const head = page.get('trail.head'), ls = lines(page).filter(l => !l.options.fill && l !== head);
  const dashed = ls.filter(l => l.options.dashArray === '6 6');
  assert.equal(dashed.length, 1, 'un tratto tratteggiato');
  assert.equal(JSON.stringify(dashed[0].latlngs), JSON.stringify([[44.1, 11.0], [44.1, 11.02]]), 'il buco di 3 h (meno un minuto)');
  assert.ok(ls.some(l => !l.options.dashArray && JSON.stringify(l.latlngs).includes('[44.1,11.04]')), '1 h 29 min e 1 h 28 min: pieni');
  const arrows = () => lines(page).filter(l => l.options.fill);
  assert.equal(arrows().length, 4, 'a zoom 15 una freccia per punto (più di un minuto fra i punti)');
  assert.equal(arrows()[0].latlngs.length, 4, 'triangolo chiuso');
  assert.equal(arrows()[0].options.fill, true);
  page.setZoom(3);
  page.map.fire('zoomend');
  assert.equal(arrows().length, 1, 'a zoom 3 una sola freccia');
  assert.match(page.get(`liveParts(${SHIP})['trail-info']`), /4 punti nelle ultime 6 h · 1 buco/);
});

test('revisione 2: nave scelta a scheda del browser nascosta → la scia arriva quando la scheda torna visibile', async () => {
  const page = startPage({ routes: routes(), manualTime: T0, raf: false });
  await until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');
  page.setHidden(true);
  page.get(`select(${SHIP})`);
  assert.equal(trackReqs(page).length, 0, 'a scheda nascosta nessuna richiesta');
  page.setHidden(false);   // visibilitychange → un giro subito → trailRound
  await until(() => trackReqs(page).length === 1 && page.get('trail.state') === 'done', 'scia dopo il ritorno');
  assert.ok(lines(page).length > 0);
});

// --- Piano 88.4: parte della scia da Open Waters (ext di /api/track) -------------------------------------------------
const OWC = 'Open Waters AIS (https://openwaters.io/ais/). AISHub (https://www.aishub.net)';
const OW_ROWS = [[T0 - 5 * 60 * MIN, 10.5, 44.1, 9, 90], [T0 - 4 * 60 * MIN, 10.7, 44.1, 9, 90]];
const extRoutes = reply => (url, now) => {
  if (url.startsWith('/api/track?')) return { body: reply(new URL(url, 'http://x').searchParams) };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 1, serverTime: now(), sources: ['aisstream'] }) };
  return routes()(url, now);
};
const fullTracks = page => trackReqs(page).filter(r => !/since=/.test(r.url));

test('Piano 88.4: ext ok → «fino alle HH:MM da Open Waters AIS …» nella riga «Scia» e Open Waters nell\'attribuzione', async () => {
  const untilT = OW_ROWS[1][0];
  const page = startPage({ manualTime: T0, raf: false, routes: extRoutes(() => ({ ...TRACK, rows: [...OW_ROWS, ...TRACK.rows],
    ext: { src: 'openwaters', state: 'ok', rows: 2, until: untilT, local: 4, credits: [OWC, 7, '<b>x</b>'] } })) });
  await until_(page);
  assert.doesNotMatch(page.map.attribution()[0] || '', /Open Waters/, 'prima della scia solo aisstream');
  page.get(`select(${SHIP})`);
  await until(() => page.get('trail.state') === 'done', 'scia');
  const hhmm = page.get(`new Date(${untilT}).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })`);
  assert.equal(page.get(`liveParts(${SHIP})['trail-info']`),
    `6 punti nelle ultime 5 h · 1 buco · fino alle ${hhmm} da ${OWC}; &lt;b&gt;x&lt;/b&gt;`, 'testo semplice, passato da esc()');
  assert.match(page.map.attribution()[0], /Open Waters/, 'la scia mostrata ha righe di Open Waters: citato');
  assert.equal(page.get('trail.rows.length'), 6);
  // chiusa la scheda: Open Waters non più citato
  page.get('closePanel()');
  assert.doesNotMatch(page.map.attribution()[0] || '', /Open Waters/);
});
const until_ = page => until(() => page.markers().has(SHIP) && /in mappa/.test(page.status()), 'primo giro');

test('Piano 88.4: ext pending → una sola seconda richiesta completa dopo 5 s, mai una terza; poi since', async () => {
  let n = 0;
  const page = startPage({ manualTime: T0, raf: false, routes: extRoutes(q => {
    if (q.has('since')) return { ...TRACK, full: false, since: Number(q.get('since')), rows: [] };
    n++;
    return { ...TRACK, ext: { src: 'openwaters', state: 'pending', rows: 0, until: null, local: 4, credits: [] } };
  }) });
  await until_(page);
  page.get(`select(${SHIP})`);
  await until(() => page.get('trail.state') === 'done', 'scia');
  assert.match(page.get(`liveParts(${SHIP})['trail-info']`), /^4 punti negli ultimi 3\d min · scia precedente in arrivo da Open Waters AIS…$/);
  await page.tick();
  assert.equal(fullTracks(page).length, 1, 'prima dei 5 s niente');
  page.advance(5100);
  await page.tick();
  await until(() => fullTracks(page).length === 2, 'riprova completa');
  await until(() => !page.get('trail.ctl'), 'risposta');
  // revisione 2 e QA 3: ancora pending → ext null, la riga «Scia» non dice più «in arrivo»
  assert.equal(page.get('trail.ext'), null);
  assert.match(page.get(`liveParts(${SHIP})['trail-info']`), /^4 punti negli ultimi 3\d min$/);
  // ancora pending: nessuna terza completa, né dopo 5 s né dopo 60 s (allora con since)
  page.advance(5100);
  await page.tick();
  page.advance(61000);
  await page.tick();
  await until(() => trackReqs(page).length === 3, 'aggiornamento con since');
  assert.equal(fullTracks(page).length, 2, 'mai una terza completa');
  assert.match(trackReqs(page)[2].url, /since=/);
  assert.equal(n, 2);
  assert.doesNotMatch(page.get(`liveParts(${SHIP})['trail-info']`), /in arrivo/, 'anche dopo minuti');
});

test('Piano 88.4 (revisione 3): la riprova dopo un pending parte da sola dopo 5 s (setTimeout suo, senza giri), poi ok', async () => {
  let n = 0;
  const page = startPage({ manualTime: T0, raf: false, routes: extRoutes(q => {
    if (q.has('since')) return { ...TRACK, full: false, since: Number(q.get('since')), rows: [] };
    n++;
    return n === 1 ? { ...TRACK, ext: { src: 'openwaters', state: 'pending', rows: 0, until: null, local: 4, credits: [] } }
      : { ...TRACK, rows: [...OW_ROWS, ...TRACK.rows], ext: { src: 'openwaters', state: 'ok', rows: 2, until: OW_ROWS[1][0], local: 4, credits: [] } };
  }) });
  await until_(page);
  page.get(`select(${SHIP})`);
  await until(() => page.get('trail.state') === 'done' && page.get('trail.ext?.state') === 'pending', 'pending');
  assert.ok(page.get('trail.retryTimer') != null, 'timer della riprova');
  // nessun tick(): il timer da solo (5 s della pagina = 0,5 s veri)
  await until(() => fullTracks(page).length === 2 && !page.get('trail.ctl'), 'riprova senza giri');
  assert.equal(page.get('trail.ext.state'), 'ok');
  assert.match(page.get(`liveParts(${SHIP})['trail-info']`), / · fino alle \d\d:\d\d da Open Waters AIS$/);
  assert.equal(page.get('trail.retryTimer'), null);
});

test('Piano 88.4 (revisione 3): chiusa la scheda prima dei 5 s, la riprova non parte (trailClear annulla il timer)', async () => {
  const page = startPage({ manualTime: T0, raf: false, routes: extRoutes(q => (q.has('since')
    ? { ...TRACK, full: false, since: Number(q.get('since')), rows: [] }
    : { ...TRACK, ext: { src: 'openwaters', state: 'pending', rows: 0, until: null, local: 4, credits: [] } })) });
  await until_(page);
  page.get(`select(${SHIP})`);
  await until(() => page.get('trail.ext?.state') === 'pending', 'pending');
  const timers = () => page.timers(page.ctx.trailExtRetry);
  assert.equal(timers().length, 1, 'un solo timer della riprova');
  page.get('closePanel()');
  assert.equal(page.get('trail.retryTimer'), null);
  // seconda revisione: il timer è annullato da trailClear (clearTimeout), non solo reso innocuo dal seq cambiato
  assert.equal(timers()[0].cleared, true, 'timer annullato');
  await new Promise(r => setTimeout(r, 1200));   // oltre i 5 s della pagina
  assert.equal(timers()[0].ran, false, 'la callback della riprova non è mai partita');
  assert.equal(fullTracks(page).length, 1, 'nessuna riprova');
});

test('Piano 88.4 (seconda revisione): la riprova che scatta con una since in volo non si perde e la since non sostituisce la scia', async () => {
  const NEW = [T0 + 30000, 11.095, 44.1, 21, 90];
  let full = 0;
  const page = startPage({ manualTime: T0, raf: false, routes: (url, now) => {
    if (url.startsWith('/api/track?') && url.includes('since=')) {
      return { delay: 700, body: { ...TRACK, full: false, since: Number(new URL(url, 'http://x').searchParams.get('since')), rows: [NEW] } };
    }
    if (url.startsWith('/api/track?')) {
      full++;
      return { body: { ...TRACK, ext: { src: 'openwaters', state: 'pending', rows: 0, until: null, local: 4, credits: [] } } };
    }
    return extRoutes(() => TRACK)(url, now);
  } });
  await until_(page);
  page.get(`select(${SHIP})`);
  await until(() => page.get('trail.state') === 'done' && page.get('trail.ext?.state') === 'pending', 'pending');
  assert.equal(page.get('trail.rows.length'), 4);
  // aggiornamento dei 60 s: la since parte e resta in volo 700 ms veri, oltre i 5 s della riprova (0,5 s veri)
  page.advance(61000);
  await page.tick();
  assert.equal(trackReqs(page).length, 2);
  assert.match(trackReqs(page)[1].url, /&since=\d+&boot=b1$/);
  const retry = page.timers(page.ctx.trailExtRetry)[0];
  await until(() => retry.ran, 'riprova scattata con la since in volo');
  assert.ok(page.get('trail.ctl'), 'since ancora in volo');
  await until(() => !page.get('trail.ctl'), 'risposta della since');
  // la since si unisce alla scia (4 + 1 righe), non la sostituisce
  assert.equal(page.get('trail.rows.length'), 5, 'righe unite');
  assert.equal(page.get('trail.boot'), 'b1');
  // al giro dopo parte la riprova completa, non un'altra since
  await page.tick();
  assert.equal(trackReqs(page).length, 3);
  assert.doesNotMatch(trackReqs(page)[2].url, /since=/, 'riprova completa');
  await until(() => !page.get('trail.ctl') && full === 2, 'risposta della riprova');
  assert.equal(page.get('trail.forceFull'), false);
  assert.equal(page.get('trail.ext'), null, 'ancora pending dopo la riprova: niente «in arrivo» (revisione 2)');
});

test('Piano 88.4 (QA 4): righe di Open Waters uscite dalle 12 h → né la riga «Scia» né l\'attribuzione citano Open Waters', async () => {
  const OWR = [[T0 - 11.9 * 60 * MIN, 10.5, 44.1, 9, 90]];
  const C = 'Open Waters AIS (https://openwaters.io/ais/)';
  const page = startPage({ manualTime: T0, raf: false, routes: extRoutes(q => (q.has('since')
    ? { ...TRACK, full: false, since: Number(q.get('since')), rows: [] }
    : { ...TRACK, rows: [...OWR, ...TRACK.rows], ext: { src: 'openwaters', state: 'ok', rows: 1, until: OWR[0][0], local: 4, credits: [C] } })) });
  await until_(page);
  page.get(`select(${SHIP})`);
  await until(() => page.get('trail.state') === 'done', 'scia');
  assert.match(page.get(`liveParts(${SHIP})['trail-info']`), /Open Waters/);
  assert.match(page.map.attribution()[0] || '', /Open Waters/);
  page.advance(20 * MIN);
  await page.tick();
  await until(() => trackReqs(page).length === 2 && !page.get('trail.ctl'), 'aggiornamento');
  assert.equal(page.get('trail.rows.length'), 4, 'la riga di Open Waters è uscita');
  assert.doesNotMatch(page.get(`liveParts(${SHIP})['trail-info']`), /Open Waters/);
  assert.doesNotMatch(page.map.attribution()[0] || '', /Open Waters/);
});

test('Piano 88.4: una risposta con since non cancella ext; server senza ext → testo come prima', async () => {
  const page = startPage({ manualTime: T0, raf: false, routes: extRoutes(q => (q.has('since')
    ? { ...TRACK, full: false, since: Number(q.get('since')), rows: [[T0 + 30000, 11.095, 44.1, 21, 90]] }
    : { ...TRACK, rows: [...OW_ROWS, ...TRACK.rows], ext: { src: 'openwaters', state: 'ok', rows: 2, until: OW_ROWS[1][0], local: 4, credits: [] } })) });
  await until_(page);
  page.get(`select(${SHIP})`);
  await until(() => page.get('trail.state') === 'done', 'scia');
  page.advance(61000);
  await page.tick();
  await until(() => page.get('trail.rows.length') === 7, 'righe unite');
  assert.equal(page.get('trail.ext.state'), 'ok');
  assert.match(page.get(`liveParts(${SHIP})['trail-info']`), / · fino alle \d\d:\d\d da Open Waters AIS$/);
  // server di prima (nessun ext): la riga come prima
  const old = startPage({ manualTime: T0, raf: false, routes: extRoutes(() => TRACK) });
  await until_(old);
  old.get(`select(${SHIP})`);
  await until(() => old.get('trail.state') === 'done', 'scia');
  assert.equal(old.get('trail.ext'), null);
  assert.match(old.get(`liveParts(${SHIP})['trail-info']`), /^4 punti negli ultimi 3\d min$/);
});
