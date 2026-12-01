// Diretta con Server-Sent Events (gruppo 5, lotto A, punto 54; decisioni 1 e 2 del piano). Parte pura, senza timer: l'ora e
// il calcolo dei delta li passa server.js (tick ogni secondo con deltaLocations), i test un'ora finta.
//
// Le connessioni con la stessa vista (chiave = params.key di locationsParams: riquadro arrotondato, limit, filtro, fmt, dim)
// stanno in un gruppo: ogni pushMs un solo calcolo per gruppo, compute(params, lastT, now) = corpo del delta da lastT (ora
// dell'ultimo push del gruppo, o della sua nascita), e un solo testo scritto a tutte. Chi entra in un gruppo esistente ha
// già avuto il suo primo delta fino a now (server.js), quindi il push dopo gli ridà al più qualche riga: mai un cambio perso.
// conn = { write(text), end(), slow(), destroy() } (server.js: gzip a stream e res; slow = troppi byte in coda, connessione
// distrutta).
'use strict';

// Revisione del lotto A (docs/prestazioni.md, «Diretta e salute»): ogni gruppo è un deltaSelect su tutte le navi a ogni push
// (~8 ms con 30.000, p95 26-30 ms nella misura), quindi pushMs 10 s (decisione 1 del piano: con p95 > 10 ms), al più
// maxGroups (20) viste diverse insieme e budgetMs (25 ms) di calcolo per tick: i gruppi in scadenza dal lastT più vecchio,
// e oltre il tetto i rimasti al tick dopo (il loro delta copre un po' più tempo, nessun cambio perso). Almeno un gruppo per
// tick. Le connessioni su una vista già aperta entrano fino a max.
const STREAM_DEFAULTS = Object.freeze({ max: 200, maxGroups: 20, pushMs: 10000, pingMs: 25000, maxMs: 1800000, budgetMs: 25 });
const defaultPerf = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// Un evento SSE: righe event:, id: (facoltativa) e data: con il JSON su una riga sola (JSON.stringify non scrive a capo)
function sseFrame(event, data, id) {
  return `event: ${event}\n${id != null ? `id: ${id}\n` : ''}data: ${JSON.stringify(data)}\n\n`;
}

class StreamHub {
  constructor(opts = {}) {
    const { perfNow = defaultPerf, ...rest } = opts;
    this.perfNow = perfNow;
    this.o = { ...STREAM_DEFAULTS, ...rest };
    this.groups = new Map();   // chiave → { key, params, conns: Set, lastT }
    this.conns = new Map();    // conn → { group, start, lastEvent, upTo }
    this.counts = { pushes: 0, events: 0, bytes: 0, pings: 0, deferred: 0 };
    this.closed = { sampled: 0, bye: 0, slow: 0, client: 0 };
  }

  // Connessione nuova con il primo delta già scritto fino a now. false = piena (oltre max o maxGroups) o spenta (max 0).
  // c'è posto per una connessione con questa vista (chiave)? Oltre max connessioni o, per una vista nuova, oltre maxGroups: no
  canAdd(key) { return this.conns.size < this.o.max && (this.groups.has(key) || this.groups.size < this.o.maxGroups); }
  add(key, params, conn, now) {
    if (!this.canAdd(key)) return false;
    let g = this.groups.get(key);
    if (!g) { g = { key, params, conns: new Set(), lastT: now }; this.groups.set(key, g); }
    g.conns.add(conn);
    this.conns.set(conn, { group: g, start: now, lastEvent: now, upTo: now });
    return true;
  }

  // Tolta la connessione (chiusa dal client, why 'client', o da qui); il gruppo vuoto se ne va
  remove(conn, why = 'client') {
    const c = this.conns.get(conn);
    if (!c) return false;
    this.conns.delete(conn);
    c.group.conns.delete(conn);
    if (!c.group.conns.size) this.groups.delete(c.group.key);
    this.closed[why]++;
    return true;
  }

  // revisione 3: una connessione lenta si distrugge (conn.destroy: gzip e socket via subito, nessun byte in coda tenuto in
  // memoria); le altre si chiudono con calma dopo l'ultimo evento (sampled, bye)
  close(conn, why, frame) {
    if (frame) this.send(conn, frame);
    this.remove(conn, why);
    try { if (why === 'slow' && typeof conn.destroy === 'function') conn.destroy(); else conn.end(); } catch {}
  }

  send(conn, text) {
    try { conn.write(text); this.counts.bytes += Buffer.byteLength(text); } catch {}
  }

  // Un giro: i push dei gruppi arrivati a pushMs, poi i ping alle connessioni ferme da pingMs e i bye oltre maxMs.
  // status() = stato del server per i ping (statusBody di server.js).
  tick(now, compute, status = () => null) {
    const due = [...this.groups.values()].filter(g => now - g.lastT >= this.o.pushMs).sort((a, b) => a.lastT - b.lastT);
    const t0 = this.perfNow();
    for (let i = 0; i < due.length; i++) {
      const g = due[i];
      if (i > 0 && this.perfNow() - t0 > this.o.budgetMs) { this.counts.deferred += due.length - i; break; }
      if (!this.groups.has(g.key)) continue;
      for (const conn of [...g.conns]) if (conn.slow()) this.close(conn, 'slow');
      if (!g.conns.size) continue;
      this.counts.pushes++;
      const body = compute(g.params, g.lastT, now);
      if (!body) {   // la vista è diventata un campione: niente delta, la pagina torna alle risposte complete
        const frame = sseFrame('sampled', { time: now });
        for (const conn of [...g.conns]) this.close(conn, 'sampled', frame);
        continue;
      }
      g.lastT = now;
      const changed = (body.rows?.length || 0) + (body.removed?.length || 0) > 0;
      const frame = changed ? sseFrame('delta', body, body.time) : null;
      if (frame) this.counts.events++;
      for (const conn of g.conns) {
        const c = this.conns.get(conn);
        c.upTo = now;
        if (frame) { this.send(conn, frame); c.lastEvent = now; }
      }
    }
    let st;
    for (const [conn, c] of [...this.conns]) {
      if (now - c.start >= this.o.maxMs) { this.close(conn, 'bye', sseFrame('bye', { time: c.upTo })); continue; }
      if (now - c.lastEvent >= this.o.pingMs) {
        if (st === undefined) st = status();
        this.send(conn, sseFrame('ping', { time: c.upTo, status: st }));
        c.lastEvent = now;
        this.counts.pings++;
      }
    }
  }

  stats() {
    return { conns: this.conns.size, groups: this.groups.size, ...this.counts, closed: { ...this.closed } };
  }
}

module.exports = { sseFrame, StreamHub, STREAM_DEFAULTS };
