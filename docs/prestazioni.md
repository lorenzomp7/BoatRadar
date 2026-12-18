# Prestazioni di server.js

Misure di memoria e tempi da ripetere prima e dopo i punti 21 (aggiornamenti incrementali),
22 e 4 del Piano, sempre con gli stessi dati. Integrazione GitHub n. 2 del Piano: flameox.

## Carico di lavoro

`tools/carico.js` carica `server.js` nello stesso processo, gli fa arrivare N navi sintetiche da
un finto aisstream locale (seme fisso: stesse navi a ogni misura; 30% addensate in sei porti, il
resto sparso sui mari), poi misura:

- memoria dopo la ricezione (heap e RSS; MB ogni 1000 navi come differenza di heap);
- `/api/locations` a zoom mondo (`bbox=-180,-90,180,90`, come la pagina a zoom basso) e a zoom
  porto (Rotterdam): navi restituite, KB gzip e non compressi, mediana e p95 di N richieste.

```
node --expose-gc tools/carico.js --navi 30000 --richieste 50
node --expose-gc tools/carico.js --navi 30000 --richieste 50 --registra "dopo punto 21"
```

`--registra` aggiunge una riga alla tabella qui sotto; `--json file` salva tutto. `--filtro "types=tanker"`
(punto 9) misura e stampa anche la vista mondo con quei filtri (nel JSON `mondoFiltrata`, non nella riga
della tabella, che resta sulle viste senza filtro). `--snapshot` (punto 22) avvia `server.js` con `SNAPSHOT_FILE` in una
cartella temporanea e, dopo le viste, misura un salvataggio dei dati statici e il ripristino dello stesso file come
all'avvio (`restoreBuffer` e `mergeBatched` di `snapshot.js`): ms, blocco massimo del ciclo degli eventi
(`monitorEventLoopDelay`, risoluzione 10 ms) e KB gzip; solo stampato e nel JSON (`snapshot`). Client e server
condividono lo stesso processo: i tempi servono per confrontare due versioni sulla stessa macchina,
non come tempi assoluti visti dal browser. `--formato 2` (lotto C, punto 21) chiede le viste nel formato compatto
(`fmt=2`) invece del GeoJSON: stesse colonne della tabella, «KB gzip (raw)» sul corpo compatto. `--delta` (fase C2) dopo
le viste sposta il 5 % delle navi (`--spostate P` per un'altra percentuale) e misura le richieste `since=` di porto, porto
stretto (zoom 14 circa), Europa e mondo, con le «tolte inutili» (solo stampato e nel JSON, `delta`; tabella «Aggiornamenti
incrementali» qui sotto).

## Profili con flameox

[flameox](https://github.com/morluto/flameox) (MIT, v0.2.9; richiede `uv` e Python ≥ 3.12) avvia
il carico con `--cpu-prof` / `--heap-prof` e restituisce le funzioni più costose con i limiti
della misura:

```
uvx --from flameox==0.2.9 flameox capture --provider node-cpu-profile --operation rank_cpu_hotspots \
  --cwd "$PWD" -- node --expose-gc tools/carico.js --navi 30000 --richieste 50
uvx --from flameox==0.2.9 flameox capture --provider node-heap-profile --operation rank_allocation_hotspots \
  --cwd "$PWD" -- node --expose-gc tools/carico.js --navi 30000 --richieste 50
```

Per usarlo da Claude Code come server MCP: `npx flameox@latest setup` (chiede quali client
configurare; non modifica la repo). I numeri di riga di V8 partono da 0: riga 160 = riga 161
dell'editor.

## Sul server in cloud

Il carico sintetico non sostituisce la misura reale. Con il flusso mondiale vero confronta la
memoria del processo con il limite del contenitore: su Render dal grafico Metrics del servizio;
sulla VM Oracle (branch `claude/github-pages-oracle`, limite 1 GB in `deploy/compose.yml`) con
`docker stats boatradar`. Annota qui sotto il numero di navi di `/api/status` nello stesso momento.

## Risultati

Prima misura (sessione cloud di Claude Code, 23/11/2026 UTC, 30.000 navi):

- CPU (`rank_cpu_hotspots`, 2470 campioni): la compressione gzip delle risposte
  (`zlib.gzipSync` in `json()`) è il 40% del tempo; `json()` in tutto il 59% (gzip più
  `JSON.stringify`); `locations()` il 15%; la ricezione dei messaggi AIS il 5%.
  → Il punto 21 (risposte incrementali e più leggere) e una cache della risposta compressa sono
  le leve più forti; il campionamento (punto 4) pesa poco.
- Memoria (`rank_allocation_hotspots`): l'82% delle allocazioni campionate nasce dalla ricezione
  dei messaggi (`handle()` e il parsing JSON di ogni messaggio); circa 0,5 MB ogni 1000 navi di
  heap, quindi lo stato delle navi non è il problema per il limite di 1 GB: lo diventa lo storico
  del punto 20, da dimensionare con queste misure.

Punto 84 (26/11/2026, cache di `/api/locations`): la risposta, anche compressa, si riusa per
`LOCATIONS_CACHE_MS` (default 3000 ms) o finché i dati non cambiano (al massimo 60 s); il bbox è
arrotondato verso l'esterno a un passo proporzionale alla vista (potenza di 2 ≥ 1/8 del lato maggiore,
fra 1/64° e 0,25°); `LOCATIONS_CACHE_SIZE` (default 50, 0 = spenta) viste tenute e
`LOCATIONS_CACHE_BYTES` (default 32 MB) byte al massimo; `hits`, `misses`, `compressions`, `size` e
`bytes` in `locationsCache` di `/api/status`, intestazione `X-Cache: hit|miss`. Variabili in `deploy/README.md`.

- Correzioni da revisione e QA (26/11/2026): una voce chiesta con gzip tiene solo la risposta
  compressa (vista mondo con 30.000 navi: circa 0,23 MB invece di 1,7 MB con il JSON), i client senza
  gzip la ricevono decompressa al volo; le voci non più riusabili si tolgono ogni minuto; la chiave
  contiene solo bbox arrotondato e `limit` effettivo. Riga «dopo correzioni»: stesso caso migliore di
  prima (1,1 ms mondo, 0,5 ms porto). Con `LOCATIONS_CACHE_SIZE=0`, nella stessa sessione: mondo
  35,9 / 50,6 ms, porto 10,3 / 13,8 ms (mediana / p95), come la riga con la cache spenta qui sotto.
  La vista porto di `tools/carico.js` (Rotterdam, 1,1°) ha ancora passo 0,25°: 1427 navi come prima.

- La riga «dopo punto 84» è il **caso migliore**: `tools/carico.js` chiede sempre la stessa vista
  senza messaggi AIS nel frattempo, quindi tutte le richieste tranne la prima sono servite dalla cache.
  Con il flusso vero i dati cambiano di continuo e conta la regola dei 3 s: più utenti sulla stessa
  zona (o la stessa pagina che si aggiorna) entro 3 s condividono una risposta già compressa.
- Con la cache spenta (o a ogni miss) la risposta costa un po' di più di prima (mondo circa
  33-35 ms invece di 27-29 ms in tre ripetizioni; porto 9-11 invece di 7-8 ms): il gzip ora è
  asincrono e passa dal thread pool di libuv. In cambio non blocca più il ciclo degli eventi, quindi
  la ricezione AIS e le altre richieste vanno avanti durante la compressione (questo il carico
  sequenziale non lo misura). Un `chunkSize` più grande per `zlib.gzip` non cambia i tempi.

Punto 5 (26/11/2026, `heading` e `rot` nelle properties di `/api/locations`): con le navi di
`tools/carico.js` (tutte con TrueHeading, nessuna con RateOfTurn, quindi `"rot":null`) la vista mondo
passa da 227,2 a 247,6 KB gzip (+9%; 1459,5 → 1603,7 KB non compressi) e la vista porto da 53,1 a
58 KB. Tempi a cache spenta (`LOCATIONS_CACHE_SIZE=0`, non registrati in tabella), stessa sessione:
mondo 36 / 44,4 ms prima e 36 / 46,7 ms dopo, porto 9,8 / 15,3 e 10 / 14,1 ms (mediana / p95).

