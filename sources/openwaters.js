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

// Piano 88.4: scia di una nave da GET /v1/vessels/{mmsi}/track (server/track_api.go di aiscast), chiesta solo da server.js per
// /api/track quando la scia locale è corta. intervalS 300 e limit 200: in 12 h al più 145 punti, uno ogni 5 min (senza
// interval Open Waters semplifica per forma, con tratti lunghi che la pagina disegnerebbe tratteggiati); perMin 20 richieste
// al minuto in una finestra loro (le celle restano a perMin 60: in tutto ≤ 80 delle 120 al minuto per indirizzo), al più
// maxInFlight in volo, risposta entro timeoutMs. Cache per MMSI (al più maxEntries, la meno usata esce): ok okTtlMs, none
// (404 o nessuna posizione) noneTtlMs, error (tempo scaduto, rete, 5xx, 400, JSON non valido) errorTtlMs; 503 (server senza
// ClickHouse) = scie spente per offMs per tutte le navi. QA 2: corpo letto a stream con il tetto maxBytes (2 MB: 200 punti
// sono ~20 KB) e rifiutato subito con un Content-Length oltre: esito 'error' (in cache come gli altri errori), mai un corpo
// grande in memoria né un JSON.parse lungo che ferma il ciclo degli eventi.
const TRACK_DEFAULTS = Object.freeze({ intervalS: 300, limit: 200, perMin: 20, maxInFlight: 2, timeoutMs: 10_000,
  okTtlMs: 15 * 60_000, noneTtlMs: 30 * 60_000, errorTtlMs: 2 * 60_000, offMs: 10 * 60_000, maxEntries: 200,
  maxBytes: 2 * 1024 * 1024 });
class TooLargeError extends Error {}
// Corpo JSON di una risposta di fetch al più maxBytes byte (decompressi, come li dà fetch): Content-Length oltre → rifiuto
// prima di leggere; letto a pezzi, oltre il tetto annullato. → oggetto, o eccezione (TooLargeError, JSON non valido).
async function readJsonCapped(res, maxBytes) {
  const len = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(len) && len > maxBytes) { res.body?.cancel?.().catch(() => {}); throw new TooLargeError(); }
  if (!res.body?.getReader) {   // fetch finti dei test senza stream
    const text = typeof res.text === 'function' ? await res.text() : JSON.stringify(await res.json());
    if (Buffer.byteLength(text) > maxBytes) throw new TooLargeError();
    return JSON.parse(text);
  }
  const reader = res.body.getReader(), chunks = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > maxBytes) { reader.cancel().catch(() => {}); throw new TooLargeError(); }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
// Ora di /track: RFC 3339; una data-ora senza «Z» né scostamento (QA 7) vale UTC, non il fuso del processo. NaN se non valida.
function parseUtc(text) {
  if (typeof text !== 'string') return NaN;
  const t = text.trim();
  return Date.parse(/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(t) ? `${t.replace(' ', 'T')}Z` : t);
}
// Percorso della scia: MMSI sempre a 9 cifre (un segmento di 7 cifre Open Waters lo legge come IMO, 403 per gli anonimi)
const trackPath = mmsi => `/v1/vessels/${String(mmsi).padStart(9, '0')}/track`;
// Ora RFC 3339 ai secondi interi, senza millesimi: 2026-12-10T08:00:00Z
const isoSeconds = ms => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
// Parametri della scia: from (RFC 3339; to omesso = adesso), interval in secondi, limit. Nessun carattere da codificare.
const trackQuery = ({ from, intervalS = TRACK_DEFAULTS.intervalS, limit = TRACK_DEFAULTS.limit }) =>
  `from=${isoSeconds(from)}&interval=${Math.round(intervalS)}&limit=${Math.round(limit)}`;
