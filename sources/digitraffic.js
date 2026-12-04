// Fonte Digitraffic (Fintraffic, Baltico; gruppo 6, lotto B, Piano 89 e resto del 90): flusso MQTT su WebSocket di
// meri.digitraffic.fi nel server, così la pagina non legge più il Baltico da sola quando il server lo ha (sources/index.js,
// riga 'digitraffic'). Client MQTT 3.1.1 di sources/mqtt.js sopra `ws`, sottoprotocollo 'mqtt', intestazione
// Digitraffic-User «BoatRadar/<versione>» (niente dati personali: regole di digitraffic.fi), clientId unico per processo
// (VM e Render insieme non si buttano fuori a vicenda), sessione pulita, keepalive 30 s. Argomenti vessels-v2/+/location,
// vessels-v2/+/metadata, vessels-v2/status. Mai più di 4 connessioni al minuto (il limite MQTT di Digitraffic senza
// l'intestazione è 5 al minuto per IP), attese crescenti da DIGITRAFFIC_RETRY_MS (15 s) a 5 min, tornate al minimo solo dopo
// un PUBLISH vero; dopo un 429 almeno 1 min. Semina REST all'avvio e dopo un buco di oltre 2 min (posizioni degli ultimi
// 30 min e metadati, gzip obbligatorio su digitraffic.fi). Nessuna eccezione esce dai gestori: un errore chiude la
// connessione e si riprova. Licenza dei dati: CC BY 4.0 (attribuzione nella pagina, SOURCE_CREDIT.digitraffic).
// Variabili: DIGITRAFFIC_MQTT_URL (default wss://meri.digitraffic.fi:443/mqtt), DIGITRAFFIC_URL (default
// https://meri.digitraffic.fi), DIGITRAFFIC_SEED (default 1; 0 = niente semina), DIGITRAFFIC_RETRY_MS (default 15000); solo
// per test e misure DIGITRAFFIC_MAX_PER_MIN, DIGITRAFFIC_PING_MS, DIGITRAFFIC_SILENCE_MS, DIGITRAFFIC_GAP_MS,
// DIGITRAFFIC_CONNACK_MS.

const http = require('http');
const https = require('https');
const crypto = require('crypto');
const WebSocket = require('ws');
const mqtt = require('./mqtt');
const { decodeEta } = require('../public/ais-logic');

const DEFAULTS = Object.freeze({
  mqttUrl: 'wss://meri.digitraffic.fi:443/mqtt', restUrl: 'https://meri.digitraffic.fi',
  retryMs: 15_000, maxRetryMs: 300_000, rateLimitMs: 60_000, maxPerMin: 4,
  pingMs: 30_000, pongMs: 15_000, silenceMs: 120_000, connackMs: 20_000,
  gapMs: 120_000, seedWindowMs: 30 * 60_000, seedTimeoutMs: 30_000, seedMaxBytes: 32 * 1024 * 1024, seedBatch: 1000,
});
const TOPICS = ['vessels-v2/+/location', 'vessels-v2/+/metadata', 'vessels-v2/status'];
const ACTIVE_MS = 3 * 60_000;   // fonte attiva: un PUBLISH di una nave negli ultimi 3 min (come le altre fonti)

const validMmsi = m => Number.isInteger(m) && m > 0 && m <= 999_999_999;
const num = (x, min, max) => typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max ? x : null;
const int = (x, min, max) => Number.isInteger(x) && x >= min && x <= max ? x : null;

// clientId: «boatradar-» + 6 caratteri [a-z0-9] a caso (23 al più, §3.1.3.1 di MQTT 3.1.1), uno per processo
function newClientId(bytes = crypto.randomBytes(6)) {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return 'boatradar-' + [...bytes].slice(0, 6).map(b => abc[b % abc.length]).join('');
}

// Argomento → { kind: 'location' | 'metadata' | 'status', mmsi }; 'locations' accettato (la documentazione usa le due forme)
function parseTopic(topic) {
  const p = String(topic).split('/');
  if (p[0] !== 'vessels-v2') return null;
  if (p.length === 2 && p[1] === 'status') return { kind: 'status', mmsi: null };
  if (p.length !== 3) return null;
  const mmsi = /^\d{1,9}$/.test(p[1]) ? Number(p[1]) : NaN;
  if (!validMmsi(mmsi)) return null;
  if (p[2] === 'location' || p[2] === 'locations') return { kind: 'location', mmsi };
  if (p[2] === 'metadata') return { kind: 'metadata', mmsi };
  return null;
}

