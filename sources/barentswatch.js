// Fonte BarentsWatch (gruppo 6, lotto C, Piano 91): AIS della Norvegia dal vivo (stazioni di Kystverket a terra e su
// Svalbard, offshore e satelliti; ZEE norvegese, Svalbard, Jan Mayen; esclusi pescherecci < 15 m e diporto/vela < 45 m).
// Licenza NLOD: «Data delivered by BarentsWatch» visibile sulla mappa con il link (SOURCE_CREDIT di public/ais-logic.js),
// dati non cambiati, nessuna apparenza di un servizio di BarentsWatch. Documentazione: developer.barentswatch.no, «Live AIS
// API» ed «Examples» (verificate il 04/12/2026; l'OpenAPI di live.ais.barentswatch.no non si legge da fuori).
//
// Token: POST BARENTSWATCH_TOKEN_URL (form client_id, client_secret, scope=ais, grant_type=client_credentials) → access_token
// ed expires_in (3600 s), poi «Authorization: Bearer». Rinnovo all'80 % della durata, fra 60 s e 12 h (in sottofondo con il
// flusso aperto e prima di ogni connessione); 400/401 dal server dei token = credenziali rifiutate → pausa di 10 min (anche
// al rinnovo in sottofondo: il flusso si chiude); 429 = almeno 60 s o Retry-After; altri errori del rinnovo in sottofondo in
// renewError, il flusso resta. Token e segreto mai nei log, negli errori o in /api/status (al più credentials: true).
// Semina: GET /v1/latest/combined (ultime posizioni di tutte le navi) all'avvio e dopo un buco di oltre 2 min senza dati,
// al più una ogni 10 min, corpo letto a pezzi e annullato oltre 64 MB. Flusso: GET /v1/combined?modelType=Full&
// modelFormat=Json, che non finisce mai: oggetti JSON uno dopo l'altro (gli esempi della documentazione li mostrano su più
// righe, curl + jq --slurp su una riga ciascuno; SSE non escluso). RecordReader li legge tutti: righe divise sul ritorno a capo, righe vuote saltate, prefisso «data:» tolto (e
// campi event/id/retry e commenti SSE ignorati), oggetti anche su più righe o più oggetti su una riga, array come quello
// della semina; tetto di 64 KB per riga e per oggetto; un oggetto troncato (stringa aperta a fine riga, o una riga dopo che
// è da sola un oggetto) si scarta e ci si riallinea. 401 sul flusso → un solo rinnovo del token, poi backoff da
// BARENTSWATCH_RETRY_MS (5 s) a 5 min (429: almeno 60 s o Retry-After); torna al minimo solo dopo un flusso rimasto aperto
// con dati per almeno 60 s; 120 s senza dati → abort e riconnessione. stop() annulla anche token e semina in corso.
// Conversione nel formato aisstream (ctx.emit, porta comune admit() di sources/merge.js con ts = msgtime):
// latitude/longitude → PositionReport (StandardClassBPositionReport con reportClass 'B'); valori mancanti = «non
// disponibile» AIS (Sog 102,3, Cog 360, TrueHeading 511, NavigationalStatus 15). RateOfTurn sempre −128 (n.d.): la
// documentazione non dice l'unità e gli esempi (−88, 0, 5, 127) sono compatibili con la codifica grezza AIS ma non la
// provano. msgtime senza fuso = UTC. Dati statici (solo i campi presenti) → ShipStaticData (A) o StaticDataReport (B),
// mandati solo se cambiati o dopo 10 min per nave e mai per una posizione scaduta: eta «MMDDHHmm» (esempi «04221400»,
// «00000000» = n.d.) o ISO → {Month, Day, Hour, Minute} UTC; draught intero in decimi di metro come nell'AIS (esempi 38-80
// per navi da 31 a 147 m) → metri, con decimali già in metri.
//
// Variabili: BARENTSWATCH_CLIENT_ID, BARENTSWATCH_CLIENT_SECRET (senza tutte e due: state 'off', nessun errore né avviso),
// BARENTSWATCH_TOKEN_URL, BARENTSWATCH_URL, BARENTSWATCH_SEED (0 = niente semina); solo per test e misure:
// BARENTSWATCH_RETRY_MS, BARENTSWATCH_SILENT_MS, BARENTSWATCH_MIN_RENEW_MS, BARENTSWATCH_ACTIVE_MS (attiva = dati negli ultimi
// 3 min).

