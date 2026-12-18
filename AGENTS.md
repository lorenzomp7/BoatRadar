# BoatRadar

Mappa live delle imbarcazioni (AIS). Un server Node senza framework riceve i
dati da aisstream.io via WebSocket, tiene in memoria l'ultima posizione di ogni
nave e li serve alla pagina. La pagina è su GitHub Pages, il server su una VM Oracle
Cloud Always Free con Docker e Caddy (`deploy/`, workflow in `.github/workflows/`) e, di riserva,
su Render Free (`render.yaml`, si addormenta dopo 15 minuti senza visite). Ruoli, costi e come
cambiare backend: `deploy/README.md`, sezione «Due backend».
Render include solo 5 GB al mese di traffico in uscita (circa 150 ore di una scheda in primo piano sulla vista mondo con
`fmt=2`, 90 con il GeoJSON delle pagine vecchie; a scheda nascosta nessuna richiesta):
la VM resta il server principale, Render solo la riserva.
Lavora su `main_claude` salvo indicazione diversa.

## Struttura

- `server.js`: connessione aisstream.io (in `sources/aisstream.js` dal gruppo 6: riconnessione, backoff che torna a 1 s solo
  con un vero messaggio AIS, 429), fonti AIS (`sources/`), stato in
  memoria, API `/api/locations` (GeoJSON, filtro `bbox`, campione per importanza con `limit` (`sample.js`), in cache; con
  `include=mmsi,…`, al massimo 50, solo quelle navi, fuori dalla cache; filtri del punto 9 `types`, `status`, `minSog`,
  `maxSog`, `seen`, `moving` applicati prima del campione, con `parseFilter`/`passesFilter` di `public/ais-logic.js`;
  `moving=1` vuol dire «non ferma» (`!isStill`, comprese le navi con velocità non disponibile), `moving=0` ferme;
  il filtro applicato torna in `filter` della risposta; le voci filtrate hanno in cache una quota loro,
  `LOCATIONS_CACHE_FILTERED`, e non espellono mai quelle senza filtro),
  `/api/vessel`, `/api/search` (punto 12: tutte le navi con posizione valida, punteggio con `scoreFields` e ordine di
  `compareSearch` di `public/ais-logic.js` — MMSI o IMO esatto, nome esatto, nominativo esatto, inizio del nome, … — poi
  posizione più recente e MMSI, le prime 25 tenute con `insertTop`; testo confrontato con `norm`/`normQuery`: senza
  accenti, `- . /` come spazio, senza il prefisso «IMO »; nomi e nominativi normalizzati una volta all'arrivo, in
  `searchNames` solo se diversi da quelli salvati; la pagina aspetta 250 ms fra i tasti, annulla la richiesta precedente e
  fino ai risultati nuovi mostra «In aggiornamento…» senza righe sceglibili, unisce le navi in mappa e mostra righe
  `role="option"` con «(almeno) N navi con questo nome» e una regione `aria-live` con il numero di risultati; test in
  `test/ricerca*.test.js` e `test/pagina-ricerca.test.js`), `/api/status`. I messaggi con `MetaData.MMSI` non intero da 1 a
  9 cifre si scartano. Conservazione (punto 8): posizioni di navi in moto 30 min, ferme
  (`isStill`) 6 h (`STALE_MOVING_MS`, `STALE_STILL_MS`, `limits` effettivi in `/api/status`, usati anche dalla pagina
  per le navi del server); le risposte escludono le scadute
  anche prima della pulizia e una voce della cache «a dati fermi» vale solo fino alla prima scadenza delle sue navi.
- `sample.js`: funzioni pure del campione di `/api/locations` (punto 4): oltre `limit` restano le navi più
  importanti (classe A, in moto, lunghe, cargo/petroliere/passeggeri, posizione recente: -1 ogni 10 min fino a 30 min,
  poi -1 per ora o frazione fino a -8), al massimo
  `ceil(limit / 64²)` per cella di una griglia 64 × 64 sul bbox prima di riempire con le altre; la parte statica del
  punteggio (`staticScore`) la calcola `handle()`. Test in `test/sample.test.js` e `test/campione.test.js`. Va nella
  `COPY` del `Dockerfile`, nei `paths` di `deploy-backend.yml` e `browser.yml` e in `node --check` di `test.yml`
  (lo controlla un test).
- `position-check.js`: funzioni pure usate da `server.js` per scartare posizioni non valide e
  salti impossibili (accettati se confermati da una seconda posizione); il conteggio degli scarti
  è `rejected` in `/api/status`. Va nella riga `COPY` del `Dockerfile` (lo controlla un test).
- `delta.js` (lotto C, fase C2, punti 21 e 66): funzioni pure degli aggiornamenti incrementali di `/api/locations`:
  `inBox`, `outerBox` (riquadro + `frac` per lato, almeno `minDeg`, longitudini riportate in ±180; il server usa `outerFor`
  = + 2 × `JUMP_DEG` e `logBoxFor` = + `JUMP_DEG`, `JUMP_DEG` 0,01°), `anchorMove` (revisione 1: ogni posizione resta entro
  `JUMP_DEG` dalla sua ancora, `alat`/`alon` sulla posizione solo se diversa da lei; uscendone l'ancora va in `removedLog`
  con l'ora del cambio: una nave che salta lontano, anche con due salti di fila o dopo una lunga pausa, finisce in `removed`;
  riquadro esterno stretto anche nei porti affollati), `deltaSelect` (righe = navi
  cambiate da `since` compreso, `max(p.ts, staticTs, infoChanged)`, dove `infoChanged` di `server.js` = mmsi → ora di un
  cambio di nome, tipo o dimensioni (`length`, `width` e `dimBits`, anche solo l'antenna spostata: la sagoma con `dim=1`)
  senza `ts` né `staticTs` nuovi, potata a `DELTA_MAX_MS` (revisione 2), dentro il
  riquadro, valide e che passano il filtro; `removed` =
  cambiate nel riquadro esterno ma fuori dal riquadro o dal filtro, più quelle nel riquadro la cui fine, scadenza o `seen`,
  cade fra `since` e `now`; mai un MMSI in entrambi; oltre `limit` `sampled` e niente delta, contando solo fino a `limit + 1`)
  e `RemovedLog` (posizioni tolte dalla pulizia con `t = expiresAt` e ancore lasciate; ogni voce della finestra resta,
  anche più d'una per nave; `since(t, box)`, `prune`, `size` voci, `ships` navi). `server.js`: con `fmt=2`,
  `since` intero di questo avvio (`boot === BOOT`), non più vecchio di `DELTA_MAX_MS` (10 min) né oltre 5 s nel futuro →
  `deltaLocations` fuori dalla cache (`full: false`, `time` = adesso, `since`, `rows`, `removed` con `removedLog.since`,
  `X-Cache: delta`, gzip asincrono di `json()` come le altre risposte fuori dalla cache); altrimenti, o con un campione,
  la risposta completa in cache. `delta` in `/api/status` (solo numeri): `served`, `sampled`, `rows`, `removed` (mandati in
  tutto), `logEntries`, `logShips` (`removedLog`), `changed` (`infoChanged`). Test in `test/delta.test.js` e
  `test/delta-server.test.js`; pagina: `worldView` (`{ server, query, format, boot, time, sampled, fullAt, store }`),
  `deltaQuery` e `applyLocations` di `public/ais-logic.js` (since solo con stesso server e stessa vista, fmt=2 senza
  campione, ultima completa di meno di un'ora; vista fallita o cambio di server → completa; un delta che non si applica
  alla vista tenuta, `takeView` → null: nessun marker tolto, `worldView` null, completa al giro dopo), test in
  `test/pagina-delta.test.js`. `tools/carico.js --delta` (`--spostate P`, vista «stretto», «tolte inutili»). Va nella `COPY` del `Dockerfile`, nei `paths` di
  `deploy-backend.yml` e `browser.yml`, nel `buildFilter` di `render.yaml`, in `node --check` di `test.yml` e
  nell'elenco dei file di `test/api-pagina.test.js` (lo controlla un test).
- `snapshot.js` (punto 22): dati statici delle navi fra un riavvio e l'altro, solo con `SNAPSHOT_FILE` (sulla VM
  `/data/vessels.json.gz`, volume `boatradar-data` di `deploy/compose.yml`; su Render Free nessuna persistenza, parte
  vuoto). `serialize` (navi con `staticTs` di meno di 48 h, dalla più recente, un blocco di 1000 per riga con un
  `setImmediate` fra i blocchi) → `encode` (gzip a stream) → `fileStore.save` (`.tmp` con open → write → sync, poi
  rinomina); all'avvio `fileStore.load` (`stat` prima: oltre 16 MB non si legge) → `restoreBuffer` (gunzip con tetto di
  64 MB, poi `restoreInflated`: righe cercate con `indexOf('\n')`, al massimo `ceil(max / batch) + 2` righe di al
  massimo `batch × 2048` byte, riga vuota = errore, lettura ferma oltre `max` = 250.000 voci, JSON non a righe solo fino
  a 4 MB, `setImmediate` fra le righe; validazione di `restore`: formato e versione, MMSI, `staticTs` fra 48 h fa e
  5 min nel futuro, testi ≤ 64 ripuliti con `cleanText`, `isIMO`, pescaggio > 0, numeri nei loro intervalli, ETA come
  `etaOf`) e `mergeBatched` (una nave entra solo se in memoria non ha dati statici più recenti; di una nave già in
  memoria si prendono solo i campi mancanti), poi `indexNames` e `dataVersion++`. File non valido = `SnapshotFormatError`
  (`isFormatError`): `server.js` lo rinomina `.bad` (`fileStore.quarantine`) e parte vuoto; un errore di I/O lascia il
  file com'è e blocca i salvataggi fino al riavvio (`saveBlocked`). `cleanText` e `isIMO` sono in `public/ais-logic.js`,
  usati anche da `handle()`. `server.js`: ripristino nella callback di `listen` con tetto `SNAPSHOT_RESTORE_MS` (5 s), poi
  `connect()` e un salvataggio ogni `SNAPSHOT_INTERVAL_MS` (10 min, mai due insieme, mai prima della fine del
  ripristino); SIGTERM/SIGINT: senza destinazione, durante il ripristino o con i salvataggi bloccati `process.exit(0)`
  subito, altrimenti ultimo salvataggio con tetto `SNAPSHOT_EXIT_MS` (8 s; `stop_grace_period` 20 s), un secondo segnale
  esce subito. `snapshot` in `/api/status` (`store`, `restored`, `restoreError` che resta fino al riavvio, `savedAt`,
  `bytes`, `vessels`, `ms`, `error` dell'ultimo salvataggio; solo codici o motivi, mai percorsi). Va nella `COPY` del
  `Dockerfile` (con `/data` dell'utente `node`), nei `paths` di `deploy-backend.yml` e `browser.yml`, nel `buildFilter`
  di `render.yaml` e in `node --check` di `test.yml` (lo controlla un test). Test in `test/snapshot.test.js` e
  `test/snapshot-server.test.js` (lettura e salvataggio rallentati o in errore con `test/snapshot-lento.js`, precaricato
  con `NODE_OPTIONS=--require`); `test/helpers.js` (`startServer`) e `tools/smoke-server.js` tolgono le `SNAPSHOT_*`
  dell'ambiente, come `tools/carico.js`: chi le vuole le passa esplicitamente. Misura con `tools/carico.js --snapshot`
  (`docs/prestazioni.md`); costi delle alternative e comportamento con file non validi in `deploy/README.md`, «Dati
  statici dopo un riavvio». In locale: `SNAPSHOT_FILE=diagnosi/vessels.json.gz node server.js`.
- `track.js` (lotto A, media-3, punti 20, 65, 45): storico in memoria, funzioni e classi pure. `TrackStore` (scia campionata
  di ogni nave: un `Int32Array` per nave con 4 interi per fix, `packFix`/`unpackFix`: secondi da `T0_SEC` 1.700.000.000,
  lat e lon × 1e5, `sog×10 | cog×10 << 11` con 1023 e 3600 = n.d.; buffer circolare con capacità `CAPACITIES` 4 → 8 → 16 →
  32 → 60, fermata prima da `maxFixes` (`TRACK_MAX_FIXES`, Render 32), e negli ultimi due slot il report precedente e il
  candidato all'accostata (stato di `sampleStep`); `add` chiama `sampleStep` di
  `public/ais-logic.js`, ordine della Map = ultimo fix conservato con `delete` + `set`; oltre `maxSlots` slot *allocati* o
  `maxShips` navi escono intere le aggiornate meno di recente, `evicted`; fix più vecchi di `maxAgeMs` tolti scrivendo e
  saltati leggendo, `prune(now)` dall'inizio della Map; `rows(mmsi, since, now)` → `[t, lon, lat, sog, cog]`; `stats()` →
  `{ ships, fixes, slots, bytes, evicted }`, `bytes` = slot × 16 + navi × `SHIP_BYTES` 250, misurati) e `ghostSelect` (navi sparite nel riquadro, le più recenti prima, raccolte e
  ordinate: un inserimento ordinato costava 126 ms con 30.000), `isShortTrack(rows, now, { shortMs, still })` (Piano 88.4: meno di
  2 righe o prima riga più recente di `now − shortMs`; nave ferma con almeno una riga mai corta) e `joinTrack(local, remote,
  { from, minGapMs = 30 s })` (righe di Open Waters con `t ≥ from` e `t < local[0].t − minGapMs`, in ordine senza doppioni,
  poi tutte le locali → `{ rows, remote, until }`; solo per la risposta, mai nel `TrackStore`). `server.js`: `TRACK_MAX_SLOTS` (2.000.000), `TRACK_MAX_SHIPS`
  (60.000), `TRACK_MAX_AGE_MS` (12 h), `TRACK_MIN_GAP_MS`/`TRACK_MOVING_MS` (solo test, smoke e misure; `0` = ogni report in
  moto è un fix); scia scritta a ogni posizione accettata, `prune` nella pulizia, `track` in `/api/status`. Va nella `COPY` del
  `Dockerfile`, nei `paths` di `deploy-backend.yml` e `browser.yml`, nel `buildFilter` di `render.yaml` (con gli envVars
  `TRACK_MAX_SLOTS=600000`, `TRACK_MAX_SHIPS=20000`, `GHOSTS_MAX=30000` per i 512 MB di Render), in `node --check` di
  `test.yml` e nell'elenco dei file di `test/api-pagina.test.js` (lo controlla `test/track.test.js`).
- `objects.js` (lotto A, media-4, punti 17, 19): oggetti AIS che non sono navi, classe pura senza timer. `ObjectStore`
  (`maps` per tipo `aton`, `base`, `air`, `beacon`, ordine = ultimo messaggio con `delete` + `set`; `update(kind, mmsi, fields,
  now)` unisce i campi (il nome resta), oltre `max` per tipo escono i meno recenti (`evicted`), → `true` se l'oggetto è o era
  un allarme (radiofaro con stato diverso da 'test'); `text(mmsi, text, now)` (testo di sicurezza `cleanText` ≤ 162, lo
  stesso dallo stesso MMSI entro 10 min dall'ultimo accettato `ts` è un doppione → null, altrimenti la gravità; ogni
  ricezione, anche un doppione, aggiorna `seen`, da cui contano l'età del testo per lo stato e la pulizia: revisione 1, un
  «MOB TEST» ripetuto resta «in prova»; al più `textMax` 2000 mittenti; con un radiofaro noto ricalcola lo stato e conta
  `alarmsChanged`); stato dei radiofari con `beaconState` e l'ultimo testo (`textTs` = `seen`);
  `select({ box, kinds, limit, now, inBox })` → `{ total, rows }` (i più recenti prima, poi MMSI, raccolti e ordinati come
  `ghostSelect`; scaduti esclusi anche prima della pulizia); `alarms(box, now, inBox)` (attivi o 'unknown', al più 20);
  `prune(now)` (`KEEP_MS`: AtoN 60 min, base 30, aerei 10, radiofari 30; testi 6 h); `stats()`; `OBJECT_BYTES` 280) e
  `CoverageGrid` (punto 19: `cellId` di `public/ais-logic.js`, 24 contatori orari `Uint16` saturanti per cella in un solo
  `Uint16Array` più il totale delle 24 h in un `Uint32Array`, cresciuti a blocchi fino a `maxCells`, Map cella → slot, `ids`
  slot → cella (-1 = libero), lista dei liberi; `add(lat, lon, now)` (oltre il tetto `dropped`), `advance` azzera la colonna
  `ora % 24` di ogni ora nuova (al più 24), `each(box, fn)` scorre la griglia del riquadro o gli slot (nessun controllo con il
  riquadro del mondo), `sum(box, now)` → `{ h, n }` (`h` = ultima ora completa, null finché non ce n'è una intera dopo il
  primo dato), `cells(box, step, now, limit)` → `{ step, rows: [[lon, lat, n, h]] }` (celle allineate all'angolo −90, −180;
  revisione 3: il passo si sceglie subito con `cellCount`, righe × colonne del riquadro allineato al passo e al più le celle
  in memoria, così il mondo a 0,25° non crea 200.000 righe; a 0,25° `each`, a 1° e 4° `aggregate` = somme del mondo in
  array tipizzati, ricalcolate al più ogni `aggMs` (60 s) o al cambio d'ora, filtrate per il riquadro allineato con
  `alignBox` (revisione 5); al passo 4 oltre `limit` le più piene), `prune` (libera le celle senza messaggi da 24 h; scorre
  la Map solo quando l'ora è cambiata, `pruneRuns`: revisione 6), `stats()` → `{ cells, dropped, bytes }` (`bytes` con
  contatori, Map e array `ids`/`free`, revisione 10)); `alignBox(box, step)` (passo ≥ 1: riquadro verso l'esterno ai
  multipli del passo dall'angolo −180, −90, anche attraverso l'antimeridiano) e `UptimeLog` (revisione 8: ms di
  connessione con aisstream per ora, dal gruppo 6 di almeno una fonte a flusso, `up`/`down` da `sourcesChanged()` di `server.js`, `msIn(h, now)`, `lastHourOk(now)` = l'ultima ora completa
  collegata salvo al più 5 min).
  Va nella `COPY` del `Dockerfile`, nei `paths` di `deploy-backend.yml` e `browser.yml`, nel `buildFilter` di `render.yaml`,
  in `node --check` di `test.yml` e nell'elenco dei file di `test/api-pagina.test.js` (lo controlla `test/objects.test.js`).
- `health.js` (gruppo 5, lotto A, punto 34): salute del flusso di aisstream, classe pura `FlowHealth({ now, silentMs })`
  senza timer: anelli `Uint32Array` per minuto (62: messaggi, posizioni accettate e scartate, riconnessioni) e per ora (24,
  messaggi), avanzati per differenza di minuto e di ora (un'ora che torna indietro conta nel minuto in corso, ore non finite
  ignorate); `add(kind, now)` (`msg`, `accepted`, `rejected`), `reconnect(now)` (inizio della disconnessione),
  `stats(now, { uptime, unique24h, status })` → `{ lastMin, thisMin, avg60, avg24h, minutes: [60], hours: [24], unique24h,
  unique24hPartial, availability24h, reconnects1h, rejectRate1h, alerts }` (medie solo sui minuti completi dall'avvio,
  disponibilità da `UptimeLog`), `alerts(now, ctx)` → `[{ code, since, text }]` nell'ordine `no-key`, `disconnected` (oltre
  90 s, `since` = inizio), `silent` (connesso, nessun messaggio da 90 s, `since` = `lastMessage`), `low-rate` (ultimo minuto
  completo sotto metà della media dei minuti con messaggi dei 60 prima, con almeno 30 e media ≥ 100), `uncompressed`,
  `rejects` (oltre il 5 % con almeno 50 posizioni: scostamento dal piano, 3 su 3 non dicono niente), `reconnects` (oltre 6);
  `since` stabile fra due chiamate; `check(now, ctx)` → `{ started, ended }` con isteresi (revisione 4: un avviso attivo,
  `held`, finisce solo sotto l'80 % della soglia, `clearNow`, o dopo 2 controlli di fila senza la condizione; `alerts` per
  `/api/status` = condizioni di adesso più quelle tenute, senza cambiare lo stato). `HEALTH_DEFAULTS`. `server.js`: `health.add` accanto a `status.messages++`, alla posizione
  accettata e agli scarti, `reconnect` in `close`; controllo ogni `HEALTH_CHECK_MS` (30 s) con `console.warn('salute: inizia
  <codice>: <testo>')` / `'salute: finisce <codice>'`; `unique24h` = posizioni e navi sparite con `ts` delle ultime 24 h, in
  cache per `HEALTH_UNIQUE_MS` (60 s); `health` in `/api/status`. `HEALTH_SILENT_MS`, `HEALTH_CHECK_MS`, `HEALTH_UNIQUE_MS`
  solo per i test. Test in `test/salute.test.js`, `test/salute-server.test.js`. Va nella `COPY` del `Dockerfile`, nei `paths`
  di `deploy-backend.yml` e `browser.yml`, nel `buildFilter` di `render.yaml`, in `node --check` di `test.yml` e
  nell'elenco dei file di `test/api-pagina.test.js` (lo controlla `test/salute.test.js`).
- `stream.js` (gruppo 5, lotto A, punto 54): diretta con Server-Sent Events, parte pura senza timer. `sseFrame(event, data,
  id)` (righe `event:`, `id:`, `data:` con il JSON su una riga) e `StreamHub({ max, maxGroups, pushMs, pingMs, maxMs, budgetMs, perfNow })`
  (`STREAM_DEFAULTS` 200, 20, 10 s, 25 s, 30 min, 25 ms; revisione 1: erano 50 e 5 s): gruppi per chiave della vista (`params.key` di `locationsParams`),
  `canAdd(key)` (oltre `max` connessioni o, per una vista nuova, oltre `maxGroups` gruppi: no), `add(key, params, conn, now)`
  (il gruppo nuovo parte da `now`: il primo delta l'ha già scritto il server), `remove(conn, why)`, `tick(now, compute,
  status)` (gruppi dovuti dal `lastT` più vecchio, fermandosi quando il calcolo del giro supera `budgetMs` misurato con
  `perfNow`, salvo il primo: gli altri al giro dopo, `deferred`; per gruppo ogni `pushMs` un solo `compute(params, lastT, now)`: null → `sampled` e chiusura del gruppo; righe o
  tolte → un solo `sseFrame('delta', …)` scritto a tutte; `upTo` = now; poi `bye` oltre `maxMs` e `ping` con `{ time: upTo,
  status }` alle connessioni ferme da `pingMs`; le lente, `conn.slow()`, chiuse), `stats()` → `{ conns, groups, pushes,
  events, bytes, pings, deferred, closed: { sampled, bye, slow, client } }`. Test in `test/stream.test.js` e
  `test/stream-server.test.js`. Va negli stessi elenchi di `health.js` (lo controlla `test/stream.test.js`, che controlla anche
  `stream_close_delay` nel sito di Caddy e `STREAM_MAX` "0" in `render.yaml`).
- `sources/` (gruppo 6, lotto A, Piano 87; `deploy/README.md`, «Fonti AIS (dal 12/2026)»): fonti AIS a moduli, una per file.
  `sources/index.js`: `REGISTRY` (`aisstream`, `openwaters`, `digitraffic` del lotto B, `barentswatch` del lotto C), `DEFAULT_SOURCES`
  (`aisstream,openwaters,digitraffic,barentswatch`), `parseSources(env)` (`AIS_SOURCES` assente = default, `''` = nessuna, virgole, trim,
  minuscole, doppioni via; nome sconosciuto ignorato con un `console.warn('fonti: sconosciuta X, ignorata')`; `PLANNED`, i nomi
  del default non ancora nel registro senza avviso, dopo i lotti B e C è vuoto; `OPENWATERS_REST=1` aggiunge openwaters, `=0` lo toglie), `createSources(names,
  ctxFor)` (crea senza avviare: `start()` dove prima c'era `connect()`, cioè dopo il ripristino dello snapshot) e
  `startSources` → `{ list, get, start, want, stats, active(now) (nomi ordinati), pushConnected(), stop() }`. Contratto di un
  modulo: `create(ctx)` → `{ name, code (src delle posizioni; aisstream null), push (fonte a flusso), label?, start, stop
  (idempotenti), active(now) (dati negli ultimi 3 min), connected?(), error?(), stats(now) → { state, connected, active,
  error, lastDataAt, messages, lastMin, … }, want? }`; `ctx`: `emit(msg, { ts, shipType })` (messaggio nel formato di
  aisstream → `ingest` → esito), `changed()`, `now()`, `env`, `limits`, `userAgent`, `counter`, e per aisstream `status`,
  `health`, `subscribedTypes`, `standbyWaiting`. `state`: `connecting`, `connected`, `waiting`, `retired`, `off`, `paused`,
  `error`. `sources/merge.js` (puro): `admit({ cur, cand, ghost, fix: { ts, src, beacon, push, sog, navStat }, now, margin,
  limits })` → `ok` | `dup` | `older` | `stale` | `future` (esterne: oltre `now + 60 s` future, conservazione `retentionMs`,
  radiofari da fonti non a flusso mai e dalle altre solo entro 2 min, nave sparita o candidato non più vecchi → older; stessa
  fonte: aisstream sempre ok (decide `step()`), esterna solo se più nuova; fonte diversa: oltre `cur.ts + margin` ok, entro ±
  margin dup, altrimenti older; `SOURCE_MARGIN_MS` 5 s, variabile omonima solo per i test), `SourceCounter` (minuto in corso
  e precedente, `messages`, `accepted`, `dup`, `older`, `stale`, `future`, `rejected`, `lastDataAt`) e `staticFields(st,
  etaOf)` (dati statici di una fonte esterna: solo i campi presenti e validi). `sources/aisstream.js`: la connessione di
  prima (`connect`, `retry`, `current`, `lastMessage`, riapertura dopo 90 s di silenzio) spostata con le stesse righe di log,
  `take()`/`release()` per la staffetta (rilascio = chiusura nostra), `stop()` a SIGTERM, e `RetirePolicy` (pensione:
  `end-date` da `AISSTREAM_END_AT`, default 1/1/2027 00:00 UTC, un tentativo subito poi uno ogni
  `AISSTREAM_RETIRED_RETRY_MS` (1 h), l'unica che zittisce avvisi (`ended()`, `healthCtx().retired`) ed errore per la pagina;
  `empty-closes` (revisione 1) solo con almeno `AISSTREAM_MAX_EMPTY` (5) chiusure vuote di fila — connessioni aperte, evento
  `open`, e chiuse senza un messaggio con MMSI, anche dopo un `{error}` — che durano da almeno `AISSTREAM_RETIRE_MIN_SPAN_MS`
  (30 min); le aperture fallite (rete, DNS, TLS, 5xx, 1006 prima dell'apertura), le chiusure nostre e quelle dopo un 429 non
  contano; tolta dal primo messaggio con MMSI; avvisi ed errore restano; `AISSTREAM_RETRY_MS` solo test; `retired` anche
  con la connessione aperta oltre l'ora di fine, D4).
  `server.js`: `ingest(name, msg, meta)` (conteggio, `admit()` per le posizioni, poi `handle(msg, { ts, src, shipType,
  counter })`; aisstream con src null e l'ora di arrivo: da sola come prima), `handle()` con salute e `msgTypes` solo per
  aisstream (`!opts.src`) e i dati statici esterni con `staticFields`; `sourcesChanged()` (= `ctx.changed`: `dataVersion++` e
  `UptimeLog` = almeno una fonte a flusso collegata; controllo ogni 5 s delle fonti attive); `worldFlags()` generalizzato;
  `statusBody().sources` (nomi attivi), `credits` (revisione 3: fonti con dati entro `STALE_STILL_MS`, da citare
  nell'attribuzione), `sourcesIdle` (revisione 5: nessuna fonte in connessione, collegata o in attesa), `/api/status.sources`
  (stato per fonte, mai credenziali) più `credits` e `sourcesIdle`, `openwaters`, `standby`, `aisstreamError` come prima;
  `healthCtx().retired` (pensione per l'ora di fine o aisstream non fra le fonti: nessun avviso, una riga in `conditions()` di
  `health.js`); `worldFlags` toglie l'errore di aisstream solo dopo l'ora di fine (allora passa quello delle altre fonti) e
  in quella pensione «collegato» solo con dati (D5); revisione 6: `ingest` conta `status.messages`, `msgTypes` e
  `health.add('msg')` prima della porta (`countMessage`) e un `dup` (o un `older` di aisstream) va a `handle(msg, { noPosition:
  true })` (nome, tipo, dimensioni e classe sì, posizione, copertura, scia, accettate e scartate no; da una fonte esterna nome
  e tipo solo se mancano e la classe mai; un `older` esterno si ferma: Open Waters rilegge le stesse navi); D6: `staticPresent` (statico esterno
  vuoto non aggiorna `staticTs`); `HEALTH_DISCONNECTED_MS` solo per i test. Pagina (lotto A): `SRC_SOURCE` (`ow`, `dt`, `bw`, `ky`), `sourceKey(p)` per la riga «Fonte»,
  `SOURCE_LABEL` con BarentsWatch («· Data delivered by BarentsWatch») e Kystverket, `SOURCE_CREDIT`/`SOURCE_ORDER`,
  `creditNames`, `creditsHtml(active, { baltic })` (parte AIS dell'attribuzione: le tile citano solo «© OpenStreetMap»;
  `creditSources(st)`: `credits`, poi `sources` come array o, da `/api/status`, i nomi con `active` dell'oggetto;
  `syncCredits(st)` a fine giro con `map.attributionControl.addAttribution/removeAttribution`; server senza `sources` = la
  stringa di prima), `sourcesLine` (riga `#sources-line` «Fonti dei dati AIS» della legenda, dopo «Stato del server»),
  `sourcesWords(sources, now)` (righe `#health-sources` di «Stato del server», con `esc()`), `statusNote` con « · Mondo:
  nessuna fonte attiva sul server (ora solo Baltico)» per `sources` vuota, non collegato, `sourcesIdle` e senza errore (prima
  della chiave mancante: con `AIS_SOURCES` vuota niente «manca la chiave»; con fonti in connessione «connessione…»; con
  aisstream acceso senza chiave, `aisKeyMissing` dello stato, «(manca la chiave di aisstream; ora solo Baltico)»). aisstream è
  `connecting` prima del primo tentativo (ripristino dello snapshot) e guarda la chiave già alla creazione. Test in `test/fonti.test.js`
  (unità ed elenchi dei file), `test/fonti-server.test.js` (server vero contro finto aisstream e finto Open Waters: pensione,
  429, `AIS_SOURCES` vuota, unione) e `test/pagina-fonti.test.js`; `test/helpers.js`, `tools/smoke-server.js` e
  `tools/carico.js` forzano `AIS_SOURCES=aisstream`. Ogni file di `sources/` è nell'immagine (`COPY sources/ ./sources/`), nei
  `paths` di `deploy-backend.yml` e nei due di `browser.yml` (`sources/**`), nel `buildFilter` di `render.yaml`, nel ciclo
  `node --check` di `test.yml` e nella copia di `test/api-pagina.test.js` (lo controlla `test/fonti.test.js`). Smoke:
  `sources_check` e `sources_health_check` di `tools/smoke-browser.sh`.
- `sources/barentswatch.js` (gruppo 6, lotto C, Piano 91; `deploy/README.md`, «Fonti AIS (dal 12/2026)», paragrafo
  «BarentsWatch»): AIS della Norvegia dal vivo, licenza NLOD. `create(ctx)` → `name` 'barentswatch', `label` 'BarentsWatch',
  `code` 'bw', `push` true; senza `BARENTSWATCH_CLIENT_ID` e `BARENTSWATCH_CLIENT_SECRET` `state 'off'` (nessun errore né
  richiesta). Token `client_credentials` (scope `ais`) da `BARENTSWATCH_TOKEN_URL` (default id.barentswatch.no), rinnovato
  all'80 % di `expires_in` fra `minRenewMs` 60 s (`BARENTSWATCH_MIN_RENEW_MS`, test) e `maxRenewMs` 12 h (in sottofondo col
  flusso aperto, prima di ogni connessione; «attiva» = dati negli ultimi 3 min, `BARENTSWATCH_ACTIVE_MS` per i test, mentre
  l'attribuzione segue `credits` del lotto A, test in fondo a `test/barentswatch.test.js`); 400/401 → `paused` 10 min con «credenziali rifiutate (HTTP N): controlla i
  secret BARENTSWATCH_*» (anche al rinnovo in sottofondo: il flusso si chiude), 429 (`RateLimitError`) → almeno 60 s o
  `Retry-After`, altri errori del rinnovo in sottofondo in `renewError` (il flusso resta, nuovo tentativo dopo 60 s); token e
  segreto mai in log, errori o `/api/status` (`credentials` booleano); `stop()` annulla anche token e semina in corso
  (`AbortSignal.any` con il controller della fonte) e dopo non c'è nessun `emit`. Semina `LATEST_PATH` (`/v1/latest/combined?modelType=Full&modelFormat=Json`) all'avvio e dopo
  oltre 2 min senza dati, al più ogni 10 min (`BARENTSWATCH_SEED=0` la spegne; corpo letto a pezzi, annullato oltre 64 MB);
  flusso `STREAM_PATH` (`/v1/combined?…`) con `fetch` letto a stream da `RecordReader` (righe sul ritorno a capo cercato
  solo nel pezzo nuovo, vuote saltate, `data:` tolto e campi SSE ignorati, oggetti anche su più righe o più per riga, array;
  tetti 64 KB per riga e per oggetto: `tooLong`, JSON non valido: `bad`, tutti e due dal vivo; oggetto troncato, cioè
  stringa aperta a fine riga o una riga dopo che è da sola un oggetto non vuoto, scartato in `bad` con riallineamento);
  401 → un solo rinnovo (`renewed401`, azzerato dal primo dato), poi backoff da `BARENTSWATCH_RETRY_MS` (5 s) a 5 min, 429
  almeno 60 s o `Retry-After`, di nuovo al minimo solo dopo un flusso rimasto aperto con dati per `stableMs` (60 s);
  intestazioni entro 30 s; 120 s senza oggetti (`BARENTSWATCH_SILENT_MS`, test) → abort e riconnessione; nessuna eccezione
  esce. `toMessages(rec)` → `{ mmsi, ts, position: { msg, ts, shipType }, static }`
  nel formato di aisstream (anche una Feature GeoJSON e l'MMSI testo): `PositionReport` o, con `reportClass 'B'`,
  `StandardClassBPositionReport`, n.d. AIS per i mancanti (Sog 102,3, Cog 360, TrueHeading 511, NavigationalStatus 15),
  `RateOfTurn` sempre −128 (unità non documentata: esempi −88, 0, 5, 127), `ts = Date.parse(msgtime)` (senza fuso = UTC);
  statici solo presenti:
  `ShipStaticData` (A: nome, nominativo, IMO, tipo, destinazione, `etaParts` di «MMDDHHmm», ISO o intero AIS, pescaggio
  intero in decimetri / 10 o con decimali già in metri, fino a 25,5 m, `Dimension` A-D 0-511) o `StaticDataReport` (B), mandati dopo la posizione solo se non `stale`/`future` e
  se cambiati o dopo 10 min per nave (`statics`, al più 100.000). `stats(now)`: campi comuni più `credentials`, `tokens`,
  `tokenErrors`, `renewError`, `reconnects`, `pausedS`, `records`, `statics`, `bad`, `tooLong`, `seed`. Render: `AIS_SOURCES`
  esplicita in `render.yaml` (per togliere barentswatch solo da Render). Test in `test/barentswatch.test.js`
  (unità, server vero contro `test/finto-barentswatch.js`: token e live locali, `reject401`, `sse`, `expiresIn`, `tokenReply`,
  `streamReply`, `tokenDelayMs`, invio di byte; config dei secret in `render.yaml` `sync: false`, `deploy/compose.yml`
  `${…:-}`, `deploy-backend.yml` `.env` fra apici singoli, anche eseguito con bash) e
  `test/chiavi-render.test.js` (`CHIAVI` con i due `BARENTSWATCH_*`). Misura: `tools/carico.js --barentswatch N [--durata
  S]` (`docs/prestazioni.md`, «Fonti»). Pagina: già dal lotto A (`src` 'bw', «Data delivered by BarentsWatch» con il link).
- `sources/openwaters.js` (Piano 88.2 e 90; fino al gruppo 6 `openwaters.js` in radice, spostato con `git mv`): Open Waters AIS via REST, fonte del mondo del server di riserva (Render) dopo aisstream.
  `cellsFor(box, max)` (celle da 10° di una griglia da −90, −180, antimeridiano compreso; oltre `max` 12 le 12 più vicine
  al centro della vista; null con bbox non valido), `cellBbox` (`minLat,minLon,maxLat,maxLon` di Open Waters),
  `toMessage(f, now)` (feature di `/v1/vessels` → `{ mmsi, ts, shipType, sog, navStat, msg }`, messaggio nel formato di
  aisstream con l'ora `seen`, fino a 60 s nel futuro riportata ad adesso, oltre scartata; classe B per `msg_type` 18/19/24, tipo 27 per 27,
  campi assenti → «non disponibile» AIS; null per non navi o dati non validi), `creditsOf`, `OpenWatersPoller` (fetch e ora
  iniettabili, nessun timer: `want(box, now)` dalle viste, `tick(now)` ogni secondo; una richiesta per cella ogni `cellMs`,
  `perMin` al minuto, 4 in volo, celle dimenticate dopo `wantMs`; 429 e 403 senza token → pausa 1 min, 401 o 403 con il
  token → 10 min; `User-Agent`
  `BoatRadar/<versione> (https://github.com/lorenzomp7/BoatRadar)`, `Authorization: Bearer` solo con il token; `stats(now)`).
  In fondo `create(ctx)`, l'adattatore del registro (`name` 'openwaters', `label` 'Open Waters', `code` 'ow', `push` false,
  `want`, `tick` ogni secondo, `stats`, `trackFor`). Piano 88.4, scia della nave aperta (`server/track_api.go` di aiscast):
  `TRACK_DEFAULTS` (`intervalS` 300, `limit` 200, `perMin` 20, `maxInFlight` 2, `timeoutMs` 10 s, `okTtlMs` 15 min,
  `noneTtlMs` 30 min, `errorTtlMs` 2 min, `offMs` 10 min, `maxEntries` 200, `maxBytes` 2 MB), `readJsonCapped(res, maxBytes)`
  (QA 2: `Content-Length` oltre → rifiuto senza leggere, corpo letto a stream e annullato oltre il tetto, `TooLargeError`),
  `parseUtc` (QA 7: data-ora senza fuso = UTC), `trackPath(mmsi)` (`/v1/vessels/<9 cifre>/track`,
  zeri davanti: 7 cifre sarebbero un IMO, 403 agli anonimi), `isoSeconds` (RFC 3339 senza millesimi), `trackQuery({ from,
  intervalS, limit })` (`to` omesso = adesso), `toTrackRows(body, now, max)` (al più `max` righe, le più recenti; Feature LineString/Point/geometria null → `{ rows,
  credits, truncated }` con le righe `[t, lon, lat, sog, cog]` arrotondate come `TrackStore.rows`, ore oltre 60 s nel futuro
  scartate ed entro riportate ad adesso, coordinate non valide scartate, array di lunghezze diverse solo negli indici comuni,
  t crescente senza doppioni; null se non è una Feature); nel poller `trackSent` (finestra del minuto sua), `tracks` (cache
  LRU per MMSI: ok, none per 404 o nessuna posizione, error per tempo scaduto, rete, 5xx, 400, JSON o corpo non validi o
  oltre `maxBytes`, contatore `tooLarge`),
  `trackInFlight` (una richiesta per nave, al più 2), `tracksOffUntil` (503 = server senza archivio: scie spente 10 min per
  tutte), `tst` (contatori suoi: gli errori della scia non toccano `st.lastError`, `ok()`, `active` né lo stato della fonte),
  `canFetchTrack`, `fetchTrack` (mai un rifiuto), `trackFor(mmsi, now, { from, waitMs })` (cache, poi la richiesta attesa al
  più `waitMs`: oltre `pending`, e la richiesta continua e riempie la cache; con pausa o budget finito `limited` subito, senza
  richiesta) e `tracks` in `stats()`; pausa CONDIVISA con le celle (`pause(now, ms, by, reason)`, `pausedBy` 'cells' | 'track' |
  'track-auth': 429 o 403 anonimo 1 min, 401 o 403 con il token 10 min; lo stato della fonte diventa `paused` per una pausa
  delle celle o per il token rifiutato da una scia, QA 6: `pauseText(now)` = motivo, in `stats().pauseReason`, nell'`error`
  dello stato della fonte e in `error()`; un 429 o 403 anonimo di una scia no). `server.js`: acceso con `OPENWATERS_REST=1` o con `openwaters` in `AIS_SOURCES`
  (`OPENWATERS_TOKEN`, `OPENWATERS_URL` per i test, `OPENWATERS_PER_MIN`, `OPENWATERS_CELL_MS`); `sources.want` in
  `sendLocations` per ogni vista non `include=`; ogni nave passa da `ctx.emit` → `ingest` → `admit()` → `handle(msg, { ts,
  src: 'ow', shipType })` (revisione 1, controlli spostati nella porta comune del gruppo 6) solo se non è un radiofaro
  970/972/974 (mai allarmi da dati vecchi, mai in `vessels`), è entro la sua conservazione (`retentionMs`: 30 min in moto,
  6 h ferma) ed è più recente della posizione in memoria (di oltre 5 s se è di un'altra fonte), del candidato di
  `position-check.js` (la stessa feature riletta non conferma un salto) e della nave sparita; copertura, salute, ancore lasciate (`removedLog`) e `infoChanged` usano l'ora di arrivo, così una posizione con
  l'ora vera nel passato arriva nei delta (`since=`); `src` nella posizione, in `shipFeature` e in coda a `LOC_COLS`; `worldFlags()` (`hasKey`/`connected`/`error` di
  `statusBody` e `/api/status`: con Open Waters «chiave» sì, «collegato» = risposta negli ultimi 3 min; revisione 2: errore
  null finché Open Waters risponde, e una nave di Open Waters non azzera `status.error` di aisstream, che resta in
  `aisstreamError` di `/api/status` e negli avvisi di salute); `openwaters` in `/api/status`. Pagina: «Fonte: Open Waters AIS» (`SOURCE_LABEL.openwaters`, `sourceKey`) e attribuzione. Test in
  `test/openwaters.test.js` (finto Open Waters locale). Elenchi dei file: come ogni file di `sources/` (sotto). Dettagli e
  limiti in `deploy/README.md`, «Due backend».
- `sources/mqtt.js` e `sources/digitraffic.js` (gruppo 6, lotto B, Piano 89 e resto del 90; `deploy/README.md`, «Digitraffic
  nel server»). `sources/mqtt.js`: client MQTT 3.1.1 minimo scritto da zero, parte pura (`encodeConnect` con sessione pulita,
  keepalive e clientId, `encodeSubscribe`, `encodePingreq`, `encodePuback`, `encodeDisconnect`, e per il broker finto
  `encodeConnack`, `encodeSuback`, `encodePublish`, `encodePingresp`; `encodeLength` 1-4 byte; `Decoder.push(buf)` → pacchetti
  anche spezzati o uniti, tetto `MAX_PACKET` 256 KB, `MqttError` per lunghezze oltre 4 byte o pacchetti guasti; `CONNACK_TEXT`).
  `sources/digitraffic.js`: `create(ctx)` (`name` 'digitraffic', `label` 'Digitraffic', `code` 'dt', `push` true): `ws` con il
  sottoprotocollo 'mqtt' verso `DIGITRAFFIC_MQTT_URL` (default `wss://meri.digitraffic.fi:443/mqtt`), `Digitraffic-User`
  = prima parola di `ctx.userAgent` («BoatRadar/<versione>»), `newClientId()` («boatradar-» + 6 caratteri, uno per processo),
  argomenti `TOPICS` (`vessels-v2/+/location`, `+/metadata`, `status`; `parseTopic` accetta anche `locations`); `watch()`
  ogni secondo (CONNACK e poi SUBACK entro `DIGITRAFFIC_CONNACK_MS` 20 s, PINGREQ ogni `DIGITRAFFIC_PING_MS` 30 s, PINGRESP
  entro 15 s, nessun PUBLISH per `DIGITRAFFIC_SILENCE_MS` 2 min dalla sottoscrizione → `terminate`; collegata solo dopo un
  SUBACK senza 0x80, altrimenti chiusa; `maxPayload` 1 MB; `closeReason` nello stato); attese da `DIGITRAFFIC_RETRY_MS` (15 s) a 5 min, al minimo solo dopo un PUBLISH vero,
  `openWait` (mai più di `DIGITRAFFIC_MAX_PER_MIN` 4 connessioni in 61 s), 429 → `paused` almeno 1 min; conversioni pure
  `toPosition(mmsi, loc)` (`PositionReport`, n.d. AIS così come sono, `ts` = `time` × 1000) e `toStatic(mmsi, meta)`
  (`ShipStaticData` con i soli campi presenti, pescaggio / 10, `Eta` da `decodeEta` di `public/ais-logic.js` con 24/60 per
  ora e minuto n.d., `Dimension` da `refA-D`, MetaData senza `ShipName`; `metaTs` = `timestamp` dei metadati, mandato con
  `emit(msg, { ts })`: `handle()` lo usa come `staticTs` delle fonti esterne e con dati più vecchi di quelli in memoria
  aggiunge solo i campi mancanti, e `infoChanged` copre lo `staticTs` nel passato per i delta); semina REST `seed(since)` all'avvio e dopo un buco di oltre `DIGITRAFFIC_GAP_MS`
  (2 min) all'arrivo del SUBACK (`DIGITRAFFIC_URL`, `DIGITRAFFIC_SEED`; `fromLocationFeature`, `fromVessel`; alla prima i
  metadati solo delle navi con posizione, dopo un buco `vessels?from=`; le due richieste una dopo l'altra, corpo letto a stream
  con il tetto di 32 MB decompressi, `DIGITRAFFIC_SEED_MAX_BYTES` solo per i test); `stats` con `subscribed`, `clientId`, `connections`,
  `reconnects`, `nextRetryAt`, `badPayloads`, `statusUpdated`, `seed`. Ogni gestore in try/catch: un errore chiude la
  connessione, mai il server. Test in `test/digitraffic.test.js` (codec contro byte scritti a mano, conversioni, server vero
  contro il broker finto `test/finto-mqtt.js` e un REST finto con gzip: nave `src` dt con nome, scia, PUBACK, radiofaro
  recente → allarme, broker spento e riacceso, tetto delle connessioni, semina all'avvio e dopo un buco, tre fonti sullo
  stesso MMSI). Pagina: `balticFromBrowser(st)` in fondo a `public/ais-logic.js` (false solo con `digitraffic` fra le fonti
  attive del server, array della vista o oggetto di `/api/status`); in `boatradar.html` `balticServer`, `serverHasBaltic()`,
  `noteServerSources(server, st)` (dal `/status` del giro e dallo stato della vista), `balticStats` (`skipped`, `metaSkipped`):
  con il Baltico dal server `balticReq` risolve null (senza `balticOkAt`), `balticMetaTick` salta, i dati statici del Baltico
  si chiedono con la prima lettura della pagina (`balticMetaOnce`, non più all'avvio); vista fallita (`balticServer = null`) o
  altro server → al giro dopo di nuovo dal browser; vista fallita con il Baltico saltato = `balticDown` (come vista e
  Baltico in errore) e, se per errore di rete, non contata per il passaggio alla riserva; `balticWitnessAt` (vista riuscita
  con il Baltico saltato) fa da `balticOkAt` per `networkDown`; `loadBalticMeta` con `fetchApi` e `BALTIC_TIMEOUT_MS`; `syncCredits` con `{ baltic: !serverHasBaltic() }`. Test in `test/pagina-baltico.test.js`. Misura
  `tools/carico.js --digitraffic N [--durata S]` (`docs/prestazioni.md`, «Fonti»); smoke: sezione «baltico» di
  `tools/smoke-browser.sh` con `tools/smoke-server.js --digitraffic` (porta + 1, BALTICA 230000777).
- `archive.js` (voci 100 e 102; secondo giro: quick_check solo dopo una chiusura non pulita, segnale `<file>.open`, quarantena `.bad-<ms>` con -wal e -shm, al più 3, tetto per transazione anche per eventi e passaggi; `deploy/README.md`, «Archivio SQLite (punti 100 e 102)»): archivio SQLite (`node:sqlite`, caricato solo con
  `ARCHIVE_FILE`, sulla VM `/data/archive.sqlite`) di navi, cambi (nome, destinazione, pescaggio, bandiera), soste nei porti
  (UN/LOCODE di `vendor/unlocode/porti.json`) e passaggi per cella e ora. `openArchive(file, opts)` → `Archive` (`touch`, `position`,
  `flush(now, vessels, { final })` una transazione, `clean`, `backup`, `loadStatic`, `storia`, `viaggi`, `stats`, `close`; un
  errore all'apertura = `ok: false` con un codice e tutti i metodi senza effetto), `PortIndex`, e le funzioni pure della macchina delle
  soste (`stopStep`, `newStopState`, `newLeg`, `legStep`; `ARCHIVE_DEFAULTS`). `server.js`: `ARCHIVE_*` (`ARCHIVE_FILE`,
  `ARCHIVE_FLUSH_MS`, `ARCHIVE_NAVI_DAYS`, `ARCHIVE_CAMBI_DAYS`, `ARCHIVE_SOSTE_DAYS`, `ARCHIVE_PASSAGGI_DAYS`, `ARCHIVE_MAX_MB`,
  `ARCHIVE_CLEAN_HOUR`, `ARCHIVE_FLUSH_MAX_NAVI` (2.000 navi per flush); `ARCHIVE_SEEN_STEP_MS` solo per i test), con l'archivio lo snapshot è spento e i dati statici si
  ripristinano da lì (`restoreArchive`), flush finale sincrono su SIGTERM/SIGINT, `archive` in `/api/status`, route
  `/api/nave/<mmsi>/storia` (`{ mmsi, archive, ok, first, last, cambi: [[t, campo, prima, dopo]] }`) e `/viaggi` (`{ mmsi, archive,
  ok, inPort, viaggi }`; `inPort` solo con la posizione viva entro 5 km dal porto della sosta aperta), 400 per un MMSI non valido.
  Pagina: `historyWords`, `inPortWords`, `voyageWords` di `public/ais-logic.js`, sezione `#history` («Viaggi e storico») di
  `render()` con `voyagesOpen`/`renderVoyages`/`voyagesClear` (due richieste a scheda, testi di ripiego «solo sul server principale»,
  tutto con `esc()`). Soste: con una sosta aperta e la nave entro 5 km dal suo porto non se ne apre un'altra; stato per nave senza buffer di fix
  (viaggio provvisorio `prov`), l'ultimo fermo si scrive in `leg_*` della sosta aperta; archivio danneggiato = quarantena `.bad`, poi
  `.backup`; senza apertura e con `SNAPSHOT_FILE` torna lo snapshot; il flush finale non scrive l'ora dei passaggi in corso. Va nella `COPY` del `Dockerfile`, nei `paths` di `deploy-backend.yml` e `browser.yml`, nel `buildFilter` di
  `render.yaml`, in `node --check` di `test.yml` e nell'elenco di `test/api-pagina.test.js`. `test/helpers.js`, `tools/smoke-server.js` e
  `tools/carico.js` tolgono le `ARCHIVE_*` dell'ambiente; misura `tools/carico.js --archivio`. Test in `test/archivio.test.js`,
  `test/soste.test.js`, `test/archivio-server.test.js`, `test/viaggi-logica.test.js`, `test/pagina-storico.test.js`.
  Voce 49 (pescaggio nel tempo, rada e banchina; test in `test/pescaggio.test.js`, `test/rada-banchina.test.js` e i casi della voce
  in `test/viaggi-logica.test.js`, `test/archivio-server.test.js`, `test/pagina-storico.test.js`): tabella `pescaggi(id, mmsi, t, lat,
  lon, prima, dopo)` (indici `pescaggi_mmsi_t`, `pescaggi_t`; `cambiDays`, nel tetto dello spazio dopo `cambi`); `Archive.draught(mmsi,
  value, t, pos)` da `handle()` solo quando `v.draught` cambia (il riferimento si sposta solo con un cambio di almeno
  `draughtStep` 0,1 m o al primo valore: nessun filtro sulle oscillazioni, decisione di Lorenzo), coda `draughts` con il tetto
  `pendingMax` (`dropped.pescaggi`), scritta nello stesso flush (al più `flushMaxNavi` per transazione, tolta dalla coda dopo il
  COMMIT). Colonne `rada_ms` e `banchina_ms` in `soste` (`ALTER TABLE` solo se mancano, `user_version` resta 1): `stopStep` somma
  l'intervallo fra due fix nella classe del fix precedente (`stopClass` di `public/ais-logic.js`: in una zona `Z…` sempre 'rada' (anche di tipo ormeggio o sosta, anche non da fermo), con
  `navStat` 1 'rada', con `navStat` 5 'banchina' anche oltre `enterM`, altrimenti 'rada' da ferma oltre `enterM` dal porto e 'banchina' negli altri casi);
  l'attesa in rada nasce solo dentro una sosta, e una sosta si apre solo entro `enterM` (3 km) da un porto o in una zona `Z…` già trovata (voce 98,
  almeno 3 navi distinte): una nave all'ancora oltre 3 km da ogni porto e fuori da ogni zona non genera nessuna sosta; un buco oltre
  `gapMs` e il primo fix dopo un riavvio non contano. Una rada `Z…` seguita dalla sosta nel porto vicino sono due soste distinte.
  `viaggi(mmsi, { pos, now })` torna anche `soste` (le ultime 10: `arr`, `dep`, `radaMs`, `banchinaMs`, `pesc` = `[prima del primo cambio, dopo l'ultimo]`
  dentro la sosta (due query per sosta, senza tetto) e `carico`: 'caricato' / 'scaricato' / null con `loadKind`, soglia `LOAD_STEP` 0,5 m; i cambi fuori dalla sosta non
  contano) e `inPort` con gli stessi campi; `shipTypes(mmsis)` (tipo, a blocchi di 500) per il replay. Pagina: `stopWords`,
  `inPortExtra`, `loadKind`, `stopClass` di `public/ais-logic.js`; in «Viaggi e storico» la riga `.stopinfo` e l'elenco «Soste recenti»
  (`#stops-title`, righe da 44 px su telefono), tutto con `esc()`.
