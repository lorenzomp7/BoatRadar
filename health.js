// Salute del flusso di aisstream (gruppo 5, lotto A, punto 34; decisione 3 del piano). Classe pura senza timer: l'ora la
// passa chi chiama (server.js usa Date.now(), i test un'ora finta). Sulla VM non c'è una piattaforma di log e avvisi: i
// numeri vanno in /api/status (health) e ogni avviso che inizia o finisce in una riga «salute: …» di docker logs.
//
// Contatori per minuto (anelli Uint32Array di MIN_SLOTS minuti: messaggi, posizioni accettate, scartate, riconnessioni) e
// per ora (24 ore di messaggi), avanzati per differenza di minuto e di ora anche dopo ore senza messaggi. Un'ora che torna
// indietro conta nel minuto in corso; ore non finite si ignorano: mai eccezioni.

const MIN = 60000, HOUR = 3600e3;
const MIN_SLOTS = 62;   // 60 minuti completi per minutes/avg60 + il minuto in corso + uno per i 60 prima dell'ultimo (low-rate)
const HOUR_SLOTS = 24;

const HEALTH_DEFAULTS = Object.freeze({
  silentMs: 90000,          // connesso ma nessun messaggio da 90 s (come il controllo che riapre la connessione)
  disconnectedMs: 90000,    // senza connessione da più di 90 s
  lowRateMinMinutes: 30,    // low-rate: almeno 30 minuti con messaggi fra i 60 prima dell'ultimo completo…
  lowRateMinAvg: 100,       // …con una media di almeno 100 al minuto
  rejectsRate: 0.05,        // più del 5 % delle posizioni scartate nell'ultima ora…
  rejectsMin: 50,           // …su almeno 50 posizioni (3 scartate su 3 non dicono niente)
  reconnectsMax: 6,         // più di 6 riconnessioni nell'ultima ora
});
const CLEAR = 0.8;   // revisione 4: un avviso con un valore finisce sotto l'80 % della sua soglia
const ORDER = ['no-key', 'disconnected', 'silent', 'low-rate', 'uncompressed', 'rejects', 'reconnects'];

const finite = x => typeof x === 'number' && Number.isFinite(x);
const dots = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const mins = ms => Math.max(1, Math.floor(ms / MIN));
const r4 = x => Math.round(x * 1e4) / 1e4;

class Ring {
  constructor(n) { this.a = new Uint32Array(n); this.n = n; }
  get(i) { return this.a[((i % this.n) + this.n) % this.n]; }
  inc(i, k = 1) { const j = ((i % this.n) + this.n) % this.n; this.a[j] = Math.min(0xffffffff, this.a[j] + k); }
  clear(i) { this.a[((i % this.n) + this.n) % this.n] = 0; }
}

class FlowHealth {
  constructor({ now = Date.now(), ...opts } = {}) {
    this.o = { ...HEALTH_DEFAULTS, ...opts };
    const t = finite(now) ? now : 0;
    this.start = t;
    this.startMin = Math.floor(t / MIN);
    this.curMin = this.startMin;
    this.curHour = Math.floor(t / HOUR);
    this.msg = new Ring(MIN_SLOTS); this.acc = new Ring(MIN_SLOTS); this.rej = new Ring(MIN_SLOTS); this.rec = new Ring(MIN_SLOTS);
    this.hours = new Ring(HOUR_SLOTS);
    this.downSince = t;        // all'avvio non c'è ancora la connessione
    this.since = new Map();    // codice → inizio della condizione (stabile fra due chiamate)
    this.held = new Map();     // revisione 4: avvisi attivi per check(): codice → { since, text, missing }
    this.metrics = {};         // valori dell'ultimo conditions(), per l'uscita con isteresi
  }

  // porta gli anelli al minuto e all'ora di now (azzera i minuti e le ore passati, al più una volta ciascuno)
  advance(now) {
    if (!finite(now)) return false;
    const m = Math.floor(now / MIN), h = Math.floor(now / HOUR);
    if (m > this.curMin) {
      for (let i = Math.max(this.curMin + 1, m - MIN_SLOTS + 1); i <= m; i++) {
        this.msg.clear(i); this.acc.clear(i); this.rej.clear(i); this.rec.clear(i);
      }
      this.curMin = m;
    }
    if (h > this.curHour) {
      for (let i = Math.max(this.curHour + 1, h - HOUR_SLOTS + 1); i <= h; i++) this.hours.clear(i);
      this.curHour = h;
    }
    return true;
  }