Correzioni dei punti 43, 5, 3 (26/11/2026): `heading` e `rot` si omettono quando sono null. Con le navi di
`tools/carico.js` (nessuna con RateOfTurn) la vista mondo passa da 1603,7 a 1539,5 KB non compressi (−4%) e da
248,2 a 245,5 KB gzip; la vista porto da 381,3 a 366 KB (58,1 → 57,5 KB gzip). `include=` non passa più dalla
cache: la misura non lo usa. A cache spenta (non registrate), stessa sessione: prima (a298b83) mondo 39,2 / 47,1 ms
e porto 11,3 / 18,9 ms; dopo mondo 41,1 / 54 ms (un'altra prova 42,8 / 54,1) e porto 10,3 / 12,3 ms (mediana / p95):
differenze nel rumore della misura.

Punto 4 (26/11/2026, campione per importanza in `sample.js` invece di `mmsi % k`): la vista mondo
restituisce esattamente `limit` navi (6000 invece di 5979; 255 KB gzip invece di 248). A cache spenta
(`LOCATIONS_CACHE_SIZE=0`), nella stessa sessione, la mediana della vista mondo è passata da 38-42 ms
a 43-45 ms (tra +1 e +5 ms: la misura varia di ±4 ms tra un'esecuzione e l'altra), sotto la soglia di +10 ms;
p95 circa +5-10 ms; vista porto invariata (meno di `limit` navi: nessun campione). La prima versione (oggetti per nave e
`sort` con confronto) costava circa +17 ms. Le due ottimizzazioni: (1) ordinamento numerico nativo di un
`Float64Array` (chiave MMSI · 2^22 + indice), poi un counting sort stabile per punteggio arrotondato a 1/1024 (per
lunghezze intere l'ordine è identico); (2) la parte statica del punteggio (lunghezza e tipo) è calcolata in
`handle()` e tenuta nella posizione (`staticScore`), così una richiesta non rilegge `vessels`. Memoria: 0,55 MB
ogni 1000 navi invece di 0,51 (`classA` e `staticScore` in ogni posizione, circa 1 MB con 30.000 navi).

- Correzioni da revisione e QA del punto 4 (26/11/2026): l'ottimizzazione (1) è tolta per semplicità
  (decisione del coordinatore): ora un solo ordinamento di un `Uint32Array` di indici con comparatore
  (punteggio decrescente in unità di 1e-9, poi MMSI crescente; punteggi e MMSI in `Float64Array`), senza
  chiave impaccata né counting sort né ramo di riserva. La lunghezza è arrotondata al metro in
  `staticImportance`. Costo misurato in questa sessione con 30.000 navi: `sampleByImportance` da solo
  (limit 6000) 10,5-11,5 ms invece di 4,7-5,1 ms; l'ordinamento con comparatore da solo 8-11 ms (nessuna
  variante del comparatore è più veloce oltre il rumore). Vista mondo a cache spenta, mediana, cinque
  coppie alternate nella stessa sessione: prima del punto 4 (a298b83) 39 / 41 / 36,5 / 42 / 44,5 ms (media
  40,6), dopo le correzioni 51,3 / 45 / 45,7 / 53,1 / 51,1 ms (media 49,2): **+8,6 ms in media**, sotto la
  soglia di +10 ms, ma in 2 coppie su 5 la differenza è stata di +11 / +12 ms. Rispetto al punto 4 prima delle
  correzioni (251436c, due coppie) circa +5 ms. La riga registrata qui sotto con la cache spenta (53,7 ms)
  va confrontata con queste coppie, non con la riga «prima punto 4» di un'altra sessione. Vista porto e
  caso con cache invariati.
- Punto 9 (a), filtri in `/api/locations` (26/11/2026): senza filtro il ciclo di `locations()` fa solo un
  `Math.min` e un controllo in più. Righe «prima/dopo punto 9a» qui sotto (caso con cache) nel rumore. A cache
  spenta, vista mondo, mediana, quattro coppie alternate nella stessa sessione (prima = 7bf0eba): prima 47,3 /
  48,2 / 52,5 / 56,2 ms (media 51,1), dopo 58,7 / 55,2 / 50,5 / 53,2 ms (media 54,4), differenze di segno
  diverso: rumore. Vista mondo filtrata (`--filtro "types=tanker"`, 6000 petroliere su 30.000 navi, tutte
  restituite perché il filtro viene prima del campione): 0,8 / 1,5 ms con la cache, 43,9-44,5 ms di mediana a
  cache spenta, un po' meno della vista senza filtro (campione su 6000 navi invece che su 30.000).

- Punto 12, ricerca ordinata (26/11/2026): `/api/search` ora dà un punteggio a TUTTE le navi con posizione
  (`searchScore`: nome, MMSI, IMO, nominativo) e ordina le corrispondenze (`compareSearch`) prima di tenerne 25; prima si
  fermava alle prime 25 trovate. Misura con `tools/carico.js --navi 30000 --richieste 50 --cerca "<testo>"` (nomi
  sintetici «NAVE n»), mediana / p95, prima (1bb8261) e dopo nella stessa sessione:
  «NAVE» (30.000 corrispondenze) 0,9 / 1,1 → 30,6 / 49,4 ms; «NAVE 1» (11.111) 0,8 / 1,1 → 25,5 / 31,7 ms;
  «NAVE 29999» (1) 6,7 / 11,1 → 22,7 / 41,1 ms; «XYZ» (nessuna) 6,9 / 10,9 → 14,9 / 29,8 ms. In Node puro, senza
  HTTP: punteggio delle 30.000 navi 11-16 ms (circa 5 ms per `norm` di nome e nominativo), ordinamento di 30.000
  corrispondenze 2-5 ms. Il costo è uno per ricerca, non per tasto (la pagina aspetta 250 ms dopo l'ultimo tasto e
  annulla la richiesta precedente), quindi accettabile; se servisse, la leva è tenere in memoria nome e nominativo già
  normalizzati in `vessels`.
- Punto 12, correzioni da revisione (26/11/2026): la ricerca gira sul ciclo degli eventi del server, quindi per tutta
  la sua durata ogni altra richiesta (`/api/locations` delle altre schede, `/api/status`) e i messaggi di aisstream
  aspettano: il costo va tenuto basso anche se è uno per ricerca. Ora nomi e nominativi sono ripuliti all'arrivo
  (`clean`: spazi interni compattati, riempimento tolto) e quelli che `norm` cambierebbe (accenti, minuscole, `- . /`)
  sono salvati normalizzati in `searchNames`; `scoreFields` fa un solo `indexOf` sul nome per le navi che non
  corrispondono, converte MMSI e IMO in stringa solo per le query di cifre; `insertTop` tiene le prime 25 senza ordinare
  tutte le corrispondenze (con le 25 già piene basta un confronto). Stesso ordine di prima (test di equivalenza su dati
  casuali in `test/ricerca-logica.test.js` e `test/ricerca.test.js`). `tools/carico.js --navi 30000 --richieste 50
  --cerca "<testo>"`, mediana / p95, prima (2b2f80a) e dopo alternati nella stessa sessione, due giri:
  «NAVE» 17,8 / 31,7 e 23,2 / 32,8 → 6,1 / 8,1 e 5,9 / 7,8 ms; «NAVE 1» 18,5 / 31,8 e 28,4 / 40,4 → 6,2 / 8,0 e
  5,3 / 8,6 ms; «NAVE 29999» 16,7 / 25,5 e 21,0 / 33,4 → 4,1 / 9,1 e 3,9 / 7,5 ms; «XYZ» 19,1 / 24,0 e 16,7 / 23,1 →
  4,5 / 6,0 e 4,6 / 5,8 ms. Circa 4 volte meno; resta più della ricerca prima del punto 12 (0,8-6,9 ms), che si
  fermava alle prime 25 trovate. I nomi sintetici «NAVE n» non finiscono in `searchNames` (vuota, ma letta comunque per
  ogni nave): con nomi veri con accenti, trattini o punti cambia solo quante voci contiene. Righe «prima/dopo correzioni punto 12»
  qui sotto (viste senza ricerca, stessa sessione): memoria e tempi pari; i MB/1000 navi più alti delle righe
  precedenti valgono per entrambe e vengono dalla macchina di quella sessione, non dalla modifica.

- Punto 22, dati statici dopo un riavvio (27/11/2026): senza `SNAPSHOT_FILE` (come in queste righe e su Render) il
  server lavora come prima; le righe «prima/dopo punto 22» qui sotto sono pari (caso con cache). Con `SNAPSHOT_FILE` si
  aggiungono solo il ripristino all'avvio e un salvataggio ogni 10 min. Soglie con 30.000 navi: blocco del ciclo degli
  eventi < 50 ms, salvataggio < 2 s, ripristino < 1 s. `node --expose-gc tools/carico.js --navi 30000 --richieste 5
  --snapshot`, sei esecuzioni nella stessa sessione: file di 312-313 KB gzip (navi sintetiche con nomi simili: con nomi
  veri il file è più grande); salvataggio 138-351 ms (mediana circa 140), blocco massimo 3-44 ms (mediana circa 8);
  ripristino 134-248 ms (mediana circa 200), blocco massimo 8-28 ms. Con 50.000 navi: 522 KB, salvataggio 252 ms (blocco
  10 ms), ripristino 319 ms (blocco 40 ms). La prima versione del ripristino (`JSON.parse` del file intero, poi
  `restore` e `merge` in un colpo) bloccava il ciclo per 99 ms con 30.000 navi (parse 34-54 ms, convalida 31-139 ms,
  unione 28-48 ms): ora `serialize` scrive un blocco di 1000 navi per riga e `restoreBuffer` e `mergeBatched` lavorano
  una riga alla volta con un `setImmediate` fra l'una e l'altra; il salvataggio era già a blocchi (gzip nel thread
  pool). In una misura senza `gc()` prima del ripristino il blocco è arrivato a 91 ms (raccolta dei rifiuti delle viste
  misurate prima): `measureBlocking` ora chiama `gc()` con `--expose-gc`. I picchi sopra 20 ms che restano variano molto
  fra esecuzioni uguali (probabilmente raccolte dei rifiuti; non verificato con un profilo).
  Dopo le correzioni della revisione (tetti del ripristino, righe cercate con `indexOf` su un Buffer invece di
  `split`, `fsync` del `.tmp`; riga «dopo correzioni revisione punto 22»), stessa sessione: 30.000 navi, 311-317 KB,
  salvataggio 87-145 ms (blocco 1-7 ms), ripristino 170-227 ms (blocco 3-10 ms); 50.000 navi, 529 KB, salvataggio
  154-172 ms (blocco 2 ms), ripristino 305-340 ms (blocco 14-17 ms). Entro le soglie; il `fsync` non si vede nei tempi
  (disco della sessione cloud). Navi sintetiche con tutti i campi lunghi: 50.000 navi = 12,1 MB decompressi (243 byte
  per nave), da cui il tetto di 64 MB del decompresso e di 250.000 navi di `snapshot.js`.
- Punto 46, filtro `hazard=1` (27/11/2026): `tools/carico.js` ha ora i tipi 71 e 84 al posto di un 70 e di un 80
  (stesse categorie della legenda e stesso punteggio del campione: le righe senza filtro restano in linea, vedi «prima
  punto 46»), così 6000 navi su 30.000 hanno un carico pericoloso. `passesFilter` controlla `hazardCategory` solo con il
  filtro attivo: senza filtro nessun costo in più («dopo punto 46»: 1,3 / 1,8 ms mondo, 0,8 / 1,0 ms porto, rumore).
  Vista mondo `--filtro "hazard=1"`: 6000 navi su 6000, 248 KB gzip, 0,9 / 1,7 ms con la cache; a cache spenta
  (`LOCATIONS_CACHE_SIZE=0`, stessa sessione) 54,0 / 97,8 ms contro 51,4 / 65,2 ms di `types=tanker` e 60,6 / 73,2 ms
  della vista senza filtro.

| Data | Versione | Navi | MB/1000 navi | RSS MB | Mondo: navi | Mondo: KB gzip (raw) | Mondo: ms mediana / p95 | Porto: navi | Porto: KB gzip (raw) | Porto: ms mediana / p95 | Node |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-11-23 | riferimento (prima dei punti 4, 21, 22) · cloud Claude | 30000 | 0.5 | 168.2 | 5979 | 227.1 (1459.5) | 31.5 / 38.6 | 1427 | 53.1 (346.9) | 8.3 / 9.8 | v22.23.5 |
| 2026-11-26 | prima punto 1 (scarto posizioni) | 30000 | 0.5 | 165.5 | 5979 | 227.2 (1459.5) | 39.1 / 43.7 | 1427 | 53.1 (346.9) | 8.3 / 13.9 | v22.23.5 |
| 2026-11-26 | dopo punto 1 (scarto posizioni) | 30000 | 0.5 | 166.7 | 5979 | 227.3 (1459.5) | 37 / 46.1 | 1427 | 53.1 (346.9) | 8.3 / 13.1 | v22.23.5 |
| 2026-11-26 | prima punto 84 (cache /api/locations), con punti 1, 7, 11 | 30000 | 0.5 | 169 | 5979 | 227.1 (1459.5) | 28.8 / 33.6 | 1427 | 53 (346.9) | 8.4 / 11.8 | v22.23.5 |
| 2026-11-26 | dopo punto 84 (cache /api/locations, caso migliore: vista ripetuta senza messaggi) | 30000 | 0.5 | 168.9 | 5979 | 227.8 (1459.5) | 0.9 / 1.5 | 1427 | 53.3 (346.9) | 0.5 / 0.8 | v22.23.5 |
| 2026-11-26 | dopo punto 84 con LOCATIONS_CACHE_SIZE=0 (cache spenta, gzip asincrono) | 30000 | 0.5 | 167.7 | 5979 | 227.3 (1459.5) | 34.5 / 40.6 | 1427 | 53.1 (346.9) | 11.5 / 16.2 | v22.23.5 |
| 2026-11-26 | dopo correzioni revisione/QA punti 7, 11, 84 (caso migliore: vista ripetuta) | 30000 | 0.5 | 167.5 | 5979 | 227.5 (1459.5) | 1.1 / 1.8 | 1427 | 53.2 (346.9) | 0.5 / 0.8 | v22.23.5 |
| 2026-11-26 | prima punto 5 (prua vera), con punto 43 | 30000 | 0.5 | 168.9 | 5979 | 227.2 (1459.5) | 1 / 1.9 | 1427 | 53.1 (346.9) | 0.7 / 0.9 | v22.23.5 |
| 2026-11-26 | dopo punto 5 (heading e rot in /api/locations) | 30000 | 0.51 | 168.3 | 5979 | 247.6 (1603.7) | 0.9 / 5.5 | 1427 | 58 (381.3) | 0.6 / 2.8 | v22.23.5 |
| 2026-11-26 | dopo punto 3 (include=, senza include nella misura) | 30000 | 0.51 | 169.9 | 5979 | 248.2 (1603.7) | 1 / 4.3 | 1427 | 58.1 (381.3) | 0.6 / 2.4 | v22.23.5 |
| 2026-11-26 | dopo correzioni 43/5/3 (include fuori dalla cache, heading/rot omessi se null) | 30000 | 0.51 | 170.1 | 5979 | 245.5 (1539.5) | 0.8 / 1.5 | 1427 | 57.5 (366) | 0.5 / 3.9 | v22.23.5 |
| 2026-11-26 | prima punto 4 (campione per importanza), con punti 43, 5, 3 | 30000 | 0.51 | 169.3 | 5979 | 248.2 (1603.7) | 1.2 / 2.1 | 1427 | 58.2 (381.3) | 0.6 / 0.9 | v22.23.5 |
| 2026-11-26 | prima punto 4 con LOCATIONS_CACHE_SIZE=0 (cache spenta) | 30000 | 0.51 | 168.7 | 5979 | 247.9 (1603.7) | 40.8 / 56.2 | 1427 | 58.1 (381.3) | 13.1 / 16.1 | v22.23.5 |
| 2026-11-26 | dopo punto 4 (campione per importanza; caso migliore: vista ripetuta) | 30000 | 0.55 | 169.4 | 6000 | 255 (1614.9) | 1.3 / 2.3 | 1427 | 58.1 (381.3) | 0.6 / 1 | v22.23.5 |
| 2026-11-26 | dopo punto 4 con LOCATIONS_CACHE_SIZE=0 (cache spenta) | 30000 | 0.55 | 171.1 | 6000 | 255.7 (1614.9) | 43.1 / 58.1 | 1427 | 58.3 (381.3) | 11 / 14.4 | v22.23.5 |
| 2026-11-26 | dopo correzioni punto 4 (ordinamento semplice) | 30000 | 0.55 | 169.7 | 6000 | 255.3 (1614.9) | 1 / 4.1 | 1427 | 58.2 (381.3) | 0.9 / 1.2 | v22.23.5 |
| 2026-11-26 | dopo correzioni punto 4 (ordinamento semplice) con LOCATIONS_CACHE_SIZE=0 (cache spenta) | 30000 | 0.55 | 171.4 | 6000 | 255.4 (1614.9) | 53.7 / 66.1 | 1427 | 58.2 (381.3) | 13.9 / 36 | v22.23.5 |
| 2026-11-26 | prima punto 8 | 30000 | 0.55 | 170 | 6000 | 254.3 (1550.5) | 1.3 / 2.5 | 1427 | 57.6 (366) | 0.7 / 1 | v22.23.5 |
| 2026-11-26 | prima punto 8 con LOCATIONS_CACHE_SIZE=0 (cache spenta) | 30000 | 0.55 | 169.6 | 6000 | 254.6 (1550.5) | 52.3 / 66.2 | 1427 | 57.8 (366) | 12.6 / 16.6 | v22.23.5 |
| 2026-11-26 | dopo punto 8 | 30000 | 0.54 | 171.4 | 6000 | 253.7 (1550.5) | 1.1 / 1.9 | 1427 | 57.5 (366) | 0.6 / 1.4 | v22.23.5 |
| 2026-11-26 | dopo punto 8 con LOCATIONS_CACHE_SIZE=0 (cache spenta) | 30000 | 0.55 | 171.6 | 6000 | 254.5 (1550.5) | 49.1 / 63.6 | 1427 | 57.7 (366) | 10.3 / 12.8 | v22.23.5 |
| 2026-11-26 | dopo correzioni punti 8 e 62 (penalità d'età fino a -8) | 30000 | 0.55 | 171.7 | 6000 | 254.3 (1550.5) | 1.3 / 2 | 1427 | 57.6 (366) | 0.8 / 0.9 | v22.23.5 |
| 2026-11-26 | dopo correzioni punti 8 e 62 con LOCATIONS_CACHE_SIZE=0 (cache spenta) | 30000 | 0.54 | 169.4 | 6000 | 253.1 (1550.5) | 46.4 / 57 | 1427 | 57.3 (366) | 11.6 / 13.7 | v22.23.5 |
| 2026-11-26 | prima punto 9a | 30000 | 0.54 | 171.1 | 6000 | 253.6 (1550.5) | 0.9 / 2.3 | 1427 | 57.5 (366) | 0.5 / 0.7 | v22.23.5 |
| 2026-11-26 | dopo punto 9a | 30000 | 0.55 | 170.2 | 6000 | 254.3 (1550.5) | 1.1 / 5.1 | 1427 | 57.6 (366) | 0.8 / 1.2 | v22.23.5 |
| 2026-11-26 | dopo quota filtrate in cache (punto 9a) | 30000 | 0.55 | 169.7 | 6000 | 254.6 (1550.5) | 0.9 / 1.7 | 1427 | 57.7 (366) | 0.7 / 1.1 | v22.23.5 |
| 2026-11-26 | prima correzioni punto 12 (2b2f80a) | 30000 | 1.73 | 175 | 6000 | 253.6 (1550.5) | 0.9 / 1.6 | 1427 | 57.4 (366) | 0.5 / 0.7 | v22.23.5 |
| 2026-11-26 | dopo correzioni punto 12 | 30000 | 1.79 | 175.3 | 6000 | 254.6 (1550.5) | 0.7 / 1.1 | 1427 | 57.8 (366) | 0.4 / 0.5 | v22.23.5 |
| 2026-11-27 | prima punto 22 | 30000 | 0.55 | 172.9 | 6000 | 255.9 (1550.5) | 1.4 / 1.9 | 1427 | 58.1 (366) | 0.8 / 1.4 | v22.23.5 |
| 2026-11-27 | dopo punto 22 | 30000 | 0.55 | 174 | 6000 | 255 (1550.5) | 0.9 / 1.3 | 1427 | 57.8 (366) | 0.5 / 0.7 | v22.23.5 |
| 2026-11-27 | dopo correzioni revisione punto 22 (tetti del ripristino, fsync) | 30000 | 0.55 | 173.8 | 6000 | 254.6 (1550.5) | 0.8 / 1.2 | 1427 | 57.8 (366) | 0.5 / 0.9 | v22.23.5 |
| 2026-11-27 | prima punto 46 (carico.js con tipi 71 e 84) | 30000 | 0.55 | 172.7 | 6000 | 255.1 (1550.5) | 1 / 1.6 | 1427 | 57.9 (366) | 0.7 / 0.9 | v22.23.5 |
| 2026-11-27 | dopo punto 46 | 30000 | 0.55 | 172.9 | 6000 | 255.8 (1550.5) | 1.3 / 1.8 | 1427 | 58.1 (366) | 0.8 / 1 | v22.23.5 |
| 2026-11-29 | prima punto 16 (length, cls) | 30000 | 2.16 | 197.1 | 6000 | 254.8 (1550.5) | 1 / 2.3 | 1427 | 57.8 (366) | 0.5 / 0.8 | v22.23.5 |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (length, cls) | 30000 | 2.23 | 198.7 | 6000 | 254.1 (1626.6) | 0.9 / 5.3 | 1427 | 57.7 (384.1) | 0.4 / 0.6 | v22.23.5 |
| 2026-11-29 | prima revisione A3 (dim array per nave), --expose-gc | 30000 | 0.62 | 175.4 | 6000 | 254 (1626.6) | 0.8 / 1.6 | 1427 | 57.6 (384.1) | 0.5 / 1.2 | v22.23.5 |
| 2026-11-29 | dopo revisione A3 (dim in un intero, length/width validati), --expose-gc | 30000 | 0.55 | 173.5 | 6000 | 253.5 (1626.6) | 0.8 / 1.5 | 1427 | 57.5 (384.1) | 0.5 / 0.7 | v22.23.5 |
| 2026-11-29 | prima punti 21, 66, 56 | 30000 | 0.55 | 173.1 | 6000 | 254.8 (1550.5) | 0.9 / 2.2 | 1427 | 57.8 (366) | 0.5 / 0.8 | v22.23.5 |
| 2026-11-29 | dopo punti 21, 66, 56 (GeoJSON, fase C1) | 30000 | 0.55 | 173.8 | 6000 | 255.2 (1550.5) | 0.9 / 1.3 | 1427 | 57.9 (366) | 0.5 / 0.6 | v22.23.5 |
| 2026-11-29 | dopo punti 21, 66 (fmt=2, fase C1) | 30000 | 0.55 | 174.2 | 6000 | 136.6 (415.4) | 1 / 1.9 | 1427 | 30.6 (95) | 0.6 / 0.9 | v22.23.5 |
| 2026-11-29 | dopo punti 21, 66, 56 (GeoJSON, fase C2) | 30000 | 0.55 | 174.3 | 6000 | 254.4 (1550.5) | 0.8 / 1.8 | 1427 | 57.7 (366) | 0.5 / 0.6 | v22.23.5 |
| 2026-11-29 | dopo punti 21, 66 (fmt=2, fase C2) | 30000 | 0.55 | 173.7 | 6000 | 136.2 (415) | 0.8 / 1.6 | 1427 | 30.3 (95) | 0.4 / 0.6 | v22.23.5 |
| 2026-11-29 | dopo correzioni revisione C | 30000 | 0.55 | 174.7 | 6000 | 255 (1550.5) | 0.8 / 2.7 | 1427 | 57.8 (366) | 0.5 / 1.2 | v22.23.5 |
| 2026-11-29 | dopo correzioni revisione C (fmt=2) | 30000 | 0.55 | 174.1 | 6000 | 136.4 (415.2) | 0.8 / 4.9 | 1427 | 30.5 (95) | 0.5 / 1.2 | v22.23.5 |
| 2026-11-29 | dopo unione lotti A e C | 30000 | 0.55 | 174.8 | 6000 | 253.5 (1626.6) | 0.9 / 1.5 | 1427 | 57.5 (384.1) | 0.5 / 0.6 | v22.23.5 |
| 2026-11-29 | dopo unione lotti A e C (fmt=2) | 30000 | 0.55 | 174.8 | 6000 | 138.4 (438.2) | 0.7 / 0.9 | 1427 | 30.9 (100.6) | 0.5 / 0.7 | v22.23.5 |
| 2026-11-29 | prima punti 20, 65, 45, --expose-gc | 30000 | 0.55 | 173.6 | 6000 | 254.3 (1626.6) | 1.1 / 2.4 | 1427 | 57.8 (384.1) | 0.7 / 1.2 | v22.23.5 |
| 2026-11-29 | prima punti 20, 65, 45 (fmt=2), --expose-gc | 30000 | 0.55 | 174.2 | 6000 | 139.2 (438.6) | 1 / 1.8 | 1427 | 31.3 (100.6) | 0.7 / 1.3 | v22.23.5 |
| 2026-11-29 | dopo punti 20, 65, 45, --expose-gc | 30000 | 0.82 | 187.1 | 6000 | 253.7 (1626.6) | 0.8 / 2.3 | 1427 | 57.6 (384.1) | 0.5 / 1.3 | v22.23.5 |
| 2026-11-29 | dopo punti 20, 65, 45 (fmt=2), --expose-gc | 30000 | 0.82 | 186.6 | 6000 | 138.5 (438.6) | 0.8 / 2.3 | 1427 | 31 (100.6) | 0.6 / 0.8 | v22.23.5 |
| 2026-11-29 | scia piena (--scia 61: 60 fix per nave; MB/1000 = heap, i buffer fuori heap nella sezione «Storico»), --expose-gc | 30000 | 1.61 | 401.3 | 6000 | 247 (1670.5) | 0.8 / 1.4 | 1427 | 56.9 (395.8) | 0.6 / 0.8 | v22.23.5 |
| 2026-11-29 | fantasmi (--fantasmi: viste prima che scadano), --expose-gc | 30000 | 0.82 | 185.5 | 6000 | 253.7 (1626.6) | 0.8 / 2.3 | 1427 | 57.6 (384.1) | 0.5 / 1.1 | v22.23.5 |
| 2026-11-29 | prima punti 17, 19, --expose-gc | 30000 | 0.82 | 186.5 | 6000 | 253.7 (1626.6) | 0.8 / 1.4 | 1427 | 57.6 (384.1) | 0.5 / 0.7 | v22.23.5 |
| 2026-11-29 | prima punti 17, 19 (fmt=2), --expose-gc | 30000 | 0.82 | 187.1 | 6000 | 138.7 (438.8) | 0.7 / 1.4 | 1427 | 31.1 (100.6) | 0.4 / 1 | v22.23.5 |
| 2026-11-30 | dopo punti 17, 19, --expose-gc | 30000 | 0.87 | 192.8 | 6000 | 254.5 (1626.6) | 0.9 / 4.9 | 1427 | 57.9 (384.1) | 0.8 / 1.5 | v22.23.5 |
| 2026-11-30 | dopo punti 17, 19 (fmt=2), --expose-gc | 30000 | 0.86 | 192.3 | 6000 | 139.1 (438.7) | 1 / 2.9 | 1427 | 31.3 (100.6) | 0.7 / 0.8 | v22.23.5 |
| 2026-11-30 | oltre (--oltre: 10.000 AtoN, 2.000 stazioni, 50 aerei, 20 radiofari; fmt=2), --expose-gc | 30000 | 0.87 | 192.5 | 6000 | 139.1 (439) | 0.6 / 4.1 | 1427 | 31.2 (100.6) | 0.4 / 0.9 | v22.23.5 |
| 2026-11-30 | copertura piena (--copertura 200000; fmt=2), --expose-gc | 30000 | 0.86 | 191.9 | 6000 | 139.1 (438.8) | 1 / 2 | 1427 | 31.3 (100.6) | 0.5 / 1.7 | v22.23.5 |
| 2026-11-30 | prima revisione punti 17, 19 (--copertura 200000, GeoJSON), --expose-gc | 30000 | 0.87 | 192.7 | 6000 | 255.4 (1626.6) | 1.3 / 7.9 | 1427 | 58.1 (384.1) | 0.8 / 2.1 | v22.23.5 |
| 2026-11-30 | dopo revisione punti 17, 19 (--copertura 200000, GeoJSON), --expose-gc | 30000 | 0.87 | 192.4 | 6000 | 254.8 (1626.6) | 1 / 3.1 | 1427 | 58 (384.1) | 0.7 / 1.2 | v22.23.5 |
| 2026-11-30 | oltre, dopo revisione (--oltre; fmt=2), --expose-gc | 30000 | 0.86 | 192.3 | 6000 | 138.9 (438.7) | 0.9 / 1.9 | 1427 | 31.2 (100.6) | 0.5 / 0.8 | v22.23.5 |
| 2026-12-01 | prima punti 54, 34, 32, 33 | 30000 | 1.94 | 198.5 | 6000 | 254.1 (1626.6) | 0.8 / 1.7 | 1427 | 57.7 (384.1) | 0.5 / 1.5 | v22.23.5 |
| 2026-12-01 | dopo punti 54, 34, 32, 33 | 30000 | 1.96 | 200.2 | 6000 | 255 (1626.6) | 1.3 / 10.3 | 1427 | 58 (384.1) | 0.7 / 4.6 | v22.23.5 |
| 2026-12-01 | dopo punti 54, 34, 32, 33 (ripetuta) | 30000 | 1.96 | 200.5 | 6000 | 254.6 (1626.6) | 1 / 11.7 | 1427 | 57.9 (384.1) | 0.7 / 2.3 | v22.23.5 |
| 2026-12-01 | diretta 50 | 30000 | 0.92 | 194.6 | 6000 | 254.5 (1626.6) | 1 / 5.3 | 1427 | 57.8 (384.1) | 0.8 / 5.2 | v22.23.5 |
| 2026-12-01 | diretta 200 | 30000 | 0.92 | 195.9 | 6000 | 254.6 (1626.6) | 0.9 / 2.7 | 1427 | 57.8 (384.1) | 0.5 / 1.5 | v22.23.5 |
| 2026-12-01 | revisione lotto A: diretta 50 + 18 viste (push 10 s, budget 25 ms, dts nel letterale) | 30000 | 0.9 | 195 | 6000 | 254.2 (1626.6) | 0.8 / 1.4 | 1427 | 57.7 (384.1) | 0.8 / 1.1 | v22.23.5 |
<!-- nuove righe sopra questa linea -->

## Aggiornamenti incrementali

Lotto C (punti 21, 66, 56). Soglie del piano, misurate con `tools/carico.js` (30000 navi, stessi dati della tabella sopra):

- `fmt=2`: vista mondo gzip ≤ 70 % del GeoJSON;
- delta (fase C2) della vista porto ≤ 15 % della risposta completa; delta p95 ≤ 10 ms con 30000 navi.

| Data | Misura | Mondo GeoJSON → fmt=2, KB gzip | Porto GeoJSON → fmt=2, KB gzip | Esito |
|---|---|---|---|---|
| 2026-11-29 | fase C1, voce in cache (righe «prima punti 21, 66, 56» e «dopo … (fmt=2, fase C1)») | 254.8 → 136.6 (53,6 %) | 57.8 → 30.6 (52,9 %) | regge (≤ 70 %) |
| 2026-11-29 | fase C1, cache spenta (`LOCATIONS_CACHE_SIZE=0`, 50 richieste): ms mediana / p95 | 51.9 / 63.9 → 35.1 / 43.3 | 13.2 / 20.4 → 7.5 / 9.7 | il formato compatto costa meno anche da calcolare (meno byte da comprimere) |
| 2026-11-29 | fase C2, voce in cache (righe «… (GeoJSON, fase C2)» e «… (fmt=2, fase C2)») | 254.4 → 136.5 (53,7 %) | 57.7 → 30.3 (52,5 %) | regge |
| 2026-11-29 | unione lotti A e C, voce in cache (righe «dopo unione lotti A e C» e «… (fmt=2)»: in più `length` in ogni riga; `cls` solo per la classe B, assente nelle navi sintetiche) | 253.5 → 138.4 (54,6 %) | 57.5 → 30.9 (53,7 %) | regge |
| 2026-11-29 | unione lotti A e C con `dim=1` (`--formato 2 --dim`, come la pagina da zoom 13: dimensioni A-D in ogni riga) | 253.5 → 142 (56 %) | 57.5 → 31.8 (55,3 %) | regge; le navi sintetiche hanno tutte le stesse dimensioni [100, 20, 10, 10], che gzip comprime bene: con dati veri `dim` pesa di più |

Delta (fase C2) con `node --expose-gc tools/carico.js --formato 2 --delta` (30000 navi; dopo la risposta completa il 5 % delle
navi, 1500, manda una posizione nuova a 100 m; poi N richieste `since=` della stessa vista, fuori dalla cache):

| Data | Richieste | Porto: righe / tolte, KB gzip delta contro completa | Porto ms mediana / p95 | Europa (5203 navi, senza campione): righe / tolte, KB gzip | Europa ms mediana / p95 | Mondo | Esito |
|---|---|---|---|---|---|---|---|
| 2026-11-29 | 100 | 80 / 0, 2.1 contro 30.3 (6,9 %) | 2.69 / 3.79 | 257 / 12, 5.96 contro 108.3 (5,5 %) | 3.56 / 4 | campione: completa (136.2 KB) | regge (≤ 15 %, p95 ≤ 10 ms) senza indice delle navi cambiate |
| 2026-11-29 | 200 | 80 / 0, 2.1 contro 30.4 (6,9 %) | 2.48 / 3.33 | 257 / 12, 5.95 contro 108.4 (5,5 %) | 3.58 / 4.77 | campione: completa (136.2 KB) | regge |
| 2026-11-29 | 100, unione lotti A e C | 80 / 0, 2.14 contro 31 (6,9 %) | 3.42 / 6.44 | 257 / 0, 6 contro 110.2 (5,4 %) | 4.46 / 5.71 | campione: completa (138.6 KB) | regge |
| 2026-11-29 | 100, unione lotti A e C, `--dim` (dim=1) | 80 / 0, 2.17 contro 31.8 (6,8 %) | 3.44 / 7.4 | 257 / 0, 6.12 contro 112.7 (5,4 %) | 4.25 / 6.45 | campione: completa (142 KB) | regge |

Correzioni dalla revisione del lotto C (revisioni 1, 7, 9), `node --expose-gc tools/carico.js --formato 2 --delta --spostate P`
(100 richieste; «stretto» = `4.0,51.93,4.1,51.97`, dentro Rotterdam a zoom 14 circa, 38 navi; «tolte inutili» = MMSI in
`removed` che la completa di prima non aveva). Prima = b4e30fb (riquadro esterno + 10 % per lato, almeno 0,1°), dopo =
riquadro esterno + 2 × `JUMP_DEG` (0,02°) e ancore lasciate in `removedLog` (revisione 1), gzip asincrono dei delta:

| Spostate | Vista | Prima: righe / tolte (inutili), KB gzip delta contro completa | Dopo: righe / tolte (inutili), KB gzip delta contro completa | Dopo: ms mediana / p95 |
|---|---|---|---|---|
| 5 % | porto | 80 / 0 (0), 2.09 contro 30.4 (6,9 %) | 80 / 0 (0), 2.1 contro 30.4 (6,9 %) | 3.69 / 10.93 (200 richieste: 3.11-3.42 / 6.15-8.18, prima 3.15-3.24 / 6.2-8.86) |
| 5 % | stretto | 1 / 15 (15), 0.41 contro 1.3 (33 %) | 1 / 3 (3), 0.36 contro 1.3 (28,4 %) | 2.4 / 6.03 |
| 5 % | regione | 257 / 12 (12), 5.96 contro 108.4 (5,5 %) | 257 / 0 (0), 5.9 contro 108.4 (5,4 %) | 4.57 / 10.67 (200 richieste: 4.14-4.22 / 7.5-8.68) |
| 50 % | porto | 694 / 0 (0), 14.9 contro 30.4 (49 %) | 694 / 0 (0), 14.95 contro 30.4 (49,1 %) | 6.11 / 12.79 |
| 50 % | stretto | 21 / 160 (160), 1.45 contro 1.3 (116 %) | 21 / 19 (19), 0.94 contro 1.3 (74,9 %) | 2.46 / 5.11 |
| 50 % | regione | 2581 / 142 (142), 54.93 contro 110.1 (49,9 %) | 2581 / 0 (0), 54.35 contro 110.2 (49,3 %) | 19.6 / 40.38 |
| 100 % | porto | 1427 / 0 (0), 29.94 contro 30.4 (98,4 %) | 1427 / 0 (0), 30.01 contro 30.5 (98,3 %) | 9.45 / 17.11 |
| 100 % | stretto | 38 / 328 (328), 2.47 contro 1.3 (195,9 %) | 38 / 38 (38), 1.43 contro 1.3 (113,8 %) | 2.53 / 8.99 |
| 100 % | regione | 5203 / 281 (281), 109.35 contro 108.2 (101,1 %) | 5203 / 1 (1), 108.27 contro 108.2 (100,1 %) | 32.94 / 58.43 |

Nei porti affollati le tolte inutili scendono di circa 9 volte (riquadro esterno di 0,02° invece di 0,1°); con il 100 % delle
navi cambiate il delta della vista stretta resta un po' più pesante della completa (le 38 tolte inutili del riquadro
esterno), con il 50 % e il 100 % il delta di porto e regione pesa quanto la parte cambiata. Le soglie (≤ 15 %, p95 ≤ 10 ms)
restano quelle del 5 %; il p95 su questa macchina oscilla di qualche ms fra una misura e l'altra (anche prima). Memoria
invariata (0,55 MB ogni 1000 navi, righe «dopo correzioni revisione C»): l'ancora sta sulla posizione (`alat`, `alon`) solo
quando è diversa dalla posizione stessa. `removedLog` con dati veri: una voce ogni volta che una nave in moto lascia la sua
ancora (a 12 kn circa ogni 3 min), al massimo 10 min (`DELTA_MAX_MS`); `logEntries` e `logShips` in `delta` di `/api/status`.

Il delta scorre tutte le posizioni (`deltaSelect` di `delta.js`: riquadro, riquadro esterno, scadenza, filtro, ultimo cambio),
circa 3 ms con 30000 navi: un indice delle navi cambiate non serve finché il p95 resta sotto i 10 ms. Il 5 % è uno scenario
sintetico: con dati veri le navi cambiate in 15 s sono di più (in moto ogni 2-10 s, ferme ogni 3 min), e il delta cresce fino
al peso della completa nel caso peggiore. La vista mondo (campione di 6000 navi) non ha delta: resta la completa in cache.

## Archivio

`node tools/carico.js --archivio [--navi N] [--ore N]` (punti 100 e 102, `archive.js`): prima una simulazione di `--ore` ore (default e minimo 2, così
una ora si chiude e scrive righe in `passaggi`) con ora finta (120 flush da 30 s simulati per ora; N navi sintetiche, 70 % in moto con una posizione al minuto e 30 % ferme in 50 porti finti; dati statici
ogni 6 min simulati, 2 % con la destinazione cambiata), poi il server vero con `ARCHIVE_FILE` in una cartella temporanea: la vista
mondo viene dalla cache e va confrontata con la stessa misura senza `--archivio` (`--registra` aggiunge la riga).

Misura del 16/12/2026 su una macchina di sviluppo (Node 22, un solo processo, nessun altro carico):

| Navi | Primo flush (ms) | Flush p50 / p95 / max (ms) | CPU per flush p95 / max (ms) | File + WAL dopo 1 h | Righe `navi` / `cambi` / `soste` |
|---|---|---|---|---|---|
| 3.000 | 9,4 | 0,3 / 6,9 / 13 | 8,4 / 13 | 4,9 MB | 3.000 / 14 / 910 |
| 30.000 | 15 | 12 / 25 / 29 | 24 / 53 | 10,6 MB | 30.000 / 522 / 8.978 |

Dopo le correzioni del 16/12/2026 un flush scrive al più `ARCHIVE_FLUSH_MAX_NAVI` (2.000) navi: con 30.000 navi in coda (primo flush
dopo un riavvio) il tetto è raggiunto per 15 giri di fila e nessuno supera 29 ms, mentre prima un solo flush con tutte le navi
arrivava a 78 ms (e il costo cresce con la coda). Il flush finale di SIGTERM resta completo (più transazioni da 2.000 navi) entro 6 s.
Stato di una nave per le soste: nessun buffer di fix (un viaggio provvisorio di pochi numeri), `test/archivio-correzioni.test.js`
verifica che 5.000 fix in moto dentro il raggio del porto non allunghino lo stato.

Con 2 ore simulate (30.000 navi) l'ora 0 si chiude e scrive 37.651 righe in `passaggi`, circa 14,4 byte l'una (pagine di `dbstat`): circa
12-13 MB al giorno e circa 0,4 GB ai 30 giorni di conservazione; flush p50 / p95 / max 11,3 / 24,7 / 55,7 ms (il massimo è il flush che
scrive l'ora chiusa), file + WAL 11,7 MB dopo 2 h, righe `navi` / `cambi` / `soste` 30.000 / 1.113 / 8.978. Il tetto per transazione vale anche
per eventi e righe di passaggi. Oltre circa 40.000 navi attive la coda cresce (`archive.queued`, `archive.dropped.pending`).

- Vista mondo con l'archivio acceso (3.000 navi): 1,2 ms mediana, 2,7 ms p95; con 30.000 navi nel server 1,3 / 5,8 ms: l'archivio non
  tocca la vista dalla cache.
- La stima «al giorno» stampata (`stimaMbAlGiorno`, 105 MB con 3.000 navi e 248 con 30.000) è grezza: la prima ora contiene tutte le
  righe di `navi` e le prime soste, quindi sopravvaluta la crescita; la crescita vera si legge da `archive.bytes` di `/api/status`
  dopo qualche giorno.
- Limite della simulazione: dura un'ora sola, quindi non chiude nessuna ora dei passaggi (`passaggi` resta a 0 righe): la misura dei
  passaggi si fa sul server vero.

### Rade e ormeggi (punto 98)

`node tools/carico.js --rade [--giorni N] [--navi N]` (`rade.js`, `archive.js`): simulazione di N giorni (default 7) a passi di un'ora con
ora finta, senza server, rete né chiavi (decisione Q5: i «7 giorni di flusso registrato» non esistono). Navi sintetiche: 60 % in moto,
25 % ferme nei porti finti, 10 % all'ancora per tutto il periodo in 20 punti di rada, 5 % «di passaggio» (ferme 8 ore in un punto a caso).

Misura del 17/12/2026 (Node 22, un processo, 30.000 navi, 7 giorni; `--rade-navi 1` = il comportamento di prima delle navi distinte):

| Variante | Celle in tabella | Flush p50 / p95 / max (ms) | Ricalcolo zone (tutto) | Blocco massimo senza cessioni | Rade vere trovate | Zone in più | Heap / RSS |
|---|---|---|---|---|---|---|---|
| Prima (`--rade-navi 1`, ricalcolo a passi) | 32.271 | 2,8 / 9,6 / 40 | 868 ms | 55 ms | 20 su 20 | 9.980 (10.000, il tetto; 19.824 tagliate) | 164 / 266 MB |
| Dopo, navi distinte ≥ 3 (default) | 32.271 | 2,9 / 9,5 / 23 | 854 ms | **16 ms** | 20 su 20 | **0** | 110 / 249 MB |

Giro di correzioni 1: le zone spurie scendono da 9.980 a 0 (le navi di passaggio ferme 8 ore sono una nave per cella, `n` = 1); il
ricalcolo cede ogni 2.000 unità di lavoro (`buildZonesAsync`) e il blocco più lungo del ciclo degli eventi (un giro di `setImmediate`
in parallelo, `zone.bloccoMaxMs`) passa da circa 0,9 s a 16 ms (obiettivo < 100 ms); `zonesMaxSliceMs` di `/api/status` è la stessa
misura dentro il server. Il tempo totale resta 0,85 s, perché lo dominano le letture a blocchi di 5.000 righe.

Secondo giro di correzioni (17/12/2026): `n` non cresce più passando a una cella adiacente né dopo un riavvio (`nave_cella`).
`--rade-oscilla F` fa sì che una frazione F delle navi stia sola all'ancora in un punto lontano dai porti e a ogni ora si sposti di una
cella (0,0045°):

| Variante (30.000 navi, 7 giorni, default `--rade-navi 3`) | Celle | Flush p50 / p95 / max (ms) | Ricalcolo zone | Blocco massimo | Rade vere trovate | Zone in più | Heap / RSS |
|---|---|---|---|---|---|---|---|
| Senza oscillanti | 32.271 | 3,5 / 14,5 / 42 | 818 ms | 17 ms | 20 su 20 | 0 | 119 / 253 MB |
| 10 % oscillanti (3.000 navi) | 34.761 | 2,9 / 17,3 / 44 | 878 ms | 15 ms | 20 su 20 | **0** | 84 / 238 MB |

Con la regola del giro 1 (cambio di cella = +1) le 3.000 navi oscillanti avrebbero fatto salire `n` a ogni ora (peso e `n` alti in
ogni punto): il test `test/rade-qa2.test.js` mostra una nave per 40 ore e una per 5 riavvii.

Memoria del contatore (`StillCounter`) e delle destinazioni, ai tetti: `last` (ultima ora contata per nave) e `lastCell` (ultima cella)
hanno ciascuno al più `shipMax` 200.000 voci e la coda `dirty` delle celle da scrivere in `nave_cella` lo stesso tetto: misurati
circa 38 MB con i tre pieni e 100.000 celle in coda (`bufMax`), cioè circa 25 MB per le tre mappe delle navi; `arrivals` (destinazioni
ed ETA per `porto()`) e `byDest`, al più `stateMax` 100.000 navi, circa 25-30 MB (misurato 22 MB con testi condivisi). Tutto in memoria
del processo, nessun costo di disco oltre `nave_cella` (circa 30 byte per nave che ha contato).

- Il file dopo 7 giorni è 48 MB (tutto l'archivio: `passaggi`, `soste`, `navi`); le celle pesano 1,2 MB e crescono con il numero di punti dove
  qualcuno si è fermato, non con il tempo: sono limitate a 500.000 (circa 20 MB) e decadono a metà ogni 30 giorni.
- Le «zone in più» della riga «Prima» sono le navi di passaggio ferme 8 ore (peso 8 ≥ 5): la regola della voce 98 contava navi-ore, non
  navi distinte. Senza il tetto di 10.000 zone sarebbero 32.091. Vedi `deploy/README.md`, «Archivio SQLite», rischi e scostamento.
- Il flush resta sotto i 40 ms con il tetto di 2.000 righe per transazione; il ricalcolo delle zone dura circa 0,9 s al giorno ma non
  blocca il server per più di 16 ms alla volta.

## Traffico passato (voce 61)

`node tools/carico.js --replay --navi 30000 --ore 4` (stesse navi a ogni misura, dati finti con rotte e velocità realistiche):

- Un giro ogni 2 minuti costa in media 315.000 byte compressi (630.000 grezzi) per 30.000 navi: **216,5 MB al giorno, 1,73 GB con 7 giorni pieni più quello in corso**
  (8 file al massimo, 8 × 216,5 MB), sotto la soglia di 256 MB al giorno (tetto 2 GB diviso 8): resta il formato v1, niente formato v2.
- Il giro (`round`) dura mediana circa 30 ms, p95 50 ms, massimo 54-60 ms; la parte sincrona è di circa 10 ms, la compressione
  (`deflateRaw`) va nel pool di thread.
- Lettura (`/api/replay`): mondo intero p50 22 ms e p95 47-49 ms; riquadro di un porto p50 8 ms e p95 16-23 ms; heap fra +13 e +51 MB,
  RSS circa 200 MB.
- Limite: i dati sono sintetici; la compressione di dati veri può essere diversa (posizioni più o meno regolari): `replay.bytes` di
  `/api/status` dopo qualche giorno dice il vero.

## Storico

Lotto A (media-3, punti 20, 65, 45): scia campionata di ogni nave in `track.js` (un `Int32Array` per nave, 16 byte per fix,
capacità 4 → 60) e navi sparite (posizioni scadute tenute 48 h nello stesso oggetto). Soglie del piano con 30.000 navi:
scia piena ≤ 1,5 MB ogni 1000 navi in più e RSS ≤ 300 MB; `/api/track` p95 ≤ 2 ms; `/api/ghosts` p95 ≤ 10 ms; viste di
`/api/locations` entro il 10 % della riga «prima». Comandi: `node --expose-gc tools/carico.js --scia 61` (61 giri: ogni
nave ha 60 fix, il massimo) e `node --expose-gc tools/carico.js --fantasmi` (tutte le navi diventano navi sparite dopo le
viste). Righe della tabella: «prima punti 20, 65, 45», «dopo punti 20, 65, 45», «scia piena», «fantasmi».

| Misura | Valore | Soglia | Esito |
|---|---|---|---|
| Memoria con il campionamento normale (riga «dopo», un fix per nave) | 0,82 MB ogni 1000 navi contro 0,55 (+0,27: buffer da 4 fix, oggetto e voce della Map) | — | atteso (stima del piano ~200 B per nave) |
| Scia piena, memoria (heap + `arrayBuffers`, dove stanno gli `Int32Array`) | 1,69 MB ogni 1000 navi in più; curva sulle prime 10.000 navi del primo giro 0,16-0,42 | ≤ 1,5 | al limite: il numero comprende i rifiuti dei 1,8 M messaggi generati nello stesso processo; la stima dai contatori è 1,17 MB (`track.bytes` 35,3 MB per 30.000 navi) |
| Scia piena, RSS di `server.js` in un processo suo (1,83 M messaggi in 27 s, poi 2 s di attesa) | 343 MB con la scia piena, 306 MB con lo stesso traffico e il campionamento normale: la scia costa 37 MB (1,23 MB ogni 1000 navi) | ≤ 300 MB | il tetto è superato dal solo traffico a raffica della misura (306 MB anche senza scia piena); in esercizio 30.000 navi mandano 1,8 M posizioni in circa 2 h, non in 27 s. RSS della VM da ricontrollare dopo il deploy (`/api/status`: `track.bytes`) |
| Scia piena, RSS nel processo di `carico.js` | 400 MB (generatore compreso) | — | solo per confronto fra misure |
| `/api/track` (60 righe, 0,48 KB gzip), 100 navi a caso | 0,93 ms mediana, 3,33 ms p95 | p95 ≤ 2 ms | mediana sotto il millisecondo; il p95 oscilla con le raccolte dei rifiuti dopo 1,8 M messaggi (0,77 / 4,12 nella prima misura). Richiesta una volta al minuto per scheda aperta: nessuna cache |
| Viste di `/api/locations` con la scia piena | mondo 0,8 / 1,4 ms, porto 0,6 / 0,8 ms (in cache) | entro il 10 % di «prima» (1,1 / 2,4 e 0,7 / 1,2) | regge |
| `/api/ghosts` con 30.000 navi sparite, senza cache (`GHOSTS_CACHE_MS=0`) | porto 1.427 righe, 20,5 KB gzip, 8,9 / 19,7 ms; mondo 1.500 di 30.000, 23,2 KB, 11,8 / 29 ms | p95 ≤ 10 ms | non regge: per il piano cache di 30 s per bbox arrotondato (20 voci) |
| `/api/ghosts` con 30.000 navi sparite, cache di 30 s (default) | porto 0,47 / 1,52 ms, mondo 0,66 / 7,51 ms | p95 ≤ 10 ms | regge |
| `/api/ghosts` con 100.000 navi sparite (`--navi 100000 --fantasmi`) | senza cache porto 12,6 / 30 ms, mondo 26,9 / 46 ms; con la cache 0,52 / 2,71 e 0,45 / 1,03 ms; heap 174 MB con 100.000 navi | p95 ≤ 10 ms | regge con la cache |
| Selezione dei fantasmi (`ghostSelect`) | inserimento ordinato nei primi 1.500 (come `insertTop`): mondo 126 / 170 ms; raccolta e ordinamento: 8 / 19 ms | — | scelto l'ordinamento: la Map è in ordine di scadenza e quasi ogni fantasma andava in testa |

Revisione del lotto A (dopo il rebase su 5876aa8). Il campionamento tiene due slot in più per nave (report precedente e
candidato all'accostata, che prima con report fitti si perdeva), `TRACK_MAX_FIXES` (Render 32), `/api/track` senza gzip
sotto 1 KB e righe scritte direttamente dagli interi. Misura con `node tools/carico-scia.js` (server.js in un processo
suo, il generatore e le richieste in questo; 30.000 navi, 61 giri, 300 richieste `/api/track` su navi a caso con
`Accept-Encoding: gzip`):

| Misura | Valore | Soglia | Esito |
|---|---|---|---|
| RSS di `server.js`, scia piena (1.860.000 slot, `track.bytes` 37,3 MB) | 128,6 MB dopo la prima ricezione → 341,6 MB dopo i giri | ≤ 300 MB | con il campionamento normale (`--normale`, 180.000 slot) lo stesso traffico a raffica porta a 305,4 MB: la scia piena costa 36 MB (1,2 MB ogni 1000 navi, ≤ 1,5); il resto è il carico di 1,8 M messaggi in 30 s |
| `/api/track`, scia piena (60 righe, 473 byte gzip) | 0,82 ms mediana, 2,01 ms p95 (dopo 3 s di pausa 0,82 / 1,99) | p95 ≤ 2 ms | al limite (prima 0,93 / 3,33 con il generatore nello stesso processo) |
| `/api/track`, campionamento normale (1 riga, 175 byte non compressi) | 0,57 ms mediana, 1,02 ms p95 (0,47 / 0,87 dopo la pausa) | p95 ≤ 2 ms | regge |

Gzip sotto 1 KB: solo per `/api/track`. Applicato a `json()` per tutte le risposte romperebbe il contratto delle altre API
piccole (`include=` sempre in gzip, `test/api-pagina.test.js`), quindi resta un parametro di `json()` (`minGzip`).

Pagina: la scia è una richiesta all'apertura della scheda e una ogni 60 s, le navi sparite solo con lo strato acceso (da
zoom 7, a vista chiesta cambiata o ogni 5 min); i pallini si ricreano solo quando cambia la loro firma (revisione 4).
Scenario «Genova z9 fantasmi» di `tools/misura-pagina.sh` (`MISURA_SOLO_FANTASMI=1`: Rotterdam z9 di riferimento e
Genova a zoom 9 con 1.500 navi sparite finte, richieste `/api/ghosts` bloccate; righe «revisione lotto A (media-3)» nella
tabella «Pagina»): ridisegno dati p95 5 ms accesa e 4,9 spenta (Rotterdam z9 4,8 / 3,6), 60 fps, nessun long task; 40
ridisegni completi del canvas dei fantasmi con 1.500 pallini: mediana 0,8 ms, p95 3,2 ms, max 5,5 ms. Soglia ≤ 8 ms:
regge.

## Oltre le navi

Lotto A (media-4, punti 17 e 19): oggetti che non sono navi (`objects.js`, `ObjectStore`) e copertura (`CoverageGrid`).
Misure del 30/11/2026 con `tools/carico.js` (30.000 navi, Node 22.23.5, `--expose-gc`), righe nella tabella dei risultati:
«prima punti 17, 19», «dopo punti 17, 19» (GeoJSON e `fmt=2`), «oltre» e «copertura piena».

Soglie del piano e risultati:

| Misura | Soglia | Risultato |
|---|---|---|
| Viste di `/api/locations` (con `cov` e `alarms` in `fmt=2`) | entro il 10 % della riga «prima» | uguali in peso (139,1 contro 138,7 KB gzip la vista mondo `fmt=2`, 31,3 contro 31,1 il porto; `cov` e `alarms` sono qualche decina di byte); tempi di una vista in cache 0,6-1 ms di mediana come prima, p95 fra 1,4 e 4,9 ms a seconda della prova (rumore: tre prove di fila della stessa versione danno 2,4, 4,9 e 6,8 ms). Senza cache (`LOCATIONS_CACHE_SIZE=0`, `fmt=2`) vista mondo 51,8 / 93,9 ms contro 44,4 / 92,7 del punto 17 da solo: la somma di `cov` è sotto 1 ms con le celle di 30.000 navi |
| Memoria di oggetti e copertura con i tetti della VM | ≤ 35 MB | 10.000 AtoN, 2.000 stazioni, 50 aerei e 20 radiofari: heap +2,7 MB (~225 byte l'uno). Copertura piena (200.000 celle): heap +8 MB (la Map cella → slot, ~40 byte per cella) più 10,4 MB di contatori (`Uint16Array` delle 24 ore e `Uint32Array` dei totali, 52 byte per cella; l'aumento di `arrayBuffers` misurato, 19,8 MB, comprende i buffer dei 200.000 messaggi non ancora raccolti), cioè ~18 MB (`coverage.bytes` ora la stima con 40 byte per voce della Map). Con 30.000 AtoN e 10.000 stazioni (tetti della VM, ~9 MB) in tutto ~27 MB: sotto i 1.024 MB del container (RSS ~195 MB oggi) |
| `/api/objects` con la cache | p95 ≤ 5 ms | porto 0,47 / 2,09 ms, mondo 0,34 / 0,88 ms (1.000 righe, 12-14 KB gzip) |
| `/api/objects` senza cache | p95 ≤ 15 ms | porto 4,64 / 6,67 ms, mondo 5,74 / 8,51 ms (12.070 oggetti, ordinati per età) |
| `/api/coverage` senza cache | p95 ≤ 10 ms | dopo la revisione (paragrafo sotto) mondo a 4° 3,3 / 5,52 ms con 200.000 celle, 7,3-8,4 / 12-21 ms con 2.000 stazioni base (gzip); prima: porto a 0,25° 1,44 / 2,34 ms, Europa a 1° 2,98 / 6,74 ms; **mondo a 4° 8,06 / 14,59 ms** (2.965 celle, 32,6 KB gzip) e con 200.000 celle 7,31 / 13,2 ms: oltre la soglia solo la vista mondo senza cache. Con la cache di 60 s (`COVERAGE_CACHE_MS`) la pagina a zoom ≤ 4 la ricalcola al più una volta al minuto per riquadro; metà del tempo è JSON e gzip. La prima versione (oggetti per cella e una Map di accumulo) faceva 21,6 / 45,4 ms e 54 / 157 ms: ora la scansione usa gli array degli slot, accumulatori tipizzati per i passi 1° e 4° e nessun controllo per cella con il riquadro del mondo |

**Revisione del lotto A** (30/11/2026, righe «prima revisione punti 17, 19», «dopo revisione punti 17, 19» e «oltre, dopo
revisione»; `--copertura 200000` ora misura anche il mondo chiesto a 0,25° e il quasi mondo con un bbox diverso a ogni
richiesta, cioè utenti diversi). `/api/coverage`, mediana / p95 senza cache, 200.000 celle:

| Richiesta | Prima | Dopo | Perché |
|---|---|---|---|
| mondo a 4° | 8,92 / 14,4 ms | 3,3 / 5,52 ms | aggregato del mondo a 1° e 4° ricalcolato al più ogni 60 s (o al cambio d'ora) e filtrato per riquadro |
| mondo chiesto a 0,25° | 45,48 / 106,28 ms | 3,12 / 5,7 ms | passo scelto subito dal numero di celle (prima 200.000 righe a 0,25° e poi il passaggio al passo più grosso) |
| quasi mondo, bbox diverso a ogni richiesta | 14,56 / 25,58 ms | 0,45 / 1,43 ms | riquadro allineato ai multipli del passo: la chiave della cache è la stessa |

Con `--oltre` (anche 2.000 stazioni base nella risposta, ~110 KB non compressi) il mondo a 4° senza cache resta 7,3-8,4 /
12-21 ms in tre prove: il calcolo delle celle è sotto 1 ms (0,38 ms di mediana misurato da solo), il resto è JSON (1,2 ms)
e gzip (4,3 / 5,5 ms) delle righe e delle stazioni. Con l'allineamento la pagina a zoom ≤ 4 trova quasi sempre la voce
in cache (una richiesta senza cache al minuto per riquadro allineato), quindi la soglia di 10 ms vale per il caso
normale; ridurre le stazioni nella vista mondo sarebbe un cambio di comportamento, non fatto. Pulizia della copertura
(revisione 6), 200.000 celle: nella stessa ora 0,000 / 0,002 ms (prima 3,3 / 7,7 ms ogni minuto), all'ora nuova la
scansione 2,7 / 8,6 ms una volta all'ora. `coverage.bytes` con 200.000 celle da 18,4 a 20,0 MB (ora con gli array `ids` e
`free`, revisione 10).

Heap per 1000 navi da 0,82 a 0,87 MB: le celle della copertura delle navi stesse (una cella ogni ~1,5 navi sparse). La
banda vera dei tipi nuovi (decisione 1) si misura dal PC con la propria chiave (`deploy/README.md`, «Oltre le navi:
memoria e traffico»): da annotare qui (messaggi/s e KB/s per tipo, `msgTypes` di `/api/status`) quando c'è.

## Diretta e salute

Gruppo 5, lotto A (punti 54, 34, 32, 33). Righe della tabella sopra: «prima punti 54, 34, 32, 33» (6f1e8d8), «dopo punti 54,
34, 32, 33» (e la sua ripetizione), «diretta 50» e «diretta 200» (`node --expose-gc tools/carico.js --stream C --registra …`:
le colonne della tabella sono le viste prima della diretta, come le altre righe).

**Viste di `/api/locations`** (due colonne in coda a `LOC_COLS`, `rep` e `approx`, quasi sempre vuote, e `dts` sulla posizione):
peso uguale (mondo 254,1 → 255 KB gzip, porto 57,7 → 58 KB) e memoria uguale (1,94 → 1,96 MB ogni 1000 navi). I tempi delle
righe singole oscillano (mondo 0,8 / 1,7 → 1,3 / 10,3 ms); tre misure alternate con 300 richieste, base (archivio di
6f1e8d8) e lotto: mondo 0,9 / 0,7 / 0,8 ms contro 0,8 / 0,8 / 0,7 di mediana, porto 0,4-0,5 ms tutte: entro il 10 %.

**Diretta contro polling** (`--stream C`, tempo compresso 10 volte: push ogni 5 s veri, polling dei delta ogni 15 s veri, 10 min
veri; le navi della regione Europa trasmettono come ITU-R M.1371 con metà dei messaggi ricevuti, 84 messaggi/s veri; KB per
client all'ora vera, corpi gzip più intestazioni):

| Misura | Vista porto (1.427 navi): diretta / polling KB/h | Europa (5.203 navi): diretta / polling KB/h | Push per gruppo p50 / p95 | CPU dei push | RSS / heap con le connessioni |
|---|---|---|---|---|---|
| diretta 50 (50 + 10 client, 2 gruppi) | 2.073 / 2.054 (1,01) | 7.089 / 7.199 (0,98) | 9,5 / 26,5 ms | 2,4 s in 211 push (11 ms l'uno) | +7,8 / +2,4 MB |
| diretta 200 (200 + 40 client, 2 gruppi) | 2.034 / 2.046 (0,99) | 7.027 / 7.172 (0,98) | 7,7 / 30,3 ms | 2,4 s in 200 push | +29,4 / +5,3 MB |
| solo il gruppo del porto (10 client, misura di prova) | 2.067 / 2.031 (1,02) | — | 6,6 / 13,7 ms | 0,27 s in 36 push | +1,4 MB |

- Byte: la diretta pesa quanto il polling (0,98-1,02, soglia 1,3): il modello della decisione 1 (~1.980 KB/h per la vista
  porto con il polling) torna; un contesto gzip per connessione compensa le righe in più. Tenuta: **push ogni 5 s** (revisione 1: 10 s, sotto).
- Memoria: con 240 connessioni +29,4 MB di RSS, ma server e client stanno nello stesso processo (anche i socket dei client):
  limite superiore; dal lato del server ~64 KB di gzip più il socket per connessione (~15-20 MB con 200). Soglia ≤ 20 MB
  del solo server: plausibile, da confermare sulla VM con `docker stats` e `stream.conns`.
- Calcolo: un push è un `deltaSelect` su tutte le 30.000 navi più le righe cambiate (75 % del tempo nel profilo con
  `--cpu-prof`), 7-10 ms di mediana nella misura, con il generatore (84 messaggi/s veri × 10) e 240 client nello stesso
  processo; isolato, `--delta` dava 2,5-4,6 ms. Il p95 oltre la soglia di 10 ms viene dalle pause del generatore e della
  raccolta dei rifiuti nello stesso processo, ma il costo cresce con il numero di **viste diverse**, non di connessioni (200
  client sulla stessa vista = un calcolo). Con 200 viste diverse sarebbero ~40 calcoli al secondo, 300 ms di ciclo degli
  eventi occupato ogni secondo: per questo `STREAM_GROUPS_MAX` (50, scostamento dal piano): al più 50 viste diverse (~10
  calcoli al secondo, ~8 % di un core), oltre la pagina resta al polling (503). Decisione: **5 s, 200 connessioni, 50 viste**.
  Dopo il deploy: `stream.computeMs` (p50 / p95 degli ultimi 200 push) e `stream.groups` di `/api/status`; se il p95 resta
  sopra 10 ms con molti gruppi, `STREAM_PUSH_MS=10000` o un `STREAM_GROUPS_MAX` più basso, senza deploy di codice.
  **Superata dalla revisione 1** (sotto): 10 s, 20 viste, 25 ms per giro.
- Un indice delle navi cambiate (invece della scansione) o una sola scansione per tutti i gruppi di un giro abbasserebbero il
  calcolo: non fatto, da riprendere se `computeMs` sulla VM lo chiede.

**Revisione 1** (diretta che blocca il ciclo degli eventi): `STREAM_PUSH_MS` 10 s (era 5), `STREAM_GROUPS_MAX` 20 (era 50) e
`STREAM_BUDGET_MS` 25: in un giro (`setInterval` di 1 s) `tick` calcola i gruppi dovuti dal più vecchio (`lastT`) e si ferma
appena il calcolo supera 25 ms; gli altri restano al giro dopo (`stream.deferred`). Il primo gruppo di un giro si calcola
sempre (nessuno resta indietro per sempre), quindi un giro dura al più 25 ms più un calcolo (p95 ~12-28 ms). Con 20 viste e
~4 ms l'una servono ~80 ms di calcolo ogni 10 s, cioè 4 giri da 25 ms su 10: nessun ritardo in tempo vero. Misure
(`--stream 50 [--viste 18]`, push 1 s = 10 s veri, `tools/carico.js` ora prende il push da `STREAM_DEFAULTS`):

| Misura | Gruppi | Porto: diretta / polling KB/h | Europa: diretta / polling KB/h | Push per gruppo p50 / p95 | Rimandati | Giro più lungo | CPU dei push |
|---|---|---|---|---|---|---|---|
| diretta 50, push 10 s | 2 | 1.967 / 2.052 (0,96) | 6.903 / 7.173 (0,96) | 9,0 / 28,1 ms | 1 | 61 ms | 1,26 s in 98 push |
| diretta 50 + 18 viste | 20 | 1.711 / 2.069 (0,83) | 6.101 / 7.171 (0,85) | 3,3 / 8,2 ms | 741 | 184 ms | 1,64 s in 382 push |
| ripetuta (riga della tabella sopra) | 20 | — | 5.617 / 7.196 (0,78) | 4,1 / 12,0 ms | 808 | 64 ms | 1,60 s in 328 push |

- A tempo compresso il giro resta di 1 s vero (uno per push invece di 10): con 20 gruppi il budget ne calcola ~6-8 per giro e
  i push di ogni gruppo arrivano ogni ~3 s della misura (30 s veri), da qui i rapporti 0,78-0,85 e i «rimandati». In tempo
  vero i giri per push sono 10 e i 20 calcoli ci stanno: i rimandati sono un limite della misura, non del server. Sulla VM
  `stream.deferred` deve restare vicino a 0; se cresce, i giri non bastano: `STREAM_GROUPS_MAX` più basso.
- «Giro più lungo» è il massimo dall'avvio (`tickMs.max`), comprese le aperture delle 60-78 connessioni e la raccolta dei
  rifiuti con generatore e client nello stesso processo: 61-184 ms in due misure uguali; il p95 di un calcolo resta 8-28 ms.

**Revisione 8** (forme delle posizioni): `dts`, `rep` e `approx` sempre nel letterale del fix di `handle()` (prima `dts` e
`rep` si aggiungevano dopo, `approx` solo al tipo 27: due o tre classi nascoste in più). `--delta`, due misure prima e due
dopo: heap 56 → 55,7 MB (0,92 → 0,91 MB ogni 1000 navi), vista mondo 1,0-1,2 / 3,6-4,6 → 0,9-1,4 / 3,0-3,8 ms, porto
0,7-0,8 → 0,5-0,9 ms, delta porto 5,4-6,6 → 4,2-5,5 ms, regione 5,8-9,9 → 9,4-9,7 ms: uguale entro il rumore, memoria
non cresce (tre campi in più nel letterale, ma le forme diverse avevano già quei campi). Tenuta.

**Salute del flusso** (`--salute`): `FlowHealth.add` 15-22 ns per messaggio (soglia 200 ns: nessun effetto sui messaggi al
secondo); navi uniche delle 24 h con 30.000 posizioni e 100.000 navi sparite 0,4-0,7 ms di mediana (p95 21-25 ms: le prime
scansioni e la raccolta dei rifiuti), al più una ogni 60 s; `/api/status` con `health` 0,75 KB gzip, 0,8 / 1,4 ms.

## Fonti

### BarentsWatch (gruppo 6, lotto C, Piano 91)

`node --expose-gc tools/carico.js --richieste 20 --barentswatch N --durata 30` (04/12/2026, Node 22.23.5, 2 core, sessione
cloud): dopo le 30.000 navi di aisstream e le viste, il finto BarentsWatch locale (`test/finto-barentswatch.js`) manda N
oggetti «Full» al secondo per 30 s, navi sintetiche in Norvegia (seme 91) che si spostano di ~55 m a ogni oggetto; il
server le legge con `sources/barentswatch.js` come in produzione (`fetch`, corpo a stream, `RecordReader`, `toMessages`,
`ingest`). CPU del server = CPU del processo meno il generatore (misurato) e meno la CPU di fondo di 10 s senza messaggi
subito prima; client HTTP e server sono nello stesso processo, quindi è un limite superiore.

| N msg/s | navi | inviati / letti / accettati | µs per messaggio | % di un core | heap in più | RSS totale |
|---|---|---|---|---|---|---|
| 50 | 1.000 | 1.485 / 1.485 / 1.485 | 407 | 2,0 | +1,3 MB | 169 MB |
| 100 | 2.000 | 2.990 / 2.990 / 2.990 | 234 | 2,3 | +2,5 MB | 173 MB |

(RSS cala durante la misura dopo la raccolta dei rifiuti della ricezione delle 30.000 navi: il «più» di RSS non è
significativo; l'heap in più è quello delle navi nuove con scia e dati statici, ~1,3 KB per nave.) Con 50 e 100 msg/s la
CPU è quasi la stessa (0,6-0,7 s in 30 s): pesa una parte fissa (letture del corpo a pezzi, timer, prima ricezione dei dati
statici di ogni nave), non il messaggio. Un profilo con `--cpu-prof` a 200 msg/s (4.000 navi, 20 s) mette il costo vero per
messaggio a circa 50 µs: `handle` 56 ms, `ingest` 34, `track.add` 25, `toMessages` 24, `cleanText` 22, `RecordReader.line`
18, `onRecord` 16 su 3.980 messaggi. Soglia Render (0,1 CPU, ingestione sotto il 30 %): a 100 msg/s 2,3 % di un core = 23 %
di Render, nel limite ma senza margine per l'unione con aisstream e Digitraffic. Le credenziali vanno su VM e Render insieme
(decisione: tutte le fonti su tutti e due i server; BarentsWatch non ha staffetta, quindi Render sveglio tiene un secondo
flusso). Dopo il deploy si controllano `sources.barentswatch.lastMin` di `/api/status` sulla VM (messaggi al minuto veri della
Norvegia) e la CPU di Render (metriche di Render): se Render supera la soglia, si toglie `barentswatch` da `AIS_SOURCES` in
`render.yaml` (solo configurazione, nessun cambio al codice). Dati statici: mandati solo se cambiano o dopo 10 min per nave (`statics`), quindi a regime quasi
solo posizioni.

### Digitraffic nel server (gruppo 6, lotto B, Piano 89)

`node --expose-gc tools/carico.js --digitraffic N --durata 60 --richieste 20` (04/12/2026, Node 22.23.5, macchina del cloud
con 2 core, 30.000 navi di aisstream caricate prima): broker MQTT finto (`test/finto-mqtt.js`) e generatore nello stesso
processo di `server.js`, quindi la CPU comprende anche JSON, codifica MQTT e invio dei messaggi finti (un limite superiore).
Due finestre di 60 s: solo aisstream a ~95 msg/s, poi aisstream più Digitraffic a N msg/s (80 % location, 20 % metadata,
N × 20 navi del Baltico, ognuna circa ogni 20 s). Due misure per riga (rimisurate dopo la revisione del QA).

| Digitraffic | CPU solo aisstream | CPU con Digitraffic | CPU in più per messaggio | RSS solo aisstream → con Digitraffic |
|---|---|---|---|---|
| 50 msg/s | 1,4-1,5 % di un core | 1,5-1,6 % | 17-32 µs | 154-155 → 165 MB |
| 100 msg/s | 1,6 % | 1,9 % | 32-36 µs | 155 → 171 MB |

Finestre da 60 s e non da 20 s (scostamento dalla prima misura e da quella del QA, 101-108 µs e ~200 µs): la pulizia periodica
di `server.js` (`POSITIONS_CLEANUP_MS`, ogni minuto; con 30.000 navi 150-200 ms di CPU e 40-50 MB di RSS restituiti al
sistema) cadeva in una sola delle due finestre da 20 s, e il risultato andava da −150 a +420 µs a seconda di quale (sei
misure ripetute; con la pulizia nella finestra di Digitraffic la CPU saliva al 2,8-3,2 % di un core, quella misurata dal
QA). Con 60 s ogni finestra ne contiene una. Anche prima di ogni finestra `gc()` e 3 s di quiete, così lo sweep concorrente
del GC (altri thread, contati da `process.cpuUsage`) non entra nella finestra dopo. Le 2.000 navi in più del Baltico pesano
10-17 MB di RSS (scia e dati statici compresi).

Soglia del piano per Render (0,1 CPU, 512 MB): ingestione sotto il 30 % della CPU concessa e RSS sotto 350 MB. A 100 msg/s
Digitraffic aggiunge circa 0,3 % di un core (3 % della CPU di Render). Il caso peggiore delle finestre da 20 s (3 % di un
core per tutto il processo: aisstream a 95 msg/s, Digitraffic a 100 e una pulizia periodica dentro la finestra) è al limite
del 30 % della CPU di Render; su Render aisstream di solito è in attesa (staffetta), quindi in pratica resta sotto. Le navi
del Baltico (alcune migliaia) pesano come quelle di aisstream. La semina all'avvio legge due JSON di qualche MB (posizioni
degli ultimi 30 min e metadati, gzip), uno dopo l'altro e a stream con un tetto di 32 MB decompressi (revisione del QA: un
gzip-bomba da 400 MB portava l'RSS a 2 GB, ora l'RSS resta sotto 110 MB e la semina si ferma con «risposta troppo grande»),
e li manda a blocchi di 1000 con `setImmediate` fra l'uno e l'altro: nessun blocco lungo del ciclo degli eventi. Il flusso reale del Baltico va misurato
dopo il deploy (`/api/status.sources.digitraffic.lastMin`).

## Pagina

Misura della pagina nel browser (punti 13, 63, 42: movimento fluido e posizione stimata) con `tools/misura-pagina.sh`:
`server.js` con le navi sintetiche di `tools/carico.js` (`tools/smoke-server.js --navi 30000`, che le fa avanzare
coerenti con velocità e rotta), `boatradar.html` in agent-browser a 1280×800, per ogni scenario (mondo z3, Rotterdam z9
e z13) quattro misure da 10 s (`MISURA_SECONDI`) in ordine alternato: animazione spenta, accesa, accesa, spenta. La
deriva della macchina durante la misura (riscaldamento, altri processi) pesa così uguale sui due stati, e ogni riga della
tabella è la mediana delle due misure dello stesso stato:

- fps: fotogrammi `requestAnimationFrame` al secondo (della misura, non dell'animatore);
- ridisegni del canvas al secondo divisi per causa, con i contatori della pagina letti a ogni ridisegno: «dati» se nel
  frattempo `loadLocations` ha aggiornato i marker (`anim.stats.loads`), «animatore» se l'animatore ha spostato marker
  (`anim.stats.moved` + `pickMoved`), altrimenti «altri»; dei ridisegni dell'animatore p50 / p95 / massimo e numero di
  campioni (le due misure unite), dei ridisegni dei dati il p95 (`renderer._redraw`, metodo privato di Leaflet 1.9.4);
- long task oltre 50 ms fuori dalle finestre dei dati: da 50 ms prima di `loadLocations` (o dalla prima risposta di
  `/api/locations` o del Baltico del giro, per la lettura del JSON) a 250 ms dopo la sua fine (il ridisegno che segue).
  La pagina segna inizio e fine con `performance.mark('boatradar:load-start' / 'boatradar:load-end')` e
  `performance.measure('boatradar:load')`; in tutto, e quante risposte di dati sono arrivate;
- fotogrammi e risvegli (`setTimeout`) del ciclo dell'animatore al secondo: senza niente da muovere il ciclo non chiede
  fotogrammi, e con il prossimo passo lontano più di 100 ms aspetta con un `setTimeout`;
- passi dell'animatore e `setLatLng` dei passi al secondo (comprese le navi che, uscite dalle animate, scivolano alla loro
  posizione), p95 del passo, durata della scelta delle navi animate (`anim.stats`);
- `loadLocations`: tempo per unire le fonti e aggiornare i marker, mediana di 10 giri (5 per misura) e scarto
  interquartile (`anim.stats.loadMs`).

```
bash tools/misura-pagina.sh --registra "dopo correzioni revisione"   # Leaflet da vendor/leaflet/, unpkg.com bloccato
MISURA_CPU=4 bash tools/misura-pagina.sh     # facoltativo: CPU rallentata 4 volte via CDP
```

Soglie, e perché (dal 2026-11-27, dopo la revisione dei punti 13, 63, 42):

- fps ≥ 55 (con la CPU 4 volte più lenta, facoltativo, ≥ 30 a zoom 13).
- Con l'animazione accesa, solo i ridisegni causati dall'animatore: vista mondo ≤ 2/s e p95 ≤ 12 ms, zoom 13 p95 ≤ 6 ms.
  La misura di prima contava ogni ridisegno: a zoom 3 l'animatore non sposta niente (meno di 0,5 px) e l'unico ridisegno
  (0,1/s) era quello dei dati arrivati, presente anche ad animazione spenta, con 19-24 ms spenta e 12-14 ms accesa; la
  soglia «mondo p95 ≤ 12 ms» misurava un solo campione di quel ridisegno, non il movimento (vedi la nota sotto la
  tabella precedente). Il costo dei dati resta in tabella («Ridisegno dati p95») ma non è del movimento. Il p95 vale con
  almeno 20 campioni; con meno si usa il massimo (più severo); nessun ridisegno dell'animatore vuol dire nessun costo.
- Nessun long task > 50 ms fuori dalle finestre dei dati (segni della pagina invece di «entro 1 s da una risposta»).
- `loadLocations` accesa al massimo 2 ms più che spenta, più metà della somma degli scarti interquartili dei due gruppi
  di 10 giri. Il test vm (`test/pagina-movimento.test.js`, «loadLocations con 6000 navi») misura il costo per marker
  senza browser: con l'animazione accesa il giro calcola in più solo `pushFix` e `positionAt` per marker, con l'ora di
  riproduzione letta una volta per giro (prima `clock.now()`, che ordinava i campioni, per ogni marker): 6,4 contro
  6,6 µs per marker, cioè nessuna differenza misurabile. Nel browser la differenza fra due misure cambiava segno (+4,0 e
  −2,4 ms a Rotterdam z9) e gli scarti interquartili dei giri sono di 1-28 ms: una differenza dentro quello scarto è
  rumore, non un costo dell'animazione.

Se le soglie dei ridisegni dell'animatore non reggono: `ANIM_MAX` 200 e `ANIM_MIN_MS` 50 in `boatradar.html`, poi di
nuovo la misura (finora non è servito: restano 500 e 16). Headless e senza GPU i numeri servono a confrontare due
versioni sulla stessa macchina.

### Misura alternata (dal 2026-11-27)

| Data | Versione | Scenario | Animazione | Marker | Animate / in moto | fps | Ridisegni/s: dati · animatore · altri | Ridisegno animatore p50 / p95 / max ms (campioni) | Ridisegno dati p95 ms | Long task > 50 ms fuori dai dati (max ms) · in tutto, risposte | Fotogrammi / risvegli del ciclo al s | Passi/s / setLatLng/s | Passo p95 ms | Scelta ms | loadLocations ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-11-27 | dopo correzioni revisione (51cac37+modifiche) | mondo z3 | spenta | 6000 | 0 / 0 | 59.6 | 0.1 · 0 · 0 | – (0) | 26.6 | 0 (max 0) · 3 (max 90), 4 risposte | 0 / 0 | 0 / 0 | 0 | 3.15 | 56.35 (IQR 16.1, 10 giri) |
| 2026-11-27 | dopo correzioni revisione (51cac37+modifiche) | mondo z3 | accesa | 6000 | 500 / 3578 | 59.8 | 0.1 · 0 · 0 | – (0) | 16.3 | 0 (max 0) · 2 (max 54), 4 risposte | 1.9 / 1.3 | 1 / 0 | 0.75 | 6.35 | 46.8 (IQR 25.5, 10 giri) |
| 2026-11-27 | dopo correzioni revisione (51cac37+modifiche) | Rotterdam z9 | spenta | 1437 | 0 / 0 | 60.1 | 0.1 · 0 · 0 | – (0) | 4.1 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 2.05 | 13.15 (IQR 3.6, 10 giri) |
| 2026-11-27 | dopo correzioni revisione (51cac37+modifiche) | Rotterdam z9 | accesa | 1437 | 500 / 848.5 | 60.2 | 0.1 · 1.1 · 0 | 3.5 / 5.9 / 7.8 (23) | 4.6 | 0 (max 0) · 0 (max 0), 4 risposte | 2.1 / 1 | 0.9 / 25.5 | 1.2 | 2.8 | 10.15 (IQR 4.3, 10 giri) |
| 2026-11-27 | dopo correzioni revisione (51cac37+modifiche) | Rotterdam z13 | spenta | 320 | 0 / 0 | 60.2 | 0.1 · 0 · 0 | – (0) | 1.1 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 1.1 | 3.5 (IQR 2.4, 10 giri) |
| 2026-11-27 | dopo correzioni revisione (51cac37+modifiche) | Rotterdam z13 | accesa | 319.5 | 57.5 / 57.5 | 60.1 | 0.1 · 1.8 · 0 | 0.4 / 0.6 / 1.2 (37) | 0.8 | 0 (max 0) · 0 (max 0), 4 risposte | 2.4 / 2.1 | 1.9 / 40.8 | 0.6 | 0.3 | 4.35 (IQR 2, 10 giri) |
| 2026-11-29 | prima punto 16 (3ff9a39+modifiche) | mondo z3 | spenta | 6000 | 0 / 0 | 59.7 | 0.1 · 0 · 0 | – (0) | 20.8 | 0 (max 0) · 2 (max 74), 4 risposte | 0 / 0 | 0 / 0 | 0 | 3.25 | 58.75 (IQR 44.7, 10 giri) |
| 2026-11-29 | prima punto 16 (3ff9a39+modifiche) | mondo z3 | accesa | 6000 | 500 / 3578 | 59.4 | 0.1 · 0 · 0 | – (0) | 20.1 | 0 (max 0) · 3 (max 105), 4 risposte | 1.5 / 1.1 | 0.9 / 0 | 0.8 | 3.4 | 48.4 (IQR 14.8, 10 giri) |
| 2026-11-29 | prima punto 16 (3ff9a39+modifiche) | Rotterdam z9 | spenta | 1437 | 0 / 0 | 60.1 | 0.1 · 0 · 0 | – (0) | 5.3 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 1.75 | 13.15 (IQR 9.7, 10 giri) |
| 2026-11-29 | prima punto 16 (3ff9a39+modifiche) | Rotterdam z9 | accesa | 1437 | 500 / 846 | 60.1 | 0.1 · 1.1 · 0 | 3.4 / 14.2 / 14.5 (23) | 3.4 | 0 (max 0) · 0 (max 0), 4 risposte | 2 / 1 | 0.9 / 27.7 | 1.4 | 3.95 | 11.3 (IQR 7, 10 giri) |
| 2026-11-29 | prima punto 16 (3ff9a39+modifiche) | Rotterdam z13 | spenta | 320 | 0 / 0 | 60.2 | 0.1 · 0 · 0 | – (0) | 1.2 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 2.5 | 4.85 (IQR 3.1, 10 giri) |
| 2026-11-29 | prima punto 16 (3ff9a39+modifiche) | Rotterdam z13 | accesa | 319.5 | 57.5 / 57.5 | 60.1 | 0.1 · 1.9 · 0 | 0.4 / 0.5 / 0.5 (38) | 1.2 | 0 (max 0) · 0 (max 0), 4 risposte | 2.4 / 2.1 | 1.9 / 41.6 | 0.65 | 0.45 | 3.95 (IQR 1.3, 10 giri) |
| 2026-11-29 | prima punto 16 (3ff9a39+modifiche) | Rotterdam z15 | spenta | 34.5 | 0 / 0 | 60 | 0.1 · 0 · 0 | – (0) | 0.2 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 2.05 | 1.25 (IQR 1.4, 10 giri) |
| 2026-11-29 | prima punto 16 (3ff9a39+modifiche) | Rotterdam z15 | accesa | 34.5 | 2 / 2 | 60.1 | 0.1 · 4.6 · 0 | 0.1 / 0.2 / 0.2 (92) | 0.2 | 0 (max 0) · 0 (max 0), 4 risposte | 9.6 / 7.2 | 7.4 / 5.3 | 0.2 | 0.15 | 0.9 (IQR 0.7, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (8e98ce9+modifiche) | mondo z3 | spenta | 6000 | 0 / 0 | 59.5 | 0.1 · 0 · 0 | – (0) | 7 | 0 (max 0) · 3 (max 74), 4 risposte | 0 / 0 | 0 / 0 | 0 | 5.3 | 68.3 (IQR 12.5, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (8e98ce9+modifiche) | mondo z3 | accesa | 6000 | 500 / 3578 | 59.6 | 0.1 · 0 · 0 | – (0) | 9.8 | 0 (max 0) · 3 (max 126), 4 risposte | 1.6 / 1.2 | 1 / 0 | 0.9 | 6.95 | 48.5 (IQR 11.8, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (8e98ce9+modifiche) | Rotterdam z9 | spenta | 1437 | 0 / 0 | 60.1 | 0.1 · 0 · 0 | – (0) | 6.4 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 3.45 | 11.95 (IQR 11.6, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (8e98ce9+modifiche) | Rotterdam z9 | accesa | 1437 | 500 / 853 | 60.1 | 0.1 · 1 · 0 | 5.7 / 9.1 / 9.2 (21) | 9.6 | 0 (max 0) · 0 (max 0), 4 risposte | 1.9 / 1 | 0.9 / 27 | 1.95 | 3.2 | 14 (IQR 3.8, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (8e98ce9+modifiche) | Rotterdam z13 | spenta | 320 | 0 / 0 | 60.2 | 0.1 · 0 · 0 | – (0) | 1.1 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 1.85 | 3.9 (IQR 2.4, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (8e98ce9+modifiche) | Rotterdam z13 | accesa | 319.5 | 57.5 / 57.5 | 60.2 | 0.1 · 1.8 · 0 | 0.4 / 0.6 / 0.8 (37) | 1.3 | 0 (max 0) · 0 (max 0), 4 risposte | 2.8 / 2.1 | 1.8 / 40.4 | 1.8 | 0.3 | 3.35 (IQR 2.2, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (8e98ce9+modifiche) | Rotterdam z15 | spenta | 34.5 | 0 / 0 | 60.1 | 0.1 · 0 · 0 | – (0) | 0.2 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 0.2 | 1.65 (IQR 2.2, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (8e98ce9+modifiche) | Rotterdam z15 | accesa | 34.5 | 2 / 2 | 60.1 | 0.1 · 4.4 · 0 | 0.1 / 0.2 / 0.2 (89) | 0.2 | 0 (max 0) · 0 (max 0), 4 risposte | 9.1 / 7.3 | 7.5 / 5.3 | 0.15 | 0.05 | 1.6 (IQR 0.8, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (8e98ce9+modifiche) | Rotterdam z13 vettori | spenta | 318 | 0 / 0 | 60.2 | 0.1 · 0 · 0 | – (0) | 1.9 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 0.1 | 8.4 (IQR 6.6, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (8e98ce9+modifiche) | Rotterdam z13 vettori | accesa | 316.5 | 57.5 / 57.5 | 60.2 | 0.1 · 1.7 · 0 | 1.1 / 1.6 / 1.7 (34) | 1.7 | 0 (max 0) · 0 (max 0), 4 risposte | 2.9 / 2.1 | 1.9 / 41 | 0.7 | 0.2 | 9.9 (IQR 3, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (ripetizione) (8e98ce9+modifiche) | mondo z3 | spenta | 6000 | 0 / 0 | 59.9 | 0.1 · 0 · 0 | – (0) | 9.7 | 0 (max 0) · 2 (max 69), 4 risposte | 0 / 0 | 0 / 0 | 0 | 5.15 | 83.45 (IQR 73.2, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (ripetizione) (8e98ce9+modifiche) | mondo z3 | accesa | 6000 | 500 / 3578 | 59.2 | 0.1 · 0 · 0 | – (0) | 15.5 | 0 (max 0) · 4 (max 142), 4 risposte | 1.7 / 1.2 | 1 / 0 | 0.8 | 3.85 | 55.5 (IQR 19.6, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (ripetizione) (8e98ce9+modifiche) | Rotterdam z9 | spenta | 1437 | 0 / 0 | 60.1 | 0.1 · 0 · 0 | – (0) | 6.2 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 3.65 | 16.5 (IQR 5.6, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (ripetizione) (8e98ce9+modifiche) | Rotterdam z9 | accesa | 1437 | 500 / 846 | 60.2 | 0.1 · 1.1 · 0 | 4.4 / 6.4 / 7.4 (23) | 4.3 | 0 (max 0) · 0 (max 0), 4 risposte | 2 / 1 | 0.9 / 26.6 | 1.3 | 2.8 | 14.5 (IQR 9.9, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (ripetizione) (8e98ce9+modifiche) | Rotterdam z13 | spenta | 320 | 0 / 0 | 60.1 | 0.1 · 0 · 0 | – (0) | 0.9 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 0.65 | 3.95 (IQR 1.6, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (ripetizione) (8e98ce9+modifiche) | Rotterdam z13 | accesa | 319.5 | 57.5 / 57.5 | 60.2 | 0.1 · 1.7 · 0 | 0.4 / 0.7 / 1.4 (35) | 0.7 | 0 (max 0) · 0 (max 0), 4 risposte | 2.8 / 2.1 | 1.9 / 42.3 | 1.6 | 0.45 | 3.7 (IQR 1.6, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (ripetizione) (8e98ce9+modifiche) | Rotterdam z15 | spenta | 34.5 | 0 / 0 | 60.2 | 0.1 · 0 · 0 | – (0) | 0.2 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 0.1 | 1 (IQR 1.6, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (ripetizione) (8e98ce9+modifiche) | Rotterdam z15 | accesa | 34.5 | 2 / 2 | 60.2 | 0.1 · 4.6 · 0 | 0.1 / 0.2 / 0.2 (92) | 0.3 | 0 (max 0) · 0 (max 0), 4 risposte | 9.4 / 7.2 | 7.5 / 5.3 | 0.15 | 0.05 | 1.15 (IQR 0.8, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (ripetizione) (8e98ce9+modifiche) | Rotterdam z13 vettori | spenta | 318 | 0 / 0 | 60 | 0.1 · 0 · 0 | – (0) | 2.2 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 0.1 | 7.55 (IQR 6, 10 giri) |
| 2026-11-29 | dopo punti 16, 14, 18, 15, 64 (ripetizione) (8e98ce9+modifiche) | Rotterdam z13 vettori | accesa | 316.5 | 57.5 / 57.5 | 60.1 | 0.1 · 1.8 · 0 | 0.9 / 1.5 / 3.1 (37) | 1.5 | 0 (max 0) · 0 (max 0), 4 risposte | 2.5 / 2.1 | 1.8 / 40.4 | 0.7 | 0.3 | 8.4 (IQR 4, 10 giri) |
| 2026-11-29 | dopo correzioni della revisione del lotto A (f0460ce+modifiche) | mondo z3 | spenta | 6000 | 0 / 0 | 60 | 0.1 · 0 · 0 | – (0) | 5.3 | 0 (max 0) · 1 (max 65), 3 risposte | 0 / 0 | 0 / 0 | 0 | 5.55 | 56.3 (IQR 31.7, 10 giri) |
| 2026-11-29 | dopo correzioni della revisione del lotto A (f0460ce+modifiche) | mondo z3 | accesa | 6000 | 500 / 3578 | 59.6 | 0.1 · 0 · 0 | – (0) | 8.8 | 0 (max 0) · 2 (max 111), 4 risposte | 1.7 / 1.2 | 0.9 / 0 | 0.8 | 9.35 | 48.05 (IQR 15.2, 10 giri) |
| 2026-11-29 | dopo correzioni della revisione del lotto A (f0460ce+modifiche) | Rotterdam z9 | spenta | 1437 | 0 / 0 | 60.2 | 0.1 · 0 · 0 | – (0) | 7 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 3.25 | 14 (IQR 5.3, 10 giri) |
| 2026-11-29 | dopo correzioni della revisione del lotto A (f0460ce+modifiche) | Rotterdam z9 | accesa | 1437 | 500 / 853 | 60.2 | 0.1 · 1.1 · 0 | 5.3 / 7.4 / 7.4 (22) | 5.6 | 0 (max 0) · 0 (max 0), 4 risposte | 2.1 / 1 | 0.9 / 27.7 | 1.2 | 1.2 | 13.3 (IQR 6.3, 10 giri) |
| 2026-11-29 | dopo correzioni della revisione del lotto A (f0460ce+modifiche) | Rotterdam z13 | spenta | 320 | 0 / 0 | 60.2 | 0.1 · 0 · 0 | – (0) | 1.3 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 0.8 | 3.05 (IQR 2.3, 10 giri) |
| 2026-11-29 | dopo correzioni della revisione del lotto A (f0460ce+modifiche) | Rotterdam z13 | accesa | 319.5 | 58 / 58 | 60.2 | 0.1 · 1.7 · 0 | 0.4 / 0.6 / 0.7 (35) | 1.2 | 0 (max 0) · 0 (max 0), 4 risposte | 2.3 / 2.1 | 1.9 / 41 | 0.4 | 0.25 | 6.6 (IQR 3.7, 10 giri) |
| 2026-11-29 | dopo correzioni della revisione del lotto A (f0460ce+modifiche) | Rotterdam z15 | spenta | 34.5 | 0 / 0 | 60.2 | 0.1 · 0 · 0 | – (0) | 0.2 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 0.05 | 1.55 (IQR 1.7, 10 giri) |
| 2026-11-29 | dopo correzioni della revisione del lotto A (f0460ce+modifiche) | Rotterdam z15 | accesa | 34.5 | 2 / 2 | 60.2 | 0.1 · 4.5 · 0 | 0.1 / 0.2 / 0.2 (89) | 0.2 | 0 (max 0) · 0 (max 0), 4 risposte | 9.4 / 7.3 | 7.5 / 5.4 | 0.2 | 0.05 | 0.9 (IQR 0.6, 10 giri) |
| 2026-11-29 | revisione lotto A (media-3) (e10e85a+modifiche) | Rotterdam z9 | spenta | 1437 | 0 / 0 | 60.2 | 0 · 0 · 0 | – (0) | 3.6 | 0 (max 0) · 0 (max 0), 2 risposte | 0 / 0 | 0 / 0 | 0 | 2.7 | 19.8 (IQR 14.7, 10 giri) |
| 2026-11-29 | revisione lotto A (media-3) (e10e85a+modifiche) | Rotterdam z9 | accesa | 1437 | 500 / 839 | 60.1 | 0 · 1.1 · 0 | 4.5 / 6.2 / 6.4 (22) | 4.8 | 0 (max 0) · 0 (max 0), 3 risposte | 2.1 / 1 | 0.9 / 26.9 | 1 | 2.15 | 11.55 (IQR 5.1, 10 giri) |
| 2026-11-29 | revisione lotto A (media-3) (e10e85a+modifiche) | Genova z9 fantasmi | spenta | 1527 | 0 / 0 | 60.1 | 0.1 · 0 · 0 | – (0) | 4.9 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 2.75 | 13.6 (IQR 4.4, 10 giri) |
| 2026-11-29 | revisione lotto A (media-3) (e10e85a+modifiche) | Genova z9 fantasmi | accesa | 1527 | 500 / 917 | 60.1 | 0.1 · 1 · 0 | 4.1 / 6.1 / 6.1 (20) | 5 | 0 (max 0) · 0 (max 0), 4 risposte | 2.4 / 1 | 0.9 / 25 | 1.2 | 2.45 | 10.15 (IQR 2.5, 10 giri) |
| 2026-11-30 | prima delle etichette (a39d57b) | Rotterdam z13 etichette spente | accesa | 319.5 | 57.5 / 57.5 | 60.2 | 0.1 · 1.2 · 0 | 0.3 / 0.5 / 0.6 (24) | 1.1 | 0 (max 0) · 0 (max 0), 3 risposte | 2.4 / 2.2 | 1.9 / 25.4 | 0.5 | 0.35 | 3.5 (IQR 1.8, 10 giri) |
| 2026-11-30 | prima delle etichette (a39d57b) | Rotterdam z13 etichette accese | accesa | 319 | 57 / 57 | 59.7 | 0.1 · 1.8 · 0 | 0.4 / 0.6 / 0.6 (36) | 1.4 | 0 (max 0) · 0 (max 0), 4 risposte | 2.3 / 2.1 | 1.8 / 39.4 | 0.35 | 0.25 | 3.3 (IQR 2.6, 10 giri) |
| 2026-11-30 | prima delle etichette (a39d57b) | Rotterdam z15 etichette spente | accesa | 33.5 | 3 / 3 | 60.2 | 0.1 · 4.3 · 0 | 0.1 / 0.2 / 0.3 (87) | 0.2 | 0 (max 0) · 0 (max 0), 4 risposte | 6.3 / 5.1 | 5.1 / 6.8 | 0.15 | 0.05 | 1.1 (IQR 2.1, 10 giri) |
| 2026-11-30 | prima delle etichette (a39d57b) | Rotterdam z15 etichette accese | accesa | 35 | 3.5 / 3.5 | 60 | 0.1 · 5.5 · 0 | 0.1 / 0.2 / 0.2 (110) | 0.1 | 0 (max 0) · 0 (max 0), 4 risposte | 6.8 / 5.4 | 5.5 / 9.5 | 0.15 | 0.05 | 1.2 (IQR 0.9, 10 giri) |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | mondo z3 | spenta | 6000 | 0 / 0 | 59.6 | 0.1 · 0 · 0 | – (0) | 10 | 0 (max 0) · 2 (max 71), 4 risposte | 0 / 0 | 0 / 0 | 0 | 3.5 | 54.75 (IQR 26, 10 giri) |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | mondo z3 | accesa | 6000 | 500 / 3578 | 59.9 | 0.1 · 0 · 0 | – (0) | 5.4 | 0 (max 0) · 1 (max 58), 4 risposte | 2.1 / 1.2 | 1 / 0 | 0.85 | 3.3 | 43.85 (IQR 8.8, 10 giri) |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z9 | spenta | 1437 | 0 / 0 | 59.9 | 0.1 · 0 · 0 | – (0) | 4.9 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 1.85 | 9.9 (IQR 6, 10 giri) |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z9 | accesa | 1437 | 500 / 853 | 59.9 | 0.1 · 1.1 · 0 | 4.6 / 8.2 / 9.1 (21) | 5.8 | 0 (max 0) · 0 (max 0), 4 risposte | 1.9 / 1.2 | 1 / 29.5 | 2.45 | 2.45 | 11.9 (IQR 5.5, 10 giri) |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z13 | spenta | 320 | 0 / 0 | 60.2 | 0.1 · 0 · 0 | – (0) | 1.8 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 0.65 | 4.45 (IQR 1.2, 10 giri) |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z13 | accesa | 319.5 | 57.5 / 57.5 | 60.2 | 0.1 · 1.8 · 0.4 | 0.8 / 1.2 / 1.2 (37) | 1.2 | 0 (max 0) · 0 (max 0), 4 risposte | 2.4 / 2.1 | 1.8 / 40.7 | 0.45 | 0.25 | 3.75 (IQR 2.2, 10 giri) |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z15 | spenta | 34.5 | 0 / 0 | 60.2 | 0.1 · 0 · 0 | – (0) | 0.3 | 0 (max 0) · 0 (max 0), 4 risposte | 0 / 0 | 0 / 0 | 0 | 0.15 | 1 (IQR 1, 10 giri) |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z15 | accesa | 34.5 | 2 / 2 | 60.1 | 0.1 · 4.5 · 0 | 0.1 / 0.2 / 0.6 (91) | 0.2 | 0 (max 0) · 0 (max 0), 4 risposte | 9.3 / 7.2 | 7.5 / 5.3 | 0.15 | 0.05 | 0.8 (IQR 0.6, 10 giri) |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z13 etichette spente | accesa | 318 | 57.5 / 57.5 | 60.1 | 0.1 · 1.5 · 0 | 0.4 / 0.8 / 0.8 (31) | 1.1 | 0 (max 0) · 0 (max 0), 4 risposte | 2.2 / 2 | 1.8 / 33.1 | 0.4 | 0.2 | 4.95 (IQR 0.8, 10 giri) |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z13 etichette accese | accesa | 316.5 | 57.5 / 57.5 | 60.2 | 0.1 · 1.9 · 0.3 | 1 / 1.6 / 1.8 (38) | 1.5 | 0 (max 0) · 0 (max 0), 4 risposte | 2.5 / 2.1 | 1.9 / 40.9 | 0.45 | 0.2 | 3.35 (IQR 0.8, 10 giri) |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z15 etichette spente | accesa | 30 | 3 / 3 | 59.9 | 0.1 · 6 · 0 | 0.1 / 0.2 / 0.2 (121) | 0.2 | 0 (max 0) · 0 (max 0), 4 risposte | 7.7 / 6.6 | 6.7 / 8.9 | 0.2 | 0 | 1.15 (IQR 1.3, 10 giri) |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z15 etichette accese | accesa | 29.5 | 3 / 3 | 60.1 | 0.1 · 7.2 · 0 | 0.1 / 0.2 / 0.3 (144) | 0.1 | 0 (max 0) · 0 (max 0), 4 risposte | 9.6 / 6.9 | 7.2 / 10.4 | 0.2 | 0.1 | 0.7 (IQR 0.3, 10 giri) |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Genova z9 fantasmi | spenta | 1527 | 0 / 0 | 60.2 | 0 · 0 · 0 | – (0) | – | 0 (max 0) · 0 (max 0), 0 risposte | 0 / 0 | 0 / 0 | 0 | 1.85 | 16.45 (IQR 5.8, 10 giri) |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Genova z9 fantasmi | accesa | 1527 | 500 / 907 | 60.2 | 0 · 1.2 · 0 | 3.3 / 6.3 / 6.6 (24) | – | 0 (max 0) · 0 (max 0), 0 risposte | 2.1 / 1 | 0.9 / 25.7 | 1.05 | 2.3 | 10.25 (IQR 4.4, 10 giri) |
| 2026-12-01 | prima della revisione (665b1a8) | Rotterdam z13 etichette spente | accesa | 319.5 | 57 / 57 | 60.1 | 0 · 1.1 · 0 | 0.4 / 0.6 / 0.7 (23) | 0.8 | 0 (max 0) · 0 (max 0), 3 risposte | 2.3 / 2 | 1.8 / 23.3 | 0.55 | 0.35 | 5.05 (IQR 2.3, 10 giri) |
| 2026-12-01 | prima della revisione (665b1a8) | Rotterdam z13 etichette accese | accesa | 319 | 57 / 57 | 60.2 | 0.1 · 1.9 · 0.4 | 0.8 / 1.2 / 1.3 (38) | 2.6 | 0 (max 0) · 0 (max 0), 4 risposte | 3.4 / 2 | 1.9 / 40.8 | 0.45 | 0.3 | 3.4 (IQR 0.9, 10 giri) |
| 2026-12-01 | prima della revisione (665b1a8) | Rotterdam z15 etichette spente | accesa | 33.5 | 3 / 3 | 60.2 | 0 · 3.6 · 0 | 0.1 / 0.2 / 2.2 (72) | 0.1 | 0 (max 0) · 0 (max 0), 3 risposte | 6.6 / 4.9 | 5 / 6.7 | 0.2 | 0.1 | 1.15 (IQR 0.9, 10 giri) |
| 2026-12-01 | prima della revisione (665b1a8) | Rotterdam z15 etichette accese | accesa | 35 | 4 / 4 | 60.1 | 0.1 · 4 · 0 | 0.1 / 0.2 / 0.3 (80) | 0.2 | 0 (max 0) · 0 (max 0), 4 risposte | 7.2 / 5.3 | 5.4 / 9.4 | 0.2 | 0.05 | 1.1 (IQR 0.7, 10 giri) |
| 2026-12-01 | prima della revisione (665b1a8) | Rotterdam z10 selezionata etichette spente | accesa | 1428 | 500 / 845 | 60.1 | 0.1 · 1.1 · 0 | 3.2 / 7.8 / 13.4 (23) | 5.3 | 0 (max 0) · 0 (max 0), 6 risposte | 1.3 / 1.3 | 0.9 / 32 | 1.1 | 2 | 13.7 (IQR 10, 10 giri) |
| 2026-12-01 | prima della revisione (665b1a8) | Rotterdam z10 selezionata etichette accese | accesa | 1428 | 500 / 852 | 60.1 | 0.1 · 1.3 · 0 | 3.7 / 6.4 / 7 (25) | 5.6 | 0 (max 0) · 0 (max 0), 6 risposte | 2 / 1.1 | 1 / 56.2 | 1.3 | 2.7 | 12 (IQR 5, 10 giri) |
| 2026-12-01 | revisione etichette (media-4) (665b1a8+modifiche) | Rotterdam z13 etichette spente | accesa | 319.5 | 57.5 / 57.5 | 60.2 | 0.1 · 1.1 · 0 | 0.4 / 0.8 / 3.7 (22) | 1.3 | 0 (max 0) · 0 (max 0), 4 risposte | 2.6 / 2 | 1.8 / 23.2 | 0.5 | 0.85 | 4.6 (IQR 4, 10 giri) |
| 2026-12-01 | revisione etichette (media-4) (665b1a8+modifiche) | Rotterdam z13 etichette accese | accesa | 319 | 57 / 57 | 60.2 | 0.1 · 1.9 · 0.5 | 0.9 / 1.3 / 1.6 (38) | 2.1 | 0 (max 0) · 0 (max 0), 4 risposte | 3.2 / 2.1 | 1.9 / 40.6 | 0.4 | 0.15 | 3.3 (IQR 3, 10 giri) |
| 2026-12-01 | revisione etichette (media-4) (665b1a8+modifiche) | Rotterdam z15 etichette spente | accesa | 33.5 | 3 / 3 | 60.1 | 0.1 · 2.9 · 0 | 0.1 / 0.2 / 0.2 (58) | 0.2 | 0 (max 0) · 0 (max 0), 4 risposte | 6.2 / 5 | 5 / 6.8 | 0.2 | 0.05 | 1.1 (IQR 0.8, 10 giri) |
| 2026-12-01 | revisione etichette (media-4) (665b1a8+modifiche) | Rotterdam z15 etichette accese | accesa | 35 | 4 / 4 | 60.1 | 0.1 · 2.7 · 0 | 0.1 / 0.2 / 0.3 (54) | 0.2 | 0 (max 0) · 0 (max 0), 4 risposte | 7.2 / 5.4 | 5.5 / 9.6 | 0.15 | 0.05 | 0.85 (IQR 0.4, 10 giri) |
| 2026-12-01 | revisione etichette (media-4) (665b1a8+modifiche) | Rotterdam z10 selezionata etichette spente | accesa | 1428 | 500 / 845 | 60.2 | 0.1 · 1.2 · 0 | 2.7 / 5.9 / 5.9 (25) | 3.5 | 0 (max 0) · 0 (max 0), 6 risposte | 1.3 / 1.3 | 1 / 29.3 | 1.05 | 1.85 | 17.2 (IQR 12.5, 10 giri) |
| 2026-12-01 | revisione etichette (media-4) (665b1a8+modifiche) | Rotterdam z10 selezionata etichette accese | accesa | 1428 | 500 / 845 | 60.2 | 0.1 · 1.2 · 0 | 3.7 / 5.8 / 5.9 (25) | 5.4 | 0 (max 0) · 0 (max 0), 6 risposte | 1.3 / 1.1 | 0.9 / 55.7 | 3.5 | 2.55 | 14.4 (IQR 6.9, 10 giri) |
<!-- nuove righe della pagina (misura alternata) sopra questa linea -->

Nota (2026-11-27, dopo le correzioni della revisione): soglie rispettate con il codice corretto, senza toccare
`ANIM_MAX` né `ANIM_MIN_MS`. A zoom 3 l'animatore non causa ridisegni (0 campioni: niente sotto mezzo pixel si sposta)
e il ciclo fa 1,3-1,9 fotogrammi al secondo invece di 60 (risvegli con `setTimeout`). I ridisegni dei dati a zoom 3
(16-27 ms p95) sono gli stessi ad animazione spenta e accesa. A Rotterdam z9 i `setLatLng`/s dei passi (25,5) sono più
alti della misura precedente (0,4): dipendono da quante navi superano mezzo pixel nella finestra di 10 s, cioè da quando
arrivano i fix nuovi; il codice di 51cac37 misurato a mano per 15 s con l'arrivo di fix nuovi ne fa 8,5/s. Il costo resta
nei ridisegni dell'animatore (1,1/s, p95 5,9 ms), entro le soglie.

Nota (2026-11-29, lotto A: simboli per zoom e lunghezza, vettori di rotta, sagome; punti 16, 14, 18, 15, 64). Server
(`carico.js`, tabella «Risultati»): `length` in ogni nave della vista pesa +4,9 % non compresso (mondo 1550,5 → 1626,6
KB, porto 366 → 384,1 KB; navi tutte di classe A, quindi senza `cls`), il gzip resta uguale (254,8 → 254,1 KB). Pagina:
due scenari nuovi, «Rotterdam z15» (sagome: finché la vista non porta `dim`, lotto C, `misura-pagina.sh` mette nei dati
statici le dimensioni di `carico.js`; 34-35 sagome su 34-35 navi) e, con `MISURA_VETTORI=1`, «Rotterdam z13 vettori»
(vettori di rotta di tutte le navi). Soglie rispettate in entrambe le misure «dopo»: ridisegni dell'animatore a zoom 13
p95 0,6-0,7 ms (con i vettori 1,5-1,6 ms), a zoom 15 0,2 ms, nel mondo nessuno; a zoom 3 il ridisegno dei dati scende da
20 ms a 7-15 ms (da lontano punti piccoli invece di frecce).
**Punto 55 (atlante dei simboli): non serve.** Criterio del piano: «Ridisegno dati p95» oltre 33 ms nel mondo z3 o oltre
8 ms a Rotterdam z9, o una soglia dell'animatore che non regge. La prima misura «dopo» aveva Rotterdam z9 a 9,6 ms
(animazione accesa) contro 3,4-5,3 ms prima: è il massimo di 4 campioni (un ridisegno dei dati per misura) con la macchina
carica (altri processi, carico medio 2,6). La ripetizione a macchina scarica (carico 1,0) dà 6,2 e 4,3 ms, e una prova a
parte (40 ridisegni completi del canvas per versione, 1437 navi a Rotterdam z9) dà la stessa mediana per il codice di
prima e quello nuovo (3,5-4,9 ms contro 4,1-4,4 ms). Il 55 resta pronto se una misura futura supera le soglie in modo
ripetuto.

Revisione del lotto A (punto 10): la prova dei ridisegni completi ora è ripetibile, in `tools/misura-pagina.sh` (prima
degli scenari, `MISURA_RIDISEGNI` ridisegni completi del canvas con `renderer._redraw()` senza `_redrawBounds`, ad
animazione spenta). Per confrontare due versioni sulla stessa macchina, la pagina di prima da un worktree:

```
git worktree add --detach /tmp/prima <commit di prima>
ln -s "$PWD/node_modules" /tmp/prima/node_modules
MISURA_DIR=/tmp/prima MISURA_SOLO_RIDISEGNI=1 bash tools/misura-pagina.sh --registra "prima …"
MISURA_SOLO_RIDISEGNI=1 bash tools/misura-pagina.sh --registra "dopo …"
git worktree remove /tmp/prima
```

Misura del 2026-11-29 (due ripetizioni alternate, tabella sotto): prima del lotto A è `main_claude` ff6da3d (lotto B,
frecce a ogni zoom), dopo è il lotto A con le correzioni della revisione. A mondo z3 il ridisegno completo scende da
16,9-21,7 a 5,0-5,5 ms di mediana (p95 25,5-25,7 → 8,9-13,1 ms: sotto zoom 6 i simboli sono punti); a Rotterdam z9 resta
uguale (mediana 3,8-6,0 → 3,7-6,2 ms, p95 5,2-7,2 → 4,3-7,9 ms, sotto gli 8 ms della soglia); a Rotterdam z15 con 31 sagome
0,1 ms. Le altre due cifre chieste dalla revisione:

- `loadLocations` a mondo z3 (mediana di 10 giri, misura alternata della pagina): prima del punto 16 58,75 ms spenta /
  48,4 accesa; dopo i punti 16-64 68,3 / 48,5 e, ripetuta, 83,45 / 55,5 (IQR 73,2 nella ripetizione: macchina carica);
  dopo le correzioni della revisione 56,3 / 48,05 (IQR 31,7 / 15,2). Nessun aumento stabile oltre lo scarto fra le misure.
- Server, vista mondo p95 (`tools/carico.js`, 30000 navi): prima del punto 16 2,3 ms e dopo i punti 16-64 5,3 ms, entrambe
  senza `--expose-gc` (memoria e tempi meno stabili); con `--expose-gc` prima delle correzioni 1,6 ms (0,62 MB ogni 1000
  navi) e dopo 1,5 ms (0,55 MB ogni 1000 navi: le dimensioni in un intero, punto 3 della revisione). Mediana 0,8 ms in
  entrambe.

Quindi il punto 55 resta non necessario.

| Data | Versione | Scenario | Marker | Ridisegni | Ridisegno completo mediana / p95 / max ms |
|---|---|---|---|---|---|
| 2026-11-29 | prima del lotto A, ripetizione 1 (ff6da3d) | mondo z3 | 6000 (0 sagome) | 40 | 16.9 / 25.5 / 41.8 |
| 2026-11-29 | prima del lotto A, ripetizione 1 (ff6da3d) | Rotterdam z9 | 1437 (0 sagome) | 40 | 6 / 7.2 / 21.1 |
| 2026-11-29 | prima del lotto A, ripetizione 1 (ff6da3d) | Rotterdam z15 | 31 (0 sagome) | 40 | 0.1 / 0.2 / 0.2 |
| 2026-11-29 | lotto A con correzioni della revisione, ripetizione 1 (f0460ce+modifiche) | mondo z3 | 6000 (0 sagome) | 40 | 5 / 8.9 / 13.8 |
| 2026-11-29 | lotto A con correzioni della revisione, ripetizione 1 (f0460ce+modifiche) | Rotterdam z9 | 1437 (0 sagome) | 40 | 6.2 / 7.9 / 8.5 |
| 2026-11-29 | lotto A con correzioni della revisione, ripetizione 1 (f0460ce+modifiche) | Rotterdam z15 | 31 (31 sagome) | 40 | 0.1 / 0.3 / 0.5 |
| 2026-11-29 | prima del lotto A, ripetizione 2 (ff6da3d) | mondo z3 | 6000 (0 sagome) | 40 | 21.7 / 25.7 / 26.2 |
| 2026-11-29 | prima del lotto A, ripetizione 2 (ff6da3d) | Rotterdam z9 | 1437 (0 sagome) | 40 | 3.8 / 5.2 / 14.9 |
| 2026-11-29 | prima del lotto A, ripetizione 2 (ff6da3d) | Rotterdam z15 | 31 (0 sagome) | 40 | 0.1 / 0.1 / 0.2 |
| 2026-11-29 | lotto A con correzioni della revisione, ripetizione 2 (f0460ce+modifiche) | mondo z3 | 6000 (0 sagome) | 40 | 5.5 / 13.1 / 15.4 |
| 2026-11-29 | lotto A con correzioni della revisione, ripetizione 2 (f0460ce+modifiche) | Rotterdam z9 | 1437 (0 sagome) | 40 | 3.7 / 4.3 / 4.3 |
| 2026-11-29 | lotto A con correzioni della revisione, ripetizione 2 (f0460ce+modifiche) | Rotterdam z15 | 31 (31 sagome) | 40 | 0.1 / 0.4 / 0.4 |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | mondo z3 | 6000 (0 sagome) | 40 | 5.1 / 7.4 / 7.7 |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z9 | 1437 (0 sagome) | 40 | 4 / 6.9 / 8.3 |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z15 | 31 (31 sagome) | 40 | 0.1 / 0.2 / 0.2 |
<!-- nuove righe dei ridisegni completi sopra questa linea -->

### Misura precedente (una misura per stato, tutti i ridisegni)

| Data | Versione | Scenario | Animazione | Marker | Animate / in moto | fps | Ridisegni/s | Ridisegno p50 / p95 ms | Long task > 50 ms fuori dai dati (max ms) · in tutto, risposte nella misura | Passi/s / setLatLng/s | Passo p95 ms | Scelta ms | loadLocations ms |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16) (c567540+modifiche) | mondo z3 | spenta | 6000 | 0 / 0 | 59.7 | 0.1 | 17.8 / 17.8 | 0 (max 0) · 2 (max 61), 2 risposte | 0 / 0 | 0 | 8.1 | 65.3 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16) (c567540+modifiche) | mondo z3 | accesa | 6000 | 500 / 3578 | 59.8 | 0.1 | 11.4 / 11.4 | 0 (max 0) · 0 (max 0), 2 risposte | 1 / 0 | 0.7 | 3.1 | 60.6 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16) (c567540+modifiche) | Rotterdam z9 | spenta | 1437 | 0 / 0 | 60.2 | 0.1 | 3.2 / 3.2 | 0 (max 0) · 0 (max 0), 2 risposte | 0 / 0 | 0 | 0.8 | 19 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16) (c567540+modifiche) | Rotterdam z9 | accesa | 1437 | 500 / 853 | 60 | 0.5 | 2.8 / 6.6 | 0 (max 0) · 0 (max 0), 2 risposte | 0.9 / 0.4 | 1.2 | 0.8 | 7.6 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16) (c567540+modifiche) | Rotterdam z13 | spenta | 320 | 0 / 0 | 60.2 | 0 | 0 / 0 | 0 (max 0) · 0 (max 0), 1 risposte | 0 / 0 | 0 | 0.4 | 2.6 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16) (c567540+modifiche) | Rotterdam z13 | accesa | 321 | 59 / 59 | 60 | 2 | 0.4 / 1.1 | 0 (max 0) · 0 (max 0), 2 risposte | 1.9 / 44.2 | 0.6 | 0.3 | 2.2 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16), seconda misura (c567540+modifiche) | mondo z3 | spenta | 6000 | 0 / 0 | 59.6 | 0.1 | 19.8 / 19.8 | 0 (max 0) · 2 (max 68), 2 risposte | 0 / 0 | 0 | 8.4 | 64.3 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16), seconda misura (c567540+modifiche) | mondo z3 | accesa | 6000 | 500 / 3578 | 59.9 | 0.1 | 9.7 / 9.7 | 0 (max 0) · 0 (max 0), 2 risposte | 1 / 0 | 0.6 | 2 | 52.4 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16), seconda misura (c567540+modifiche) | Rotterdam z9 | spenta | 1437 | 0 / 0 | 60.2 | 0.1 | 2.7 / 2.7 | 0 (max 0) · 0 (max 0), 2 risposte | 0 / 0 | 0 | 0.5 | 13.9 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16), seconda misura (c567540+modifiche) | Rotterdam z9 | accesa | 1437 | 500 / 839 | 60.1 | 0.5 | 0.8 / 3.9 | 0 (max 0) · 0 (max 0), 2 risposte | 1 / 0.4 | 1.8 | 1.5 | 9.6 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16), seconda misura (c567540+modifiche) | Rotterdam z13 | spenta | 320 | 0 / 0 | 60.2 | 0.1 | 0.7 / 0.7 | 0 (max 0) · 0 (max 0), 2 risposte | 0 / 0 | 0 | 0.5 | 4.2 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16), seconda misura (c567540+modifiche) | Rotterdam z13 | accesa | 321 | 59 / 59 | 60.1 | 1.5 | 0.4 / 1 | 0 (max 0) · 0 (max 0), 2 risposte | 1.9 / 43.5 | 0.7 | 0.5 | 3.1 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16) (c567540+modifiche) · CPU 4× | mondo z3 | spenta | 6000 | 0 / 0 | 57.8 | 0.1 | 54.3 / 54.3 | 0 (max 0) · 2 (max 230), 2 risposte | 0 / 0 | 0 | 14 | 174.6 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16) (c567540+modifiche) · CPU 4× | mondo z3 | accesa | 6000 | 500 / 3578 | 57.7 | 0.1 | 47.5 / 47.5 | 0 (max 0) · 3 (max 213), 2 risposte | 1 / 0 | 6.1 | 13.8 | 162.6 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16) (c567540+modifiche) · CPU 4× | Rotterdam z9 | spenta | 1437 | 0 / 0 | 59.4 | 0.1 | 23 / 23 | 0 (max 0) · 2 (max 87), 2 risposte | 0 / 0 | 0 | 2.3 | 47.3 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16) (c567540+modifiche) · CPU 4× | Rotterdam z9 | accesa | 1437 | 500 / 853 | 58.4 | 0.8 | 14.6 / 38.6 | 2 (max 77) · 3 (max 106), 2 risposte | 1 / 14.8 | 6.5 | 3.9 | 56 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16) (c567540+modifiche) · CPU 4× | Rotterdam z13 | spenta | 320 | 0 / 0 | 60 | 0.1 | 4.5 / 4.5 | 0 (max 0) · 0 (max 0), 2 risposte | 0 / 0 | 0 | 3.2 | 21.8 |
| 2026-11-26 | punti 13, 63, 42 (ANIM_MAX 500, minMs 16) (c567540+modifiche) · CPU 4× | Rotterdam z13 | accesa | 321 | 59 / 59 | 60 | 2 | 2 / 7.3 | 0 (max 0) · 0 (max 0), 2 risposte | 1.9 / 43.6 | 2.2 | 1.5 | 26.4 |
| 2026-11-27 | dopo l'unione con il punto 12 (821d964+modifiche) | mondo z3 | spenta | 6000 | 0 / 0 | 59.6 | 0.1 | 22.6 / 22.6 | 0 (max 0) · 2 (max 66), 2 risposte | 0 / 0 | 0 | 3.3 | 60.1 |
| 2026-11-27 | dopo l'unione con il punto 12 (821d964+modifiche) | mondo z3 | accesa | 6000 | 500 / 3578 | 59.7 | 0.1 | 12.2 / 12.2 | 0 (max 0) · 0 (max 0), 2 risposte | 1 / 0 | 0.8 | 4.3 | 56 |
| 2026-11-27 | dopo l'unione con il punto 12 (821d964+modifiche) | Rotterdam z9 | spenta | 1437 | 0 / 0 | 60.2 | 0.1 | 3.2 / 3.2 | 0 (max 0) · 0 (max 0), 2 risposte | 0 / 0 | 0 | 0.7 | 11.1 |
| 2026-11-27 | dopo l'unione con il punto 12 (821d964+modifiche) | Rotterdam z9 | accesa | 1437 | 500 / 839 | 60 | 0.5 | 1.4 / 5.5 | 0 (max 0) · 0 (max 0), 2 risposte | 1 / 0.4 | 0.8 | 1.5 | 15.1 |
| 2026-11-27 | dopo l'unione con il punto 12 (821d964+modifiche) | Rotterdam z13 | spenta | 320 | 0 / 0 | 60.2 | 0.1 | 1 / 1 | 0 (max 0) · 0 (max 0), 2 risposte | 0 / 0 | 0 | 1.3 | 9 |
| 2026-11-27 | dopo l'unione con il punto 12 (821d964+modifiche) | Rotterdam z13 | accesa | 321 | 59 / 59 | 60.1 | 1.7 | 0.4 / 1.3 | 0 (max 0) · 0 (max 0), 2 risposte | 1.9 / 43.4 | 0.5 | 0.4 | 3.6 |
| 2026-11-27 | dopo l'unione con il punto 12, seconda misura (821d964+modifiche) | mondo z3 | spenta | 6000 | 0 / 0 | 59.7 | 0.1 | 19.3 / 19.3 | 0 (max 0) · 2 (max 61), 2 risposte | 0 / 0 | 0 | 3.4 | 78.3 |
| 2026-11-27 | dopo l'unione con il punto 12, seconda misura (821d964+modifiche) | mondo z3 | accesa | 6000 | 500 / 3578 | 59.7 | 0.1 | 13.6 / 13.6 | 0 (max 0) · 0 (max 0), 2 risposte | 1 / 0 | 0.8 | 5.3 | 53.3 |
| 2026-11-27 | dopo l'unione con il punto 12, seconda misura (821d964+modifiche) | Rotterdam z9 | spenta | 1437 | 0 / 0 | 60.1 | 0.1 | 5.2 / 5.2 | 0 (max 0) · 0 (max 0), 2 risposte | 0 / 0 | 0 | 0.4 | 9.5 |
| 2026-11-27 | dopo l'unione con il punto 12, seconda misura (821d964+modifiche) | Rotterdam z9 | accesa | 1437 | 500 / 839 | 60 | 0.5 | 1 / 14.2 | 0 (max 0) · 0 (max 0), 2 risposte | 1 / 0.4 | 1.1 | 2.6 | 7.1 |
| 2026-11-27 | dopo l'unione con il punto 12, seconda misura (821d964+modifiche) | Rotterdam z13 | spenta | 320 | 0 / 0 | 60.2 | 0.1 | 0.7 / 0.7 | 0 (max 0) · 0 (max 0), 2 risposte | 0 / 0 | 0 | 0.4 | 5.1 |
| 2026-11-27 | dopo l'unione con il punto 12, seconda misura (821d964+modifiche) | Rotterdam z13 | accesa | 321 | 59 / 59 | 60 | 2 | 0.4 / 0.8 | 0 (max 0) · 0 (max 0), 2 risposte | 1.9 / 43.1 | 0.4 | 0.2 | 4 |
| 2026-11-27 | punto 71 (pannello chiuso) (51cac37+modifiche) | mondo z3 | spenta | 6000 | 0 / 0 | 59.7 | 0.1 | 12.4 / 12.4 | 0 (max 0) · 1 (max 62), 2 risposte | 0 / 0 | 0 | 3 | 53.2 |
| 2026-11-27 | punto 71 (pannello chiuso) (51cac37+modifiche) | mondo z3 | accesa | 6000 | 500 / 3578 | 59.8 | 0.1 | 12.5 / 12.5 | 0 (max 0) · 0 (max 0), 2 risposte | 1 / 0 | 2 | 3.2 | 47.5 |
| 2026-11-27 | punto 71 (pannello chiuso) (51cac37+modifiche) | Rotterdam z9 | spenta | 1437 | 0 / 0 | 60.2 | 0.1 | 2.9 / 2.9 | 0 (max 0) · 0 (max 0), 2 risposte | 0 / 0 | 0 | 0.5 | 12.9 |
| 2026-11-27 | punto 71 (pannello chiuso) (51cac37+modifiche) | Rotterdam z9 | accesa | 1437 | 500 / 839 | 60.1 | 0.5 | 1.7 / 4.8 | 0 (max 0) · 0 (max 0), 2 risposte | 1 / 0.4 | 3.3 | 1.1 | 8.1 |
| 2026-11-27 | punto 71 (pannello chiuso) (51cac37+modifiche) | Rotterdam z13 | spenta | 320 | 0 / 0 | 60.1 | 0.1 | 0.7 / 0.7 | 0 (max 0) · 0 (max 0), 2 risposte | 0 / 0 | 0 | 0.7 | 2.4 |
| 2026-11-27 | punto 71 (pannello chiuso) (51cac37+modifiche) | Rotterdam z13 | accesa | 321 | 59 / 59 | 60 | 1.6 | 0.5 / 1 | 0 (max 0) · 0 (max 0), 2 risposte | 1.8 / 39.9 | 0.5 | 0.2 | 3.3 |
<!-- fine della misura precedente -->

Nota (2026-11-27, dopo l'unione con il punto 12): a zoom 3 l'animatore non sposta nessun marker (meno di 0,5 px,
0 `setLatLng`/s), quindi l'unico ridisegno della misura (0,1/s) è quello dei dati arrivati, presente anche ad animazione
spenta (19-24 ms, più lento che accesa): la soglia «mondo p95 ≤ 12 ms» (12,2 e 13,6 ms) misura quel ridisegno, non il
movimento. Anche la differenza di `loadLocations` a Rotterdam z9 cambia segno da una misura all'altra (+4,0, −2,4 ms).
Una prova con `ANIM_MAX` 200 e `ANIM_MIN_MS` 50 dà gli stessi due scostamenti (12,8 ms; +2,3 ms): restano 500 e 16.

Nota (2026-11-27, punto 71): le righe «punto 71 (pannello chiuso)» sono la pagina con il pannello dell'elenco chiuso
(a 1280×800 l'elenco resta spento: a ogni giro si conta solo quante navi ci sono nella vista). Unico scostamento dalle
soglie quello già noto del ridisegno dei dati arrivati a zoom 3 (12,5 ms, come 12,2 e 13,6 delle misure di prima).

### Pannello con l'elenco (punto 71)

Misura a mano (non c'è uno script) con le stesse navi sintetiche: `node tools/smoke-server.js 8942 --navi 30000` e
agent-browser (Leaflet locale come in `tools/smoke-browser.sh`), vista mondo a zoom 3 (6000 marker, 3578 nella vista).

- Ridisegno dell'elenco (`renderList`, durata in `sheet.stats.renderMs`): a 1280×800 con «Elenco» acceso, 30 chiamate
  per ordinamento con l'elenco invariato (si calcola tutto ma non si riscrive il DOM) e 30 con il DOM riscritto
  (`sheet.html = ''` prima di ogni chiamata). Soglia: < 8 ms.
- Trascinamento: a 390×844, mouse giù sulla maniglia, 500 px in su in 60 passi (1 s) e 150 px in giù in 30 passi
  (0,5 s), poi su; long task (`PerformanceObserver` «longtask») e intervalli fra i fotogrammi `requestAnimationFrame`.
  Soglia: nessun long task > 50 ms. Lo smoke (`tools/smoke-browser.sh`, telefono) controlla di nuovo i long task durante
  i suoi tre trascinamenti veri.

| Data | Versione | Misura | Risultato |
|---|---|---|---|
| 2026-11-27 | punto 71 (51cac37+modifiche) | elenco per nome, 6000 marker | invariato p50 3,3 / p95 5,4 ms · riscritto p50 4,0 / p95 4,5 / max 4,6 ms |
| 2026-11-27 | punto 71 (51cac37+modifiche) | elenco per velocità | invariato 1,7 / 2,4 ms · riscritto 2,7 / 5,4 / max 5,9 ms |
| 2026-11-27 | punto 71 (51cac37+modifiche) | elenco per ultimo segnale | invariato 5,6 / 6,2 ms · riscritto 4,9 / 6,5 / max 7,3 ms |
| 2026-11-27 | punto 71 (51cac37+modifiche) | elenco per tipo | invariato 3,4 / 4,5 ms · riscritto 2,7 / 3,2 / max 3,4 ms |
| 2026-11-27 | punto 71 (51cac37+modifiche) | trascinamento 1,5 s a 390×844, 6000 marker | 59 fps, fotogramma p95 16,8 / max 16,8 ms, nessun long task (tre prove) |
| 2026-11-27 | punto 71 (51cac37+modifiche) | smoke, tre trascinamenti veri (3,2 s) | nessun long task |

### Etichette (lotto C, media-4, punti 30, 60, 77)

I nomi accanto alle navi li disegna `ShipMarker` nel canvas delle navi (`_drawLabel`, rettangolo in `_updateBounds`);
il calcolo (`computeLabels` con `declutter` di `public/ais-logic.js`) parte dopo 50 ms di quiete, mai con la mappa in
movimento, a fine giro, a ogni scelta dell'animatore (3 s), a `moveend`, scelta e mie navi cambiate. Misura con
`tools/misura-pagina.sh` e `MISURA_ETICHETTE=1` (o `MISURA_SOLO_ETICHETTE=1`): «Rotterdam z13 etichette» e «Rotterdam z15
etichette» con l'animazione accesa, etichette spente, accese, accese, spente; le righe «… spente» e «… accese» vanno
anche nella tabella della misura alternata qui sopra.

```
MISURA_ETICHETTE=1 bash tools/misura-pagina.sh --registra "etichette (media-4)"
git clone -q --no-checkout . /tmp/prima && git -C /tmp/prima checkout -q main_claude && ln -s "$PWD/node_modules" /tmp/prima/
MISURA_DIR=/tmp/prima MISURA_SOLO_ETICHETTE=1 bash tools/misura-pagina.sh   # la versione di prima (niente #labels)
```

Soglie (piano media-4, lotto C): tempo di `computeLabels` (che contiene `declutter`; `labels.stats.times`, gli ultimi 200)
p95 ≤ 8 ms; con le etichette accese «Ridisegno dati p95» al massimo il 30 % più che spente (più 0,5 ms: sotto il
millisecondo il 30 % è rumore); ridisegni dell'animatore a zoom 13 e 15 p95 ≤ 6 ms; fps ≥ 55; nessun long task > 50 ms
fuori dalle finestre dei dati. Se il disegno del testo non regge: etichette facoltative solo da zoom 14. Web Worker per il
calcolo solo se il p95 del calcolo supera 8 ms o se un long task > 50 ms viene dal calcolo (il Worker aiuta il calcolo,
non il disegno).

| Data | Versione | Scenario | Marker | Calcoli | Calcolo etichette mediana / p95 / max ms | Etichette mostrate | Ridisegno dati p95 ms | Ridisegno animatore p95 ms (campioni) | fps |
|---|---|---|---|---|---|---|---|---|---|
| 2026-11-30 | prima delle etichette (a39d57b) | Rotterdam z13 etichette spente | 319.5 | 0 | – | 0 | 1.1 | 0.5 (24) | 60.2 |
| 2026-11-30 | prima delle etichette (a39d57b) | Rotterdam z13 etichette accese | 319 | 0 | – | 0 | 1.4 | 0.6 (36) | 59.7 |
| 2026-11-30 | prima delle etichette (a39d57b) | Rotterdam z15 etichette spente | 33.5 | 0 | – | 0 | 0.2 | 0.2 (87) | 60.2 |
| 2026-11-30 | prima delle etichette (a39d57b) | Rotterdam z15 etichette accese | 35 | 0 | – | 0 | 0.1 | 0.2 (110) | 60 |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z13 etichette spente | 318 | 9 | 0 / 0.1 / 0.1 | 0 | 1.1 | 0.8 (31) | 60.1 |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z13 etichette accese | 316.5 | 10 | 1.1 / 1.8 / 1.8 | 94.5 | 1.5 | 1.6 (38) | 60.2 |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z15 etichette spente | 30 | 9 | 0 / 0.1 / 0.1 | 0 | 0.2 | 0.2 (121) | 59.9 |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z15 etichette accese | 29.5 | 9 | 0.2 / 0.3 / 0.3 | 4 | 0.1 | 0.2 (144) | 60.1 |
| 2026-12-01 | prima della revisione (665b1a8) | Rotterdam z13 etichette spente | 319.5 | 7 | 0 / 0 / 0 | 0 | 0.8 | 0.6 (23) | 60.1 |
| 2026-12-01 | prima della revisione (665b1a8) | Rotterdam z13 etichette accese | 319 | 9 | 0.7 / 1.7 / 1.7 | 94.5 | 2.6 | 1.2 (38) | 60.2 |
| 2026-12-01 | prima della revisione (665b1a8) | Rotterdam z15 etichette spente | 33.5 | 8 | 0 / 0.1 / 0.1 | 0 | 0.1 | 0.2 (72) | 60.2 |
| 2026-12-01 | prima della revisione (665b1a8) | Rotterdam z15 etichette accese | 35 | 10 | 0.2 / 0.2 / 0.2 | 4 | 0.2 | 0.2 (80) | 60.1 |
| 2026-12-01 | prima della revisione (665b1a8) | Rotterdam z10 selezionata etichette spente | 1428 | 9 | 0 / 0.1 / 0.1 | 0 | 5.3 | 7.8 (23) | 60.1 |
| 2026-12-01 | prima della revisione (665b1a8) | Rotterdam z10 selezionata etichette accese | 1428 | 10 | 1.7 / 6 / 6 | 1 | 5.6 | 6.4 (25) | 60.1 |
| 2026-12-01 | revisione etichette (media-4) (665b1a8+modifiche) | Rotterdam z13 etichette spente | 319.5 | 9 | 0 / 0 / 0 | 0 | 1.3 | 0.8 (22) | 60.2 |
| 2026-12-01 | revisione etichette (media-4) (665b1a8+modifiche) | Rotterdam z13 etichette accese | 319 | 14 | 0.8 / 2.7 / 2.7 | 93 | 2.1 | 1.3 (38) | 60.2 |
| 2026-12-01 | revisione etichette (media-4) (665b1a8+modifiche) | Rotterdam z15 etichette spente | 33.5 | 9 | 0 / 0.1 / 0.1 | 0 | 0.2 | 0.2 (58) | 60.1 |
| 2026-12-01 | revisione etichette (media-4) (665b1a8+modifiche) | Rotterdam z15 etichette accese | 35 | 10 | 0.1 / 0.3 / 0.3 | 4 | 0.2 | 0.2 (54) | 60.1 |
| 2026-12-01 | revisione etichette (media-4) (665b1a8+modifiche) | Rotterdam z10 selezionata etichette spente | 1428 | 9 | 0 / 0 / 0 | 0 | 3.5 | 5.9 (25) | 60.2 |
| 2026-12-01 | revisione etichette (media-4) (665b1a8+modifiche) | Rotterdam z10 selezionata etichette accese | 1428 | 9 | 1.9 / 3.3 / 3.3 | 1 | 5.4 | 5.8 (25) | 60.2 |
<!-- nuove righe delle etichette sopra questa linea -->

Ridisegni completi del canvas delle navi con le etichette spente e accese (5 coppie alternate di 40, animazione spenta,
dopo due giri; soglia: mediana e p95 accese al massimo il 30 % più di spente, più 0,5 ms):

| Data | Versione | Scenario | Nomi | Ridisegni spente + accese | Ridisegno completo spente mediana / p95 / max ms | Accese mediana / p95 / max ms |
|---|---|---|---|---|---|---|
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z13 etichette | 97 | 200 + 200 | 0.7 / 1.4 / 4.7 | 1 / 1.7 / 6.9 |
| 2026-11-30 | etichette (media-4) (74102e7, pagina di a460aba) | Rotterdam z15 etichette | 3 | 200 + 200 | 0 / 0.1 / 0.2 | 0 / 0.2 / 1.5 |
| 2026-12-01 | prima della revisione (665b1a8) | Rotterdam z13 etichette | 94 | 200 + 200 | 0.6 / 1 / 4.9 | 1.5 / 1.8 / 5.5 |
| 2026-12-01 | prima della revisione (665b1a8) | Rotterdam z15 etichette | 4 | 200 + 200 | 0.1 / 0.2 / 0.8 | 0.1 / 0.2 / 4.2 |
| 2026-12-01 | revisione etichette (media-4) (665b1a8+modifiche) | Rotterdam z13 etichette | 94 | 200 + 200 | 0.7 / 1.2 / 1.7 | 1.2 / 1.8 / 7.7 |
| 2026-12-01 | revisione etichette (media-4) (665b1a8+modifiche) | Rotterdam z15 etichette | 4 | 200 + 200 | 0.1 / 0.2 / 2.7 | 0.1 / 0.2 / 0.4 |
<!-- nuove righe dei ridisegni con le etichette sopra questa linea -->

Nota (2026-11-30, punti 30, 60, 77). Righe qui sopra e nella tabella della misura alternata: la stessa macchina (2 CPU)
nella stessa sessione, prima la pagina di `main_claude` (a39d57b, `MISURA_DIR` su un clone a quel commit,
`MISURA_SOLO_ETICHETTE=1`: senza `#labels` i due stati sono uguali, fanno da riferimento) e poi la misura completa con
`MISURA_ETICHETTE=1` sulla pagina del lotto (a460aba; 74102e7 aggiunge solo gli strumenti). Tutte le soglie rispettate:
- calcolo (`computeLabels`, con `declutter`): Rotterdam z13 accese mediana 1,1 ms, p95 1,8 ms con ~95 etichette su ~317
  navi, z15 0,3 ms; da spente 0,1 ms (solo il controllo). In Node `declutter` da solo su 1500 navi a caso in 1280 × 800 px
  (`maxItems`) mediana 1,2 ms, p95 2,3 ms;
- ridisegno dati p95: z13 1,5 ms accese contro 1,1 spente (prima 1,1-1,4), z15 0,1 contro 0,2; con 4 risposte per stato è
  il massimo, quindi decidono i ridisegni completi alternati: z13 mediana 1,0 contro 0,7 ms e p95 1,7 contro 1,4 (entro
  + 30 % + 0,5 ms), z15 0 / 0,2 contro 0 / 0,1;
- animatore p95: z13 1,6 ms accese contro 0,8 spente (prima 0,5-0,6), z15 0,2 contro 0,2 (≤ 6); fps ≥ 59,9; nessun long
  task, né fuori né dentro le finestre dei dati, negli scenari delle etichette;
- sotto zoom 8 la pagina non calcola né disegna etichette: mondo z3 resta nelle soglie (ridisegno completo mediana 5,1
  ms, p95 7,4 ms; i due long task sono nelle finestre dei dati, come prima). Rotterdam z9 (mediana 4,0, p95 6,9 ms) è
  sopra zoom 8: lì non si calcolava niente solo perché mancavano selezionata e mie navi (correzione della revisione: il
  caso da 8 a 11 con una nave «sempre visibile» è lo scenario «Rotterdam z10 selezionata etichette» qui sotto).

Nota (2026-12-01, revisione del lotto C). Righe «prima della revisione (665b1a8)» (pagina del lotto prima delle
correzioni, `MISURA_DIR` su un clone a quel commit) e «revisione etichette (media-4) (665b1a8+modifiche)» (la pagina con
le correzioni, prima del commit), stessa macchina e stessa sessione, `MISURA_SOLO_ETICHETTE=1`. Scenario nuovo
«Rotterdam z10 selezionata etichette»: a zoom 10 la nave più vicina al centro selezionata, dove si calcola la sola sua
etichetta ma, prima, con tutte le navi della vista come ostacoli.
- Correzione 6: sotto zoom 12 gli ostacoli sono solo le navi entro `LABEL.near` (300 px) dalle «sempre visibili» (un
  riquadro in gradi dalla scala locale della proiezione, controllato prima di proiettare la nave). In Node (`vm`, 6000
  navi in ± 1000 px, selezionata, 300 chiamate dirette a `computeLabels`): prima mediana 5,9 ms, p95 10,0 ms con 6000
  ostacoli; dopo 1,05 / 1,3 ms con 144. Nel browser a Rotterdam z10 le 1428 navi sintetiche di `carico.js` stanno tutte
  entro 300 px dalla selezionata (controllato: 1427), quindi lo scenario non mostra il guadagno: calcolo mediana 1,7 →
  1,9 ms, p95 6,0 → 3,3 ms (10 calcoli per stato); 200 chiamate dirette 0,8 / 1,7 ms prima, 0,8-0,9 / 1,8-3,1 ms dopo,
  cioè rumore. Il guadagno c'è dove le navi della vista sono sparse, come in una vista vera a zoom 8-11.
- Correzione 4 (larghezza misurata con `measureText` una volta per testo e carattere, poi usata per il rettangolo): a
  Rotterdam z13 accese 93 etichette contro 94,5 (rettangoli più stretti o più larghi del vero di qualche px), calcolo
  mediana 0,8 ms, p95 2,7 ms (prima 0,7 / 1,7; 14 calcoli contro 9: dopo le prime immagini un calcolo in più con le
  misure); soglia di 8 ms rispettata. Ridisegni completi alternati z13 spente 0,7 / 1,2 ms, accese 1,2 / 1,8 ms (entro
  + 30 % + 0,5 ms); z15 uguali. «✓ soglie rispettate» con la pagina nuova; la pagina di prima, nella stessa sessione,
  ha superato la soglia dei ridisegni completi a z13 (mediana 1,5 contro 0,6 ms, p95 1,8 contro 1,0): con lo stesso
  codice il 30-11 era entro, quindi è rumore della macchina, non un effetto delle correzioni.
- Animatore e fps invariati (z13 accese p95 1,3 ms, z10 5,8 ms come spente 5,9; fps ≥ 60,1); nessun long task.

Storia: la prima versione disegnava il testo con `strokeText` e `fillText` a ogni ridisegno; in una misura non registrata
il «Ridisegno dati p95» a Rotterdam z13 saliva a 7,2 ms e l'animatore a 4,3-4,8 ms p95 (max 11,4): il costo era il disegno
del testo, non il calcolo. Da allora il testo si disegna una volta in un'immagine per etichetta (`labelSprite`) e ogni
ridisegno fa `drawImage` a coordinate intere.

**Web Worker: non serve.** Il piano lo vuole solo con il calcolo p95 > 8 ms o un long task > 50 ms dovuto al calcolo: il
p95 misurato è 1,8 ms (4 volte sotto; 2,7 ms dopo la revisione), anche il caso peggiore di 1500 navi resta sotto 3 ms, e nessun long task. Un
Worker aggiungerebbe un passaggio dei dati e una risposta asincrona senza togliere niente di misurabile; si riconsidera
(decisione 9 del piano, worker da un `Blob`) se una misura su un porto vero supera la soglia.

### Pile e risparmio dati (gruppo 5, lotto B, punti 78, 79)

`stackGroups` (pile di navi sovrapposte, revisione 1: niente catene, una pila è un seme e le navi libere entro 6 px da lui;
griglia di celle da 12 px con liste in array tipizzati) più `stackSpread` (pastiglie che non si toccano, riquadri di
28 × 20 px dalla pila più grande) misurati in node il 1/12/2026 su questa macchina di lavoro (condivisa, tempi rumorosi),
50 ripetizioni dopo 5 di riscaldamento, due serie:

| Caso (6.000 navi su 1280 × 800 px) | p50 | p95 | Pile | Pastiglie disegnate |
|---|---|---|---|---|
| sparse su tutta la vista | 4,5-4,8 ms | 7,0-7,3 ms | 362 | 268 |
| in un porto (400 × 300 px) | 10,3-10,5 ms | 11,4-15,1 ms | 882 | 109 |
| realistica (40 porti, 20 rotte; `test/pila-logica.test.js`) | 9,6-9,8 ms | 10,3-10,7 ms | 617 | 168 |

Il calcolo parte solo a `moveend`, a fine giro (ogni 15 s), dopo una scelta e a un cambio di filtro, con 50 ms di coda
(`requestStacks`), mai nei fotogrammi dell'animatore e mai sotto zoom 8 (`STACK.minZoom`): anche il caso del porto resta
lontano da un long task (50 ms). Il test tiene la distribuzione realistica entro 25 ms (migliore di 10 dopo 3 di
riscaldamento: soglia larga per le macchine di CI). La pastiglia si ridisegna solo quando cambiano le pile
(`stacks.drawnKey`).

Nel browser, `MISURA_SOLO_FANTASMI=1 bash tools/misura-pagina.sh` (30.000 navi di `tools/carico.js`, 1.437 marker a
Rotterdam z9 e 1.527 a Genova z9; righe con `pile N (navi, calcolo ultimo/max ms)`), prima (`MISURA_DIR` con la pagina di
6f1e8d8, senza pile) e dopo (questo lotto con la revisione), 1/12/2026, mediana delle due misure per stato:

| Scenario | Animazione | Ridisegno dati p95 prima → dopo | Ridisegno animatore p95 prima → dopo | loadLocations prima → dopo | fps | Pile (navi) | Calcolo delle pile max |
|---|---|---|---|---|---|---|---|
| Rotterdam z9 | spenta | 8,6 → 5,9 ms | – | 15,3 → 16,6 ms | 60,1 → 60,1 | 54 (≈ 292) | 9,1 ms |
| Rotterdam z9 | accesa | 5,7 → 5,5 ms | 7 → 7,6 ms | 13,9 → 15,3 ms | 60,1 → 59,9 | 54-56 (≈ 295) | 9,1 ms |
| Genova z9 fantasmi | spenta | 3,4 → 3,8 ms | – | 14,3 → 11,6 ms | 60,2 → 60,1 | 52 (≈ 315) | 10,9 ms |
| Genova z9 fantasmi | accesa | 5,8 → 5,7 ms | 5,9 → 6,7 ms | 18,6 → 12,6 ms | 60,1 → 59,9 | 52-53 (≈ 308) | 10,9 ms |

Le differenze stanno nel rumore della macchina (il p95 dei ridisegni dati «prima» di Rotterdam spenta, 8,6 ms, è sopra
quello «dopo»); nessun long task fuori dai dati, soglie rispettate. Con i soli semi, senza `stackSpread`, la stessa misura
dava a Genova z9 248 pastiglie su 1.139 navi, sovrapposte fra loro (le navi sintetiche dei porti di `carico.js` distano
in media 6 px a zoom 9): con le pastiglie separate sono 52, circa il 3 % della vista.

Risparmio dati: nessun costo di calcolo; con il risparmio acceso `periodicTick` aggiorna solo l'avviso (`viewStats.saver`)
e la sola richiesta della vista è quella di «Aggiorna quest'area» (smoke: `saver_check`).

### Intorno della nave (gruppo 5, lotto C, punti 57, 52, 50, 51, 53)

Misure in Node 22.23 su questa macchina (`node -e` con le funzioni di `public/ais-logic.js`; i casi sono anche in
`test/mari.test.js` con le soglie del piano). Tutto gira solo all'apertura della scheda e a ogni giro, per una nave.

| Cosa | Misura | Soglia |
|---|---|---|
| `vendor/naturalearth/mari.json` | 175.396 byte, 69.465 con gzip -9 da Pages, 175 KB dalla VM senza gzip (scaricato una volta, alla prima scheda) | ≤ 250 KB, ≤ 100 KB gzip |
| `JSON.parse` + `decodeSeas` | 14 ms, una volta per pagina | — |
| `seaAt` di 1.000 punti a caso nel mondo | mediana 3,4 ms su 5 giri (≈ 3 µs a punto) | ≤ 50 ms |
| `placeWords` (mare + porto più vicino fra 1.081) | 0,07 ms | — |
| `nearShips` fra 6.000 navi in mappa (Rotterdam) | mediana 0,85 ms su 20 | ≤ 20 ms nel test |

Codifica di `mari.json`: con le coordinate assolute in centesimi di grado il file era 258 KB e 111 KB gzip, oltre le soglie;
con gli anelli a differenze (il primo punto assoluto, gli altri come differenza) 175 KB e 69 KB gzip, stessi vertici
(19.261). Meteo: due richieste a Open-Meteo per cella di 0,25° ogni 30 min al più, solo a scheda aperta e visibile
(dati sul traffico e sui limiti in `deploy/README.md`, «Servizi esterni della scheda»). Nessun lavoro in più ai fotogrammi
dell'animatore: «Intorno» si riscrive solo da `render()` e solo nelle parti cambiate.

### Porto di destinazione (Piano 37 e 69)

Misure in Node 22.23 su questa macchina (`node -e` con le funzioni di `public/ais-logic.js`, mediane di 5-20 giri). Tutto
gira solo con la scheda aperta di una nave con una destinazione, per quella nave.

| Cosa | Misura | Soglia |
|---|---|---|
| `vendor/unlocode/porti.json` | 336.125 byte, 178.479 con gzip -9 da Pages, 328 KB dalla VM senza gzip (scaricato una volta, alla prima scheda con una destinazione che non sia rumore); seconda revisione: +16,5 KB per gli omonimi di posizione ignota (campo `u`, 2,8 KB) e i nomi condivisi (campo `s`, 14 KB); terza revisione: campo `s` solo per i nomi di porti con rango ma con i paesi (11 KB), campo `w` (0,2 KB), 5 alias: −2,5 KB, margine 12 KB sul limite | ≤ 340 KB, ≤ 185 KB gzip |
| `JSON.parse` + `decodePorts` (12.299 porti, 127 alias, 11 nomi ambigui, 153 omonimi di posizione ignota, 360 nomi condivisi con i paesi, 28 parole, chiavi anche senza spazi) | 95 ms (mediana di 7, da 90 a 125), una volta per pagina (82 ms misurati alla seconda revisione, 47 ms prima delle chiavi con `nameKey`) | — |
| `findPort` (codici e nomi dei primi 1.000 porti, con i controlli) | 9 µs a destinazione (mediana di 5; 14,5 µs misurati alla seconda revisione); la prima conferma con l'ETA che guarda i paesi degli omonimi raggruppa i porti per paese e stato una volta per elenco, 5 ms | 2.000 in ≤ 500 ms nel test |
| `portRoute` Venezia → New York a 11,2 kn (ortodromia, 74 punti, 13 segni) | 0,14 ms; Pacifico → Los Angeles (77 punti, 14 segni, copia a -360) 0,13 ms; in cache per nave, porto, posizione, velocità e giorno | — |

Sulla mappa: una linea (e la sua copia a ±360° quando esce da ±180), il cerchio del porto, al più 60 trattini e le date
diradate a 64 px, nel pane `route` con un canvas suo; ridisegnata solo quando cambia la chiave
(`route.stats.draws`/`skipped`), i segni anche al cambio di zoom. Ai fotogrammi dell'animatore, solo per la nave scelta e
solo quando si sposta di almeno 0,5 px (`draw`), un `setLatLngs` del primo pezzo (al più 401 punti, due con la copia) per
far partire la linea dalla nave disegnata (`route.stats.heads`), come il tratto finale della scia.