const { decodeEta } = require('../public/ais-logic');

const DEFAULTS = Object.freeze({
  tokenUrl: 'https://id.barentswatch.no/connect/token',
  url: 'https://live.ais.barentswatch.no',
  retryMs: 5000, maxRetryMs: 5 * 60_000, rateLimitMs: 60_000, maxRateLimitMs: 10 * 60_000,
  silentMs: 120_000, pauseMs: 10 * 60_000,
  seedGapMs: 2 * 60_000, seedMinMs: 10 * 60_000, seedTimeoutMs: 60_000, seedMaxBytes: 64 * 1024 * 1024,
  tokenTimeoutMs: 15_000, headersMs: 30_000, renewFrac: 0.8, minRenewMs: 60_000, maxRenewMs: 12 * 3_600_000,
  stableMs: 60_000,
  lineMax: 64 * 1024, objMax: 64 * 1024,
  activeMs: 3 * 60_000, staticEveryMs: 10 * 60_000, staticMax: 100_000,
});
const STREAM_PATH = '/v1/combined?modelType=Full&modelFormat=Json';
const LATEST_PATH = '/v1/latest/combined?modelType=Full&modelFormat=Json';

// Lettore tollerante del flusso: push(testo) a pezzi qualunque, onRecord(oggetto) per ogni oggetto JSON completo.
// lineMax = tetto di una riga (oltre: scartata fino al prossimo ritorno a capo, tooLong++), objMax = tetto di un oggetto.
class RecordReader {
  constructor({ onRecord, lineMax = DEFAULTS.lineMax, objMax = DEFAULTS.objMax } = {}) {
    this.onRecord = onRecord || (() => {});
    this.lineMax = lineMax; this.objMax = objMax;
    this.rest = ''; this.skipping = false;
    this.depth = 0; this.inStr = false; this.esc = false; this.buf = '';
    this.records = 0; this.bad = 0; this.tooLong = 0;
  }
  push(chunk) {
    let s = String(chunk);
    if (this.skipping) {
      const nl = s.indexOf('\n');
      if (nl < 0) return;
      s = s.slice(nl + 1); this.skipping = false;
    }
    // il ritorno a capo si cerca solo nel pezzo nuovo: una riga lunga (la semina in un solo array) arrivata in tanti pezzi
    // non si ricopia a ogni pezzo
    let nl = s.indexOf('\n');
    if (nl < 0) {
      this.rest += s;
      if (this.rest.length > this.lineMax) { this.tooLong++; this.rest = ''; this.skipping = true; this.reset(); }
      return;
    }
    this.line(this.rest + s.slice(0, nl));
    this.rest = '';
    let start = nl + 1;
    while ((nl = s.indexOf('\n', start)) >= 0) { this.line(s.slice(start, nl)); start = nl + 1; }
    this.rest = s.slice(start);
    if (this.rest.length > this.lineMax) { this.tooLong++; this.rest = ''; this.skipping = true; this.reset(); }
  }
  // fine del corpo: l'ultima riga anche senza ritorno a capo
  end() { if (this.rest) { const r = this.rest; this.rest = ''; this.line(r); } this.reset(); this.skipping = false; }
  reset() { this.depth = 0; this.inStr = false; this.esc = false; this.buf = ''; }
  line(raw) {
    let l = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (l.length > this.lineMax) { this.tooLong++; this.reset(); return; }
    if (l.startsWith('data:')) l = l.slice(l.startsWith('data: ') ? 6 : 5);
    else if (l.startsWith(':') || /^(event|id|retry):/.test(l)) return;   // campi e commenti SSE
    const t = l.trim();
    if (this.depth === 0 && !t) return;
    // via veloce: una riga con un oggetto (NDJSON) o un array intero (semina). Con un oggetto ancora aperto da righe prima,
    // una riga che è da sola un oggetto valido e non vuoto vuol dire che quell'oggetto era troncato (riga NDJSON tagliata):
    // si scarta (bad) e ci si riallinea qui, invece di inghiottire le righe dopo fino al tetto
    if ((t[0] === '{' && t.endsWith('}') && t !== '{}') || (this.depth === 0 && t[0] === '[' && t.endsWith(']'))) {
      let v;
      try { v = JSON.parse(t); } catch { v = undefined; }
      if (v !== undefined) {
        if (this.depth > 0) { this.bad++; this.reset(); }
        this.value(v);
        return;
      }
    }
    this.scan(l + '\n');
    // una stringa JSON non contiene mai un ritorno a capo: stringa aperta a fine riga = oggetto troncato
    if (this.depth > 0 && this.inStr) { this.bad++; this.reset(); }
  }
  value(v) {
    if (Array.isArray(v)) { for (const x of v) this.value(x); return; }
    if (v && typeof v === 'object') { this.records++; this.onRecord(v); } else this.bad++;
  }
  // oggetti JSON per profondità delle graffe (fuori dagli oggetti si salta tutto: [ , ] e altro)
  scan(text) {
    let begin = this.depth > 0 ? 0 : -1;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (this.depth === 0) {
        if (c === 123) { this.depth = 1; this.inStr = false; this.esc = false; begin = i; }
        continue;
      }
      if (this.inStr) {
        if (this.esc) this.esc = false;
        else if (c === 92) this.esc = true;
        else if (c === 34) this.inStr = false;
      } else if (c === 34) this.inStr = true;
      else if (c === 123) this.depth++;
      else if (c === 125 && --this.depth === 0) {
        const s = this.buf + text.slice(begin, i + 1);
        this.buf = ''; begin = -1;
        if (s.length > this.objMax) { this.tooLong++; continue; }
        let v;
        try { v = JSON.parse(s); } catch { this.bad++; continue; }
        this.value(v);
      }
    }
    if (this.depth > 0) {
      this.buf += text.slice(begin);
      if (this.buf.length > this.objMax) { this.tooLong++; this.reset(); }
    }
  }
  stats() { return { records: this.records, bad: this.bad, tooLong: this.tooLong }; }
}

