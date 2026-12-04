// Fonti AIS a moduli (gruppo 6, lotto A, Piano 87): regola di unione per MMSI fra più fonti e contatore leggero per fonte.
// Parte pura, senza timer né rete: server.js chiama admit() per ogni posizione prima di handle() (ingest) e tiene un
// SourceCounter per fonte (numeri in /api/status.sources).

const { retentionMs, DEFAULT_LIMITS, cleanText, isIMO, dimFields } = require('../public/ais-logic');

// Margine fra fonti diverse: per aisstream ts è l'ora di arrivo, per le altre l'ora della stazione; lo stesso rapporto arriva
// da due fonti con 1-4 s di differenza. Vale solo al cambio di fonte (SOURCE_MARGIN_MS di server.js lo cambia per i test).
const SOURCE_MARGIN_MS = 5000;
const FUTURE_MS = 60_000;          // ora esterna oltre adesso + 60 s = non credibile (come openwaters.js)
const BEACON_PUSH_MS = 120_000;    // radiofari da una fonte a flusso: solo se il segnale ha al più 2 min

// Esito di una posizione candidata:
// 'ok'     → va a handle() (che decide ancora con position-check.js);
// 'dup'    → la stessa posizione già arrivata da un'altra fonte entro il margine;
// 'older'  → non più nuova di quella in memoria, del candidato di position-check.js o della nave sparita;
// 'stale'  → già oltre la sua conservazione (o radiofaro vecchio, o radiofaro da una fonte non a flusso);
// 'future' → ora oltre adesso + 60 s.
// cur = posizione in memoria (positions), cand = candidato dopo un salto (candidates), ghost = nave sparita (ghosts);
// fix = { ts, src, beacon, push, sog, navStat }: src null = aisstream (ts = ora di arrivo, decide step()), altrimenti una fonte
// esterna con l'ora vera della posizione; beacon = MMSI di un radiofaro (970/972/974); push = fonte a flusso.
function admit({ cur, cand, ghost, fix, now, margin = SOURCE_MARGIN_MS, limits = DEFAULT_LIMITS } = {}) {
  const f = fix && typeof fix === 'object' ? fix : {};
  const ts = f.ts, src = f.src ?? null, external = src != null;
  if (external) {
    if (!Number.isFinite(ts) || ts > now + FUTURE_MS) return 'future';
    const t = Math.min(ts, now);   // fino a 60 s nel futuro: riportata ad adesso
    // radiofari: da Open Waters (REST) mai (un AIS-SART vecchio di ore diventerebbe un allarme), dalle fonti a flusso solo
    // se recenti
    if (f.beacon) return f.push && now - t <= BEACON_PUSH_MS ? 'ok' : 'stale';
    if (now - t > retentionMs({ sog: f.sog ?? 102.3, navStat: f.navStat }, limits)) return 'stale';
    if (ghost && ghost.ts >= t) return 'older';
    if (cand && cand.ts >= t) return 'older';
    if (!cur) return 'ok';
    if ((cur.src ?? null) === src) return t > cur.ts ? 'ok' : 'older';
    return t > cur.ts + margin ? 'ok' : t > cur.ts - margin ? 'dup' : 'older';
  }
  if (!cur || (cur.src ?? null) === null) return 'ok';   // aisstream dopo aisstream: decide step()
  return ts > cur.ts + margin ? 'ok' : ts > cur.ts - margin ? 'dup' : 'older';
}

// Contatore per fonte: totali e messaggi del minuto in corso e del precedente (lastMin), ora dell'ultimo dato. Non un
// FlowHealth per fonte (health.js resta la salute del flusso di aisstream).
const COUNTS = ['messages', 'accepted', 'dup', 'older', 'stale', 'future', 'rejected'];
class SourceCounter {
  constructor() {
    for (const k of COUNTS) this[k] = 0;
    this.min = null; this.thisMin = 0; this.prevMin = 0; this.lastDataAt = null;
  }
  roll(now) {
    const m = Math.floor(now / 60_000);
    if (this.min === m) return;
    this.prevMin = this.min != null && m - this.min === 1 ? this.thisMin : 0;
    this.thisMin = 0; this.min = m;
  }
  // un messaggio ricevuto (anche non di posizione)
  message(now) { this.roll(now); this.messages++; this.thisMin++; this.lastDataAt = now; }
  // esito di una posizione (admit o handle)
  add(kind, n = 1) { if (COUNTS.includes(kind) && kind !== 'messages') this[kind] += n; }
  stats(now) {
    this.roll(now);
    return { messages: this.messages, lastMin: this.prevMin, thisMin: this.thisMin, accepted: this.accepted, dup: this.dup,
      older: this.older, stale: this.stale, future: this.future, rejected: this.rejected, lastDataAt: this.lastDataAt };
  }
}

// Dati statici (ShipStaticData) di una fonte esterna: solo i campi presenti e validi, così un campo assente non cancella
// quello già noto da un'altra fonte (aisstream invece li sovrascrive tutti, come prima). etaOf = conversione dell'ETA di
// server.js. Le dimensioni le applica setDimensions di server.js (già senza cancellare). → oggetto da unire alla nave.
function staticFields(st, etaOf = () => null) {
  const out = {};
  if (!st || typeof st !== 'object') return out;
  const name = cleanText(st.Name), call = cleanText(st.CallSign), dest = cleanText(st.Destination);
  if (name) out.name = name;
  if (isIMO(st.ImoNumber)) out.imo = st.ImoNumber;
  if (call) out.callSign = call;
  if (Number.isInteger(st.Type) && st.Type > 0 && st.Type <= 99) out.shipType = st.Type;
  if (dest) out.destination = dest;
  if (typeof st.MaximumStaticDraught === 'number' && st.MaximumStaticDraught > 0) out.draught = st.MaximumStaticDraught;
  const eta = etaOf(st.Eta);
  if (eta) out.eta = eta;
  return out;
}

// D6: lo statico porta almeno un dato (un campo di staticFields o dimensioni valide)? Solo allora staticTs si aggiorna.
function staticPresent(st, etaOf) {
  if (Object.keys(staticFields(st, etaOf)).length) return true;
  const d = st && typeof st === 'object' ? st.Dimension : null;
  if (!d || typeof d !== 'object') return false;
  const r = dimFields(d.A, d.B, d.C, d.D);
  return r.length != null || r.width != null;
}

module.exports = { admit, SourceCounter, staticFields, staticPresent, SOURCE_MARGIN_MS, FUTURE_MS, BEACON_PUSH_MS };
