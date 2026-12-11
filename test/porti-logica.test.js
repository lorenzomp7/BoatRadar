// Piano 37 e 69: porto di destinazione dichiarato (UN/LOCODE, vendor/unlocode/porti.json), distanza e tempo d'arrivo in
// scheda e linea indicativa sulla mappa. Funzioni pure di public/ais-logic.js. Esegui con: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../public/ais-logic.js');
const { rgb, ratio, tileFilter } = require('./colori');

const DATA = L.decodePorts(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vendor/unlocode/porti.json'))));
const GENOVA = { lat: 44.4, lon: 8.93 };
const code = (dest, ship = null) => L.findPort(dest, DATA, ship).port?.code ?? null;

test('findPort: codice con spazio, compatto, dopo ">", nome, alias e paese + nome → lo stesso porto', () => {
  for (const d of ['IT GOA', 'ITGOA', '>ITGOA', 'GENOVA', 'GENOA', 'IT GENOVA', 'it goa', 'Génova']) assert.equal(code(d), 'ITGOA', d);
  assert.equal(L.findPort('IT GOA', DATA).how, 'code');
  assert.equal(L.findPort('ITGOA', DATA).how, 'compact');
  assert.equal(L.findPort('GENOVA', DATA).how, 'name');
  assert.equal(L.findPort('GENOA', DATA).how, 'alias');
  assert.equal(code('IT-LIV'), 'ITLIV');
  assert.equal(code('NL RTM'), 'NLRTM');
  for (const [d, c] of [['VENEZIA', 'ITVCE'], ['TRIESTE', 'ITTRS'], ['LIVORNO', 'ITLIV'], ['LA SPEZIA', 'ITSPE'], ['NAPOLI', 'ITNAP'],
    ['PIRAEUS', 'GRPIR'], ['ANTWERP', 'BEANR'], ['HAMBURG', 'DEHAM'], ['USNYC', 'USNYC'], ['SG SIN', 'SGSIN'], ['OLBIA', 'ITOLB'],
    ['CAGLIARI', 'ITCAG'], ['PALERMO', 'ITPMO'], ['SAVONA', 'ITSVN']]) assert.equal(code(d), c, d);
});

test('findPort: solo la destinazione del percorso, mai l\'origine; trattino fra due codici', () => {
  assert.equal(code('IT GOA>IT SPE'), 'ITSPE');
  assert.equal(code('GENOVA => LA SPEZIA'), 'ITSPE');
  assert.equal(code('ITGOA / ITLIV'), 'ITLIV');
  assert.equal(code('ITPIO-ITPFE'), 'ITPFE');
  assert.equal(code('PORTO-VECCHIO'), 'FRPVO');
});

test('findPort: rumore, vuoto, sconosciuto, senza dati e testo con HTML → nessun porto, mai eccezioni', () => {
  for (const d of ['FOR ORDERS', 'A.T.SEA', 'AT SEA', 'TBA']) assert.equal(L.findPort(d, DATA).why, 'noise', d);
  for (const d of ['', '   ', '???', null, undefined, 42]) assert.equal(L.findPort(d, DATA).why, 'empty', String(d));
  assert.equal(L.findPort('PIOMBINO', DATA).why, 'unknown');
  assert.equal(L.findPort('<script>alert(1)</script>', DATA).port, null);
  assert.equal(L.findPort('GENOVA', null).why, 'nodata');
  assert.equal(L.findPort('GENOVA', {}).why, 'nodata');
});

test('findPort: nome di più porti → il più vicino alla nave, il più grande solo a distanza simile o senza posizione', () => {
  const r = L.findPort('ROTTERDAM', DATA, GENOVA);
  assert.equal(r.port.code, 'NLRTM');
  assert.equal(r.rule, 'nearest');
  assert.ok(r.alts >= 1);
  assert.equal(L.findPort('ROTTERDAM', DATA).rule, 'major');   // senza posizione: segnato come porto principale
  const tiny = L.decodePorts({ v: 2, c: { AA: 'AAA|Doppio|0|0', BB: 'BBB|Doppio|600|600' } });
  assert.equal(L.findPort('DOPPIO', tiny, { lat: 9, lon: 9 }).port.code, 'BBBBB');
  assert.equal(L.findPort('DOPPIO', tiny, { lat: 9, lon: 9 }).rule, 'nearest');
  assert.equal(L.findPort('DOPPIO', tiny, { lat: 0.1, lon: 0.1 }).port.code, 'AAAAA');
  assert.deepEqual(L.findPort('DOPPIO', tiny), { port: null, why: 'ambiguous', alts: 1 });
  // grande (rango 3) a distanza simile → il grande; grande lontano → il più vicino; il più vicino senza rango con un grande
  // lontano, e la nave a oltre 100 NM da lui → «Forse» (choice); entro 100 NM il più vicino è quello (seconda revisione:
  // VICTORIA a 11 NM dalle Seychelles)
  const two = L.decodePorts({ v: 2, c: { AA: 'AAA|Doppio|0|0', BB: 'BBB|Doppio|0|60|3' } });
  const rt = L.findPort('DOPPIO', two, { lat: 0, lon: 0.4 });
  assert.equal(rt.port.code, 'BBBBB');
  assert.equal(rt.rule, 'major');
  const far = L.decodePorts({ v: 2, c: { AA: 'AAA|Doppio|0|0', BB: 'BBB|Doppio|0|3000|3' } });
  const c = L.findPort('DOPPIO', far, { lat: 0, lon: -3 });
  assert.equal(c.port.code, 'AAAAA');
  assert.equal(c.doubt, 'choice');
  for (const lon of [-1, -1.6]) assert.equal(L.findPort('DOPPIO', far, { lat: 0, lon }).doubt, null, `${lon}: a ${Math.round(-lon * 60)} NM`);
  const ranked = L.decodePorts({ v: 2, c: { AA: 'AAA|Doppio|0|0|7', BB: 'BBB|Doppio|0|3000|3' } });
  assert.equal(L.findPort('DOPPIO', ranked, { lat: 0, lon: -3 }).doubt, null);
  // il grande a distanza simile (entro 2 × il più vicino + 50 NM) ma oltre 200 NM più lontano: nessuno dei due certo
  // (MANZANILLO dal Pacifico: Messico 4.624 NM, Panamá 6.140), con o senza rango il più vicino; entro 200 NM il grande
  const sim = L.decodePorts({ v: 2, c: { AA: 'AAA|Doppio|0|0|6', BB: 'BBB|Doppio|0|-600|3' } });
  const s1 = L.findPort('DOPPIO', sim, { lat: 0, lon: 10 });
  assert.deepEqual([s1.port.code, s1.doubt], ['AAAAA', 'choice']);
  const s2 = L.findPort('DOPPIO', sim, { lat: 0, lon: -4 });
  assert.deepEqual([s2.port.code, s2.rule, s2.doubt], ['BBBBB', 'major', null]);
});

// Casi dei rapporti di revisione e QA del lotto g8: posizione della nave → porto (o «Forse», o niente). Mai un porto
// sbagliato lontano mostrato come certo.
const AT = { lig: { lat: 44, lon: 9 }, rio: { lat: -23.2, lon: -43 }, pe: { lat: -34.2, lon: 25.9 }, ods: { lat: 46.3, lon: 30.9 },
  med: { lat: 34, lon: 25 }, jax: { lat: 30.4, lon: -81.2 }, me: { lat: 43.5, lon: -70 }, or: { lat: 45.5, lon: -124.5 },
  ctg: { lat: 11.5, lon: -77 }, gog: { lat: 6, lon: 3 }, ri: { lat: 41.3, lon: -71.3 }, wmed: { lat: 39, lon: 1 },
  car: { lat: 11, lon: -68 }, pr: { lat: 18.6, lon: -66.1 }, gom: { lat: 28.8, lon: -89 }, ny: { lat: 40.3, lon: -73.5 },
  sg: { lat: 1.2, lon: 103.8 }, bc: { lat: 49.2, lon: -123.5 }, cn: { lat: 29.8, lon: 122.2 }, tx: { lat: 29, lon: -94.5 } };
const show = r => (r.port ? r.port.code + (r.doubt ? '?' : '') : '-' + r.why);
test('findPort: casi dei rapporti (omonimi lontani, rumore, alias) → il porto giusto, «Forse» o niente', () => {
  const now = Date.UTC(2026, 11, 11, 12);
  for (const [dest, at, want] of [
    ['ANCHORAGE', 'lig', '-noise'], ['RIO', 'rio', 'USR88?'], ['PORT ELIZABETH', 'pe', 'VCBQU?'], ['PORT ELIZABETH', 'ny', 'USPEB'],
    ['ODESSA', 'ods', 'UAODS'], ['ODESSA', 'med', 'UAODS'], ['ODESA', 'ods', 'UAODS'], ['JACKSONVILLE', 'jax', 'USJAX'],
    ['PORTLAND', 'me', 'USPWM'], ['PORTLAND', 'or', 'USPDX'], ['CARTAGENA', 'ctg', 'COCTG'], ['CARTAGENA', 'wmed', 'ESCAR'],
    ['ALEXANDRIA', 'med', 'EGALY'], ['LAGOS', 'gog', 'NGLOS'], ['NEWPORT', 'ri', 'USNPT'], ['VALENCIA', 'wmed', 'ESVLC'],
    ['SAN JUAN', 'pr', 'PRSJU'], ['NAPLES', 'lig', 'ITNAP'], ['VENICE', 'lig', 'ITVCE'], ['VENICE', 'gom', 'ITVCE?'],
    ['MARSEILLES', 'lig', 'FRMRS'], ['DELTA', 'lig', 'USAL5?'], ['ROTTERDAM', 'ny', 'USRAJ?'], ['ROTTERDAM', 'sg', 'NLRTM'],
    ['VANCOUVER', 'bc', 'CAVAN'], ['DAMMAM', 'med', 'SADMM'], ['PUSAN', 'cn', 'KRPUS'], ['CNNGB', 'cn', 'CNNBG'], ['CN NGB', 'cn', 'CNNBG'],
    ['CNTAO', 'cn', 'CNQDG'],
  ]) assert.equal(show(L.findPort(dest, DATA, AT[at], { now })), want, `${dest} da ${at}`);
  // senza posizione: Alessandria d'Egitto è segnata come porto principale (Natural Earth con lo stesso nome a 25 km)
  assert.equal(show(L.findPort('ALEXANDRIA', DATA)), 'EGALY');
  // la regola scritta in scheda è quella vera
  assert.equal(L.portWords(L.findPort('PORTLAND', DATA, AT.me), null).alt, 'ci sono 5 porti con questo nome: scelto il più vicino alla nave');
  // le parole «in rada» da sole sono rumore; con il porto davanti restano il porto
  for (const d of ['ANCHORAGE', 'ANCH', 'ROADS', 'RADA', 'OPL', 'AT ANCHOR', 'WAITING FOR ORDERS']) assert.equal(L.findPort(d, DATA, AT.lig).why, 'noise', d);
  for (const d of ['GENOVA ANCH', 'GENOVA ANCHORAGE', 'GENOVA ROADS', 'GENOVA RADA', 'GENOVA OPL']) assert.equal(show(L.findPort(d, DATA, AT.lig)), 'ITGOA', d);
  assert.equal(show(L.findPort('US ANC', DATA, AT.lig)), 'USANC');
});

// Seconda revisione del lotto g8: porti riempiti con le coordinate di un omonimo di un altro paese (1), MANZANILLO dal
// Pacifico (2), omonimi lontani dati come certi quando il porto vero non è nell'elenco (3), «Forse» in casi ovvi (4), nomi
// comuni non trovati (6). Mai un porto sbagliato mostrato come certo.
const AT2 = { belfastLough: { lat: 54.68, lon: -5.75 }, maine: { lat: 44.2, lon: -68.8 }, nyEntr: { lat: 40.45, lon: -73.95 },
  thames: { lat: 51.5, lon: 0.9 }, txCoast: { lat: 28.8, lon: -95.2 }, nb: { lat: 47, lon: -64.9 }, ontario: { lat: 43.4, lon: -77.6 },
  guate: { lat: 13.8, lon: -90.9 }, sfBay: { lat: 37.7, lon: -122.6 }, p30n170e: { lat: 30, lon: 170 }, p33n140w: { lat: 33, lon: -140 },
  panama: { lat: 9.5, lon: -79.9 }, mx: { lat: 19, lon: -104.5 }, channel: { lat: 50.2, lon: -2.5 }, dorset: { lat: 50.55, lon: -2.4 },
  penang: { lat: 5.4, lon: 100.2 }, cayman: { lat: 19.3, lon: -81.4 }, tasmania: { lat: -41.5, lon: 146.9 }, tenerife: { lat: 28.5, lon: -16.1 },
  gib: { lat: 36, lon: -5.5 }, caSantaCruz: { lat: 36.9, lon: -122.1 }, kingstonLake: { lat: 44, lon: -76.6 }, venez: { lat: 10.3, lon: -64.7 },
  baleari: { lat: 39.3, lon: 2.8 }, delaware: { lat: 39, lon: -75.1 }, albanyAU: { lat: -35.2, lon: 117.9 }, seych: { lat: -4.5, lon: 55.65 },
  gomFl: { lat: 27.5, lon: -83.3 }, gom: { lat: 28.8, lon: -89 }, livorno: { lat: 43.5, lon: 10.2 }, northSea: { lat: 52.2, lon: 3.5 },
  malacca: { lat: 3, lon: 100.8 }, atlNY: { lat: 39.5, lon: -70 }, suez: { lat: 31.6, lon: 32.3 } };
test('findPort: casi della seconda revisione → il porto giusto, «Forse» o niente', () => {
  const now = Date.UTC(2026, 11, 11, 12), day = 86400000;
  for (const [dest, at, want, eta] of [
    // 1: omonimi di un altro paese (i porti riempiti male non ci sono più; il codice non porta al posto sbagliato)
    ['BELFAST', 'belfastLough', 'GBBEL'], ['BELFAST', 'maine', 'GBBEL?'], ['NEWARK', 'nyEntr', 'USEWR'], ['NEWARK', 'thames', 'USEWR?'],
    ['FREEPORT TX', 'txCoast', 'USXAS?'], ['FREEPORT', 'txCoast', 'USXAS?'], ['CHATHAM', 'thames', 'CACHN?'], ['CHATHAM', 'nb', 'CACHN'],
    ['ROCHESTER', 'ontario', 'GBRCS?'], ['ROCHESTER', 'thames', 'GBRCS'], ['SAN JOSE', 'guate', 'GTSNJ'], ['SAN JOSE', 'sfBay', 'GTSNJ?'],
    ['USFPO', 'txCoast', '-unknown'], ['USROC', 'ontario', '-unknown'], ['USSJC', 'sfBay', '-unknown'], ['USBEL', 'maine', '-unknown'],
    ['GBNWK', 'thames', '-unknown'], ['GBCTM', 'thames', '-unknown'],
    // 2: MANZANILLO dal Pacifico: mai Panamá certo, anche con l'ETA a 14 giorni
    ['MANZANILLO', 'p30n170e', 'MXZLO?'], ['MANZANILLO', 'p33n140w', 'MXZLO?'], ['MANZANILLO', 'p30n170e', 'MXZLO?', 14],
    ['MANZANILLO', 'p33n140w', 'MXZLO?', 14], ['MANZANILLO', 'panama', 'PAMIT'], ['MANZANILLO', 'mx', 'MXZLO'],
    // 3: omonimi lontani con il porto vero senza posizione (u) o con un nome condiviso (s); vicino al porto o con un'ETA
    // che lo conferma, certo
    ['ALBANY', 'nyEntr', 'AUALH?'], ['ALBANY', 'albanyAU', 'AUALH'], ['ALBANY', 'albanyAU', 'AUALH', 30], ['PORTLAND', 'channel', 'USPWM?'],
    ['PORTLAND', 'dorset', 'USPWM?'], ['GEORGE TOWN', 'penang', 'MYPEN'], ['GEORGE TOWN', 'cayman', 'KYGEC'], ['GEORGE TOWN', 'tasmania', 'AUGEE'],
    ['SANTA CRUZ', 'tenerife', 'USSRU?'], ['SANTA CRUZ', 'gib', 'USSRU?'], ['SANTA CRUZ', 'caSantaCruz', 'USSRU'],
    ['KINGSTON', 'kingstonLake', 'JMKIN?'], ['BARCELONA', 'venez', 'ESBCN?'], ['BARCELONA', 'baleari', 'ESBCN'], ['CHESTER', 'delaware', 'USCR5?'],
    ['ALBANY', 'nyEntr', 'AUALH?', 1], ['KINGSTON', 'kingstonLake', 'JMKIN?', 1], ['BARCELONA', 'venez', 'ESBCN?', 1],
    ['SANTA CRUZ', 'tenerife', 'USSRU?', 1],
    // 4: niente «Forse» con il più vicino entro 100 NM; i casi ovvi restano certi
    ['VICTORIA', 'seych', 'SCVIC'], ['SAINT PETERSBURG', 'gomFl', 'USPIE'], ['ST PETERSBURG', 'gom', 'USPIE?'], ['FREEPORT', 'gom', 'USXAS?'],
    ['GENOVA', 'livorno', 'ITGOA'], ['ROTTERDAM', 'northSea', 'NLRTM'], ['SINGAPORE', 'malacca', 'SGSIN'], ['NEW YORK', 'atlNY', 'USNYC'],
    ['NEW YORK', 'nyEntr', 'USNYC'],
    // 6: PALMA (alias controllato con la distanza e il nome condiviso), nomi attaccati
    ['PALMA', 'baleari', 'ESPMI'], ['PALMA', 'livorno', 'ESPMI'], ['PALMA', 'gom', 'ESPMI?'], ['NEWYORK', 'atlNY', 'USNYC'],
    ['PORTSAID', 'suez', 'EGPSD'], ['GEORGETOWN', 'cayman', 'KYGEC'], ['LASPEZIA', 'livorno', 'ITSPE'],
  ]) assert.equal(show(L.findPort(dest, DATA, AT2[at], eta ? { now, etaMs: now + eta * day } : { now })), want, `${dest} da ${at}${eta ? ` ETA ${eta} g` : ''}`);
  // chiave senza spazi: niente falsi riconoscimenti
  for (const d of ['NEWYORKER', 'PORTSAIDA', 'NEWY ORKCITY', 'GENOVAX']) assert.equal(L.findPort(d, DATA, AT2.atlNY).why, 'unknown', d);
  // MANZANILLO: «Forse» con il porto più vicino, mai Panamá; con il paese scritto è certo
  assert.equal(L.findPort('MANZANILLO', DATA, AT2.p30n170e, { now }).doubt, 'choice');
  assert.equal(show(L.findPort('MANZANILLO MX', DATA, AT2.p30n170e, { now, etaMs: now + 14 * day })), 'MXZLO');
  // paese o stato scritto: contano solo gli omonimi di posizione ignota di quel paese o stato
  assert.equal(show(L.findPort('PORTLAND ME', DATA, AT2.channel, { now, etaMs: now + 9 * day })), 'USPWM');
  assert.equal(show(L.findPort('PORTLAND, UNITED STATES', DATA, AT2.maine, { now })), 'USPWM');
  assert.equal(show(L.findPort('ALBANY AU', DATA, AT2.nyEntr, { now, etaMs: now + 30 * day })), 'AUALH');
  assert.equal(show(L.findPort('CHESTER PA', DATA, AT2.delaware, { now })), 'USCR5?');
  // testo di «Forse»: la distanza resta come motivo del dubbio, nient'altro
  const w = L.portWords(L.findPort('ALBANY', DATA, AT2.nyEntr, { now }), { d: 1, why: null }, { sog: 12, marks: [{ t: now }] });
  assert.equal(w.port, 'Forse Albany, Australia (AUALH), a 10159 NM: potrebbe essere un altro porto con lo stesso nome.');
  assert.deepEqual([w.alt, w.dist, w.time, w.note, w.mapNote], ['', '', '', '', '']);
});

// Terza revisione del lotto g8: un'ETA qualunque fra 3 e 40 kn toglieva il «Forse» degli omonimi lontani (1); AQABA letto
// come codice compatto AQ ABA, in Antartide (2). Ora l'ETA conferma solo con una velocità necessaria fra 6 e 25 kn, vicina
// (±35 %) a quella della nave, e se nessun porto del paese o dello stato di un omonimo è più vicino alla nave.
const AT3 = { ...AT2, gc: { lat: 28.2, lon: -15.2 }, ma: { lat: 41.95, lon: -70.5 }, chesapeake: { lat: 37, lon: -76 },
  aqabaGulf: { lat: 29.3, lon: 34.9 }, redSea: { lat: 20, lon: 38.5 }, norway: { lat: 66.5, lon: 12 }, panamaN: { lat: 9.5, lon: -79.9 },
  aegean: { lat: 37.5, lon: 24.5 }, bayOfSeine: { lat: 50, lon: -0.5 }, elbe: { lat: 54.5, lon: 7.5 }, brazil: { lat: -27, lon: -47.5 } };
test('findPort: casi della terza revisione → l\'ETA conferma un omonimo lontano solo con la velocità e senza omonimi vicini', () => {
  const now = Date.UTC(2026, 11, 11, 12), day = 86400000, h = 3600000;
  const at = (dest, where, eta, sog) => show(L.findPort(dest, DATA, AT3[where], eta == null ? { now } : { now, etaMs: now + eta, sog }));
  // KINGSTON dal lago Ontario: Kingston del Canada è senza posizione e i porti del Canada sono vicini → sempre «Forse»
  for (const d of [2, 3, 6]) for (const sog of [null, 11, 13]) assert.equal(at('KINGSTON', 'kingstonLake', d * day, sog), 'JMKIN?', `${d} g ${sog}`);
  // i casi della tabella, con ETA lunghe e la nave a una velocità coerente con l'omonimo lontano
  for (const [dest, where, d, sog, want] of [
    ['LAS PALMAS', 'gc', 6, 12, 'ESLPA'], ['LAS PALMAS', 'gc', 7, 12, 'ESLPA'], ['LAS PALMAS', 'gc', 14, 13, 'ESLPA'],
    ['SANTA CRUZ', 'tenerife', 6, 13, 'USSRU?'], ['SANTA CRUZ', 'tenerife', 16, 13, 'USSRU?'],
    ['BARCELONA', 'venez', 6, 13, 'ESBCN?'], ['BARCELONA', 'venez', 11, 13, 'ESBCN?'],
    ['PORTLAND', 'channel', 6, 14, 'USPWM?'], ['PORTLAND', 'channel', 9, 12, 'USPWM?'],
    ['ALBANY', 'nyEntr', 20, 13, 'AUALH?'], ['ALBANY', 'nyEntr', 30, 14, 'AUALH?'],
    ['PLYMOUTH', 'ma', 5, 13, 'MSPLY?'], ['PLYMOUTH', 'ma', 5, 12, 'MSPLY?'],
  ]) assert.equal(at(dest, where, d * day, sog), want, `${dest} da ${where} ETA ${d} g a ${sog} kn`);
  // senza ETA nessun cambiamento
  for (const [dest, where, want] of [['LAS PALMAS', 'gc', 'ESLPA'], ['PLYMOUTH', 'ma', 'MSPLY?'], ['SANTA CRUZ', 'tenerife', 'USSRU?']])
    assert.equal(at(dest, where), want, dest);
  // BALTIMORE dalla baia di Chesapeake (140 NM; Baltimore dell'Irlanda è senza posizione, ma lontana): «Forse» senza ETA,
  // certo con un'ETA a 13 h e la nave a 11 kn, «Forse» con la stessa ETA e la velocità non nota
  assert.equal(at('BALTIMORE', 'chesapeake'), 'USBAL?');
  assert.equal(at('BALTIMORE', 'chesapeake', 13 * h, 11), 'USBAL');
  assert.equal(at('BALTIMORE', 'chesapeake', 13 * h, null), 'USBAL?');
  // un omonimo di posizione ignota lontano dalla nave non blocca la conferma: KINGSTON da Colón (520 NM) con l'ETA a 2
  // giorni e la nave a 11 kn è Kingston della Giamaica; con l'ETA a 1 giorno (21,6 kn contro 11) no
  assert.equal(at('KINGSTON', 'panamaN'), 'JMKIN?');
  assert.equal(at('KINGSTON', 'panamaN', 2 * day, 11), 'JMKIN');
  assert.equal(at('KINGSTON', 'panamaN', day, 11), 'JMKIN?');
  // limiti della velocità: 6-25 kn necessari, ±35 % da quella della nave, nave oltre 3 kn
  assert.equal(at('KINGSTON', 'panamaN', 2 * day, 7.5), 'JMKIN?');     // 10,8 kn necessari, 44 % oltre
  assert.equal(at('KINGSTON', 'panamaN', 2 * day, 15), 'JMKIN');      // 28 % sotto
  assert.equal(at('KINGSTON', 'panamaN', 4 * day, 5.4), 'JMKIN?');     // 5,4 kn necessari: sotto 6
  // i casi ovvi restano certi, anche con un'ETA coerente
  for (const [dest, where, want] of [['GENOVA', 'livorno', 'ITGOA'], ['ROTTERDAM', 'northSea', 'NLRTM'], ['SINGAPORE', 'malacca', 'SGSIN'],
    ['NEW YORK', 'atlNY', 'USNYC'], ['HAMBURG', 'elbe', 'DEHAM'], ['VALENCIA', 'baleari', 'ESVLC'], ['LE HAVRE', 'bayOfSeine', 'FRLEH'],
    ['PIRAEUS', 'aegean', 'GRPIR'], ['PIREO', 'aegean', 'GRPIR']]) {
    assert.equal(at(dest, where), want, dest);
    const d = L.findPort(dest, DATA, AT3[where]).d;
    assert.equal(at(dest, where, d / 1852 / 12 * h, 12), want, `${dest} con l'ETA`);
  }
  // 2: AQABA, AKABA e TRANA (Træna senza Æ) sono alias; prima erano codici compatti (Aboa in Antartide, Anamur in Turchia)
  for (const [dest, where, want] of [['AQABA', 'aqabaGulf', 'JOAQJ'], ['AQABA', 'redSea', 'JOAQJ'], ['AKABA', 'aqabaGulf', 'JOAQJ'],
    ['TRANA', 'norway', 'NOTRN'], ['TRAENA', 'norway', 'NOTRN']]) assert.equal(at(dest, where), want, `${dest} da ${where}`);
  // una parola che è anche il nome di un luogo (campo w) letta come codice compatto: controllo di lontananza; SEARA (Seara,
  // Brasile) è SE ARA, Arboga in Svezia
  assert.ok(DATA.words.has('SEARA'));
  const seara = L.findPort('SEARA', DATA, AT3.brazil, { now });
  assert.equal(show(seara), 'SEARA?');
  assert.equal(seara.how, 'compact');
  assert.equal(L.portWords(seara, null).port.endsWith('la destinazione potrebbe non essere un codice UN/LOCODE.'), true);
  // un codice compatto che non è una parola resta senza controlli, come quello con lo spazio
  assert.equal(at('ITGOA', 'sg'), 'ITGOA');
  assert.equal(at('IT GOA', 'sg'), 'ITGOA');
});

test('findPort: controllo con l\'ETA dichiarata e con la distanza (porti senza rango oltre 2.000 NM)', () => {
  const now = Date.UTC(2026, 11, 11, 12), day = 86400000;
  // Genova da Singapore (5.561 NM): senza ETA «Forse» (lontano), con un'ETA a 20 giorni (11,6 kn) e una nave a 12 kn sì;
  // la stessa ETA con la nave ferma, senza velocità o a 20 kn no (terza revisione: conferma solo con la velocità)
  assert.equal(L.findPort('GENOVA', DATA, AT.sg, { now }).doubt, 'far');
  assert.equal(L.findPort('GENOVA', DATA, AT.sg, { now, etaMs: now + 20 * day, sog: 12 }).doubt, null);
  for (const sog of [undefined, null, 0, 2.5, 20, 102.3]) assert.equal(L.findPort('GENOVA', DATA, AT.sg, { now, etaMs: now + 20 * day, sog }).doubt, 'far', String(sog));
  const r = L.findPort('GENOVA', DATA, AT.sg, { now, etaMs: now + day });
  assert.equal(r.doubt, 'eta');
  assert.ok(r.needKn > 200 && r.needKn < 260, String(r.needKn));
  // un'ETA passata non conta; vicino al porto (sotto 200 NM) l'ETA non conta
  assert.equal(L.findPort('GENOVA', DATA, AT.sg, { now, etaMs: now - day }).doubt, 'far');
  assert.equal(L.findPort('GENOVA', DATA, AT.lig, { now, etaMs: now + 60000 }).doubt, null);
  // fra omonimi l'ETA sceglie il solo raggiungibile
  // senza ETA il grande a distanza simile (360 NM contro 240), con l'ETA fra 8 h servirebbero 45 kn: il piccolo
  const two = L.decodePorts({ v: 2, c: { AA: 'AAA|Doppio|0|0', BB: 'BBB|Doppio|0|600|3' } });
  assert.equal(L.findPort('DOPPIO', two, { lat: 0, lon: 4 }, { now }).port.code, 'BBBBB');
  const e = L.findPort('DOPPIO', two, { lat: 0, lon: 4 }, { now, etaMs: now + 8 * 3600000 });
  assert.equal(e.port.code, 'AAAAA');
  assert.equal(e.rule, 'eta');
  assert.equal(L.portWords(e, null).alt, 'ci sono 2 porti con questo nome: scelto l\'unico raggiungibile entro l\'ETA dichiarata');
  // codice esplicito: mai «Forse», anche lontanissimo
  assert.equal(L.findPort('IT GOA', DATA, AT.sg, { now }).doubt, undefined);
  // testo della scheda per «Forse»
  assert.equal(L.portWords(L.findPort('RIO', DATA, AT.rio, { now }), null).port,
    'Forse Rio, Stati Uniti (USR88), a 4744 NM: potrebbe essere un altro porto con lo stesso nome.');
  assert.match(L.portWords(r, null).port, /^Forse Genova, Italia \(ITGOA\), a 5561 NM: per arrivare entro l'ETA dichiarata servirebbero \d+,\d kn; potrebbe essere un altro porto con lo stesso nome\.$/);
  assert.deepEqual(Object.values(L.portWords(r, { d: 1, why: null })).filter(Boolean).length, 1, 'niente distanza né tempo');
});

test('findPort: forme AIS (trattino fra due nomi, paese o stato in coda, ST/PT, ETA e date, emoji)', () => {
  for (const [d, at, want] of [
    ['LIVORNO-OLBIA', 'lig', 'ITOLB'], ['OLBIA - LIVORNO', 'lig', 'ITLIV'], ['NAPOLI-PALERMO', 'lig', 'ITPMO'],
    ['GENOVA - LA SPEZIA', 'lig', 'ITSPE'], ['DOVER-CALAIS', 'lig', 'FRCQF'], ['HELSINKI-TALLINN', 'lig', 'EETLL'],
    ['PORTO-VECCHIO', 'lig', 'FRPVO'], ['IT-LIV', 'lig', 'ITLIV'],
    ['ROTTERDAM NL', 'lig', 'NLRTM'], ['ROTTERDAM (NL)', 'lig', 'NLRTM'], ['ROTTERDAM, NETHERLANDS', 'lig', 'NLRTM'],
    ['GENOVA, ITALIA', 'lig', 'ITGOA'], ['GENOVA ITALY', 'lig', 'ITGOA'], ['HOUSTON TX', 'tx', 'USHOU'], ['NEW YORK, NY', 'ny', 'USNYC'],
    ['SAN JUAN PR', 'pr', 'PRSJU'], ['PORTLAND OR', 'me', 'USPDX'], ['PORTLAND ME', 'or', 'USPWM'],
    ['ST MALO', 'lig', 'FRSML'], ['ST. MALO', 'lig', 'FRSML'], ['ST.MALO', 'lig', 'FRSML'], ['ST. PETERSBURG', 'lig', 'RULED'],
    ['PT KLANG', 'sg', 'MYPKG'], ['PORT KELANG', 'sg', 'MYPKG'],
    ['ETA 12/15 GENOVA', 'lig', 'ITGOA'], ['GENOVA ETA 15/12', 'lig', 'ITGOA'], ['GENOVA 15.12 0800', 'lig', 'ITGOA'],
    ['GENOVA 15/12 08:00 LT', 'lig', 'ITGOA'], ['IT.GOA', 'lig', 'ITGOA'], ['🚢 GENOVA', 'lig', 'ITGOA'], ['GENOVA 🇮🇹', 'lig', 'ITGOA'],
  ]) assert.equal(show(L.findPort(d, DATA, AT[at])), want, d);
  assert.deepEqual(L.destParts('ETA 12/15 GENOVA').parts, ['GENOVA']);
  assert.deepEqual(L.destParts('GENOVA ETA 15/12').parts, ['GENOVA']);
  assert.deepEqual(L.destParts('🚢 GENOVA 🇮🇹').parts, ['GENOVA']);
  assert.equal(L.findPort('00000', DATA).why, 'empty');
  assert.equal(L.nameKey("St. John's"), 'ST JOHNS');
  assert.equal(L.nameKey('Saint-Malo'), 'ST MALO');
  assert.equal(L.nameKey('Pt Klang'), 'PORT KLANG');
});

test('destParts e portNameKeys', () => {
  assert.deepEqual(L.destParts('A.T.SEA'), { text: 'ATSEA', parts: ['ATSEA'], noise: true, dash: false });
  assert.deepEqual(L.destParts('ST.MALO').parts, ['ST.MALO']);
  assert.ok(L.portNameKeys("Saint-John's").includes('ST JOHNS'));
  assert.deepEqual(L.destParts('ITPIO-ITPFE'), { text: 'ITPIO-ITPFE', parts: ['ITPIO', 'ITPFE'], noise: false, dash: true });
  assert.deepEqual(L.destParts('Génova → Livorno').parts, ['GENOVA', 'LIVORNO']);
  assert.deepEqual(L.portNameKeys('Helsingfors (Helsinki)'), ['HELSINGFORS (HELSINKI)', 'HELSINGFORS', 'HELSINKI']);
  assert.ok(L.portNameKeys('Ravenna Port').includes('RAVENNA'));
  assert.deepEqual(L.portNameKeys('AB'), []);
  assert.deepEqual(L.portNameKeys(null), []);
});

test('decodePorts: file reale e file non validi (null, mai eccezioni)', () => {
  assert.ok(DATA && DATA.size > 10000 && DATA.countries.has('IT'));
  const g = DATA.byCode.get('ITGOA');
  assert.equal(g.name, 'Genova');
  assert.ok(Math.abs(g.lat - 44.4) < 0.1 && Math.abs(g.lon - 8.93) < 0.1, `${g.lat} ${g.lon}`);
  assert.equal(g.rank, null);   // Genova non è fra i porti di Natural Earth: non segnata come grande
  assert.equal(g.sub, null);
  assert.ok(Number.isInteger(DATA.byCode.get('NLRTM').rank));
  assert.equal(DATA.byCode.get('USHOU').sub, 'TX');
  assert.equal(DATA.codeAlias.get('CNNGB'), 'CNNBG');
  assert.ok(DATA.amb.get('PORTELIZABETH').length >= 1);   // chiavi senza spazi
  const ok = { v: 2, c: { IT: 'GOA|G|0|0' } };
  assert.ok(L.decodePorts(ok));
  const v2 = L.decodePorts({ v: 2, c: { US: 'HOU|Houston|0|0||TX;NYC|New York|1|1|3|NY' }, k: { USXXX: 'USHOU' }, x: { HOUSTON: [[2, 3]] },
    u: { 'NEW YORK': ['GB', 'US-NY'] }, s: { HOUSTON: ['MX', 'US-OH'] }, w: ['USHOU'] });
  assert.ok(v2);
  assert.deepEqual([v2.byCompact.get('NEWYORK'), v2.unk.get('NEWYORK'), v2.shared.get('HOUSTON'), v2.words.has('USHOU')],
    [['USNYC'], ['GB', 'US-NY'], ['MX', 'US-OH'], true]);
  for (const bad of [null, 1, {}, { v: 1, c: { IT: 'GOA|G|0|0' } }, { v: 2 }, { v: 2, c: { it: 'GOA|G|0|0' } }, { v: 2, c: { IT: 'GOA|G|0' } },
    { v: 2, c: { IT: 'goa|G|0|0' } }, { v: 2, c: { IT: 'GOA||0|0' } }, { v: 2, c: { IT: 'GOA|G|5401|0' } },
    { v: 2, c: { IT: 'GOA|G|0|10801' } }, { v: 2, c: { IT: 'GOA|G|0.5|0' } }, { v: 2, c: { IT: 'GOA|G|0|0|99' } },
    { v: 2, c: { IT: 'GOA|G|0|0|' } }, { v: 2, c: { IT: 'GOA|G|0|0||tx' } }, { v: 2, c: { IT: 'GOA|G|0|0|1|TX|X' } },
    { v: 2, c: { IT: 'GOA|G|0|0;GOA|H|1|1' } }, { ...ok, a: { GENOA: 'ITXXX' } }, { ...ok, a: { genoa: 'ITGOA' } }, { ...ok, a: 'x' },
    { ...ok, k: { ITGOA: 'ITGOA' } }, { ...ok, k: { CNNGB: 'CNXXX' } }, { ...ok, k: [] }, { ...ok, x: { GENOVA: [] } },
    { ...ok, x: { GENOVA: ['ITGOA'] } }, { ...ok, x: { genova: [[0, 0]] } }, { ...ok, x: { GENOVA: [[0.5, 0]] } },
    { ...ok, u: [] }, { ...ok, u: { GENOVA: [] } }, { ...ok, u: { GENOVA: ['it'] } }, { ...ok, u: { GENOVA: ['US-'] } },
    { ...ok, u: { genova: ['IT'] } }, { ...ok, u: { GENOVA: 'IT' } }, { ...ok, s: [] }, { ...ok, s: ['GENOVA'] }, { ...ok, s: { GENOVA: [] } },
    { ...ok, s: { genova: ['IT'] } }, { ...ok, s: { GENOVA: ['it'] } }, { ...ok, w: {} }, { ...ok, w: ['GENOVA'] }, { ...ok, w: ['itgoa'] },
    { ...ok, w: [1] }])
    assert.equal(L.decodePorts(bad), null, JSON.stringify(bad));
  // nomi ripuliti (cleanText): niente caratteri di controllo
  assert.ok(!/\u0000/.test(L.decodePorts({ v: 2, c: { IT: 'GOA|Ge\u0000nova|0|0' } }).byCode.get('ITGOA').name));
});

test('portRoute: ortodromia oltre 1.500 NM con un segno ogni 24 h; lossodromia sotto; mai un pezzo degenere', () => {
  const now = Date.UTC(2026, 11, 12, 0, 0);
  const r = L.portRoute({ lat: 0, lon: 0 }, { lat: 0, lon: 40 }, { sogKn: 12, now });
  assert.equal(r.gc, true);
  assert.equal(r.pieces.length, 1);
  assert.equal(r.marks.length, 8);
  assert.ok(Math.abs(r.marks[0].d / 1852 - 288) < 0.01 && Math.abs(r.marks[7].d / 1852 - 2304) < 0.01);
  assert.equal(r.marks[0].t, now + 86400000);
  assert.deepEqual(r.pieces[0].at(-1), [0, 40]);
  assert.deepEqual(r.end, { lat: 0, lon: 40 });
  assert.deepEqual(r.copies, []);
  const near = L.portRoute({ lat: 44, lon: 9 }, { lat: 40, lon: 20 }, { sogKn: 10 });
  assert.equal(near.gc, false);
  assert.ok(near.dPath <= near.d * L.ROUTE.rhumbMax);
  assert.ok(near.marks.every(m => Math.abs(m.b - near.marks[0].b) < 1e-9) && near.marks.every(m => m.t === null));
  assert.equal(L.portRoute({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { sogKn: 0.3 }).marks.length, 0);
  assert.equal(L.portRoute({ lat: 0, lon: 0 }, { lat: 0, lon: 170 }, { sogKn: 0.6 }).marks.length, L.ROUTE.maxMarks);
  assert.equal(L.portRoute({ lat: NaN, lon: 0 }, { lat: 0, lon: 1 }), null);
  for (const p of r.pieces.flat()) assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]));
});

