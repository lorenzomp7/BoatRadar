#!/usr/bin/env node
// Piano 104: scarica il dataset «Maritime-related sanctions» di OpenSanctions (CC BY-NC 4.0, uso non commerciale, download libero
// senza account né chiave) e scrive vendor/opensanctions/navi.json (formato in vendor/opensanctions/README.md). Lo lancia solo il
// workflow giornaliero `opensanctions-navi.yml`; il server non chiama mai OpenSanctions.
// Legge index.json del dataset per trovare maritime.csv e la versione, scarica il CSV (tetto 50 MB), lo legge con le colonne per
// NOME (COLONNE: se ne manca una l'uscita è 1 e il messaggio le nomina) e tiene solo le navi con tema di sanzione o di fermo.
// Le società proprietarie vengono solo da righe Company/Organization collegate per id: mai persone né nomi liberi.
// Prima di scrivere: file valido per vesselinfo.js, almeno --min voci, al più 4 MB; altrimenti uscita 1 e il file di prima resta com'è.
const fs = require('fs');
const path = require('path');
const { isIMO, cleanText } = require('../public/ais-logic');
const { validateSanctions, SANCTIONS_MAX_BYTES } = require('../vesselinfo');

const ROOT = path.join(__dirname, '..');
const VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '1.0'; } catch { return '1.0'; } })();
const USER_AGENT = `BoatRadar/${VERSION} (https://github.com/lorenzomp7/BoatRadar)`;
const DEFAULT_OUT = path.join(ROOT, 'vendor/opensanctions/navi.json');
const DEFAULT_BASE = process.env.OPENSANCTIONS_URL || 'https://data.opensanctions.org/datasets/latest/maritime/';
const OFFICIAL_HOST = 'data.opensanctions.org';
const CSV_NAME = 'maritime.csv';
const ID_RE = /^[A-Za-z0-9._-]{1,80}$/;

// Colonne obbligatorie di maritime.csv, per nome. NOMI PRESUNTI (proprietà FtM): non erano verificabili da qui, vanno confermati
// alla prima esecuzione vera; con un nome diverso la prima esecuzione si ferma con «colonne mancanti: …» e basta correggere qui.
const COLONNE = { id: 'id', schema: 'schema', name: 'name', imo: 'imoNumber', mmsi: 'mmsi', topics: 'topics' };
// Facoltative (senza, la voce resta ma senza società o senza data del fermo): la scheda dice «Fermata in porto» senza data
const OPZIONALI = { owner: ['owner', 'ownerName'], date: ['startDate', 'listingDate'] };
// Temi: sanzione = esattamente `sanction` (`sanction.linked` è un'altra cosa); fermo in porto = un tema con «detain» o «detention»
const isSanction = t => t === 'sanction';
const isDetention = t => /detain|detention/i.test(t);
const COMPANY_SCHEMAS = new Set(['Company', 'Organization']);
const TEXT_MAX = 80;

// CSV a mano: virgolette, "" dentro le virgolette, a capo (anche CRLF) dentro le virgolette, BOM, righe vuote saltate
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false, any = false;
  const s = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
  const endRow = () => { row.push(field); if (row.length > 1 || row[0] !== '' || any) rows.push(row); row = []; field = ''; any = false; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false; } else field += c;
    } else if (c === '"') { quoted = true; any = true; }
    else if (c === ',') { row.push(field); field = ''; any = true; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; endRow(); }
    else field += c;
  }
  if (field !== '' || row.length || any) endRow();
  return rows;
}

const validNumber = (text, digits, check) => {
  for (const tok of String(text || '').split(/[;,|]/)) {
    const m = /^(?:IMO|MMSI)?\s*(\d+)$/i.exec(tok.trim());
    if (m && m[1].length === digits) { const n = Number(m[1]); if (check(n)) return n; }
  }
  return 0;
};
const clean = s => cleanText(String(s || '')).slice(0, TEXT_MAX).trim();

// righe del CSV (la prima = intestazioni) → { entries: [{ id, mmsi, imo, why, date, companies }], companies: [testi] }; lancia con le
// colonne mancanti
function build(rows) {
  if (!rows.length) throw new Error('CSV vuoto');
  const head = rows[0].map(h => h.trim().toLowerCase());
  const at = n => head.indexOf(n.toLowerCase());
  const missing = Object.values(COLONNE).filter(n => at(n) < 0);
  if (missing.length) throw new Error(`colonne mancanti: ${missing.join(', ')}`);
  const col = Object.fromEntries(Object.entries(COLONNE).map(([k, n]) => [k, at(n)]));
  const opt = k => OPZIONALI[k].map(at).find(i => i >= 0) ?? -1;
  const ownerCol = opt('owner'), dateCol = opt('date');
  const get = (r, i) => i >= 0 ? (r[i] ?? '').trim() : '';
  // società note: id → nome, solo righe Company/Organization
  const org = new Map();
  for (const r of rows.slice(1)) if (COMPANY_SCHEMAS.has(get(r, col.schema)) && ID_RE.test(get(r, col.id)) && clean(get(r, col.name))) org.set(get(r, col.id), clean(get(r, col.name)));
  const entries = [];
  for (const r of rows.slice(1)) {
    if (get(r, col.schema) !== 'Vessel') continue;
    const id = get(r, col.id);
    if (!ID_RE.test(id)) continue;
    const imo = validNumber(get(r, col.imo), 7, isIMO), mmsi = validNumber(get(r, col.mmsi), 9, n => n >= 100000000);
    if (!imo && !mmsi) continue;
    const topics = get(r, col.topics).split(/[;,]/).map(t => t.trim()).filter(Boolean);
    const companies = [...new Set(get(r, ownerCol).split(/[;|]/).map(t => org.get(t.trim())).filter(Boolean))].sort();
    const d = get(r, dateCol).slice(0, 10), date = /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) ? d : '';
    if (topics.some(isSanction)) entries.push({ id, mmsi, imo, why: 's', date: '', companies });
    if (topics.some(isDetention)) entries.push({ id, mmsi, imo, why: 'd', date, companies });
  }
  entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.why < b.why ? -1 : a.why > b.why ? 1 : 0));
  const table = [...new Set(entries.flatMap(e => e.companies))].sort();
  return { entries, companies: table };
}