// Posizione di Digitraffic (MQTT: time in secondi, sog, cog, navStat, rot, posAcc, raim, heading, lon, lat; i valori «non
// disponibile» AIS così come sono: 102,3, 360, 511, 15, −128) → PositionReport nel formato di aisstream, ts = ora della
// posizione in ms. MMSI dall'argomento. null se mancano ora o coordinate.
function toPosition(mmsi, loc) {
  if (!validMmsi(mmsi) || !loc || typeof loc !== 'object') return null;
  const lat = num(loc.lat, -90, 91), lon = num(loc.lon, -180, 181), time = num(loc.time, 0, 1e11);
  if (lat == null || lon == null || time == null) return null;
  const body = { Latitude: lat, Longitude: lon, Sog: num(loc.sog, 0, 102.3) ?? 102.3, Cog: num(loc.cog, 0, 360) ?? 360,
    TrueHeading: int(loc.heading, 0, 359) ?? 511, NavigationalStatus: int(loc.navStat, 0, 15) ?? 15,
    RateOfTurn: int(loc.rot, -128, 127) ?? -128, PositionAccuracy: loc.posAcc === true, Raim: loc.raim === true,
    RepeatIndicator: 0 };
  return { mmsi, ts: Math.round(time * 1000),
    msg: { MessageType: 'PositionReport', MetaData: { MMSI: mmsi }, Message: { PositionReport: body } } };
}

// Metadati di Digitraffic (MQTT: timestamp, destination, name, draught in decimi di metro, eta a bit come AIS, posType,
// refA-D, callSign, imo, type) → ShipStaticData con i soli campi presenti (server.js con staticFields non cancella i campi
// assenti). ETA: decodeEta di public/ais-logic.js, ora e minuto mancanti come i «non disponibile» AIS (24, 60). null se non
// c'è niente da dire.
function toStatic(mmsi, meta) {
  if (!validMmsi(mmsi) || !meta || typeof meta !== 'object') return null;
  const st = {};
  const text = x => typeof x === 'string' && x.trim() ? x : null;
  if (text(meta.name)) st.Name = meta.name;
  if (text(meta.callSign)) st.CallSign = meta.callSign;
  if (text(meta.destination)) st.Destination = meta.destination;
  if (int(meta.imo, 1, 9_999_999) != null) st.ImoNumber = meta.imo;
  if (int(meta.type, 1, 99) != null) st.Type = meta.type;
  if (num(meta.draught, 0.001, 255) != null) st.MaximumStaticDraught = Math.round(meta.draught) / 10;
  const ref = ['refA', 'refB', 'refC', 'refD'].map(k => meta[k]);
  if (ref.every(Number.isInteger)) st.Dimension = { A: ref[0], B: ref[1], C: ref[2], D: ref[3] };
  const eta = int(meta.eta, 1, 0xfffff) != null ? decodeEta(meta.eta) : null;
  if (eta) st.Eta = { Month: eta.month, Day: eta.day, Hour: eta.hour ?? 24, Minute: eta.minute ?? 60 };
  if (!Object.keys(st).length) return null;
  // MetaData senza ShipName: il nome passa dai dati statici, così un metadato più vecchio di quelli in memoria non lo cambia
  return { MessageType: 'ShipStaticData', MetaData: { MMSI: mmsi },
    Message: { ShipStaticData: st } };
}

// Ora dei metadati (timestamp in ms) se è un numero plausibile, altrimenti undefined (il server usa l'ora di arrivo)
const metaTs = meta => num(meta?.timestamp, 1e12, 1e14) ?? undefined;

// Semina REST: feature di /api/ais/v1/locations (GeoJSON, ora in timestampExternal ms) → { mmsi, loc } nella forma MQTT
function fromLocationFeature(f) {
  const p = f && typeof f === 'object' ? f.properties || {} : {};
  const mmsi = p.mmsi ?? f?.mmsi, c = f?.geometry?.coordinates;
  const t = num(p.timestampExternal, 0, 1e14);
  if (!validMmsi(mmsi) || !Array.isArray(c) || t == null) return null;
  return { mmsi, loc: { time: t / 1000, sog: p.sog, cog: p.cog, navStat: p.navStat, rot: p.rot, posAcc: p.posAcc, raim: p.raim,
    heading: p.heading, lon: c[0], lat: c[1] } };
}
// Voce di /api/ais/v1/vessels (referencePointA-D, shipType) → { mmsi, meta } nella forma MQTT (refA-D, type)
function fromVessel(v) {
  if (!v || typeof v !== 'object' || !validMmsi(v.mmsi)) return null;
  return { mmsi: v.mmsi, meta: { timestamp: v.timestamp, destination: v.destination, name: v.name, draught: v.draught, eta: v.eta,
    posType: v.posType, refA: v.referencePointA, refB: v.referencePointB, refC: v.referencePointC, refD: v.referencePointD,
    callSign: v.callSign, imo: v.imo, type: v.shipType } };
}