test('portRoute: alle latitudini alte ortodromia anche sotto 1.500 NM; segni proporzionati alla distanza in scheda', () => {
  // 70 N, 1.000 NM verso est: la lossodromia sarebbe più lunga di oltre il 2 %
  const hi = L.portRoute({ lat: 70, lon: 0 }, { lat: 70, lon: 48 }, { sogKn: 12 });
  assert.equal(hi.gc, true);
  assert.equal(hi.dPath, hi.d);
  // 88 N da -10 a 170 E (QA): 240 NM in ortodromia, mai i 377 della lossodromia
  const pole = L.portRoute({ lat: 88, lon: -10 }, { lat: 88, lon: 170 }, { sogKn: 12 });
  assert.equal(pole.gc, true);
  assert.ok(Math.abs(pole.d / 1852 - 240) < 1, String(pole.d / 1852));
  // sotto 1.500 NM con lossodromia più lunga (≤ 2 %): l'ultimo segno cade entro l'ora d'arrivo calcolata su d
  const lo = L.portRoute({ lat: 50, lon: -5 }, { lat: 58, lon: 10 }, { sogKn: 3 });
  assert.equal(lo.gc, false);
  const arrival = lo.d / (3 * 0.514444) / 86400;
  assert.ok(lo.marks.length === Math.floor(arrival) && lo.marks.at(-1).k < arrival);
  assert.ok(lo.marks.at(-1).d < lo.dPath);
});