const r5 = x => Math.round(x * 1e5) / 1e5 + 0;
// Risposta di /track (una Feature GeoJSON: LineString dal più vecchio, Point per una posizione, geometria null per nessuna;
// in properties times, sog, cog allineati alle coordinate) → { rows, credits, truncated } con le righe di /api/track
// [t, lon, lat, sog, cog] arrotondate come TrackStore.rows (5 decimali, sog 1 decimale o null fuori da 0-102,2, cog intero
// o null fuori da 0-359), t crescente senza doppioni; ore oltre now + 60 s scartate, entro 60 s riportate ad adesso;
// coordinate non valide scartate; con array di lunghezze diverse solo gli indici che ci sono in tutti; al più max righe, le
// più recenti (QA 2). Ore con parseUtc. null se il corpo non è una Feature o la geometria non è di quei tre tipi. Pura, mai
// eccezioni.
function toTrackRows(body, now = Date.now(), max = Infinity) {
  if (!body || typeof body !== 'object' || body.type !== 'Feature') return null;
  const g = body.geometry, p = body.properties && typeof body.properties === 'object' ? body.properties : {};
  let coords;
  if (g == null) coords = [];
  else if (g.type === 'LineString' && Array.isArray(g.coordinates)) coords = g.coordinates;
  else if (g.type === 'Point' && Array.isArray(g.coordinates)) coords = [g.coordinates];
  else return null;
  const times = Array.isArray(p.times) ? p.times : [], sog = Array.isArray(p.sog) ? p.sog : null, cog = Array.isArray(p.cog) ? p.cog : null;
  const n = Math.min(coords.length, times.length, sog ? sog.length : Infinity, cog ? cog.length : Infinity);
  const byT = new Map();
  for (let i = 0; i < n; i++) {
    const c = coords[i], lon = Array.isArray(c) ? c[0] : NaN, lat = Array.isArray(c) ? c[1] : NaN;
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const parsed = parseUtc(times[i]);
    if (!Number.isFinite(parsed) || parsed > now + 60_000) continue;
    const t = Math.min(parsed, now), s = sog?.[i], k = cog?.[i];
    const sv = typeof s === 'number' && s >= 0 && s < 102.3 ? Math.round(s * 10) / 10 : null;
    const kv = typeof k === 'number' && k >= 0 && k < 360 ? Math.round(k) % 360 : null;
    byT.delete(t);
    byT.set(t, [t, r5(lon), r5(lat), sv, kv]);
  }
  const rows = [...byT.values()].sort((a, b) => a[0] - b[0]);
  return { rows: rows.length > max ? rows.slice(rows.length - max) : rows, credits: creditsOf(body).slice(0, 3),
    truncated: !!p.truncated };
}