  // kind: 'msg' (messaggio AIS ricevuto), 'accepted' (posizione accettata), 'rejected' (posizione scartata)
  add(kind, now) {
    if (!this.advance(now)) return;
    if (kind === 'msg') { this.msg.inc(this.curMin); this.hours.inc(this.curHour); }
    else if (kind === 'accepted') this.acc.inc(this.curMin);
    else if (kind === 'rejected') this.rej.inc(this.curMin);
  }

  // connessione con aisstream chiusa (server.js, evento close): conta e segna l'inizio della disconnessione
  reconnect(now) {
    if (!this.advance(now)) return;
    this.rec.inc(this.curMin);
    this.downSince = now;
  }

  sum(ring, from, to) { let s = 0; for (let i = Math.max(from, this.startMin, this.curMin - MIN_SLOTS + 1); i <= to; i++) s += ring.get(i); return s; }

  stats(now, { uptime = null, unique24h = null, status = null } = {}) {
    const ok = this.advance(now), cur = this.curMin;
    const minutes = [];
    for (let i = cur - 60; i < cur; i++) minutes.push(i >= this.startMin ? this.msg.get(i) : 0);
    const hours = [];
    for (let i = this.curHour - HOUR_SLOTS + 1; i <= this.curHour; i++) hours.push(this.hours.get(i));
    // avg60: minuti completi dall'avvio fra gli ultimi 60
    const n60 = cur - Math.max(this.startMin, cur - 60);
    const avg60 = n60 > 0 ? r4(this.sum(this.msg, cur - 60, cur - 1) / n60) : null;
    // avg24h: messaggi delle 24 ore dell'anello (senza il minuto in corso) sui minuti completi della finestra dall'avvio
    const from24 = Math.max(this.startMin, (this.curHour - HOUR_SLOTS + 1) * 60);
    const n24 = cur - from24;
    const tot24 = hours.reduce((a, b) => a + b, 0) - this.msg.get(cur);
    const avg24h = n24 > 0 ? r4(tot24 / n24) : null;
    const acc = this.sum(this.acc, cur - 59, cur), rej = this.sum(this.rej, cur - 59, cur);
    let availability24h = null;
    if (uptime && typeof uptime.msIn === 'function' && ok) {
      const from = Math.max(this.start, (this.curHour - 23) * HOUR), span = now - from;
      let up = 0;
      for (let h = this.curHour - 23; h <= this.curHour; h++) up += uptime.msIn(h, now);
      availability24h = span > 0 ? r4(Math.min(1, Math.max(0, up / span))) : null;
    }
    return {
      lastMin: cur - 1 >= this.startMin ? this.msg.get(cur - 1) : 0, thisMin: this.msg.get(cur), avg60, avg24h, minutes, hours,
      unique24h: unique24h && finite(unique24h.n) ? unique24h.n : null, unique24hPartial: !!(unique24h && unique24h.partial),
      availability24h, reconnects1h: this.sum(this.rec, cur - 59, cur), rejectRate1h: acc + rej > 0 ? r4(rej / (acc + rej)) : null,
      alerts: status ? this.alerts(now, status) : [],
    };
  }

