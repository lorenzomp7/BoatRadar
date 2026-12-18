// Traffico passato (voce 61): file giornalieri con le posizioni campionate ogni 2 minuti (una per nave in moto o ferma ancora
// valida sulla mappa dal vivo), 7 giorni, solo sul server principale (REPLAY_DIR, sulla VM `/data/replay`). Fuori da SQLite:
// file e codice separati dall'archivio. Un file per giorno UTC `AAAA-MM-GG.brp`, solo aggiunte in coda; un blocco per giro:
//   intestazione di 32 byte  'BRP1' | versione (1) | 3 byte a zero | R (secondi, uint32) | n | tMin | tMax (secondi dei fix) |
//                            lunghezza compressa | crc32 del corpo compresso   (uint32 little-endian)
//   corpo                    deflateRaw di 21 piani di byte: mmsi (differenza dal precedente, ordinati), dt (secondi del fix
//                            meno R, ≤ 0), lat e lon (× 1e5), sogcog (sog×10 | cog×10 << 11, 1023 e 3600 = n.d., come track.js)
//                            e flags (navStat 4 bit, approssimata 1 bit, classe A 1 bit), ogni colonna a 4 byte come 4 piani
// Un blocco basta da solo; per un istante bastano due blocchi (il giro R e il successivo). `replayAt` è pura e usa positionAt
// del punto 42 (public/ais-logic.js). `ReplayStore`: giri, indice in memoria, conservazione (giorni e tetto di spazio), taglio
// della coda di un blocco rimasto a metà, lettura con cache. Nessun timer qui: li avvia server.js. Little-endian (x86 e ARM).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const { performance } = require('node:perf_hooks');
const L = require('./public/ais-logic');
const { inBox: boxHas } = require('./delta');
const { sampleByImportance } = require('./sample');

const deflateRaw = promisify(zlib.deflateRaw), inflateRaw = promisify(zlib.inflateRaw);
const MB = 1024 * 1024, DAY = 86400e3;
const finite = Number.isFinite;
const MAGIC = 0x31505242;   // 'BRP1' in little-endian
const VERSION = 1, HEADER = 32, MAX_CLEN = 64 * MB, MAX_N = 1e6;
const SOG_ND = 1023, COG_ND = 3600;

// Riscaldamento dopo un riavvio: la mappa delle posizioni riparte vuota e si riempie con i messaggi AIS. Nei primi WARMUP_MS dall'apertura
// un giro con meno navi di metà dell'ultimo giro scritto non si scrive (un buco vero, non un blocco quasi vuoto che sembra traffico);
// passato il tempo si scrive comunque, così un vero calo di traffico non lascia un buco per sempre.
const WARMUP_MS = 10 * 60000;

const REPLAY_DEFAULTS = Object.freeze({
  stepMs: 120000,      // un giro ogni 2 minuti (REPLAY_STEP_MS: solo test, smoke e misure)
  days: 7,             // giorni di file tenuti (REPLAY_DAYS)
  maxMb: 2048,         // tetto di spazio dei file (REPLAY_MAX_MB, decisione di Lorenzo: 2 GB propri, separati dall'archivio SQLite)
  limit: 6000,         // navi al più in una risposta (REPLAY_LIMIT, come MAX_FEATURES)
  cacheChunks: 8,      // blocchi decodificati in cache (REPLAY_CACHE_CHUNKS)
  level: 6,            // livello di deflate
});

const dayName = ms => new Date(ms).toISOString().slice(0, 10) + '.brp';
const FILE_RE = /^(\d{4})-(\d{2})-(\d{2})\.brp$/;
const dayStart = name => { const m = FILE_RE.exec(name); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; };

