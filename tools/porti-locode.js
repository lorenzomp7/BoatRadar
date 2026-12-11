#!/usr/bin/env node
// vendor/unlocode/porti.json (Piano 37 e 69): porti dell'elenco UN/LOCODE dell'UNECE con la loro posizione, ridotti per la
// pagina, che riconosce il porto di destinazione dichiarato dalla nave («IT GOA», «ITGOA», «GENOVA») e dice distanza e
// tempo d'arrivo nella scheda. Fonte: il pacchetto datasets/un-locode su GitHub a un commit fissato (licenza dei dati non
// chiara: vendor/unlocode/README.md) più i porti di Natural Earth v5.1.2 (pubblico dominio) per le coordinate mancanti e
// per segnare i porti grandi.
// Uso: node tools/porti-locode.js [--da CARTELLA] [--out vendor/unlocode/porti.json]
//   --da: cartella con code-list.csv, alias.csv e ne_10m_ports.geojson già scaricati; senza, li scarica da
//   raw.githubusercontent.com. In ogni caso controlla lo SHA-256 dei tre file contro quelli fissati qui sotto ed esce con 1
//   se non tornano.
// Uscita deterministica (stesso ingresso → stessi byte): { v: 1, src, c: { paese: 'LOC|Nome|latMin|lonMin[|r];…' }, a: {
// nome normalizzato: codice } } con paesi, codici e alias in ordine alfabetico, coordinate in primi d'arco interi con segno
// (precisione della fonte) e r = scalerank del porto di Natural Earth più importante entro 15 km (porto grande). Solo i
// porti (Function con «1» al primo posto, righe non cancellate) con una posizione: della fonte o, se manca, del porto di
// Natural Earth con lo stesso nome, unico, dentro il riquadro del paese allargato di 1°.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { portNameKeys, norm, cleanText } = require('../public/ais-logic.js');
const NE = require('./mari-ne.js');

const COMMIT = '15762f4972d79fe933635061b4c58a99f424cff9';
const BASE = `https://raw.githubusercontent.com/datasets/un-locode/${COMMIT}/`;
const FILES = {
  codes: { name: 'code-list.csv', url: BASE + 'data/code-list.csv', sha256: '1dc3bf5baf762ae644ec4247fefcb58f92cb1720fa84170417d71598b77843f0' },
  alias: { name: 'alias.csv', url: BASE + 'data/alias.csv', sha256: '7ad7c802d3411f4dd83d74323fdd85df2b09e6a85314cdc88a20ed9e09bffe93' },
  ports: { name: NE.FILES.ports.name, url: `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${NE.TAG}/geojson/${NE.FILES.ports.name}`,
    sha256: NE.FILES.ports.sha256 },
};
const NEAR_KM = 15;
// nomi comuni nelle destinazioni AIS che non sono il nome UN/LOCODE del porto (inglese e italiano): ognuno deve indicare un
// codice dell'elenco, altrimenti build() lancia (test/porti.test.js)
const EXTRA_ALIASES = Object.freeze({
  GENOA: 'ITGOA', LEGHORN: 'ITLIV', VENICE: 'ITVCE', NAPLES: 'ITNAP', SPEZIA: 'ITSPE', MARSEILLES: 'FRMRS', MARSIGLIA: 'FRMRS',
  ANVERSA: 'BEANR', AMBURGO: 'DEHAM', LISBONA: 'PTLIS', PIREO: 'GRPIR',
});

