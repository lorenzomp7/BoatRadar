#!/usr/bin/env node
// Elenco NOT_LOCODE di public/ais-logic.js (gruppo 5, lotto C, punto 52, revisione 1): destinazioni AIS scritte per nome
// che, tolti spazi e accenti, sono di 5 lettere e cominciano con la sigla di un paese a un solo fuso (COUNTRY_TZ), quindi
// sembrerebbero un UN/LOCODE compatto («CORFU» = CO, Colombia + «RFU»). locodeZone non le legge come codici.
// Fonti: i 1.081 porti di Natural Earth v5.1.2 (vendor/naturalearth/mari.json, pubblico dominio) più EXTRA qui sotto
// (isole, porti e frasi comuni nelle destinazioni AIS, anche nella grafia inglese).
// Uso: node tools/locode-parole.js → stampa le righe da incollare in public/ais-logic.js; test/intorno-logica.test.js
// controlla che l'elenco della pagina sia quello dello script.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { COUNTRY_TZ } = require('../public/ais-logic.js');

const EXTRA = [
  // frasi delle destinazioni AIS
  'AT SEA', 'NO DEST', 'FOR ORDERS',
  // isole e porti del Mediterraneo e del Mar Nero
  'CORFU', 'PAROS', 'SAMOS', 'SYROS', 'CHIOS', 'NAXOS', 'HYDRA', 'LEROS', 'TINOS', 'MILOS', 'IOS', 'KEA', 'ZAKYNTHOS',
  'ZADAR', 'SPLIT', 'PLOCE', 'KOPER', 'IZOLA', 'PIRAN', 'RIJEKA', 'KOTOR', 'BUDVA', 'DURRES', 'VLORE', 'VARNA', 'BURGAS',
  'CAPRI', 'ISCHIA', 'PONZA', 'ELBA', 'GAETA', 'OLBIA', 'ANZIO', 'GENOA', 'GENOVA', 'MALTA', 'GOZO', 'PALMA', 'IBIZA',
  'SINES', 'CADIZ', 'CEUTA', 'NADOR', 'ORAN', 'SFAX', 'SOUSSE', 'TUNIS', 'BIZERTE', 'HAIFA', 'ASHDOD', 'IZMIR', 'MERSIN',
  'TRABZON', 'BATUMI', 'POTI', 'SOCHI', 'YALTA', 'ODESA', 'IZMAIL', 'AQABA', 'LIMASSOL', 'LARNACA', 'RHODES', 'KOS',
  'CRETE', 'CHANIA', 'PATRAS', 'VOLOS', 'LAVRIO', 'KAVALA',
  // nord Europa e Atlantico
  'GAVLE', 'MALMO', 'LULEA', 'UMEA', 'VISBY', 'YSTAD', 'BERGEN', 'BODO', 'TROMSO', 'BREST', 'DOVER', 'POOLE', 'COWES',
  'LEITH', 'TORBAY', 'CORK', 'LAGOS', 'BELEM', 'NATAL', 'SANTOS', 'COLON', 'BALBOA', 'ARUBA', 'NASSAU',
  // Africa, Asia, Oceania
  'BEIRA', 'DAKAR', 'ACCRA', 'LOMEE', 'LUANDA', 'DURBAN', 'MOMBASA', 'DUBAI', 'DOHA', 'MUSCAT', 'SALALAH', 'OSAKA', 'BUSAN',
  'PERTH', 'CAIRNS', 'NAPIER', 'NELSON',
];

// testo → lettere maiuscole senza accenti né spazi o segni
const letters = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]/g, '');

function notLocode() {
  const mari = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vendor/naturalearth/mari.json'), 'utf8'));
  const names = [...mari.ports.map(p => p[0]), ...EXTRA].map(letters);
  return [...new Set(names.filter(w => w.length === 5 && Object.hasOwn(COUNTRY_TZ, w.slice(0, 2))))].sort();
}

// righe di codice dell'elenco, al più 120 caratteri
function setSource(words) {
  const lines = [`  // ${words.length} parole di 5 lettere (porti di Natural Earth v5.1.2 e nomi comuni di tools/locode-parole.js) che`,
    '  // sembrerebbero un UN/LOCODE compatto: generato da tools/locode-parole.js, non modificare a mano', '  const NOT_LOCODE = new Set(['];
  let row = '   ';
  for (const w of words) {
    const item = ` '${w}',`;
    if (row.length + item.length > 120) { lines.push(row); row = '   '; }
    row += item;
  }
  if (row.trim()) lines.push(row);
  lines.push('  ]);');
  return lines.join('\n');
}

if (require.main === module) console.log(setSource(notLocode()));

module.exports = { notLocode, setSource, letters, EXTRA };