// ---------------------------------------------------------------------------------------------------------------------
// Formato del blocco (funzioni pure)
// ---------------------------------------------------------------------------------------------------------------------
const validNav = n => (Number.isInteger(n) && n >= 0 && n <= 15 ? n : 15);
function packSogCog(sog, cog) {
  const s = typeof sog === 'number' && sog >= 0 && sog < 102.3 ? Math.min(1022, Math.round(sog * 10)) : SOG_ND;
  const c = typeof cog === 'number' && cog >= 0 && cog < 360 ? Math.round(cog * 10) % 3600 : COG_ND;
  return (s | c << 11) >>> 0;
}
// piani di byte: byte 0 di tutti i valori, poi il byte 1, … (comprime molto meglio dei valori interi di fila)
function putPlanes(out, at, arr, n) {
  const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  for (let k = 0; k < 4; k++) { const base = at + k * n; for (let i = 0; i < n; i++) out[base + i] = bytes[i * 4 + k]; }
  return at + 4 * n;
}
function getPlanes(buf, at, n, Type) {
  const arr = new Type(n), bytes = new Uint8Array(arr.buffer);
  for (let k = 0; k < 4; k++) { const base = at + k * n; for (let i = 0; i < n; i++) bytes[i * 4 + k] = buf[base + i]; }
  return arr;
}

// Corpo grezzo e intestazione (senza lunghezza e CRC) di un giro: mmsis ordinati (array o Uint32Array di interi 1-999999999),
// get(i) → { ts, lat, lon, sog, cog, navStat, approx, classA } della nave i. R in ms.
function packRound(R, mmsis, get) {
  const n = mmsis.length, Rs = Math.floor(R / 1000);
  const mm = new Uint32Array(n), dt = new Int32Array(n), lat = new Int32Array(n), lon = new Int32Array(n), sc = new Uint32Array(n), fl = new Uint8Array(n);
  let prev = 0, tMin = Infinity, tMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const p = get(i), ts = Math.floor(p.ts / 1000);
    mm[i] = mmsis[i] - prev; prev = mmsis[i];
    dt[i] = Math.max(-2147483648, Math.min(0, ts - Rs));
    lat[i] = Math.round(p.lat * 1e5); lon[i] = Math.round(p.lon * 1e5);
    sc[i] = packSogCog(p.sog, p.cog);
    fl[i] = validNav(p.navStat) | (p.approx ? 16 : 0) | (p.classA ? 32 : 0);
    if (ts < tMin) tMin = ts;
    if (ts > tMax) tMax = ts;
  }
  const body = Buffer.allocUnsafe(21 * n);
  let at = 0;
  for (const arr of [mm, dt, lat, lon, sc]) at = putPlanes(body, at, arr, n);
  body.set(fl, at);
  return { body, n, Rs, tMin: n ? tMin : Rs, tMax: n ? tMax : Rs };
}
function withHeader(r, comp) {
  const h = Buffer.alloc(HEADER);
  h.writeUInt32LE(MAGIC, 0); h[4] = VERSION;
  h.writeUInt32LE(r.Rs >>> 0, 8); h.writeUInt32LE(r.n, 12); h.writeUInt32LE(r.tMin >>> 0, 16); h.writeUInt32LE(r.tMax >>> 0, 20);
  h.writeUInt32LE(comp.length, 24); h.writeUInt32LE(zlib.crc32(comp) >>> 0, 28);
  return Buffer.concat([h, comp]);
}
function encodeChunk(R, recs, level = REPLAY_DEFAULTS.level) {
  const sorted = [...recs].sort((a, b) => a.mmsi - b.mmsi);
  const r = packRound(R, sorted.map(x => x.mmsi), i => sorted[i]);
  return withHeader(r, zlib.deflateRawSync(r.body, { level }));
}
async function encodeChunkAsync(R, mmsis, get, level = REPLAY_DEFAULTS.level) {
  const r = packRound(R, mmsis, get);
  return { buf: withHeader(r, await deflateRaw(r.body, { level })), n: r.n, tMin: r.tMin * 1000, tMax: r.tMax * 1000 };
}

