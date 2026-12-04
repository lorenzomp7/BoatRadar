// Fonte aisstream.io (gruppo 6, lotto A, Piano 87): connessione WebSocket spostata quasi alla lettera da server.js
// (connect, retry, current, lastMessage, riapertura dopo 90 s di silenzio) più la pensione dopo la chiusura di aisstream
// (31/12/2026, RetirePolicy). Le righe di log sono identiche a prima: i test le cercano. Una sola connessione per chiave;
// dopo un 429 almeno un minuto di attesa; la staffetta (standby.js) resta in server.js e chiama take() / release().

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const WebSocket = require('ws');

const KEY_FILE = path.join(__dirname, '..', 'aisstream-key.txt');
const BBOX = [[[-90, -180], [90, 180]]]; // tutto il mondo: [lat, lon] sud-ovest, nord-est
const ACTIVE_MS = 3 * 60_000;            // fonte attiva: un messaggio con MMSI negli ultimi 3 min
const RETIRE_DEFAULTS = Object.freeze({ endAt: Date.UTC(2027, 0, 1), maxEmpty: 5, retryMs: 3_600_000 });

// Ora di fine come ms o testo ISO; altrimenti il default (1/1/2027 00:00 UTC)
function parseEndAt(v, def = RETIRE_DEFAULTS.endAt) {
  if (v == null || String(v).trim() === '') return def;
  const s = String(v).trim(), n = Number(s);
  if (/^-?\d+$/.test(s) && Number.isFinite(n)) return n;
  const d = Date.parse(s);
  return Number.isFinite(d) ? d : def;
}

// Pensione di aisstream (parte pura, senza timer). Due motivi:
// 'end-date'     → dall'ora endAt (aisstream chiude il 31/12/2026): un tentativo subito (avvio o «take» della staffetta), poi a
//                  ogni chiusura il prossimo fra retryMs (1 h); se risponde ancora i dati si usano, la pensione resta;
// 'empty-closes' → maxEmpty (5) chiusure di fila senza nessun messaggio con MMSI dall'apertura: prossimo tentativo fra 1 h,
//                  poi uno all'ora; un messaggio con MMSI la toglie e si torna al backoff normale.
// Non contano le chiusure nostre (staffetta, stop, SIGTERM) né quelle dopo un 429.
class RetirePolicy {
  constructor({ endAt = RETIRE_DEFAULTS.endAt, maxEmpty = RETIRE_DEFAULTS.maxEmpty, retryMs = RETIRE_DEFAULTS.retryMs } = {}) {
    this.endAt = endAt; this.maxEmpty = maxEmpty; this.retryMs = retryMs;
    this.reason = null; this.since = null; this.emptyCloses = 0; this.nextRetryAt = null; this.gotData = false;
  }
  get retired() { return this.reason != null; }
  // ora di fine passata: pensione 'end-date' (dalla prima volta che lo si vede); → true se cambia adesso
  check(now) {
    if (this.reason === 'end-date' || !(now >= this.endAt)) return false;
    this.reason = 'end-date'; this.since = now;
    return true;
  }
  opened() { this.gotData = false; }
  // un messaggio con MMSI: → true se toglie la pensione per chiusure vuote
  data() {
    this.gotData = true; this.emptyCloses = 0;
    if (this.reason !== 'empty-closes') return false;
    this.reason = null; this.since = null; this.nextRetryAt = null;
    return true;
  }
  // chiusura: → attesa prima del prossimo tentativo in pensione (ms), o null = backoff normale
  closed(now, { ours = false, rateLimited = false } = {}) {
    this.check(now);
    if (!ours && !rateLimited && !this.gotData) this.emptyCloses++;
    if (!this.reason && this.emptyCloses >= this.maxEmpty) { this.reason = 'empty-closes'; this.since = now; }
    this.gotData = false;
    if (!this.reason || ours) return null;
    this.nextRetryAt = now + this.retryMs;
    return this.retryMs;
  }
  // in pensione: ms prima del prossimo tentativo dovuto (0 = subito)
  wait(now) { return this.reason && this.nextRetryAt != null && this.nextRetryAt > now ? this.nextRetryAt - now : 0; }
  stats() {
    return this.reason ? { reason: this.reason, since: this.since, emptyCloses: this.emptyCloses, nextRetryAt: this.nextRetryAt } : null;
  }
}