- `replay.js` (voce 61, traffico passato; `deploy/README.md`, «Traffico passato (voce 61)»): file giornalieri `<REPLAY_DIR>/AAAA-MM-GG.brp`
  (sulla VM `/data/replay`) con una posizione per nave ogni 2 minuti per 7 giorni pieni più quello in corso, separati dall'archivio SQLite e con un tetto proprio di
  2 GB (`REPLAY_MAX_MB`), costo 0 €; spento senza `REPLAY_DIR` e su Render. Dopo un riavvio la mappa delle posizioni riparte vuota: nei primi 10 minuti (`WARMUP_MS`) un giro con meno navi di metà dell'ultimo scritto non si scrive (buco vero, `replay.dropped.cold`); poi si scrive comunque. Formato v1: blocco = intestazione di 32 byte (`BRP1`, versione,
  passo in s, numero di navi, tMin, tMax, lunghezza, CRC32) + corpo `deflateRaw` di 21 piani di byte (MMSI come differenza, dt, lat e lon × 1e5,
  sog e cog, flag: stato di navigazione 4 bit, `approx`, classe A: aggiunto al piano per far arrivare la classe al campione); `encodeChunk`,
  `decodeChunk` (e le `…Async` nel pool di thread), `scanChunks`, `parseHeader`. `replayAt(a, b, t, box, { limit, staticOf })` interpola fra i
  due blocchi a cavallo di t con `positionAt`/`interpolate` della voce 42 (ritardo di una nave oltre lo scarto: la sua ultima posizione stimata,
  `ago`), dentro il riquadro (`inBox`, anche attraverso l'antimeridiano) e, oltre `limit` (6.000), il campione per importanza
  (`sampleByImportance`). `ReplayStore` (`init`, `round(positions, now, live)` ogni passo allineato ai multipli, `prune(now)` per giorni e tetto
  mai il giorno corrente, `range()`, `at(t)` con cache LRU di `cacheChunks` 8 blocchi; all'avvio un blocco finale guasto si taglia con
  `ftruncate`). `server.js`: `REPLAY_DIR`, `REPLAY_STEP_MS` (solo test, smoke e misure), `REPLAY_DAYS`, `REPLAY_MAX_MB`, `REPLAY_LIMIT`,
  `REPLAY_CACHE_CHUNKS`, `REPLAY_MAX_CONCURRENT` (richieste a `/api/replay` in corso insieme, 4; oltre 503 con `Retry-After: 2`); `/api/replay?bbox=&t=` → `{ replay, ok, t, round, from, to, stepMs, total, sampled, cols, rows }` con le righe
  `[mmsi, lon, lat, sog, cog, navStat, ago, approx, shipType]` (tipo dalla memoria o da `archive.shipTypes`, nessun nome; `t` non valido 400 anche
  senza `REPLAY_DIR`; senza `REPLAY_DIR` `{ replay: false }`; archivio chiuso o in errore `{ replay: true, ok: false }`); `replay` in `/api/status`.
  Pagina: `decodeReplay`, `replayTimeLabel`, `replayWords` di `public/ais-logic.js`; in `boatradar.html` il pulsante `#replaybtn` («⏱ Traffico
  passato», anche su telefono), la barra `#replay-bar` (cursore `#replay-t` con passo di 2 min, «−1 h», «−2 min», «+2 min», «+1 h», «Torna alla
  diretta», nota `#replay-note` con `role="status"`), stato `replay` dichiarato prima di `anim`, pallini nel pane `replay` (410, canvas suo,
  colore del tipo, filtro per tipo valido) e `body.replay-on` che nasconde navi vive e strati; niente fotogrammi di animazione con la barra
  aperta; 250 ms di quiete e la richiesta precedente annullata; Esc e «Torna alla diretta» chiudono e il focus torna a `#replaybtn`; un
  tocco sulla mappa sceglie la nave del passato (`pickReplay`). Misura: `tools/carico.js --replay [--ore N]` (`docs/prestazioni.md`,
  «Traffico passato»). Va nella `COPY` del `Dockerfile`, nei `paths` di `deploy-backend.yml` e `browser.yml`, nel `buildFilter` di
  `render.yaml`, in `node --check` di `test.yml` e nell'elenco di `test/api-pagina.test.js` (lo controlla `test/replay.test.js`).
  `test/helpers.js` e `tools/smoke-server.js` tolgono le `REPLAY_*` dell'ambiente (`--replay` di `smoke-server.js`, porta + 5, per la
  sezione «replay» di `tools/smoke-browser.sh`). Test in `test/replay.test.js`, `test/replay-server.test.js`, `test/replay-logica.test.js`,
  `test/pagina-replay.test.js`.
