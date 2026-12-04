// Open Waters AIS via REST (Piano, punti 88.2 e 90): la fonte del mondo del server di riserva (Render) quando aisstream non
// c'è più. Niente stream (i due stream del token sono per la VM, punto 88.1): solo GET /v1/vessels per le aree che le pagine
// stanno guardando, a celle fisse, con al massimo una richiesta per cella ogni cellMs e perMin richieste al minuto in tutto
// (Open Waters ne permette 120 al minuto per indirizzo; Render condivide l'indirizzo con altri servizi).
// Documentazione: https://openwaters.io/api/ais/ (bbox = minLat,minLon,maxLat,maxLon; risposta GeoJSON con mmsi, name,
// type, cog, sog, heading, nav_status, seen RFC 3339, msg_type; i campi non trasmessi sono assenti; richieste anonime
// entro 100 gradi quadrati per area: celle da 10° × 10°; User-Agent obbligatorio con app, versione e contatto).
// Classe pura con fetch e ora iniettabili, senza timer: server.js chiama want() dalle viste e tick() ogni secondo.

const CELL_DEG = 10;            // 10° × 10° = 100 gradi quadrati, il massimo anonimo per area
const DEFAULTS = Object.freeze({ cellMs: 60_000, wantMs: 5 * 60_000, perMin: 60, maxCells: 12, maxInFlight: 4,
  timeoutMs: 15_000, pauseMs: 60_000, authPauseMs: 10 * 60_000 });

// Celle (indici di una griglia da CELL_DEG gradi, angolo −90, −180) che coprono il riquadro [w, s, e, n] della vista (w > e
// = attraverso l'antimeridiano). null = riquadro non valido. Oltre max celle (vista ampia) le max celle più vicine al centro
// della vista (revisione 1: prima nessuna, e la pagina mostrava la mappa vuota con «Allarga la vista»).
function cellsFor(box, max = DEFAULTS.maxCells) {
  if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite)) return null;
  const [w, s, e, n] = box;
  if (s > n) return [];
  const rows = Math.floor(180 / CELL_DEG), cols = Math.floor(360 / CELL_DEG);
  const row = lat => Math.min(rows - 1, Math.max(0, Math.floor((lat + 90) / CELL_DEG)));
  const col = lon => Math.min(cols - 1, Math.max(0, Math.floor((lon + 180) / CELL_DEG)));
  const r0 = row(s), r1 = row(n);
  const colList = [];
  if (w <= e) for (let c = col(w); c <= col(e); c++) colList.push(c);
  else { for (let c = col(w); c < cols; c++) colList.push(c); for (let c = 0; c <= col(e); c++) colList.push(c); }
  const out = [];
  for (let r = r0; r <= r1; r++) for (const c of colList) out.push(r * cols + c);
  if (out.length <= max) return out;
  // centro della vista in coordinate di cella (colonne srotolate attraverso l'antimeridiano)
  const ew = w <= e ? e : e + 360, cLat = (s + n) / 2, cLon = (w + ew) / 2;
  const dist = id => {
    const r = Math.floor(id / cols), c = id % cols;
    const lat = (r + 0.5) * CELL_DEG - 90;
    let lon = (c + 0.5) * CELL_DEG - 180;
    let dl = Math.abs(lon - cLon) % 360; if (dl > 180) dl = 360 - dl;
    return (lat - cLat) ** 2 + dl ** 2;
  };
  return out.map(id => [dist(id), id]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, max).map(x => x[1]);
}
// bbox di Open Waters di una cella: minLat,minLon,maxLat,maxLon
function cellBbox(id) {
  const cols = Math.floor(360 / CELL_DEG), r = Math.floor(id / cols), c = id % cols;
  return [r * CELL_DEG - 90, c * CELL_DEG - 180, (r + 1) * CELL_DEG - 90, (c + 1) * CELL_DEG - 180].join(',');
}

