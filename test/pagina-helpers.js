// Pagina (boatradar.html) in un contesto vm con Leaflet, DOM, fetch e orologio finti, per i test della pagina che
// riguardano la rete (test/pagina-backend.test.js). Stesso approccio di test/pagina-vm.test.js, che resta com'è, con in
// più: config.js (window.BOATRADAR_APIS), sessionStorage, fetch che può fallire, non rispondere (con AbortController) o
// rispondere con un errore HTTP, ora della pagina che corre come i timer (TIME_SCALE volte più veloce), registro dei
// setTimeout di tick() (i tentativi dopo un errore), scheda nascosta o visibile (setHidden, con l'evento
// visibilitychange), navigator.onLine (page.ctx.navigator) ed eventi di window (fire, per esempio 'online').
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'boatradar.html'), 'utf8');
const pageScript = html.split('<script src="public/ais-logic.js"></script>')[1].split('<script>')[1].split('</script>')[0];
const logicScript = fs.readFileSync(path.join(ROOT, 'public/ais-logic.js'), 'utf8');
const TIME_SCALE = 10;   // timer e ora della pagina 10 volte più veloci: 8 s di timeout = 0,8 s veri

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await sleep(5); }
  throw new Error('timeout in attesa di: ' + what);
}

// Avvia la pagina. config = proprietà di window scritte da config.js (es. { BOATRADAR_APIS: [...] }); session = contenuto
// iniziale di sessionStorage, oppure 'throw' per un sessionStorage che lancia (Safari privato); routes(url, pageNow) →
// { body, delay, status, headers } | { fail: true } (rete giù) | { hang: true } (nessuna risposta) | undefined (404). delay in ms
// veri. Ogni richiesta registrata ha url, at (ora della pagina alla partenza), outcome e end (ora della pagina alla fine).
// timeScale: quante volte l'ora e i timer della pagina corrono più veloci di quelli veri (TIME_SCALE; di più per i test
// che devono far passare minuti, come il ritorno al server principale dopo 5 min).
// media: risposte di matchMedia per query (es. { '(pointer: coarse)': true }); size e project: dimensioni e proiezione
// della mappa finta (punto 10, scelta tra navi sovrapposte); unproject (facoltativo): l'inversa, per containerPointToLatLng
// (senza, { lat: null, lng: null }: gruppo 5, revisione 11, la pastiglia di una pila spostata dalla selezionata).
// local: contenuto iniziale di localStorage (page.local, Map), oppure 'throw' per un localStorage che lancia (punto 9,
// filtri salvati). Gli elementi registrano i loro listener (addEventListener) e page.fireEl(id, type, event) li chiama;
// setAttribute li scrive in el.attributes.
// Punti 13, 63, 42 (animazione dei marker): manualTime = ora iniziale della pagina (ms) che resta ferma finché il test
// non la cambia (page.setNow, page.advance; Date.now e performance.now la seguono; i timer restano veri); raf = coda di
// requestAnimationFrame (vera di default con manualTime): page.frame() esegue i callback in coda. Senza raf la pagina
// non ha requestAnimationFrame e l'animazione resta spenta (marker all'ultimo segnale, come prima dei punti 13 e 42).
// zoom: zoom iniziale della mappa finta (page.setZoom); bounds: area visibile {w, s, e, n} (getBounds, anche pad());
// canvas: oggetto restituito da L.canvas() (default {}, senza _redraw). page.moves() conta le setLatLng dei marker.
// Punto 71 (pannello con l'elenco): viewport = window.innerWidth/innerHeight (default: size); rects = getBoundingClientRect
// iniziali per id (es. { header: { bottom: 96 } }), prima che parta la pagina; document.body.classList vero
// (page.bodyClasses); document.documentElement e style.setProperty (variabili CSS, page.cssVar); el.querySelector e
// el.contains per i figli [data-mmsi="N"] scritti in innerHTML (page.child; un innerHTML nuovo li scollega:
// isConnected false); map.panBy registrato in page.map.pans (panBy([0, 0]) e stop() mandano moveend, come Leaflet);
// page.dispatch passa anche key e altri campi dell'evento.
// I setTimeout dell'animatore (animWake della pagina, quando il prossimo passo è lontano più di ~100 ms) con ora manuale
// seguono l'ora della pagina: page.frame() esegue prima quelli scaduti (che chiedono un requestAnimationFrame) e poi i
// fotogrammi in coda; page.rafPending() conta fotogrammi e risvegli in coda (i «cicli» vivi).
// matchMedia(q) restituisce { matches, addEventListener('change'), addListener }; page.setMedia(q, v) cambia la
// risposta e manda l'evento change, come il browser (es. prefers-reduced-motion cambiato nelle impostazioni).
// Punti 25 e 24 (link e «Segui»): href = indirizzo della pagina (crea location e history.replaceState; ogni indirizzo
// scritto da replaceState in page.urls, e location lo segue; senza href la pagina non ha né location né history, come
// in alcuni contesti di test); nav = proprietà in più di navigator (es. share e clipboard finti); trackView: setView
// aggiorna getCenter e zoom della mappa finta (page.setCenter per cambiarli a mano).
// Lotto C (punti 21, 66, 56): headers della risposta nelle routes (es. { 'X-Server-Time': now => now() }, letti con
// res.headers.get); page.setBounds({w, s, e, n}) cambia l'area visibile della mappa finta (getBounds e pad()).
// Lotto A (media-3, punti 20, 65, 45): L.polyline, L.circleMarker e L.layerGroup finti (page.layers, ognuno con kind,
// latlngs, options e inMap = in mappa) e map.createPane/getPane (page.map.panes, con lo zIndex scritto in style).
// Lotto A (media-4, punto 19): L.rectangle finto (kind 'rectangle', latlngs = i due angoli).
// Lotto B (media-4, punto 47): L.polygon e L.circle finti (page.layers) e map.fitBounds (registrato in page.map.views).
// Lotto B (media-3, punti 28, 48): notification = { permission, log } mette Notification nel contesto (senza: assente, come in
// un browser che non la ha): permission è quella di Notification.permission (il test la può cambiare), requestPermission()
// scrive 'request' in log e risponde con permission, ogni new Notification(title, options) scrive { title, ...options }.
// Gruppo 5, lotto A (punto 54): eventSource = true mette EventSource nel contesto (senza: assente, come in un browser che non
// lo ha): ogni new EventSource(url) va in page.sources con url, closed e i listener; source.emit(type, data) manda un evento
// (data in JSON come il server), source.fail() un errore (onerror e listener 'error').
// Voci 29, 67, 40 (Vicino a me e bussola): geo = null (default: navigator senza geolocation, come prima) o {} → navigator.geolocation
// finto: watchPosition(ok, err, opts) registrato in page.geo.watches (ritorna l'id), clearWatch(id) in page.geo.cleared,
// getCurrentPosition in page.geo.once; page.geo.fix({ latitude, longitude, accuracy, speed }, t?) chiama gli ok attivi con
// { coords, timestamp }, page.geo.fail(code) gli err con { code, message }. orientation = null (nessun DeviceOrientationEvent)
// o { ios, perm, absolute }: classe DeviceOrientationEvent (requestPermission solo con ios, in page.orient.log) e
// ondeviceorientationabsolute su window con absolute. screenAngle → window.screen.orientation.angle. isSecureContext vero
// (secure: false per provare il contesto non sicuro). page.fire(type, data) passa anche i campi di data all'evento.
function startPage({ eventSource = false, notification = null, routes, config = {}, session = {}, local = {}, timeScale = TIME_SCALE, media = {},
  geo = null, orientation = null, screenAngle = null, secure = true,
  size = { x: 1000, y: 800 }, project = ll => ({ x: 500 + (ll.lng - 11) * 1e5, y: 400 - (ll.lat - 44) * 1e5 }),
  manualTime = null, raf = manualTime != null, zoom = 6, bounds = { w: 10, s: 43, e: 12, n: 45 }, canvas = () => ({}),
  viewport = { w: size.x, h: size.y }, rects = {}, href = null, nav = {}, trackView = false, unproject = null }) {
  const realStart = Date.now();
  let manual = manualTime;
  const pageNow = () => (manual != null ? manual : realStart + (Date.now() - realStart) * timeScale);
  let moves = 0;   // setLatLng dei marker (page.moves)
  let fronts = 0;  // bringToFront dei marker: marker.front = numero d'ordine dell'ultimo (più alto = disegnato sopra)
  const elements = new Map();
  const listeners = new Map();   // eventi di document (per visibilitychange)
  const winListeners = new Map();   // eventi di window (per online)
  // listener di document (keydown di Esc): docListeners in ordine di registrazione, con capture
  const docListeners = [];
  const bodyClasses = new Set();
  const document = { activeElement: null, hidden: false, getElementById: id => el(id), querySelector: sel => el(sel),
    body: { classList: { add: c => bodyClasses.add(c), remove: c => bodyClasses.delete(c), contains: c => bodyClasses.has(c),
      toggle: (c, on = !bodyClasses.has(c)) => (on ? bodyClasses.add(c) : bodyClasses.delete(c), on) } },
    get documentElement() { return el('html'); },
    addEventListener(type, fn, opts) {
      if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn);
      docListeners.push({ type, fn, capture: opts === true || !!opts?.capture });
    },
    // evento su document (gruppo 5: boatradar:unita), ai listener registrati per quel tipo
    dispatchEvent(e) { for (const l of [...docListeners]) if (l.type === e.type) l.fn(e); return true; } };
  // style con setProperty/getPropertyValue (variabili CSS), metodi non enumerabili
  const newStyle = () => Object.defineProperties({}, {
    setProperty: { value(k, v) { this[k] = String(v); } }, getPropertyValue: { value(k) { return this[k] ?? ''; } },
    removeProperty: { value(k) { delete this[k]; } } });
  // figlio [data-mmsi="N"] di un elemento (riga dell'elenco del punto 71): uno per innerHTML scritto
  const childOf = (parent, mmsi) => {
    const key = parent.gen + ':' + mmsi;
    if (!parent.children.has(key)) {
      const gen = parent.gen;
      parent.children.set(key, { parentEl: parent, dataset: { mmsi: String(mmsi) }, get isConnected() { return parent.gen === gen; },
        getClientRects: () => [{}], focus() { document.activeElement = this; }, closest(sel) { return sel.includes('data-mmsi') ? this : null; } });
    }
    return parent.children.get(key);
  };
  const el = id => {
    // listeners: gestori registrati con addEventListener (dispatch li chiama); attributes: setAttribute/getAttribute
    if (!elements.has(id)) elements.set(id, { id, style: newStyle(), dataset: {}, textContent: '', html: '', gen: 0, children: new Map(),
      get innerHTML() { return this.html; }, set innerHTML(v) { this.html = String(v); this.gen++; this.children.clear(); },
      open: true, value: '', hidden: false,
      isConnected: true, listeners: [], addEventListener(type, fn) { this.listeners.push({ type, fn }); },
      attributes: {}, setAttribute(k, v) { this.attributes[k] = String(v); }, getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; },
      removeAttribute(k) { delete this.attributes[k]; }, scrollIntoView() {},
      focus() { document.activeElement = this; }, getClientRects: () => [{}],
      contains(x) { return x === this || (!!x && x.parentEl === this && x.isConnected); },
      querySelector(sel) { const m = /\[data-mmsi="(\d+)"\]/.exec(sel); return m && this.html.includes(`data-mmsi="${m[1]}"`) ? childOf(this, m[1]) : null; },
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, ...rects[id] }) });
    return elements.get(id);
  };
  // tasto premuto con il focus su target (default document.activeElement): prima i listener con capture, poi gli altri,
  // fermandosi a stopPropagation; restituisce l'evento (defaultPrevented)
  const keydown = (key, target = document.activeElement) => {
    const e = { key, target, defaultPrevented: false, stopped: false,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } };
    for (const capture of [true, false]) for (const l of docListeners) if (l.type === 'keydown' && l.capture === capture && !e.stopped) l.fn(e);
    return e;
  };
  const requests = [];
  class PageDate extends Date {
    constructor(...a) { super(...(a.length ? a : [pageNow()])); }
    static now() { return pageNow(); }
  }
  // Come in Leaflet 1.9.4, ogni ridisegno (redraw, setLatLng, setStyle) e ogni fine zoom (page.setZoom) riproietta il
  // marker: qui, per ShipMarker, ricalcola _spec come fa il suo _project (lotto A: pick() e _containsPoint leggono _spec)
  const reproject = m => { if (typeof m.computeSpec === 'function') m._spec = m.computeSpec(); return m; };
  class FakeMarker {
    constructor(latlng, options) { this.latlng = latlng; this.options = { ...options }; }
    on() { return this; } addTo() { return this; } bringToFront() { this.front = ++fronts; return this; } redraw() { return reproject(this); }
    bindTooltip() { return this; } closeTooltip() { return this; } setLatLng(ll) { moves++; this.latlng = ll; return reproject(this); }
    setStyle(s) { Object.assign(this.options, s); return reproject(this); }
    getLatLng() { return { lat: this.latlng[0], lng: this.latlng[1] }; } remove() {}
  }
  // Mappa finta: eventi registrati (fire), dimensioni size e proiezione project(latlng) → punto del contenitore;
  // popup: uno aperto alla volta, popupopen e popupclose come Leaflet
  const mapHandlers = new Map();
  // views: argomenti di ogni setView (il primo è la vista iniziale della pagina)
  const views = [];
  let zoomNow = zoom, centerNow = { lat: 44, lng: 11 };
  const box = { getEast: () => bounds.e, getWest: () => bounds.w, getSouth: () => bounds.s, getNorth: () => bounds.n };
  const setBounds = b => { bounds = { ...b }; };
  // panBy e stop come Leaflet 1.9.4: panBy([0, 0]) manda solo moveend; stop() (setZoom → setView → panBy([0, 0])) manda
  // sempre un moveend, anche a mappa ferma (page.map.stops conta le chiamate)
  const panes = new Map();   // lotto A: pane creati con createPane (page.map.panes: nome → { style })
  const map = { views, pans: [], stops: 0, panes,
    createPane(name) { const p = { name, style: {} }; panes.set(name, p); return p; }, getPane: name => panes.get(name),
    panBy(...a) { const o = a[0] || [0, 0]; if (!o[0] && !o[1]) return this.fire('moveend'); this.pans.push(a); return this; },
    stop() { this.stops++; return this.fire('moveend'); },
    setView(...a) {
      views.push(a);
      if (trackView) {
        const c = a[0], ll = Array.isArray(c) ? { lat: c[0], lng: c[1] } : { lat: c.lat, lng: c.lng };
        if (Number.isFinite(ll.lat) && Number.isFinite(ll.lng)) centerNow = ll;
        if (Number.isFinite(a[1])) zoomNow = a[1];
      }
      return this;
    },
    invalidateSize() {}, getZoom: () => zoomNow,
    fitBounds(b, o) { views.push(['fitBounds', b, o]); return this; },   // lotto B (media-4): «Vedi» di una zona
    on(ev, fn) { for (const e of ev.split(' ')) mapHandlers.set(e, [...(mapHandlers.get(e) || []), fn]); return this; },
    fire(ev, data = {}) { for (const fn of mapHandlers.get(ev) || []) fn({ type: ev, target: map, ...data }); return this; },
    getCenter: () => ({ ...centerNow }),
    getBounds: () => ({ ...box, pad: () => ({ ...box }) }),
    getSize: () => ({ x: size.x, y: size.y }),
    latLngToContainerPoint: ll => project(Array.isArray(ll) ? { lat: ll[0], lng: ll[1] } : ll),
    mouseEventToContainerPoint: ev => ({ x: ev.clientX, y: ev.clientY }),
    containerPointToLatLng: p => (unproject ? unproject(Array.isArray(p) ? { x: p[0], y: p[1] } : p) : { lat: null, lng: null, point: p }),
    _popup: null,
    // gruppo 6: controllo dell'attribuzione come Leaflet (addAttribution / removeAttribution contano le volte); page.map.attribution()
    attributionControl: { counts: new Map(),
      addAttribution(t) { if (t) this.counts.set(t, (this.counts.get(t) || 0) + 1); return this; },
      removeAttribution(t) { if (this.counts.has(t)) { const n = this.counts.get(t) - 1; if (n > 0) this.counts.set(t, n); else this.counts.delete(t); } return this; } },
    attribution() { return [...this.attributionControl.counts.keys()]; },
    closePopup() { const p = this._popup; if (p) { this._popup = null; this.fire('popupclose', { popup: p }); } return this; } };
  const canvasOptions = [];
  // Lotto A: strati finti. Un layer registra opzioni e coordinate; addTo(map) o group.addLayer lo mettono in mappa
  const layers = [];
  function newLayer(kind, latlngs, options = {}) {
    const l = { kind, latlngs, options: { ...options }, onMap: false, group: null,
      get inMap() { return this.onMap || (!!this.group && this.group.onMap && this.group.layers.has(this)); },
      addTo(m) { if (m && m.layers) m.addLayer(this); else this.onMap = true; return this; },
      remove() { this.onMap = false; this.group?.layers.delete(this); return this; },
      setLatLngs(ll) { this.latlngs = ll; return this; }, setLatLng(ll) { this.latlngs = ll; return this; },
      getLatLng() { const c = this.latlngs; return Array.isArray(c) ? { lat: c[0], lng: c[1] } : c; },
      setStyle(o) { Object.assign(this.options, o); return this; }, on() { return this; }, bindTooltip() { return this; },
      bringToFront() { return this; }, redraw() { return this; } };
    layers.push(l);
    return l;
  }
  function newGroup() {
    const g = { kind: 'group', layers: new Set(), onMap: false,
      addLayer(l) { l.group = g; g.layers.add(l); return g; }, removeLayer(l) { g.layers.delete(l); return g; },
      clearLayers() { g.layers.clear(); return g; }, getLayers: () => [...g.layers], eachLayer(fn) { for (const l of g.layers) fn(l); return g; },
      addTo() { g.onMap = true; return g; }, remove() { g.onMap = false; return g; } };
    layers.push(g);
    return g;
  }
  // Popup finto: content è l'HTML passato a setContent; l'elemento registra i listener e trova le righe data-pick
  class FakePopup {
    constructor(options = {}) { this.options = { ...options }; this.listeners = []; }
    setLatLng(ll) { this.latlng = ll; return this; }
    setContent(c) { this.content = c; return this; }
    openOn(m) { m.closePopup(); m._popup = this; m.fire('popupopen', { popup: this }); return this; }
    isOpen() { return map._popup === this; }
    rows() { return [...String(this.content).matchAll(/data-pick="(\d+)"/g)].map(x => x[1]); }
    getElement() {
      if (!this.el) {
        const popup = this, rows = new Map();
        const row = mmsi => { if (!rows.has(mmsi)) rows.set(mmsi, { dataset: { pick: mmsi },
          closest: sel => (sel.includes('data-pick') ? rows.get(mmsi) : null),
          focus() { document.activeElement = this; } }); return rows.get(mmsi); };
        // × del popup (Leaflet: a.leaflet-popup-close-button) con i suoi attributi; pulsante «e altre N» (data-more)
        const closeButton = { attributes: {}, setAttribute(k, v) { this.attributes[k] = String(v); } };
        const more = { closest: sel => (sel.includes('data-more') ? more : null), focus() { document.activeElement = this; } };
        this.el = { addEventListener: (type, fn) => popup.listeners.push({ type, fn }),
          querySelector: sel => (sel.includes('close-button') ? closeButton
            : sel.includes('pickrow') && popup.rows().length ? row(popup.rows()[0]) : null),
          contains: x => [...rows.values()].includes(x) || x === more, row, closeButton, more };
      }
      return this.el;
    }
    // clic vero su una riga (delegazione: il listener è sull'elemento del popup)
    clickRow(mmsi) { const target = this.getElement().row(String(mmsi)); for (const l of this.listeners) if (l.type === 'click') l.fn({ target }); }
    // clic sul pulsante «e altre N: avvicina la mappa»
    clickMore() { const target = this.getElement().more; for (const l of this.listeners) if (l.type === 'click') l.fn({ target }); }
  }
  // opzioni passate a L.map e a L.control.zoom (titoli dei pulsanti di zoom)
  const mapOptions = [], zoomOptions = [];
  const L = { map: (id, o) => { mapOptions.push(o); return map; }, tileLayer: (url, o) => newLayer('tile', url, o),
    canvas: o => { canvasOptions.push(o); return canvas(); },
    control: { zoom: o => { zoomOptions.push(o); return { addTo() { return this; } }; } },
    popup: o => new FakePopup(o), Util: { wrapNum: x => x },
    // L.bounds(a, b) come Leaflet: rettangolo { min, max } fra due punti (ShipMarker._updateBounds, test/pagina-confini.test.js)
    bounds: (a, b) => ({ min: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }, max: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) } }),
    // lotto B (media-4, punto 47): zone disegnate (page.layers: kind 'polygon' con i vertici [lat, lon], 'zcircle' con il
    // centro e il raggio in options.radius)
    polygon: (latlngs, o) => newLayer('polygon', latlngs, o),
    circle: (ll, o) => newLayer('zcircle', ll, o),
    // lotto A (media-3, punti 20, 65, 45): linee della scia, pallini delle navi sparite e loro gruppo (page.layers: tutti
    // quelli creati; inMap = sulla mappa o in un gruppo sulla mappa)
    polyline: (latlngs, o) => newLayer('polyline', latlngs, o),
    // lotto A (media-4, punto 19): celle della copertura ([[s, w], [n, e]])
    rectangle: (bounds, o) => newLayer('rectangle', bounds, o),
    circleMarker: (ll, o) => newLayer('circle', ll, o),
    // Piano 37 e 69: date dei segni ogni 24 h sulla linea verso il porto (kind 'marker', HTML in options.icon.options.html)
    marker: (ll, o) => newLayer('marker', ll, o),
    divIcon: o => ({ options: { ...o } }),
    layerGroup: () => newGroup(),
    CircleMarker: { extend(proto) { class M extends FakeMarker {} Object.assign(M.prototype, proto); return M; } } };
  const abortError = () => Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
  const fetch = (url, opts = {}) => {
    const req = { url, at: pageNow(), outcome: 'in corso' };
    requests.push(req);
    const r = routes(url, pageNow);
    return new Promise((resolve, reject) => {
      const signal = opts.signal;
      if (signal?.aborted) { req.outcome = 'annullata'; req.end = pageNow(); return reject(abortError()); }
      signal?.addEventListener('abort', () => { req.outcome = 'annullata'; req.end = pageNow(); reject(abortError()); });
      if (r?.hang) return;
      setTimeout(() => {
        if (signal?.aborted) return;
        req.end = pageNow();
        if (r?.fail) { req.outcome = 'rete'; return reject(new TypeError('Failed to fetch')); }
        const status = r ? r.status || 200 : 404;
        req.outcome = status;
        // intestazioni della risposta (lotto C: X-Server-Time), nomi senza distinzione di maiuscole; valore o funzione(pageNow)
        const hdrs = Object.fromEntries(Object.entries(r?.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
        const headers = { get: k => { const v = hdrs[String(k).toLowerCase()]; return v == null ? null : String(typeof v === 'function' ? v(pageNow) : v); } };
        resolve({ ok: status < 400, status, headers, json: async () => (r && status < 400 ? (typeof r.body === 'function' ? r.body(pageNow) : r.body) : null) });
      }, r?.delay || 0);
    });
  };
  const storage = new Map(Object.entries(session === 'throw' ? {} : session));
  const boom = () => { throw new Error('SecurityError: sessionStorage non disponibile'); };
  const sessionStorage = session === 'throw' ? { getItem: boom, setItem: boom, removeItem: boom }
    : { getItem: k => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k) };
  const localMap = new Map(Object.entries(local === 'throw' ? {} : local));
  const boomLocal = () => { throw new Error('SecurityError: localStorage non disponibile'); };
  const localStorage = local === 'throw' ? { getItem: boomLocal, setItem: boomLocal, removeItem: boomLocal }
    : { getItem: k => (localMap.has(k) ? localMap.get(k) : null), setItem: (k, v) => localMap.set(k, String(v)), removeItem: k => localMap.delete(k) };
  // matchMedia: un oggetto per query, con i listener di change
  const mediaLists = new Map();
  const mediaList = q => {
    if (!mediaLists.has(q)) {
      const l = { media: q, listeners: [], get matches() { return !!media[q]; },
        addEventListener(type, fn) { if (type === 'change') this.listeners.push(fn); }, addListener(fn) { this.listeners.push(fn); } };
      mediaLists.set(q, l);
    }
    return mediaLists.get(q);
  };
  const setMedia = (q, v) => { media[q] = v; for (const fn of mediaList(q).listeners) fn({ matches: !!v, media: q }); };
  const retryTimers = new Set();   // setTimeout(tick, …) in attesa
  const allTimers = new Set();
  // registro di ogni setTimeout della pagina (non i risvegli dell'animatore): { fn, ms, ran, cleared }, per i test che
  // devono provare che un timer è stato annullato e non solo che la sua callback non ha fatto niente (page.timers)
  const timerLog = new Map();
  let stopped = false;             // stop(): pagina chiusa, nessun timer parte più (il test può finire)
  // coda di requestAnimationFrame (raf): id → callback, eseguiti da page.frame()
  const rafQueue = new Map();
  let rafId = 0;
  // risvegli dell'animatore con ora manuale: id → { due, fn }
  const animTimers = new Map();
  let animTimerId = 0;
  const rafApi = raf ? {
    requestAnimationFrame: fn => { if (stopped) return 0; rafQueue.set(++rafId, fn); return rafId; },
    cancelAnimationFrame: id => { rafQueue.delete(id); },
  } : {};
  // location e history (solo con href): replaceState scrive l'indirizzo in urls e aggiorna location
  const urls = [];
  const locationOf = u => { const x = new URL(u); return { href: x.href, origin: x.origin, pathname: x.pathname, search: x.search, hash: x.hash }; };
  const loc = href ? locationOf(href) : null;
  const history = href ? { state: null, replaceState(state, _title, url) {
    urls.push(String(url));
    this.state = state;
    Object.assign(loc, locationOf(new URL(String(url), loc.href).href));
  } } : null;
  const Notification = notification && class {
    constructor(title, options = {}) { Object.assign(this, options, { title }); notification.log.push({ title, ...options }); }
    static get permission() { return notification.permission; }
    static requestPermission() { notification.log.push('request'); return Promise.resolve(notification.permission); }
    close() {}
  };
  // Voci 29, 67, 40: geolocalizzazione e sensori finti
  const geoWatches = [], geoCleared = [], geoOnce = [];
  const geoState = { watches: geoWatches, cleared: geoCleared, once: geoOnce };
  if (geo) {
    let wid = 0;
    geoState.fix = (c, t = pageNow()) => { for (const w of geoWatches) if (!geoCleared.includes(w.id)) w.ok({ coords: { accuracy: 10, speed: null, ...c }, timestamp: t }); };
    geoState.fail = code => { for (const w of geoWatches) if (!geoCleared.includes(w.id)) w.err?.({ code, message: 'errore ' + code }); };
    geoState.api = { watchPosition(ok, err, opts) { const id = ++wid; geoWatches.push({ id, ok, err, opts }); return id; },
      clearWatch(id) { geoCleared.push(id); }, getCurrentPosition(ok, err, opts) { geoOnce.push({ ok, err, opts }); } };
  }
  const orient = { log: [] };
  const OrientationEvent = orientation && class DeviceOrientationEvent {
    constructor(type, init = {}) { this.type = type; Object.assign(this, init); }
    static get requestPermission() {
      return orientation.ios ? () => { orient.log.push('request'); return Promise.resolve(orientation.perm || 'granted'); } : undefined;
    }
  };
  const sources = [];
  const EventSource = eventSource && class {
    constructor(url) { this.url = String(url); this.closed = false; this.listeners = []; this.onerror = null; sources.push(this); }
    addEventListener(type, fn) { this.listeners.push({ type, fn }); }
    close() { this.closed = true; }
    emit(type, data) { for (const l of this.listeners) if (l.type === type) l.fn({ type, data: JSON.stringify(data), lastEventId: '' }); }
    // fail({ refused: true }): risposta rifiutata (503, 409), readyState 2 come nel browser; senza, un errore di rete (0)
    fail({ refused = false } = {}) {
      this.readyState = refused ? 2 : 0;
      const e = { type: 'error' }; this.onerror?.(e); for (const l of this.listeners) if (l.type === 'error') l.fn(e);
    }
  };
  const ctx = vm.createContext({
    isSecureContext: secure, ...(OrientationEvent && { DeviceOrientationEvent: OrientationEvent }),
    ...(screenAngle != null && { screen: { orientation: { angle: screenAngle } } }),
    ...(href && { location: loc, history }), ...(Notification && { Notification }), ...(EventSource && { EventSource }),
    ...rafApi, performance: { now: () => pageNow() },
    console, URLSearchParams, URL, Promise, Map, Set, Math, JSON, Number, String, Array, Object, Error, TypeError,
    AbortController, Date: PageDate, fetch, L, document, sessionStorage, Event,
    setTimeout: (fn, ms, ...a) => {
      if (stopped) return 0;
      if (manual != null && fn === ctx.animWake) { animTimers.set(--animTimerId, { due: pageNow() + (ms || 0), fn }); return animTimerId; }
      const isTick = fn === ctx.tick;
      const rec = { fn, ms, ran: false, cleared: false };
      const id = setTimeout((...b) => { retryTimers.delete(id); allTimers.delete(id); if (!stopped) { rec.ran = true; fn(...b); } }, (ms || 0) / timeScale, ...a);
      allTimers.add(id);
      timerLog.set(id, rec);
      if (isTick) retryTimers.add(id);
      return id;
    },
    clearTimeout: id => {
      if (animTimers.delete(id)) return;
      const rec = timerLog.get(id);
      if (rec && !rec.ran) rec.cleared = true;
      retryTimers.delete(id); allTimers.delete(id); clearTimeout(id);
    },
    setInterval: () => 0,   // gli aggiornamenti periodici li fa il test chiamando tick()
    ResizeObserver: class { observe() {} }, matchMedia: q => mediaList(q),
    localStorage, navigator: { ...nav, ...(geo && { geolocation: geoState.api }) }, innerWidth: viewport.w, innerHeight: viewport.h,
    addEventListener(type, fn) { if (!winListeners.has(type)) winListeners.set(type, []); winListeners.get(type).push(fn); },
    removeEventListener(type, fn) { const l = winListeners.get(type); if (l) winListeners.set(type, l.filter(x => x !== fn)); },
  });
  ctx.window = ctx;
  if (orientation?.absolute) ctx.ondeviceorientationabsolute = null;
  Object.assign(ctx, config);
  vm.runInContext(logicScript, ctx);
  vm.runInContext(pageScript, ctx);
  const get = expr => vm.runInContext(expr, ctx);
  const status = () => el('status').textContent;
  const stop = () => { stopped = true; for (const id of allTimers) clearTimeout(id); allTimers.clear(); rafQueue.clear(); animTimers.clear(); };
  // un fotogramma: prima i risvegli dell'animatore scaduti, poi i callback in coda adesso (quelli che chiedono un altro
  // fotogramma vanno al prossimo); restituisce quanti callback di requestAnimationFrame ha eseguito
  const frame = () => {
    for (const [id, t] of [...animTimers]) if (t.due <= pageNow()) { animTimers.delete(id); t.fn(); }
    const list = [...rafQueue.values()]; rafQueue.clear(); for (const fn of list) fn(pageNow()); return list.length;
  };
  // scheda nascosta o di nuovo visibile, come fa il browser: document.hidden e poi l'evento visibilitychange
  const setHidden = hidden => { document.hidden = hidden; for (const fn of listeners.get('visibilitychange') || []) fn({ type: 'visibilitychange' }); };
  // evento di window, come lo manda il browser (es. 'online' quando torna la rete)
  const fire = (type, data = {}) => { for (const fn of [...(winListeners.get(type) || [])]) fn({ type, ...data }); };
  // evento sull'elemento id (es. 'click' o 'change' delegati su #legend): event è il resto dell'evento (target…)
  const fireEl = (id, type, event = {}) => { for (const l of el(id).listeners) if (l.type === type) l.fn({ type, preventDefault() {}, ...event }); };
  // evento su un elemento (es. 'input' o 'keydown' sul campo di ricerca): chiama i gestori registrati, restituisce
  // l'evento (defaultPrevented) e i valori restituiti dai gestori (results, per aspettare quelli asincroni)
  const dispatch = (id, type, extra = {}) => {
    const e = { type, target: el(id), defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...extra };
    e.results = el(id).listeners.filter(l => l.type === type).map(l => l.fn(e));
    return e;
  };
  const cssVar = name => el('html').style[name];
  return { ctx, el, get, requests, dispatch, stop, bodyClasses, cssVar, child: childOf, frame, rafPending: () => rafQueue.size + animTimers.size, rafOnly: () => rafQueue.size,
    animTimers: () => [...animTimers.values()].map(t => t.due - pageNow()), setMedia, moves: () => moves,
    setNow: t => { manual = t; }, setBounds, advance: ms => { manual += ms; }, setZoom: z => { zoomNow = z; for (const m of get('markers').values()) reproject(m.marker); }, setCenter: c => { centerNow = c; },
    sources, urls, location: loc, history, storage, local: localMap, fireEl, retryTimers, pageNow,
    timers: fn => [...timerLog.values()].filter(t => !fn || t.fn === fn), status, setHidden, fire, tick: () => ctx.tick(), markers: () => get('markers'),
    geo: geoState, orient, winListeners: type => (winListeners.get(type) || []).length, map, canvasOptions, mapOptions, zoomOptions, keydown, document, layers,
    waitStatus: (re, what = String(re), ms) => until(() => re.test(status()), `${what} (stato: «${status()}»)`, ms) };
}

module.exports = { startPage, until, sleep, TIME_SCALE };