class OpenWatersPoller {
  // base: indirizzo dell'API (https://ais.openwaters.io); token facoltativo (Authorization: Bearer); userAgent obbligatorio;
  // onFeature(feature) per ogni nave ricevuta; maxAgeS / maxAgeMovingS = max_age e max_age_moving delle richieste;
  // track: opzioni delle scie (TRACK_DEFAULTS, Piano 88.4).
  constructor({ base, token = '', userAgent, fetchFn = globalThis.fetch, onFeature, maxAgeS, maxAgeMovingS, track = {}, ...opts } = {}) {
    this.base = String(base || 'https://ais.openwaters.io').replace(/\/+$/, '');
    this.token = token; this.userAgent = userAgent; this.fetchFn = fetchFn; this.onFeature = onFeature;
    this.maxAgeS = maxAgeS; this.maxAgeMovingS = maxAgeMovingS;
    this.o = { ...DEFAULTS, ...opts };
    this.wanted = new Map();    // cella → ora dell'ultima vista che la copriva
    this.fetched = new Map();   // cella → ora dell'ultima richiesta partita
    this.inFlight = new Set();
    this.sent = [];             // ore delle richieste dell'ultimo minuto
    // pausa CONDIVISA da celle e scie (429, 403, 401): pausedBy dice chi l'ha cominciata ('cells', 'track' o 'track-auth');
    // lo stato della fonte diventa 'paused' per una pausa delle celle o per il token rifiutato da una scia (QA 6, con il
    // motivo in pauseReason); un limite di una scia (429, 403 anonimo) non cambia lo stato della fonte
    this.pausedUntil = 0;
    this.pausedBy = null;
    this.pauseReason = null;
    this.credits = new Set();
    this.st = { requests: 0, ok: 0, errors: 0, rateLimited: 0, features: 0, truncated: 0, tooLarge: 0, lastOkAt: null,
      lastError: null };
    // Piano 88.4: scie (contatori loro: mai st.lastError, ok() o active)
    this.to = { ...TRACK_DEFAULTS, ...track };
    this.trackSent = [];          // ore delle richieste di scie dell'ultimo minuto
    this.tracks = new Map();      // mmsi → { state, rows, credits, exp }, ordine = ultimo uso
    this.trackInFlight = new Map();   // mmsi → Promise della richiesta in corso
    this.tracksOffUntil = 0;
    this.tst = { requests: 0, ok: 0, none: 0, errors: 0, limited: 0, off: 0, cached: 0, pending: 0, tooLarge: 0, lastError: null };
  }
  // pausa condivisa: mai accorciata; una pausa visibile ('cells', 'track-auth') non diventa 'track' allungandola
  pause(now, ms, by, reason = null) {
    if (now + ms <= this.pausedUntil) return;
    if (now >= this.pausedUntil || this.pausedBy === 'track' || by !== 'track') { this.pausedBy = by; this.pauseReason = reason; }
    this.pausedUntil = now + ms;
  }
  // motivo da mostrare per una pausa del token rifiutato da una scia (QA 6), altrimenti null
  pauseText(now) { return now < this.pausedUntil && this.pausedBy === 'track-auth' ? this.pauseReason : null; }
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
        this.st.rateLimited++; this.pause(Date.now(), this.o.pauseMs, 'cells');
        throw new Error('troppe richieste (429), pausa di 1 min');
      }
      // revisione 1: «token rifiutato» solo con un token (401, o 403 con il token); un 403 anonimo è un limite: 1 min
      if (res.status === 401 || (res.status === 403 && this.token)) {
        this.pause(Date.now(), this.o.authPauseMs, 'cells');
        throw new Error(`token rifiutato (${res.status}): controlla OPENWATERS_TOKEN`);
      }
      if (res.status === 403) {
        this.pause(Date.now(), this.o.pauseMs, 'cells');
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

  // --- Piano 88.4: scie ---------------------------------------------------------------------------------------------
  // Voce in cache ancora valida (la rende la più recente), altrimenti null (una scaduta si toglie)
  trackCached(mmsi, now) {
    const e = this.tracks.get(mmsi);
    if (!e) return null;
    this.tracks.delete(mmsi);
    if (now >= e.exp) return null;
    this.tracks.set(mmsi, e);
    return e;
  }
  trackStore(mmsi, state, rows, credits, now) {
    const ttl = state === 'ok' ? this.to.okTtlMs : state === 'none' ? this.to.noneTtlMs : this.to.errorTtlMs;
    const e = { state, rows, credits, exp: now + ttl };
    this.tracks.delete(mmsi);
    this.tracks.set(mmsi, e);
    while (this.tracks.size > this.to.maxEntries) this.tracks.delete(this.tracks.keys().next().value);
    return e;
  }
  // Si può chiedere una scia adesso? null = sì, altrimenti lo stato da rispondere ('off' o 'limited'): scie spente dopo un
  // 503, pausa condivisa con le celle, budget del minuto finito o già maxInFlight richieste in volo
  canFetchTrack(now) {
    while (this.trackSent.length && now - this.trackSent[0] >= 60_000) this.trackSent.shift();
    if (now < this.tracksOffUntil) return 'off';
    if (now < this.pausedUntil || this.trackSent.length >= this.to.perMin || this.trackInFlight.size >= this.to.maxInFlight) return 'limited';
    return null;
  }
  // Una richiesta /track: → { state, rows, credits }, mai un rifiuto. Scrive la cache (tranne per pausa e 503) e i contatori
  // tst; non tocca st, ok() né lo stato della fonte.
  async fetchTrack(mmsi, from, now) {
    this.trackSent.push(now);
    this.tst.requests++;
    const headers = { 'User-Agent': this.userAgent, Accept: 'application/geo+json, application/json' };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const fail = (state, text, cache = true) => {
      this.tst[state === 'limited' ? 'limited' : state === 'off' ? 'off' : 'errors']++;
      this.tst.lastError = text;
      return cache ? this.trackStore(mmsi, state, [], [], now) : { state, rows: [], credits: [] };
    };
    try {
      const res = await this.fetchFn(`${this.base}${trackPath(mmsi)}?${trackQuery({ from, intervalS: this.to.intervalS, limit: this.to.limit })}`,
        { headers, signal: AbortSignal.timeout(this.to.timeoutMs) });
      const t = Date.now();
      if (!res.ok) res.body?.cancel?.().catch(() => {});   // corpo di un errore: non serve
      if (res.status === 429 || (res.status === 403 && !this.token)) {
        this.pause(t, this.o.pauseMs, 'track');
        return fail('limited', `scia: ${res.status === 429 ? 'troppe richieste (429)' : 'richiesta rifiutata (403)'}, pausa di 1 min`, false);
      }
      if (res.status === 401 || res.status === 403) {
        const text = `token rifiutato (${res.status}): controlla OPENWATERS_TOKEN`;
        this.pause(t, this.o.authPauseMs, 'track-auth', text);
        return fail('error', `scia: ${text}`, false);
      }
      if (res.status === 503) {
        this.tracksOffUntil = now + this.to.offMs;
        return fail('off', 'scia: non disponibile sul server di Open Waters (503), riprovo fra 10 min', false);
      }
      if (res.status === 404) { this.tst.none++; return this.trackStore(mmsi, 'none', [], [], now); }
      if (!res.ok) return fail('error', `scia: HTTP ${res.status}`);
      let body;
      try { body = await readJsonCapped(res, this.to.maxBytes); } catch (err) {
        if (err instanceof TooLargeError) { this.tst.tooLarge++; return fail('error', `scia: risposta oltre ${Math.round(this.to.maxBytes / 1048576)} MB, scartata`); }
        throw err;
      }
      const r = toTrackRows(body, t, this.to.limit);
      if (!r) return fail('error', 'scia: risposta non valida');
      if (!r.rows.length) { this.tst.none++; return this.trackStore(mmsi, 'none', [], r.credits, now); }
      this.tst.ok++;
      return this.trackStore(mmsi, 'ok', r.rows, r.credits, now);
    } catch (err) {
      return fail('error', err?.name === 'TimeoutError' ? `scia: nessuna risposta in ${Math.round(this.to.timeoutMs / 1000)} s`
        : `scia: ${String(err?.message || err).slice(0, 200)}`);
    }
  }
  // Scia di una nave per /api/track: dalla cache se c'è, altrimenti una richiesta (al più una per nave alla volta: chi arriva
  // durante quella in corso aspetta la stessa) attesa al più waitMs; oltre → 'pending' (la richiesta continua e riempie la
  // cache). → Promise<{ state: 'ok'|'none'|'error'|'limited'|'off'|'pending', rows, credits }>, mai un rifiuto.
  async trackFor(mmsi, now, { from = now - 12 * 3600e3, waitMs = 2500 } = {}) {
    const hit = this.trackCached(mmsi, now);
    if (hit) { this.tst.cached++; return { state: hit.state, rows: hit.rows, credits: hit.credits }; }
    let p = this.trackInFlight.get(mmsi);
    if (!p) {
      const no = this.canFetchTrack(now);
      if (no) { this.tst[no === 'off' ? 'off' : 'limited']++; return { state: no, rows: [], credits: [] }; }
      p = this.fetchTrack(mmsi, from, now).finally(() => this.trackInFlight.delete(mmsi));
      this.trackInFlight.set(mmsi, p);
    }
    let timer;
    const late = new Promise(r => { timer = setTimeout(() => r(null), Math.max(0, waitMs)); });
    const r = await Promise.race([p, late]);
    clearTimeout(timer);
    if (!r) { this.tst.pending++; return { state: 'pending', rows: [], credits: [] }; }
    return { state: r.state, rows: r.rows, credits: r.credits };
  }

  stats(now) {
    while (this.trackSent.length && now - this.trackSent[0] >= 60_000) this.trackSent.shift();
    return { ...this.st, ok: this.st.ok, active: this.ok(now), cells: this.wanted.size, lastMin: this.sent.length,
      pausedS: now < this.pausedUntil ? Math.ceil((this.pausedUntil - now) / 1000) : 0,
      pausedBy: now < this.pausedUntil ? this.pausedBy : null, pauseReason: this.pauseText(now), token: !!this.token,
      credits: [...this.credits],
      tracks: { ...this.tst, entries: this.tracks.size, lastMin: this.trackSent.length, inFlight: this.trackInFlight.size,
        offS: now < this.tracksOffUntil ? Math.ceil((this.tracksOffUntil - now) / 1000) : 0 } };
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
    trackFor: (mmsi, now, opts) => poller.trackFor(mmsi, now, opts),   // Piano 88.4, /api/track
    active: now => poller.ok(now),
    connected: () => false,
    // QA 6: con il token rifiutato da una scia (pausa di 10 min anche per le celle) il motivo è l'errore della fonte
    error: () => poller.pauseText(ctx.now()) || poller.st.lastError,
    stats(now) {
      const st = poller.stats(now), c = ctx.counter ? ctx.counter.stats(now) : {};
      // Piano 88.4: un limite di una scia (429, 403 anonimo) non cambia lo stato della fonte; il token rifiutato sì (QA 6)
      const state = st.pausedS > 0 && st.pausedBy !== 'track' ? 'paused' : st.active ? 'connected' : st.lastError ? 'error' : 'connecting';
      return { ...c, state, connected: st.active, active: st.active, error: st.pauseReason || st.lastError,
        lastDataAt: c.lastDataAt ?? st.lastOkAt, requests: st.requests, cells: st.cells, token: st.token };
    },
  };
}

module.exports = { CELL_DEG, OPENWATERS_DEFAULTS: DEFAULTS, TRACK_DEFAULTS, cellsFor, cellBbox, toMessage, creditsOf, trackPath,
  isoSeconds, trackQuery, parseUtc, readJsonCapped, toTrackRows, OpenWatersPoller, create };