test('portRoute: antimeridiano con longitudini srotolate rispetto alla nave (QA: Tokyo → Long Beach a 10, 16, 20 kn)', () => {
  const am = L.portRoute({ lat: -40, lon: 170 }, { lat: -40, lon: -170 }, { sogKn: 10 });
  assert.equal(am.pieces.length, 1);
  assert.deepEqual(am.pieces[0].at(-1).map(x => Math.round(x)), [-40, 190]);
  assert.deepEqual(am.end, { lat: -40, lon: 190 });
  assert.deepEqual(am.copies, [-360]);
  const tokyo = { lat: 35.6, lon: 139.8 }, lb = { lat: 33.75, lon: -118.2 };
  for (const kn of [10, 16, 20]) {
    const r = L.portRoute(tokyo, lb, { sogKn: kn, now: 0 });
    assert.equal(r.pieces.length, 1, `${kn} kn`);
    const pts = r.pieces[0];
    for (let i = 1; i < pts.length; i++) assert.ok(Math.abs(pts[i][1] - pts[i - 1][1]) < 5, `${kn} kn: salto a ${i}`);
    assert.ok(Math.abs(r.end.lon - (360 - 118.2)) < 1e-6);
    assert.ok(r.marks.length >= 9, String(r.marks.length));
    // segni sulla linea srotolata: longitudine fra quella della nave e quella del porto, mai riportata in ±180
    for (const m of r.marks) assert.ok(m.lon >= 139.8 && m.lon <= 241.8, `${kn} kn: ${m.lon}`);
    assert.deepEqual(r.copies, [-360]);
  }
  // segno a 179,99°: i due estremi del trattino si srotolano rispetto al segno (la pagina fa così, routeMarks)
  const m = { lat: 40, lon: 179.99, b: 0 };
  const a = L.rhumbDestination(m.lat, m.lon, m.b - 90, 5000), b = L.rhumbDestination(m.lat, m.lon, m.b + 90, 5000);
  assert.ok(Math.abs(a.lon - b.lon) > 359, 'senza srotolare: un trattino largo quanto il mondo');
  const ends = [a, b].map(p => L.unwrapLon(p.lon, m.lon));
  assert.ok(Math.abs(ends[0] - ends[1]) < 0.2, JSON.stringify(ends));
  // da ovest verso est: copia a +360
  assert.deepEqual(L.portRoute({ lat: 21.3, lon: -157.9 }, { lat: 35.6, lon: 139.8 }, { sogKn: 12 }).copies, [360]);
});