const fin = x => typeof x === 'number' && Number.isFinite(x);
const intIn = (x, min, max) => (Number.isInteger(x) && x >= min && x <= max ? x : null);
const text = x => (typeof x === 'string' && x.trim() ? x.trim() : null);

// ETA di BarentsWatch → {Month, Day, Hour, Minute} UTC come aisstream (i n.d. AIS restano: 0 mese/giorno, 24 ore, 60 minuti;
// li toglie etaOf di server.js). «MMDDHHmm» (8 cifre, come negli esempi), un intero AIS a 20 bit, o un'ora ISO.
function etaParts(eta) {
  if (typeof eta === 'string') {
    const s = eta.trim();
    const m = /^(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(s);
    if (m) return { Month: +m[1], Day: +m[2], Hour: +m[3], Minute: +m[4] };
    if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
      const t = Date.parse(s);
      if (!Number.isFinite(t)) return null;
      const d = new Date(t);
      return { Month: d.getUTCMonth() + 1, Day: d.getUTCDate(), Hour: d.getUTCHours(), Minute: d.getUTCMinutes() };
    }
    return null;
  }
  if (Number.isInteger(eta) && eta >= 0 && eta < 2 ** 20) {
    const e = decodeEta(eta);
    return e ? { Month: e.month, Day: e.day, Hour: e.hour, Minute: e.minute } : null;
  }
  return null;
}

// msgtime senza fuso (nessuna Z né ±hh:mm): UTC, come le altre ore di BarentsWatch (Date.parse la leggerebbe come ora locale)
const withZone = t => (/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(t) ? t + 'Z' : t);
// pescaggio: intero = decimi di metro come nell'AIS (esempi 38-80), con decimali = già metri; fino a 25,5 m (tetto AIS)
function draughtM(d) {
  if (!fin(d) || d <= 0) return null;
  const m = Number.isInteger(d) ? d / 10 : d;
  return m <= 25.5 ? m : null;
}