// ctx (da server.js): emit(msg) (messaggio così com'è, src null), changed(), now(), env; più le parti di aisstream:
// status (hasKey, connected, error, compression: oggetto di server.js, letto da /api/status), health (FlowHealth),
// subscribedTypes, standbyWaiting() (staffetta).
function create(ctx) {
  const env = ctx.env || process.env, status = ctx.status, health = ctx.health;
  const num = (name, def) => { const n = Number(env[name]); return env[name] && Number.isFinite(n) && n > 0 ? n : def; };
  const RETRY0 = num('AISSTREAM_RETRY_MS', 1000);   // prima attesa del backoff (solo test)
  const policy = new RetirePolicy({ endAt: parseEndAt(env.AISSTREAM_END_AT), maxEmpty: num('AISSTREAM_MAX_EMPTY', 5),
    retryMs: num('AISSTREAM_RETIRED_RETRY_MS', 3_600_000) });
  const standbyWaiting = ctx.standbyWaiting || (() => false);
  const counter = ctx.counter;
  let retry = RETRY0;
  let current = null;   // connessione aperta con aisstream.io
  let lastMessage = 0;  // ora dell'ultimo messaggio ricevuto
  let lastDataAt = null;   // ora dell'ultimo messaggio con MMSI
  let reconnectTimer = null, silenceTimer = null, started = false, stopped = false;
  let ours = null;      // connessione chiusa da noi (staffetta, stop): non conta per la pensione

  function readKey() {
    if (env.AISSTREAM_KEY) return env.AISSTREAM_KEY.trim();
    try { return fs.readFileSync(KEY_FILE, 'utf8').trim(); } catch { return ''; }
  }
  const schedule = ms => { clearTimeout(reconnectTimer); reconnectTimer = setTimeout(connect, ms); };

  function connect() {
    reconnectTimer = null;
    if (stopped) return;
    const key = readKey();
    status.hasKey = !!key;
    if (!key) { reconnectTimer = setTimeout(connect, 5000); return; } // riprova: la chiave può essere aggiunta a server avviato
    if (standbyWaiting()) return;   // riserva: la chiave la usa il principale
    if (current && (current.readyState === WebSocket.OPEN || current.readyState === WebSocket.CONNECTING)) return;
    if (policy.check(ctx.now())) ctx.changed();
    // in pensione: un solo tentativo all'ora (al primo, all'avvio o al «take», subito)
    const wait = policy.wait(ctx.now());
    if (wait > 0) { schedule(wait); return; }

    const url = env.AISSTREAM_URL || 'wss://stream.aisstream.io/v0/stream';
    // Diagnosi con un proxy come Proxelar (AGENTS.md): con NODE_USE_ENV_PROXY=1 Node legge HTTPS_PROXY/HTTP_PROXY,
    // ma ws apre la connessione da sé e il proxy va passato esplicitamente come agent
    const options = env.NODE_USE_ENV_PROXY === '1'
      ? { agent: url.startsWith('wss:') ? https.globalAgent : http.globalAgent } : {};
    const ws = current = new WebSocket(url, { ...options, perMessageDeflate: true });
    let received = false, rateLimited = false;
    policy.opened();
    ws.on('open', () => {
      lastMessage = Date.now();
      const negotiated = /permessage-deflate/.test(ws.extensions);
      status.compression = { negotiated, confirmed: null };
      console.log(`aisstream.io: connesso (compressione: ${negotiated ? 'sì' : 'no'}), invio sottoscrizione`);
      status.connected = true;
      ctx.changed();   // dataVersion++ e UptimeLog (revisione 8)
      // punto 17: i tipi in più viaggiano sulla stessa connessione (una sola per chiave)
      ws.send(JSON.stringify({ APIKey: key, BoundingBoxes: BBOX, FilterMessageTypes: ctx.subscribedTypes }));
    });
    ws.on('message', data => {
      lastMessage = Date.now();
      try {
        const msg = JSON.parse(data.toString('utf8'));
        ctx.emit(msg);
        if (msg.error) console.error('aisstream.io rifiuta la richiesta:', msg.error);
        else if (msg.MessageType === 'SubscriptionConfirmation') {
          const on = msg.Message?.CompressionEnabled === true;
          console.log(`aisstream.io: sottoscrizione confermata (compressione: ${on ? 'sì' : 'no'})`);
          if (!on) console.warn('aisstream.io: connessione non compressa, aisstream può scartare messaggi per limitare la banda');
        } else if (!received) { received = true; console.log('aisstream.io: arrivano i dati'); }
        // l'attesa torna a 1 s solo con un vero messaggio AIS: dopo un {error} (es. chiave scaduta) o la sola
        // conferma seguiti dalla chiusura il backoff deve continuare a crescere, non riconnettersi ogni secondo
        if (!msg.error && msg.MetaData?.MMSI) {
          retry = RETRY0; lastDataAt = lastMessage;
          if (policy.data()) { console.log('aisstream.io: di nuovo dati, torno in servizio'); ctx.changed(); }
        }
      } catch (err) { console.error('messaggio non valido:', err.message); }
    });
    ws.on('error', err => {
      ctx.changed();
      console.error('aisstream.io errore:', err.message);
      status.error = 'aisstream.io: ' + err.message;
      if (/\b429\b/.test(err.message)) {
        // troppe connessioni con questa chiave: aisstream va lasciato in pace per un po'
        rateLimited = true;
        retry = Math.max(retry, 60000);
        status.error = `aisstream.io: troppe connessioni (429), riprovo tra ${Math.round(retry / 60000)} min`;
      }
    });
    ws.on('close', (code, reason) => {
      reason = reason.toString();
      const mine = ours === ws || stopped || standbyWaiting();
      if (ours === ws) ours = null;
      const wasRetired = policy.retired;
      const away = policy.closed(ctx.now(), { ours: mine, rateLimited });
      if (!wasRetired && policy.retired && policy.reason === 'empty-closes') {
        console.log(`aisstream.io: nessun dato da ${policy.emptyCloses} tentativi, in pensione: riprovo ogni ${policy.retryMs / 1000}s`);
      }
      const delay = away != null ? Math.max(away, retry) : retry;
      console.log(`aisstream.io: connessione chiusa (codice ${code}${reason ? ', ' + reason : ''}), riprovo tra ${delay / 1000}s`);
      if (!received && !status.error && !standbyWaiting()) status.error = `aisstream.io ha chiuso la connessione (codice ${code}${reason ? ': ' + reason : ''})`;
      status.connected = false;
      if (!policy.retired) health.reconnect(Date.now());   // punto 34; in pensione niente riconnessioni contate
      ctx.changed();   // dataVersion++ e UptimeLog (revisione 8)
      if (stopped) return;
      if (standbyWaiting()) { retry = RETRY0; return; }   // staffetta: chiave lasciata al principale
      reconnectTimer = setTimeout(connect, delay);
      if (away == null) retry = Math.min(retry * 2, 5 * 60000);
    });
  }

  return {
    name: 'aisstream', code: null, push: true, policy,
    start() {
      if (started) return;
      started = true; stopped = false;
      connect();
      // aisstream.io a volte smette di inviare dati senza chiudere la connessione: in quel caso la riapro
      silenceTimer = setInterval(() => {
        if (current?.readyState === WebSocket.OPEN && Date.now() - lastMessage > 90000) {
          console.log('aisstream.io: nessun dato da 90s, riapro la connessione');
          current.terminate();
        }
      }, 30000);
      silenceTimer.unref();
    },
    stop() {
      stopped = true; started = false;
      clearTimeout(reconnectTimer); reconnectTimer = null;
      clearInterval(silenceTimer); silenceTimer = null;
      if (current && current.readyState !== WebSocket.CLOSED) { ours = current; current.close(1000, 'arresto'); }
    },
    // staffetta (standby.js): il principale non risponde → collegarsi (in pensione si rispetta il tentativo dell'ora)
    take() {
      retry = RETRY0;
      if (policy.check(ctx.now())) ctx.changed();
      const wait = policy.wait(ctx.now());
      if (wait > 0) { if (!reconnectTimer) schedule(wait); return; }
      connect();
    },
    // il principale risponde di nuovo → chiave lasciata (chiusura nostra, non conta per la pensione)
    release() {
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      status.error = null;
      if (current) ours = current;
      current?.close(1000, 'staffetta');
    },
    lastMessage: () => lastMessage,
    retired: () => policy.retired,
    active: now => lastDataAt != null && now - lastDataAt < ACTIVE_MS,
    connected: () => !!status.connected,
    stats(now) {
      const c = counter ? counter.stats(now) : {};
      const state = !status.hasKey ? 'off' : standbyWaiting() ? 'waiting' : status.connected ? 'connected'
        : policy.retired ? 'retired' : retry >= 60000 && /429/.test(status.error || '') ? 'paused'
        : current?.readyState === WebSocket.CONNECTING ? 'connecting' : status.error ? 'error' : 'connecting';
      return { ...c, state, connected: !!status.connected, active: this.active(now), error: status.error || null,
        lastDataAt, retired: policy.stats(), endAt: policy.endAt };
    },
  };
}

module.exports = { create, RetirePolicy, RETIRE_DEFAULTS, parseEndAt, BBOX };