// Feature di /v1/vessels → messaggio nel formato di aisstream per handle() di server.js, con l'ora vera della posizione.
// null se non è una nave con MMSI, coordinate e ora validi. Classe dal tipo dell'ultimo messaggio (msg_type, nome di
// aisstream o numero ITU): 18, 19, 24 = classe B, 27 = lungo raggio, il resto classe A. Valori mancanti → valori AIS di
// «non disponibile» (velocità 102,3, rotta 360, prua 511, stato 15, accostata −128), che handle() trasforma in null.
const B_TYPES = new Set(['StandardClassBPositionReport', 'ExtendedClassBPositionReport', 'StaticDataReport', '18', '19', '24']);
const LR_TYPES = new Set(['LongRangeAisBroadcastMessage', '27']);
function toMessage(f, now = Date.now()) {
  const p = f && typeof f === 'object' ? f.properties || {} : {};
  const mmsi = Number(p.mmsi ?? f?.id);
  if (!Number.isInteger(mmsi) || mmsi <= 0 || mmsi > 999999999) return null;
  if (p.kind != null && p.kind !== 'vessel') return null;
  const c = f.geometry?.type === 'Point' ? f.geometry.coordinates : null;
  const lon = c?.[0], lat = c?.[1];
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const seen = typeof p.seen === 'string' ? Date.parse(p.seen) : NaN;
  // revisione 1: oltre 60 s nel futuro = ora non credibile (scartata); entro 60 s riportata ad adesso, così una richiesta
  // dopo non dà alla stessa posizione un'ora più nuova
  if (!Number.isFinite(seen) || seen > now + 60_000) return null;
  const ts = Math.min(seen, now);
  const num = (x, min, max) => typeof x === 'number' && Number.isFinite(x) && x >= min && x < max ? x : null;
  const int = (x, min, max) => Number.isInteger(x) && x >= min && x <= max ? x : null;
  const mt = String(p.msg_type ?? '');
  const kind = LR_TYPES.has(mt) ? 'LongRangeAisBroadcastMessage' : B_TYPES.has(mt) ? 'StandardClassBPositionReport' : 'PositionReport';
  const sog = num(p.sog, 0, 102.3), cog = num(p.cog, 0, 360);
  const body = kind === 'LongRangeAisBroadcastMessage'
    ? { Latitude: lat, Longitude: lon, Sog: sog == null ? 63 : Math.round(sog), Cog: cog == null ? 511 : Math.round(cog) % 360,
      NavigationalStatus: int(p.nav_status, 0, 15) ?? 15, PositionLatency: false, RepeatIndicator: 0 }
    : { Latitude: lat, Longitude: lon, Sog: sog ?? 102.3, Cog: cog ?? 360, TrueHeading: int(p.heading, 0, 359) ?? 511,
      NavigationalStatus: int(p.nav_status, 0, 15) ?? 15, RateOfTurn: -128, RepeatIndicator: 0 };
  const name = typeof p.name === 'string' ? p.name : undefined;
  return { mmsi, ts, shipType: int(p.type, 1, 99), sog, navStat: int(p.nav_status, 0, 15),
    msg: { MessageType: kind, MetaData: { MMSI: mmsi, ShipName: name, latitude: lat, longitude: lon },
      Message: { [kind]: body } } };
}

// Testi di attribuzione di una risposta (oggetto attribution: fonte → testo): solo stringhe brevi, senza HTML
function creditsOf(body) {
  const a = body?.attribution, out = [];
  if (a && typeof a === 'object') for (const v of Object.values(a)) {
    const t = typeof v === 'string' ? v : typeof v?.text === 'string' ? v.text : null;
    if (t) out.push(t.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 160));
  }
  return out.filter(Boolean);
}