function encode({ entries, companies }, { generated, version }) {
  const idx = new Map(companies.map((c, i) => [c, i]));
  const rows = entries.map(e => JSON.stringify([e.mmsi, e.imo, e.why, e.date, e.companies.length ? e.companies.map(c => idx.get(c)) : 0, e.id]));
  const lines = t => t.length ? '\n' + t.join(',\n') + '\n' : '';
  return `{"v":1,"generated":${JSON.stringify(generated)},"version":${JSON.stringify(version)},"source":"OpenSanctions maritime (CC BY-NC 4.0)",\n"c":[${lines(companies.map(c => JSON.stringify(c)))}],\n"n":[${lines(rows)}]}\n`;
}

function sameData(file, text) {
  try {
    const strip = t => { const j = JSON.parse(t); delete j.generated; delete j.version; return JSON.stringify(j); };
    return strip(fs.readFileSync(file, 'utf8')) === strip(text);
  } catch { return false; }
}

async function get(url, { accept, maxBytes, timeoutMs = 120000 }) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: accept, 'Accept-Encoding': 'gzip' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) { await res.arrayBuffer().catch(() => {}); throw new Error(`HTTP ${res.status} da ${new URL(url).host}`); }
  const chunks = []; let n = 0;
  for await (const c of res.body) {
    n += c.length;
    if (n > maxBytes) throw new Error(`risposta oltre il tetto di ${maxBytes} byte`);
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseArgs(argv) {
  const o = { out: DEFAULT_OUT, base: DEFAULT_BASE, min: 1000, ora: null, maxCsv: 50 * 1024 * 1024, maxBytes: SANCTIONS_MAX_BYTES };
  const num = { '--min': 'min', '--max-csv': 'maxCsv', '--max-bytes': 'maxBytes' }, str = { '--out': 'out', '--base': 'base', '--ora': 'ora' };
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i], v = argv[i + 1];
    if (v == null) throw new Error(`manca il valore di ${k}`);
    if (num[k]) { const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new Error(`valore non valido per ${k}`); o[num[k]] = n; }
    else if (str[k]) o[str[k]] = v;
    else throw new Error(`opzione sconosciuta: ${k}`);
  }
  return o;
}

async function main(argv) {
  const o = parseArgs(argv);
  const base = new URL(o.base.endsWith('/') ? o.base : o.base + '/');
  const index = JSON.parse(await get(new URL('index.json', base), { accept: 'application/json', maxBytes: 5 * 1024 * 1024 }));
  const res = (index.resources || []).find(r => r?.name === CSV_NAME);
  if (!res?.url) throw new Error(`index.json senza la risorsa ${CSV_NAME}`);
  const csvUrl = new URL(res.url, base);
  if (csvUrl.host !== base.host && csvUrl.host !== OFFICIAL_HOST) throw new Error('la risorsa è di un altro sito: non scaricata');
  const csv = await get(csvUrl, { accept: 'text/csv', maxBytes: o.maxCsv });
  const built = build(parseCsv(csv));
  if (built.entries.length < o.min) throw new Error(`solo ${built.entries.length} voci (minimo ${o.min}): file non scritto`);
  const text = encode(built, { generated: o.ora || new Date().toISOString(), version: typeof index.version === 'string' ? clean(index.version).slice(0, 40) : null });
  const bytes = Buffer.byteLength(text);
  if (bytes > o.maxBytes) throw new Error(`file di ${bytes} byte, oltre il tetto di ${o.maxBytes}: non scritto`);
  validateSanctions(JSON.parse(text));
  if (sameData(o.out, text)) { console.log('dati invariati: file non riscritto'); return; }
  const tmp = o.out + '.tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, o.out);
  console.log(`scritte ${built.entries.length} voci (${built.companies.length} società), ${bytes} byte`);
}

module.exports = { parseCsv, build, encode, sameData, COLONNE, USER_AGENT };
if (require.main === module) main(process.argv.slice(2)).catch(err => { console.error('errore:', err.message); process.exit(1); });