test('portRoute: punti antipodali → nessuna linea; quasi antipodali (passaggio vicino al polo) → pezzi senza salti', () => {
  const anti = L.portRoute({ lat: 10, lon: 20 }, { lat: -10, lon: -160 }, { sogKn: 12, now: 0 });
  assert.equal(anti.antipodal, true);
  assert.deepEqual([anti.pieces, anti.marks], [[], []]);
  assert.ok(anti.d > 10000 * 1852);
  const pole = L.portRoute({ lat: 80, lon: 0 }, { lat: 80, lon: 179.9 }, { sogKn: 12, now: 0 });
  for (const piece of pole.pieces) for (let i = 1; i < piece.length; i++) assert.ok(Math.abs(piece[i][1] - piece[i - 1][1]) <= 90);
  for (const m of pole.marks) assert.ok(Number.isFinite(m.lat) && Number.isFinite(m.lon));
});

test('portEstimate, durationWords, arrivalWords, dayLabel e portWords con i testi della scheda', () => {
  const now = Date.UTC(2026, 11, 11, 12, 0);
  const spe = DATA.byCode.get('ITSPE');
  const ship = { lat: 43.9, lon: 9.0, sog: 5.1, navStat: 0 };
  const est = L.portEstimate(ship, spe, now);
  assert.equal(est.why, null);
  const w = L.portWords(L.findPort('IT SPE', DATA), est, { sog: 5.1 });
  assert.match(w.port, /^La Spezia, Italia \(ITSPE\)$/);
  assert.match(w.dist, /^\d+ NM in linea d'aria$/);
  assert.match(w.time, /^Circa \d+ h( \d+ min)? alla velocità attuale \(5,1 kn\): arrivo verso 1[12] dic, \d\d:\d0 UTC$/);
  assert.equal(w.note, 'Stima in linea d\'aria, non la rotta reale.');
  assert.equal(L.portWords(L.findPort('IT SPE', DATA), est, { sog: 5.1, etaMs: est.at + 2 * 3600000 }).time.endsWith('· ETA dichiarata 2 h dopo'), true);
  assert.equal(L.portWords(L.findPort('IT SPE', DATA), est, { sog: 5.1, etaMs: est.at - 3 * 3600000 }).time.endsWith('· ETA dichiarata 3 h prima'), true);
  assert.equal(L.portWords(L.findPort('IT SPE', DATA), est, { sog: 5.1, etaMs: est.at + 600000 }).time.endsWith('· ETA dichiarata simile'), true);
  const at = (p, why) => assert.equal(L.portEstimate({ ...ship, ...p }, spe, now).why, why, JSON.stringify(p));
  at({ lat: spe.lat, lon: spe.lon }, 'near');
  at({ sog: 0, navStat: 5 }, 'still');
  at({ sog: 102.3 }, 'nospeed');
  at({ stale: true }, 'stale');
  assert.equal(L.portEstimate({ lat: 0, lon: 0, sog: 1 }, { lat: 0, lon: 179 }, now).why, 'far');
  const words = why => L.portWords({ port: spe, alts: 0 }, { d: 80000, why }, { sog: 5 }).time;
  // la nota «Stima in linea d'aria» solo quando c'è una stima
  for (const why of ['still', 'nospeed', 'stale']) assert.equal(L.portWords({ port: spe, alts: 0 }, { d: 80000, why }, { sog: 5 }).note, '', why);
  assert.equal(L.portWords({ port: spe, alts: 0 }, { d: 80000, why: 'far' }, { sog: 5 }).note, 'Stima in linea d\'aria, non la rotta reale.');
  assert.equal(words('still'), 'Nave ferma: tempo non stimato.');
  assert.equal(words('nospeed'), 'Velocità non nota: tempo non stimato.');
  assert.equal(words('stale'), 'Posizione non recente: tempo non stimato.');
  assert.equal(words('far'), 'Oltre 60 giorni alla velocità attuale.');
  assert.equal(L.portWords({ port: spe, alts: 0 }, { d: 500, why: 'near' }).dist, 'Meno di 1 NM: in porto o quasi.');
  assert.equal(L.portWords({ port: null, why: 'unknown' }, null).port, 'Non trovato nell\'elenco dei porti UN/LOCODE con posizione.');
  assert.equal(L.portWords({ port: null, why: 'noise' }, null).port, '');
  assert.deepEqual(L.portWords(null, null), { port: '', alt: '', dist: '', time: '', note: '', mapNote: '' });
  assert.equal(L.portWords({ port: spe, alts: 2, rule: 'major' }, null).alt, 'ci sono 3 porti con questo nome: scelto quello segnato come porto principale (Natural Earth)');
  assert.equal(L.portWords({ port: spe, alts: 2, rule: 'nearest' }, null).alt, 'ci sono 3 porti con questo nome: scelto il più vicino alla nave');
  const marks = [{ t: Date.UTC(2026, 11, 13, 1) }, { t: Date.UTC(2026, 11, 25, 1) }];
  assert.equal(L.portWords({ port: spe, alts: 0 }, est, { sog: 5.1, marks }).mapNote,
    'Sulla mappa: linea indicativa con un segno ogni 24 h (date UTC: 13 dic … 25 dic).');
  // unità scelte in legenda (fmt del lotto B)
  const fmt = { dist: m => `${Math.round(m / 1000)} km`, speed: v => `${v} kn` };
  assert.match(L.portWords({ port: spe, alts: 0 }, est, { fmt, sog: 5.1 }).dist, /^\d+ km in linea d'aria$/);
  assert.equal(L.portWords({ port: spe, alts: 0 }, { d: 10, why: 'near' }, { fmt: { dist: () => '1,9 km', speed: String } }).dist,
    'Meno di 1,9 km: in porto o quasi.');
  // durate
  const MIN = 60000, H = 60 * MIN, D = 24 * H;
  assert.equal(L.durationWords(MIN), '5 min');
  assert.equal(L.durationWords(42 * MIN), '40 min');
  assert.equal(L.durationWords(58 * MIN), '1 h');
  assert.equal(L.durationWords(8 * H + 25 * MIN), '8 h 25 min');
  assert.equal(L.durationWords(47 * H + 50 * MIN), '47 h 50 min');
  assert.equal(L.durationWords(4 * D + 6 * H), '4 g 6 h');
  assert.equal(L.durationWords(5 * D), '5 g');
  assert.equal(L.durationWords(13 * D + 2 * H), '13 giorni');
  assert.equal(L.durationWords(61 * D), 'oltre 60 giorni');
  for (const x of [NaN, -1, null]) assert.equal(L.durationWords(x), null);
  assert.equal(L.arrivalWords(Date.UTC(2026, 11, 12, 6, 16)), '12 dic, 06:20 UTC');
  assert.equal(L.arrivalWords(Date.UTC(2026, 11, 31, 23, 58)), '1 gen, 00:00 UTC');
  assert.equal(L.dayLabel(Date.UTC(2026, 11, 13, 23, 0)), '13 dic');
  assert.equal(L.dayLabel(NaN), '');
});

test('thinMarks: segni a meno di 64 px dal precedente scritto o da nave e porto senza data', () => {
  const px = [[0, 0], [30, 0], [70, 0], [100, 0], [140, 0], [400, 0]];
  assert.deepEqual(L.thinMarks(px, 64), [0, 2, 4, 5]);
  assert.deepEqual(L.thinMarks(px, 64, [[0, 0], [420, 0]]), [2, 4]);
  assert.deepEqual(L.thinMarks([[NaN, 0], null, [5, 5]]), [2]);
  assert.deepEqual(L.thinMarks(null), []);
});

test('flagEmoji: due lettere maiuscole → bandiera, altro → vuoto', () => {
  assert.equal(L.flagEmoji('IT'), '\u{1F1EE}\u{1F1F9}');
  for (const x of ['it', 'ITA', '', null, '1A']) assert.equal(L.flagEmoji(x), '');
});

test('colore della linea #ff8ad8: almeno 3:1 sul fondo scuro e sulla mappa invertita (WCAG 1.4.11)', () => {
  assert.equal(L.ROUTE.color, '#ff8ad8');
  for (const [name, bg] of Object.entries({ 'senza tile': rgb('#0b1118'), terra: tileFilter(rgb('#f2efe9')),
    mare: tileFilter(rgb('#aad3df')), bosco: tileFilter(rgb('#add19e')), residenziale: tileFilter(rgb('#e0dfdf')) })) {
    const r = ratio(rgb(L.ROUTE.color), bg);
    assert.ok(r >= 3, `${name}: ${r.toFixed(2)}:1`);
  }
});

test('findPort su 2.000 destinazioni in poco tempo (una per scheda: il costo conta solo nei test)', () => {
  const dests = [...DATA.byCode.values()].slice(0, 1000).flatMap(p => [p.code, p.name]);
  const t0 = performance.now();
  for (const d of dests) L.findPort(d, DATA, GENOVA);
  const ms = performance.now() - t0;
  assert.ok(ms < 500, `${ms.toFixed(0)} ms`);
});