// CSV RFC 4180 minimo: virgole, virgolette doppie (anche "" dentro), righe vuote saltate. → array di righe (array di campi)
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}
// «4425N 00857E» → [latMin, lonMin] in primi d'arco interi con segno; primi ≥ 60 o fuori dai limiti → null
function parseCoord(s) {
  const m = /^(\d{2})(\d{2})([NS]) (\d{3})(\d{2})([EW])$/.exec(String(s || '').trim());
  if (!m) return null;
  const [la, lam, lo, lom] = [m[1], m[2], m[4], m[5]].map(Number);
  if (lam >= 60 || lom >= 60 || la * 60 + lam > 5400 || lo * 60 + lom > 10800) return null;
  return [(m[3] === 'S' ? -1 : 1) * (la * 60 + lam), (m[6] === 'W' ? -1 : 1) * (lo * 60 + lom)];
}
const havKm = (a, b) => {
  const R = Math.PI / 180, h = Math.sin((b[0] - a[0]) * R / 2) ** 2 + Math.cos(a[0] * R) * Math.cos(b[0] * R) * Math.sin((b[1] - a[1]) * R / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
};
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// codeCsv, aliasCsv: testo dei due CSV; neJson: ne_10m_ports.geojson; extra: alias scritti a mano (i test ne passano altri)
// → { json (oggetto di porti.json), stats }
function build(codeCsv, aliasCsv, neJson, extra = EXTRA_ALIASES) {
  const rows = parseCsv(codeCsv), head = rows.shift();
  const col = Object.fromEntries(head.map((h, i) => [h, i]));
  for (const h of ['Change', 'Country', 'Location', 'Name', 'Function', 'Date', 'Coordinates']) if (!(h in col)) throw new Error('colonna mancante: ' + h);
  // riquadro di ogni paese dalle righe con coordinate (gradi), per il riempimento da Natural Earth
  const box = new Map();
  const ports = new Map();   // codice → righe candidate
  const names = new Map();   // codice → altri nomi (per gli alias)
  for (const r of rows) {
    if (r.length < head.length) continue;
    const cc = r[col.Country], loc = r[col.Location];
    if (!/^[A-Z]{2}$/.test(cc) || !/^[A-Z2-9]{3}$/.test(loc) || r[col.Change] === 'X') continue;
    const xy = parseCoord(r[col.Coordinates]);
    if (xy) {
      const b = box.get(cc) || [Infinity, Infinity, -Infinity, -Infinity], la = xy[0] / 60, lo = xy[1] / 60;
      box.set(cc, [Math.min(b[0], la), Math.min(b[1], lo), Math.max(b[2], la), Math.max(b[3], lo)]);
    }
    if (r[col.Function][0] !== '1') continue;
    const name = cleanText(r[col.Name]).slice(0, 64);
    if (!name) continue;
    if (/[|;]/.test(name)) throw new Error('nome con | o ;: ' + name);
    const code = cc + loc;
    if (!ports.has(code)) ports.set(code, []);
    ports.get(code).push({ cc, loc, name, xy, date: r[col.Date] || '' });
  }
  const ne = (neJson.features || []).filter(f => f.properties?.name && f.geometry?.type === 'Point')
    .map(f => ({ name: String(f.properties.name).trim(), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0],
      rank: Number.isInteger(f.properties.scalerank) ? f.properties.scalerank : null }));
  const neByKey = new Map();
  for (const p of ne) for (const k of portNameKeys(p.name)) { if (!neByKey.has(k)) neByKey.set(k, []); neByKey.get(k).push(p); }
  const out = new Map();   // paese → [voci]
  const stats = { ports: 0, filled: 0, major: 0, dropped: 0 };
  for (const code of [...ports.keys()].sort()) {
    // prima una riga con coordinate, poi la data (AAMM) più recente, poi il nome
    const list = ports.get(code).sort((a, b) => (!!b.xy - !!a.xy) || cmp(b.date, a.date) || cmp(a.name, b.name));
    const best = list[0];
    for (const x of list.slice(1)) if (x.name !== best.name) { if (!names.has(code)) names.set(code, new Set()); names.get(code).add(x.name); }
    let xy = best.xy;
    if (!xy) {
      const b = box.get(best.cc), cands = new Set();
      if (b) for (const k of portNameKeys(best.name)) for (const p of neByKey.get(k) || [])
        if (p.lat >= b[0] - 1 && p.lat <= b[2] + 1 && p.lon >= b[1] - 1 && p.lon <= b[3] + 1) cands.add(p);
      if (cands.size === 1) { const p = [...cands][0]; xy = [Math.round(p.lat * 60), Math.round(p.lon * 60)]; stats.filled++; }
    }
    if (!xy) { stats.dropped++; continue; }
    let rank = null;
    for (const p of ne) if ((rank == null || (p.rank != null && p.rank < rank)) && havKm([xy[0] / 60, xy[1] / 60], [p.lat, p.lon]) <= NEAR_KM) rank = p.rank ?? rank;
    if (rank != null) stats.major++;
    if (!out.has(best.cc)) out.set(best.cc, []);
    out.get(best.cc).push(`${best.loc}|${best.name}|${xy[0]}|${xy[1]}` + (rank != null ? `|${rank}` : ''));
    stats.ports++;
  }
  const kept = new Set([...out].flatMap(([cc, list]) => list.map(x => cc + x.slice(0, 3))));
  const primary = new Map();   // chiave di nome → codici (per non creare alias che coprono un nome vero)
  for (const [cc, list] of out) for (const x of list) for (const k of portNameKeys(x.split('|')[1])) {
    if (!primary.has(k)) primary.set(k, new Set()); primary.get(k).add(cc + x.slice(0, 3));
  }
  const alias = new Map(), bad = new Set();
  const addAlias = (k, code) => {
    if (!k || primary.has(k) || bad.has(k)) return;
    if (alias.has(k) && alias.get(k) !== code) { alias.delete(k); bad.add(k); return; }
    alias.set(k, code);
  };
  // altri nomi dello stesso codice (righe doppie, «Helsingfors (Helsinki)»)
  for (const [code, set] of names) if (kept.has(code)) for (const n of set) for (const k of portNameKeys(n)) addAlias(k, code);
  // alias.csv: «Vecchio = Nuovo» nello stesso paese, se il nuovo è il nome di un solo porto tenuto
  const arows = parseCsv(aliasCsv);
  arows.shift();
  for (const r of arows) {
    const m = /^(.+?)\s*=\s*(.+)$/.exec(r[1] || '');
    if (!m || !/^[A-Z]{2}$/.test(r[0])) continue;
    const target = [...new Set(portNameKeys(m[2]).flatMap(k => [...(primary.get(k) || [])]).filter(c => c.startsWith(r[0])))];
    if (target.length === 1) for (const k of portNameKeys(m[1])) addAlias(k, target[0]);
  }
  for (const [k, code] of Object.entries(extra)) {
    if (!kept.has(code)) throw new Error(`alias ${k}: ${code} non è nell'elenco`);
    if (primary.has(k)) continue;
    alias.set(k, code);
  }
  const c = {};
  for (const cc of [...out.keys()].sort()) c[cc] = out.get(cc).sort().join(';');
  const a = {};
  for (const k of [...alias.keys()].sort()) a[k] = alias.get(k);
  return { json: { v: 1, src: `un-locode ${COMMIT.slice(0, 7)} + natural-earth ${NE.TAG}`, c, a }, stats: { ...stats, alias: alias.size } };
}
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