// Intestazione a offset off di buf (o null se non è valida): { R, n, tMin, tMax (ms), clen, crc, size }
function parseHeader(buf, off = 0) {
  if (!Buffer.isBuffer(buf) || off < 0 || buf.length - off < HEADER) return null;
  if (buf.readUInt32LE(off) !== MAGIC || buf[off + 4] !== VERSION) return null;
  const n = buf.readUInt32LE(off + 12), clen = buf.readUInt32LE(off + 24);
  if (n > MAX_N || clen > MAX_CLEN) return null;
  const tMin = buf.readUInt32LE(off + 16), tMax = buf.readUInt32LE(off + 20);
  if (tMin > tMax) return null;
  return { R: buf.readUInt32LE(off + 8) * 1000, n, tMin: tMin * 1000, tMax: tMax * 1000, clen, crc: buf.readUInt32LE(off + 28), size: HEADER + clen };
}
function bodyToChunk(h, raw) {
  const n = h.n;
  if (raw.length !== 21 * n) return null;
  const mm = getPlanes(raw, 0, n, Uint32Array), dt = getPlanes(raw, 4 * n, n, Int32Array);
  const lat = getPlanes(raw, 8 * n, n, Int32Array), lon = getPlanes(raw, 12 * n, n, Int32Array), sc = getPlanes(raw, 16 * n, n, Uint32Array);
  const fl = new Uint8Array(raw.buffer, raw.byteOffset + 20 * n, n);
  let acc = 0;
  for (let i = 0; i < n; i++) { acc += mm[i]; mm[i] = acc; }   // differenze → MMSI
  return { R: h.R, n, mmsi: mm, dt, lat, lon, sc, fl: Uint8Array.from(fl) };
}
// Blocco completo (intestazione + corpo) in un buffer → blocco decodificato o null (CRC, lunghezze o corpo non validi)
function decodeChunk(buf, off = 0) {
  try {
    const h = parseHeader(buf, off);
    if (!h || buf.length - off < h.size) return null;
    const comp = buf.subarray(off + HEADER, off + h.size);
    if ((zlib.crc32(comp) >>> 0) !== h.crc) return null;
    return bodyToChunk(h, zlib.inflateRawSync(comp, { maxOutputLength: 21 * h.n + 16 }));
  } catch { return null; }
}
async function decodeChunkAsync(buf) {
  try {
    const h = parseHeader(buf, 0);
    if (!h || buf.length < h.size) return null;
    const comp = buf.subarray(HEADER, h.size);
    if ((zlib.crc32(comp) >>> 0) !== h.crc) return null;
    return bodyToChunk(h, await inflateRaw(comp, { maxOutputLength: 21 * h.n + 16 }));
  } catch { return null; }
}
// Tutti i blocchi validi di un file letto in memoria, dall'inizio: si ferma al primo blocco non valido (coda troncata, CRC
// sbagliato) → { chunks: [{ R, off, len, n, tMin, tMax }], end }, end = fine dell'ultimo blocco valido
function scanChunks(buf) {
  const chunks = [];
  let off = 0;
  for (;;) {
    const h = parseHeader(buf, off);
    if (!h || buf.length - off < h.size) break;
    if ((zlib.crc32(buf.subarray(off + HEADER, off + h.size)) >>> 0) !== h.crc) break;
    chunks.push({ R: h.R, off, len: h.size, n: h.n, tMin: h.tMin, tMax: h.tMax });
    off += h.size;
  }
  return { chunks, end: off };
}

// Un record del blocco come fix della pagina ({ ts, lat, lon, sog, cog, navStat, approx, classA }, sog 102,3 e cog 360 = n.d.)
function fixOf(c, i) {
  const s = c.sc[i] & 0x7ff, g = c.sc[i] >>> 11, f = c.fl[i];
  return { ts: c.R + c.dt[i] * 1000, lat: c.lat[i] / 1e5, lon: c.lon[i] / 1e5, sog: s === SOG_ND ? 102.3 : s / 10, cog: g === COG_ND ? 360 : g / 10,
    navStat: f & 15, approx: (f & 16) !== 0, classA: (f & 32) !== 0 };
}
const round5 = x => Math.round(x * 1e5) / 1e5;