// Un oggetto del flusso o della semina → { mmsi, ts, position: { msg, ts, shipType } | null, static: msg | null }, o null
// se manca l'MMSI. Anche una Feature GeoJSON (modelFormat=Geojson) con le proprietà e il punto.
function toMessages(rec) {
  if (!rec || typeof rec !== 'object') return null;
  let r = rec;
  if (r.type === 'Feature' && r.properties && typeof r.properties === 'object') {
    const c = r.geometry && Array.isArray(r.geometry.coordinates) ? r.geometry.coordinates : [];
    r = { ...r.properties, longitude: r.properties.longitude ?? c[0], latitude: r.properties.latitude ?? c[1] };
  }
  const mmsi = typeof r.mmsi === 'string' && /^\d{1,9}$/.test(r.mmsi) ? Number(r.mmsi) : r.mmsi;
  if (!Number.isInteger(mmsi) || mmsi <= 0 || mmsi > 999999999) return null;
  const classB = r.reportClass === 'B';
  const name = text(r.name), shipType = intIn(r.shipType, 1, 99);
  const MetaData = name ? { MMSI: mmsi, ShipName: name } : { MMSI: mmsi };
  const ts = typeof r.msgtime === 'string' ? Date.parse(withZone(r.msgtime.trim())) : fin(r.msgtime) ? r.msgtime : NaN;
  let position = null;
  if (fin(r.latitude) && fin(r.longitude) && Number.isFinite(ts)) {
    const p = { Latitude: r.latitude, Longitude: r.longitude,
      Sog: fin(r.speedOverGround) && r.speedOverGround >= 0 && r.speedOverGround <= 102.2 ? r.speedOverGround : 102.3,
      Cog: fin(r.courseOverGround) && r.courseOverGround >= 0 && r.courseOverGround < 360 ? r.courseOverGround : 360,
      TrueHeading: intIn(r.trueHeading, 0, 359) ?? 511, RepeatIndicator: 0 };
    let type = 'StandardClassBPositionReport';
    if (!classB) {
      type = 'PositionReport';
      p.NavigationalStatus = intIn(r.navigationalStatus, 0, 15) ?? 15;
      p.RateOfTurn = -128;   // n.d.: unità non documentata (vedi in cima)
    }
    position = { msg: { MessageType: type, MetaData, Message: { [type]: p } }, ts, shipType };
  }
  const call = text(r.callSign), dest = text(r.destination);
  const dims = ['dimensionA', 'dimensionB', 'dimensionC', 'dimensionD'].map(k => intIn(r[k], 0, 511));
  const Dimension = dims.every(d => d != null) ? { A: dims[0], B: dims[1], C: dims[2], D: dims[3] } : null;
  let stat = null;
  if (classB) {
    const A = name ? { Valid: true, Name: name } : null;
    const B = {};
    if (shipType) B.ShipType = shipType;
    if (call) B.CallSign = call;
    if (Dimension) B.Dimension = Dimension;
    if (A || Object.keys(B).length) {
      const sd = {};
      if (A) sd.ReportA = A;
      if (Object.keys(B).length) sd.ReportB = { Valid: true, ...B };
      stat = { MessageType: 'StaticDataReport', MetaData, Message: { StaticDataReport: sd } };
    }
  } else {
    const st = {};
    if (name) st.Name = name;
    if (call) st.CallSign = call;
    if (intIn(r.imoNumber, 1, 9999999)) st.ImoNumber = r.imoNumber;
    if (shipType) st.Type = shipType;
    if (dest) st.Destination = dest;
    const eta = etaParts(r.eta);
    if (eta) st.Eta = eta;
    const dr = draughtM(r.draught);
    if (dr) st.MaximumStaticDraught = dr;
    if (Dimension) st.Dimension = Dimension;
    if (Object.keys(st).length) stat = { MessageType: 'ShipStaticData', MetaData, Message: { ShipStaticData: st } };
  }
  return { mmsi, ts, position, static: stat };
}