// Tetto delle connessioni: opens = ore delle aperture (le più vecchie prima, potate qui); → ms da aspettare (0 = subito).
// Finestra di 61 s (QA): con 60 s esatti, fra il timer e l'apertura vera, la quinta poteva cadere a 59,99 s dalla prima.
function openWait(opens, now, max = DEFAULTS.maxPerMin, windowMs = 61_000) {
  while (opens.length && now - opens[0] >= windowMs) opens.shift();
  return opens.length < max ? 0 : opens[0] + windowMs - now;
}

// ctx (da server.js): emit(msg, { ts, shipType }) → esito della porta comune (sources/merge.js), changed(), now(), env,
// userAgent («BoatRadar/<versione> (…)»: qui solo la prima parola), counter; fetchFn e WebSocketImpl solo per i test.
function create(ctx) {
  const env = ctx.env || process.env;
  const pos = (name, def) => { const n = Number(env[name]); return env[name] && Number.isFinite(n) && n > 0 ? n : def; };
  const o = { ...DEFAULTS, mqttUrl: env.DIGITRAFFIC_MQTT_URL || DEFAULTS.mqttUrl,
    restUrl: String(env.DIGITRAFFIC_URL || DEFAULTS.restUrl).replace(/\/+$/, ''),
    retryMs: pos('DIGITRAFFIC_RETRY_MS', DEFAULTS.retryMs), maxPerMin: pos('DIGITRAFFIC_MAX_PER_MIN', DEFAULTS.maxPerMin),
    seedMaxBytes: pos('DIGITRAFFIC_SEED_MAX_BYTES', DEFAULTS.seedMaxBytes),
    pingMs: pos('DIGITRAFFIC_PING_MS', DEFAULTS.pingMs), silenceMs: pos('DIGITRAFFIC_SILENCE_MS', DEFAULTS.silenceMs),
    connackMs: pos('DIGITRAFFIC_CONNACK_MS', DEFAULTS.connackMs),
    gapMs: pos('DIGITRAFFIC_GAP_MS', DEFAULTS.gapMs) };
  o.pongMs = Math.min(DEFAULTS.pongMs, o.pingMs);
  o.maxRetryMs = Math.max(o.retryMs, DEFAULTS.maxRetryMs);
  const seedOn = String(env.DIGITRAFFIC_SEED ?? '1').trim() !== '0';
  const user = String(ctx.userAgent || 'BoatRadar/1.0').split(' ')[0];   // «BoatRadar/<versione>»
  const fetchFn = ctx.fetchFn || globalThis.fetch;
  const WS = ctx.WebSocketImpl || WebSocket;
  const now = () => (ctx.now ? ctx.now() : Date.now());
  const clientId = newClientId();
  const keepalive = Math.max(1, Math.round(o.pingMs / 1000));

  let started = false, stopped = false, current = null, reconnectTimer = null, watchTimer = null;
  let connected = false, subscribed = false, error = null, lastDataAt = null, retry = o.retryMs, nextRetryAt = null;
  let closeReason = null;   // motivo dell'ultima chiusura decisa da qui (resta anche dopo una connessione riuscita)
  let pausedUntil = 0, connections = 0, reconnects = 0, badPayloads = 0, statusUpdated = null;
  let session = null;   // { ws, decoder, openedAt, lastPacket, pingAt, gotPublish, rateLimited, connackAt }
  const opens = [];
  let seeding = false, seedCtl = null, seedSt = null, seededAt = null;

  const send = (ws, buf) => { try { if (ws.readyState === WS.OPEN) ws.send(buf); } catch { /* chiusa nel frattempo */ } };
  const schedule = ms => {
    clearTimeout(reconnectTimer);
    nextRetryAt = now() + ms;
    reconnectTimer = setTimeout(connect, ms);
    reconnectTimer.unref?.();
  };
  const kill = (ws, why) => {
    if (why) error = closeReason = why;
    try { ws.terminate(); } catch { /* già chiusa */ }
  };

  function connect() {
    reconnectTimer = null; nextRetryAt = null;
    if (stopped) return;
    if (current && (current.readyState === WS.OPEN || current.readyState === WS.CONNECTING)) return;
    const t = now();
    const wait = Math.max(openWait(opens, t, o.maxPerMin), pausedUntil - t);
    if (wait > 0) { schedule(wait); return; }
    opens.push(t); connections++;
    // proxy di diagnosi come per aisstream (NODE_USE_ENV_PROXY=1): ws apre la connessione da sé
    const agent = env.NODE_USE_ENV_PROXY === '1' ? { agent: o.mqttUrl.startsWith('wss:') ? https.globalAgent : http.globalAgent } : {};
    let ws;
    try {
      // revisione 4: tetto al messaggio WebSocket (un pacchetto MQTT ha al più 256 KB)
      ws = current = new WS(o.mqttUrl, 'mqtt', { ...agent, headers: { 'Digitraffic-User': user }, perMessageDeflate: false,
        handshakeTimeout: o.connackMs, maxPayload: mqtt.MAX_PACKET * 4 });
    } catch (err) {
      error = 'indirizzo MQTT non valido: ' + String(err?.message || err).slice(0, 120);
      schedule(retry); retry = Math.min(retry * 2, o.maxRetryMs);
      return;
    }
    const s = session = { ws, decoder: new mqtt.Decoder(), openedAt: t, lastPacket: t, pingAt: null, gotPublish: false,
      rateLimited: false, connackAt: null, subackAt: null, lastPublish: null };
    ws.on('open', () => {
      s.lastPacket = now();
      send(ws, mqtt.encodeConnect({ clientId, keepalive, clean: true }));
    });
    ws.on('message', data => {
      if (session !== s) return;
      let packets;
      try { packets = s.decoder.push(Buffer.isBuffer(data) ? data : Buffer.from(data)); }
      catch (err) { kill(ws, 'flusso MQTT non valido: ' + String(err?.message || err).slice(0, 120)); return; }
      s.lastPacket = now();
      for (const p of packets) {
        try { onPacket(s, p); } catch (err) { console.error('digitraffic: errore su un pacchetto:', err?.message || err); }
      }
    });
    ws.on('error', err => {
      const m = String(err?.message || err).slice(0, 160);
      error = m;
      if (/\b429\b/.test(m)) { s.rateLimited = true; error = 'troppe connessioni (429), pausa di almeno 1 min'; }
    });
    ws.on('close', code => {
      if (session === s) session = null;
      if (current === ws) current = null;
      const was = connected;
      connected = false; subscribed = false;
      if (was) reconnects++;
      try { ctx.changed?.(); } catch { /* lo stato si ricalcola al prossimo evento */ }
      if (stopped) return;
      if (s.rateLimited) pausedUntil = now() + o.rateLimitMs;
      // attesa vera: backoff, pausa dopo un 429 e tetto delle connessioni al minuto (QA: il log diceva solo il backoff)
      const delay = Math.max(s.rateLimited ? Math.max(retry, o.rateLimitMs) : retry, openWait(opens, now(), o.maxPerMin));
      console.log(`digitraffic: connessione chiusa (codice ${code}), riprovo tra ${Math.round(delay / 1000)}s`);
      schedule(delay);
      retry = Math.min(retry * 2, o.maxRetryMs);
    });
  }

  function onPacket(s, p) {
    const ws = s.ws;
    if (p.type === 'connack') {
      if (p.returnCode !== 0) { kill(ws, `il broker rifiuta la connessione: ${mqtt.CONNACK_TEXT[p.returnCode] || 'codice ' + p.returnCode}`); return; }
      s.connackAt = now();
      send(ws, mqtt.encodeSubscribe(1, TOPICS.map(topic => ({ topic, qos: 0 }))));
      return;
    }
    if (p.type === 'suback') {
      // revisione 2: collegata solo con la sottoscrizione accettata; un argomento rifiutato (0x80) chiude la connessione
      // (backoff normale): una connessione aperta ma senza dati non conta come fonte a flusso collegata
      if (!p.granted.length || p.granted.some(g => g === 0x80)) { kill(ws, 'sottoscrizione rifiutata dal broker'); return; }
      s.subackAt = now();
      subscribed = connected = true; error = null;
      console.log(`digitraffic: connesso (MQTT, ${clientId}), sottoscrizione accettata`);
      ctx.changed?.();
      // dopo un buco di oltre 2 min (o all'avvio, se la semina non è già partita) le posizioni perse dal REST
      const t = now();
      if ((lastDataAt == null || t - lastDataAt > o.gapMs) && (seededAt == null || t - seededAt > o.gapMs)) seed(lastDataAt);
      return;
    }
    if (p.type === 'pingresp') { s.pingAt = null; return; }
    if (p.type !== 'publish') return;
    s.lastPublish = now();
    if (p.qos === 1 && p.id != null) send(ws, mqtt.encodePuback(p.id));
    const tp = parseTopic(p.topic);
    if (!tp) return;
    let body;
    try { body = JSON.parse(p.payload.toString('utf8')); } catch { badPayloads++; return; }
    if (tp.kind === 'status') { const u = num(body?.updated, 0, 1e11); if (u != null) statusUpdated = u * 1000; return; }
    const r = tp.kind === 'location' ? toPosition(tp.mmsi, body) : toStatic(tp.mmsi, body);
    if (!r) { badPayloads++; return; }
    // un PUBLISH vero: l'attesa della prossima riconnessione torna al minimo
    if (!s.gotPublish) { s.gotPublish = true; retry = o.retryMs; }
    const wasActive = active(now());
    lastDataAt = now();
    // revisione 5: dei metadati l'ora della fonte (timestamp in ms), così i dati statici non sembrano appena ricevuti
    if (tp.kind === 'location') ctx.emit(r.msg, { ts: r.ts }); else ctx.emit(r, { ts: metaTs(body) });
    if (!wasActive) ctx.changed?.();
  }

  // Controllo ogni secondo (al più ogni metà del ping): CONNACK entro connackMs (20 s), SUBACK entro altrettanto dal CONNACK,
  // PINGREQ ogni pingMs, PINGRESP entro 15 s, nessun PUBLISH per silenceMs (2 min) dalla sottoscrizione → chiusura e
  // riconnessione (revisione 2: il silenzio si misura sui PUBLISH, non sui PINGRESP)
  function watch() {
    const s = session;
    if (!s || s.ws.readyState !== WS.OPEN) return;
    const t = now();
    if (!s.connackAt) { if (t - s.lastPacket > o.connackMs) kill(s.ws, 'nessuna risposta alla connessione MQTT'); return; }
    if (!s.subackAt) { if (t - s.connackAt > o.connackMs) kill(s.ws, 'nessuna risposta alla sottoscrizione MQTT'); return; }
    if (t - (s.lastPublish ?? s.subackAt) > o.silenceMs) { kill(s.ws, `nessun dato da ${Math.round(o.silenceMs / 1000)}s`); return; }
    if (s.pingAt != null && t - s.pingAt > o.pongMs) { kill(s.ws, 'nessuna risposta al ping'); return; }
    if (s.pingAt == null && t - (s.lastPingSent ?? s.connackAt) >= o.pingMs) {
      s.pingAt = s.lastPingSent = t;
      send(s.ws, mqtt.encodePingreq());
    }
  }

  async function getJson(path, signal) {
    const res = await fetchFn(o.restUrl + path, { signal,
      headers: { 'Digitraffic-User': user, 'Accept-Encoding': 'gzip', Accept: 'application/json' } });
    const name = path.split('?')[0], drop = () => res.body?.cancel?.().catch(() => {});
    if (!res.ok) { drop(); throw new Error(`${name}: HTTP ${res.status}`); }
    const big = () => new Error(`${name}: risposta troppo grande`);
    const len = Number(res.headers?.get?.('content-length'));
    if (Number.isFinite(len) && len > o.seedMaxBytes) { drop(); throw big(); }
    // QA: corpo letto a stream, già decompresso da fetch, contando i byte decompressi: oltre seedMaxBytes si interrompe
    // subito (un gzip di 400 KB che diventa 400 MB non arriva mai in memoria)
    if (!res.body?.getReader) {
      const buf = await res.arrayBuffer();
      if (buf.byteLength > o.seedMaxBytes) throw big();
      return JSON.parse(Buffer.from(buf).toString('utf8'));
    }
    const reader = res.body.getReader(), chunks = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > o.seedMaxBytes) { reader.cancel().catch(() => {}); throw big(); }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }

  // Semina: posizioni degli ultimi 30 min e metadati. Alla prima (since null) solo i metadati delle navi con una posizione
  // seminata (la lista completa ha anche navi non più in giro: niente voci inutili in vessels e nello snapshot); dopo un buco
  // i metadati cambiati da poco prima del buco (from). A blocchi di 1000 con setImmediate fra l'uno e l'altro.
  async function seed(since = null) {
    if (!seedOn || seeding || stopped) return;
    seeding = true; seededAt = now();
    const t0 = now(), ctl = seedCtl = new AbortController();
    const signal = AbortSignal.any([ctl.signal, AbortSignal.timeout(o.seedTimeoutMs)]);
    try {
      const from = since == null ? null : Math.max(0, since - 60_000);
      // una richiesta dopo l'altra (QA): al più una risposta grande in memoria alla volta
      const locs = await getJson(`/api/ais/v1/locations?from=${t0 - o.seedWindowMs}`, signal);
      const vess = await getJson(`/api/ais/v1/vessels${from != null ? `?from=${from}` : ''}`, signal);
      const positions = (Array.isArray(locs?.features) ? locs.features : []).map(fromLocationFeature).filter(Boolean);
      const metas = (Array.isArray(vess) ? vess : []).map(fromVessel).filter(Boolean);
      const types = new Map(metas.map(m => [m.mmsi, int(m.meta.type, 1, 99)]));
      const seen = new Set();
      let nPos = 0, nMeta = 0, i = 0;
      const pause = async () => { if (++i % o.seedBatch === 0) await new Promise(r => setImmediate(r)); return stopped; };
      for (const { mmsi, loc } of positions) {
        if (await pause()) return;
        const r = toPosition(mmsi, loc);
        if (!r) continue;
        seen.add(mmsi); nPos++;
        ctx.emit(r.msg, { ts: r.ts, shipType: types.get(mmsi) ?? undefined });
      }
      for (const { mmsi, meta } of metas) {
        if (await pause()) return;
        if (since == null && !seen.has(mmsi)) continue;
        const msg = toStatic(mmsi, meta);
        if (msg) { ctx.emit(msg, { ts: metaTs(meta) }); nMeta++; }
      }
      seedSt = { at: now(), locations: nPos, vessels: nMeta, ms: now() - t0, error: null };
      console.log(`digitraffic: semina ${nPos} posizioni e ${nMeta} navi in ${seedSt.ms} ms`);
    } catch (err) {
      const m = err?.name === 'TimeoutError' ? `nessuna risposta in ${o.seedTimeoutMs / 1000} s` : String(err?.message || err).slice(0, 160);
      seedSt = { at: now(), locations: 0, vessels: 0, ms: now() - t0, error: m };
      if (!stopped) console.warn('digitraffic: semina non riuscita:', m);
    } finally {
      seeding = false;
      if (seedCtl === ctl) seedCtl = null;
    }
  }

  function active(t) { return lastDataAt != null && t - lastDataAt < ACTIVE_MS; }

  return {
    name: 'digitraffic', label: 'Digitraffic', code: 'dt', push: true, clientId,
    start() {
      if (started) return;
      started = true; stopped = false;
      seed();
      connect();
      watchTimer = setInterval(watch, Math.max(10, Math.min(1000, Math.floor(o.pingMs / 2))));
      watchTimer.unref?.();
    },
    stop() {
      stopped = true; started = false; connected = subscribed = false;
      clearTimeout(reconnectTimer); reconnectTimer = null; nextRetryAt = null;
      clearInterval(watchTimer); watchTimer = null;
      seedCtl?.abort();
      const ws = current;
      if (ws) {
        send(ws, mqtt.encodeDisconnect());
        try { if (ws.readyState === WS.CONNECTING) ws.terminate(); else ws.close(1000, 'arresto'); } catch { /* già chiusa */ }
      }
    },
    active,
    connected: () => connected,
    error: () => error,
    stats(t) {
      const c = ctx.counter ? ctx.counter.stats(t) : {};
      const state = stopped || !started ? 'off' : connected ? 'connected' : pausedUntil > t ? 'paused' : error ? 'error' : 'connecting';
      return { ...c, state, connected, active: active(t), error, closeReason, lastDataAt, subscribed, clientId, connections, reconnects,
        nextRetryAt: reconnectTimer ? nextRetryAt : null, badPayloads, statusUpdated, seed: seedSt };
    },
  };
}

module.exports = { create, DEFAULTS, TOPICS, newClientId, parseTopic, toPosition, toStatic, metaTs, fromLocationFeature, fromVessel,
  openWait };