// Le navi a un istante t (ms): a = blocco del giro R = floor(t / step) × step, b = il giro dopo (o null). Una nave che non è in a
// non c'è (stessa regola di presenza della mappa dal vivo al giro R); se è anche in b con un fix più nuovo, la posizione è
// positionAt([fix a, fix b], t) (fra due fix interpolate), altrimenti positionAt([fix a], t) (la stima limitata di project, mai
// per le navi ferme). box = [w, s, e, n] (w > e attraversa l'antimeridiano) o null. Oltre `limit` navi il campione per
// importanza (sample.js) con staticOf(mmsi) → punteggio dei dati statici. → { total, sampled, items: [{ mmsi, lat, lon, sog, cog,
// navStat, ago, approx, classA }] } in ordine di MMSI (campionate: in ordine di punteggio); lat e lon a 5 decimali, ago = t meno
// l'ora del fix più recente già arrivato (quello di b se b.ts ≤ t, altrimenti quello di a). Mai eccezioni.
function replayAt(a, b, t, box, { limit = REPLAY_DEFAULTS.limit, staticOf = null, margin = 0.1 } = {}) {
  const out = { total: 0, sampled: false, items: [] };
  if (!a || !finite(t)) return out;
  try {
    const hits = [], pre = box ? [box[0] - margin, box[1] - margin, box[2] + margin, box[3] + margin] : null;
    let j = 0;
    const nb = b ? b.n : 0;
    for (let i = 0; i < a.n; i++) {
      const lat = a.lat[i] / 1e5, lon = a.lon[i] / 1e5;
      if (pre && !boxHas(pre, { lat, lon })) continue;
      const m = a.mmsi[i];
      while (j < nb && b.mmsi[j] < m) j++;
      const fa = fixOf(a, i);
      let fb = null;
      if (j < nb && b.mmsi[j] === m) { const x = fixOf(b, j); if (x.ts > fa.ts) fb = x; }
      const pos = L.positionAt(fb ? [fa, fb] : [fa], t);
      if (!pos || !finite(pos.lat) || !finite(pos.lon)) continue;
      if (box && !boxHas(box, pos)) continue;
      const last = fb && fb.ts <= t ? fb : fa;
      hits.push([m, { lat: pos.lat, lon: pos.lon, sog: last.sog, cog: finite(pos.cog) ? pos.cog : 360, navStat: last.navStat, ts: last.ts,
        approx: last.approx, classA: last.classA }]);
    }
    out.total = hits.length;
    let shown = hits;
    if (hits.length > limit) {
      out.sampled = true;
      shown = sampleByImportance(hits, limit, box, { staticOf: (m, p) => (staticOf ? staticOf(m, p) : 0), now: t });
    }
    out.items = shown.map(([mmsi, p]) => ({ mmsi, lat: round5(p.lat), lon: round5(p.lon), sog: p.sog, cog: p.cog, navStat: p.navStat,
      ago: Math.max(0, t - p.ts), approx: p.approx, classA: p.classA }));
  } catch { return { total: 0, sampled: false, items: [] }; }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Archivio dei file
// ---------------------------------------------------------------------------------------------------------------------
const errCode = e => String((e && (e.code || e.name)) || 'errore');

class ReplayStore {
  constructor(dir, opts = {}) {
    const o = { ...REPLAY_DEFAULTS };
    for (const [k, v] of Object.entries(opts || {})) if (v !== undefined) o[k] = v;
    this.o = o;
    this.dir = dir;
    this.files = new Map();     // nome → { name, day (ms UTC), size, chunks: [{ R, off, len, n, tMin, tMax }] }
    this.ok = false; this.error = null;
    this.lastR = -Infinity; this.lastN = 0;   // lastN: navi dell'ultimo giro scritto (anche di prima del riavvio)
    this.startedAt = null;
    this.busy = false;
    this.round_ = { at: null, n: 0, ms: null, bytes: 0 };
    this.maxRoundMs = 0;
    this.dropped = { cap: 0, write: 0, cold: 0 };
    this.errors = 0;
    this.cache = new Map(); this.inflight = new Map();
    this.cacheStat = { hits: 0, misses: 0 };
  }

  // Cartella, indice dei file (solo le intestazioni), taglio della coda del file di oggi e conservazione
  async init(now) {
    this.startedAt = finite(now) ? now : null;
    try {
      await fs.promises.mkdir(this.dir, { recursive: true });
      const today = dayName(now);
      for (const name of (await fs.promises.readdir(this.dir)).filter(n => FILE_RE.test(n)).sort()) {
        const f = await this._scan(name, name === today);
        if (f) this.files.set(name, f);
      }
      this.ok = true; this.error = null;
      await this.prune(now);
    } catch (e) { this.ok = false; this.error = errCode(e); this.errors++; }
    return this.ok;
  }
  // Scorre le intestazioni di un file (un blocco = una lettura di 32 byte e un salto). Il file di oggi: l'ultimo blocco si legge e
  // si controlla per intero (CRC) e una coda non valida si taglia con ftruncate, così le aggiunte riprendono su un blocco giusto.
  async _scan(name, isToday) {
    const file = path.join(this.dir, name);
    const fh = await fs.promises.open(file, isToday ? 'r+' : 'r');
    try {
      const size = (await fh.stat()).size, chunks = [], head = Buffer.alloc(HEADER);
      let off = 0;
      for (;;) {
        if (size - off < HEADER) break;
        await fh.read(head, 0, HEADER, off);
        const h = parseHeader(head, 0);
        if (!h || off + h.size > size) break;
        chunks.push({ R: h.R, off, len: h.size, n: h.n, tMin: h.tMin, tMax: h.tMax, crc: h.crc });
        off += h.size;
      }
      if (isToday && chunks.length) {   // l'ultimo blocco: CRC
        const last = chunks[chunks.length - 1], body = Buffer.alloc(last.len - HEADER);
        await fh.read(body, 0, body.length, last.off + HEADER);
        if ((zlib.crc32(body) >>> 0) !== last.crc) chunks.pop();
      }
      const end = chunks.length ? chunks[chunks.length - 1].off + chunks[chunks.length - 1].len : 0;
      if (isToday && end < size) await fh.truncate(end);
      for (const c of chunks) if (c.R > this.lastR) { this.lastR = c.R; this.lastN = c.n; }
      return { name, day: dayStart(name), size: isToday ? end : size, chunks };
    } finally { await fh.close(); }
  }

  // Un giro: le navi di `positions` (Map mmsi → posizione) con live(p, now) vero, un record ciascuna con il loro ultimo fix. Mai
  // due giri insieme né due volte lo stesso R. Con il file di oggi già al tetto il giro si salta (dropped.cap) fino a mezzanotte.
  async round(positions, now, live = () => true) {
    if (!this.ok || this.busy || !finite(now)) return { ok: false, skipped: true };
    const R = Math.floor(now / this.o.stepMs) * this.o.stepMs;
    if (R <= this.lastR) return { ok: false, skipped: true };
    this.busy = true;
    const t0 = performance.now();
    try {
      const today = this._today(R);
      if (today.size >= this.o.maxMb * MB) { this.dropped.cap++; return { ok: false, skipped: true, cap: true }; }
      const keys = new Uint32Array(positions.size);
      let n = 0;
      for (const [mmsi, p] of positions) if (Number.isInteger(mmsi) && mmsi > 0 && live(p, R)) keys[n++] = mmsi;
      if (this.startedAt != null && now - this.startedAt < WARMUP_MS && n < this.lastN / 2) { this.dropped.cold++; return { ok: false, skipped: true, cold: true }; }
      const sorted = keys.subarray(0, n).sort();
      const { buf, tMin, tMax } = await encodeChunkAsync(R, sorted, i => positions.get(sorted[i]), this.o.level);
      const file = path.join(this.dir, today.name);
      await fs.promises.appendFile(file, buf);
      today.chunks.push({ R, off: today.size, len: buf.length, n, tMin, tMax });
      today.size += buf.length;
      this.lastR = R; this.lastN = n; this.error = null;
      const ms = performance.now() - t0;
      this.round_ = { at: R, n, ms: Math.round(ms * 10) / 10, bytes: buf.length };
      if (ms > this.maxRoundMs) this.maxRoundMs = Math.round(ms * 10) / 10;
      await this.prune(now);
      return { ok: true, n, bytes: buf.length, ms };
    } catch (e) {
      this.dropped.write++; this.errors++; this.error = errCode(e);
      // una scrittura a metà si riconosce all'avvio (CRC); per l'indice si rilegge il file di oggi
      try { const name = dayName(R); const f = await this._scan(name, true); if (f) this.files.set(name, f); } catch { /* resta com'era */ }
      return { ok: false, error: true };
    } finally { this.busy = false; }
  }
  _today(R) {
    const name = dayName(R);
    let f = this.files.get(name);
    if (!f) { f = { name, day: dayStart(name), size: 0, chunks: [] }; this.files.set(name, f); }
    return f;
  }

  // Conservazione: file con giorno < oggi − days (days giorni pieni più quello in corso), poi i giorni più vecchi interi finché la somma supera il tetto (mai oggi)
  async prune(now) {
    const todayStart = dayStart(dayName(now)), drop = [];
    const list = [...this.files.values()].sort((a, b) => a.day - b.day);
    for (const f of list) if (f.day < todayStart - this.o.days * DAY) drop.push(f);
    let total = list.filter(f => !drop.includes(f)).reduce((s, f) => s + f.size, 0);
    for (const f of list) {
      if (total <= this.o.maxMb * MB) break;
      if (drop.includes(f) || f.day >= todayStart) continue;
      drop.push(f); total -= f.size;
    }
    for (const f of drop) {
      try { await fs.promises.rm(path.join(this.dir, f.name), { force: true }); } catch (e) { this.errors++; this.error = errCode(e); continue; }
      this.files.delete(f.name);
      for (const k of [...this.cache.keys()]) if (k.startsWith(f.name + ':')) this.cache.delete(k);
    }
    return drop.length;
  }

  // Primo e ultimo giro disponibili (ms), o null
  range() {
    let from = Infinity, to = -Infinity;
    for (const f of this.files.values()) for (const c of f.chunks) { if (c.R < from) from = c.R; if (c.R > to) to = c.R; }
    return finite(from) ? { from, to } : null;
  }
  _find(R) {
    const f = this.files.get(dayName(R));
    return f ? { f, c: f.chunks.find(x => x.R === R) || null } : null;
  }
  async _chunk(f, c) {
    const key = `${f.name}:${c.off}`;
    const hit = this.cache.get(key);
    if (hit) { this.cache.delete(key); this.cache.set(key, hit); this.cacheStat.hits++; return hit; }
    if (this.inflight.has(key)) return this.inflight.get(key);
    this.cacheStat.misses++;
    const p = (async () => {
      const fh = await fs.promises.open(path.join(this.dir, f.name), 'r');
      try {
        const buf = Buffer.alloc(c.len);
        const { bytesRead } = await fh.read(buf, 0, c.len, c.off);
        if (bytesRead !== c.len) return null;
        const d = await decodeChunkAsync(buf);
        if (d) { this.cache.set(key, d); while (this.cache.size > this.o.cacheChunks) this.cache.delete(this.cache.keys().next().value); }
        return d;
      } finally { await fh.close(); }
    })().finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }
  // I due blocchi per l'istante t (assente = l'ultimo giro) → { t, round, from, to, a, b } con a e b decodificati; a null senza dati
  // (t fuori da [from, to + step) o giro mancante). Mai eccezioni: errore → { error: true }.
  async at(t) {
    try {
      const r = this.range();
      if (!r) return { t: null, round: null, from: null, to: null, a: null, b: null };
      const step = this.o.stepMs, tt = t == null ? r.to : t;
      const base = { t: tt, from: r.from, to: r.to };
      const R = Math.floor(tt / step) * step;
      if (tt < r.from || tt >= r.to + step) return { ...base, round: null, a: null, b: null };
      const fa = this._find(R);
      if (!fa || !fa.c) return { ...base, round: null, a: null, b: null };
      const fb = this._find(R + step);
      const [a, b] = await Promise.all([this._chunk(fa.f, fa.c), fb && fb.c ? this._chunk(fb.f, fb.c) : null]);
      if (!a) return { error: true };
      return { ...base, round: R, a, b };
    } catch (e) { this.errors++; return { error: true }; }
  }

  stats() {
    const r = this.range();
    let bytes = 0, chunks = 0;
    for (const f of this.files.values()) { bytes += f.size; chunks += f.chunks.length; }
    return { ok: this.ok, error: this.error, days: this.files.size, from: r ? r.from : null, to: r ? r.to : null, bytes,
      files: this.files.size, chunks, round: { ...this.round_ }, maxRoundMs: this.maxRoundMs, dropped: { ...this.dropped }, errors: this.errors,
      cache: { size: this.cache.size, hits: this.cacheStat.hits, misses: this.cacheStat.misses } };
  }
}

module.exports = { REPLAY_DEFAULTS, WARMUP_MS, encodeChunk, encodeChunkAsync, decodeChunk, decodeChunkAsync, scanChunks, parseHeader, packSogCog, fixOf, replayAt,
  ReplayStore, dayName, HEADER };