async function main() {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  const from = opt('--da'), out = opt('--out') || path.join(__dirname, '..', 'vendor/unlocode/porti.json');
  const data = {};
  for (const [k, f] of Object.entries(FILES)) {
    const buf = from ? fs.readFileSync(path.join(from, f.name)) : Buffer.from(await (await fetch(f.url)).arrayBuffer());
    const got = sha256(buf);
    if (got !== f.sha256) { console.error(`${f.name}: SHA-256 ${got}, atteso ${f.sha256}`); process.exit(1); }
    data[k] = buf.toString('utf8');
  }
  const { json, stats } = build(data.codes, data.alias, JSON.parse(data.ports));
  const text = JSON.stringify(json) + '\n';
  fs.writeFileSync(out, text);
  const gz = require('node:zlib').gzipSync(text, { level: 9 }).length;
  console.log(`${out}: ${stats.ports} porti (${stats.filled} con la posizione da Natural Earth, ${stats.major} grandi, ${stats.dropped} senza `
    + `posizione scartati), ${stats.alias} alias, ${Buffer.byteLength(text)} byte, ${gz} con gzip -9, SHA-256 ${sha256(text)}`);
}

if (require.main === module) main().catch(err => { console.error(err); process.exit(1); });
module.exports = { parseCsv, parseCoord, build, EXTRA_ALIASES, FILES, COMMIT, sha256 };