  // Condizioni attive adesso: Map codice → { since, text }. ctx = { hasKey, connected, compression, lastMessage }.
  conditions(now, ctx) {
    const out = new Map(), o = this.o, c = ctx && typeof ctx === 'object' ? ctx : {};
    if (!this.advance(now)) return out;
    // server di riserva in attesa (staffetta, standby.js) o aisstream in pensione (gruppo 6, sources/aisstream.js): senza
    // aisstream per scelta o perché ha chiuso, nessun avviso
    if (c.standby || c.retired) { this.downSince = null; return out; }
    if (!c.hasKey) { out.set('no-key', { text: 'Manca la chiave di aisstream' }); return out; }
    if (c.connected) this.downSince = null;
    else if (this.downSince == null) this.downSince = now;
    if (!c.connected && now - this.downSince > o.disconnectedMs) {
      out.set('disconnected', { since: this.downSince, text: `Nessuna connessione con aisstream da ${mins(now - this.downSince)} min` });
    }
    if (c.connected && finite(c.lastMessage) && now - c.lastMessage > o.silentMs) {
      out.set('silent', { since: c.lastMessage, text: `Nessun messaggio da aisstream da ${mins(now - c.lastMessage)} min` });
    }
    // low-rate: ultimo minuto completo contro i minuti con messaggi dei 60 prima
    const cur = this.curMin, last = cur - 1;
    if (last >= this.startMin) {
      let n = 0, s = 0;
      for (let i = Math.max(this.startMin, last - 60); i < last; i++) { const v = this.msg.get(i); if (v > 0) { n++; s += v; } }
      const avg = n ? s / n : 0, v = this.msg.get(last);
      this.metrics.lowOk = !(n >= o.lowRateMinMinutes && avg >= o.lowRateMinAvg) || v >= avg / 2 / CLEAR;
      if (n >= o.lowRateMinMinutes && avg >= o.lowRateMinAvg && v < avg / 2) {
        out.set('low-rate', { text: `Messaggi al minuto: ${dots(v)}, sotto la metà della media dell'ultima ora (${dots(avg)})` });
      }
    }
    const comp = c.compression;
    if (c.connected && comp && (comp.confirmed === false || (comp.confirmed == null && comp.negotiated === false))) {
      out.set('uncompressed', { text: 'Connessione con aisstream non compressa: aisstream può scartare messaggi' });
    }
    const acc = this.sum(this.acc, cur - 59, cur), rej = this.sum(this.rej, cur - 59, cur);
    this.metrics.rejectsOk = acc + rej < o.rejectsMin || rej / (acc + rej) < o.rejectsRate * CLEAR;
    if (acc + rej >= o.rejectsMin && rej / (acc + rej) > o.rejectsRate) {
      out.set('rejects', { text: `Scartato il ${Math.round(rej / (acc + rej) * 100)} % delle posizioni nell'ultima ora` });
    }
    const rec = this.sum(this.rec, cur - 59, cur);
    this.metrics.reconnectsOk = rec <= o.reconnectsMax * CLEAR;
    if (rec > o.reconnectsMax) out.set('reconnects', { text: `${rec} riconnessioni nell'ultima ora` });
    return out;
  }

  // Condizioni di adesso, nell'ordine di ORDER: [{ code, since, text }]; since = inizio della condizione, lo stesso fra due
  // chiamate
  raw(now, ctx) {
    const cond = this.conditions(now, ctx);
    if (!finite(now)) return [];
    for (const code of [...this.since.keys()]) if (!cond.has(code)) this.since.delete(code);
    const out = [];
    for (const code of ORDER) {
      const c = cond.get(code);
      if (!c) continue;
      if (c.since != null) this.since.set(code, c.since);
      else if (!this.since.has(code)) this.since.set(code, now);
      out.push({ code, since: this.since.get(code), text: c.text });
    }
    return out;
  }

  // Avvisi attivi per /api/status: le condizioni di adesso più quelli che check() tiene ancora (isteresi); non cambia lo stato
  alerts(now, ctx) {
    const list = this.raw(now, ctx), have = new Set(list.map(a => a.code));
    for (const [code, h] of this.held) if (!have.has(code)) list.push({ code, since: h.since, text: h.text });
    return list.sort((a, b) => ORDER.indexOf(a.code) - ORDER.indexOf(b.code));
  }

  // Revisione 4: con i valori di adesso il codice è «chiaramente a posto» (sotto l'80 % della soglia); senza un valore
  // (no-key, disconnected, silent, uncompressed) mai: allora servono 2 controlli di fila senza la condizione
  clearNow(code) {
    if (code === 'rejects') return this.metrics.rejectsOk === true;
    if (code === 'low-rate') return this.metrics.lowOk === true;
    if (code === 'reconnects') return this.metrics.reconnectsOk === true;
    return false;
  }

  // Per il controllo periodico di server.js (ogni 30 s): avvisi iniziati (oggetti) e finiti (codici) dall'ultimo check().
  // Un avviso finisce solo sotto l'80 % della soglia o dopo 2 controlli di fila senza la condizione: uno scarto vicino al
  // 5 % non accende e spegne l'avviso (e una riga «salute:») a ogni controllo.
  check(now, ctx) {
    const list = this.raw(now, ctx), started = [], ended = [];
    const have = new Set(list.map(a => a.code));
    for (const a of list) {
      const h = this.held.get(a.code);
      if (h) { h.text = a.text; h.missing = 0; } else { this.held.set(a.code, { since: a.since, text: a.text, missing: 0 }); started.push(a); }
    }
    for (const [code, h] of [...this.held]) {
      if (have.has(code)) continue;
      h.missing++;
      if (this.clearNow(code) || h.missing >= 2) { this.held.delete(code); ended.push(code); }
    }
    return { started, ended };
  }
}

module.exports = { FlowHealth, HEALTH_DEFAULTS };
