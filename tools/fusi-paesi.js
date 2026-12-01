#!/usr/bin/env node
// Tabella COUNTRY_TZ di public/ais-logic.js (gruppo 5, lotto C, punto 52): i paesi con un solo fuso orario secondo
// zone.tab di tzdata (https://github.com/eggert/tz, pubblico dominio), codice ISO 3166 → nome IANA del fuso. Serve
// per dire l'ETA nell'ora del porto quando la destinazione è un UN/LOCODE di uno di questi paesi.
// Uso: node tools/fusi-paesi.js percorso/zone.tab
// Stampa le righe da incollare in public/ais-logic.js; test/intorno-logica.test.js controlla che la tabella della
// pagina sia quella che lo script ricava da test/fixtures/zone-2026f.tab (tzdata 2026f).
'use strict';
const fs = require('node:fs');

// { CC: 'Area/Luogo' } per i paesi con una sola riga in zone.tab, in ordine di codice
function countryTz(text) {
  const zones = new Map();
  for (const line of String(text).split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const [cc, , tz] = line.split('\t');
    if (!/^[A-Z]{2}$/.test(cc || '') || !tz) continue;
    zones.set(cc, [...(zones.get(cc) || []), tz.trim()]);
  }
  return Object.fromEntries([...zones].filter(([, z]) => z.length === 1).map(([cc, z]) => [cc, z[0]]).sort(([a], [b]) => (a < b ? -1 : 1)));
}

// righe di codice della tabella, al più 120 caratteri
function tableSource(table, tag) {
  const lines = [`  // ${Object.keys(table).length} paesi con un solo fuso, da zone.tab di tzdata ${tag} (pubblico dominio), generata da`,
    '  // tools/fusi-paesi.js: non modificare a mano', '  const COUNTRY_TZ = Object.freeze({'];
  let row = '   ';
  for (const [cc, tz] of Object.entries(table)) {
    const item = ` ${cc}: '${tz}',`;
    if (row.length + item.length > 120) { lines.push(row); row = '   '; }
    row += item;
  }
  if (row.trim()) lines.push(row);
  lines.push('  });');
  return lines.join('\n');
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('Uso: node tools/fusi-paesi.js percorso/zone.tab [tag]'); process.exit(1); }
  console.log(tableSource(countryTz(fs.readFileSync(file, 'utf8')), process.argv[3] || '2026f'));
}

module.exports = { countryTz, tableSource };