class OpenWatersPoller {
  // base: indirizzo dell'API (https://ais.openwaters.io); token facoltativo (Authorization: Bearer); userAgent obbligatorio;
  // onFeature(feature) per ogni nave ricevuta; maxAgeS / maxAgeMovingS = max_age e max_age_moving delle richieste.
  constructor({ base, token = '', userAgent, fetchFn = globalThis.fetch, onFeature, maxAgeS, maxAgeMovingS, ...opts } = {}) {
    this.base = String(base || 'https://ais.openwaters.io').replace(/\/+$/, '');
    this.token = token; this.userAgent = userAgent; this.fetchFn = fetchFn; this.onFeature = onFeature;
    this.maxAgeS = maxAgeS; this.maxAgeMovingS = maxAgeMovingS;
    this.o = { ...DEFAULTS, ...opts };
    this.wanted = new Map();    // cella → ora dell'ultima vista che la copriva
    this.fetched = new Map();   // cella → ora dell'ultima richiesta partita
    this.inFlight = new Set();
    this.sent = [];             // ore delle richieste dell'ultimo minuto
    this.pausedUntil = 0;
    this.credits = new Set();
    this.st = { requests: 0, ok: 0, errors: 0, rateLimited: 0, features: 0, truncated: 0, tooLarge: 0, lastOkAt: null,
      lastError: null };
  }
  // Una vista: le sue celle diventano da aggiornare. → numero di celle, o null se la vista è troppo grande.
  want(box, now) {
    const cells = cellsFor(box, this.o.maxCells);
    if (!cells) return null;
    if (cells.length === this.o.maxCells && (cellsFor(box, Infinity)?.length ?? 0) > cells.length) this.st.tooLarge++;
    for (const id of cells) this.wanted.set(id, now);
    return cells.length;
  }
  // Richieste dovute: celle viste negli ultimi wantMs, mai chieste o chieste da almeno cellMs, prima le più vecchie.
  tick(now) {
    for (const [id, t] of this.wanted) if (now - t > this.o.wantMs) this.wanted.delete(id);
    while (this.sent.length && now - this.sent[0] >= 60_000) this.sent.shift();
    if (now < this.pausedUntil) return 0;
    const due = [...this.wanted.keys()].filter(id => !this.inFlight.has(id)
      && (!this.fetched.has(id) || now - this.fetched.get(id) >= this.o.cellMs))
      .sort((a, b) => (this.fetched.get(a) ?? -Infinity) - (this.fetched.get(b) ?? -Infinity));
    let started = 0;
    for (const id of due) {
      if (this.inFlight.size >= this.o.maxInFlight || this.sent.length >= this.o.perMin) break;
      this.fetched.set(id, now); this.sent.push(now); this.inFlight.add(id); started++;
      this.fetchCell(id, now).finally(() => this.inFlight.delete(id));
    }
    return started;
  }
  async fetchCell(id, now) {
    this.st.requests++;
    const q = new URLSearchParams({ bbox: cellBbox(id), kind: 'vessel' });
    if (this.maxAgeS) q.set('max_age', String(this.maxAgeS));
    if (this.maxAgeMovingS) q.set('max_age_moving', String(this.maxAgeMovingS));
    const headers = { 'User-Agent': this.userAgent, Accept: 'application/json' };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    try {
      const res = await this.fetchFn(`${this.base}/v1/vessels?${q}`, { headers, signal: AbortSignal.timeout(this.o.timeoutMs) });
      if (res.status === 429) {
        this.st.rateLimited++; this.pausedUntil = Date.now() + this.o.pauseMs;
        throw new Error('troppe richieste (429), pausa di 1 min');
      }
      // revisione 1: «token rifiutato» solo con un token (401, o 403 con il token); un 403 anonimo è un limite: 1 min
      if (res.status === 401 || (res.status === 403 && this.token)) {
        this.pausedUntil = Date.now() + this.o.authPauseMs;
        throw new Error(`token rifiutato (${res.status}): controlla OPENWATERS_TOKEN`);
      }
      if (res.status === 403) {
        this.pausedUntil = Date.now() + this.o.pauseMs;
        throw new Error('richiesta rifiutata (403), pausa di 1 min');
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      const list = Array.isArray(body?.features) ? body.features : [];
      if (body?.truncated) this.st.truncated++;
      for (const t of creditsOf(body)) if (this.credits.size < 20) this.credits.add(t);
      for (const f of list) { this.st.features++; this.onFeature?.(f); }
      this.st.ok++; this.st.lastOkAt = Date.now(); this.st.lastError = null;
    } catch (err) {
      this.st.errors++;
      this.st.lastError = err?.name === 'TimeoutError' ? 'nessuna risposta in 15 s' : String(err?.message || err).slice(0, 200);
    }
  }
  // Fonte attiva: una risposta riuscita negli ultimi 3 minuti
  ok(now) { return this.st.lastOkAt != null && now - this.st.lastOkAt < 3 * 60_000; }
  stats(now) {
    return { ...this.st, ok: this.st.ok, active: this.ok(now), cells: this.wanted.size, lastMin: this.sent.length,
      pausedS: now < this.pausedUntil ? Math.ceil((this.pausedUntil - now) / 1000) : 0, token: !!this.token,
      credits: [...this.credits] };
  }
}

// Adattatore per il registro delle fonti (gruppo 6, lotto A, sources/index.js). ctx (da server.js): emit(msg, { ts,
// shipType }) → esito della porta comune admit() di sources/merge.js (più recente, conservazione, radiofari, candidato e nave
// sparita: i controlli che prima stavano in onFeature di server.js), now(), userAgent, limits, env. Variabili: OPENWATERS_URL
// (solo test), OPENWATERS_TOKEN (facoltativo), OPENWATERS_PER_MIN, OPENWATERS_CELL_MS. Fonte REST, non a flusso (push: false):
// non conta per UptimeLog.
function create(ctx) {
  const env = ctx.env || process.env;
  const pos = (name, def) => { const n = Number(env[name]); return env[name] && Number.isFinite(n) && n > 0 ? n : def; };
  const limits = ctx.limits || {};
  const poller = new OpenWatersPoller({
    base: env.OPENWATERS_URL || 'https://ais.openwaters.io',
    token: (env.OPENWATERS_TOKEN || '').trim(),
    userAgent: ctx.userAgent,
    maxAgeS: limits.stillMs ? Math.round(limits.stillMs / 1000) : undefined,
    maxAgeMovingS: limits.movingMs ? Math.round(limits.movingMs / 1000) : undefined,
    perMin: pos('OPENWATERS_PER_MIN', 60), cellMs: pos('OPENWATERS_CELL_MS', 60_000),
    onFeature: f => {
      const r = toMessage(f, ctx.now());
      if (r) ctx.emit(r.msg, { ts: r.ts, shipType: r.shipType });
    },
  });
  let timer = null, wasOk = false;
  return {
    name: 'openwaters', label: 'Open Waters', code: 'ow', push: false, poller,
    start() {
      if (timer) return;
      timer = setInterval(() => {
        const now = ctx.now();
        poller.tick(now);
        const ok = poller.ok(now);
        if (ok !== wasOk) { wasOk = ok; ctx.changed(); }
      }, 1000);
      timer.unref();
    },
    stop() { clearInterval(timer); timer = null; },
    want: (box, now) => poller.want(box, now),
    active: now => poller.ok(now),
    connected: () => false,
    error: () => poller.st.lastError,
    stats(now) {
      const st = poller.stats(now), c = ctx.counter ? ctx.counter.stats(now) : {};
      const state = st.pausedS > 0 ? 'paused' : st.active ? 'connected' : st.lastError ? 'error' : 'connecting';
      return { ...c, state, connected: st.active, active: st.active, error: st.lastError,
        lastDataAt: c.lastDataAt ?? st.lastOkAt, requests: st.requests, cells: st.cells, token: st.token };
    },
  };
}

module.exports = { CELL_DEG, OPENWATERS_DEFAULTS: DEFAULTS, cellsFor, cellBbox, toMessage, creditsOf, OpenWatersPoller, create };
