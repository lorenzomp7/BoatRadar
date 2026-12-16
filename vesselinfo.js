// Piani 107 e 104: dati sulle navi da due file statici, rigenerati da GitHub Actions e letti una volta all'avvio.
// Wikidata (CC0, ogni settimana: vendor/wikidata/navi.json) → riquadro «Identità» della scheda; OpenSanctions (CC BY-NC 4.0,
// ogni giorno: vendor/opensanctions/navi.json) → avviso di sanzione o fermo e filtro «Segnalate». Funzioni pure: nessun timer,
// nessuna rete, mai un'eccezione, mai un percorso nei messaggi. Formati in vendor/*/README.md.
const fs = require('fs');
const { isIMO, cleanText } = require('./public/ais-logic');

const WIKIDATA_MAX_BYTES = 10 * 1024 * 1024;
const SANCTIONS_MAX_BYTES = 4 * 1024 * 1024;
const STALE_DAYS = 14;
const TEXT_MAX = 80;
const ID_RE = /^[A-Za-z0-9._-]{1,80}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const isMmsi = n => Number.isInteger(n) && n >= 100000000 && n <= 999999999;
const isIdx = (i, len) => Number.isInteger(i) && i >= 0 && i < len;
const text = s => typeof s === 'string' && s.length <= TEXT_MAX && cleanText(s) !== '';
const iso = s => typeof s === 'string' && Number.isFinite(Date.parse(s)) ? s : null;

class FormatError extends Error {}
function bad(why) { throw new FormatError(why); }

// Lettura sicura: stat prima (oltre il tetto non si legge), poi JSON.parse e validazione. Stato: 'ok' | 'assente' | 'non valido' | 'spento'
function loadJson(file, maxBytes, validate, empty) {
  if (!file) return { ...empty, state: 'spento' };
  let raw;
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return { ...empty, state: 'assente' };
    if (st.size > maxBytes) return { ...empty, state: 'non valido', error: 'file oltre il tetto' };
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    return { ...empty, state: err?.code === 'ENOENT' ? 'assente' : 'non valido', error: err?.code === 'ENOENT' ? null : 'file non leggibile' };
  }
  try {
    return { ...validate(JSON.parse(raw)), state: 'ok', error: null };
  } catch (err) {
    return { ...empty, state: 'non valido', error: err instanceof FormatError ? err.message : 'JSON non valido' };
  }
}

// ---- Wikidata (107) ----
// { v:1, generated, source, s: [testi: cantieri e porti], w: [[qidNum, nome]], f: [[file, autore, licenza]],
//   n: [[qidNum, mmsi|0, imo|0, anno|0, cantiere(idx s)|-1, proprietari([idx w])|0, porto(idx s)|-1, foto(idx f)|-1]] }
function validateWikidata(j) {
  if (!j || typeof j !== 'object' || Array.isArray(j) || j.v !== 1) bad('formato non riconosciuto');
  const { s, w, f, n } = j;
  if (![s, w, f, n].every(Array.isArray)) bad('tabelle mancanti');
  if (!s.every(text)) bad('testo non valido in s');
  if (!w.every(x => Array.isArray(x) && Number.isInteger(x[0]) && x[0] > 0 && text(x[1]))) bad('proprietario non valido');
  if (!f.every(x => Array.isArray(x) && typeof x[0] === 'string' && x[0] && x[0].length <= 200 && !x[0].includes('/') && text(x[1]) && text(x[2]))) bad('foto non valida');
  const mmsi = new Map(), imo = new Map(), ambM = new Set(), ambI = new Set();
  const rows = n.map(r => {
    if (!Array.isArray(r) || !Number.isInteger(r[0]) || r[0] <= 0) bad('riga non valida');
    const [q, m = 0, i = 0, year = 0, b = -1, o = 0, p = -1, ph = -1] = r;
    if (m !== 0 && !isMmsi(m)) bad('MMSI non valido');
    if (i !== 0 && !isIMO(i)) bad('IMO non valido');
    if (year !== 0 && !(Number.isInteger(year) && year >= 1700 && year <= 2200)) bad('anno non valido');
    if (b !== -1 && !isIdx(b, s.length)) bad('indice cantiere');
    if (p !== -1 && !isIdx(p, s.length)) bad('indice porto');
    if (ph !== -1 && !isIdx(ph, f.length)) bad('indice foto');
    if (o !== 0 && !(Array.isArray(o) && o.every(k => isIdx(k, w.length)))) bad('indice proprietario');
    return [q, m, i, year, b, o, p, ph];
  });
  rows.forEach(r => {
    if (r[1]) { if (mmsi.has(r[1]) && mmsi.get(r[1]) !== r) ambM.add(r[1]); mmsi.set(r[1], r); }
    if (r[2]) { if (imo.has(r[2]) && imo.get(r[2]) !== r) ambI.add(r[2]); imo.set(r[2], r); }
  });
  for (const k of ambM) mmsi.delete(k);
  for (const k of ambI) imo.delete(k);
  return { generated: iso(j.generated), ships: rows.length, s, w, f, mmsi, imo };
}
const EMPTY_W = { generated: null, ships: 0, s: [], w: [], f: [], mmsi: new Map(), imo: new Map(), error: null };
function loadWikidata(file, { maxBytes = WIKIDATA_MAX_BYTES } = {}) { return loadJson(file, maxBytes, validateWikidata, EMPTY_W); }