- `rade.js` (punti 38, 70, 98; `deploy/README.md`, «Rade, ormeggi e pagina del porto»): rade e ormeggi dai dati, funzioni e classi pure.
  `cell500` (fasce di 0,0045° di latitudine, colonne per fascia = floor(80000 × cos(latitudine del centro della fascia)), id =
  fascia × 80000 + colonna), `cellCenter`, `neighbors8`, `stillKind` (ferma = sog < 0,5 o `navStat` 1 ancora / 5 ormeggio; 'a'
  ancora, 'm' ormeggio, 'o' ferma per velocità; niente «sog < 3»), `StillCounter` (al più +1 per nave all'ora, buffer cella →
  `{ w, a, m, n, t }` scaricato con un upsert da `archive.js`; `take`, `restore`, `size`, `ships`, `dropped`; scostamento dalla voce 98
  scelto dal coordinatore della sessione (Claude), da confermare con Lorenzo: `n` = navi distinte, +1 con lo stesso decadimento di `w` solo
  se la nave è nuova o conta in una cella non adiacente (oltre le 8 `neighbors8`) all'ultima in cui ha contato, mai nella stessa
  cella o fra celle vicine (secondo giro); `lastCell` mmsi → cella con il tetto di `shipMax`, e dopo un riavvio la rilegge con
  `lookup` dalla tabella `nave_cella(mmsi, cella, t)` di `archive.js` (`dirty`, `takeShips`/`restoreShips`, scritta nello stesso flush, pulita
  con `ARCHIVE_NAVI_DAYS`)), `scoreAt`/`decayScore` (decadimento senza
  UPDATE: ogni conteggio vale 2^((t − `T0`) / 30 giorni), `T0` 1/1/2026 UTC, peso adesso = somma × 2^(−(adesso − T0) / 30 giorni)),
  `buildZones` (celle con peso ≥ `RADE_DEFAULTS.soglia` 5 più le 8 vicine, componenti connesse, la zona nasce solo se la somma di `n`
  delle sue celle calde è ≥ `RADE_DEFAULTS.navi` 3 meno `NAVI_TOL` 0,5, perché `n` decade come `w` (`ARCHIVE_RADE_NAVI`): una nave ferma
  10 ore non fa più una zona né una sosta «Z…»; tipo rada / ormeggio / sosta, parità = sosta; id `Z<cella più pesante>` solo per le
  zone nuove: con l'opzione `known` (id → `{ cells, rank: [soste, −nascita] }`, da `Archive._knownZones`: le zone di adesso più i
  codici `Z…` di `soste`, la cella dell'id come àncora, quindi anche dopo un riavvio) una zona che contiene una cella di un id noto
  lo tiene, prima l'id la cui cella è nella zona, con due id vince chi ha più soste, poi la nascita più vecchia; tetti `hotMax` e
  `zonesMax`, con le proprietà non enumerabili `cut` e `hotCut`; è un generatore, `buildZonesAsync` cede al ciclo degli eventi ogni
  `stepCells` 2.000 unità di lavoro con lo stesso risultato), `ZoneIndex`,
  `AreaIndex` (avvolge `PortIndex`: vince il porto, altrimenti la zona con `cc` null e `zone: true`; `stopStep` non cambia),
  `zoneName`, `KIND_LABEL`. `archive.js`: tabella `celle_sosta(cella, w, a, m, t, n)` (la colonna `n REAL NOT NULL DEFAULT 0`
  si aggiunge con `ALTER TABLE` solo se manca e, solo allora, `n = MIN(w / 5, 3 × 2^((t − T0) / 30 giorni))` per le righe di prima),
  `nave_cella` (`user_version` resta 1); `clean()` crea `celle_sosta_w` sul peso e l'indice `soste_porto_partenza` (non più all'apertura: non blocca l'avvio) e fa il `COUNT(*)` una volta; `position()` conta solo fuori da 8 km (`minPortM`) da un porto; `clean()` toglie
  le celle sotto `minWeight` 0,5 e quelle oltre `celleMax` 500.000 (`ARCHIVE_CELLE_MAX`), `celle_sosta` nel tetto dello spazio dopo
  `passaggi`; `zones(now)` (asincrona a blocchi e a passi, mai due insieme, dopo `clean` e all'avvio; `stats().rade.zonesMaxSliceMs` = il tratto più
  lungo fra due cessioni, `hotCut`), `rade(box, now)` (filtro per intersezione del riquadro della zona con il bbox, non il centro),
  `portInfo` (id sconosciuto: ripiego sulla zona che contiene il punto dell'ultima sosta con quel codice; `viaggi()` fa lo stesso),
  `destination(mmsi, dest, eta, pos, now)` (da `handle()` quando cambiano destinazione o ETA), `porto(code, now, { posOf, infoOf })`
  (arrivi = ETA fra adesso e +7 giorni, in porto = soste aperte, partite = ultime 24 h, ognuna al più `portoMax` 200); le soste in
  una zona hanno `porto = 'Z…'`; `viaggi()` e `inPort` capiscono i codici `Z…` (con `kind`). `stats().rade`. `server.js`:
  `/api/porto/<codice>` (codice `[A-Z]{2}[A-Z2-9]{3}` o `Z\d{1,10}`, altrimenti 400; senza `ARCHIVE_FILE` `{ code, archive: false }`;
  risposta `{ code, name, kind, archive, ok, time, arriving, inPort, departed, counts }`, in una cache di `PORTO_CACHE_MS` 5 s per
  codice con `sendCached`; un codice `Z…` sconosciuto o scaduto = 404 JSON con CORS `{ code, archive, ok: false, gone: true }`, che la
  pagina dice «Zona non più disponibile») e `/api/rade?bbox=` (`{ archive, ok, time, zones, zonesCut, hotCut }`; ogni zona è `[id, lat,
  lon, tipo, peso, minLat, minLon, maxLat, maxLon]`, senza le celle: attenzione, l'ordine è lat, lon, opposto di `LOC_COLS`). Variabili
  `ARCHIVE_CELLE_MAX`, `ARCHIVE_STOP_MS`, `ARCHIVE_RADE_SOGLIA`, `ARCHIVE_RADE_NAVI` (default 3), `PORTO_CACHE_MS`
  (`ARCHIVE_RADE_RECOMPUTE` solo per i test). Rischio noto: il peso conta ore-nave, quindi la mitigazione (scostamento dalla voce 98)
  sono le navi distinte `n`; restano due limiti: tre navi che si fermano a caso nello stesso posto fanno una zona, e una nave che alterna fra
  celle non adiacenti conta di nuovo; i tetti `hotMax` 30.000 e `zonesMax` 10.000
  restano. La pagina: `radeColors` si legge con `Object.hasOwn` (tipo sconosciuto = colore della sosta); dopo la pagina del porto
  e il clic su una riga il focus va a `#panel-head`.
  Pagina: `portPageWords(resp, now, units)` e `radeColors` di `public/ais-logic.js`; `inPortWords`, `portShort` e `voyageWords`
  parlano di rada, ormeggio e sosta; `boatradar.html`: pulsante `.portbtn` («Navi in arrivo e in porto», «Navi in questo porto»,
  «Navi in questa rada»…) in «Viaggi recenti» e nella riga «Porto» della scheda (solo con porto trovato e senza dubbio),
  `showPortPage`/`renderPortPage` (`#port-page` in `#content`, tre gruppi, righe `data-port-ship`, tutto con `esc()`,
  `portPageClear` da `deselect`) e strato `#lay-rade` «Rade e ormeggi» (zoom ≥ 10, `RADE_ZOOM`, `fetchRade`/`syncRade`/`drawRade`,
  pane `rade` 305, rettangoli, rada tratteggiata, 404 o `archive: false` = nota e niente altre richieste). Va nella `COPY` del
  `Dockerfile`, nei `paths` di `deploy-backend.yml` e `browser.yml`, nel `buildFilter` di `render.yaml`, in `node --check` di
  `test.yml` e nell'elenco di `test/api-pagina.test.js` (lo controlla `test/rade.test.js`). Test in `test/rade.test.js`,
  `test/archivio-rade.test.js`, `test/porto-server.test.js`, `test/porto-logica.test.js`, `test/pagina-porto-navi.test.js`,
  `test/pagina-rade.test.js`. Misura: `tools/carico.js --rade [--giorni N]` (`docs/prestazioni.md`, «Rade e ormeggi»). Smoke:
  sezione «porto» di `tools/smoke-browser.sh` con `tools/smoke-server.js --porto` (porta + 4, archivio temporaneo).
- `standby.js` (dal 01/12/2026): staffetta di aisstream fra la VM e Render con l'unica chiave. Classe pura `Standby`
  (`STANDBY_DEFAULTS`: `checkMs` 60 s, `downMs` 3 min, `upMs` 2 min, `timeoutMs` 10 s; `check(ok, now)` → 'take' |
  'release' | null; `stats()`). `server.js`: con `AISSTREAM_STANDBY_URL` (l'`/api/status` della VM, impostata solo su
  Render in `render.yaml`) `connect()` di `sources/aisstream.js` non apre aisstream finché la riserva aspetta (`standbyWaiting()`),
  `standbyCheck()` controlla il principale e prende o lascia la chiave con `ais.take()`/`ais.release()` (chiusura con codice
  1000 senza riconnessione, nostra: non conta per la pensione; a «take» in pensione si aspetta il tentativo dell'ora), `standby` in
  `/api/status`, nessun avviso di `health.js` in attesa (`ctx.standby`). Test in `test/standby.test.js`. Va nella `COPY`
  del `Dockerfile`, nei `paths` di `deploy-backend.yml` e `browser.yml`, nel `buildFilter` di `render.yaml`, in `node
  --check` di `test.yml` e nell'elenco di `test/api-pagina.test.js`. Sentinella dei server: `.github/workflows/sentinella.yml`
  (catena di esecuzioni da 5 h 40 min, ognuna mette in coda la successiva all'inizio, non dal cron; se una muore prima, la
  riavvia `guardia-sentinella.yml`, avviata dall'ultimo passo di ogni esecuzione (e da `workflow_run` per quelle avviate
  da una persona: niente `workflow_run` per quelle con `GITHUB_TOKEN`); controllo ogni 3 min;
  `deploy/README.md`, «Staffetta di aisstream e sentinella»).
- Cancello delle chiavi di deploy della VM (dal 02/12/2026): ogni chiave (`VM_SSH_KEY` di ogni repo) pubblica solo il
  suo progetto. In comune a tutti i progetti, sta nella repo [lorenzomp7/GateVM](https://github.com/lorenzomp7/GateVM)
  (fino al 02/12/2026 in `vm/` di questa repo); `deploy-backend.yml` gli manda il pacchetto. Rimandi in `deploy/README.md`,
  «Cancello delle chiavi di deploy».
- `boatradar.html`: tutta l'interfaccia (mappa, scheda nave, ricerca proprietari).
- `public/ais-logic.js`: funzioni pure della pagina (tipi di nave, ETA, ricerca locale, età della posizione, filtri…), modulo UMD
  (`window.AisLogic` nel browser, `require` in Node) con test in `test/ais-logic.test.js` (filtri: `test/filtri-logica.test.js`).
  server.js lo usa per i limiti di conservazione (`retentionMs`) e i filtri (`parseFilter`, `filterKey`, `passesFilter`)
  e lo serve da un elenco fisso; va nella `COPY` del `Dockerfile` e in `pages.yml`, che nella pagina pubblicata
  aggiunge `?v=<commit>` allo script contro la cache (lo controlla un test).
- Scelta della nave toccata (punto 10): un clic sulla mappa raccoglie le navi entro `pickRadius` (8 px, 20 px su schermo
  touch; `canvasTolerance` 4/12 px per il renderer) con `nearbyMarkers` di `public/ais-logic.js`; con più navi la pagina
  apre il popup «N navi qui» (`pick()`, test in `test/pagina-scelta.test.js`): raggio del dito se l'evento viene da un
  dito (`pickTouch`), almeno il doppio del simbolo per ogni marker, al massimo 15 righe (`pickLimit`) più «e altre N:
  avvicina la mappa» (zoom + 2), altezza sullo spazio fra header e scheda (`pickMaxHeight`, almeno ~3 righe).
- Filtri nella pagina (punto 9 b): legenda «Legenda e filtri» con un pulsante per tipo (`aria-pressed`; spento = anello
  vuoto e testo barrato) e pannello «Filtri» (movimento, velocità da/a, «ricevute negli ultimi», stato di navigazione,
  «Mostra tutte»), salvati in `localStorage['boatradar:filtri']` come `filterKey` con davanti il marcatore di versione
  `v=2&` (`savedFilterText`; nessun tipo acceso = `types=` dopo il marcatore, nessuno stato di navigazione acceso =
  `status=`; velocità e «ricevute negli ultimi» fuori dalle liste delle tendine portate al valore più vicino). Un valore
  senza marcatore è di prima del punto 18 e `readFilter` lo legge con `migrateSavedFilter`: `other` comprendeva anche le
  unità veloci, quindi si aggiunge `highspeed`.
  Il filtro vale sempre nella pagina (`passesFilter` su tutte le fonti unite, anche il Baltico, anche su una risposta chiesta
  col filtro di prima) e, se attivo, va nella vista e nella prova della VM (`viewQuery`); la nave selezionata non si filtra
  mai; nessun tipo o nessuno stato acceso = niente vista né Baltico (`include=` sì; da un server di riserva la prova della VM
  è solo `/status`). Mappa vuota per i filtri: « · nessuna nave con questi filtri» e il pulsante «Mostra tutte» accanto alla
  riga di stato; dopo una ricarica con filtri del pannello `#filters` parte aperto. Esc con il focus nella legenda chiude
  prima «Filtri», poi la legenda (dopo gli Esc del popup e della ricerca); su telefono il titolo resta fisso in cima.
  Un cambio di filtro chiude il popup «N navi qui». I giri sono numerati (`roundSeq`): uno più vecchio dell'ultimo avviato
  non tocca marker né riga di stato. Test in `test/pagina-filtri.test.js`.
- Filtri rapidi (lotto C media-3, punti 73, 74; funzioni pure nella sezione «Lotto C (media-3, punti 73, 74)» dopo
  `followPan` in `public/ais-logic.js`, sezione della pagina dopo l'avviso). Punto 73: nastro `#ribbon` (`role="toolbar"`,
  «Filtri rapidi») dentro l'header, su una riga sua sotto la riga di stato (`order: 7`; nel DOM dopo `#mode`, così l'ordine
  di Tab segue quello visivo): «Tutte», una pillola per tipo
  (`RIBBON`: chiavi di `TYPES` con nomi corti, Cisterne = `tanker`, icone `aria-hidden`) e «Ferme»; `ribbonState(filter,
  { noTypes })` → pillole premute (`aria-pressed`, premuta = pieno giallo con testo scuro come «Segui»), `ribbonApply(key,
  filter, { noTypes, noStatus })` → `{ q, none }` per `setFilter(parseFilter(q), none)`: un tipo = `types` con solo quella
  chiave (gli altri criteri restano), di nuovo sulla stessa o «Tutte» = tipi liberi (anche da «nessun tipo acceso»), con
  più tipi accesi dalla legenda nessuna pillola di tipo premuta; «Ferme» = `moving=0` acceso/spento, il tipo resta.
  `filterQuery` = `queryOf` della pagina. Il nastro scrive solo con `setFilter`, che chiama `syncRibbon()` e `syncUrl()`.
  Tabindex mobile (un solo Tab; frecce sinistra/destra con il giro, Home, Fine; `scrollIntoView({ inline: 'nearest' })`,
  mai animato); pillole da 32 px, 44 px su telefono; scorre in orizzontale (`overflow-x: auto`; la rotella verticale lo
  gira lo script, solo se c'è da scorrere). L'header resta largo come prima: `flex-wrap: wrap`, nastro con
  `contain: inline-size`, `width: 100%` e margine destro negativo pari al `gap` (nessun contributo alla larghezza,
  allineato al titolo), e su computer `#status` con base 0 (prende lo spazio che resta e va a capo dentro di sé, come
  prima). Su telefono la legenda usa `--header-b` per l'altezza massima (l'header cresce col nastro). `#results` si apre
  sotto il campo di ricerca, non sotto l'header: `top` da `--q-b` (fondo di `#q` dentro l'header, scritto da un
  `ResizeObserver` sull'header, al `resize` e al focus del campo). Link (decisione 13 del piano): `?tipi=…&moto=0|1`
  (`parseLink` dà `types`, `moving` solo se validi; `linkUrl` li scrive dopo `mmsi` e `segui`), all'avvio sostituiscono
  tipi e movimento del filtro salvato (`applyLinkFilter`, dal blocco di avvio dei filtri; gli altri criteri restano, e si
  salva); senza, il filtro salvato resta com'è. L'indirizzo segue il filtro (`currentLink`), anche «Condividi». Test in
  `test/nastro-logica.test.js`, `test/link-logica.test.js` e `test/pagina-nastro.test.js`.
  Punto 74: ultima pillola del nastro «Filtri · N» (`#rb-panel`, N come il conteggio della legenda, nome accessibile
  «Filtri, N attivi»; `position: sticky; right: 0`, sempre in vista anche a nastro non scorso, con `scroll-padding` perché
  il focus delle altre pillole non le finisca sotto) che apre
  `<dialog id="fpanel">` con `showModal()` (top layer, il resto inerte; senza `showModal`, nei test, `hidden = false`; stato
  in `fp`, mai in `element.open`): una bozza (`fp.draft`, `fp.none`) presa dal filtro all'apertura, controlli in
  `<fieldset>` (tipi, movimento, velocità, ricevute negli ultimi, stato di navigazione, carichi pericolosi; id `fp-…`),
  piè fisso con «Cancella tutto» (bozza vuota, resta aperto) e «Mostra N navi» (`setFilter` e chiude). Il numero
  (`previewCount` sulle navi in mappa nella vista, senza richieste; `filterWithin(a, b)`: esatto se la bozza è uguale o
  più stretta del filtro applicato o non mostra niente, altrimenti «Mostra almeno N navi»; «almeno» anche con un campione
  del server, salvo con una bozza senza tipi o senza stati; a 0 navi esatte «Nessuna nave con questi filtri» con nome
  accessibile «Applica: …») si ricalcola a ogni modifica e alla fine di ogni giro mentre è aperto (riga dopo `renderList()` di
  `loadLocations`); `#fpanel-live` (sr-only, `aria-live`) lo annuncia dopo 400 ms di quiete. `showLabel`, `formatCount`
  (punto delle migliaia senza `Intl`). Focus sul primo controllo all'apertura, sulla pillola «Filtri» alla chiusura; Esc
  (listener `keydown` in capture, `preventDefault` + `stopPropagation`: prima di popup, legenda e scheda), × , clic sullo
  sfondo (solo se anche `pointerdown` era sullo sfondo) e `cancel` (tasto Indietro di Android) chiudono senza applicare;
  `close` da fuori tiene `fp` allineato. Su computer 380 px a destra, su telefono a tutta altezza con controlli da
  44 px. La legenda e il suo «Filtri» restano com'erano (effetto immediato). Filtri attivi `#chips` (`role="group"`)
  sotto il nastro (`order: 8`, stessa tecnica per la larghezza, una riga sola che scorre: l'header non cresce con i
  criteri): `activeChips(filter, none)` → un pulsante per criterio (un tipo col nome della sua pillola: «Cisterne»,
  «Rimorchiatori»; «Da 5 a 20 kn», «Ultimi 15 min», «Ferme», «Carichi pericolosi», «Nessun tipo»…, nome
  accessibile «Togli il filtro: …»), `withoutChip` lo toglie (velocità da e a insieme); con 2 o più «Cancella tutto»
  (`setFilter(null)`); nascosta senza filtri; dopo il tocco il focus va al pulsante che ha preso il posto, altrimenti alla
  pillola «Filtri». Test in `test/pannello-filtri-logica.test.js` e `test/pagina-filtri-pannello.test.js`.
  Integrazione con il lotto B («Solo le mie navi», `favOnly`, `fav=1` solo della pagina: mai nella vista, al server o nel
  link): pillola «★ Le mie navi» (`#rb-fav`, dopo «Ferme», `aria-pressed` = `favOnly`) che chiama `setFavOnly(!favOnly)`
  (tipi e altri criteri restano; anche le pillole di tipo e i chip lasciano `favOnly` com'è, «Cancella tutto» lo spegne);
  conta in «Filtri · N»; chip «Solo le mie navi ×» per primo (`activeChips(filter, { …, fav })`, `withoutChip` dà `none.fav`
  solo se c'era); casella `#fp-fav` nella bozza del pannello (`fp.none.fav`, applicata con `setFilter(…, fp.none)`).
  `previewCount` con `draftNone.fav` conta solo le preferite (`it.fav`) più la selezionata: esatto se la bozza è dentro il
  filtro applicato (le preferite arrivano tutte con `include=`, quindi il campione del server non conta) e sempre con
  `favCount === 0` («Nessuna nave con questi filtri»); acceso solo nel filtro applicato → «almeno».
- Movimento fluido (punti 13, 63, 42): ogni marker tiene gli ultimi 3 fix (`m.track`, `pushFix`: stessa ora con
  coordinate diverse sostituisce l'ultimo, come `m.props`) e la posizione disegnata (`m.shown`); la mappa mostra le navi
  all'ora di riproduzione (ora corretta − 15 s, `ANIM_DELAY_MS`; `playbackTime` riparte dall'ora vera se è avanti più di
  2 s, es. orologio corretto dopo un primo `/api/status` in errore), calcolata una volta per fotogramma o giro:
  fra due fix l'interpolazione (rotta mai 360/511: quella valida di b o di a, o null), oltre l'ultimo la stima da velocità
  e rotta (`positionAt`: al massimo 242 s fino a 3 kn, 122 s oltre, mai per le navi ferme; `final` quando non si sposta
  più; `rhumbDestination` sempre finita anche ai poli). Età e dissolvenza del punto 8 restano del fix. Un solo ciclo
  (oggetto `anim`, con `anim.stats`): ogni 3 s sceglie nella vista al massimo `ANIM_MAX` (500) navi in movimento per
  `animPriority` (la selezionata sempre) e ricalcola le altre in un colpo; negli altri fotogrammi, ogni `frameInterval` ms
  (ridisegno misurato avvolgendo `renderer._redraw`), muove le scelte con `approach` (mai indietro sotto 300 m verso un
  bersaglio che avanzerà; verso uno `final` torna senza salti); le navi che escono dalle scelte scivolano alla loro
  posizione in al più `SETTLE_MS` (`anim.settle`). `setLatLng` solo da 0,5 px e mai con coordinate non finite. Senza navi
  da muovere nessun fotogramma (un `setTimeout` alla prossima scelta); con il prossimo passo oltre 100 ms un `setTimeout`
  (`animWake`) e poi un solo `requestAnimationFrame`. Pausa con mappa in movimento e scheda nascosta. Interruttore
  «Movimento fluido e posizione stimata» (`#smooth` nella legenda, `localStorage['boatradar:movimento']` '1'/'0'; senza
  scelta acceso, spento con `prefers-reduced-motion`, anche se cambia a pagina aperta; la casella mostra lo stato vero):
  spento, o senza `requestAnimationFrame`, marker all'ultimo fix e ciclo fermo. Riga «Posizione» in scheda (ultimo
  segnale / fra due segnali / stimata / segnale precedente, `positionWords`). Test in `test/movimento.test.js` e
  `test/pagina-movimento.test.js` (ora manuale, coda di `requestAnimationFrame`, risvegli `animWake` e `page.setMedia` di
  `test/pagina-helpers.js`). `tools/smoke-server.js` fa avanzare le navi lungo la rotta a ogni ripetizione (`--navi N`:
  navi di `tools/carico.js`; test in `test/smoke-server.test.js`); misura nel browser con `tools/misura-pagina.sh`
  (ordine alternato spenta/accesa/accesa/spenta e mediane, ridisegni divisi per causa, finestre dei dati dai segni
  `boatradar:load-start`/`-end`; soglie e perché in `docs/prestazioni.md`, «Pagina»). `ANIM_MAX` 500 e `ANIM_MIN_MS` 16
  restano finché reggono le soglie sui ridisegni causati dall'animatore; altrimenti `ANIM_MAX` 200 e `ANIM_MIN_MS` 50.
- Pannello con l'elenco (punto 71): `#sheet` «Navi in quest'area». Telefono (≤ 640 px): sempre in basso a tre altezze
  (`sheetStops`: chiuso 72 px con il conteggio, metà, aperto fin sotto l'header; `sheet.stop`, `--sheet-h` su `:root` per
  scheda, attribuzione, toast e legenda); maniglia (`#sheet-handle`, e `#panel-handle` della scheda, che ha la stessa
  altezza e si apre a metà): tocco/Invio/Spazio, frecce, trascinamento con pointer event e solo `transform` (`snapStop` sulla
  velocità degli ultimi 100 ms; durante il trascinamento click, frecce ed Esc non fanno niente e `setStop` lo annulla;
  `pointercancel` e `lostpointercapture` all'altezza più vicina). Salendo `--sheet-h` cambia subito, scendendo a fine
  discesa (`sheet.hold`). Chiudendo la scheda il pannello torna all'altezza di prima (anche dopo una rotazione), con il
  focus sulla riga; aprendola si chiudono il popup «N navi qui» (anche quando il pannello sale) e, su telefono, la legenda.
  Computer: `#listbtn` «☰ Elenco» (`aria-pressed`, `body.list-open`) lo apre a destra, sotto la scheda. Righe (`listRows`,
  al massimo 100, «e altre N») delle navi in mappa già filtrate nella vista, ordinate per nome/velocità/ultimo segnale/tipo
  (senza tipo in fondo; `localStorage['boatradar:ordine']`, solo chiavi proprie con `Object.hasOwn`), ridisegnate a ogni
  giro e `moveend` solo se visibili, cambiate e senza un puntatore premuto nell'elenco (focus sulla stessa nave, se sparisce
  sulla prima riga o sulla maniglia); a elenco chiuso solo il conteggio. Nota « · M di N nei dintorni: avvicina…» solo se
  il server ha mandato un campione (`worldShown` < `worldTotal`) per il filtro di adesso (`worldKey`, `activeFilterKey`).
  Nave scelta: su telefono zoom almeno 11 (da una riga); `keepVisible` → `panBy(panToKeepVisible(…))` (senza animazione con
  `prefers-reduced-motion`): sotto l'header, su telefono sopra la cima più alta di pannello, legenda e attribuzione, su
  computer a sinistra della scheda o dell'elenco (`rightInset`). Esc: popup, risultati, scheda, pannello. Test in
  `test/pannello-logica.test.js` e `test/pagina-pannello.test.js` (anche il trascinamento con pointer event finti).
- `vendor/leaflet/` (punto 85): Leaflet 1.9.4 preso da `npm pack leaflet@1.9.4` (integrità controllata con
  `npm view leaflet@1.9.4 dist.integrity`; licenza BSD-2-Clause in `LICENSE`): `leaflet.js`, `leaflet.css` e le 5
  immagini di `images/`, file identici al pacchetto (SHA-256 di js e css fissati in `test/leaflet-locale.test.js`). La
  pagina non carica niente da CDN (nessun `https://` in `<script src>`/`<link href>`); senza `window.L` la riga di stato
  lo dice, come per `AisLogic`. `server.js` serve solo i file dell'elenco fisso `ASSETS` (`{url: [file, tipo, cache]}`;
  `vendor/` con `public, max-age=86400`, il resto `no-store`; ogni altro percorso 404). Js e css nella `COPY` del
  `Dockerfile`, le immagini con `COPY vendor/leaflet/images/`; `vendor/**` nei `paths` di `deploy-backend.yml`,
  `browser.yml`, `pages.yml` e nel `buildFilter` di `render.yaml`; `pages.yml` li copia in `_site/vendor/leaflet/` e
  aggiunge `?v=<commit>` a js e css; `LICENSE` va nell'immagine Docker e su Pages (server.js non la serve: 404).
  Per aggiornare Leaflet: stessi passi con la nuova versione, nuovi SHA-256 in `test/leaflet-locale.test.js` e, dato che
  la VM serve `vendor/` con un giorno di cache (`max-age=86400`, senza `?v=`), chi apre la pagina dalla VM può tenere i
  file vecchi fino a un giorno dopo il deploy (Pages no: `?v=<commit>`).
- `vendor/naturalearth/` (gruppo 5, lotto C, punto 50): `mari.json` (289 mari con nome e 1.081 porti di Natural Earth
  v5.1.2, pubblico dominio, 175 KB, 70 KB gzip da Pages; la VM lo serve senza gzip, 175 KB), generato da `tools/mari-ne.js` (scarica i due GeoJSON dal tag o li legge
  con `--da`, controlla i loro SHA-256, Douglas-Peucker a 0,05°, centesimi di grado, anelli aperti a differenze;
  deterministico), `LICENSE` (copia di `LICENSE.md` del tag) e `README.md` (fonte, SHA-256 d'origine, comando). SHA-256
  di `mari.json` fissato in `test/mari.test.js`; la pagina lo chiede con `?v=` = primi 12 caratteri (`MARI_V`):
  rigenerandolo vanno cambiati tutti e due. `ASSETS` con `VENDOR_CACHE` (README e LICENSE 404), `COPY` del `Dockerfile`
  con `LICENSE`, copiati da `pages.yml` in `_site/vendor/naturalearth/`; `vendor/**` è già nei `paths` e nel `buildFilter`.
- `vendor/unlocode/` (Piano 37 e 69): `porti.json` (formato `v` 2: 12.299 porti UN/LOCODE con posizione, 127 alias, 2
  codici in più, 11 nomi ambigui, 153 nomi con omonimi di posizione ignota, 360 nomi condivisi, 28 parole; 328 KB, 174 KB
  gzip da Pages; la VM lo serve senza gzip; limite del test 340 KB), generato da
  `tools/porti-locode.js` (scarica `code-list.csv` e `alias.csv` di datasets/un-locode al commit `COMMIT` 15762f4 e
  `ne_10m_ports.geojson` di Natural Earth v5.1.2 o li legge con `--da`, controlla i loro SHA-256; solo righe con la funzione
  porto non cancellate, una per codice, primi d'arco interi, coordinate mancanti dal porto di Natural Earth con lo stesso
  nome se unico nel riquadro della suddivisione (almeno `SUB_MIN` 5 righe con coordinate, + `SUB_PAD_DEG` 2°, dal `PCT` 2°
  al 98° percentile con almeno `PCT_MIN` 50 righe) o del paese (min/max + `BOX_PAD_DEG` 1°), senza un porto (Function con
  «1») con lo stesso nome di un altro paese entro `OTHER_KM` 50 km (terza revisione: solo i porti, così WSAPW Apia e IDKOE
  Kupang tornano) e non voluto da codici di due paesi (seconda revisione: col riquadro del paese USBEL, USFPO, USROC,
  USSJC, GBNWK, GBCTM avevano le coordinate di un omonimo straniero), o da quello scelto per
  `ne_id` in `EXTRA_COORDS`, `r` = scalerank del porto di Natural Earth entro 15 km o con lo stesso nome entro 50 km
  (porto grande), stato dei porti USA, alias da nomi alternativi, `alias.csv` e `EXTRA_ALIASES` (sempre scritti e
  vincenti, anche PALMA → ESPMI, AQABA/AKABA → JOAQJ, TRANA/TRAENA → NOTRN, LAS PALMAS → ESLPA), `CODE_ALIASES` (campo
  `k`), nomi ambigui (campo `x`), omonimi di posizione ignota (campo `u`: nome → paesi, «US-PA» con lo stato, dei porti con
  quel nome scartati senza posizione, salvo stesso paese e suddivisione di un porto tenuto e salvo gli alias scritti a
  mano), nomi condivisi (campo `s`, solo per i nomi di porti con rango: nome → paesi, «US-PA» con lo stato, dei luoghi
  UN/LOCODE di ogni funzione con coordinate e con quel nome a oltre 50 km dai porti con quel nome), parole (campo `w`: nomi
  di 5 lettere di luoghi UN/LOCODE o porti di Natural Earth, non di porti dell'elenco né alias, che letti come codice
  compatto sono un porto); `build(…, extra, coords, codeAliases)`;
  deterministico; con `PORTI_SRC` `test/porti.test.js` lo rigenera e lo confronta), `ATTRIBUTION.txt` (copia identica del pacchetto: licenza
  non chiara) e `README.md` (fonte, commit, SHA-256, situazione della licenza, scelta di Lorenzo dell'11/12/2026: UN/LOCODE
  con attribuzione, come toglierlo, testi della scheda, limiti). SHA-256 di `porti.json` fissato in `test/porti.test.js`;
  la pagina lo chiede con `?v=` = primi 12 caratteri (`PORTI_V`). `ASSETS` con `VENDOR_CACHE` (README e ATTRIBUTION 404),
  `COPY` del `Dockerfile` con `ATTRIBUTION.txt`, copiati da `pages.yml` in `_site/vendor/unlocode/`; `vendor/**` è già nei
  `paths` e nel `buildFilter`.
- Scheda nave (lotto B, punti 27, 44, 46, 23; funzioni pure dopo `filterCount` in `public/ais-logic.js`, test in
  `test/scheda-logica.test.js` e `test/pagina-scheda.test.js`). Punto 27: `mmsiKind` (ITU-R M.585: nave, stazione
  costiera `00`, gruppo `0`, SAR `111`, AtoN `99`, ausiliaria `98`, portatile `8`, SART/MOB/EPIRB `970`/`972`/`974`, MID
  fuori da 201-775 = non valido), `MID_NAMES` (tabella spostata dalla pagina), `flagOf` (paese solo per navi e ausiliarie)
  e `mmsiWords`; in scheda riga «Bandiera» per le navi, «Tipo di MMSI» per le altre (anche nel sottotitolo). Il server
  riceve solo messaggi di navi: le forme di stazione costiera, gruppo, SAR e AtoN (`anomalousMmsi`) sono navi con l'MMSI
  programmato male, «MMSI anomalo per una nave (forma di stazione costiera · Italia)», con «Bandiera» dal MID
  («Italia (dal MID, MMSI anomalo)», `flagWords`, anche nel sottotitolo e nei risultati della ricerca); registri italiani
  con MID 247 per navi, ausiliarie e MMSI anomali (`italianRegistries`). SART, MOB, EPIRB e portatili restano «Tipo di
  MMSI» senza bandiera. Il server non scarta gli MMSI non validi: la scheda li marca.
  Punto 44: `NAV_STATUS_LABEL` (spostato dalla pagina), `effectiveStatus(navStat, sog)` (`mismatch` 'moving' se dichiara
  all'ancora, ormeggiata o incagliata ma per `isStill` non è ferma, cioè va da 3 kn; 'still' se dichiara in navigazione
  con velocità nota fino a 0,5 kn) e `statusWords` per la riga «Stato» («Dichiara: ormeggiata · in realtà in moto a
  8,0 kn»). Conservazione (punto 8) e filtro `moving` usano già `isStill`, cioè lo stato reale; il filtro «Stato di
  navigazione» (`status`) resta sullo stato dichiarato.
  Punto 46: `hazardCategory(shipType)` (X, Y, Z, OS per le unità 1-4 delle decine 2, 4, 6, 7, 8, 9), riga «Carico:
  pericoloso o inquinante, categoria X (dichiarato)» e «⚠ Carico pericoloso cat. X» nel sottotitolo (in testo); filtro
  `hazard=1` di `/api/locations` (`parseFilter`/`passesFilter`, in coda a `filterKey`: le chiavi di prima non cambiano;
  altri valori = nessun filtro) e casella `#f-hazard` «Solo carichi pericolosi o inquinanti» nel pannello «Filtri».
  `tools/carico.js` ha i tipi 71 e 84 per misurare `--filtro "hazard=1"`.
  Punto 23: `etaTime(eta, now)` (fra y−1, y, y+1 la prima data esistente da now − 300 giorni, se è prima di now + 65
  giorni, o + 66 quando fra le due ricorrenze c'è un 29 febbraio: ogni data che non sia il 29/2 ha sempre un anno e
  un'ETA vecchia resta passata), `etaWords` («2 gen 2027, 08:00 UTC (tra 5 h 20 min)», «tra N giorni», «già passata»
  sotto un giorno, poi «già passata (N giorni fa): forse non aggiornata»; senza ora solo la data) e `voyageTitle`.
  Tabella della scheda in `<tbody>`: chi è la nave (Tipo, Dimensioni «150 × 22 m» o «150 m (larghezza n.d.)», Bandiera
  e/o Tipo di MMSI, IMO, MMSI, Nominativo), poi «Viaggio (dichiarato dalla nave, 2 h fa)» (Prossimo porto, ETA,
  Pescaggio, Carico; o «Dati di viaggio non trasmessi dalla nave», con «(le navi di classe B non li trasmettono)» se
  `aisClass` di `/api/vessel` è 'B': classe dall'ultimo messaggio, A da `PositionReport`/`ShipStaticData`, B dalle
  posizioni di classe B e da `StaticDataReport`), poi «Movimento» (Velocità / Rotta, Prua, Stato, Posizione, Ultimo
  segnale, Fonte); titoli in `<th colspan="2" scope="rowgroup">`. Decimali con la virgola (`oneDecimal`, `knots`).
  «n.d.» per ogni valore mancante (mai «—», anche nel sottotitolo) come `ND_HTML`: `<abbr title="non disponibile">` con
  «non disponibile» per i lettori di schermo; i dati AIS passano sempre da `esc()`. `render()` rifà tutta la scheda
  quando cambiano IMO o tipo (`knownKey`: sottotitolo, carico pericoloso, registri), altrimenti solo la tabella.
  Nel browser: passo 2 bis di `tools/smoke-browser.sh` (scheda di LAGUNA PRIMA: ordine dei gruppi, `scope`, virgola e
  prossimo porto in vista senza scorrere, anche a 390 con la scheda a metà, misurato a scheda ferma: nessuna
  animazione su `#panel` e cima uguale per 3 letture; screenshot
  `diagnosi/smoke/<desktop|telefono>-scheda.png`).
- Messaggi (lotto B, punto 75; test in `test/messaggi-logica.test.js` e `test/pagina-messaggi.test.js`): `#notice`
  (senza `role`: il solo testo si annuncia, quando cambia, da `#notice-live`, sr-only con `role="status"` sempre presente;
  subito dopo l'header, sotto l'header con `--header-b` scritto da un `ResizeObserver`, z-index 980: sotto pannello e
  scheda, mai sopra la ×) da `noticeState` di `public/ais-logic.js`, testi senza secondi: offline «Sei offline: mostro i
  dati delle HH:MM.» [Riprova] (solo con `navigator.onLine === false` e almeno una fonte fallita nell'ultimo giro),
  riprova in corso «Riprovo a scaricare i dati…» [Riprova] (rete tornata o [Riprova] dopo un errore, `retryNow`/`retryFrom`,
  fino alla fine di un giro più nuovo: mai l'esito del giro di prima), vista e Baltico in errore (`all-down`, «Riprovo da
  solo tra poco.») [Riprova], server in avvio («Server in avvio» o «Server di riserva in avvio» secondo `primary`, come
  `statusNote`), vista fallita con il prossimo server da provare subito (`canTry`: «Provo il server di riserva (Render)…»,
  `switching`), solo Baltico, vuota con i filtri [Togli filtri] [Allarga la vista] (senza [Allarga la vista] con nessun
  tipo o nessuno stato acceso, `nothingOn`), vuota senza filtri [Allarga la vista] mai sotto zoom 4. `syncNotice()` a fine
  giro (`roundDone` prima del `throw`, anche nel `catch` di `tick`), su `moveend`, con `offline`/`online` e al cambio di
  filtro; «vuota» solo con `loadedSeq === roundSeq`, il filtro del giro uguale a quello di adesso (`roundKey`), nessun
  campione del server (`worldTotal > worldShown`) e `viewCovered(lastAsked)`; DOM riscritto solo se testo o azioni
  cambiano, il focus resta sullo stesso pulsante o va alla mappa. [Riprova] = `retryNow` (`backends.networkBack` +
  `tick()`); [Allarga la vista] = zoom − 2; [Togli filtri] = `setFilter(null)` («Mostra tutte» accanto alla riga di stato
  resta). Con l'avviso visibile `freeArea()` (quindi `keepVisible` e «Segui») parte dal suo fondo. Il testo della riga di
  stato dopo l'ora è `statusNote` (stessi testi di prima).
  Caricamento (punto 76, test in `test/pagina-caricamento.test.js`): `detailState` (Map mmsi → 'loading' | 'done' |
  'failed', scritta da `loadDetail`; 'loading' solo alla prima richiesta o aprendo la scheda, `select` la fa partire
  prima di `render`); con 'loading' e senza `staticTs` barre grigie (`.sk` con «in caricamento» sr-only) in Tipo,
  Dimensioni, IMO, Nominativo, gruppo «Viaggio», tipo del sottotitolo e titolo senza nome («Nome in caricamento»),
  `#facts` con `aria-busy`; con 'done'/'failed' senza dati statici il testo d'attesa. `/api/vessel` con `fetchApi` e
  `DETAIL_TIMEOUT_MS` (20 s): senza risposta 'failed'. Titolo e sottotitolo da `headOf`,
  riscritti solo se cambiano. Prima del primo giro finito (`loadedOnce`, da `roundDone`) «Carico le navi…» e 5 righe
  grigie in `#list` (`aria-busy`); dopo un giro con vista e Baltico in errore (anche il primo: `renderList` nel `catch` di
  `tick`) «Nessun dato» e «Nessun dato: né il server né il Baltico rispondono.» nell'elenco; riga di stato iniziale con una barra e «Carico le navi…» sr-only (`textContent` la
  sostituisce). `.sk` pulsa piano, ferma con `prefers-reduced-motion`.
  Scheda a ogni giro (punto 56, parte scheda; test in `test/pagina-scheda-giri.test.js`): `facts()` non ha i testi che
  cambiano col tempo, solo segnaposto vuoti: «Ultimo segnale» `<tr id="last-seen">`, «Posizione» `#pos-mode`, ETA
  `#eta-val`, titolo «Viaggio (…, 2 h fa)» `#voyage-title`; il contenuto lo dà `liveParts(mmsi)`, `fillLive(html, parts)`
  li riempie (replace con una funzione) e `syncLive` aggiorna solo quelli cambiati (`liveHtml`; `syncPositionRow` solo
  `#pos-mode`). `writeFacts` riscrive `#facts` solo se `facts()` è cambiato (`factsHtml`). I test leggono la tabella
  mostrata con `fillLive(facts(m), liveParts(m))`.
  Ricerche recenti (punto 72; test in `test/recenti-logica.test.js` e `test/pagina-recenti.test.js`): solo nel browser,
  `localStorage['boatradar:recenti']` = `{v:1, q, ships:[{mmsi, name}]}` (`parseRecent`/`pushRecent` di
  `public/ais-logic.js`: testi 2–64 caratteri ripuliti, MMSI validi, al massimo 8 per tipo, senza doppioni, mai
  eccezioni; con `localStorage` che lancia valgono in memoria). La ricerca si salva in `openResult`, la nave in `select`
  (`rememberShip`); il nome di una nave recente si aggiorna quando arriva da `/api/vessel` o da un giro
  (`refreshRecentName`, `recentMmsi`). L'elenco si apre solo su un'interazione dell'utente e con meno di 2 caratteri:
  tocco/clic nel campo (`pointerdown`), freccia giù nel campo, o focus arrivato con Tab (keydown Tab da meno di
  `TAB_FOCUS_MS`, 1 s); mai il focus rimesso dal browser tornando nella scheda o da `closePanel` (`qQuiet`). `#results`
  con i gruppi «Ricerche recenti» e «Navi aperte di recente» (`role="group"` con intestazione `.ghead`) e l'opzione
  «Cancella recenti»; frecce senza giro (freccia su dall'inizio non va sull'ultima riga), Invio, clic, Esc. «Cancella
  recenti» → avviso «Recenti cancellati.» con «Annulla» (`toast`, `#recent-undo`, ≥ 44 px su telefono,
  `undoClearRecent`). Invio su una ricerca: campo riempito e `scheduleSearch(0)`; su una nave in mappa `setView` (zoom
  almeno 11) e `select`, altrimenti `select` e `linkPending`. Uscendo dal campo l'elenco dei recenti si chiude (con i
  recenti aperti `mousedown` sull'elenco non toglie il focus). I risultati della ricerca stanno sotto l'intestazione
  «Navi» (struttura `groups` pronta per i punti 37 e 47).
- Link condivisibili (punto 25): `?mmsi=…&segui=1#lat,lon,zoom` (`parseLink`, `viewHash`, `linkUrl` di
  `public/ais-logic.js`: numeri senza esponente, al più 4 cifre intere e 10 decimali (zoom 2 intere), lat, lon e zoom
  finiti; lat oltre ±90 = vista non valida, altrimenti entro ±85,0511; lon normalizzata; zoom intero 1–18; MMSI 1–9 cifre
  > 0; `segui=1` solo con l'MMSI; lotto C media-3: anche `&tipi=…&moto=0|1` del filtro, vedi «Filtri rapidi»). Vista iniziale dal link; con `?mmsi=` `select` prima del primo giro (la nave arriva con
  `include=`, i dati statici da `/api/vessel`) e il link in sospeso (`linkPending`), completato da `linkRound` alla fine di
  `loadLocations` quando la nave è in mappa (anche dopo giri falliti): senza vista nel link `setView` sulla nave a zoom
  almeno 11, sempre `keepVisible`, con `segui=1` «Segui» acceso. L'avviso «Nessuna posizione recente» (scheda con i dati
  noti) solo dopo un giro con vista e `include=` riusciti senza la nave; dopo 3 giri così (`LINK_MAX_MISSES`) `linkDead`:
  niente più `include=` né `/api/vessel` per quella nave finché l'utente non la sceglie (`select`). L'indirizzo segue la
  pagina (`syncUrl`: `history.replaceState` al più ogni 300 ms con la chiamata finale, in try/catch per il limite di
  Safari, riprovato dopo 1,5 s fino a 5 volte) su `moveend`, scelta e chiusura della scheda, registri; `hashchange` →
  `setView` (mai un errore; con «Segui» acceso e la vista cambiata lo spegne con l'avviso). `location` e `history` possono
  mancare (contesti di test). Scheda: `#panel-head` (titolo `h2` e sottotitolo) prima di `#panel-actions`, poi
  `#content`, nello stesso ordine sullo schermo. «Condividi» (`#share` in `#panel-actions`, fuori da `#content`, nascosto
  nei registri): su schermo touch `navigator.share` (annullato: niente), altrimenti `navigator.clipboard` e «Link
  copiato», altrimenti l'avviso con il link in un campo da selezionare (`select()` e `setSelectionRange` per iOS; l'avviso
  resta finché il focus è dentro, Esc o un clic lo chiudono e il focus torna su `#share`). Gli avvisi (`toast`) si
  annunciano da `#toast-live` (sr-only, `role="status"`, sempre presente; `#toast` non ha `role`). Test in `test/link-logica.test.js` e
  `test/pagina-link.test.js` (`href`, `nav`, `trackView` di `test/pagina-helpers.js`).
- Le mie navi e avvisi (lotto B di media-3, punti 26, 28, 48; solo pagina, funzioni pure dopo `pushRecent` in
  `public/ais-logic.js`, sezione della pagina fra i recenti e `tick()`; test in `test/preferiti-logica.test.js`,
  `test/pagina-preferiti.test.js`, `test/avvisi-logica.test.js`, `test/pagina-avvisi.test.js`, un caso in
  `test/pagina-confini.test.js`). Punto 26: `localStorage['boatradar:preferite']` = `{v:1, ships:[{mmsi, alias, emoji,
  added}]}` (`parseFavs`, `setFav` → null oltre `FAV_MAX` 49, `removeFav`; alias `cleanText` ≤ 32 caratteri, emoji solo da
  `FAV_EMOJI` (12, con `FAV_EMOJI_NAMES`); con `localStorage` che lancia in memoria); `favList`, `favs` (Map mmsi → { alias,
  emoji }, anche per il lotto C), `favSeen` (ultima posizione vista, in memoria). «☆/★ Tra le mie navi» (`#fav`,
  `aria-pressed`, ≥ 44 px) in `#panel-actions`; per le preferite «✎ Nome e simbolo» (`#fav-edit-btn`, `aria-expanded`,
  `setFavEdit`) apre `#fav-edit` (fuori da `#content`), chiuso scegliendo una nave e aperto da solo subito dopo ☆; su
  telefono ☆, 🔔 e ✎ sono solo icone (`.plabel` sr-only) in una riga con «Segui» e «Condividi», così con la scheda a metà il
  prossimo porto resta in vista: «Nome personale» (`#fav-alias`, salvato a `change` e dopo 500 ms, Esc in capture torna al salvato senza chiudere
  la scheda) e il simbolo (radio native con l'emoji, `role="radiogroup"`, riscritte solo cambiando nave: con le frecce il
  focus resta sulla radio). Titolo (`headOf`) e tooltip con `favLabel` («⛵ Barca di Marco»), nome
  vero nel sottotitolo; il tooltip passa da `esc()` (il contenuto dei tooltip di Leaflet è HTML). Distintivo
  `options.badge` di `ShipMarker` (emoji o ★ su fondo scuro con l'anello giallo, `_drawBadge`, `badgeAt`, `BADGE_HALF`)
  in alto a destra del simbolo, dentro `_updateBounds`. Le preferite vanno sempre in `include=` (`const ship` di
  `worldRequests`: prima la selezionata a scheda aperta, poi `favMmsis()`, `includeParam` toglie i doppioni e taglia a 50)
  e seguono i filtri come le altre (solo la selezionata no); i dati di viaggio di `include=` (`destination`, `draught`,
  `eta`, quando il server li manda, lotto A) vanno in `meta` da `favRound` (mai `staticTs`). «Solo le mie navi»
  (`#f-fav` nel pannello «Filtri», `favOnly`, `setFavOnly`): `fav=1` in coda ad `activeFilterKey` (salvato in
  `boatradar:filtri`, letto all'avvio con `URLSearchParams`, mai a `viewQuery` né al server), `noView` (niente vista né
  Baltico), `nothingOn`, « · solo le mie navi» nella riga di stato, conta in `filter-count`; `setFilter(f, none)`:
  `none.fav` lo imposta, `setFilter(null)` senza `none.types`/`none.status` (Mostra tutte, Togli filtri) lo spegne, il resto
  lo lascia. `#sheet` con due schede (`#sheet-tabs`, `role="tab"`, `aria-selected`, tabindex mobile, frecce, Home, Fine;
  `sheet.tab`): «In quest'area» (`#sheet-area`, `renderList` disegna le righe solo con lei; `#sheet-count` resta
  dell'area) e «Le mie navi (N)» (`#sheet-favs`, `renderFavs`: una riga ≥ 44 px per preferita con `favLine` «12 min fa · ⚓
  Ormeggiata · → GENOVA» o «non si vede da 7 h», clic → `select` e la vista sulla nave se è in mappa, altrimenti
  `linkPending`; vuoto «Tocca ☆ nella scheda di una nave per aggiungerla»).
  Punto 28: `alertStep(st, r, rule, now)` (macchina a stati di DB.cpp di AIS-catcher, per regola e nave, stato nuovo a ogni
  chiamata): ferma = velocità fino a 0,5 kn o fino a 1,5 kn dichiarando ancora/ormeggio (`ALERT`); sosta dal secondo
  report fermo, «arrivata» 1 min dopo il primo, «partita» (solo se annunciata) con un report in moto o una deriva oltre
  200 m (600 m dichiarando l'ancora: una nave grande ruota) confermata da due report di fila; id `mmsi:tipo:<ora del
  report>` (due schede, un solo avviso nello storico); dopo un avviso 10 min di silenzio per tipo (i soppressi aggiornano lo stato); primo report e prima destinazione
  senza avviso; report non più nuovi ignorati per la posizione; destinazioni non luoghi (`placeLike`) ignorate. Testi
  `alertText`. Regole in `localStorage['boatradar:avvisi']` (`parseAlerts`/`saveAlerts`, al più 20, `validateRule` →
  `{ ok, reason, text }`): una delle mie navi («🔔 Avvisi», `#alerts-btn`, solo per le preferite; togliendo la nave si
  tolgono le sue regole), tutte le mie navi («Avvisi…» in «Le mie navi»). `<dialog id="alerts-dialog">` con `showModal`
  (dove manca `hidden = false`; lo stato è `alertsOpen`, mai `element.open`), errori in `#alerts-error` (`role="alert"`), Esc
  in capture prima di ogni altro Esc (chiude senza salvare, la scheda resta, focus a chi l'ha aperto), «Attiva le notifiche
  di sistema» (`Notification.requestPermission()` solo al clic, stato in testo `#alerts-perm`). `favRound` → `alertRound`
  a ogni giro (dopo `syncLegendCounts`): avvisi nuovi senza doppioni fra regole → `toast` (annunciato da `#toast-live`; in coda,
  `alertToastQueue`, se l'avviso aperto ha un'azione o il focus) e,
  con il permesso e la scheda nascosta, `Notification` (solo testo, `tag` `boatradar:<mmsi>:<tipo>`, clic → `focus()` e
  `select`; può lanciare, es. Chrome su Android: resta l'avviso nella pagina), al più 5 al minuto più «e altri N avvisi».
  Stato della macchina solo in memoria: le regole rilette all'avvio ripartono in silenzio (`rule.quiet`, anche la velocità;
  `freshRules` = create in questa pagina); `watch` (regola → inizio dell'osservazione continua, `watchFrom` di `alertStep`):
  oltre `OBSERVE_GAP_MS` (2 min) senza giri la «posizione ricevuta» e la «ricomparsa» ripartono senza contare il buco (PC in
  sospensione, scheda nascosta senza `alertTick`, area non caricata); `alertState` potato dopo 26 h dall'ultimo report.
  Scheda nascosta: `alertTick` (`setInterval` 60 s) solo con regole non d'area, permesso e il
  server principale attivo chiede `include=` delle mie navi alla VM (mai a Render, mai la vista, niente regole d'area); su
  iPhone Safari non gira (detto nel dialog).
  Punto 48: tipi pescaggio (≥ 0,2 m dal riferimento), stato di navigazione (gruppo di `NAV_GROUPS` confermato dal secondo
  report), ETA (`etaTime`, ≥ 30 min dal riferimento), posizione ricevuta (al più una ogni 30 min), ricomparsa dopo
  `SILENT_HOURS` (1, 3, 6, 12, 24) ore senza report, velocità oltre soglia (anche al primo report di una regola nuova, con
  isteresi di 1 kn); «Solo per i porti» (`portMatch`: nomi o LOCODE contro la destinazione dichiarata con `norm`, anche
  senza spazi; niente banca dati); regola «navi in quest'area con i filtri di adesso» (riquadro `boundsBox` della vista e
  `fkey` = `activeFilterKey`, conteggio dal vivo nel dialog, oltre `ALERT.maxShips` 200 rifiutata: «Regola troppo ampia:
  1.240 navi. Avvicina la mappa o usa i filtri.» con `dotThousands`; salvata solo con l'area caricata da un giro finito,
  «Aspetta il caricamento dell'area», e mai con «Solo le mie navi»; valutata sulle navi in mappa del riquadro solo se
  `lastAsked` lo copre, il giro è finito, senza campione del server e con lo stesso filtro; in «Avvisi attivi» «sospesa: N
  navi > 200» o «area non caricata ora»). Storico in `localStorage['boatradar:storico-avvisi']` (`pushHistory`:
  ≤ 500, ≤ 30 giorni anche in lettura, senza doppioni di id `mmsi:tipo:ts`, riletto prima di salvare così due schede non si cancellano;
  `parseHistory`) in «Le mie navi»: `historyGroups` per giorno (fuso del browser: «Oggi», «Ieri», «27 nov»; `<h3>`) e per
  nave (`<details>` con il riassunto «GENOVA → LIVORNO»; ridisegnato quando cambia e al cambio di giorno), «Cancella lo storico» → avviso con «Annulla» (`data-undo="history"`,
  focus sul pulsante). Traffico in `deploy/README.md`, «Le mie navi: traffico di include=». Smoke: `favs_check` di
  `tools/smoke-browser.sh`.
- Zone (punto 47; lotto B di media-4, solo pagina; funzioni pure nella sezione «Lotto B (media-4, punto 47)» dopo
  `historyGroups` in `public/ais-logic.js`, sezione della pagina fra lo storico degli avvisi e `tick()`; test in
  `test/zone-logica.test.js` e `test/pagina-zone.test.js`). `localStorage['boatradar:zone']` = `{v:1, zones:[{id, name,
  kind: 'poly', pts: [[lon, lat], …] | kind: 'circle', c: [lon, lat], r, created}]}` (GeoJSON `[lon, lat]`; `parseZones`/
  `saveZones` mai eccezioni: id `/^z[a-z0-9]{1,24}$/`, al più `ZONE.max` 20, nome `cleanText` ≤ 32 (vuoto «Zona»), lat entro
  ±85, lon riportata in ±180, 7 decimali; poligono 3-40 vertici, `simplePolygon` (area non nulla, lati non vicini che non si
  toccano) e al più 15° per lato, cerchio 50 m - 200 km; `zoneCheck(draft)` → `{ ok, reason, text }` con i testi di
  `ZONE_REASONS`). Geometria nel piano di Mercatore con le longitudini srotolate rispetto al primo vertice (`unwrapLon`; il
  punto da provare va verso il centro della zona: un poligono a cavallo dell'antimeridiano funziona): `pointInZone`,
  `zoneDistance` (m, negativa dentro: dal lato più vicino in metri locali con `offsetM`, cerchio con la distanza sulla
  sfera), `segmentCrossesZone` (estremo dentro o lato tagliato; cerchio: centro entro r dal tratto), `zoneBox` (`[w, s, e,
  n]`, w > e attraverso l'antimeridiano), `zoneLatLngs`/`zoneLatLngBounds` (per Leaflet, longitudini srotolate). Avvisi:
  `ALERT_TYPES` con `enter`, `exit`, `cross` in coda, validi solo con `rule.zone` (`normRule` li toglie senza; scope nuovo
  `zone` con `zone` e `fkey`; `validateRule` «Scegli la zona.» (`no-zone`) e lo scope `zone` contato come l'area);
  `zoneStep(st, r, zone, rule, now)` (stato per regola, zona e nave: dentro con distanza < 0, fuori solo oltre `ZONE.hystM`
  25 m; fuori → dentro `enter`, dentro → fuori `exit`, fuori → fuori `cross` solo con entrambi i report oltre `hystM` dal
  bordo (`st.d` nello stato), il tratto che entra nella zona per più di `hystM` (`segmentDepth`: punto più interno del
  tratto, cerchio esatto, poligono ogni ~10 m), entro `ZONE.crossMaxMs` 2 h e a una velocità implicita fino a
  `ZONE.crossMaxKn` 60 kn (revisione 1 e 7: niente attraversamenti col rumore del GPS attorno a un angolo né con un salto
  di posizione); primo report mai un avviso; report non più nuovi ignorati; `ALERT.settleMs` di silenzio per tipo;
  id `mmsi:tipo:<ora del report>:<id zona>`, `HIST_ID` con `:z…` facoltativo) e `zoneSeed(fix, zone)`; `alertText` «… è
  entrata in «Laguna»», «… è uscita da «…»», «… ha attraversato «…» fra due segnali»; `histItem` tiene `zone` (il nome,
  ≤ 32). Pagina: `zones` (`{ list, layer, renderer, show, focus }`: `L.polygon`/`L.circle` nel pane `zones` zIndex 320 con
  `pointer-events: none` e canvas suo, bordo `#7cc4ff` 2 px, 3 px la zona appena vista, riempimento 0,08, non interattivi;
  `#zone-show` «Mostra le zone sulla mappa», `localStorage['boatradar:zone-mostra']`), scheda «Zone (N)» di `#sheet`
  (`#tab-zones`, `#sheet-zones`; `setSheetTab` con `SHEET_TABS` e frecce a giro sulle schede (quattro con «Viste» del gruppo 5), `renderZones` solo con
  lei): «Nuova zona» (`#zone-new`), righe con nome (`esc()`), forma e «N avvisi», «Vedi» (`fitBounds` sull'area libera),
  «Avvisi…» (`openAlerts('zone', id)`), «Elimina» (`deleteZone`: toglie anche le sue regole; avviso «Zona eliminata.» con
  «Annulla», `undoDeleteZone`). Eliminando una zona (`dropZoneFromRules` con `withoutZone` di `public/ais-logic.js`) le
  regole perdono solo i tipi di zona e `zone`; si cancellano solo quelle sulle navi della zona o senza altri tipi; «Annulla»
  riporta le regole com'erano, e se oltre `ALERT.maxRules` lo dice («1 avviso non è tornato: al massimo 20 avvisi.»). La
  regola salva `zone` solo con lo scope `zone` o con un tipo di zona (`normRule` fa lo stesso rileggendo). Due schede:
  ogni modifica rilegge le zone salvate e cambia quelle (`storedZones`/`writeZones`, come lo storico), e all'avvio le
  regole di una zona che non c'è più perdono la zona. Disegno `zoneDraw` (`{ active, kind, pts, c, radius, layers }`, `zoneDrawing()`):
  `#zone-bar` (sezione fissa, z-index 985: in basso al centro su computer, sopra il pannello chiuso su telefono con
  `--zone-bar-h` per l'attribuzione e la legenda nascosta) con «Poligono»/«Cerchio» (`aria-pressed`), «Aggiungi punto al
  centro» (il punto sotto il mirino `#zone-cross`, `zoneCrossPoint`: centro dell'area libera di `freeArea()`, su telefono
  sopra la barra; per tastiera e dita imprecise), «Togli l'ultimo punto», raggio (`ZONE.radii`), nome, «Annulla», «Salva»
  (errori in `#zone-error`, `role="alert"`), annunci in `#zone-live`; un tocco o clic sulla mappa è un punto (`pick` torna
  subito), doppio clic senza zoom; un punto entro `pickRadius` (8 px, 20 col dito) dall'ultimo non si aggiunge (doppio clic,
  due «Aggiungi» senza spostare la mappa) e sul primo vertice, con almeno 3 punti, chiude e salva (`addZonePoint`,
  `zonePx`); su computer con l'elenco aperto la barra sta al centro dell'area a sinistra dell'elenco (`body.list-open`: a
  1024 px l'elenco copriva «Salva»); vertici e linee tratteggiate nel pane `zoneEdit` (630); su telefono il pannello va a
  chiuso e torna com'era; Esc in capture (dopo i dialog) annulla con il focus su «Nuova zona». Dialog degli avvisi: scope
  «Navi nella zona con i filtri di adesso» (`#al-scope-zone`, solo con zone), fieldset «Zona» con `#al-zone` e le caselle
  `#al-t-enter`, `#al-t-exit`, `#al-t-cross` (attive solo con una zona scelta), «Disegna una zona…» senza zone, conteggio
  dal vivo `#al-zone-n`; aperto da «Avvisi…» di una zona, alla chiusura (dopo «Salva» o «Togli», che riscrivono le righe)
  il focus torna al pulsante «Avvisi…» della riga ridisegnata. `alertRound`: dopo `alertStep`, per le regole con
  `rule.zone`, `zoneRound(rule, mmsi, rep, now, events, watchFrom)` (`zoneState` 'regola:zona:mmsi' con `at` = ora del
  giro, potato come `alertState` e alla sparizione della regola; uno stato con `at` prima di `watchFrom`, cioè di prima di
  un buco dell'osservazione oltre `OBSERVE_GAP_MS`, riparte da null: niente entrate e uscite arretrate dopo una notte di
  PC in sospensione; scope `zone`: una nave senza stato parte dal fix precedente di `m.track` se è più nuovo della regola e
  di `watchFrom − OBSERVE_GAP_MS`, `zoneSeed`); gli eventi vanno a `deliverAlerts` con `zone` = nome e `zoneId` (tag della
  notifica `boatradar:<mmsi>:<tipo>:<id zona>`). Scope `zone` come la regola d'area (`zoneRuleLoaded` = `areaLoaded` sul
  `zoneBox`; `zoneShips` = navi in mappa nel riquadro allargato di 2 km, l'unico che conta per `ALERT.maxShips`: oltre,
  `zoneWatched` → null, regola sospesa e «sospesa: N navi > 200» in «Avvisi attivi»; altrimenti più quelle in mappa con uno
  stato della regola, il cui stato si toglie appena sono fuori dalla zona e dal riquadro; mai a scheda nascosta:
  `alertTick` solo con regole né d'area né di zona); per una o tutte le mie navi anche da `alertTick`. Limite noto del
  disegno: Leaflet disegna un poligono a cavallo dell'antimeridiano con le longitudini srotolate dal primo vertice (es.
  179 → 181), cioè in una sola copia del mondo; con la vista dall'altra parte di ±180 (`worldCopyJump`) il bordo può non
  vedersi o vedersi a metà finché non si usa «Vedi». Avvisi, conteggi e `zoneDistance` sono giusti (test all'antimeridiano
  in `test/zone-logica.test.js`). Compatibilità: una pagina di
  prima aperta in un'altra scheda scarta le regole con i tipi o lo scope di zona (`parseAlerts` di prima) e le voci di
  storico con `:z…` (`parseHistory` di prima), e un suo salvataggio cancellerebbe le une e le altre finché non si ricarica
  (`deploy/README.md`, «Compatibilità fra pagina e server»). Smoke: `zones_check` di `tools/smoke-browser.sh`.
- Mappa e uso (gruppo 5, lotto B, punti 81, 59, 39, 79, 80, 78, 82; solo pagina; funzioni pure nella sezione «Lotto B
  (gruppo 5…)» dopo `zoneQuote` in `public/ais-logic.js`, blocchi della pagina «Unità di misura» subito dopo `esc` e «Mappa
  e uso» dopo `renderZones()`, prima di `tick()`). Punto 81 (togliere senza conferma): `restoreAt(list, item, index, same)`
  (all'indice di prima, mai oltre la fine, senza doppioni); `toast(html, { back, action: { id, label, run, undo } })` con un
  solo pulsante (`tbtn`, l'id voluto; `data-undo="<undo>"` per un «Annulla», altrimenti `data-act`) e un solo gestore
  (`$('toast').onclick`: chiude e poi chiama l'azione dell'avviso di adesso, `toastAction`; un avviso nuovo o chiuso la
  dimentica; `TOAST_MS` 15 s, prolungati col focus dentro). ★ toglie subito la preferita con le regole «Questa nave»:
  «Tolta da Le mie navi.» [Annulla] (`#fav-undo`, `undoRemoveFav`: stesso posto, alias, emoji, data e regole fino a
  `ALERT.maxRules`; revisione 4: ☆ di nuovo sulla stessa nave con quell'avviso aperto, `toastAction.mmsi`, è lo stesso
  «Annulla», e il testo sr-only dell'avviso lo dice: «Premi di nuovo «Tra le mie navi» per annullare.»); ☆ → «Salvata in Le
  mie navi.» [Apri] (`#fav-open`, `openFavsTab`: telefono scheda chiusa e
  `setStop(1)`, computer `setList(true)`, scheda «Le mie navi» col focus sulla riga). «Togli» in «Avvisi attivi»: la riga
  diventa «Avviso tolto.» [Annulla] (`ruleUndo`, `#ru-<id>`, `undoRemoveRule`) fino alla chiusura del dialog. Recenti
  (`#recent-undo`), storico (`#history-undo`), zone (`#zone-undo-del`) e viste (`#view-undo-del`) usano `action`.
  Punto 59 (unità): `UNITS`, `parseUnits` (`localStorage['boatradar:unita']` = `{ v: 1, speed, dist, coord }`, mai
  eccezioni, default kn, NM, decimali), `fmtSpeed` («12,3 kn», «22,8 km/h», «14,2 mph»), `fmtDist` (sotto 0,1 unità metri
  o piedi interi, sotto 10 un decimale, poi intero col punto delle migliaia), `fmtCoord` («45,43120° N 12,33550° E» o
  «45° 25,872′ N 12° 20,130′ E», arrotondato al millesimo di primo, zero = N/E, −180 = 180 E), `coordWords` (per esteso
  per i lettori di schermo), `compass8`; `labelLines` e `objectWords` con `units` in coda. Pagina: `unitPrefs`, `unitFmt()`
  (`{ speed, dist, coord }` per il lotto C), `setUnits`, `unitsChanged` (scheda, elenco, popup «N navi qui» aperto riscritto
  da `pickHtml`, etichette, raggio delle zone `zoneRadiusOptions`, poi l'evento `boatradar:unita` su `document`);
  `<details id="units-box">` in legenda (radio `un-speed-…`, `un-dist-…`, `un-coord-…`, 44 px su telefono); riga
  «Coordinate» dopo «Posizione» col segnaposto `coords` di `liveParts` (`coordsHtml`: ultimo fix o `selectedProps`, testo
  `aria-hidden` più la copia sr-only); `statusWords(navStat, sog, units)` (revisione 7: `units` facoltativo in coda, senza
  come prima); raggio delle zone sotto 1 km o 1 NM in metri («250 m», revisione 8). Restano in nodi le soglie di filtri e
  avvisi, in metri pescaggio e dimensioni.
  Punto 39 (viste): `VIEW_MAX` 20, `parseViews`/`saveViews` (`localStorage['boatradar:viste']` = `{ v: 1, views: [{ id, name,
  h, created }] }`, `h` = `viewHash` validato con `parseLink` e riscritto, nome `cleanText` ≤ 32 o «Vista N», id
  `/^v[a-z0-9]{1,24}$/`); quarta scheda «Viste (N)» di `#sheet` (`#tab-views`, `#sheet-views`, `SHEET_TABS` con quattro
  voci, frecce a giro; `renderList` disegna le righe solo con «In quest'area»): «Nome» (`#view-name`, anche Invio),
  «Salva questa vista» (`#view-new`; oltre 20 «Al massimo 20 viste: eliminane una.»), righe con «Vai» (`setView` senza
  animazione con `prefers-reduced-motion`, focus sulla mappa), «Link» (`linkUrl` della sola vista: appunti o il campo da
  copiare) ed «Elimina» (punto 81); ogni modifica rilegge le viste salvate (`storedViews`, due schede).
  Punto 79 (risparmio dati): `saverSuggested` (`saveData` o `effectiveType` 2G/slow-2g); `noticeState` con `s.saver = { on,
  stale, at }` → kind `saver` (dopo tutti gli altri, prima di `low-signal`) «Risparmio dati: navi delle HH:MM.» con
  [Aggiorna quest'area] (`refresh-area`) solo con `stale`. Pagina: `saver` (dichiarato nel blocco delle unità per la TDZ),
  `#saver` in legenda (`localStorage['boatradar:risparmio']`), `saverNotice` (stale = vista fuori dall'area chiesta,
  `viewWanted()`, o dati di più di 2 min), `setSaver` (acceso: avviso subito; spento: un giro subito); acceso: `periodicTick`
  conta `viewStats.saver` e aggiorna solo l'avviso, niente `scheduleTick` a `moveend`, niente giro tornando sulla scheda
  (`visibilitychange`), niente navi sparite, oggetti e copertura a `moveend` né tornando visibile, l'evento `online` solo
  `syncNotice()` (non `retryNow`), niente dati statici del Baltico (`balticMetaTick` ogni 10 min, mai neanche a scheda
  nascosta; revisione 2); restano il primo giro, `alertTick` e le tile.
  Proposta «Rete lenta: vuoi il risparmio dati?» [Attiva] una volta per sessione (`sessionStorage['boatradar:risparmio-proposto']`).
  Con la diretta del lotto A (integrazione, fatta): `streamWanted()` con `if (saver.on) return false;` in testa (nessun
  `EventSource` col risparmio, neanche dopo «Aggiorna quest'area»), `setSaver` chiama `syncStream()` accendendolo (la
  diretta si chiude subito) e spegnendolo la riapre solo `syncStream` alla fine del primo giro; `saver: saver.on` alla
  chiamata di `statusNote` e, senza un giro, `syncStatusNote()` (da `setSaver`) ricalcola la coda della riga di stato
  dall'ultimo giro riuscito (`statusLast`; solo se la riga è ancora quella, mai dopo una vista fallita): via « · in
  diretta», sì « · risparmio dati: aggiorna a mano», e viceversa. Test in `test/pagina-integrazione-g5.test.js`.
  Punto 80 (tastiera e lettore di schermo): `moveWords(from, to, units, viewWidthM)` («Mappa spostata di 3,0 km a nord»;
  sotto 1/20 della larghezza della vista solo «Mappa spostata») e `zoomWords` («Zoom 11 di 18»). `#map` con `role="region"`,
  `aria-roledescription="mappa"`, `aria-label`, `aria-describedby="map-help"` (sr-only); `#map-live` (sr-only, polite):
  annuncio 500 ms dopo l'ultimo `moveend` partito da frecce, + o − con il focus sulla mappa stessa o dai pulsanti di zoom
  (`mapKeysArm`, armato per 2 s), con le navi in vista (subito se la vista chiesta copre la mappa, altrimenti a fine giro,
  `mapLiveRound`, anche nel `catch` di `tick`: revisione 10; e a ogni evento della diretta, `streamRound`, solo se la
  diretta è della vista di adesso, `live.query === viewQuery()`, e la copre); mai per «Segui», trascinamenti o giri. `#map-cross` (mirino
  giallo, solo con `#map:focus-visible`, al centro dell'area libera, `mapCrossPoint`); Invio o Spazio sulla mappa = `pick`
  lì col raggio del dito e senza vibrazione. `pick(point, touch, finger)` dice com'è andata (revisione 5): 'select',
  'popup', 'other' (radiofari, oggetti, navi sparite), 'busy' (zoom in corso, disegno di una zona) o null; con null
  «Nessuna nave sotto il mirino», con 'select' e la scheda già aperta «Scheda di <nome>». Scheda aperta (non già aperta):
  focus su `#panel-head` (`tabindex="-1"`, contiene titolo e sottotitolo; scostamento dal piano, che diceva l'`h2`: il
  contenitore resta quando `writeHead` riscrive il titolo) solo se `panelFocusOk()` (revisione 3: mai da un campo di testo,
  `INPUT`, `TEXTAREA`, `SELECT`, `contenteditable` o `#q`, e solo entro `GESTURE_MS` 1 s da un `pointerdown` o `keydown`,
  `markGesture` in capture: niente focus con `?mmsi=` all'avvio, dal clic su una notifica o da un risultato arrivato dopo
  un `await`), Esc la chiude e il focus torna a chi l'ha aperta (anche `#map`). Liste: `listKeys` (frecce su/giù, Home, Fine; tabindex
  mobile con `focusin` e `MutationObserver` in `#list` e `#fav-list`; in `#zone-list` e `#view-list` stessa colonna). Ogni
  pulsante con sola icona ha un nome (test che scorre l'HTML).
  Punto 78 (pile): `stackGroups(points, { cellPx: 12, nearPx: 6, min: 3 })` (revisione 1: niente catene, una pila è un
  seme, dalla nave con più vicine, e le navi ancora libere entro `nearPx` da lui, quindi dentro 12 × 12 px; griglia con
  liste in array tipizzati, stesso risultato del confronto a coppie) e `stackSpread(items, { w: 28, h: 20 })` (pastiglie che
  non si toccano, dalla pila più grande; le navi delle pile tolte restano senza pastiglia); `STACK` (`minZoom` 8: niente
  pile più lontano; `clearPx` 28: una pila entro 28 px dalla selezionata si sposta a 28 px da lei, in su se coincidono,
  `shifted`, e la pastiglia si disegna lì con `containerPointToLatLng`: revisione 11); `stacks` (`{ items, layer, renderer,
  timer, drawnKey, stats }`), `StackMarker` (pastiglia `#e6edf3`, numero `#0b1118`, bordo scuro) nel pane `stacks` (620,
  non interattivo, creato alla prima pila; niente senza `CAN_OBJECTS`), `requestStacks` (50 ms) a `moveend`, a fine giro
  (riga dopo `requestLabels()` di `loadLocations`), a ogni evento della diretta (`streamRound`), in `select`, `deselect` e `setFilter` (anche «Solo le mie navi»,
  revisione 9), mai con la mappa in movimento o a scheda nascosta; misure in `docs/prestazioni.md`, «Pile e risparmio
  dati» (`tools/misura-pagina.sh` scrive `pile N (navi, calcolo ultimo/max ms)` a ogni misura);
  `stackAt` in `pick` (entro 14 px o il raggio del dito: popup con tutte le navi della pila); `pickSymbol` (SVG col colore
  del tipo e la freccia ruotata, `aria-hidden`) in ogni riga del popup.
  Punto 82: `haptic(touch)` (`navigator.vibrate(10)` solo con `pointerType === 'touch'`, revisione 6: `pick` col dito, riga
  del popup o dell'elenco; il raggio del dito di uno schermo touch non basta;
  niente con `prefers-reduced-motion`), `pulseMarker` (raggio della selezionata 8 → 11 → 8 in 240 ms con
  `requestAnimationFrame`, poi `markerStyle`; fermo con `prefers-reduced-motion`, senza `requestAnimationFrame` e a
  `movestart`, `pulse.stats.started`); dissolvenza di 150 ms di `#toast` e `#notice` solo con `prefers-reduced-motion:
  no-preference`, e con `reduce` niente dissolvenza dei popup di Leaflet. Test in `test/annulla-logica.test.js`,
  `test/pagina-annulla.test.js`, `test/unita-logica.test.js`, `test/pagina-unita.test.js`, `test/viste-logica.test.js`,
  `test/pagina-viste.test.js`, `test/pagina-risparmio.test.js` (e `test/messaggi-logica.test.js`),
  `test/tastiera-logica.test.js`, `test/pagina-tastiera.test.js`, `test/pila-logica.test.js`, `test/pagina-pila.test.js`,
  `test/pagina-vibrazione.test.js`. Misure in `docs/prestazioni.md`, «Pile e risparmio dati»; traffico in
  `deploy/README.md`, in fondo a «Le mie navi: traffico di include=».
- «Segui» (punto 24): `#follow` (`aria-pressed`, acceso = pieno giallo con «✓») in `#panel-actions`; `setFollow(on, why)`,
  `followCheck(force)`: con la nave selezionata fuori dalla zona centrale (25 % per lato) dell'area libera (`freeArea()`,
  estratta da `keepVisible`: sotto l'header, sopra la scheda su telefono, a sinistra della scheda su computer)
  `panBy` animato 0,8 s (senza animazione con `prefers-reduced-motion`) che la riporta al centro (`followPan` di
  `public/ais-logic.js`, 0 con un'area libera sotto 2 × 44 px per lato, es. pannello aperto fin sotto l'header); premendo
  «Segui» la nave si centra subito (`force`). Mai `map.stop()`: in Leaflet 1.9.4 manda sempre un `moveend` (e quindi un
  giro); con la mappa in movimento (`mapMoving` fra `movestart` e `moveend`, es. `keepVisible`) il controllo si ripete al
  `moveend`. Chiamato alla fine di `animFrame` dopo una scelta (ogni 3 s, mai in `animStep`), alla fine di
  `loadLocations` (ad animazione spenta solo lì) e dopo `zoomend`; mai durante `sheet.drag` o un trascinamento della
  mappa, a scheda nascosta, con il popup «N navi qui» aperto, durante l'animazione dello zoom o mentre il suo
  spostamento è in corso (`followPanning` fino al `moveend`). Il `moveend` di uno spostamento di «Segui» non fa il giro
  se la vista chiesta l'ultima volta (`lastAsked`, allargata del 20 %) copre ancora la mappa (`viewCovered`,
  `followStats.skipped`); con l'antimeridiano decide `needsNewView` come per ogni altro spostamento (un giro prima o dopo:
  `viewStats.skipped`), quindi il giro solo se la mappa esce davvero dal riquadro chiesto. Si spegne con l'avviso trascinando la mappa (a `dragend`, oltre 10 px e senza uno
  `zoomstart` nel frattempo: un pizzico a due dita no), con le frecce con il focus su `#map` (non sui pulsanti dentro) o
  cambiando la vista nell'indirizzo; senza avviso scegliendo un'altra nave, chiudendo la scheda, aprendo i registri; lo
  zoom lo lascia acceso. Nel link come `segui=1`. Test in `test/link-logica.test.js` e `test/pagina-segui.test.js`
  (proiezione che segue `page.map.pans`; `stop()` e `panBy([0, 0])` della mappa finta mandano `moveend` come Leaflet).
- Simboli della mappa (lotto A). Punto 18: `TYPES` con nove categorie nell'ordine della legenda (cargo 70-79, tanker
  80-89, passenger 60-69, highspeed «Unità veloce / aliscafo» 20-29 e 40-49, fishing 30, pleasure 36-37, tug «Rimorchio,
  pilota e servizi» 31-34, 50, 52-54, 56, 57, authority «Soccorso, autorità e militari» 35, 51, 55, 58, 59, other il resto;
  tabella in `test/fixtures/tipi-nave.json`); la vecchia chiave `service` resta come alias di `tug` + `authority`
  (`TYPE_ALIASES`, solo per `types` in `keysOf`): pagine vecchie e filtri salvati continuano a funzionare e `filterKey`
  scrive sempre le chiavi nuove. Con `service` (solo le chiavi di prima) anche `other` vale come prima, cioè comprende
  `highspeed` (`legacyTypes` in `parseFilter`: le sette chiavi vecchie = nessun filtro); senza `service` non si può sapere,
  e una pagina vecchia che manda `types=cargo,other` perde le unità veloci (compatibilità transitoria in `deploy/README.md`,
  «Compatibilità fra pagina e server»). Colori da Okabe-Ito schiariti per la mappa scura, controllati da
  `test/simboli-logica.test.js` (≥ 3:1 sul fondo e sulla mappa invertita, distanze OKLab normali e con protanopia,
  deuteranopia e tritanopia simulate, formule in `test/colori.js`; per la tritanopia unità veloci `#c8b0fc`, diporto
  `#dc4cd4` e rimorchi `#d8f000`). La selezionata (bordo e vettore `#ffc83d`, vicino a Pesca e rimorchi) ha sotto un
  contorno scuro `SELECTED_CASING` di `SELECTED_CASING_PX` (2) px per lato (`_casing`, anche nel vettore e in
  `_updateBounds`; test in `test/pagina-confini.test.js`). Legenda: un pulsante per tipo con il numero delle navi in mappa nella vista (`syncLegendCounts`,
  solo a legenda aperta: fine giro, `moveend`, `setFilter`, apertura) e la nota sul tipo dichiarato; la spiegazione dei
  simboli sta nel riquadro apribile «Simboli» (`#legend-sym`). Test della pagina in `test/pagina-simboli.test.js`.
  Punto 16: `/api/locations` porta `length` (m, se nota) e `cls: 'B'` (solo classe B, dall'ultima posizione: `classA` del
  fix); `setDimensions` usa `dimFields` di `public/ais-logic.js` (length = A + B con A e B interi 0-511 e somma > 0, width
  = C + D con C e D 0-63 e somma > 0, ognuna per conto suo; le quattro distanze solo se valgono tutte, altrimenti il valore
  di prima) e le tiene in un solo intero `v.dimBits` (`packDim`: A | B << 9 | C << 18 | D << 24, circa 70 byte per nave
  meno di un array); `[A, B, C, D]` (`unpackDim`) solo nelle risposte: `dim` di `/api/vessel` (`vesselJson`, senza
  `dimBits`) e di `include=` (`shipFeature(mmsi, p, { dim })`; la vista con `dim=1` è del lotto C). Il Baltico lo prende da
  `referencePointA-D` con le stesse regole (`dimFields` in `loadBalticMeta`). `lengthScale` e `symbolSpec` di `public/ais-logic.js`:
  zoom ≤ 5 punto da 0,6 × base (la selezionata resta freccia), 6-11 freccia × `lengthScale` (< 100 m 0,75, 100-200 m 0,9,
  > 200 m 1,1, n.d. 0,75), da 12 × 1,25; classe B vuota (dentro `#0b1118`, bordo di 1,5 px nel colore del tipo).
  `ShipMarker` tiene `options.radius` come base (4, selezionata 8, `markerStyle` passa anche `selected`) e non cambia
  `_radius`: sovrascrive i metodi privati di Leaflet 1.9.4 `_project` (ricalcola `_spec` prima dei confini),
  `_updateBounds` (rettangolo che copre tutto il disegno: niente scie nel ridisegno parziale del canvas),
  `_containsPoint` e `_updatePath`; `pick()` e `_containsPoint` leggono `_spec` (ricalcolato da `_project` a ogni
  ridisegno e fine zoom; la mappa finta di `test/pagina-helpers.js` fa lo stesso): freccia e punto, cerchio di raggio `hit`
  (mai sotto il doppio della base) attorno al centro; sagoma, il poligono più il raggio del dito o del mouse
  (`distToPolygon`, `nearbyMarkers` con `poly`, ordine per distanza dal poligono). `hitRadius()` legge `_spec.hit`.
  Confini contro il disegno in `test/pagina-confini.test.js` (contesto canvas finto che registra i punti, `L.bounds` della
  mappa finta). Test in `test/dimensioni.test.js`; nel browser il passo 3a bis di
  `tools/smoke-browser.sh` (Genova a zoom 6, 10, 14, screenshot `<dim>-simboli-z<zoom>.png`).
  Punto 14: `turnRate(rot)` (°/min = segno × (|ROT| / 4,733)²; −128, ±127, non interi → null), `turnSide(rot)` (lato
  anche con ±127) e `predictorPath(fix, { minutes: 6, stepS: 10, rate })` (passi lungo la lossodromia, con `rate` la
  rotta cresce di rate/6° a passo e si ferma a 180° di accostata; una tacca al minuto; vuoto se la nave non è in moto o
  mancano rotta o velocità). Vettore di rotta sempre per la selezionata (con l'arco del ROT e una bandierina di 5 px sul
  lato dell'accostata, giallo) e, con l'interruttore `#vectors` «Vettori di rotta di tutte le navi (zoom ≥ 12)»
  (`localStorage['boatradar:vettori']` '1'/'0', spento di default), per tutte da zoom 12 (linee dritte, `#c9d4e0`);
  parte dalla posizione mostrata (quella dell'animatore) con rotta, velocità e ROT dell'ultimo fix, disegnato sotto il
  simbolo solo se lungo almeno 8 px, tacche di 3 px per lato; percorso in metri ricalcolato solo quando cambiano rotta,
  velocità o accostata (`vectorMeters`), punti in px in `_spec.vecPx` (dentro `_updateBounds`). Al cambio
  dell'interruttore `redraw()` dei marker nella vista.
  Punti 15 e 64: `cleanDims(dim)` (dimensioni ripulite: A o B a zero → lunghezza divisa a metà, idem C e D; senza
  larghezza o con lunghezza / larghezza sotto 3,5 oltre 40 m larghezza = lunghezza / 7, `widthEstimated`;
  `antennaKnown` = dopo la pulizia l'antenna è fuori dal centro in modo noto, a ≠ b o c ≠ d: false con A = 0 e C = 0,
  punto di riferimento ignoto per ITU-R M.1371, e con l'antenna «al centro»), `hullPolygon(dims, heading, mPerPx)` (sagoma come OpenCPN in px
  attorno all'antenna: punta a A, spalle a A − 0,2 L, poppa a −B, murate −C e +D) e `hullWanted` (tabella del punto 64:
  da zoom 13 oltre 100 m, da 14 oltre 60 m, da 15 tutte, sempre ≥ 20 px). `symbolSpec` con le dimensioni dà `shape:
  'hull'` con `poly`, centro dello scafo `cx`/`cy` ((A − B) / 2 verso prua e (D − C) / 2 verso dritta, ruotati: diverso da
  0 proprio quando `antennaKnown`), `hit` = raggio attorno al centro che contiene la sagoma (l'area toccabile è il
  poligono) e `dashed` se la direzione viene dalla rotta (riempimento più leggero e bordo tratteggiato nel colore del
  tipo); niente sagoma senza direzione o senza dimensioni. `hullCenter` non c'è più: `keepVisible` e «Segui» usano
  `shipTarget(mmsi)` (con la sagoma il centro dello scafo e `reach` = `hit`: margine di `keepVisible` allargato e area di
  «Segui» ristretta di `reach`, così la prua non finisce sotto la scheda; test in `test/pagina-segui.test.js`). Le dimensioni arrivano per la nave selezionata
  (`include=`), per il Baltico e, da `DIM_ZOOM` (13), per tutte le navi della vista (`dim=1` del lotto C, in `fmt=2`; test
  «unione A e C» in `test/pagina-simboli.test.js`). Smoke: LAGUNA PRIMA selezionata con la sagoma a
  zoom 14 e 15 con l'animazione accesa (screenshot `<dim>-simboli-z14-sagoma.png`, `-z15.png`: nessuna scia).
  `tools/misura-pagina.sh` misura anche «Rotterdam z15» (sagome, con le dimensioni di `carico.js` nei dati statici della
  pagina) e, con `MISURA_VETTORI=1`, «Rotterdam z13 vettori»; prima degli scenari `MISURA_RIDISEGNI` (40) ridisegni
  completi del canvas a mondo z3, Rotterdam z9 e z15 (`MISURA_SOLO_RIDISEGNI=1` solo quelli, `MISURA_DIR` per misurare la
  pagina di un'altra cartella, es. un worktree della versione di prima); a fine misura dice se serve il punto 55 (atlante
  dei simboli; per ora no, `docs/prestazioni.md`).
- Etichette (lotto C, media-4, punti 30, 60, 77; funzioni pure nella sezione «Lotto C (media-4, punti 30, 60, 77)» in fondo
  a `public/ais-logic.js`, sezione della pagina dopo i filtri rapidi; test in `test/etichette-logica.test.js`,
  `test/pagina-etichette.test.js` e un caso in `test/pagina-confini.test.js`). Le disegna `ShipMarker` nel canvas delle navi
  (`options.label` = `{ lines, x, y, w, h }` in px dal punto del marker, `setLabel`, `_drawLabel` dopo simbolo e distintivo:
  testo `LABEL.text` `#e6edf3` di 11 px con l'alone `#0b1118` di 3 px, `strokeText` poi `fillText` con `maxWidth` = rettangolo
  meno il margine, così la stima della prima volta, se corta, stringe il testo invece di uscire; selezionata `#ffc83d` in
  grassetto (`bold` nell'etichetta e in `labelKey`); ≥ 4,5:1
  sull'alone, sul fondo e sulla mappa invertita; `labelBox` dentro `_updateBounds`): si muovono con l'animatore senza un
  altro canvas né scie. Il testo si disegna una volta in un'immagine (`labelSprite`: canvas fuori dallo schermo alla scala
  del canvas delle navi, `labelScale()` = `L.Browser.retina ? 2 : 1` come Leaflet 1.9.4, non `devicePixelRatio` (revisione
  3: con densità 1,25 o 1,5 un'immagine a 1,5× nel canvas a 2× era sfocata); un'immagine fatta a un'altra scala si rifà;
  tenuto nell'oggetto dell'etichetta, uno per selezionata/no, `SPRITE_PAD`) e ogni ridisegno fa
  `drawImage` a coordinate intere (con `strokeText`/`fillText` a ogni ridisegno il ridisegno dei dati a Rotterdam z13 passava
  da 1,2 a 7 ms); senza `document.createElement` (test vm) il testo direttamente (`paintLabelText`). Il nome resta anche in tooltip, scheda ed elenco (nessuna informazione solo nell'etichetta).
  Larghezza (revisione 4, scostamento dal piano, che diceva solo la stima con `charW` 6,6: i nomi AIS tutti maiuscoli
  sono ≈ 7-7,5 px a 11 px e il grassetto di più, e `maxWidth` stringeva il testo del 5-15 %): la prima volta la stima
  (`charW` 7,2); creando l'immagine `measureLabel` misura il testo una volta con `measureText` nel carattere giusto e la
  tiene in `labels.widths` (testo e normale/grassetto → px, al più `LABEL_WIDTHS_MAX` 5000, via le più vecchie); se la
  misura è diversa dal rettangolo chiede un altro calcolo, e da lì `labelSize` dà la larghezza vera.
  Punto 30: `LABEL` (zoom 13/12/8, `charW` 7,2, `lineH` 13, `maxChars` 24, cella 80 × 20, `pairwiseMax` 200, `maxItems`
  1500, `near` 300), `estimateLabelSize` (righe × 13 + 4, caratteri della riga più lunga × 7,2 + 6, senza misurare il testo),
  `labelRect(pos, { x, y, r }, size)` (angolo sulla diagonale fuori dal cerchio del simbolo più `gap`), `rectsOverlap`,
  `declutter(items, { obstacles, strategy, zoom, prev })` → Map mmsi → `{ pos, rect, z }`: nell'ordine delle classi, poi
  punteggio e MMSI, ogni etichetta alla posizione del calcolo prima (`prev`, mmsi → posizione, `labels.pos` della pagina;
  revisione 2: un vicino spostato di 1 px non fa saltare le etichette ogni 3 s) se è fra i candidati e ancora libera,
  altrimenti al primo candidato che non tocca etichette già messe (margine 1 px) né simboli di altre
  navi (il proprio no; i distintivi sì, anche il proprio); navi una sopra l'altra (il simbolo tocca quello di una nave
  che ha già il nome, es. le due GEMELLA a 10 m) senza nome, salvo le «sempre visibili»; 'pairs' fino a 200 fra etichette
  e ostacoli, poi 'grid' con l'indice a celle (stesso risultato, test con seme fisso). Pagina: `labels` (`{ on, fields, timer, moving, movingAt, sig,
  pos, widths, stats: { runs, skipped, requests, sets, items, obstacles, shown, measured, ms, maxMs, times } }`, gli ultimi
  200 tempi), interruttore `#labels`
  «Nomi delle navi (zoom ≥ 13)» (`.smooth`, 44 px su telefono), `requestLabels()` (coda con la sola ultima richiesta: un
  `setTimeout` di 50 ms, ogni richiesta lo riparte), `computeLabels()` (niente fra `movestart`/`zoomstart` e `moveend`,
  oltre 5 s non conta più, né a scheda nascosta: `skipped`; navi in mappa nella vista allargata del 5 %, ostacoli =
  `symbolBox` dal `_spec` (freccia 2 r, punto r, sagoma il riquadro del poligono con l'ancora al centro dello scafo) e i
  distintivi `badgeAt`; sotto zoom 12, dove ci sono solo le «sempre visibili», solo le navi entro `LABEL.near` px da loro,
  con un riquadro in gradi dalla scala locale della proiezione controllato prima di proiettare (revisione 6); `setLabel`
  solo dove la firma `labelKey` cambia). Chiamata a fine giro (dopo `syncNotice`), a ogni
  scelta dell'animatore (`pickAnim`, ogni 3 s), a `moveend`, tornando visibile, da `select`, `deselect` e `favsChanged`.
  Punto 60: `labelCandidates(cog, heading, still)` (come ShipXplorer, dalla parte opposta alla rotta: 0-90° `bl`, 90-180°
  `tl`, 180-270° `tr`, 270-360° `br`, poi a giro `bl → tl → tr → br`; rotta 360 = la prua; senza niente da `tr`; nave ferma,
  `still` = `isStill` dalla pagina, solo la prua o `tr`: la rotta di un'ormeggiata è rumore, revisione 2), `LABEL_FIELDS`
  e `labelLines(s, fields, now)` (nome o `favLabel` delle mie navi, «12,3 kn», «→ GENOVA», «5 min fa», «MMSI …», «IMO …»,
  «150 × 22 m»; campo senza dato saltato; senza nome nessuna etichetta, salvo le «sempre visibili» con «MMSI …»),
  `parseLabelPrefs` (`localStorage['boatradar:etichette']` = `{ v: 1, on, fields }`, il nome sempre, mai eccezioni);
  in legenda `<details id="label-fields">` «Righe dei nomi» (`lf-<campo>`, il nome disattivato, 44 px su telefono).
  Punto 77: `labelClass` («sempre visibile» = selezionata e mie navi da zoom 8, mai nascoste: al primo posto libero o al
  primo candidato, possono sovrapporsi fra loro; «obbligatoria» = ≥ 120 m o passeggeri 60-69 in moto da zoom 12;
  «facoltativa» le altre da zoom 13), `labelScore` (`animPriority` + 1 se in moto); `z` tutti diversi: le «sempre
  visibili» sopra le altre e fra loro decrescente nell'ordine di elaborazione, quindi la più importante (la selezionata)
  ha lo z più alto (revisione 1: prima le mie navi le passavano sopra); la pagina le porta in cima con `bringToFront` in
  ordine di z crescente, la selezionata per ultima, quando un'etichetta cambia. Nessun
  Web Worker: la misura non lo chiede (`docs/prestazioni.md`, «Etichette»). Misura: `MISURA_ETICHETTE=1` o
  `MISURA_SOLO_ETICHETTE=1` di `tools/misura-pagina.sh` («Rotterdam z13/z15 etichette» e «Rotterdam z10 selezionata
  etichette» con la nave più vicina al centro selezionata, spente/accese alternate). Test della revisione in fondo a
  `test/etichette-logica.test.js` e `test/pagina-etichette.test.js` (`marker.front` di `test/pagina-helpers.js` = ordine
  dell'ultimo `bringToFront`; canvas finti con `measureText`). Smoke:
  `labels_check` di `tools/smoke-browser.sh`.
- Intorno della nave (gruppo 5, lotto C, punti 57, 52, 50, 51, 53; funzioni pure nella sezione «Lotto C (gruppo 5…)» in
  fondo a `public/ais-logic.js`, sezione della pagina «Intorno della nave» dopo le etichette; test in
  `test/intorno-logica.test.js` e `test/pagina-intorno.test.js`). Sezione `<section id="around">` della scheda subito dopo la
  tabella `#facts`, scritta da `renderAround(mmsi)` (da `render()`, quindi a ogni scelta e a ogni giro): la struttura una
  volta per scheda (`around.el` = l'elemento `#around` appena scritto da `render`), poi solo le parti il cui HTML cambia
  (`aroundPart`, `around.html`); `aroundClear()` da `deselect` (annulla le richieste, `around.seq++`). Unità con
  `aroundFmt()` = `unitFmt()` del lotto B (integrazione, fatta: le unità scelte in legenda; `C_FMT`, NM e kn con la
  virgola, resta solo come valore di default di `placeWords` e `weatherWords`), listener di `boatradar:unita` su
  `document` → `renderAround(selected)`; «Navi vicine (entro 5 NM)» nell'unità scelta («entro 9,3 km», «entro 5,8 mi») e
  distanze delle vicine con `radiusWords` come il raggio delle zone (sotto 1 unità metri, o piedi con le miglia
  terrestri: «464 m», «1.521 ft»). Anche a ogni evento della diretta, con la scheda aperta (`streamRound`, integrazione
  A + C: misura nel vm 4,5 ms con 6.000 navi in mappa, il massimo di una vista senza campione, 10 ms con 15.000). Punto 57: `distanceM`, `bearingDeg` (via corta anche attraverso ±180), `relativeSide`
  (sull'angolo arrotondato, revisione 6: fino a 5° «prua», oltre 175° «poppa», altrimenti dritta/sinistra), `sideWords`, `compassWords` (8 punti,
  N NE E SE S SO O NO), `bearingText`, `nearWords` («a dritta 40°», «… della rotta» se manca la prua e la nave è in moto,
  senza riferimento «a NE, rilevamento 045°»), `nearShips(c, list, { radiusM: 9260, max: 10 })` (riquadro in gradi, poi
  la sfera; dalla più vicina; `{ total, rows: [{ mmsi, d, b, rel }] }`) e `circleInBox`; nella pagina «Navi vicine (entro
  5 NM)» `#near-list` fra le navi in mappa (posizioni `lastFix`, non quelle animate), righe `<button data-near data-mmsi>`
  (≥ 44 px su telefono) che aprono la scheda di quella nave (clic delegato su `#content`; poi il focus va al titolo `h2`
  della scheda con `tabIndex = -1`, revisione 2: la riga premuta non c'è più), focus tenuto sulla stessa nave come
  `renderFavs`; `#near-note` (revisione 3) «Solo le navi con i filtri di adesso.» con `activeFilterKey()` non vuota (anche
  «Solo le mie navi»), «La mappa ha un campione…» con `worldShown < worldTotal` per il filtro di adesso, «Solo le navi della
  zona caricata…» quando i 5 NM escono da `lastAsked`; senza `lastAsked` (nessuna vista chiesta) niente elenco ma «Nessuna
  zona caricata intorno alla nave…». Navi senza scia (`m.track` vuota o assente) ignorate.
  Punto 52: `nauticalZone(lon)` (segno × ⌊(|lon| + 7,5) / 15⌋, da −12 a +12), `offsetText` («UTC+1», «UTC−1», «UTC»),
  `shipTimeWords` («Ora a bordo 14:20 (UTC+1, fuso nautico)»: sempre detto fuso nautico, in porto l'ora legale può essere
  diversa), `COUNTRY_TZ` (216 paesi con un solo fuso, generata da `tools/fusi-paesi.js` su `zone.tab` di tzdata 2026f,
  pubblico dominio; il test la confronta con `test/fixtures/zone-2026f.tab`: per aggiornarla `node tools/fusi-paesi.js
  zone.tab <tag>` e la copia di `zone.tab` in `test/fixtures/`), `locodeZone(dest)` («IT LIV», «IT-LIV» → `{ code, cc,
  zone, compact: false }`; la forma compatta «ITLIV» → `compact: true` solo se non è in `NOT_LOCODE`; testo senza accenti;
  nomi liberi e paesi con più fusi → null), `NOT_LOCODE` (revisione 1: 61 parole di 5 lettere che sembrano un codice,
  «CORFU» = Colombia, «ZADAR», «VARNA», «AT SEA»…, generate da `tools/locode-parole.js` dai porti di `mari.json` più i nomi
  di isole e porti del suo `EXTRA`, mai a mano: il test le confronta; aggiungendo un nome a `EXTRA` si rigenera con `node
  tools/locode-parole.js`) e `portTimeWords(etaMs, z)` («ETA 15 lug 09:00 ora del porto ITLIV, Italia (UTC+2)»; con la
  forma compatta «ETA 15 lug 09:00 ora del porto, se ITLIV è un codice UN/LOCODE (Italia, UTC+2)»; `Intl.DateTimeFormat` e
  `Intl.DisplayNames`; null se il browser non conosce il fuso); parte «Ora» `#around-time` a ogni giro.
  Punto 50 (versione ridotta con Natural Earth: Marine Regions non era verificabile): `decodeSeas(json)` (anelli a
  differenze → `Int32Array` assoluti, mari dal riquadro più piccolo, testi `cleanText`, null se il file non è valido, mai
  eccezioni), `seaAt(lat, lon, data)` (il mare più specifico che contiene il punto, pari-dispari con i buchi, longitudine
  riportata in ±180; 1.000 punti in pochi ms), `nearestPort(lat, lon, ports, maxM = 60 NM)` (`{ n, d, b }`, `b` dal porto
  alla nave) e `placeWords` («mar Ligure · 14 NM a SO di Savona»; senza mare «vicino a Rotterdam» solo entro
  `PORT_NEAR_M` 5 NM, oltre «19 NM a NE di Savona», revisione 4; solo il mare senza porti entro 60 NM). Nomi dei mari con le
  maiuscole uniformi da `seaName` di `tools/mari-ne.js` (revisione 9: «mar Ligure», «mare di Bering», «oceano Antartico»);
  i porti restano col nome inglese di Natural Earth. Pagina: `seaData` (`{ data, state, at }`), `loadSeas` alla prima scheda aperta
  (`vendor/naturalearth/mari.json?v=${MARI_V}`, una volta; in errore di nuovo dopo `SEAS_RETRY_MS`, 5 min), parte «Dove si
  trova» `#around-where` (barra grigia mentre arriva) con la fonte «Mari e porti: Natural Earth (pubblico dominio)». Limiti:
  confini dei mari non IHO (Livorno nel Tirreno), porti mancanti (Genova), niente ZEE né acque territoriali.
  Punto 51: `WX_CELL` (0,25°), `wxCell(lat, lon)` (`{ key, lat, lon }` del centro della cella, longitudini in ±180),
  `WMO_IT` (codici WMO di Open-Meteo in italiano) e `weatherWords(f, m, fmt, lon)` («Vento 13,6 kn da NO, raffiche 19,8
  kn», «Onde 1,2 m da O, periodo 6 s», «Mare lungo 0,8 m», «Acqua 18 °C», «Cielo: poco nuvoloso · aria 15 °C · visibilità
  13 NM», «Alba 07:42 · tramonto 17:05 (ora a bordo)» nel fuso nautico; ogni dato mancante o non numerico saltato, mai
  eccezioni). Pagina (decisione 12 del piano: dal browser, non dal server, perché i limiti di Open-Meteo sono per IP):
  `renderWx`/`scheduleWx`/`fetchWx`, solo con la scheda aperta e la scheda del browser visibile, `WX_WAIT_MS` (600 ms)
  dopo la scelta (una scelta nuova riparte da capo: 5 navi di fila = 2 richieste), due `fetchApi` in parallelo
  (`WX_TIMEOUT_MS` 8 s; forecast con `wind_speed_unit=kn`, `timezone=GMT`, `daily=sunrise,sunset`; marine con
  `cell_selection=sea`) per il centro della cella (mai la posizione esatta); `wxCache` per cella (dati `WX_MS` 30 min,
  errore ed esito parziale, una sola delle due risposte, `WX_FAIL_MS` 5 min senza nuovi tentativi, revisione 5; al più
  `WX_MAX` 50), richiesta solo se la nave cambia cella o la voce scade; dopo un 429 `wxPauseUntil`: nessuna richiesta a
  Open-Meteo per `WX_PAUSE_MS` (10 min) per nessuna cella; con il risparmio dati del lotto B il meteo resta (decisione del
  coordinatore: parte solo aprendo la scheda, due richieste per cella); `aroundClear` annulla (`around.ctl`) e `around.seq` scarta le risposte di una scelta superata; tornando visibile
  `renderAround`. Parte «Meteo e mare» `#wx`: barre grigie, i dati con «Dati meteo: Open-Meteo.com (CC BY 4.0)» con link
  `rel="noopener"`, «Meteo non disponibile ora.». Vento con `fmt.speed`, visibilità con `fmt.dist`.
  Punto 53: interruttore `#seamarks` «Segnali nautici (OpenSeaMap, zoom ≥ 9)» in legenda dopo `#vectors` (`.smooth`, 44 px
  su telefono; `localStorage['boatradar:segnali']` '1'/'0', spento di default), `seamarks` (`{ on, layer }`),
  `setSeamarks`/`syncSeamarks`: `L.tileLayer('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png', { minZoom: 9, maxZoom:
  18, className: 'seamarks', zIndex: 2, attribution: '© OpenSeaMap contributors (CC BY-SA 2.0)' })` nel `tilePane` sopra la
  mappa di base, creato alla prima accensione e tolto spegnendo, mai con il filtro di `.tiles`; sotto zoom 9 la nota
  `#seamarks-note` «Si vedono da zoom 9…» (`aria-live`, sempre nel documento, `sr-only` quando è vuota, revisione 7;
  scritta solo quando cambia, da `zoomend`). Test in
  `test/pagina-segnali.test.js` (`L.tileLayer` finto di `test/pagina-helpers.js`: kind `'tile'`, l'URL in `latlngs`).
- Porto di destinazione (Piano 37 e 69; funzioni pure nella sezione «Piano 37 e 69: porto di destinazione» prima di
  `balticFromBrowser` in `public/ais-logic.js`, sezione della pagina «Porto di destinazione» dopo i segnali nautici; test in
  `test/porti-logica.test.js`, `test/porti.test.js`, `test/pagina-porto.test.js`; dati, limiti e testi della scheda in
  `vendor/unlocode/README.md`). Principio: un porto sbagliato mostrato come certo è peggio di «non trovato». Logica:
  `ROUTE` (ortodromia oltre `gcMinM` 1.500 NM o se la lossodromia sarebbe più lunga di `rhumbMax` 1,02 volte, un punto
  ogni 50 NM fino a 400, al più 60 segni, niente segni sotto 0,5 kn, `nearM` 1 NM, oltre 60 giorni niente ora d'arrivo,
  `color` `#ff8ad8` ≥ 3:1 sul fondo e sulla mappa invertita, `dash` '10 6', `tickPx` 10, `labelPx` 64), `PORT_CHECK`
  (`farM` 2.000 NM, `nearM` 100 NM, `etaMaxKn` 40, `etaMinM` 200 NM, `confMinKn` 6, `confMaxKn` 25, `sogTol` 0,35,
  `sogMinKn` 3, `ratio` 2, `sameM` 50 NM, `majorExtraM` 200 NM, `homonymRatio` 0,5; perché nel commento), `DEST_NOISE` (anche ANCHORAGE, ANCH, ROADS, RADA, OPL, WAITING… da soli), `nameKey` (norm senza apostrofi
  né virgole, SAINT → ST, PT → PORT, PTO → PUERTO), `portNameKeys` (varianti del nome: senza parentesi, fra parentesi,
  prima della virgola, senza « PORT»; la usa anche il generatore), `decodePorts(json)` (`v` 2 → `{ src, byCode, byName,
  byCompact, alias, aliasC, codeAlias, amb, unk, shared (Map nome → paesi), words, subs, countries, size }` o null, mai
  eccezioni; voce
  `LOC|Nome|latMin|lonMin[|r[|stato]]`; `byCompact`, `aliasC` e le chiavi di `amb`, `unk`, `shared` senza spazi:
  «NEWYORK», «PORTSAID», «GEORGE TOWN» = «GEORGETOWN»),
  `destParts` (emoji e simboli, «ETA», date e ore tolte; punti fra lettere singole tolti, «A.T.SEA» → rumore; percorso
  diviso su `>`, `=>`, `->`, `→`, `/`, « TO »; trattino diviso solo fra due codici), `choosePort(codes, data, ship, ctx)`
  (prima solo i raggiungibili entro l'ETA dichiarata a ≤ 40 kn, rule 'eta' se ne resta uno, nessuno → doubt 'eta'; senza
  posizione il più grande o `ambiguous`; con la posizione il più vicino, il più grande solo entro `ratio` × il più vicino +
  `sameM` e al più `majorExtraM` oltre il più vicino (seconda revisione: MANZANILLO dal Pacifico dava Panamá); con il più
  vicino oltre `nearM` doubt 'choice' se è senza rango e ce n'è uno più grande o se il grande è a distanza simile ma oltre
  `majorExtraM`), `findPort(dest, data, ship, {
  etaMs, now, sog })` (solo l'ultima parte, mai l'origine; con il trattino fra due nomi, «LIVORNO-OLBIA», anche l'ultimo nome:
  codice «IT SPE»/«IT-SPE»/«IT.SPE», compatto «ITSPE» se nessun nome lo copre (con il controllo di lontananza se la parola
  è nel campo `w`), codici del campo `k` (CNNGB), paese + nome
  «IT GENOVA», nome e alias anche senza «PORT OF», «PORTO», «ANCH»…, l'alias vince sui nomi, paese o stato USA in coda
  «ROTTERDAM NL», «GENOVA, ITALIA», «HOUSTON TX» (paesi dai nomi di `Intl.DisplayNames` in italiano e inglese); controlli
  per i porti trovati per nome, `checkFound(r, ship, f, ctx, scope, data)`: omonimo noto più vicino di metà strada → doubt
  'homonym' (gli omonimi di Natural Earth del campo `x` e, con un alias, i porti dell'elenco con quel nome); omonimo di
  posizione ignota (campo `u`) e nave oltre `nearM` senza un'ETA che confermi → doubt 'homonym'; oltre `farM` senza un'ETA
  che lo confermi, senza rango o con un nome condiviso (`x`, `u`, `s`) o una parola `w` → doubt 'far'; conferma con l'ETA
  (terza revisione, `etaConfirms` e `portsOfRegion`): velocità necessaria fra 6 e 25 kn, entro ±35 % da `ctx.sog` (nave
  oltre 3 kn; senza velocità nessuna conferma) e nessun porto del paese o dello stato di un omonimo (`u`, `s`) più vicino
  alla nave del porto trovato; con il paese o lo stato scritti (`scope`) solo gli omonimi (`u`, `s`) di quel paese o stato; → `{ port, how, alts, rule, doubt, d, needKn, text }` o `{ port: null, why: 'empty'|'noise'|
  'nodata'|'unknown'|'ambiguous' }`), `rhumbBearing`, `rhumbDistanceM`, `gcPoint`, `portRoute(from, to, { sogKn, now })`
  (→ `{ d, dPath, gc, pieces (longitudini srotolate rispetto alla nave, nuovo pezzo solo passando vicino a un polo), end
  (porto srotolato), copies ([-360] o [360] se la linea esce da ±180), marks: [{ k, d, lat, lon, b, t }] }`, segni in
  proporzione lungo la linea così l'ultimo giorno cade all'ora d'arrivo calcolata su `d`; punti antipodali → `antipodal`,
  nessun pezzo), `unwrapLon`, `thinMarks` (indici delle date a ≥ 64 px fra loro e da nave e porto), `dayLabel` («13 dic»,
  UTC), `portEstimate(p, port, now)` (`why`: near, still con `isStill`, nospeed, stale, far), `durationWords`,
  `flagEmoji`, `arrivalWords` (ai 10 minuti, UTC), `PORT_NOT_FOUND`, `PORT_RULE` (la regola davvero usata) e
  `portWords(found, est, { fmt, sog, etaMs, marks })` (→ `{ port, alt, dist, time, note, mapNote }`, testo semplice; con
  `doubt` «Forse <porto>, <paese> (<codice>), a N NM: potrebbe essere un altro porto con lo stesso nome.», o «… la
  destinazione potrebbe non essere un codice UN/LOCODE.» per un codice compatto, e nient'altro;
  «Stima in linea d'aria, non la rotta reale.» solo con una stima, `why` null o 'far'; «Sulla mappa: linea indicativa con
  un segno ogni 24 h (date UTC: …)»). Generatore `tools/porti-locode.js` (deterministico): `EXTRA_ALIASES` (esonimi,
  sempre scritti e vincenti), `EXTRA_COORDS` (posizione del porto di Natural Earth scelto per `ne_id`, nome e distanza
  dalla città UN/LOCODE controllati), `CODE_ALIASES` (campo `k`), rango anche da un porto di Natural Earth con lo stesso
  nome entro 50 km, stato dei porti USA, nomi ambigui (campo `x`: porto di Natural Earth con un nome dell'elenco a oltre
  50 km da tutti i suoi porti), omonimi di posizione ignota (campo `u`), nomi condivisi (campo `s`) e parole (campo `w`),
  riempimento per nome
  nel riquadro della suddivisione (vedi `vendor/unlocode/`). Pagina: `PORTI_V`, `portData` (`loadPorts` come `loadSeas`: chiesto solo da `portInfo` per
  una nave con una `destination` che `destParts` non dice vuota o rumore, anche con il risparmio dati come il meteo, 20 s, in
  errore di nuovo dopo `PORTS_RETRY_MS` 5 min, alla fine `syncLive` e `routeSync`), `portInfo(mmsi)` (posizione
  `aroundPos`, ETA da `etaTime`, «non recente» = `ageOf(p).dashed` o nave sparita; porto con `doubt` → niente stima né
  linea; velocità per i segni solo con `est.why` null o 'far': niente segni per una nave ferma (`isStill`), senza velocità o
  non recente; geometria in cache in `route.geoKey` = nave, porto, posizione a 4 decimali, velocità a 1 decimale, giorno
  UTC), `portParts` → segnaposto `port-name`, `port-dist`, `port-time` di `facts()` subito dopo «Prossimo porto» (in
  `LIVE_RE`, dati da `liveParts`; riga vuota = `<tr>` senza celle): «Porto» con la bandiera `aria-hidden` (non con
  «Forse»), il porto, la regola fra omonimi e «Porti: UN/LOCODE (UNECE)» con il link `rel="noopener"` (`.portsrc`, colore
  della riga), barra grigia mentre arriva, «Elenco dei porti non disponibile ora.» in errore; «Distanza» («Meno di 1 NM: in
  porto o quasi.»); «Arrivo stimato» con la nota. Sempre con `esc()`. Linea: `route` (`{ on, geoKey, geo, drawnKey,
  markKey, lines, heads, ports, ticks, days, renderer, stats: { draws, skipped, marks, heads } }`), `routeSync` (da
  `renderAround`, quindi da `render`, dalla diretta e dal cambio di unità, e da `deselect`; ridisegna solo quando cambia
  `info.key`; niente senza nave, con l'interruttore spento, senza porto, con un porto «Forse», con `why` 'near' o senza
  pezzi), pane `route` (360: sopra le navi sparite 350, sotto `objects` 370, la scia 380 e le navi) con `L.canvas` suo:
  `L.polyline` tratteggiata rosa 2 px opacità 0,9 non interattiva, `L.circleMarker` vuoto di raggio 5 sul porto, tutto
  anche alla copia `copies` (con `worldCopyJump` la vista sta fra -180 e 180); primo punto sulla nave disegnata
  (`syncRouteHead` da `draw` per la selezionata, come `syncTrailHead`: con «Movimento fluido» la nave è più avanti
  dell'ultimo segnale), segni e date dall'ultimo segnale; `routeMarks` (rifatti a `zoomend`): trattini perpendicolari di 10
  px (metri da `metersPerPixel`, estremi con `rhumbDestination` srotolati rispetto al segno) e date `L.marker` +
  `L.divIcon` (`route-day`, testo `#e6edf3` con l'alone `#0b1118`, `aria-hidden`: le date sono anche nella nota in scheda)
  nel pane `routeDays` (385). Interruttore `#route-line` «Linea verso il porto della nave scelta (indicativa)» dopo
  `#vectors` (acceso di default, `localStorage['boatradar:linea-porto']` '0' = spento, `setRouteLine`) e riga dei simboli
  in legenda. `test/pagina-helpers.js` ha `L.marker` (kind 'marker') e `L.divIcon` finti. Licenza, banda e come togliere il
  file in `deploy/README.md`, «Servizi esterni della scheda»; misure in `docs/prestazioni.md`, «Porto di destinazione».
  Smoke: `port_check` di `tools/smoke-browser.sh`.
- `vesselfinder.html`: mappa alternativa con il widget VesselFinder.
- Formato e traffico della vista (lotto C, punti 21 e 56; funzioni pure dopo `networkDown` in `public/ais-logic.js`, test
  in `test/formato-logica.test.js`, `test/formato.test.js`, `test/pagina-traffico.test.js`). Server: `fmt=2` di
  `/api/locations` (`encodeLocations`: `{fmt, full, time, boot, filter, total, sampled, cols: LOC_COLS, rows, status}`, una
  riga per nave nell'ordine di `LOC_COLS`, lon/lat a 5 decimali, `ago` = `time − timestampExternal` in ms, null finali
  tolti; `time` = ora della voce in cache, `boot` = `BOOT` del processo, `status` = `statusBody()`: `hasKey`, `connected`,
  `error`, `vessels`, `compression`, `limits`, mai `serverTime`); `dim=1` passa `{ dim }` a `shipFeature` (lotto A); nella
  chiave della cache `&fmt=2` e `&dim=1` in coda solo se presenti (chiavi di prima invariate); `X-Server-Time` all'invio su
  ogni risposta di `/api/locations` (anche `include=`), `Access-Control-Expose-Headers: X-Cache, X-Server-Time`;
  `dataVersion++` anche agli eventi della connessione con aisstream (stato in cache al più 3 s vecchio). Il GeoJSON resta
  il formato senza `fmt`. Pagina: la vista con `fmt=2` (`viewQuery`; `decodeLocations` accetta anche il GeoJSON di un server
  vecchio, `fetchView`/`takeView`), orologio da `X-Server-Time` (`timedGet`, le uniche due letture di `Date.now`),
  `/status` solo finché il server non manda lo stato con la vista (`inlineStatus`: primo giro, server vecchio, nessuna
  vista per i filtri); `lastAsked` resta finché `needsNewView` è false (anche i giri periodici chiedono lo stesso
  riquadro: chiave della cache stabile): uno spostamento dentro il riquadro chiesto (allargato del 20 %, anche un giro
  prima o dopo dell'antimeridiano) non fa giri (`viewStats.skipped`), sì uscendone, avvicinandosi su una risposta con
  campione o di due livelli, e cambiando `dim=1` (da `DIM_ZOOM` 13); «Segui» conta ancora i suoi in `followStats.skipped`
  (`follow_requests_check` dello smoke). Una vista alla volta: `periodicTick` salta se un giro è in corso
  (`roundBusy`, `viewStats.busy`), un giro nuovo annulla la vista di quello superato (`abortView`, `viewStats.aborted`; mai
  la vista lunga a Render in avvio né la prova della VM; un giro superato prima di partire non la chiede) e una vista
  annullata non entra in `backends.ok`/`fail`. Scheda nascosta: nessuna richiesta su nessun server (dopo
  `recheckPrimary`), `visibilitychange` → un giro subito. Filtro non applicato dal server (`filter` della risposta diverso
  da quello mandato, es. chiavi nuove su un server vecchio): `filterRejected` (`{ server, boot, key, send }`), a quel server
  si manda solo la parte accettata (`acceptedFilterKey` di `public/ais-logic.js`, campo per campo con `parseFilter`), il
  resto vale solo nella pagina; una risposta con un altro `boot` (server aggiornato o ripartito) lo azzera. Delta della fase C2: `delta.js` qui sopra. `tools/carico.js --formato 2`, `--delta` e `--dim` (viste e delta con `dim=1`); misure e soglie in
  `docs/prestazioni.md`, «Aggiornamenti incrementali». Smoke: sezione «traffico» di `tools/smoke-browser.sh` (fmt=2,
  `/api/status` una volta, 30 px senza richieste, due cambi di vista = una, secondo `tick()` con `since=`, `transferSize`);
  negli script degli orologi spostati anche `X-Server-Time` è spostato.
- Storico (lotto A, media-3, punti 20, 65, 45; funzioni pure nella sezione «Lotto A (media-3…)» dopo `inViewBox` in
  `public/ais-logic.js`, test in `test/scia-logica.test.js`, `test/track.test.js`, `test/sparite-logica.test.js`,
  `test/storico-server.test.js`, `test/pagina-scia.test.js`, `test/pagina-sparite.test.js`). Punto 20: `SAMPLER` (regole di
  FixSampler di AIS-catcher: primo report sempre, mai due fix a meno di 30 s; in moto il *candidato* se dista più di 50 m
  dalla linea ultimo conservato → attuale, cioè il punto di svolta (candidato = fra i report dopo l'ultimo conservato quello
  più lontano da quella linea: il report precedente lo sostituisce solo se se ne scosta di più; revisione 1, con report
  ogni 2 s il solo report precedente perdeva la svolta), e l'attuale con un cambio di velocità ≥ 2 kn o
  dopo 10 min; da ferma, `isStill`, solo con una deriva oltre `idleBand`, ormeggiata 50 m, all'ancora 200 m, altrimenti 100 m,
  o dopo 6 h), `crossTrackM`, `sampleStep` (mai eccezioni, ora non finita o all'indietro = ignorato), `mergeTrack` (t
  crescente, stesso t → la riga nuova), `speedColor`/`SPEED_COLORS` (`#6886e0` < 1 kn, `#4f9fc8` 1-5, `#3fbfa6` 5-10,
  `#7fd77a` 10-15, `#c9e35a` 15-20, `#fff3a0` > 20, `SPEED_ND` `#868b93`: luminosità crescente, ≥ 3:1 anche sulla mappa
  invertita) e `trailWords` («34 punti nelle ultime 9 h · 1 buco»). `/api/track?mmsi=N[&since=T&boot=B]` → `{ mmsi, boot,
  time, full, since, cols: ['t','lon','lat','sog','cog'], rows }` (t in ms, 5 decimali, sog 1 decimale, cog intero, null per
  n.d.; con `since` e il `boot` di questo avvio solo `t > since` e `full: false`; MMSI non valido → 400 `{ error }`; nave
  senza scia → `rows: []`; gzip solo da 1 KB, `minGzip` di `json()`, fuori cache, `X-Server-Time`). Piano 88.4: `sendTrack`
  asincrona; nelle sole risposte complete (mai con `since`), con la fonte `openwaters` accesa, la nave nota (`positions` o
  `ghosts`) e la scia locale corta (`isShortTrack` con `shortMs` = `TRACK_MAX_AGE_MS` / 2 e `still` = `isStill` della
  posizione), `trackFor` con `from` = adesso − `TRACK_MAX_AGE_MS` e attesa `TRACK_EXT_WAIT_MS` (2,5 s, variabile solo per i
  test), poi `tracks.rows` ricalcolate e `joinTrack`, e `ext: { src: 'openwaters', state: 'ok'|'pending'|'none'|'error'|
  'limited'|'off', rows, until, local, credits }` (senza le condizioni nessun `ext`: risposta come prima); un errore risponde
  comunque (stato `error`; `catch` anche nel router, revisione 4: 500 con `apiHeaders()`, `X-Server-Time` e `{ error }`, test
  con `test/scia-guasta.js` precaricato). Limite accettato: senza scia locale la pagina chiede poi `since` =
  l'ultima riga di Open Waters. Pagina: `trail` (`{ mmsi, server, boot, rows, local,
  localSt, state, seq, ctl, fetchedAt, layers, head, ext, extRetried, retryTimer, forceFull }`), `trailOpen` da `select` (una richiesta a scheda del browser
  visibile; 404 o errore = `state: 'none'`, nessun nuovo tentativo fino alla prossima scelta), `trailClear` da `deselect`,
  `drawTrail` (pane `trail` zIndex 380 sotto le navi e `L.canvas({ pane: 'trail' })` creati alla prima scia; un tratto per
  colore, opacità da 0,35 a 0,9 in 4 gradini e tratteggio; tratto finale fino alla posizione mostrata, `syncTrailHead` da
  `draw`), `trailRound` a fine giro (scelta a scheda del browser nascosta: la prima richiesta quando torna visibile; navi solo del
  Baltico senza scia dal server: `sampleStep` sui giri, `trail.local`), riga
  «Scia» in scheda (segnaposto `trail-info` di `liveParts`) e riga in legenda. Piano 88.4: `trail.ext` (`cleanExt`, solo
  dalle risposte complete: una con `since` lo lascia), con `pending` una sola riprova completa dopo `TRAIL_EXT_RETRY_MS` (5 s)
  con un `setTimeout` suo (`trail.retryTimer`, `trailExtRetry(seq)`: `forceFull = true` e `trailFetch`, che con `forceFull` chiede la completa e lo azzera quando parte; seconda revisione: `boot` non si tocca più, così una `since` già in volo si unisce alla scia invece di sostituirla e la riprova non si perde; scheda del browser nascosta
  o richiesta in corso → `fetchedAt = -Infinity`, la fa `trailRound`; annullato da `trailClear`; revisione 3: parte anche col
  risparmio dati), `extRetried`; se anche la riprova risponde `pending` → `ext = null` (revisione 2, QA 3); `trailText` =
  `trailWords` + `trailExtWords(ext, fmtTime)` di `public/ais-logic.js` (la coda solo per `pending` o con `trailHasOw()`, QA 4;
  attribuzione al più `TRAIL_CREDIT_MAX` 120 caratteri, poi «…», QA 7) (« · fino alle HH:MM da <attribuzione>», senza scia locale « · da
  …», `pending` « · scia precedente in arrivo da Open Waters AIS…», gli altri stati niente; testo semplice, passato da
  `esc()`); `syncTrailCredits` (`trailOwCredit`: con righe di Open Waters nella scia mostrata `syncCredits` aggiunge
  `openwaters` alle fonti citate; `credits.st` = ultimo stato). Il disegno non cambia. Test in `test/scia-openwaters.test.js`
  (server vero contro un finto Open Waters con `/track`), `test/openwaters.test.js`, `test/track.test.js`,
  `test/scia-logica.test.js`, `test/pagina-scia.test.js`. Punto 65: `arrowIntervalMs` (5760 ×
  (1/5760)^(z/15) min: 4 giorni a zoom 0, ~5,4 h a zoom 5, 1 min da zoom 15), `thinTrack` (frecce diradate, direzione in 64
  passi dalla rotta o dal punto vicino), `segmentStyle` (tratteggio oltre `TRAIL_GAP_MS`, 2 h), `splitAntimeridian`
  (punto di passaggio interpolato a ±180); nella pagina aggiornamento ogni `TRACK_REFRESH_MS` (60 s) da `trailRound` con
  `since` = t dell'ultima riga e `boot` (solo scheda aperta su quella nave e scheda del browser visibile: tornando visibile il
  giro subito lo fa se il tempo è passato), `full` o `boot` diverso → sostituisce, cambio di server → completa; frecce come
  triangoli pieni nel pane `trail`, ridisegnate a `zoomend`; tratteggio `6 6`. Punto 45: `whyGone(p, now)` (`coverage-48h`,
  `coverage` da più di 1 h con velocità nota oltre 0,583 kn, `off` se `isStill`, `unknown` «Nessun segnale da N min»; ora non
  valida → null). `server.js`: `ghosts` (alla pulizia la posizione scaduta passa da `positions` a `ghosts`, lo stesso oggetto
  con `gType`, ordine di scadenza; via oltre `p.ts + GHOST_MS`, 48 h, e oltre `GHOSTS_MAX`, 100.000, la più vecchia,
  `ghostStats.evicted`; una posizione nuova accettata la toglie); `/api/ghosts?bbox=…&limit=…` (limit 1-2000, default 1500,
  `roundBox` e `inBox` come `/api/locations`) → `{ time, total, cols: ['mmsi','lon','lat','ago','sog','navStat','shipType'],
  rows }` con una cache di `GHOSTS_CACHE_MS` (30 s; senza, p95 29 ms con 30.000 fantasmi) per bbox arrotondato e limit (20
  voci, `X-Cache`); `ghosts: { size, evicted }` in `/api/status`. Contratto con il lotto B: `included()` chiama
  `shipFeature(…, { dim: true, voyage: true })`, quindi `include=` porta anche `destination`, `draught`, `eta`, `aisClass`
  (mai la vista, `fmt=2` o la cache). Scia e fantasmi non vanno nello snapshot. Pagina: interruttore `#ghosts` «Navi sparite
  (ultime 48 h, zoom ≥ 7)» (`localStorage['boatradar:fantasmi']` '1'/'0', spento di default; nota `#ghosts-note` con un 404:
  nessun'altra richiesta a quel server); `ghost` (`{ on, rows, local, key, server, fetchedAt, unavailable, busy, layer, shown }`),
  `syncGhosts` da `moveend` e dalla fine di `loadLocations` (solo a scheda visibile e da `GHOST_ZOOM` 7; richiesta con
  `boxParam(lastAsked)` solo quando cambia, cambia il server o ogni 5 min), `drawGhosts` (`L.layerGroup` di `L.circleMarker`
  raggio 3, opacità 0,4, senza bordo, pane `ghosts` zIndex 350 sotto scia e navi; esclusi gli MMSI vivi e i tipi spenti; la
  selezionata con l'anello giallo; ricreati solo quando cambia la firma `ghost.drawnKey`, `ghost.stats.draws`),
  `ghostLocal` (una nave che scade nella pagina diventa subito fantasma sul suo ultimo segnale `lastFix`, dal ciclo di
  rimozione di `loadLocations`), `ghostAlive` (una nave arrivata viva nel giro esce dalle sparite anche se un filtro o il
  campione del server la tengono fuori dalla mappa), `pickGhost` da `pick` dopo le vive (`select(mmsi, { ...props, ghost: true })`), riga «Perché
  non si vede» in scheda (segnaposto `why-gone`, anche per la selezionata che scade). Le navi sparite non entrano nella ricerca
  né nell'elenco. Misure: `tools/carico.js --scia R` e `--fantasmi`, `tools/carico-scia.js` (server in un processo suo: RSS
  e `/api/track`), scenario «Genova z9 fantasmi» di `tools/misura-pagina.sh` (`MISURA_SOLO_FANTASMI=1`) (`docs/prestazioni.md`, «Storico»); memoria e traffico in
  `deploy/README.md`, «Storico: memoria e traffico». Smoke: `trail_check` e la sezione «storico» di `tools/smoke-browser.sh`
  con `tools/smoke-server.js --storico --openwaters` (nave SPARITA, 247000999; con `--openwaters` un finto Open Waters nello
  stesso processo, `openWatersReply`: scia di 6 punti fra −6 h e −1 h per VELA BLU, 247987650, il resto 404).
- Oltre le navi (lotto A, media-4, punti 17, 19; funzioni pure nella sezione «Lotto A (media-4…)» dopo `whyGone` in
  `public/ais-logic.js`, test in `test/oltre-logica.test.js`, `test/objects.test.js`, `test/oltre-server.test.js`,
  `test/pagina-oltre.test.js`; fixture scritta a mano `test/fixtures/aisstream-oltre.json`). Punto 17: sottoscrizione con
  `SUBSCRIBED_TYPES` = i cinque tipi di prima più `EXTRA_TYPES` (`AidsToNavigationReport`, `BaseStationReport`,
  `StandardSearchAndRescueAircraftReport`, `SafetyBroadcastMessage`; mai `AddressedSafetyMessage`), filtrati da
  `AISSTREAM_EXTRA_TYPES` (assente = tutti, vuoto = nessuno, nomi fuori dai quattro ignorati); `msgTypes` in `/api/status`
  (messaggi per `MessageType`, o la prima chiave di `Message`, solo i 25 nomi di aisstream, il resto in `other`).
  `handleObject` in `handle()` dopo il controllo dell'MMSI e prima di `vessel(mmsi)` (e del `dataVersion++`): AtoN (`sub` =
  tipo 0-31, nome `Name` + `NameExtension`, `virtual`, `off` solo per i galleggianti con il secondo ≤ 59), stazioni base,
  aerei (`alt` 0-4094, 4095 n.d.; `sog` < 1023; `cog` < 360), testi di sicurezza di qualunque MMSI e ogni messaggio dei
  radiofari (`beaconKind`: MMSI 970/972/974, posizioni con `navStat`, `sog`, `cog`, nome dai `MetaData`) vanno in
  `objects`, mai in `positions`/`vessels` (niente vista, ricerca, `vessels` di `/api/status`, snapshot); coordinate con
  `isValidFix`; `dataVersion++` solo se cambia un allarme. Tetti `OBJECTS_MAX_ATON` 30.000, `OBJECTS_MAX_BASE` 10.000,
  `OBJECTS_MAX_AIR` 1.000, `OBJECTS_MAX_BEACON` 2.000 (Render 10.000 e 3.000 in `render.yaml`), `objects.prune` nella
  pulizia, `objects` in `/api/status`. `/api/objects?bbox=…&kinds=…&limit=…` (limit 1-2000, default 1000; `kinds` fra
  `OBJECT_KINDS`, anche ripetuti, ordinati; nessuno valido = righe vuote; `roundBox`/`inBox`) → `encodeObjects`: `{ time,
  total, cols: OBJ_COLS, rows }` (`kind, mmsi, lon, lat, ago, name, sub, virtual, off, alt, sog, cog, state, text, textAgo`,
  null finali tolti) con la cache di `sendCached` (`OBJECTS_CACHE_MS` 30 s, 20 voci, chiave riquadro arrotondato + tipi +
  limit, `X-Cache`, gzip, `X-Server-Time`). Vista `fmt=2` completa (in cache) e delta: `alarms` = `alarmRows(box, now)`
  (`[mmsi, lon, lat, ago, sub, state, name]` dei radiofari 'active' o 'unknown' nel riquadro, al più 20; campo assente
  senza), mai nel GeoJSON; `decodeLocations` le dà in `alarms` (`decodeAlarms`, `[]` se assenti). Logica: `ATON_TYPES` e
  `atonName` (ITU-R M.1371, 0 e fuori tabella = non specificato), `atonFloating` (20-31), `beaconKind`, `beaconState`
  (14 → 'active', 15 → 'test', poi testo degli ultimi 10 min e nome con «ACTIVE»/«TEST» a parola intera, altrimenti
  'unknown'), `safetySeverity`, `decodeObjects`, `objectWords` (righe del popup), `alarmText` (senza secondi),
  `OBJ_COLORS` (≥ 3:1 sul fondo e sulla mappa invertita); `noticeState` con `s.alarms` (`{ n, ago, sub, state }`): tipo
  'alarm' per primo, anche prima di offline, con [Mostra] (`show-alarm`). Pagina (sezione dopo le navi sparite):
  riquadro apribile `#layers-box` «Oltre le navi» in legenda (chiuso: la legenda resta corta e non copre l'avviso; il
  titolo dice quanti strati sono accesi, `#layers-count`, e dopo una ricarica con strati accesi parte aperto) con il
  fieldset `#layers` e `#lay-aton` (zoom ≥ 9), `#lay-air` e `#lay-beacon` (radiofari in prova,
  zoom ≥ 5), spenti di default, `localStorage['boatradar:strati']` (chiavi separate da virgola), nota `#layers-note` con un
  404 (nessun'altra richiesta a quel server); `objects` (`{ on, rows, key, server, fetchedAt, unavailable, busy, seq,
  version, drawnKey, layer, renderer, shown, stats }`), `syncObjects` da `moveend`, `visibilitychange` e dalla fine di
  `loadLocations` (richiesta con `boxParam(lastAsked)` + tipi solo quando cambiano, cambia il server o dopo 3 min, 60 s con
  gli aerei; mai a scheda nascosta), `drawObjects` (`ObjectMarker` = `L.CircleMarker.extend` con `_updateBounds` e
  `_updatePath` propri, `drawObjectShape`: rombo AtoN pieno se galleggiante, scuro con il punto se fisso, vuoto
  tratteggiato se virtuale, punto rosso se fuori posizione; aereo ruotato sulla rotta; radiofaro in prova cerchio vuoto con
  la X; contorno `#0b1118`; pane `objects` zIndex 370, canvas suo, non interattivo); `alarms` (Map mmsi → radiofaro attivo)
  da `syncAlarms(med.value)` in `loadLocations` (una vista la sostituisce; senza vista restano per al più 2 giri),
  `alarmLayer` nel pane `alarm` (zIndex 610, sopra navi ed etichette: cerchio rosso con la X bianca), annuncio in
  `#alarm-live` (`role="alert"`) una volta per MMSI nuovo (`alarmAnnounced`), avviso con `alarmSummary` (solo radiofari con
  un segnale degli ultimi 30 min, `ALARM_KEEP_MS`: con il server irraggiungibile l'avviso non resta per sempre; in
  `#notice-live` no: il testo cambia ogni minuto); [Mostra] → `showAlarm` (`setView` zoom almeno 12, senza animazione con
  `prefers-reduced-motion`, e `openObject`); [Ho capito] (`dismiss-alarm`, revisione 9) → `dismissAlarms`: `alarmSeen`
  (mmsi → stato, `sessionStorage['boatradar:radiofari-visti']`, «mmsi:stato» solo 970/972/974, al più 100) toglie quei
  radiofari dall'avviso e dall'annuncio per la sessione della scheda, salvo il passaggio da «non dichiarato» ad attivo; X
  rossa e popup restano. Revisione 2: un giro con vista e Baltico in errore chiama `syncAlarms(null)` prima del `throw`
  (dopo 2 giri via i radiofari: «Sei offline» non resta coperto), e X rossa, tocco (`pickAlarm`) e [Mostra] usano solo
  `liveAlarms` (segnale degli ultimi 30 min) anche senza giri nuovi. Revisione 7: `apiNetError` per `/api/objects`,
  `/api/coverage` e `/api/ghosts`: due errori di rete (`TypeError`, non un tempo scaduto) di fila sullo stesso endpoint
  dello stesso server, con `navigator.onLine` non falso e la vista del giro riuscita, = non disponibile come un 404 (un
  server vecchio risponde 404 senza CORS); una risposta azzera `netErrors`. `pick`: `pickAlarm` prima delle navi, `pickObject` dopo (prima di
  `pickGhost`), raggio almeno 10 px. `openObject` = popup `className: 'pick obj'` con `pickPopup`/`pickOpener` di «N navi
  qui» (Esc, ×, focus che torna), titolo `h3` (nome AIS o tipo), tabella di `objectWords` con `esc()`, per un radiofaro
  attivo «Se sei in mare avvisa la Guardia costiera: VHF canale 16, numero 1530», «Centra»; sotto l'avviso se visibile.
  Punto 19: `COVERAGE_MAX_CELLS` (200.000; Render 60.000; `0` = spenta: niente `cov`, `/api/coverage` 404) e `coverage.add`
  per ogni posizione valida di nave (anche un salto poi scartato) o radiofaro, `coverage.prune` nella pulizia, `coverage` in
  `/api/status`; `cov` = `covSum(box)` (`coverage.sum`, con `h` null se `uptime.lastHourOk` è falso: con aisstream staccato per parte
  dell'ultima ora i messaggi sono pochi ovunque, revisione 8; `connectedLastHourMs` in `coverage` di `/api/status`) nelle
  risposte `fmt=2` complete e delta; `/api/coverage?bbox=…&step=0.25|1|4&limit=…`
  (passo non valido 1, limit 1-8000 default 4000) → `{ time, step, hour, cols: ['lon','lat','n','h'], rows, stations }`
  (`stations` = stazioni base del riquadro `[mmsi, lon, lat, ago]`, al più 2000) con `sendCached` (`COVERAGE_CACHE_MS` 60 s;
  con passo 1 o 4 riquadro e chiave allineati con `alignBox`: viste quasi uguali di utenti diversi trovano la cache).
  Un percorso `/api/…` sconosciuto risponde 404 in JSON con CORS (`{ error: 'non trovato' }`, revisione 7), così la pagina
  su Pages legge il 404 di un server senza l'API invece di un errore di rete.
  Logica: `COV` (`step` 0,25, `hours` 24, `lowH` 20, `colors` a luminosità crescente, il più chiaro ≥ 3:1), `cellId`
  (90 nell'ultima riga, 180 = −180, non validi null), `cellOrigin`, `covStep` (≤ 4 → 4°, 5-7 → 1°, ≥ 8 → 0,25°),
  `covLevel` (< 10, 10-100, 100-1.000, oltre, riportati all'area di una cella da 0,25°), `decodeCoverage`, `lowSignal`
  (`cov.h` < 20, zoom ≥ 7, meno di 10 navi nella vista, giro finito); `encodeLocations`/`decodeLocations` con `cov`
  (`covOf`, null se assente); `noticeState` con `s.lowSignal`: 'low-signal' ultimo, dopo le mappe vuote, «Qui BoatRadar
  riceve pochi segnali: navi assenti o posizioni vecchie.» [Mostra la copertura] (`coverage`) [Ho capito]
  (`dismiss-signal`). Pagina: `#lay-cov` (chiave `cov` di `boatradar:strati`), legenda `#cov-legend` con i quattro gradini e
  la nota `#cov-note` (visibili solo a strato acceso, `syncCovLegend`; la legenda su computer è alta al più fino a
  `--header-b`, così non finisce sotto l'header con nastro e filtri attivi, e, dopo l'unione del gruppo 5, fino al fondo
  dell'avviso visibile, `--notice-b` scritto da un `ResizeObserver` su `#notice` e da quello dell'header: con «Stato del
  server» e «Segnali nautici» la legenda aperta copriva «Aggiorna quest'area»); `coverage` (`{ on, rows, stations, step, key, server, fetchedAt, unavailable, busy, seq, version,
  drawnKey, layer, renderer, stationLayer, stats }`), `syncCoverage` (passo dallo zoom, richiesta quando cambiano riquadro
  chiesto, passo o server, o dopo 10 min; mai a scheda nascosta; 404 = nota), `drawCoverage` (`L.rectangle` senza bordo,
  `interactive: false`, opacità 0,35 nel pane `coverage` zIndex 300; stazioni base come quadrati vuoti nel pane `objects`,
  toccabili con `pickObject`); `viewCov` dalla vista (`syncAlarms`), `loaded` calcolato una volta in `syncNotice`,
  `signalDismissed` per la sessione della pagina; `setLayer(k, on)`. `test/pagina-helpers.js` ha `L.rectangle` finto.
  Misure: `tools/carico.js --oltre` e `--copertura C` (`docs/prestazioni.md`, «Oltre le navi»).
  Memoria, banda da misurare e come togliere un tipo in `deploy/README.md`, «Oltre le navi: memoria e traffico».
  Smoke: sezione «oltre» di `tools/smoke-browser.sh` con `tools/smoke-server.js --oltre`.
- Diretta e salute (gruppo 5, lotto A, punti 54, 34, 32, 33; funzioni pure nella sezione «Lotto A (gruppo 5, …)» dopo
  `decodeAlarms` in `public/ais-logic.js`, sezione della pagina «Diretta e salute» dopo «Oltre le navi»; test in
  `test/salute.test.js`, `test/salute-server.test.js`, `test/pagina-salute.test.js`, `test/lungo-raggio.test.js`,
  `test/pagina-lungo-raggio.test.js`, `test/diretta-logica.test.js`, `test/stream.test.js`, `test/stream-server.test.js`,
  `test/pagina-stream.test.js`; fixture scritta a mano `test/fixtures/aisstream-lungo-raggio.json`). Punto 34: `healthWords(h)`
  → `{ lines, alerts, chart }` (righe con il punto delle migliaia e le percentuali con la virgola, «n.d.» per una media che
  non c'è, testi degli avvisi del server, descrizione del grafico; senza `health` «Il server non dà questi dati.») e
  `sparkPath(values, w, h, avg)` → `{ d, max, avgY }`. Pagina: `<details id="health-box">` «Stato del server» in legenda dopo
  `#layers-box`; `health` (`{ open, timer, busy, html, stats }`, `open` dall'evento `toggle`, mai da `element.open`);
  aperto e a scheda visibile `/status` subito e ogni `HEALTH_MS` (60 s, `setTimeout` a catena), chiuso o nascosto niente
  (`syncHealth` da `toggle` e `visibilitychange`); `#health-body` riscritto solo se cambia: riga di testo, `<svg
  id="health-chart" role="img" aria-label="Messaggi al minuto nell'ultima ora: da … a …, ultimo …">` (linea `#7cc4ff`, media
  tratteggiata `#c9d4e0`), avvisi in `<ul id="health-alerts">` con `esc()`; server non raggiungibile: detto.
  Punto 33: `REPEAT_MS` (60 s) e `repeatOk(prev, now, ms)`; `handle()`: `RepeatIndicator` > 0 con un fix diretto (`p.dts`) di
  meno di `REPEAT_WINDOW_MS` → `status.repeatIgnored++` e niente posizione (i dati statici del messaggio sì); accettata,
  `rep: true` (e `dts` di prima), un diretto scrive `dts` e toglie `rep`; vale anche per il tipo 27 ritrasmesso (revisione 5); `rep: 1` in `shipFeature`, colonna `rep` in coda a
  `LOC_COLS`; «Fonte: aisstream.io · via ripetitore» in scheda. Punto 32: `LongRangeAisBroadcastMessage` in `EXTRA_TYPES`
  (`AISSTREAM_EXTRA_TYPES` lo toglie), `LONG_RANGE_MAX_MS` (10 min) e `longRangeOk(prev, now, maxMs)` (regola di
  AIS-catcher: ultimo fix assente o già `approx`, oppure più vecchio di min(maxMs, 0,25 NM alla sua velocità valida > 0);
  revisione 5: con `PositionLatency` (posizione di oltre 5 s fa, `{ latency: true }`) mai al posto di un fix di meno di
  `LONG_RANGE_LATE_MS`, 3 min, nemmeno approssimato);
  fix con velocità intera 0-62 (63 → 102,3), rotta 0-359 (511 → 360), niente prua né accostata, `approx: true`; ignorato →
  `status.longRangeIgnored++`; accettato passa da `step()`, `coverage.add`, ancora e delta come gli altri, mai `tracks.add`,
  `dts` di prima; `approx: 1` in `shipFeature`, colonna `approx` in coda a `LOC_COLS` (dopo `rep`). Pagina: `markerStyle` con
  `props.approx` → `dashArray: '1 3'` (anche la selezionata), « · approssimata» nel tooltip, «approssimata (AIS a lungo
  raggio, circa 200 m)» in testa a `positionWords`, riga `.sym` in legenda. `REPEAT_MS` e `LONG_RANGE_MAX_MS` hanno le
  variabili omonime solo per i test. Punto 54: server in `stream.js` qui sopra e `server.js`: `STREAM_MAX` (200, 0 = spenta),
  `STREAM_GROUPS_MAX` (20, scostamento dal piano dopo la misura; revisione 1), `STREAM_PUSH_MS` (10 s), `STREAM_BUDGET_MS`
  (25 ms per giro), `STREAM_PING_MS` (25 s),
  `STREAM_MAX_MS` (30 min); `statusBody()` con `stream: STREAM_MAX > 0`; `sendStream`: spenta → 503; `include`, `fmt` diverso
  da 2, `since`/`boot` non validi (come il delta) → 409; senza posto (`canAdd`) → 503 con `Retry-After: 60`; primo corpo
  `deltaLocations` (null → 409 `campione`); `text/event-stream`, `Cache-Control: no-store, no-transform`,
  `X-Accel-Buffering: no`, CORS, gzip a stream (`windowBits` 13, `memLevel` 6, `Z_SYNC_FLUSH` a ogni evento), `retry:
  60000`; `setInterval` (al più ogni secondo) con `hub.tick(…, streamCompute, statusBody)`; `stream` in `/api/status` (`stats()`,
  `max`, `maxGroups`, `budgetMs`, `pushEveryMs`, `opened`, `wireBytes`, `rejected`, `tickMs`, `computeMs` p50/p95 degli ultimi 200
  calcoli). Caddy: `stream_close_delay 5m` nel sito; Render: `STREAM_MAX` "0". Logica della pagina: `STREAM_DELAY_MS` (7 s) e
  `delayStep(cur, target, dtMs)` (al più 0,5 s per secondo); `statusNote` con `live` (« · in diretta») e `saver` (« ·
  risparmio dati: aggiorna a mano», per il lotto B). Pagina: il corpo del ciclo dei marker di `loadLocations` è
  `placeShip(mmsi, f, now, T, hidden)` (spostato senza cambiarlo); `live` (`{ es, server, query, boot, state: 'off' |
  'opening' | 'on', lastAt, fails, retryAt, blockedQuery, status, last, total, stats }`), `liveOffer` (server →
  `status.stream` della sua ultima vista, scritto da `takeView`), `streamWanted()` (pura lettura: `EventSource`, scheda
  visibile, risparmio dati spento (lotto B), filtri che chiedono la vista, `worldView` fmt=2 senza campione del server attivo che non ha `sleeps` e offre la
  diretta, stessa `viewQuery()` e nessuna vista nuova da chiedere, `retryAt` passato, vista diversa da `blockedQuery`),
  `syncStream()` (fine di `loadLocations` e `visibilitychange`: chiude dopo `STREAM_SILENT_MS` (60 s) senza eventi, apre o
  chiude); eventi `delta` → `decodeLocations`, stesso `boot` e stessa vista → `applyLocations(worldView.store)`,
  `worldView.time`, `streamRound` (righe con `placeShip` e `source: 'aisstream'`, tolte del server solo se sue, mai la
  selezionata né le mie navi, stile delle toccate, legenda, elenco, etichette, animatore, `syncLive`; integrazione con B e C:
  pile `requestStacks()`, l'annuncio di `#map-live` in attesa (`mapLiveRound`, solo con la diretta della vista di adesso
  che la copre) e «Intorno» della scheda aperta `renderAround(selected)`; niente riga di stato né annunci propri); `ping` → `worldView.time`; `sampled` → `blockedQuery`; `bye` → subito di nuovo; errore → `streamFailed`
  (`retryAt` 30 s × 2^(fails−1) fino a 10 min; revisione 6: risposta rifiutata, `readyState` 2 dopo un 503 con
  `Retry-After: 60` o un 409, almeno `STREAM_REFUSED_MS` 60 s, `live.stats.refused`). Con la diretta attiva per la vista del giro `worldRequests` dà `liveView()`
  (`applied: true`, nessuna richiesta) e `takeView` non la riapplica. Ritardo: `anim.delay` (`delayTarget` `liveDelayMs(streamEveryMs)`, 12 s con il push di 10 s, con la
  diretta `on`, 15 s senza) in `playNow` con `delayStep`; «in differita di N s» col valore di adesso.
  `test/pagina-helpers.js`: `eventSource` di `startPage` (EventSource finto, `page.sources`, `source.emit`, `source.fail`);
  `document.dispatchEvent` ed `Event` nel contesto per gli eventi su `document` (`boatradar:unita`). Punti di contatto
  fra i lotti A, B e C in `test/pagina-integrazione-g5.test.js`.
  Misure: `tools/carico.js --stream C [--durata S] [--viste V]` e `--salute` (`docs/prestazioni.md`, «Diretta e salute»);
  `tools/smoke-server.js --stream-ms N` (default 2000). Variabili, Caddy e come spegnerla in `deploy/README.md`, «Diretta
  (SSE) e salute del flusso».
- `config.js` (solo su Pages, scritto da `tools/config-pages.js` in `pages.yml` con le variabili
  `API_HOST` e `RENDER_HOST` e il secret `VM_HOST`, l'IP della VM, mai scritto nella repo): elenco dei server in `window.BOATRADAR_APIS`
  (`{url, name, sleeps}`, prima la VM poi Render) e il primo in `window.BOATRADAR_API`. Servito vuoto da
  `server.js` in locale. Test in `test/backend.test.js`. La pagina (punto 86) parte dal primo e passa al
  successivo solo quando sbaglia la richiesta della vista, dalla VM due volte di fila e mai per la rete
  dell'utente assente (`apiList`, `createRecheck`, `createFailover` e `networkDown` di `public/ais-logic.js`, test in
  `test/backend-pagina.test.js` e `test/pagina-backend.test.js`, che usa `test/pagina-helpers.js`); su un server di
  riserva prova la VM con la stessa vista ogni 5 min (`PRIMARY_RECHECK_MS`, di più se la VM oscilla; a scheda
  nascosta solo questa prova, niente richieste a Render), subito ricaricando e quando la scheda torna visibile (se
  l'ultima prova è di almeno 60 s prima), e ci torna se risponde; ricorda il server per la
  sessione della scheda (`sessionStorage`): per la quota di Render vedi `deploy/README.md`, «Passaggio automatico
  nella pagina».
- `Dockerfile`, `deploy/`: immagine e avvio sulla VM; `deploy/README.md` spiega la configurazione.
- `render.yaml`: Blueprint del servizio Render (Docker, piano Free, `AISSTREAM_KEY` con `sync: false`,
  da impostare solo su Render). Ogni file nelle `COPY` del `Dockerfile` va nei `paths` di
  `deploy-backend.yml` e nel `buildFilter` di `render.yaml` (lo controlla un test). La VM e Render
  usano la stessa chiave aisstream a staffetta (`standby.js`).
- `test/server.test.js`: avvia il vero `server.js` contro un finto aisstream
  locale (`AISSTREAM_URL`), senza rete esterna. `test/position-check.test.js`: test unitari.

## Comandi (Node ≥ 22)

| Scopo | Comando |
|---|---|
| Dipendenze | `npm install` |
| **Verifica standard** | `npm test` (circa 50 s, soprattutto i test di rete e della pagina; gira anche in CI) |
| Avvio | `node server.js` → http://localhost:8765 (con il default di `AIS_SOURCES` interroga anche Open Waters vero, e Digitraffic quando c'è; `AIS_SOURCES=aisstream` per la sola aisstream) |
| Dati mondiali | `AISSTREAM_KEY=...` oppure file `aisstream-key.txt` (ignorato da git) |
| Chiavi nei file | `python3 -I scripts/controlla_segreti.py` (uscita 0 = nessuna chiave) e la sua prova `bash scripts/test_controlla_segreti.sh` (anche in CI, `segreti.yml`) |

Esegui la verifica standard prima di dichiarare finito un cambio a `server.js`.
Per modifiche a `boatradar.html` verifica la pagina nel browser, anche su
larghezza da telefono (`bash tools/smoke-browser.sh`, sezione «Verifica nel browser»),
e dillo esplicitamente se non hai potuto farlo.

## Regole del progetto

- Ogni modifica a parsing AIS, filtri o API va con un test in `test/`.
- Coordinate GeoJSON in ordine `[lon, lat]`; il `bbox` è `minLon,minLat,maxLon,maxLat`
  e può attraversare l'antimeridiano (minLon > maxLon).
- Rispetta i limiti di aisstream.io: una sola connessione per chiave, niente
  riconnessioni aggressive (dopo un 429 si aspetta almeno un minuto).
- Non salvare né committare mai la chiave aisstream.
- Nessuna chiave nei file tracciati (la repo è pubblica): né vere né finte di un tipo che GitHub riconosce. Nei test le
  chiavi finte sono brevi (meno di 20 caratteri, es. `chiave-di-test`) o costruite a pezzi a runtime; nei documenti
  l'intestazione di una chiave privata si scrive «BEGIN … PRIVATE KEY», mai intera. Lo controlla
  `scripts/controlla_segreti.py` (sotto).
- Le fonti sui proprietari sono link a registri pubblici consultati dall'utente:
  non aggiungere scraping automatico di dati personali.

### Chiavi nei file (Piano 97)

- Su GitHub secret scanning e push protection sono attivi (verificato il 10/12/2026 con `gh api repos/lorenzomp7/BoatRadar`):
  un push con una chiave di un tipo noto a GitHub viene rifiutato. Lo script copre anche i tipi che GitHub non conosce.
- `scripts/controlla_segreti.py` (solo libreria standard, `python3 -I`): senza argomenti controlla tutti i file tracciati
  (`git ls-files`), con argomenti solo quelli (un argomento che non esiste o una cartella: uscita 2); esclude sé stesso.
  Cerca chiavi private (PEM e JSON di service account), token GitHub, chiavi Anthropic, OpenRouter, OpenAI, xAI, Google,
  AWS, JWT, le chiavi dei servizi dei progetti (per BoatRadar token Open Waters `ak1.…`, client_id BarentsWatch
  `utente@dominio:client` esclusi i domini `example.*`, con la parte client che comincia con una lettera, così
  `host:8080` e `git@github.com:utente/repo.git` non contano; `fingerprint=`/`user=`/`tenancy=`/`key_file=` a inizio
  riga, anche dopo il BOM, della configurazione di Oracle Cloud e gli OCID di utente e tenancy) e le assegnazioni di un
  segreto: un nome con una parte (divisa su `_` e sul camelCase) che finisce con KEY, SECRET, TOKEN, PASSWORD, PASSWD,
  CHIAVE o SEGRETO (`AISSTREAM_KEY`, `APIKey`, `apikey`, `CHIAVE_AISSTREAM`, `AISSTREAM_KEY_VM`), salvo se dopo viene
  URL, PATH, FILE, NAME, ID e simili (`BARENTSWATCH_TOKEN_URL`), o in `NOMI_SEGRETI`; `key` da solo no, salvo dopo un
  trattino (`X-Api-Key`); poi, sulla stessa riga, `=` o `:` (anche dopo una virgoletta, `\"` o `"]`: JSON annidato,
  `os.environ["…"] =`) e un valore di almeno 20 caratteri con lettere e cifre che non sia una variabile `${…}`,
  `secrets.`, `process.env`, un percorso o parole minuscole separate da `-`, `.`, `_` o `:` (segnaposti come
  `cambia-questa-stringa-con-almeno-32-caratteri`). La regola consuma solo il nome (il resto è in lookahead): un nome non
  segreto davanti (`env:AISSTREAM_KEY=…`, `--env=…`, `x=AISSTREAM_KEY=…`) non copre quello vero. aisstream non ha un
  formato pubblicato: la sua chiave la prende questa regola (`AISSTREAM_KEY=…`, `"APIKey": "…"`). Con lo stesso
  controllo di nome e valore le risorse Android `<string name="…key…">valore</string>` (tipo «segreto in <string>
  Android»; un riferimento `@string/…` o `?attr/…` no). Del valore si guardano al più i primi 256 caratteri (un segreto
  più lungo si prende lo stesso dal suo inizio), e un filtro sul nome (contiene una parola da segreto, dalle stesse
  costanti) evita di scorrere il valore per ogni nome qualunque. Nomi di file mai
  tracciati (confronto in minuscolo): `.env`, `.env.*`, `*.env`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`,
  `*.keystore`, `key.properties`, `*.ppk`, `id_rsa` e simili, `id_*_sk`, `*_deploy`, `credentials.json`,
  `*service*account*.json`, `oci/config`, e per BoatRadar `aisstream-key.txt`, `*.proxelar.json`, `*.har` (ammessi i
  nomi che finiscono con `.example`, `.sample`, `.template`, `.pub` e `debug.keystore`, la chiave di debug di Android,
  uguale per tutti). I file UTF-16 (BOM o NUL alternati, come quelli scritti da PowerShell) si decodificano; gli altri
  file con un NUL nei primi 8 KB sono binari: contenuto saltato e contato, nome controllato. I file non UTF-8 si
  controllano. Un link simbolico tracciato si controlla come percorso (quello che git salva), non il file a cui punta.
  Tempi lineari nel numero di segnalazioni (30.000 token in un file: meno di un secondo) e nella lunghezza delle righe:
  nessun modello scorre senza tetto una riga per ogni punto di partenza (prima 120 s per 80.000 `a=1&` su una riga,
  senza il tetto di 256 caratteri al valore; 2,6 s per 20.000 righe vuote, con `\s` invece di spazi e tabulazioni a
  inizio riga nei modelli di Oracle Cloud; 9,4 s per `eyJ-` × 50.000, con `\b` davanti al JWT, che vale anche dopo un
  `-`: ogni `eyJ-` era una partenza e il corpo scorreva la riga fino in fondo cercando il `.`). I token con un `-` nel
  corpo (JWT, `sk-…`, `AIza…`, `ak1.…`) cominciano solo dove davanti non c'è né una lettera, una cifra, `_` né `-`
  (`INIZIO`, `(?<![A-Za-z0-9_-])`): dopo spazi, `=`, `:`, virgolette o `Bearer ` si prendono, attaccati a un `-`
  davanti (`x-eyJ…`) no. Ora 4 MB in pochi secondi: `a:` × 2.000.000 0,8 s, `eyJ-` × 1.000.000 0,9 s, `KEY:` ×
  1.000.000 (caso peggiore, 256 caratteri per nome) 4,7 s (6 s su una macchina più lenta), 1.000.000 di righe vuote 1 s.
- Limiti noti (nel docstring): si legge il disco, non l'indice di git (in CI coincidono); il contenuto dei file oltre
  5 MB non si controlla (elencati, nome controllato); un file UTF-16 senza BOM con anche un solo carattere fuori da
  Latin-1 nei primi 8 KB (`€`, greco, cirillico) è trattato come binario (contato fra i binari saltati); un segreto senza
  formato si vede solo come assegnazione sulla stessa riga o come `<string>` Android: non `setx NOME valore`, non
  `NOME := valore` di Go o Python, non il nome `key` da solo (`key = …` di un file INI), non un valore che comincia con
  `/` (scartato come percorso), non un valore di meno di 20 caratteri o senza cifre; il `<string>` Android solo con il
  valore sulla stessa riga del tag di apertura; un token con un `-` nel corpo non attaccato a un `-` davanti.
- Uscite: 0 `OK: nessuna chiave in N file controllati (E eccezioni usate, B binari saltati)`; 1 elenco `percorso:riga:
  tipo (inizia con «ghp_…»)`, mai la chiave intera (per le chiavi private solo il tipo), e «Togli la chiave, revocala e
  mettila in un secret»; 2 errore (git che non va, eccezione senza motivo o con meno di 5 campi, opzione sconosciuta,
  argomento che non è un file, file illeggibile: l'avviso lo nomina, e vale più di 1). `--modelli` elenca modelli, nomi
  ed eccezioni; `--versione` la versione.
- Eccezioni in `ECCEZIONI` dello script, solo per valori che non sono segreti: percorso esatto, tipo (o `*`), primi
  caratteri del valore, motivo di almeno 10 caratteri (senza: uscita 2) e progetto. Come inizio un prefisso lungo della
  chiave precisa (16 caratteri o più; con meno, salvo per i nomi di file, un avviso su stderr), non solo quello del tipo
  (non solo `AIza`): l'eccezione vale per quel percorso in
  ogni repo in cui lo script è copiato, e con il solo prefisso del tipo ammetterebbe anche un'altra chiave vera nello
  stesso file. Un'eccezione non usata si segnala
  solo se il suo file esiste. Nella copia canonica oggi non ce n'è nessuna (lo controlla `test/segreti.test.js`): la
  prova aggiunge la sua alla propria copia temporanea.
- Copiandolo in un'altra repo: una chiave vera trovata va revocata prima di toglierla dal file (resta nella storia di
  git); le chiavi finte dei test si costruiscono a pezzi a runtime o, se non si può, si ammettono con un'eccezione nella
  copia canonica col nome del progetto; le chiavi pubbliche per natura (es. la chiave web di Firebase in
  `firebase_options.dart` o `facebook_client_token` nelle risorse Android) si ammettono con un'eccezione e il motivo.
- Prova: `bash scripts/test_controlla_segreti.sh` (Python 3 come `python3`, `python` o `py -3`; variabili `GIT_*`
  dell'ambiente tolte e `GIT_CEILING_DIRECTORIES` sulla cartella temporanea; niente `sed -i`). Chiavi costruite a pezzi
  a runtime: ogni caso che si ferma controlla anche il tipo nell'elenco (un modello rotto non si nasconde dietro un
  altro); le assegnazioni su due righe di compose e workflow, PowerShell `$env:`, `os.environ[…]`, `--env=`,
  `?apikey=`, JSON annidato, UTF-16; segnaposto, SHA, chiavi pubbliche, `git@github.com:…`, `[KEY]: '…'` e binari
  passano; `<string>` Android (segreto sì, `app_name` e `@string/…` no), un valore di 320 caratteri; 30.000 token in un
  file, 100.000 coppie `aN=1&` su una riga, `a:` × 2.000.000 (4 MB), `eyJ-` × 1.000.000 (4 MB) e 1.000.000 di righe
  vuote, ognuno entro 10 s; un JWT dopo `Bearer `, `token=` e fra virgolette, `sk-ant-…` fra virgolette, `?key=AIza…`;
  `PASSWORD_RESET_LINK=https://…` passa (dopo la parola da segreto viene `LINK`); un'eccezione con l'inizio sotto i 16
  caratteri dà un avviso su stderr (non su un nome di file, dove l'inizio è vuoto); in
  repo git temporanee i nomi vietati e ammessi, i binari contati, i link, le eccezioni (con l'inizio della chiave
  precisa: un'altra chiave Google nello stesso file si ferma) e le uscite 2. Girano tutti e due in `.github/workflows/segreti.yml` (ogni push e pull request,
  `contents: read`, checkout con `persist-credentials: false`; controlla i file dell'ultimo commit, non la storia);
  `test/segreti.test.js` lancia lo script sulla repo dentro `npm test` (saltato senza Python 3 o fuori da una repo git).
- Copia canonica: questa repo. Lo script vale per tutti i progetti (un blocco di modelli e nomi per progetto): si cambia
  qui e si ricopia identico nelle altre repo, con `scripts/test_controlla_segreti.sh` e `.github/workflows/segreti.yml`
  (`deploy/README.md`, «Per ogni repository»).

## Diagnosi del flusso aisstream (Proxelar)

[Proxelar](https://github.com/emanuele-em/proxelar) (MIT, v0.7.0) è un proxy locale che mostra
i frame WebSocket fra `server.js` e aisstream: serve a misurare peso e frequenza dei messaggi e a
registrare messaggi veri per i test. Si usa solo in locale, mai sul server in cloud.

1. Installa Proxelar (`brew install proxelar`, `cargo install proxelar` o l'immagine Docker
   `ghcr.io/emanuele-em/proxelar`) e avvialo in modo forward salvando la sessione:
   `mkdir -p diagnosi && proxelar -i terminal --save-session diagnosi/aisstream.proxelar.json`
   (porta 8080; al primo avvio crea la CA in `~/.proxelar/proxelar-ca.pem`).
2. In un altro terminale avvia il server attraverso il proxy:
   `NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:8080 NODE_EXTRA_CA_CERTS=~/.proxelar/proxelar-ca.pem node server.js`
   (Windows PowerShell: imposta le stesse variabili con `$env:NOME="valore"` e toglile con
   `Remove-Item Env:NOME` quando hai finito). Senza `NODE_USE_ENV_PROXY=1` il server ignora il
   proxy e si collega diretto. Provato con Node 22.23; con versioni di Node che non conoscono
   `NODE_USE_ENV_PROXY` il server va diretto e Proxelar non mostra connessioni.
3. Lascia arrivare i dati per 2-5 minuti, poi `Ctrl+C` prima sul server e poi su Proxelar
   (che alla chiusura scrive la sessione).
4. Estrai misure e fixture: `node tools/estrai-fixture.js diagnosi/aisstream.proxelar.json --out test/fixtures/aisstream-<zona>.json`.
   Stampa messaggi al secondo, KB/s, peso medio, tipi e posizioni anomale; la fixture contiene
   fino a 100 messaggi (`--max`), prima le posizioni anomale e poi un po' di ogni tipo, senza
   chiave. Non sovrascrive una fixture esistente se non aggiungi `--sovrascrivi`.
5. `npm test`: `test/fixtures.test.js` rimanda al server ogni `test/fixtures/aisstream-*.json`.

Attenzione:

- La sessione `.proxelar.json` **non è redatta** e contiene la chiave: resta in `diagnosi/`
  (ignorata da git) e va cancellata dopo l'estrazione. Committa solo la fixture. Anche
  l'interfaccia di Proxelar mostra a schermo il messaggio di sottoscrizione con la chiave: non
  registrare né condividere lo schermo durante la diagnosi.
- Proxelar toglie l'offerta `permessage-deflate` verso aisstream: via proxy la connessione è
  sempre non compressa, quindi le misure sono sul peso non compresso e la compressione reale non
  si vede da lì. La dice il log di `server.js` collegato diretto:
  `aisstream.io: connesso (compressione: sì|no)` e poi `sottoscrizione confermata (compressione: sì|no)`,
  e la riporta `compression` in `/api/status` (`negotiated`: accettata all'apertura; `confirmed`:
  `CompressionEnabled` della conferma di aisstream, `null` finché non arriva). Via Proxelar risulta
  sempre `negotiated: false` e la pagina mostra l'avviso di connessione non compressa. Poiché aisstream limita la banda delle
  connessioni non compresse, tieni brevi le registrazioni: se il conteggio al secondo è molto
  più basso di quello del server collegato diretto, aisstream sta scartando messaggi.
- Una sola connessione per chiave: ferma ogni altro `server.js` con la stessa chiave (anche quello in cloud)
  durante la registrazione, oppure usa una chiave separata.

## Verifica nel browser (agent-browser)

Per le verifiche nel browser usa [agent-browser](https://github.com/vercel-labs/agent-browser)
(Apache-2.0, v0.44.0): prima del primo uso esegui `agent-browser skills get core` e seguilo.
Funziona anche nelle sessioni cloud e in GitHub Actions.

- Installazione: `npm install -g agent-browser@0.44.0 && agent-browser install`
  (su Linux `--with-deps`). Se c'è già un Chrome, `AGENT_BROWSER_EXECUTABLE_PATH=/percorso/chrome`.
- Verifica completa: `bash tools/smoke-browser.sh` (su Windows da Git Bash o WSL). Avvia
  `server.js` con la fixture di esempio (`tools/smoke-server.js`, senza chiave), apre la pagina
  a 1280×800 e 390×844, controlla navi in mappa, apertura della scheda con un clic vero del mouse,
  chiusura con un clic vero sulla × (almeno 44×44 px, non coperta dall'header) e con Esc, la scelta fra le due navi
  sovrapposte GEMELLA della fixture a Genova (popup «2 navi qui» con righe da almeno 44 px, Esc, clic sulla seconda riga
  → scheda di 247555002; con la scheda aperta 30 navi finte nello stesso punto: 15 righe e «e altre 15», tutte
  raggiungibili; punto 10), un clic vero su «Cargo» nella legenda che toglie LAGUNA PRIMA (247123450) e salva il filtro, che
  resta ricaricando, e un secondo clic che la riporta (riga ≥ 44 px a 390; punto 9), la ricerca «GEMELLA» scritta con tasti veri (2 righe con «2 navi con questo nome», freccia
  giù + Invio apre la scheda, Esc la chiude; punto 12), a zoom 14 che LAGUNA PRIMA avanzi senza mai tornare indietro e,
  spento `#smooth` con un clic vero sulla sua riga (≥ 44 px a 390), resti sull'ultimo fix (punti 13, 63, 42), il pannello con l'elenco (punto 71: a 390 chiuso con il numero e
  l'attribuzione visibile, trascinamenti veri chiuso → metà → aperto → chiuso senza long task, lanci veloci veri, tocco, clic
  su una riga → scheda a metà con la nave fra header e scheda, Esc; a 1280 «Elenco» non coperto dall'header, riga di una nave
  sotto l'elenco → scheda e nave spostata a sinistra della scheda, Esc), il link `?mmsi=247123450&segui=1#45.4312,12.3355,14`
  (punti 25 e 24: scheda a zoom 14 con «Segui» acceso, «Segui» e «Condividi» ≥ 44 px e la × libera; mappa spostata da
  script → nave di nuovo nella zona centrale entro 4 s con «Segui» acceso; a zoom 17 la nave che scorre fa spostare la
  mappa a «Segui» e partono tante richieste `/locations?bbox` quante ne vuole la vista chiesta (0 se la copre ancora, 1 se
  no; `follow_requests_check`); trascinamento vero → «Segui» spento e
  `location.hash` cambiato; indirizzo che segue la mappa, stessa vista ricaricando, clic vero su «Condividi» → «Link
  copiato» o il link da copiare) e assenza
  di errori JavaScript; poi, con l'orologio della pagina e `serverTime` 40 min avanti, che le navi in moto spariscano e
  quella ormeggiata resti tratteggiata con il pallino rosso in scheda (punto 8); infine, con `window.BOATRADAR_APIS`
  di prova (primo server morto su 127.0.0.1:9, secondo il server di prova; `SMOKE_APIS` per cambiarli), che la pagina
  passi al secondo dopo due tentativi al primo, con «server di riserva (Render)» nella riga di stato, e che con il
  primo buono non chieda nulla al secondo; e che dal secondo, con il primo tornato e l'orologio 5 min avanti, la
  pagina provi il primo con la stessa vista e ci torni (punto 86); dopo il link, rete tolta con CDP (`set offline on`) →
  giro subito (`tick()`) → avviso «Sei offline: mostro i dati delle HH:MM.» con la × della scheda libera e «Riprova» ≥ 44
  px su telefono (clic vero, focus sul pulsante), rete tornata → giro nuovo e avviso tolto senza ricaricare (punto 75);
  nel passo 2 bis `/api/vessel` tenuto in sospeso (fetch della pagina avvolta) finché la verifica non lo rilascia
  (`window.__rilascia()`) → barre grigie in Dimensioni, IMO, Nominativo e Prossimo porto e `aria-busy`, poi i dati
  (punto 76); dopo la ricerca «GEMELLA» il focus dato da script al campo vuoto non apre niente, un clic vero mostra le
  ricerche recenti e le navi aperte (righe ≥ 44 px a 390), freccia giù + Invio rifà la ricerca, «Cancella recenti» →
  avviso con «Annulla» (≥ 44 px a 390) e un clic vero su «Annulla» li riporta (punto 72). Esce con 1 al primo
  problema; screenshot in `diagnosi/smoke/`.
- Storico (lotto A, media-3, punti 20, 65, 45): aprendo LAGUNA PRIMA una sola richiesta `/api/track` e nessuna nei 2 giri
  dopo (`trail_check`, `window.fetch` avvolto); poi la sezione «storico», con un server tutto suo (`tools/smoke-server.js
  --storico --openwaters`, porta + 2), a 1280 e 390: scia di LAGUNA PRIMA con almeno 3 punti, pane `trail` sotto le navi e riga «Scia»
  (screenshot `<dim>-scia.png`; con `--openwaters` LAGUNA PRIMA riceve un 404 e non cambia); Piano 88.4: scheda di VELA BLU
  (247987650, scia locale corta) → `trail.ext.rows > 0`, almeno 6 punti, «Open Waters AIS» nella riga «Scia» e «Open Waters»
  nell'attribuzione della mappa con `trailOwCredit` vero (QA 5: il finto `/v1/vessels` lo cita già come fonte), riga «Scia»
  scorsa in vista nella scheda (screenshot `<dim>-scia-ow.png`, con tutta la scia nell'area libera; QA 1: mappa riportata
  su Genova prima di aspettare VELA BLU); clic vero sulla riga «Navi sparite» (≥ 44 px a 390) → SPARITA come pallino con opacità 0,4;
  clic vero sul pallino → scheda con «Perché non si vede» (screenshot `<dim>-sparite.png`); nessun errore JavaScript.
- Oltre le navi (lotto A, media-4, punti 17, 19): sezione «oltre» con un server tutto suo (`tools/smoke-server.js --oltre`,
  porta + 3: i messaggi di `test/fixtures/aisstream-oltre.json` ogni 5 s), a 1280 e 390: con gli strati spenti nessuna
  `/api/objects` né `/api/coverage` in 2 giri (`window.fetch` avvolto); a Venezia avviso 'alarm' sotto l'header con
  [Mostra] (≥ 44 px a 390, non coperto), clic vero → zoom ≥ 12 e popup con «ATTIVO» e «1530», pane `alarm` sopra
  l'overlayPane, Esc lo chiude e il focus torna (screenshot `<dim>-oltre-allarme.png`); clic vero su «Boe e fari» (riga
  ≥ 44 px a 390) a zoom 13 → una `/api/objects` e BOA PROVA disegnata, clic vero sul rombo → popup «BOA PROVA» con «Boa
  laterale di sinistra» (screenshot `<dim>-oltre.png`); clic vero su «Copertura» (riga ≥ 44 px a 390) a Genova → una
  `/api/coverage`, celle nel pane `coverage` sopra le tile e il quadrato della stazione base (screenshot
  `<dim>-copertura.png`); nessun errore JavaScript; `localStorage` pulito.
- Diretta e salute (gruppo 5, lotto A, punti 54, 34; `stream_check` e `health_check`, solo server locale, a 1280 e 390,
  dopo l'avviso offline): diretta aperta su `/api/stream` dopo un giro, un evento delta che sposta LAGUNA PRIMA entro 25 s
  (`STREAM_PUSH_MS` 2000 di `tools/smoke-server.js`), 2 giri senza `/locations?bbox` (`window.fetch` avvolto) e « · in
  diretta»; `/api/stream` bloccato (`network route --abort`) e la connessione chiusa come un errore → il giro dopo chiede
  `/locations?…&since=`; clic vero su «Stato del server» (≥ 44 px a 390) → una `/api/status`, grafico `role="img"` e
  «messaggi al minuto» (screenshot `<dim>-salute.png`), chiuso → nessuna `/api/status` in 2 giri. La sezione «traffico»
  misura il polling: il suo init script toglie `EventSource`.
- Clic veri su legenda, pannello in basso e scheda: `click_el` di `tools/smoke-browser.sh`. Prima `settle_el`
  (letto nella pagina, non con tempi fissi): pannello senza trascinamento, transizione o `sheet.hold` (su telefono
  `--sheet-h`, e con lei la legenda, cambia solo a fine discesa), nessuna animazione sull'elemento o sui suoi antenati e
  riquadro uguale per almeno 300 ms; dopo il clic controlla dove è arrivato il `pointerdown` e, se non sull'elemento,
  fallisce dicendo cosa c'era sotto il punto (in CI a 390 px un clic su «Solo le mie navi» era caduto su «Ferme», che
  prende il suo posto a fine discesa del pannello). Niente secondi clic di ripiego.
- Fonti (gruppo 6, lotto A; `sources_check` e `sources_health_check`, solo server locale, a 1280 e 390, dopo
  `health_check`): attribuzione della mappa con «© OpenStreetMap» e «AIS: aisstream.io, Fintraffic / digitraffic.fi (CC BY
  4.0)» dalle fonti attive del server (smoke-server: solo aisstream; nessun «Open Waters»), al più 2 righe a 390 px; riga
  «Fonti» della legenda con i due link `rel="noopener"` (screenshot `<dim>-fonti.png`); «Stato del server» con la riga
  «aisstream: attiva · N msg/min · ultimo dato …» nell'inquadratura (screenshot `<dim>-salute-fonti.png`).
- Baltico dal server (gruppo 6, lotto B; sezione «baltico», solo server locale, a 1280 e 390, in fondo): server tutto suo
  (`tools/smoke-server.js --digitraffic`, porta + 1, broker MQTT finto con BALTICA 230000777 ogni 5 s); con un init script che
  avvolge `fetch` e Resource Timing nessuna richiesta a meri.digitraffic.fi dall'apertura dopo 3 giri e `balticMetaTick()`
  (le richieste sono comunque annullate con `network route --abort`), BALTICA con «Digitraffic (Fintraffic, Baltico)» in
  scheda e `/api/track` chiesta al server, attribuzione con Fintraffic (screenshot `<dim>-baltico.png`).
- Pagina già pubblicata: `SMOKE_URL=https://... bash tools/smoke-browser.sh` (usa le navi vere).
- Le mie navi e avvisi (lotto B di media-3, punti 26, 28, 48): `favs_check` (solo server locale, 1280 e 390) dopo il
  pannello: clic vero su «☆ Tra le mie navi» nella scheda di LAGUNA PRIMA (≥ 44 px a 390) → salvata; «Prova» con tasti veri
  ed emoji ⛵ con un clic vero → titolo «⛵ Prova» e `options.badge`; riaperta, «Nome e simbolo» chiuso e il prossimo porto in
  vista senza scorrere (screenshot `<dim>-preferita-scheda.png`); «Le mie navi» con una riga (≥ 44 px) che riapre la
  scheda; «Solo le mie navi» → solo lei in mappa e nessuna `/locations?bbox` in 2 giri; «🔔 Avvisi» → «va oltre» 5 kn e
  «Salva» con clic veri (dialog modale: la × della scheda non si raggiunge) → al giro dopo «⛵ Prova va oltre 5 kn (11,2
  kn)» e «Oggi» nello storico; Esc chiude il dialog e non la scheda; alla fine `localStorage` pulito (screenshot
  `<dim>-preferite.png`, `<dim>-avvisi.png`).
- Zone (lotto B di media-4, punto 47): `zones_check` (solo server locale, 1280 e 390) dopo `favs_check`: scheda «Zone»
  e «Nuova zona» con clic veri (barra con pulsanti ≥ 44 px a 390, mirino visibile, focus su «Poligono»); punti fra 200 e
  600 m davanti a LAGUNA PRIMA (in moto verso est) messi sotto il mirino spostando la mappa da script e con clic veri su
  «Aggiungi punto al centro» (a meno di 5 m dal punto voluto), a 1280 il quarto con un clic vero sulla mappa (nessuna scheda
  aperta); nome «Laguna» con tasti veri e «Salva» → riga e poligono nel pane `zones` (320, sotto le navi; screenshot
  `<dim>-zone.png`); ☆ e «🔔 Avvisi» → «entra» in «Laguna» con clic veri (la nave ancora fuori) → entro 90 s «LAGUNA PRIMA è
  entrata in «Laguna»» e «Oggi» nello storico; «Nuova zona» ed Esc → nessuna zona in più e focus su «Nuova zona»; «Elimina»
  → zona e regola tolte; a 1280 anche a 1024 px con l'elenco aperto: clic vero su «Salva» della barra (non coperto
  dall'elenco, screenshot `desktop-zone-1024.png`); alla fine `localStorage` pulito.
- Mappa e uso (gruppo 5, lotto B, punti 81, 59, 39, 79, 80, 78; solo server locale, 1280 e 390, dopo `zones_check`):
  `undo_check` (☆ → «Salvata in Le mie navi.» [Apri]; ★ → «Tolta da Le mie navi.», clic vero su «Annulla» ≥ 44 px a 390 →
  di nuovo salvata), `units_check` (clic veri su «Unità di misura», ≥ 44 px a 390, «km/h» e «gradi e primi» → scheda con
  «20,7 km/h» e «45° 25,…′ N»,
  screenshot `<dim>-unita.png`), `views_check` (scheda «Viste», «Laguna» con tasti veri, «Salva questa vista», mappa altrove
  da script, «Vai» → la vista salvata, `<dim>-viste.png`), `saver_check` (clic vero su «Risparmio dati», mappa spostata e
  2 `periodicTick()` senza nessuna `/locations?bbox`, «Aggiorna quest'area» ≥ 44 px a 390, clic vero → una,
  `<dim>-risparmio.png`), `keys_check` (Maiusc+Tab vero dal pulsante «Ingrandisci» → focus sulla mappa col mirino; freccia
  destra → `#map-live` «… a est · N navi in vista»; «+» → «Zoom 13 di 18 …»; LAGUNA PRIMA sotto il mirino, Invio → scheda
  col focus su `#panel-head`; Esc → focus sulla mappa), `stack_check` (30 navi finte nello stesso punto → pila da 30,
  `<dim>-pila.png`; clic vero sulla pastiglia → «30 navi qui» con 15 righe col simbolo, `<dim>-pila-popup.png`; una nave
  della pila scelta → pastiglia «29» ad almeno `STACK.clearPx` dalla selezionata, `<dim>-pila-scelta.png`);
  `localStorage` pulito. La vibrazione non si prova nel browser di prova. Il clic su una riga dell'elenco apre la scheda
  col focus su `#panel-head` (prima sulla ×).
- Leaflet (punto 85): in ogni sessione del browser le richieste a `https://unpkg.com/**` sono bloccate
  (`agent-browser network route … --abort`, `block_unpkg`) e la verifica controlla `L.version === '1.9.4'`, il CSS
  applicato (`.leaflet-pane` con `position: absolute`) e nessuna richiesta a unpkg.com: la pagina usa solo
  `vendor/leaflet/` (anche `tools/misura-pagina.sh`). Senza tile (rete limitata) la mappa resta scura: è normale.
- Filtri rapidi (lotto C media-3, punti 73, 74; `ribbon_check`, solo server locale, a 1280 e 390): nastro nell'header
  sotto la riga di stato, header largo uguale (± 1 px) col nastro nascosto a 1280; a 390 pillole ≥ 44 px e nastro più
  largo dello schermo, scorso con la rotella vera di agent-browser (`mouse wheel 0 150` orizzontale, `mouse wheel 150`
  verticale → `scrollLeft > 0`; agent-browser 0.44.0 ha lo swipe touch solo con `-p ios`); frecce vere; clic veri su
  «Cargo» (solo cargo, KIELER no, `tipi=cargo` nell'indirizzo), «Tutte», «Ferme» (solo navi ferme); `?tipi=pleasure` →
  solo KIELER; × della scheda libera. Pannello (punto 74): clic vero su «Filtri» → `<dialog>` modale (`:modal`, 380 px a
  destra o a tutta larghezza a 390, piè visibile, pulsanti ≥ 44 px a 390) con «Mostra N navi» = navi in mappa nella
  vista, clic vero su «Ferme» nella bozza → il numero delle ferme, «Cancella tutto» → N, Esc chiude senza applicare,
  «Mostra» → nella vista le navi annunciate, clic vero su «Ferme ×» lo toglie. Con 6 criteri attivi: chip su una riga, a
  390 header entro il 36 % dell'altezza, «Filtri · 6» visibile senza scorrere il nastro (anche a 1280 con la scheda
  aperta), risultati della ricerca «GEMELLA» al più 8 px sotto il campo. Senza preferite un clic vero su «★ Le mie navi» →
  nessuna nave e nessuna `/locations?bbox` al giro dopo, `fav` mai nell'indirizzo, pannello «Nessuna nave con questi
  filtri» con «Solo le mie navi» spuntata, un clic vero su «Solo le mie navi ×» lo toglie. Screenshot `<dim>-nastro.png`,
  `<dim>-filtri-pannello.png`, `<dim>-nastro-criteri.png`.
- Etichette (lotto C, media-4, punti 30, 60, 77; `labels_check`, solo server locale, a 1280 e 390, dopo i simboli):
  accese di default; a Venezia zoom 14 LAGUNA PRIMA con il nome (screenshot `<dim>-etichette-z14.png` con l'animazione
  accesa: nessuna scia); a Genova zoom 14 le due GEMELLA a 10 m → una sola etichetta; 30 navi finte con un nome nello
  stesso punto → nessuna coppia di etichette disegnate sovrapposta (rettangoli in px da `options.label`, screenshot
  `<dim>-etichette-affollate.png`); clic vero sulla seconda GEMELLA nel popup → scheda e la sua etichetta (sempre
  visibile, screenshot `<dim>-etichette-scelta.png`); a zoom 12 nessuna facoltativa; clic vero sulla riga «Nomi delle
  navi» (≥ 44 px a 390) → nessuna etichetta e scelta salvata, un secondo clic le riaccende; `localStorage` pulito.
- Porto di destinazione (Piano 37 e 69; `port_check`, solo server locale, a 1280 e 390, dopo `seamarks_check`): scheda di
  GEMELLA (destinazione GENOVA, ferma) → «Porto» con «Genova, Italia (ITGOA)» e «Porti: UN/LOCODE (UNECE)» (`rel="noopener"`,
  colore della riga e non il blu dei link), «… in linea d'aria», «Nave ferma: tempo non stimato.»; LAGUNA PRIMA con la
  destinazione «US NYC» (`meta.set` avvolto durante il controllo: `include=` riscrive i dati di viaggio della selezionata a
  ogni giro) e la vista sull'Atlantico a zoom 3 → linea nel canvas del pane `route`, almeno 10 segni, date `.route-day`
  leggibili, nota «Sulla mappa…», × libera (screenshot `<dim>-porto.png`); clic veri sulla riga «Linea verso il porto…»
  (≥ 44 px a 390) → spenta (`localStorage` '0', nessuna data) e riaccesa; nessuna richiesta nuova a `porti.json` nel
  controllo (`window.fetch` avvolto); destinazione, `localStorage` e scheda rimessi com'erano.
- Intorno della nave e segnali nautici (gruppo 5, lotto C, punti 57, 52, 50, 51, 53; `around_check` e `seamarks_check`,
  solo server locale, a 1280 e 390, dopo `trail_check`): in ogni sessione `block_external` (chiamata da `block_unpkg`)
  risponde a `api.open-meteo.com/**` e `marine-api.open-meteo.com/**` con dati finti (`network route … --body …
  --allow-origin`) e annulla `tiles.openseamap.org/**`: nessuna richiesta vera ai servizi esterni. Scheda di VELA BLU (a
  Genova, con le due GEMELLA vicine; LAGUNA PRIMA non ha vicine nella fixture) → «Dove si trova», «Ora a bordo … fuso
  nautico», vento e onde finti con «Open-Meteo.com (CC BY 4.0)» e `rel="noopener"`, «Navi vicine» con il lato; 2
  richieste a Open-Meteo, 0 riaprendo la stessa nave (`window.fetch` avvolto); × libera a scheda in cima e «Intorno»
  visibile scorrendo (screenshot `<dim>-intorno.png`); clic vero su una vicina (≥ 44 px a 390) → la sua scheda; i recenti
  tornano com'erano e il focus è sul titolo della vicina. Clic vero sulla riga «Segnali nautici» (≥ 44 px a 390): a Genova zoom 8 nessuna `img` in `.seamarks`
  e la nota, zoom 10 tile `tiles.openseamap.org/seamark/10/…`, `filter: none`, zIndex 2, «OpenSeaMap» nell'attribuzione
  (screenshot `<dim>-segnali.png`); secondo clic → strato tolto; `localStorage` pulito.
- In CI il workflow `Browser` la esegue quando cambiano pagina, server, fixture o la verifica.

## Prestazioni (flameox)

Prima di ottimizzare `server.js` misura con `tools/carico.js` (stesse navi a ogni misura) e, per
sapere dove vanno CPU e memoria, con [flameox](https://github.com/morluto/flameox) (MIT, v0.2.9).
Comandi, interpretazione e tabella dei risultati in `docs/prestazioni.md`: aggiungi una riga con
`--registra` prima e dopo ogni modifica che tocca `/api/locations` o lo stato in memoria.

## App di riferimento (REA)

Per studiare le app di tracciamento navi del Piano dall'APK usa
[REA](https://github.com/morluto/rea) (MIT, v6.10.1) con `bash tools/analizza-apk.sh`.
Procedura, strumenti e app da analizzare in `docs/app-analizzate/README.md`. Gli APK restano
fuori dalla repo (`diagnosi/apk/`); si committa solo la scheda `docs/app-analizzate/<pacchetto>.md`.
Dalla chat: server MCP `rea` in `.mcp.json` e skill `rea` (Claude installa JADX e Apktool da solo).