// Errore delle credenziali (400/401 dal server dei token): pausa, mai i valori nel testo
class CredentialsError extends Error {}
// 429 dal server dei token: almeno 60 s (o Retry-After) come per il flusso
class RateLimitError extends Error {
  constructor(msg, waitMs) { super(msg); this.waitMs = waitMs; }
}
// messaggio di un errore di rete senza URL né corpi: codice di sistema (ECONNREFUSED…) o il testo corto
const netError = err => (err?.name === 'TimeoutError' ? 'nessuna risposta in tempo'
  : String(err?.cause?.code || err?.cause?.message || err?.message || err).slice(0, 120));
// Retry-After in secondi (ms, 0 se assente o non numerico)
const retryAfterMs = res => { const n = Number(res.headers.get('retry-after')); return fin(n) && n > 0 ? n * 1000 : 0; };
const cancel = res => res?.body?.cancel().catch(() => {});

// ctx (da server.js): emit(msg, { ts, shipType }) → esito di admit(), changed(), now(), env, userAgent, counter, log.
function create(ctx) {
  const env = ctx.env || process.env, log = ctx.log || console, now = () => (ctx.now ? ctx.now() : Date.now());
  const num = (name, def) => { const n = Number(env[name]); return env[name] && Number.isFinite(n) && n > 0 ? n : def; };
  // BARENTSWATCH_RETRY_MS, BARENTSWATCH_SILENT_MS, BARENTSWATCH_MIN_RENEW_MS e BARENTSWATCH_ACTIVE_MS solo per test e misure
  const o = { ...DEFAULTS, retryMs: num('BARENTSWATCH_RETRY_MS', DEFAULTS.retryMs), silentMs: num('BARENTSWATCH_SILENT_MS', DEFAULTS.silentMs),
    minRenewMs: num('BARENTSWATCH_MIN_RENEW_MS', DEFAULTS.minRenewMs), activeMs: num('BARENTSWATCH_ACTIVE_MS', DEFAULTS.activeMs) };
  const id = (env.BARENTSWATCH_CLIENT_ID || '').trim(), secret = (env.BARENTSWATCH_CLIENT_SECRET || '').trim();
  const hasCreds = !!(id && secret);
  const tokenUrl = (env.BARENTSWATCH_TOKEN_URL || '').trim() || o.tokenUrl;
  const base = ((env.BARENTSWATCH_URL || '').trim() || o.url).replace(/\/+$/, '');
  const seedOn = env.BARENTSWATCH_SEED !== '0';
  const ua = ctx.userAgent || 'BoatRadar';
  const rateWait = ra => Math.min(o.maxRateLimitMs, Math.max(o.rateLimitMs, ra));

  let token = null, renewAt = 0, tokenPromise = null, renewTimer = null;
  let timer = null, watch = null, ctl = null, life = null, started = false, stopped = false, running = false;
  let connected = false, error = null, renewError = null, pausedUntil = 0, retry = o.retryMs, renewed401 = false;
  let lastDataAt = null, lastRecordAt = 0, lastSeedAt = null, gotData = false, live = null;
  const st = { tokens: 0, tokenErrors: 0, reconnects: 0, records: 0, positions: 0, statics: 0, seed: null };
  const reader = { bad: 0, tooLong: 0 };   // lettori chiusi; quello del flusso aperto (live) si somma in stats()
  const statics = new Map();   // mmsi → { sig, at }: dati statici mandati (solo se cambiano o dopo 10 min)

  const schedule = ms => {
    clearTimeout(timer);
    if (stopped) return;
    timer = setTimeout(() => { timer = null; run(); }, Math.max(0, ms)); timer.unref?.();
  };
  // segnale di una richiesta: tempo massimo e stop() della fonte (life)
  const signal = ms => AbortSignal.any([AbortSignal.timeout(ms), life.signal]);

  async function getToken(force) {
    if (!force && token && now() < renewAt) return token;
    if (tokenPromise) return tokenPromise;
    tokenPromise = (async () => {
      const body = new URLSearchParams({ client_id: id, client_secret: secret, scope: 'ais', grant_type: 'client_credentials' });
      let res;
      try {
        res = await fetch(tokenUrl, { method: 'POST', body, signal: signal(o.tokenTimeoutMs),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': ua } });
      } catch (err) { st.tokenErrors++; throw new Error(`token non ottenuto (${netError(err)})`); }
      if (res.status === 400 || res.status === 401) {
        st.tokenErrors++; await cancel(res);
        throw new CredentialsError(`credenziali rifiutate (HTTP ${res.status}): controlla i secret BARENTSWATCH_*`);
      }
      if (res.status === 429) {
        st.tokenErrors++; const ra = retryAfterMs(res); await cancel(res);
        throw new RateLimitError('token: troppe richieste (HTTP 429)', rateWait(ra));
      }
      let j = null;
      try { j = res.ok ? await res.json() : (await cancel(res), null); } catch { j = null; }
      if (!res.ok || !j || typeof j.access_token !== 'string' || !j.access_token) {
        st.tokenErrors++;
        throw new Error(res.ok ? 'token non valido nella risposta' : `token non ottenuto (HTTP ${res.status})`);
      }
      if (stopped) throw new Error('fermata');
      const lifeMs = (fin(j.expires_in) && j.expires_in > 0 ? j.expires_in : 3600) * 1000;
      token = j.access_token; st.tokens++;
      // rinnovo all'80 %, mai prima di minRenewMs (60 s: una durata brevissima non diventa un token al secondo) né oltre
      // maxRenewMs (12 h: una durata enorme non supera il massimo di setTimeout)
      renewAt = now() + Math.min(o.maxRenewMs, Math.max(o.minRenewMs, lifeMs * o.renewFrac));
      armRenew(renewAt - now());
      return token;
    })().finally(() => { tokenPromise = null; });
    return tokenPromise;
  }
  // rinnovo in sottofondo, solo con il flusso aperto (prima di ogni connessione lo fa getToken). Credenziali rifiutate:
  // flusso chiuso e pausa come all'avvio; altri errori: renewError e un nuovo tentativo più tardi (il flusso resta)
  function armRenew(ms) {
    clearTimeout(renewTimer);
    if (stopped) return;
    renewTimer = setTimeout(() => {
      renewTimer = null;
      if (stopped || !connected) return;
      getToken(true).then(() => { renewError = null; }, err => {
        if (stopped) return;
        if (err instanceof CredentialsError) { pausedUntil = now() + o.pauseMs; error = err.message; ctl?.abort(); return; }
        renewError = err.message;
        armRenew(err instanceof RateLimitError ? err.waitMs : o.minRenewMs);
      });
    }, Math.min(o.maxRenewMs, Math.max(o.minRenewMs, ms)));
    renewTimer.unref?.();
  }

  function pause(msg) {
    connected = false; token = null; error = msg;
    pausedUntil = now() + o.pauseMs;
    log.warn?.(`BarentsWatch: ${msg}, riprovo tra ${o.pauseMs / 1000}s`);
    ctx.changed?.();
    schedule(o.pauseMs);
  }
  function fail(msg, minMs = 0) {
    connected = false; error = msg; st.reconnects++;
    const delay = Math.min(Math.max(retry, minMs), Math.max(o.maxRetryMs, minMs));
    log.log?.(`BarentsWatch: ${msg}, riprovo tra ${delay / 1000}s`);
    ctx.changed?.();
    schedule(delay);
    retry = Math.min(retry * 2, o.maxRetryMs);
  }
  const tokenFailed = err => {
    if (err instanceof CredentialsError) pause(err.message);
    else fail(err.message, err instanceof RateLimitError ? err.waitMs : 0);
  };

  // un oggetto del flusso o della semina
  function onRecord(rec) {
    if (stopped) return;
    const r = toMessages(rec);
    if (!r) return;
    const t = now();
    st.records++; lastDataAt = t;
    if (!gotData) { gotData = true; renewed401 = false; }
    let res = 'ok';
    if (r.position) { st.positions++; res = ctx.emit(r.position.msg, { ts: r.position.ts, shipType: r.position.shipType }); }
    if (!r.static || res === 'stale' || res === 'future') return;
    const sig = JSON.stringify(r.static.Message), prev = statics.get(r.mmsi);
    if (prev && prev.sig === sig && t - prev.at < o.staticEveryMs) return;
    statics.delete(r.mmsi);
    if (statics.size >= o.staticMax) statics.delete(statics.keys().next().value);
    statics.set(r.mmsi, { sig, at: t });
    st.statics++;
    ctx.emit(r.static);
  }

  // semina: corpo letto a pezzi, annullato oltre seedMaxBytes
  async function seed(tok) {
    const t0 = Date.now();
    lastSeedAt = now();
    let n = 0;
    const rr = new RecordReader({ onRecord: x => { n++; onRecord(x); }, lineMax: o.seedMaxBytes, objMax: o.objMax });
    try {
      const res = await fetch(base + LATEST_PATH, { signal: signal(o.seedTimeoutMs),
        headers: { Authorization: 'Bearer ' + tok, Accept: 'application/json', 'User-Agent': ua } });
      if (!res.ok || !res.body) {
        await cancel(res);
        if (res.status === 401) token = null;   // la connessione del flusso ne chiede uno nuovo
        throw new Error(`HTTP ${res.status}`);
      }
      if (Number(res.headers.get('content-length')) > o.seedMaxBytes) { await cancel(res); throw new Error('risposta troppo grande'); }
      const dec = new TextDecoder();
      let bytes = 0;
      for await (const chunk of res.body) {
        if (stopped) break;
        bytes += chunk.length;
        if (bytes > o.seedMaxBytes) throw new Error('risposta troppo grande');
        rr.push(dec.decode(chunk, { stream: true }));
      }
      if (stopped) return;
      rr.push(dec.decode()); rr.end();
      st.seed = { at: lastSeedAt, records: n, ms: Date.now() - t0, error: null };
      log.log?.(`BarentsWatch: semina, ${n} navi in ${Date.now() - t0} ms`);
    } catch (err) {
      if (stopped) return;
      st.seed = { at: lastSeedAt, records: n, ms: Date.now() - t0, error: err?.name === 'TimeoutError' ? 'nessuna risposta in tempo' : String(err?.message || err).slice(0, 120) };
      log.log?.(`BarentsWatch: semina non riuscita (${st.seed.error})`);
    } finally {
      reader.bad += rr.bad; reader.tooLong += rr.tooLong;
    }
  }

  // un tentativo: token, semina se serve, flusso letto finché resta aperto
  async function run() {
    if (stopped || running) return;
    if (now() < pausedUntil) { schedule(pausedUntil - now()); return; }
    running = true;
    try { await attempt(); } catch (err) { if (!stopped) fail(String(err?.message || err).slice(0, 120)); } finally { running = false; }
  }
  async function attempt() {
    let tok;
    try { tok = await getToken(false); } catch (err) { if (!stopped) tokenFailed(err); return; }
    if (stopped) return;
    const t = now();
    if (seedOn && (lastDataAt == null || t - lastDataAt > o.seedGapMs) && (lastSeedAt == null || t - lastSeedAt >= o.seedMinMs)) {
      await seed(tok);
      if (stopped) return;
      if (!token) { try { tok = await getToken(false); } catch (err) { if (!stopped) tokenFailed(err); return; } }
      if (stopped) return;
    }
    const c = ctl = new AbortController();
    const onStop = () => c.abort();
    life.signal.addEventListener('abort', onStop, { once: true });
    let res, late = false;
    // intestazioni della risposta entro 30 s (poi vale il silenzio di 120 s)
    const ht = setTimeout(() => { late = true; c.abort(); }, o.headersMs);
    try {
      res = await fetch(base + STREAM_PATH, { signal: c.signal,
        headers: { Authorization: 'Bearer ' + tok, Accept: 'application/json', 'User-Agent': ua } });
    } catch (err) {
      life.signal.removeEventListener('abort', onStop);
      if (stopped) return;
      fail(late ? 'flusso senza risposta in 30 s' : `flusso non raggiungibile (${netError(err)})`);
      return;
    } finally { clearTimeout(ht); }
    if (res.status === 401) {
      life.signal.removeEventListener('abort', onStop);
      await cancel(res);
      token = null;
      if (!renewed401) { renewed401 = true; log.log?.('BarentsWatch: flusso rifiutato (401), rinnovo il token'); schedule(0); return; }
      fail('flusso rifiutato (HTTP 401) anche con un token nuovo');
      return;
    }
    if (res.status === 429) {
      life.signal.removeEventListener('abort', onStop);
      const ra = retryAfterMs(res); await cancel(res);
      fail('troppe richieste (HTTP 429)', rateWait(ra));
      return;
    }
    if (!res.ok || !res.body) {
      life.signal.removeEventListener('abort', onStop);
      await cancel(res); fail(`flusso rifiutato (HTTP ${res.status})`); return;
    }
    const openedAt = now();
    connected = true; error = null; renewError = null; gotData = false; lastRecordAt = openedAt;
    log.log?.('BarentsWatch: flusso aperto');
    ctx.changed?.();
    armRenew(renewAt - now());
    let silent = false;
    clearInterval(watch);
    watch = setInterval(() => {
      if (now() - lastRecordAt > o.silentMs) { silent = true; c.abort(); }
    }, Math.min(5000, Math.max(50, o.silentMs / 4)));
    watch.unref?.();
    const rr = live = new RecordReader({ onRecord: x => { lastRecordAt = now(); onRecord(x); }, lineMax: o.lineMax, objMax: o.objMax });
    const dec = new TextDecoder();
    let why = 'flusso chiuso dal server';
    try {
      for await (const chunk of res.body) rr.push(dec.decode(chunk, { stream: true }));
      rr.push(dec.decode()); rr.end();
    } catch (err) {
      why = `flusso interrotto (${netError(err)})`;
    } finally {
      clearInterval(watch); watch = null; live = null;
      life.signal.removeEventListener('abort', onStop);
      reader.bad += rr.bad; reader.tooLong += rr.tooLong;
    }
    if (stopped) { connected = false; return; }
    if (silent) why = `nessun dato da ${o.silentMs / 1000}s, riapro il flusso`;
    // credenziali rifiutate al rinnovo in sottofondo: pausa come all'avvio
    if (now() < pausedUntil) {
      connected = false; token = null;
      log.warn?.(`BarentsWatch: ${error}, riprovo tra ${Math.round((pausedUntil - now()) / 1000)}s`);
      ctx.changed?.();
      schedule(pausedUntil - now());
      return;
    }
    // backoff di nuovo al minimo solo se il flusso è rimasto aperto con dati per almeno stableMs (60 s): un flusso che
    // manda un dato e chiude non diventa 12 connessioni al minuto
    if (gotData && now() - openedAt >= o.stableMs) retry = o.retryMs;
    fail(why);
  }

  const state = t => (!hasCreds ? 'off' : t < pausedUntil ? 'paused' : connected ? 'connected' : error ? 'error' : 'connecting');
  return {
    name: 'barentswatch', label: 'BarentsWatch', code: 'bw', push: true,
    start() {
      if (started || !hasCreds) return;
      started = true; stopped = false;
      life = new AbortController();
      schedule(0);
    },
    stop() {
      stopped = true; started = false; connected = false;
      clearTimeout(timer); timer = null; clearTimeout(renewTimer); renewTimer = null;
      clearInterval(watch); watch = null;
      life?.abort(); ctl?.abort();
    },
    active: t => lastDataAt != null && t - lastDataAt < o.activeMs,
    connected: () => connected,
    error: () => (hasCreds ? error : null),
    stats(t) {
      const c = ctx.counter ? ctx.counter.stats(t) : {};
      return { ...c, state: state(t), connected, active: this.active(t), error: hasCreds ? error : null, renewError,
        lastDataAt: c.lastDataAt ?? lastDataAt, credentials: hasCreds, tokens: st.tokens, tokenErrors: st.tokenErrors,
        reconnects: st.reconnects, pausedS: t < pausedUntil ? Math.ceil((pausedUntil - t) / 1000) : 0,
        records: st.records, statics: st.statics, bad: reader.bad + (live ? live.bad : 0),
        tooLong: reader.tooLong + (live ? live.tooLong : 0), seed: st.seed };
    },
  };
}

module.exports = { create, RecordReader, toMessages, etaParts, BARENTSWATCH_DEFAULTS: DEFAULTS, STREAM_PATH, LATEST_PATH };