// Voce della nave: prima per IMO (se valido), poi per MMSI; una voce trovata per MMSI con un IMO diverso da quello AIS noto
// non è la stessa nave (MMSI riusato) → null. Solo i campi presenti.
function identityOf(idx, mmsi, imo) {
  if (!idx || idx.state !== 'ok') return null;
  const aisImo = isIMO(imo) ? imo : 0;
  let r = aisImo ? idx.imo.get(aisImo) : undefined;
  if (!r && isMmsi(mmsi)) {
    r = idx.mmsi.get(mmsi);
    if (r && aisImo && r[2] && r[2] !== aisImo) r = undefined;   // senza IMO nella voce non c'è niente da confrontare
  }
  if (!r) return null;
  const [q, , , year, b, o, p, ph] = r;
  const out = { q: 'Q' + q };
  if (year) out.year = year;
  if (b >= 0) out.builder = cleanText(idx.s[b]);
  if (Array.isArray(o) && o.length) out.owners = o.map(k => ({ q: 'Q' + idx.w[k][0], name: cleanText(idx.w[k][1]) }));
  if (p >= 0) out.port = cleanText(idx.s[p]);
  if (ph >= 0) out.photo = { file: idx.f[ph][0], author: cleanText(idx.f[ph][1]), license: cleanText(idx.f[ph][2]) };
  return out;
}

// ---- OpenSanctions (104) ----
// { v:1, generated, version, c: [società], n: [[mmsi|0, imo|0, 's'|'d', 'AAAA-MM-GG'|'', [idx c]|0, id]] }
function validateSanctions(j) {
  if (!j || typeof j !== 'object' || Array.isArray(j) || j.v !== 1) bad('formato non riconosciuto');
  const { c, n } = j;
  if (!Array.isArray(c) || !Array.isArray(n)) bad('tabelle mancanti');
  if (!c.every(text)) bad('società non valida');
  const mmsi = new Map(), imo = new Map();
  const add = (m, k, e) => { const a = m.get(k); if (a) a.push(e); else m.set(k, [e]); };
  for (const r of n) {
    if (!Array.isArray(r)) bad('riga non valida');
    const [m = 0, i = 0, why, date = '', co = 0, id] = r;
    if (m !== 0 && !isMmsi(m)) bad('MMSI non valido');
    if (i !== 0 && !isIMO(i)) bad('IMO non valido');
    if (!m && !i) bad('riga senza MMSI né IMO');
    if (why !== 's' && why !== 'd') bad('motivo non valido');
    if (date !== '' && !(typeof date === 'string' && DATE_RE.test(date) && Number.isFinite(Date.parse(date)))) bad('data non valida');
    if (co !== 0 && !(Array.isArray(co) && co.every(k => isIdx(k, c.length)))) bad('indice società');
    if (typeof id !== 'string' || !ID_RE.test(id)) bad('id non valido');
    const e = { mmsi: m, imo: i, why, date, co: co || [], id };
    if (m) add(mmsi, m, e);
    if (i) add(imo, i, e);
  }
  return { generated: iso(j.generated), version: typeof j.version === 'string' ? cleanText(j.version).slice(0, 40) : null, ships: n.length, c, mmsi, imo };
}
const EMPTY_S = { generated: null, version: null, ships: 0, c: [], mmsi: new Map(), imo: new Map(), error: null };
function loadSanctions(file, { maxBytes = SANCTIONS_MAX_BYTES } = {}) { return loadJson(file, maxBytes, validateSanctions, EMPTY_S); }

// Voci per la nave: unione per IMO e per MMSI, senza quelle il cui IMO differisce da quello AIS noto
function sanctionEntries(idx, mmsi, imo) {
  if (!idx || idx.state !== 'ok') return [];
  const aisImo = isIMO(imo) ? imo : 0;
  const out = new Set();
  if (aisImo) for (const e of idx.imo.get(aisImo) || []) out.add(e);
  if (isMmsi(mmsi)) for (const e of idx.mmsi.get(mmsi) || []) if (!aisImo || !e.imo || e.imo === aisImo) out.add(e);
  return [...out];
}
function sanctionsOf(idx, mmsi, imo) {
  const list = sanctionEntries(idx, mmsi, imo);
  if (!list.length) return null;
  return list.map(e => ({ why: e.why === 'd' ? 'detained' : 'sanction', date: e.date, companies: e.co.map(k => cleanText(idx.c[k])),
    url: 'https://www.opensanctions.org/entities/' + encodeURIComponent(e.id) + '/' }));
}
function isFlagged(idx, mmsi, imo) {
  if (!idx || idx.state !== 'ok') return false;
  const aisImo = isIMO(imo) ? imo : 0;
  if (aisImo && idx.imo.has(aisImo)) return true;
  const l = isMmsi(mmsi) ? idx.mmsi.get(mmsi) : null;
  return !!l && (!aisImo || l.some(e => !e.imo || e.imo === aisImo));
}

// ---- stato per /api/status ----
function dataStatus(wd, san, now = Date.now()) {
  const gen = wd?.generated ? Date.parse(wd.generated) : null;
  const age = gen == null ? null : Math.max(0, Math.floor((now - gen) / 86400000));
  return {
    wikidata: { state: wd?.state ?? 'spento', generated: wd?.generated ?? null, ships: wd?.ships ?? 0, ageDays: age,
      stale: gen == null || now - gen > STALE_DAYS * 86400000 },
    opensanctions: { state: san?.state ?? 'spento', generated: san?.generated ?? null, ships: san?.ships ?? 0 },
  };
}

module.exports = { loadWikidata, loadSanctions, validateWikidata, validateSanctions, identityOf, sanctionsOf, isFlagged, dataStatus,
  STALE_DAYS, WIKIDATA_MAX_BYTES, SANCTIONS_MAX_BYTES };
