# Backend sulla VM Oracle Cloud (Always Free)

La parte statica del progetto è su **GitHub Pages**; il server gira su una VM Oracle Cloud
*Always Free*, condivisa con gli altri progetti (BoatRadar, DressIt, QuantTradingSystem). Costo: **0 €/mese** entro i limiti Always Free (Ampere A1: 2 OCPU e
12 GB di RAM in totale, 200 GB di disco, 10 TB/mese di traffico in uscita).

## Una volta sola: crea la VM

1. Registrati su <https://www.oracle.com/cloud/free/> (serve una carta per la verifica;
   finché resti nei limiti Always Free non viene addebitato nulla). Scegli una *home region*
   vicina, per esempio Frankfurt o Milan: non si può cambiare dopo.
2. **Compute → Instances → Create instance**
   - Image: **Ubuntu 24.04** · Shape: **VM.Standard.A1.Flex**, 2 OCPU e 12 GB.
   - Rete: lascia la VCN proposta con IP pubblico.
   - SSH keys: *Generate a key pair* e scarica la **chiave privata**.
   Se compare *Out of capacity*, riprova più tardi o scegli un altro *availability domain*.
3. **Networking → Virtual cloud networks → (la tua VCN) → Security → Security List di default →
   Add Ingress Rules**: sorgente `0.0.0.0/0`, TCP, porte di destinazione `80,443`.
   (Il firewall interno della VM lo apre da solo `bootstrap.sh` del cancello, repo GateVM.)
4. Annota l'**IP pubblico** della VM.

Docker, firewall e Caddy (HTTPS automatico con Let's Encrypt) li installa il primo deploy.

## Cancello delle chiavi di deploy (dal 02/12/2026)

Ogni progetto pubblica sulla VM con una chiave SSH sua (secret `VM_SSH_KEY` della sua repo), e la chiave può pubblicare
**solo quel progetto**: in `~/.ssh/authorized_keys` ha davanti `restrict,command="/usr/local/sbin/deploy-gate <progetto>"`,
quindi non apre una shell, non inoltra porte e risponde solo a `check` e `deploy`. Il cancello è in comune a tutti i
progetti e sta nella sua repo, [lorenzomp7/GateVM](https://github.com/lorenzomp7/GateVM) (fino al 02/12/2026 era in
`vm/` di questa repo): lì cosa controlla, cosa c'è sulla VM, come si installa o aggiorna (con la chiave personale) e
come si aggiunge un progetto. L'indirizzo HTTPS di BoatRadar e il resto di Caddy (anche `stream_close_delay` per la
diretta, punto 54) sono in `progetti/boatradar.conf` di GateVM. Se cambia `deploy/compose.yml`, in GateVM va
ricopiato in `test/fixtures/boatradar/deploy/compose.yml`.

## Per ogni repository

In **Settings → Secrets and variables → Actions**:

| Tipo | Nome | Valore |
|---|---|---|
| Secret | `VM_HOST` | IP pubblico della VM, es. `130.61.10.20` (con un nome al posto dell'IP serve anche `API_HOST`: sslip.io funziona solo con un IP). **Secret e non variabile, e mai scritto nei file della repo** (pubblica): GitHub lo nasconde nei log, e i workflow nascondono anche la forma con i trattini del nome sslip.io (`::add-mask::`). Lo usano *Deploy backend*, *GitHub Pages*, *Sentinella VM* e *Staffetta aisstream su Render*, che senza si fermano con un errore. Impostalo solo quando la VM esiste e risponde (vedi «Due backend») |
| Variable | `VM_USER` | facoltativa, di base `ubuntu` |
| Secret | `VM_SSH_KEY` | chiave privata di deploy **solo di questo progetto**, autorizzata sulla VM con `deploy-gate-add-key` (sezione qui sopra) |
| Variable | `API_HOST` | facoltativa: tuo dominio per il server, es. `api.miosito.it` |

Gli altri secret dipendono dal progetto (vedi il README principale).

In **Settings → Code security** (Advanced Security) tieni attivi **Secret scanning** e **Push protection** (su BoatRadar
verificati il 10/12/2026): GitHub rifiuta un push con una chiave di un tipo che conosce. Per i tipi che GitHub non
conosce (token Open Waters, client_id BarentsWatch, configurazione di Oracle Cloud, chiave aisstream…) copia identici da
BoatRadar, la copia canonica, i tre file del controllo delle chiavi: `scripts/controlla_segreti.py`,
`scripts/test_controlla_segreti.sh` e `.github/workflows/segreti.yml` (AGENTS.md, «Chiavi nei file (Piano 97)»). I
modelli di un progetto nuovo si aggiungono qui in BoatRadar, nel suo blocco dello script, e poi si ricopia lo script in
tutte le repo. Prima di copiarlo in una repo lancialo lì (`python3 -I scripts/controlla_segreti.py`) e per ogni
segnalazione:

- **chiave vera**: revocala prima di toglierla dal file (resta nella storia di git: il workflow controlla solo i file
  dell'ultimo commit), poi mettila in un secret;
- **chiave finta di un test** (es. i test di un sanificatore di chiavi): costruiscila a pezzi a runtime come
  `scripts/test_controlla_segreti.sh`; se non si può, un'eccezione in `ECCEZIONI` della copia canonica, qui in
  BoatRadar, con il percorso, il motivo e il nome del progetto, e poi si ricopia lo script ovunque;
- **chiave pubblica per natura** (es. la chiave web di Firebase in `firebase_options.dart`, o il client token di
  Facebook in `<string name="facebook_client_token">` delle risorse Android: tutte e due finiscono comunque nell'app):
  un'eccezione con il motivo, come sopra.

In un'eccezione l'«inizio» del valore sia un prefisso lungo della chiave precisa (16 caratteri o più), non solo quello del
tipo (non solo `AIza`): l'eccezione vale per quel percorso in ogni repo in cui lo script è copiato, e con il solo
prefisso del tipo lascerebbe passare anche un'altra chiave vera finita nello stesso file.

Lo script legge i file sul disco, non l'indice di git, e non controlla il contenuto dei file oltre 5 MB (li elenca):
limiti e uscite in AGENTS.md, «Chiavi nei file (Piano 97)».

Poi in **Settings → Pages → Build and deployment → Source** scegli **GitHub Actions**
(se il progetto ha una parte su Pages) e lancia una volta da **Actions** i workflow
*Deploy backend* e *GitHub Pages* (*Run workflow*). Il primissimo deploy installa Docker sulla VM:
fallo per un progetto alla volta, poi gli altri. Dai push successivi su `main` si
aggiornano da soli.

## Variabili del server (facoltative)

Oltre a `AISSTREAM_KEY` e `CORS_ORIGIN` (già in `deploy/compose.yml`), `server.js` legge queste
variabili per la conservazione delle posizioni e per la cache di `/api/locations`. I default vanno bene per la VM; per cambiarne una
aggiungila sotto `environment:` in `deploy/compose.yml`. Un valore non valido (non numerico o
negativo) vale come il default. Lo stato della cache è in `locationsCache` di `/api/status`
(`hits`, `misses`, `compressions`, `size`, `filtered` = voci con filtro del punto 9, `bytes`).

| Variabile | Default | Significato |
|---|---|---|
| `STALE_MOVING_MS` | `1800000` (30 min) | per quanto si tiene la posizione di una nave in moto (anche i candidati di `position-check.js`) |
| `STALE_STILL_MS` | `21600000` (6 h) | per quanto si tiene la posizione di una nave ferma, all'ancora o ormeggiata (mai meno di `STALE_MOVING_MS`); i due limiti in uso (quelli effettivi, già con questo minimo) sono `limits` di `/api/status` e la pagina li usa per le navi del server. `0` vale come il default |
| `POSITIONS_CLEANUP_MS` | `60000` | ogni quanti ms si tolgono dalla memoria le posizioni scadute (le risposte le escludono già prima) |
| `LOCATIONS_CACHE_MS` | `3000` | ms per cui una risposta si riusa anche se nel frattempo i dati sono cambiati |
| `LOCATIONS_CACHE_STABLE_MS` | `60000` | ms per cui una risposta si riusa se i dati non sono cambiati |
| `LOCATIONS_CACHE_SIZE` | `50` | viste tenute al massimo; `0` = cache spenta |
| `LOCATIONS_CACHE_BYTES` | `33554432` (32 MB) | byte al massimo (JSON più gzip); oltre esce la voce più vecchia |
| `LOCATIONS_CACHE_FILTERED` | `20` | quante delle `LOCATIONS_CACHE_SIZE` voci possono avere un filtro (`types`, `status`, `minSog`, `maxSog`, `seen`, `moving`; mai più di `LOCATIONS_CACHE_SIZE`, decimali arrotondati per difetto); `0` = le richieste filtrate non entrano in cache. Una voce filtrata oltre questa quota, o oltre i tetti di voci e byte, espelle la filtrata più vecchia: il traffico filtrato non espelle mai le viste senza filtro. Una voce senza filtro oltre i tetti espelle invece la più vecchia in assoluto |
| `LOCATIONS_CACHE_CLEANUP_MS` | `60000` | ogni quanti ms si tolgono le voci che non si possono più riusare |
| `DELTA_MAX_MS` | `600000` (10 min) | età massima di un `since=` di `/api/locations?fmt=2` (aggiornamenti incrementali, lotto C): più vecchio, la risposta completa; per lo stesso tempo si ricordano le posizioni tolte dalla pulizia e le ancore lasciate dalle navi che si spostano (`removed` dei delta; voci in `delta.logEntries` di `/api/status`). `0` vale come il default |
| `SNAPSHOT_FILE` | nessuno (in `compose.yml`: `/data/vessels.json.gz`) | file dei dati statici delle navi conservati fra un riavvio e l'altro (punto 22, sezione «Dati statici dopo un riavvio»); senza, il server parte vuoto |
| `SNAPSHOT_INTERVAL_MS` | `600000` (10 min) | ogni quanti ms si salvano i dati statici (solo con `SNAPSHOT_FILE`) |
| `SNAPSHOT_EXIT_MS` | `8000` | a SIGTERM/SIGINT, tempo massimo dell'ultimo salvataggio prima di uscire comunque (sotto il `stop_grace_period` di 20 s di `compose.yml`) |
| `SNAPSHOT_RESTORE_MS` | `5000` | tempo massimo del ripristino all'avvio prima di collegarsi comunque ad aisstream (il ripristino continua; i salvataggi aspettano la sua fine) |
| `TRACK_MAX_SLOTS` | `2000000` (32 MB; Render `600000`) | storico (lotto A, punto 20): slot da 16 byte *allocati* per le scie (capacità più il report precedente di ogni nave, non i fix usati); oltre escono intere le navi aggiornate meno di recente (`track.evicted` di `/api/status`) |
| `TRACK_MAX_SHIPS` | `60000` (Render `20000`) | navi con una scia al massimo, stesso criterio |
| `TRACK_MAX_AGE_MS` | `43200000` (12 h) | per quanto si tiene un fix della scia |
| `TRACK_MAX_FIXES` | `60` (Render `32`, al massimo 60) | fix tenuti per nave (il buffer cresce 4 → 8 → 16 → 32 → 60 e si ferma qui); pieno, ogni fix nuovo sostituisce il più vecchio della stessa nave |
| `TRACK_MIN_GAP_MS`, `TRACK_MOVING_MS` | `30000`, `600000` | campionamento della scia (mai due fix a meno di 30 s, in moto uno almeno ogni 10 min): da cambiare solo per test, smoke e misure (`0` = ogni report in moto è un fix) |
| `GHOST_MS` | `172800000` (48 h) | punto 45: per quanto resta una nave sparita (posizione scaduta) dopo la sua ultima posizione |
| `GHOSTS_MAX` | `100000` (circa 20 MB; Render `30000`) | navi sparite al massimo; oltre esce la scaduta per prima (`ghosts.evicted` di `/api/status`) |
| `GHOSTS_CACHE_MS` | `30000` | ms per cui una risposta di `/api/ghosts` si riusa (per bbox arrotondato e `limit`, al massimo 20 voci); `0` = cache spenta |
| `AISSTREAM_EXTRA_TYPES` | assente = `AidsToNavigationReport,BaseStationReport,StandardSearchAndRescueAircraftReport,SafetyBroadcastMessage` | lotto A media-4, punto 17: tipi di messaggio in più della sottoscrizione (sezione «Oltre le navi: memoria e traffico»), separati da virgola, solo fra questi quattro (gli altri nomi si ignorano); vuoto = nessuno, come prima. Serve a togliere un tipo che pesa troppo senza un deploy di codice |
| `OBJECTS_MAX_ATON` | `30000` (Render `10000`) | boe e fari tenuti al massimo; oltre escono i meno recenti (`objects.evicted` di `/api/status`) |
| `OBJECTS_MAX_BASE` | `10000` (Render `3000`) | stazioni base a terra al massimo |
| `OBJECTS_MAX_AIR`, `OBJECTS_MAX_BEACON` | `1000`, `2000` | aerei SAR e radiofari di emergenza al massimo |
| `OBJECTS_CACHE_MS` | `30000` | ms per cui una risposta di `/api/objects` si riusa (per bbox arrotondato, tipi e `limit`, al massimo 20 voci); `0` = cache spenta |
| `COVERAGE_MAX_CELLS` | `200000` (~18 MB; Render `60000`) | punto 19: celle da 0,25° della copertura al massimo; oltre, le celle nuove si scartano (`coverage.dropped` di `/api/status`) finché la pulizia non libera quelle senza messaggi da 24 h; `0` = copertura spenta (niente `cov` nella vista, `/api/coverage` 404) |
| `COVERAGE_CACHE_MS` | `60000` | ms per cui una risposta di `/api/coverage` si riusa (per bbox arrotondato, passo e `limit`, al massimo 20 voci); `0` = cache spenta |
| `STREAM_MAX` | `200` (Render `0`) | gruppo 5, lotto A, punto 54: connessioni della diretta (`/api/stream`, sezione «Diretta (SSE) e salute del flusso») al massimo; oltre 503 con `Retry-After: 60` e la pagina resta al polling; `0` = diretta spenta (503, `status.stream` falso: la pagina non la apre mai) |
| `STREAM_GROUPS_MAX` | `20` | viste diverse della diretta aperte insieme (un calcolo del delta ciascuna a ogni push); una vista nuova oltre il tetto riceve 503 come con la diretta piena |
| `STREAM_PUSH_MS` | `10000` | ogni quanti ms la diretta manda i cambi di ogni vista (revisione 1: era 5000); `20000` dimezza ancora il calcolo se `stream.computeMs` di `/api/status` è alto |
| `STREAM_BUDGET_MS` | `25` | calcolo massimo della diretta in un giro (uno al secondo): oltre, i gruppi rimasti vanno al giro dopo, dal più vecchio (`stream.deferred` di `/api/status`); il ciclo degli eventi non resta occupato a lungo |
| `STREAM_PING_MS`, `STREAM_MAX_MS` | `25000`, `1800000` (30 min) | ping senza altri eventi; dopo `STREAM_MAX_MS` la connessione si chiude (`bye`) e la pagina la riapre subito |
| `AISSTREAM_EXTRA_TYPES` (gruppo 5) | assente = i quattro tipi sopra più `LongRangeAisBroadcastMessage` | punto 32: anche il tipo 27 a lungo raggio si toglie così (es. `AidsToNavigationReport,BaseStationReport,StandardSearchAndRescueAircraftReport,SafetyBroadcastMessage`) |

`vessels` di `/api/status` conta le posizioni in memoria, non le navi in mappa: comprende anche le posizioni già
scadute che la pulizia non ha ancora tolto (al massimo `POSITIONS_CLEANUP_MS`, 60 s) e, con il punto 8, le navi ferme
fino a 6 h invece di 30 min. Dopo il deploy del punto 8 il numero cresce quindi anche senza navi nuove: annota
`vessels` sulla VM prima del deploy e confrontalo dopo qualche ora (memoria della VM e peso della vista mondo,
`docs/prestazioni.md`), per esempio con `curl -s https://<API_HOST>/api/status | jq '{vessels, limits}'`.

## Archivio SQLite (punti 100 e 102)

Dal 16/12/2026 la VM tiene i dati delle navi in un archivio SQLite (`archive.js`, modulo `node:sqlite` di Node 22, nessun pacchetto
nuovo): il file `/data/archive.sqlite` nel volume `boatradar-data`, scelto da `ARCHIVE_FILE` in `deploy/compose.yml`. Senza
`ARCHIVE_FILE` (Render, locale, test) il modulo `node:sqlite` non viene nemmeno caricato e vale lo snapshot di prima
(`SNAPSHOT_FILE`, «Dati statici dopo un riavvio»); con `ARCHIVE_FILE` lo snapshot è ignorato (se anche `SNAPSHOT_FILE` è impostato il
log lo dice) e il file `vessels.json.gz` esistente non viene importato: l'archivio parte vuoto e si riempie in poche ore.

- Tabelle: `navi` (dati statici e prima/ultima volta), `cambi` (nome, destinazione, pescaggio, bandiera), `soste` (soste nei porti
  di UN/LOCODE: ferma da oltre 20 min entro 3 km dal porto; finisce oltre 5 km dal porto a più di 3 kn) e `passaggi` (navi distinte
  per cella e per ora, anche ferme). Scrittura con una transazione ogni `ARCHIVE_FLUSH_MS` (30 s) e alla chiusura (SIGTERM).
- Conservazione: navi, cambi e soste 365 giorni (`ARCHIVE_NAVI_DAYS`, `ARCHIVE_CAMBI_DAYS`, `ARCHIVE_SOSTE_DAYS`), passaggi 30 giorni
  (`ARCHIVE_PASSAGGI_DAYS`), tetto del file 2048 MB (`ARCHIVE_MAX_MB`: oltre, la pulizia toglie i più vecchi). Pulizia e copia
  `archive.sqlite.backup` (SQLite `backup()`, poi rinomina) una volta al giorno alle 03 UTC (`ARCHIVE_CLEAN_HOUR`).
- Pagina e API: `/api/nave/<mmsi>/storia` e `/api/nave/<mmsi>/viaggi` (sezione «Viaggi e storico» della scheda); `archive` in
  `/api/status` (stato, righe, byte, ultimo flush, scarti, copia). Un server senza archivio risponde `archive: false`.
- Se il file non si apre o si guasta, `archive.ok` è false con un codice come motivo e il server continua senza archivio (niente
  storia, i dati statici ripartono vuoti).
- Snapshot di ripiego: `deploy/compose.yml` imposta anche `SNAPSHOT_FILE: /data/vessels.json.gz`. Finché l'archivio si apre lo snapshot
  è ignorato (il log lo dice); se l'archivio non si apre il server torna allo snapshot. Per tornare allo snapshot da sempre basta
  togliere `ARCHIVE_FILE`; il file `archive.sqlite` resta nel volume (si può cancellare).
- Correzioni del 16/12/2026: il flush scrive al più `ARCHIVE_FLUSH_MAX_NAVI` (2.000) navi per giro (il flush finale di SIGTERM le
  scrive tutte, in più transazioni, entro 6 s); `ARCHIVE_CLEAN_HOUR` fuori da 0-23 dà un avviso nel log e usa le 3 UTC. Un file
  danneggiato va in quarantena (`archive.sqlite.bad-<ms>`, con i suoi `-wal` e `-shm` rinominati allo stesso modo; mai sopra una
  quarantena che c'è già, al più 3, le più vecchie si cancellano) e il server riparte da `archive.sqlite.backup` se è valida,
  altrimenti da un archivio vuoto (`archive.quickCheck` in `/api/status`: `saltato`, `ok`, `quarantena`, `quarantena+backup`); un
  file di una versione nuova o occupato resta com'è (`ok: false`). Se l'archivio non si apre e `SNAPSHOT_FILE` è impostato torna lo
  snapshot. Il flush finale non scrive l'ora in corso dei passaggi (al riavvio nella stessa ora si conterebbe due volte: si perde al più
  quell'ora parziale). Le righe per tabella in `/api/status` sono `null` con il file oltre 256 MB (niente `COUNT(*)` sincroni).
- Spazio: `ARCHIVE_MAX_MB` conta solo i dati del file principale. Il WAL (fino a qualche decina di MB prima del checkpoint) e la copia
  `archive.sqlite.backup` stanno fuori dal tetto: con 2048 MB il volume può arrivare a circa 3 volte quel valore (file, copia e
  copia in scrittura durante `backup()`).
- `PRAGMA quick_check` costa circa 8 s per GB di file, sincrono: gira solo dopo una chiusura non pulita, cioè se all'avvio c'è il
  segnale `archive.sqlite.open` (scritto all'apertura, tolto da `close()` e quindi dalla chiusura con SIGTERM o SIGINT, rimasto dopo
  un kill -9 o un riavvio della macchina) o un `archive.sqlite-wal` non vuoto; dopo una chiusura pulita lo stato è `saltato` e
  l'avvio non paga niente. Con il file al tetto di 2 GB un avvio dopo un crash può restare fermo circa 16 s, poi il server parte. Un
  file nuovo o uno che dà SQLITE_CORRUPT o NOTADB alla prima lettura va in quarantena comunque.
- Ogni transazione di flush scrive al più `ARCHIVE_FLUSH_MAX_NAVI` (2.000) navi, altrettanti eventi delle soste e altrettante righe di
  passaggi (un'ora pronta si scrive a pezzi, mai due volte la stessa cella); il flush finale ripete finché la coda è vuota o passano 6 s.
- Coda e limite N4: `archive.queued` in `/api/status` (`pending`, `ops`, `ore`, `coppie`) dice quante navi, eventi e ore aspettano.
  Con più di circa 40.000 navi attive ogni 30 s (2.000 per flush a 30 s = 4.000 navi al minuto) la coda cresce: oltre
  `pendingMax` le navi nuove si scartano e contano in `archive.dropped.pending` (finché il numero sale l'archivio resta indietro).
  Si rimedia alzando `ARCHIVE_FLUSH_MAX_NAVI` o abbassando `ARCHIVE_FLUSH_MS`, dopo aver guardato `flush.maxMs`.
- Crescita dei passaggi: `tools/carico.js --archivio --ore 2` con 30.000 navi scrive circa 37.700 righe per ora chiusa, circa 14 byte
  l'una: circa 13 MB al giorno, circa 0,4 GB con i 30 giorni di conservazione (`docs/prestazioni.md`, «Archivio»).
- Limiti noti: con due porti a meno di 5 km l'uno dall'altro (Camogli e Recco) una nave che passa da uno all'altro resta nella stessa
  sosta finché non esce oltre 5 km a più di 3 kn (nessuna sosta nel secondo porto); una nave che oscilla fra due porti equidistanti
  può risultare ora in uno ora nell'altro (B3, non corretto). Una nave che fa due soste in due porti a meno di 5 km l'uno dall'altro
  senza uscire di 5 km registra solo la prima (N3, voluto dal brief). Le coordinate di UN/LOCODE sono spesso quelle del centro della
  città: con 3 km si perdono i terminal lontani (Prà circa 13 km, Maasvlakte circa 30 km) finché non arriva la voce 98 (R1). Dopo un riavvio con una sosta aperta la partenza è l'ultimo fermo
  scritto (ogni 10 min) e il viaggio è «tratto non visto».
- Misure: `docs/prestazioni.md`, «Archivio».
- Rade, ormeggi e pagina del porto (punti 38, 70 e 98, `rade.js`, 17/12/2026). Nessuna tabella nuova da creare a mano: `celle_sosta`
  (`cella` intero, `w`, `a`, `m`, `n` punteggi in virgola mobile, `t` ora dell'ultimo conteggio) e l'indice `soste_porto_partenza` nascono
  con `CREATE ... IF NOT EXISTS` all'apertura di un archivio della versione di prima (`user_version` resta 1); la colonna `n` si
  aggiunge con `ALTER TABLE celle_sosta ADD COLUMN n REAL NOT NULL DEFAULT 0` solo se manca, e `celle_sosta_w` (indice sul peso) si crea
  alla prima pulizia. Mai nello snapshot (Render non le ha).
  - **Primo avvio dopo l'aggiornamento**: l'`ALTER TABLE celle_sosta ADD COLUMN n …` (in SQLite aggiunge una colonna con valore di
    default senza riscrivere le righe: immediato) e, solo quella volta, `UPDATE celle_sosta SET n = MIN(w / 5, 3 × 2^((t − T0) / 30
    giorni))` (una scansione sola della tabella, fino a 500.000 righe: al più qualche secondo) sono sincroni all'apertura. La stima di
    `n` è prudente: una cella con peso alto (le zone già nate) riceve fino a 3 navi e la zona resta; una cella con poco peso (5 = una
    nave ferma 5 ore) riceve 1 e da sola non basta (servono 3 navi). Una seconda apertura non ricalcola (la colonna c'è). L'indice
    `celle_sosta_w` e l'indice `soste_porto_partenza` (sulla tabella `soste`, usato da `porto()` per «in porto» e «partite») NON si creano
    più all'apertura: li crea `clean()` (all'avvio e ogni giorno), così su un archivio pieno la prima creazione (secondi) non blocca
    l'avvio; finché non esistono le query funzionano lo stesso, solo più lente (scansione di `soste`). `docker compose` o la
    sentinella possono segnalare la VM come non pronta durante la prima pulizia: aspettare, non riavviare.
  - **Scostamento dalla voce 98 (giro di correzioni 1, 17/12/2026; scelta del coordinatore della sessione, Claude, non di Lorenzo:
    da confermare con lui)**: il peso `w` conta navi-ore, quindi una sola
    nave ferma 6 ore creava una zona e faceva da «porto» per le soste (nella simulazione 9.980 zone spurie su 10.000). Si aggiunge
    `n`, le navi distinte, con lo stesso decadimento di `w`. Secondo giro di correzioni: `n` aumenta di 1 solo se la nave è nuova
    (nessuna cella nota) oppure conta in una cella **non adiacente** (oltre le 8 vicine) all'ultima in cui ha contato; la stessa cella
    e le vicine non contano (una nave sola all'ancora che oscilla al confine fra due celle per la rotazione o per il GPS resta `n` 1).
    L'ultima cella di ogni nave sta in memoria (`StillCounter.lastCell`, tetto di `shipMax` 200.000) **e** nella tabella
    `nave_cella(mmsi, cella, t)`, scritta nello stesso flush delle celle e riletta (una lettura per nave, solo se la memoria non la
    ricorda) dopo un riavvio: la stessa nave ormeggiata non fa risalire `n` a ogni riavvio (riavvii simulati nel test). Le righe di
    `nave_cella` più vecchie di `ARCHIVE_NAVI_DAYS` si tolgono nella pulizia. Una zona nasce solo con peso ≥ `ARCHIVE_RADE_SOGLIA` (5)
    nelle sue celle calde **e** somma di `n` ≥ `ARCHIVE_RADE_NAVI` (default 3; si accetta mezza nave in meno perché `n` decade: tre
    navi di ieri valgono 2,9). Limiti che restano: tre navi diverse che si fermano per caso nello stesso punto fanno comunque una zona, e
    una nave che alterna fra due celle NON adiacenti (oltre 500 m) conta di nuovo a ogni cambio. Zone più larghe di `exitM` (5 km):
    lasciato com'è, una nave all'estremo della zona può risultare «in rada»
    (sosta aperta nel punto della prima posizione) e non essere più nella pagina quando si è spostata oltre 5 km da quel punto.
    Gli id delle zone sono stabili: al ricalcolo una zona che contiene la cella di un id già dato lo tiene (con due id vince chi ha più
    soste, poi il più vecchio), dai codici `Z…` di `soste` anche dopo un riavvio; un id sparito risponde 404 (`gone`) e la pagina dice
    «Zona non più disponibile». Asimmetria di `/api/porto/<codice>`: un UN/LOCODE ben formato ma inesistente (es. `ZZZZZ`) risponde
    200 con i gruppi vuoti (non c'è un elenco dei porti sul server per dire che non esiste), una zona `Z…` sconosciuta o scaduta
    risponde 404 con `gone: true` (gli id delle zone li conosce il server).
  - Come si contano: la griglia è a celle di circa 500 × 500 m (fasce di 0,0045° di latitudine, colonne ∝ cos(lat)). Una nave
    «ferma» aggiunge al più 1 all'ora alla cella della sua posizione: ferma = velocità sotto 0,5 kn **oppure** stato di
    navigazione 1 (all'ancora) o 5 (ormeggiata), alla lettera della voce 98 (decisione Q4); le celle a meno di 8 km da un porto
    UN/LOCODE non si contano. Il decadimento non aggiorna mai niente: ogni conteggio vale 2^((t − 1/1/2026) / 30 giorni) e il peso di
    adesso è la somma × 2^(−(adesso − 1/1/2026) / 30 giorni), quindi dimezza ogni 30 giorni (con i punteggi in `REAL` si arriva a
    circa 85 anni dal 2026 prima di uscire dai numeri rappresentabili).
  - Zone: ogni giorno alle `ARCHIVE_CLEAN_HOUR` (dopo la pulizia) e all'avvio, a blocchi da 5.000 righe con un `setImmediate` fra
    l'uno e l'altro, si prendono le celle con peso ≥ 5 (decisione Q6) più le loro 8 vicine; le componenti connesse sono le zone
    (id `Z<cella più pesante>`, tipo «rada» se prevale l'ancora, «ormeggio» se prevale l'ormeggio, «zona di sosta» se pari o senza
    stato); una zona con il centro a meno di 8 km da un porto è scartata (Q3). Le soste nelle zone finiscono in `soste` con
    `porto = 'Z…'` e compaiono in «Viaggi recenti» come «rada» / «ormeggio». Il calcolo cede al ciclo degli eventi ogni 2.000 unità
    di lavoro (`buildZonesAsync`, stesso risultato): con 30.000 celle calde dura circa 0,9 s in tutto, ma il tratto più lungo senza
    cessioni è di circa 16 ms (`rade.zonesMaxSliceMs` di `/api/status`, `docs/prestazioni.md`); memoria sotto controllo con al più 30.000 celle calde e 10.000 zone (le più
    pesanti; `rade.hotCells`, `rade.zonesCut`, `rade.hotCut`).
  - Spazio: `celle_sosta` tiene al più `ARCHIVE_CELLE_MAX` (500.000) celle, circa 40 byte l'una = circa 20 MB al massimo. La pulizia
    toglie le celle con peso sotto 0,5 e poi, oltre il tetto, le più leggere; è anche il primo passo del tetto di spazio
    (`ARCHIVE_MAX_MB`), dopo i passaggi. Simulazione `tools/carico.js --rade --giorni 7` (30.000 navi): 32.271 celle, circa 1,3 MB,
    flush p95 12 ms (`docs/prestazioni.md`, «Archivio»). I «7 giorni di flusso registrato» non esistono (decisione Q5): la misura sul
    traffico vero si legge da `/api/status` (`archive.rade`) dopo qualche giorno sulla VM.
  - Rischi, da guardare dopo il deploy: (1) la regola alla lettera conta **navi-ore**: una sola nave ferma per 5 ore faceva una zona di peso 5
    (simulazione senza `n`: 9.980 zone spurie su 10.000). Mitigato dal giro di correzioni 1 con le navi distinte `n` (sopra):
    la stessa simulazione dà 0 zone in più. Se `rade.zones` di `/api/status` cresce troppo, alzare `ARCHIVE_RADE_NAVI` o
    `ARCHIVE_RADE_SOGLIA`. (2) Niente
    «sog < 3»: un'unità lenta, ma in moto, non conta; una nave ferma per un guasto sì (Q4). (3) Dopo un riavvio le destinazioni
    per «in arrivo» ripartono vuote e si riempiono con i dati statici di ogni nave (circa ogni 6 min); le navi di classe B non le
    mandano. (4) `/api/rade` e `/api/porto/<codice>` leggono l'archivio sul processo principale: 5.000 soste aperte al massimo per
    porto (le più recenti).
  - Pagina del porto (`/api/porto/<codice>`, codice di un porto o `Z…`; 400 se non valido; `archive: false` senza archivio): «in
    arrivo» = navi con la destinazione dichiarata risolta in quel codice (stessa `findPort` della scheda, solo senza dubbi), l'ETA
    fra adesso e 7 giorni (ETA passata o assente: escluse) e la posizione viva (Q2); «in porto» = sosta aperta con la posizione viva
    entro 5 km dal punto della sosta; «partite di recente» = sosta chiusa con partenza nelle ultime 24 h (Q1), senza chi è già
    tornato. Al più 200 righe per gruppo (`counts` dà il numero vero). La risposta sta 5 s in una cache per codice
    (`PORTO_CACHE_MS`, 0 la spegne; `X-Cache`); un codice `Z…` che non c'è più dà 404 JSON con CORS (`gone: true`).
    `/api/rade?bbox=` dà le zone il cui riquadro tocca il bbox (al più 500; `zonesCut` e `hotCut`: zone e celle calde tagliate dai
    tetti); ogni zona è `[id, lat, lon, tipo, peso, minLat, minLon, maxLat, maxLon]`.
    Variabili: `ARCHIVE_RADE_NAVI` (default 3), `PORTO_CACHE_MS`. Solo per i test: `ARCHIVE_STOP_MS`, `ARCHIVE_RADE_SOGLIA`, `ARCHIVE_RADE_RECOMPUTE`.

## Pescaggio nel tempo e traffico passato (voci 49 e 61)

**Voce 49.** Ogni cambio di pescaggio di una nave si scrive nella tabella `pescaggi` dell'archivio con ora e posizione (se la nave ha una
posizione viva); per ogni sosta nei porti (o in una zona `Z…`) la scheda dice «ha caricato» o «ha scaricato» se, fra l'arrivo e la partenza,
il pescaggio è cambiato di più di 0,5 m (cambi dopo la partenza non contano: la nave aggiorna il dato in uscita), e divide il tempo in «attesa
in rada» (stato «all'ancora», o ferma in una zona `Z…` anche di tipo ormeggio o sosta, o ferma oltre la distanza di ingresso dal porto) e «in
banchina». In una zona `Z…` il tempo non fermo conta comunque come rada (mai banchina); con lo stato «ormeggiata» il tempo è sempre banchina, anche
oltre 3 km dal punto del porto. **L'attesa in rada nasce solo dentro una sosta, e una sosta si apre solo entro 3 km da un
porto o in una zona `Z…` già trovata** (servono almeno 3 navi distinte, voce 98): una nave all'ancora a più di 3 km da ogni porto e fuori da ogni
zona non genera nessuna sosta, quindi nessuna attesa in rada finché la zona non esiste. Una rada `Z…` seguita dalla sosta nel porto vicino sono due soste distinte. Non c'è nessun filtro sulle oscillazioni del
pescaggio (un dato che balla di 0,1 m si registra ogni volta; la soglia di 0,5 m vale solo per le parole «caricato» e «scaricato»). Spazio: lo
stesso tetto dell'archivio (`ARCHIVE_MAX_MB`), le righe scadono con `ARCHIVE_CAMBI_DAYS`; un cambio costa circa 96 byte contando la riga e i due indici `pescaggi_mmsi_t` e `pescaggi_t` (misurati con 200.000 righe finte).
Senza `ARCHIVE_FILE` niente di tutto questo (la scheda dice «solo sul server principale»).

**Voce 61.** `REPLAY_DIR` (sulla VM `/data/replay`, nel volume `boatradar-data`, già in `deploy/compose.yml`) attiva i file giornalieri del traffico
passato: ogni 2 minuti (multipli esatti del passo) una posizione per ogni nave viva, 7 giorni pieni più quello in corso (`REPLAY_DAYS`), con un tetto di spazio proprio
di 2 GB (`REPLAY_MAX_MB`, default 2048) separato da `ARCHIVE_MAX_MB`: sopra il tetto si tolgono i giorni più vecchi, mai quello in corso.
Costo 0 € (disco della VM: i 200 GB gratuiti di Oracle sono il totale di tutta la VM, non lo spazio libero del volume `boatradar-data`, dove stanno archivio e replay da 2 GB ciascuno: con la copia dell'archivio il volume può arrivare a circa 8 GB, controlla `df -h` sulla VM). Misura (`tools/carico.js --replay --navi 30000`, dati finti): circa 216 MB al giorno e 1,73 GB
con 7 giorni pieni più quello in corso, quindi il formato v1 resta (soglia 256 MB al giorno; oltre si passerebbe al formato v2 con campi più stretti). Dati veri
potrebbero comprimersi diversamente: controlla `replay.bytes` e `replay.files` in `/api/status` dopo qualche giorno. Altre variabili:
`REPLAY_LIMIT` (navi al massimo per risposta, 6.000, poi il campione per importanza), `REPLAY_CACHE_CHUNKS` (blocchi letti tenuti in
memoria, 8), `REPLAY_MAX_CONCURRENT` (richieste a `/api/replay` in corso insieme, 4: ognuna legge e decomprime due blocchi e interpola su tutte le navi; oltre 503 con `Retry-After: 2`, la pagina dice «non disponibile ora»); solo per test, smoke e misure `REPLAY_STEP_MS`. Su Render non c'è (nessuna persistenza, 512 MB): `/api/replay` risponde
`{ replay: false }` e la pagina dice «Traffico passato solo sul server principale.». Dopo ogni riavvio (anche a ogni deploy) la mappa delle posizioni riparte vuota: nei primi 10 minuti (costante fissa `WARMUP_MS` di `replay.js`) un giro con meno
navi di metà dell'ultimo giro scritto non si scrive, così nel cursore resta un buco vero («Nessun dato per quest'ora») e non un blocco quasi vuoto
che sembra traffico; i giri saltati sono `replay.dropped.cold` in `/api/status`. Passati 10 minuti si scrive comunque. Spegnere: togliere `REPLAY_DIR` e riavviare (i file restano
e si possono cancellare a mano).

## Dati statici dopo un riavvio

Nome, IMO, nominativo, tipo, destinazione, pescaggio, dimensioni ed ETA arrivano da aisstream solo ogni 6 minuti
circa per nave (`ShipStaticData`), mentre le posizioni arrivano di continuo: dopo un riavvio o un deploy le schede
restavano a lungo senza nome né destinazione. Con `SNAPSHOT_FILE` (`snapshot.js`, punto 22) `server.js`:

- all'avvio rilegge il file prima di collegarsi ad aisstream (al massimo 5 s, poi si collega comunque) e ripristina
  solo i dati statici di meno di 48 h, validati campo per campo con le stesse regole dei messaggi in arrivo (testi
  ripuliti, IMO con la cifra di controllo, pescaggio maggiore di 0); nessuna posizione (le navi tornano in mappa con la
  prima posizione nuova). Se nel frattempo è arrivato qualcosa di una nave (es. il nome in `MetaData`), vale quello e
  dal file si prendono solo i campi che mancano;
- un file non valido (rovinato, di un altro formato o versione, o oltre i tetti: 16 MB su disco, controllati prima di
  leggerlo; 64 MB decompresso, dove 50.000 navi sono circa 12 MB; righe di al massimo 1000 navi e non più di quelle di
  250.000 navi; JSON non a righe fino a 4 MB) non blocca l'avvio: diventa `vessels.json.gz.bad` (sostituisce un `.bad`
  di prima, da guardare o cancellare a mano) e il server parte vuoto. Un file costruito per esaurire la memoria (es.
  pochi KB di gzip con milioni di a capo) si ferma al tetto del decompresso, così il container non riparte all'infinito;
- se invece la lettura fallisce per I/O (`EIO`, `EACCES`, non un file…) il file resta com'è e **fino al riavvio non si
  salva più** (né a intervalli né a SIGTERM): il file può essere buono e il disco in difficoltà, e un salvataggio lo
  sostituirebbe con le sole navi arrivate dopo l'avvio. Sistemato il disco, un riavvio lo rilegge;
- li salva ogni `SNAPSHOT_INTERVAL_MS` (10 min) e a `docker stop` (SIGTERM), in gzip (circa 0,5 MB per 50.000 navi
  sintetiche di `tools/carico.js`; con nomi e destinazioni veri di più), su un file `.tmp` scritto e sincronizzato su
  disco (`fsync`) e poi rinominato: un'interruzione o un calo di corrente a metà lasciano intero il file di prima. Mai
  prima della fine del ripristino; un segnale durante il ripristino esce senza salvare, un secondo segnale esce subito;
- riporta in `snapshot` di `/api/status` `store` (`file` o `null`), `restored` (navi ripristinate all'avvio),
  `restoreError` (problema del ripristino, resta fino al riavvio), `savedAt`, `bytes`, `vessels` e `ms` dell'ultimo
  salvataggio ed `error` (dell'ultimo salvataggio; solo il codice o il motivo, mai percorsi).

Sulla VM `deploy/compose.yml` imposta `SNAPSHOT_FILE: /data/vessels.json.gz` nel volume Docker `boatradar-data`
(`/data`, creato nell'immagine per l'utente `node`), con `stop_grace_period: 20s` per l'ultimo salvataggio. Il volume
resta fra un deploy e l'altro (il cancello, `deploy.sh` di GateVM, usa `up -d --build`); **`docker compose down -v` lo cancella** con i
dati salvati. Controllo: `curl -s https://<API_HOST>/api/status | jq .snapshot`. In locale:
`SNAPSHOT_FILE=diagnosi/vessels.json.gz node server.js` (`diagnosi/` è ignorata da git).

Render Free non ha un disco persistente e a ogni risveglio o deploy riparte da un'immagine pulita: lì `SNAPSHOT_FILE`
non è impostato e il server parte vuoto, come prima (decisione del 27/11/2026: 0 €, Render è solo la riserva).
Alternative, se un giorno servisse anche lì (prezzi verificati il 27/11/2026):

| Alternativa | Costo | Note |
|---|---|---|
| Nessuna persistenza su Render (scelta) | 0 € | il server di riserva parte senza dati statici |
| Cloudflare R2 come destinazione | 0 € entro 10 GB-mese di dati e 1 milione di scritture (classe A) al mese; oltre 0,015 $/GB-mese e 4,50 $ per milione di scritture | un salvataggio ogni 10 min sono circa 4.400 scritture al mese; servirebbe un `store` R2 in `snapshot.js` con chiavi d'accesso come secret di Render ([prezzi R2](https://developers.cloudflare.com/r2/pricing/)) |
| Disco persistente di Render | istanza a pagamento da 7 $/mese più 0,25 $/GB-mese | il piano Free non ha dischi; basterebbe `SNAPSHOT_FILE` sul disco ([prezzi Render](https://render.com/pricing)) |

## Storico: memoria e traffico

Lotto A (media-3, punti 20, 65, 45): scia della nave scelta (`/api/track`) e navi sparite (`/api/ghosts`), solo in
memoria (non nello snapshot del punto 22: dopo un riavvio ripartono vuote). Misure del 29/11/2026 con
`tools/carico.js --scia 61` e `--fantasmi` (`docs/prestazioni.md`, «Storico»).

| Voce | VM (container da 1 GB) | Render Free (512 MB) |
|---|---|---|
| Scie: tetto | 2.000.000 slot (32 MB), 60.000 navi, 60 fix per nave | 600.000 slot (circa 10 MB), 20.000 navi, 32 fix per nave |
| Scie: oltre il tetto | escono intere le navi aggiornate meno di recente (`track.evicted`); con 30.000 navi a scia piena servono 1.860.000 slot, sotto il tetto | con 60 fix per nave 600.000 slot sarebbero 9.700 navi a scia piena: con ~30.000 navi in moto l'uscita LRU toglierebbe scie intere di continuo. Con 32 fix (34 slot per nave) ci stanno ~17.600 navi a scia piena; le navi oltre perdono la scia intera, partendo da quelle aggiornate meno di recente, e la scia di ogni nave copre al massimo 32 fix (in rotta dritta un fix ogni 10 min: ~5 h invece di 10) |
| Scie: memoria vera con 30.000 navi | circa 10 MB con il campionamento normale (un fix ogni 10 min in rotta dritta: buffer da 4 fix più 2 slot per il campionamento, `track.bytes` 10,4 MB), 36 MB di RSS in più con la scia piena (60 fix per nave) | escono prima le navi aggiornate meno di recente |
| Navi sparite: tetto | 100.000 (circa 20 MB: lo stesso oggetto della posizione, nessuna copia) | 30.000 (circa 6 MB) |
| RSS stimato in tutto | ≤ ~265 MB con 30.000 navi (oggi ~175-200 MB) | sotto i 512 MB con i tetti di `render.yaml` |

Traffico della pagina (gzip): la scia solo per la nave selezionata con la scheda aperta e la scheda del browser visibile,
una richiesta all'apertura (≤ 61 righe, circa 0,5-1,2 KB) e poi una ogni 60 s con `since` (di solito vuota, circa 0,4 KB
con le intestazioni): circa 25 KB per ora di scheda aperta. Le navi sparite solo con l'interruttore acceso (spento di
default), da zoom 7, quando la vista chiesta cambia o ogni 5 min: al massimo 1.500 righe, circa 20-24 KB, cioè circa
0,3 MB per ora a vista ferma. Sulla quota di 5 GB di Render (sezione «Costi e quote di Render») pesano poco: 100 ore di
scheda con la scia aperta e lo strato acceso sono circa 32 MB.

**Scia da Open Waters** (Piano 88.4, dal 10/12/2026). Con la fonte `openwaters` accesa (in `AIS_SOURCES` o
`OPENWATERS_REST=1`: attiva su tutti e due i server, sulla VM con `OPENWATERS_REST: "1"` in `deploy/compose.yml` e su
Render con `render.yaml`; anche `DEFAULT_SOURCES` comprende `openwaters`) e una nave nota con la scia locale corta (meno di 2 punti
o il primo di meno di 6 h fa, cioè metà di `TRACK_MAX_AGE_MS`; mai per una nave ferma con almeno un punto), la risposta
completa di `/api/track` (all'apertura della scheda, mai negli aggiornamenti con `since`) chiede a Open Waters
`GET /v1/vessels/<MMSI a 9 cifre>/track?from=<adesso − 12 h>&interval=300&limit=200` e mette i suoi punti prima di quelli
locali, mai dentro l'intervallo coperto dalla scia locale. Le righe di Open Waters restano solo nella risposta: mai nella
scia in memoria, nelle posizioni, nella copertura, nella salute o nei delta. Il server aspetta al più 2,5 s
(`TRACK_EXT_WAIT_MS`, da cambiare solo nei test); oltre risponde con la sola scia locale e `ext.state: 'pending'`, la
richiesta continua e riempie la cache, e la pagina rifà una sola richiesta completa dopo 5 s (un `setTimeout` suo, annullato
chiudendo la scheda; parte anche con il risparmio dati, perché completa l'apertura della scheda; a scheda del browser
nascosta la fa il primo giro al ritorno); se anche quella risponde `pending`, la riga «Scia» toglie «in arrivo» e la pagina
non chiede più la parte di Open Waters per quella nave (fino alla prossima scelta). In `ext` della risposta lo
stato (`ok`, `pending`, `none` per una nave che Open Waters non conosce, `error`, `limited` per pausa o budget finito, `off`
dopo un 503 di un server Open Waters senza archivio), le righe venute da Open Waters, l'ora dell'ultima e l'attribuzione,
che la pagina scrive nella riga «Scia» («… · fino alle 14:05 da Open Waters AIS (https://openwaters.io/ais/). AISHub …»,
al più 120 caratteri di attribuzione, poi «…»: quella completa è nell'attribuzione della mappa) finché la scia mostrata ha
punti di Open Waters (dopo 12 h escono, e la riga e l'attribuzione non la citano più). Il corpo di `/track` si legge a
stream con un tetto di 2 MB (`maxBytes`; 200 punti sono ~20 KB): un `Content-Length` oltre o un corpo che lo supera →
`error` (contatore `tooLarge`), mai un corpo grande in memoria; al più `limit` righe; un'ora senza fuso vale UTC.
Carico: al più 145 punti in 12 h, 15-25 KB di JSON per scia (meno in gzip), 1-2 ms di CPU; al più 20 richieste al minuto,
2 in volo; cache di al più 200 scie (ok 15 min, nave sconosciuta 30 min, errore 2 min), circa 3 MB. Costo 0 €. Contatori in
`openwaters.tracks` di `/api/status` (`requests`, `ok`, `none`, `errors`, `limited`, `off`, `cached`, `pending`,
`tooLarge`, `lastError`, `entries`, `lastMin`, `inFlight`, `offS`). Limiti accettati: senza scia locale, i giri dopo la
pagina chiede `since` = l'ultima riga di Open Waters (le righe locali nuove arrivano comunque, sono più recenti); con 2
scie già in volo (`maxInFlight`) o il budget del minuto finito, la nave chiesta in quel momento riceve `limited`, che non
va in cache, e la pagina non riprova: la parte di Open Waters arriva solo riaprendo la scheda di quella nave (le
aperture contemporanee di tre navi diverse sono rare: Open Waters risponde in meno di un secondo). Un errore imprevisto
dentro `/api/track` risponde 500 con CORS e `{ "error": … }`.

## Oltre le navi: memoria e traffico

Lotto A (media-4, punto 17): sulla stessa connessione con aisstream (una per chiave) arrivano anche boe e fari
(`AidsToNavigationReport`, un messaggio ogni 3 min per AtoN), stazioni base a terra (`BaseStationReport`, uno ogni 10 s
per stazione), aerei ed elicotteri SAR (`StandardSearchAndRescueAircraftReport`) e messaggi di sicurezza
(`SafetyBroadcastMessage`, rari: dicono se un AIS-SART è attivo o in prova). Non si chiede `AddressedSafetyMessage`
(messaggio fra due stazioni). Vanno in `objects.js`, mai fra le navi; i radiofari di emergenza (MMSI 970/972/974) che
prima la mappa mostrava come navi ora sono oggetti a parte. Dopo un riavvio si riempiono in pochi minuti (niente snapshot).

| Voce | VM (container da 1 GB) | Render Free (512 MB) |
|---|---|---|
| Boe e fari | 30.000 (~9 MB, ~280 byte l'uno) | 10.000 (~3 MB) |
| Stazioni base | 10.000 (~3 MB) | 3.000 (~1 MB) |
| Aerei SAR, radiofari, testi di sicurezza | 1.000, 2.000, 2.000 mittenti (< 1,5 MB) | uguali |
| Copertura (punto 19) | 200.000 celle (~18 MB: Map ~40 byte e contatori 52 byte per cella) | 60.000 celle (~5,5 MB) |
| In tutto | ~27 MB con i tetti pieni (misure in `docs/prestazioni.md`, «Oltre le navi») | ~10 MB |

Conservazione: boe e fari 60 min, stazioni base 30 min, aerei 10 min, radiofari 30 min, testi 6 h dall'ultima
ricezione (anche ripetuta). Contatori in `/api/status`: `objects` (`aton`, `base`, `air`, `beacon`, `texts`, `evicted`),
`msgTypes` (messaggi ricevuti per tipo, solo i 25 nomi di aisstream più `other`) e `coverage` (`cells`, `dropped`, `bytes`
compresi gli array degli slot, `connectedLastHourMs` = ms di connessione con aisstream nell'ultima ora completa; `null`
con la copertura spenta). Controllo dopo il deploy: `curl -s https://<API_HOST>/api/status | jq '.coverage, .objects'`.

Copertura (punto 19): aisstream non dice quale stazione riceve, quindi si contano i messaggi di posizione di navi e
radiofari (anche quelli poi scartati come salto) per cella da 0,25°, ora per ora nelle ultime 24 h. Dopo un riavvio
riparte da zero: l'avviso «pochi segnali» della pagina aspetta la prima ora completa (`h` null fino ad allora), e
un'ora con aisstream staccato più di 5 min (`connectedLastHourMs` sotto 3.300.000) non lo fa comparire (`h` null: i
messaggi sono pochi ovunque, non solo dove la ricezione è scarsa). `/api/coverage` a 1° e 4° allinea il riquadro ai
multipli del passo (viste quasi uguali di utenti diversi usano la stessa voce della cache) e somma da un aggregato del
mondo ricalcolato al più una volta al minuto; il mondo chiesto a 0,25° passa subito al passo più grosso. Se il
tetto si riempie con i dati veri (`coverage.dropped` che cresce) si passa a celle da 0,5° prima di cambiare struttura.

**Banda (da misurare dal PC con la propria chiave).** Stima del piano: 50-150 messaggi/s in più (soprattutto le
stazioni base), cioè fino a ~50-90 KB/s non compressi e ~8-15 KB/s compressi; il traffico in entrata della VM è gratis
e quello in uscita (verso le pagine) non cambia. La misura si fa così, senza mai scrivere la chiave in un file della repo:

1. Ferma ogni altro `server.js` con la stessa chiave (una connessione per chiave) e registra 2-5 minuti di flusso con
   Proxelar come in `AGENTS.md`, «Diagnosi del flusso aisstream», poi
   `node tools/estrai-fixture.js diagnosi/aisstream.proxelar.json`: stampa messaggi al secondo, KB/s e i tipi
   (cancella poi la sessione `.proxelar.json`, che contiene la chiave).
2. Oppure, collegato diretto (con la compressione vera; anche qui una sola connessione per chiave: ferma la VM o usa
   una chiave separata): avvia `node server.js` con la chiave nell'ambiente (`AISSTREAM_KEY=…`, mai nel file) e dopo 5 minuti leggi `curl -s http://localhost:8765/api/status | jq .msgTypes`
   due volte a 60 s di distanza: la differenza per tipo diviso 60 = messaggi al secondo di ogni tipo.
3. Dopo il deploy, lo stesso su `https://<API_HOST>/api/status`.

Se `BaseStationReport` supera il 25 % dei messaggi o la banda cresce più del 50 % rispetto a prima, si toglie
dall'elenco senza cambiare il codice: in `deploy/compose.yml`, sotto `environment:`,
`AISSTREAM_EXTRA_TYPES: AidsToNavigationReport,StandardSearchAndRescueAircraftReport,SafetyBroadcastMessage` (su Render
la stessa variabile nelle impostazioni del servizio), poi `docker compose up -d`. Le stazioni base del punto 19 restano
allora solo quelle già viste. `AISSTREAM_EXTRA_TYPES=` (vuoto) torna alla sottoscrizione di prima. Annota qui la
decisione con la misura.

Traffico della pagina (gzip): i radiofari attivi viaggiano dentro la vista `fmt=2` (`alarms`, al più 20 righe, campo
assente se non ce ne sono: nessuna richiesta in più). Gli strati «Boe e fari», «Aerei di soccorso» e «Radiofari in
prova» sono spenti di default e a scheda nascosta non chiedono niente; accesi, `/api/objects` solo quando cambia la vista
chiesta o ogni 3 min (60 s con gli aerei): i simboli di un porto sono ~4-6 KB per richiesta, ~0,1 MB per ora. Sulla
quota di 5 GB di Render (sezione «Costi e quote di Render») 100 ore di scheda con gli strati accesi sono ~10-25 MB.
La copertura viaggia nella vista come `cov` (`{ h, n }`, una ventina di byte); lo strato «Copertura», spento di default,
chiede `/api/coverage` quando cambia la vista chiesta o ogni 10 min: una regione a 1° ~7 KB, il mondo a 4° ~10-33 KB
(~0,05-0,2 MB/h).

## Diretta (SSE) e salute del flusso

Gruppo 5, lotto A (punti 54, 34, 32, 33; misure in `docs/prestazioni.md`, «Diretta e salute»).

**Diretta (punto 54).** `/api/stream?<parametri della vista fmt=2>&since=T&boot=B` è una connessione Server-Sent Events: il
primo evento è il delta da `since` (come `/api/locations`), poi ogni `STREAM_PUSH_MS` (10 s) un evento `delta` con i cambi
della vista (calcolati una volta per gruppo di connessioni con la stessa vista e scritti a tutte), un `ping` ogni 25 s senza
altri eventi, `sampled` se la vista diventa un campione e `bye` dopo 30 min. Gzip a stream per connessione con un flush a ogni
evento (~64 KB di memoria l'una). La pagina la apre solo dalla VM (mai da un server con `sleeps`, cioè Render, che ha
comunque `STREAM_MAX=0` in `render.yaml`: con 5 GB al mese e lo stato del piano Free non verificabile niente connessioni
lunghe), solo per una vista senza campione e a scheda visibile; con la diretta attiva i suoi giri non chiedono la vista
(Baltico, `include=` e il resto sì) e la riga di stato dice « · in diretta». Ritorno al polling sempre possibile: errore,
60 s senza eventi, `sampled`, scheda nascosta o 503 → il giro dopo chiede il delta con `since=` come prima; nuovo tentativo
dopo 30 s, 60, 120… fino a 10 min; dopo un rifiuto (503 con `Retry-After: 60` perché piena, o 409) il primo nuovo
tentativo è dopo 60 s (l'`EventSource` non legge lo stato HTTP: la pagina lo riconosce da `readyState` CLOSED). Traffico misurato: come il polling (rapporto 0,98-1,02), ritardo della mappa
`streamEveryMs` + 2 s (`liveDelayMs`): con il push di 10 s della revisione 1 la riproduzione è a 12 s invece di 15 s (con
5 s era a 7 s; per avere di nuovo 7 s, `STREAM_PUSH_MS=5000` se `stream.computeMs` e `stream.deferred` lo permettono).

**Caddy.** Il sito della VM (scritto da `.github/workflows/deploy-backend.yml`) è
`reverse_proxy boatradar:8765 { stream_close_delay 5m }`: Caddy passa subito le risposte `text/event-stream` (nessun
intervallo di flush da impostare) e, a un `caddy reload` (ogni deploy di qualunque app della VM condivisa), aspetta fino a
5 min prima di chiudere le connessioni aperte invece di chiuderle tutte insieme. Il file arriva sulla VM al primo deploy
dopo questo commit; per controllarlo: `cat /opt/caddy/sites/boatradar.caddy`.

**Spegnerla senza codice.** `STREAM_MAX=0` in `deploy/compose.yml` (`environment:`) e `docker compose up -d`: `/api/stream`
risponde 503, la vista dice `stream: false` e le pagine restano al polling dal giro dopo. Per alleggerirla: `STREAM_PUSH_MS=20000`
o un `STREAM_GROUPS_MAX` più basso (`stream.deferred` che cresce = i giri non bastano per le viste aperte). Da guardare dopo il deploy, in `stream` di `/api/status`: `conns`, `groups`, `computeMs`
(p50 / p95 degli ultimi 200 calcoli: soglia 10 ms), `bytes` e `wireBytes` (prima e dopo il gzip), `closed` (`slow`,
`sampled`, `bye`, `client`), `rejected` (`full`, `invalid`, `sampled`, `off`). Es.
`curl -s https://<API_HOST>/api/status | jq .stream`.

**Salute del flusso (punto 34).** `health` di `/api/status`: messaggi nell'ultimo minuto completo (`lastMin`), nel minuto in
corso (`thisMin`), media dell'ultima ora e delle 24 h, i 60 minuti e le 24 ore, navi uniche delle 24 h (`unique24h`,
`unique24hPartial` = «almeno», se le navi sparite sono uscite per `GHOSTS_MAX`), disponibilità della connessione nelle 24 h,
riconnessioni e scarti dell'ultima ora e gli avvisi in corso (`alerts`: `no-key`, `disconnected` e `silent` oltre 90 s,
`low-rate` sotto metà della media dell'ultima ora, `uncompressed`, `rejects` oltre il 5 %, `reconnects` oltre 6). Un
avviso finisce solo con il valore sotto l'80 % della soglia (scarti sotto il 4 %, ultimo minuto almeno al 62,5 % della
media, al più 4 riconnessioni) o dopo 2 controlli di fila (1 min) senza la condizione: un valore che oscilla attorno alla
soglia non scrive una riga a ogni controllo. `silent` a 90 s coincide con il controllo che riapre la connessione muta
(`nessun dato da 90s, riapro la connessione` nel log): di solito dura un controllo, e se resta vuol dire che anche la
riapertura non riceve dati; `disconnected` e `reconnects` dicono il resto. Sulla VM
non ci sono gli avvisi di una piattaforma: ogni avviso che inizia o finisce scrive una riga nel log del container, da
cercare con `docker logs boatradar 2>&1 | grep 'salute:'` (es. `salute: inizia silent: Nessun messaggio da aisstream da
2 min`). Nella pagina il riquadro «Stato del server» in legenda (una `/api/status` al minuto solo se aperto).

**Tipo 27 e ripetitori (punti 32 e 33).** `LongRangeAisBroadcastMessage` viaggia sulla stessa connessione (una per chiave);
aisstream lo riceve dai canali a lungo raggio, che di solito le sue stazioni non ascoltano: dopo il deploy
`msgTypes.LongRangeAisBroadcastMessage` di `/api/status` dice quanti ne arrivano davvero (probabilmente pochi o zero) e
`longRangeIgnored` quanti non hanno spostato una nave con un fix preciso recente. `repeatIgnored` conta le copie ritrasmesse
da un ripetitore che non hanno spostato una nave con un fix diretto di meno di 60 s. Per togliere il tipo 27:
`AISSTREAM_EXTRA_TYPES` con gli altri quattro tipi.

## Fonti AIS (dal 12/2026)

aisstream chiude il 31/12/2026: dal gruppo 6 (lotto A, Piano 87) le fonti del server sono moduli di `sources/`, uno per
fonte, con un registro (`sources/index.js`) e una regola di unione comune (`sources/merge.js`). Oggi: `aisstream`
(`sources/aisstream.js`, la connessione WebSocket di prima con la pensione qui sotto) e `openwaters`
(`sources/openwaters.js`) e, dal lotto B, `digitraffic` (`sources/digitraffic.js`) e dal lotto C `barentswatch`
(`sources/barentswatch.js`), qui sotto. Un'altra fonte si
aggiunge con un file e una riga del registro.

- **`AIS_SOURCES`**: nomi separati da virgola. Assente = `aisstream,openwaters,digitraffic,barentswatch` (le fonti non ancora nel registro
  si ignorano senza avvisi; una fonte senza credenziali resta «off» senza errori); vuota = nessuna fonte (la pagina mostra solo
  il Baltico letto da sé). Un nome sconosciuto si ignora con una riga `fonti: sconosciuta X, ignorata` nel log. Per
  compatibilità `OPENWATERS_REST=1` (già in `compose.yml` e `render.yaml`) aggiunge `openwaters` e `=0` lo toglie: VM e Render
  non cambiano env (dal lotto C Render ha `AIS_SOURCES` esplicita in `render.yaml`, uguale al default: per togliere una fonte
  solo da Render, paragrafo «BarentsWatch» qui sotto). I test, `tools/smoke-server.js` e `tools/carico.js` forzano `AIS_SOURCES=aisstream` (finto aisstream,
  nessuna rete vera).
- **Unione per MMSI** (`admit()`): una nave ha una sola posizione in memoria, dalla fonte più recente. Una posizione esterna
  (Open Waters, poi Digitraffic, BarentsWatch) con l'ora oltre 60 s nel futuro si scarta (`future`), entro 60 s vale adesso;
  oltre la sua conservazione (30 min in moto, 6 h ferma) è `stale`; non più nuova della nave sparita o del candidato di
  `position-check.js` è `older`. Stessa fonte: passa se più nuova (aisstream decide `step()` come prima). Fonte diversa:
  passa se più nuova di oltre `SOURCE_MARGIN_MS` (5 s: per aisstream l'ora è quella d'arrivo, per le altre quella della
  stazione), entro il margine è un doppione (`dup`), altrimenti `older`. I radiofari (970/972/974) da Open Waters mai, da
  una fonte a flusso solo se di al più 2 min. I doppioni non entrano in copertura, scia né salute; i dati statici di una fonte
  esterna aggiungono i campi che ha senza cancellare quelli già noti; salute del flusso (`health`) e `msgTypes` restano
  solo di aisstream.
- **Stato**: `/api/status.sources` = per ogni fonte accesa `{ state, connected, active, error, lastDataAt, messages, lastMin,
  thisMin, accepted, dup, older, stale, future, rejected, … }` (`state`: `connecting`, `connected`, `waiting` = staffetta,
  `retired`, `off`, `paused`, `error`; per aisstream anche `retired` e `endAt`; per Open Waters `requests`, `cells`, `token` solo
  come booleano: mai credenziali né token). `openwaters`, `standby` e `aisstreamError` restano come prima (sentinella e test).
  Le risposte `fmt=2` portano in `status.sources` i nomi delle fonti attive (dati negli ultimi 3 min), ordinati.
  `hasKey`, `connected` ed `error` per la pagina: chiave aisstream o un'altra fonte accesa; aisstream collegato o un'altra
  fonte attiva; nessun errore se un'altra fonte è attiva, altrimenti quello di aisstream (se ha la chiave e non è chiuso
  per l'ora di fine), poi il primo delle altre col nome davanti («Open Waters: …»). `cov.h` (pochi segnali) usa le ore con almeno una
  fonte a flusso collegata (aisstream e, dai lotti B e C, Digitraffic e BarentsWatch; Open Waters REST no).
- **Attribuzioni**: la mappa cita «© OpenStreetMap» e, dalle fonti attive del server, «AIS: aisstream.io, Open Waters,
  Fintraffic / digitraffic.fi (CC BY 4.0)» (Fintraffic sempre, finché la pagina legge il Baltico da sé; con un server di prima
  la stringa di sempre); BarentsWatch, quando c'è, «Data delivered by BarentsWatch» con il link, visibile sulla mappa come
  chiedono i suoi termini (NLOD). La riga «Fonti» della legenda ha nomi, link e licenze; «Stato del server» una riga per fonte
  (stato, messaggi al minuto, ultimo dato).

**aisstream dopo il 31/12/2026** (`RetirePolicy` di `sources/aisstream.js`). Dal 1/1/2027 00:00 UTC (`AISSTREAM_END_AT`, ms o
ISO, solo per i test) aisstream è «in pensione» per data (`end-date`): un tentativo subito all'avvio o al «take» della
staffetta, poi uno all'ora (`AISSTREAM_RETIRED_RETRY_MS`, 1 h) a ogni chiusura, anche di un'apertura fallita; se risponde
ancora i dati si usano finché la connessione resta aperta (e `/api/status` dice `retired` anche con la connessione aperta).
Solo questa pensione zittisce gli avvisi di salute (né `no-key`, né `disconnected`, `silent`, `low-rate`, `reconnects`), non
conta le riconnessioni e toglie l'errore di aisstream dalla pagina (resta in `aisstreamError`; passa quello delle altre fonti);
«collegato» solo con dati arrivati. «Stato del server» scrive «aisstream: chiuso (dal 31/12/2026), riprovo ogni ora ·
prossimo tentativo HH:MM».

Prima di quella data (revisione 1 del gruppo 6) **un guasto breve di rete non manda mai in pensione, e una chiave non
valida ci manda solo dopo 30 min di chiusure vuote, con avvisi ed errore visibili**: le aperture fallite (rete assente, `ECONNREFUSED`, DNS, TLS, risposte 5xx, chiusura 1006 prima dell'apertura) non
contano. Conta solo una *chiusura vuota*: una connessione aperta (evento `open`) e poi chiusa senza nessun messaggio con MMSI
(anche dopo un `{error}`, la sola conferma o la riapertura dopo 90 s di silenzio). La pensione `empty-closes` scatta con
almeno 5 chiusure vuote di fila (`AISSTREAM_MAX_EMPTY`) che durano da almeno 30 min (`AISSTREAM_RETIRE_MIN_SPAN_MS`, per i
test più corto): un tentativo all'ora finché una connessione porta dati, poi di nuovo il backoff normale (log
`aisstream.io: nessun dato da N connessioni in M min, in pensione: riprovo ogni 3600s` e `aisstream.io: di nuovo dati, torno
in servizio`). In questa pensione **avvisi ed errore restano** (`disconnected` dopo 90 s, l'errore di aisstream nella riga di
stato): è un guasto, non la chiusura annunciata; «Stato del server» scrive «aisstream: nessun dato da N connessioni, riprovo
ogni ora». Non contano mai le chiusure nostre (staffetta, arresto, SIGTERM) né quelle dopo un 429. Sulla riserva in attesa
(staffetta) non si conta niente; a «take» in pensione si aspetta il tentativo dell'ora, a «release» il timer si cancella.
`AISSTREAM_RETRY_MS` (prima attesa del backoff, 1 s) e `HEALTH_DISCONNECTED_MS` (90 s) solo per i test. Il 429 e le altre regole
di aisstream non cambiano.

**Stato per la pagina (revisioni 3-5).** `credits` (in `fmt=2` e `/api/status`) = fonti con dati entro la conservazione più
lunga (6 h): l'attribuzione cita anche una fonte che non manda più da qualche minuto finché le sue navi possono essere in
mappa. `sourcesIdle` = nessuna fonte in connessione, collegata o in attesa: solo allora la riga di stato dice «nessuna fonte
attiva sul server» (con `AIS_SOURCES` vuota invece di «manca la chiave»), altrimenti «connessione…» (Render appena sveglio,
VM durante il ripristino, quando aisstream è `connecting` prima del primo tentativo); con aisstream acceso senza chiave
(`aisKeyMissing`) «nessuna fonte attiva sul server (manca la chiave di aisstream; ora solo Baltico)». Un doppione (o una
posizione più vecchia arrivata da aisstream) porta ancora nome, tipo, dimensioni e classe (non la posizione) e conta in
`messages`, `msgTypes` e salute; da una fonte esterna nome e tipo solo se mancano e la classe mai, e una sua posizione più
vecchia si ferma (Open Waters rilegge le stesse navi ogni 60 s: niente nomi che cambiano avanti e indietro); uno statico vuoto di una fonte esterna non aggiorna
`staticTs`.
Dopo il deploy: `curl -s https://<API_HOST>/api/status | jq .sources` su VM e Render.

**BarentsWatch** (gruppo 6, lotto C, Piano 91; `sources/barentswatch.js`): AIS della Norvegia dal vivo (stazioni di Kystverket a
terra e su Svalbard, offshore, satelliti; ZEE norvegese, Svalbard, Jan Mayen; esclusi pescherecci sotto 15 m e diporto/vela
sotto 45 m), licenza NLOD. Nel default di `AIS_SOURCES`: senza le credenziali resta «off», senza errori, avvisi né richieste.

- **Credenziali**: un client API creato su barentswatch.no (Min side → API-klienter), scope `ais`. Due secret di GitHub,
  `BARENTSWATCH_CLIENT_ID` e `BARENTSWATCH_CLIENT_SECRET`, gli stessi per VM e Render: la VM li riceve da «Deploy backend»
  (righe della `deploy/.env` con i valori fra apici singoli, `umask 077`; un valore con un apice o un a capo ferma il workflow
  con un errore che non lo stampa; `compose.yml` li passa con `${…:-}`, vuoti = fonte spenta), Render da «Chiavi su Render»
  (in `render.yaml` con `sync: false`, mai un `value`; il workflow parte da solo al push del suo file e copia le chiavi
  subito). Mai nei log né in `/api/status` (solo `credentials: true|false`).
  Il cambio di `compose.yml` va ricopiato nella fixture di GateVM (sezione «Cancello delle chiavi di deploy»).
- **Token**: `POST https://id.barentswatch.no/connect/token` (form `client_id`, `client_secret`, `scope=ais`,
  `grant_type=client_credentials`) → `access_token` di 1 h, rinnovato all'80 % della durata, mai prima di 60 s né oltre 12 h
  (in sottofondo col flusso aperto e prima di ogni connessione). 400/401 = credenziali rifiutate: `state 'paused'` per 10 min
  (anche al rinnovo in sottofondo: il flusso si chiude), errore «credenziali rifiutate (HTTP 400): controlla i secret
  BARENTSWATCH_*» (alla pagina come «BarentsWatch: …» solo se nessun'altra fonte è attiva). 429 = almeno 60 s o
  `Retry-After`; un altro errore del rinnovo in sottofondo va in `renewError` e il flusso resta aperto.
- **Dati**: semina `GET /v1/latest/combined?modelType=Full&modelFormat=Json` all'avvio e dopo oltre 2 min senza dati (al
  più una ogni 10 min; `BARENTSWATCH_SEED=0` la spegne; corpo letto a pezzi, annullato oltre 64 MB); poi il flusso `GET /v1/combined?modelType=Full&modelFormat=Json`,
  che non finisce mai, letto a stream con un lettore tollerante (un oggetto per riga, righe `data:` di SSE, oggetti su più
  righe, array; righe e oggetti oltre 64 KB scartati, contati in `tooLong`; JSON non valido e oggetti troncati in `bad`, con
  riallineamento alla riga dopo). 401 sul flusso = un solo rinnovo del token, poi backoff da 5 s a 5 min (429: almeno 60 s o
  `Retry-After`), di nuovo 5 s solo dopo un flusso rimasto aperto con dati per almeno 60 s; 120 s senza dati → il flusso si
  riapre. `BARENTSWATCH_TOKEN_URL`, `BARENTSWATCH_URL`, `BARENTSWATCH_RETRY_MS`, `BARENTSWATCH_SILENT_MS`,
  `BARENTSWATCH_MIN_RENEW_MS` e `BARENTSWATCH_ACTIVE_MS` solo per test e misure (`test/finto-barentswatch.js`).
- **Conversione** nel formato di aisstream, con l'ora `msgtime` della stazione (porta comune `admit()`): `PositionReport`
  (`StandardClassBPositionReport` con `reportClass 'B'`), valori mancanti = «non disponibile» AIS; accostata sempre n.d.
  (la documentazione non ne dà l'unità: gli esempi −88, 0, 5, 127 sembrano la codifica grezza AIS, da confermare su
  `/api/status` e con un campione vero prima di usarla); dati statici (`ShipStaticData` o `StaticDataReport`) solo con i
  campi presenti, mandati solo se cambiano o ogni 10 min per nave e mai per una posizione scaduta: ETA «MMDDHHmm» (es.
  «04221400»; «00000000» = n.d.) o ISO in UTC, pescaggio intero in decimi di metro come nell'AIS (esempi 38-80 per navi
  da 31 a 147 m) → metri, con decimali già in metri; `msgtime` senza fuso vale UTC. Nelle risposte `src: 'bw'`, nella scheda «Fonte: BarentsWatch (Kystverket, NLOD) · Data delivered by
  BarentsWatch».
- **Termini** (NLOD): «Data delivered by BarentsWatch» visibile sulla mappa con il link a barentswatch.no quando la fonte
  ha dati (attribuzione del lotto A), dati non modificati nel contenuto, nessuna apparenza di un servizio di BarentsWatch. Per
  usi ad alto traffico BarentsWatch chiede di essere contattata prima; limiti di frequenza non pubblicati.
- **Stato**: `/api/status.sources.barentswatch` con, oltre ai campi comuni, `credentials`, `tokens`, `tokenErrors`,
  `renewError`, `reconnects`, `pausedS`, `records` (oggetti letti), `statics`, `bad`, `tooLong`, `seed` (`{ at, records, ms,
  error }`). Misura: `tools/carico.js --barentswatch N` (`docs/prestazioni.md`, «Fonti»).
- **Dopo il deploy**: le credenziali sono su VM e Render (decisione: tutte le fonti su tutti e due i server; BarentsWatch non
  ha staffetta, quindi Render sveglio tiene un secondo flusso). Controllare `sources.barentswatch` (`state`, `lastMin`, cioè i
  messaggi al minuto veri della Norvegia) su VM e Render e la CPU di Render (metriche di Render; soglia in
  `docs/prestazioni.md`, «Fonti»). Se Render la supera, togliere `barentswatch` da `AIS_SOURCES` in `render.yaml` (lì esplicita,
  oggi uguale al default del codice): solo configurazione, il push rifà il deploy di Render e la VM non cambia.

**Digitraffic nel server** (lotto B, Piano 89; `sources/digitraffic.js` con il client MQTT 3.1.1 di `sources/mqtt.js`, scritto
sopra `ws`: nessuna dipendenza nuova). Fa parte del default di `AIS_SOURCES`: VM e Render lo hanno senza cambiare env (niente
credenziali; si spegne togliendolo da `AIS_SOURCES`, es. `AIS_SOURCES=aisstream,openwaters,barentswatch`; su Render la
lista è esplicita in `render.yaml`).

- Flusso: `wss://meri.digitraffic.fi:443/mqtt` (`DIGITRAFFIC_MQTT_URL`), sottoprotocollo `mqtt`, intestazione
  `Digitraffic-User: BoatRadar/<versione>` (Digitraffic la chiede e vieta dati personali: niente nomi né email), clientId
  `boatradar-<6 caratteri a caso>` diverso a ogni avvio (VM e Render collegati insieme non si buttano fuori a vicenda),
  sessione pulita, keepalive 30 s; argomenti `vessels-v2/+/location`, `vessels-v2/+/metadata`, `vessels-v2/status`.
  Posizioni → `PositionReport` con l'ora della stazione (`time`), metadati → `ShipStaticData` con i soli campi presenti
  (pescaggio in decimi → metri, ETA a bit, dimensioni da `refA-D`), poi la porta comune `admit()` come le altre fonti
  (`src: 'dt'` nelle risposte, «Fonte: Digitraffic (Fintraffic, Baltico)» in scheda, scia del server). Digitraffic non
  pubblica i pescherecci (tipo 30).
- Collegata (`connected`, conta per `cov.h`) solo dopo il SUBACK con tutti gli argomenti accettati; un argomento rifiutato
  (0x80) chiude la connessione.
- Riconnessione: niente CONNACK in 20 s, niente SUBACK in 20 s dal CONNACK, niente PINGRESP in 15 s o nessun PUBLISH per
  2 min dalla sottoscrizione (`DIGITRAFFIC_SILENCE_MS`; i PINGRESP non contano) → chiusura e nuovo tentativo;
  attese da `DIGITRAFFIC_RETRY_MS` (15 s) raddoppiate fino a 5 min, tornate a 15 s solo dopo un PUBLISH vero; mai più di 4
  connessioni in 61 s (il limite MQTT di Digitraffic è 5 al minuto per IP; il log «riprovo tra Ns» dice l'attesa vera); dopo un 429 almeno 1 min. Un pacchetto
  guasto o oltre 256 KB (messaggio WebSocket oltre 1 MB, `maxPayload`) chiude la connessione; nessuna eccezione arriva al
  server.
- Dati statici con l'ora della fonte (`timestamp` dei metadati, passato con `emit(msg, { ts })`): `staticTs` della nave è
  quella (mai nel futuro), così «Viaggio (dichiarato dalla nave, …)» e lo snapshot non trattano i metadati della semina come
  appena ricevuti; metadati più vecchi dei dati statici in memoria (aisstream, snapshot) aggiungono solo i campi mancanti.
  Una nave in mappa con dati statici nuovi ma con l'ora nel passato arriva comunque nei delta (`infoChanged`).
- Semina REST (`DIGITRAFFIC_URL`, default `https://meri.digitraffic.fi`; `DIGITRAFFIC_SEED=0` la spegne): all'avvio
  `GET /api/ais/v1/locations?from=<adesso − 30 min>` e `GET /api/ais/v1/vessels` (dei metadati solo le navi con una posizione
  seminata), dopo un buco di oltre 2 min senza dati di nuovo, con `vessels?from=<ultimo dato − 1 min>`; `Digitraffic-User`
  e `Accept-Encoding: gzip` (obbligatorio su digitraffic.fi), 30 s di tempo, una richiesta dopo l'altra, corpo letto a
  stream con al più 32 MB decompressi per risposta (`DIGITRAFFIC_SEED_MAX_BYTES` solo per i test), blocchi di 1000 con
  `setImmediate`. La semina non rende «attiva» la fonte (servono dati MQTT negli ultimi 3 min).
- Stato in `/api/status.sources.digitraffic`: oltre ai campi comuni `subscribed`, `clientId`, `connections`, `reconnects`,
  `nextRetryAt`, `closeReason` (motivo dell'ultima chiusura decisa dal server, resta dopo una connessione riuscita),
  `badPayloads`, `statusUpdated` (da `vessels-v2/status`) e `seed` (`{ at, locations, vessels, ms, error }`).
  Log: `digitraffic: connesso (MQTT, boatradar-…)`, `digitraffic: connessione chiusa (codice N), riprovo tra Ns`,
  `digitraffic: semina N posizioni e M navi in X ms`.
- Pagina: con il server che dichiara `digitraffic` fra le fonti attive (`status.sources` della vista `fmt=2` o di `/status`)
  non chiede niente a meri.digitraffic.fi, né le posizioni del giro né i dati statici (`balticFromBrowser` di
  `public/ais-logic.js`, `serverHasBaltic()` nella pagina); se la vista di quel server fallisce, cambia server o il server
  non ha più Digitraffic attivo, al giro dopo torna a leggerlo da sola. Un giro con la vista fallita e il Baltico saltato
  vale come «nessun dato» (vista e Baltico in errore). Rete dell'utente: senza la richiesta del Baltico, un errore di rete
  della vista in un giro con il Baltico saltato non conta per il passaggio alla riserva, e la vista riuscita fa da prova della
  rete (`balticWitnessAt`) per `networkDown` al giro dopo. I dati statici del Baltico letti dalla pagina hanno il tempo
  massimo delle posizioni (15 s). L'attribuzione «Fintraffic / digitraffic.fi (CC BY 4.0)» resta:
  dalle fonti del server o perché la pagina lo legge da sé.
- Variabili solo per test e misure: `DIGITRAFFIC_MAX_PER_MIN`, `DIGITRAFFIC_PING_MS`, `DIGITRAFFIC_SILENCE_MS`, `DIGITRAFFIC_CONNACK_MS`,
  `DIGITRAFFIC_GAP_MS`. Misure in `docs/prestazioni.md`, «Fonti» (circa 30 µs di CPU per messaggio, generatore compreso).

## Indirizzi

Senza un dominio, ogni server riceve un nome gratuito di [sslip.io](https://sslip.io) che punta
all'IP della VM, con certificato HTTPS valido: `<app>.<IP con i trattini>.sslip.io`,
per esempio `boatradar.130-61-10-20.sslip.io`. Con un dominio tuo crea un record DNS `A`
verso l'IP e mettilo in `API_HOST`.

L'IP resta comunque leggibile da chi apre la pagina: è nel nome sslip.io e quindi nel `config.js` pubblicato su
Pages, che deve dire alla pagina dove trovare la VM. Il secret `VM_HOST` lo tiene fuori dai file della repo, dai log
e dalle issue; l'unico modo per non mostrarlo nemmeno nella pagina è un dominio tuo in `API_HOST`.

## Due backend: VM Oracle e Render

BoatRadar può avere due server con lo stesso `Dockerfile`. `tools/config-pages.js` li scrive in
`config.js` di Pages:

| Ruolo | Dove | Variabile del repo | Costo |
|---|---|---|---|
| Principale, sempre acceso, con disco | VM Oracle Always Free (questa guida) | `VM_HOST` o `API_HOST` | 0 €/mese |
| Di riserva, si addormenta | Render Free (`render.yaml`) | `RENDER_HOST` | 0 €/mese |

Render Free: 512 MB di RAM e 0,1 CPU. Si spegne dopo 15 minuti senza traffico in entrata (la
connessione verso aisstream non conta) e alla visita successiva riparte in circa un minuto **con la
memoria vuota**: le navi ricompaiono man mano che arrivano i messaggi. Anche il disco è effimero.

**Servizio attuale** (dal 01/12/2026): servizio «BoatRadar» (`srv-dc7fa4mk1f9s73dk3320`, indirizzo `boatradar-685o`) a
Francoforte, https://boatradar-685o.onrender.com, gestito dal Blueprint di questa repo su `main` (il `name` in `render.yaml`
deve restare uguale al nome del servizio; i nomi di Blueprint e Project nella dashboard si possono cambiare liberamente:
id e indirizzo non cambiano). Cosa c'è su Render: workflow *Render, cosa c'è* (`render-info.yml`, sola lettura);
`RENDER_HOST` è `boatradar-685o.onrender.com` (default in `pages.yml`). Render non cambia
la regione di un servizio esistente: per spostarlo si cancella il servizio dalla dashboard, il Blueprint lo ricrea con un
nome nuovo (`boatradar-xxxx`) e `RENDER_HOST` va aggiornata, poi si rilancia il workflow *GitHub Pages*.

**Chiavi su Render** (dal 02/12/2026): il workflow *Chiavi su Render* (`.github/workflows/chiavi-render.yml`, al posto
del vecchio *Chiave aisstream su Render*) copia il secret `AISSTREAM_KEY` del repo nella variabile omonima del servizio
«BoatRadar» e, solo se è cambiata, avvia un deploy. La VM la riceve da *Deploy backend*; Render prende il codice da GitHub
senza passare dalle Actions e i secret non li vede: così la chiave si scrive una volta sola, su GitHub. Parte a mano (dopo
aver cambiato la chiave) e da solo quando cambia il file su `main`; serve il secret `RENDER_API_KEY` (Render → Account
Settings → API Keys), da tenere: lo usa anche *Staffetta aisstream su Render*. Prima di scrivere controlla che il servizio
`srv-dc7fa4mk1f9s73dk3320` si chiami «BoatRadar» (la chiave API di Render vale per tutto l'account: un id sbagliato
porterebbe la chiave nel servizio di un altro progetto); l'id è lo stesso di *Staffetta aisstream su Render*. Chiave API e
valori passano solo da file temporanei del runner, mai negli argomenti dei comandi o nei log. `OPENWATERS_TOKEN` non si
copia: su Render Open Waters va via REST con i limiti anonimi (si aggiunge a `CHIAVI` se un giorno serve anche lì);
`BARENTSWATCH_*` si aggiungono quando il codice li usa. VM e Render usano la stessa chiave aisstream **a staffetta**
(sezione qui sotto).

**Staffetta di aisstream e sentinella** (dal 01/12/2026). Tutte le fonti girano su tutti e due i server: Open Waters
(`OPENWATERS_REST=1` in `deploy/compose.yml` e in `render.yaml`) e aisstream con l'unica chiave, che aisstream accetta su
una sola connessione. `standby.js`: Render ha `AISSTREAM_STANDBY_URL` (l'`/api/status` della VM) e controlla la VM ogni
`STANDBY_CHECK_MS` (60 s; su Render la variabile ha `sync: false` e la scrive *Staffetta aisstream su Render* dal secret
`VM_HOST`, perché contiene l'IP); se non risponde da `STANDBY_DOWN_MS` (3 min) si collega ad aisstream, e quando la VM risponde
di nuovo da `STANDBY_UP_MS` (2 min) chiude la connessione e non si ricollega (la VM riprende la chiave con il suo
backoff, al più 5 min). Stato in `standby` di `/api/status` (`active`, `takes`, `releases`…); in attesa nessun avviso di
salute. Se il Blueprint non sincronizza da solo la variabile, la imposta il workflow *Staffetta aisstream su Render*
(`staffetta-render.yml`, secret `RENDER_API_KEY`). Il workflow *Sentinella VM* (`sentinella.yml`, gratis
perché la repo è pubblica) controlla la VM ogni 3 minuti: ogni esecuzione dura 5 h 40 min e **già all'inizio** mette in
coda la successiva, che il gruppo di concurrency tiene in attesa finché questa non finisce; così la catena non si rompe se
un'esecuzione muore a metà (runner perso, timeout). La coda si ricontrolla ogni 30 min e alla fine, senza mai metterne due;
un'esecuzione che sbaglia subito resta in piedi almeno 10 min, così un errore non crea una raffica di esecuzioni. Niente
dipende dal cron: GitHub non ha mai avviato da solo né il vecchio «ogni 5 minuti» né l'orario «7 * * * *» (nessuna
esecuzione «Scheduled» dal 01/12/2026), che resta solo come ultima riserva. Se un'esecuzione muore prima ancora di
mettere in coda la successiva (per esempio fallisce già in «Set up job» durante un guasto di GitHub Actions), la riavvia
il workflow *Guardia sentinella* (`guardia-sentinella.yml`): la avvia l'ultimo passo di ogni esecuzione della sentinella,
anche annullata o scaduta (e `workflow_run` per le esecuzioni avviate da una persona: GitHub non crea `workflow_run` per
quelle avviate con `GITHUB_TOKEN`, cioè per la catena), controlla ogni 5 min per al più un'ora che una sentinella sia in corso (di solito esce dopo un minuto),
la riavvia se non c'è né in corso né in attesa e, se dopo un'ora non è ripartita,
apre la issue «Sentinella ferma: non riparte da sola» e finisce in errore. Un'esecuzione in attesa da più di 15 min
senza nessuna in corso è bloccata (successo il 07/12/2026 a QuantTradingSystem: «Pending — waiting for another serialized
run» per 3 h 24 min): tiene occupato il gruppo di concurrency e ogni esecuzione nuova le si mette dietro, quindi la guardia
prima la annulla (annullamento forzato se dopo un minuto non è finita) e solo dopo ne avvia una nuova. Resta scoperto solo un guasto di GitHub
Actions che blocca anche la guardia. Per controllare che giri: in *Actions → Sentinella VM* c'è sempre un'esecuzione
«In progress» e una in attesa. Per spegnerla: «Disable workflow» su *Sentinella VM* e su *Guardia sentinella* (quella
già in attesa può partire ancora una volta). La sentinella e, se non risponde, sveglia i servizi Render di tutti i progetti e li tiene
svegli finché non torna, con una issue aperta e poi chiusa: le 750 ore al mese di Render Free sono **una sola quota per
tutti i servizi dell'account**, quindi nessun servizio resta sveglio sempre. Gli altri progetti si aggiungono con una
riga in `VM_APPS` e `RENDER_URLS` (la sentinella nomina i progetti, mai gli indirizzi della VM).

**Fonte del mondo su Render: Open Waters AIS** (Piano, punti 88 e 90; `sources/openwaters.js`, dal gruppo 6 una delle fonti
di `sources/`, sezione «Fonti AIS (dal 12/2026)»). aisstream non crea più chiavi e
chiude il 31/12/2026, quindi Render non ha una chiave aisstream sua: ha la stessa della VM, usata a staffetta (sezione
qui sopra; la copia *Chiavi su Render*). Con `OPENWATERS_REST=1` (già in `render.yaml`) il server chiede a Open Waters
`GET /v1/vessels` solo per le aree che le pagine stanno guardando:

- celle fisse da 10° × 10° (100 gradi quadrati, il massimo per le richieste anonime); una vista che ne copre più di 12
  (per esempio il mondo intero) chiede solo le 12 più vicine al suo centro: con Render la vista ampia mostra le navi della
  zona centrale, il resto avvicinandosi;
- al massimo una richiesta per cella ogni 60 s (`OPENWATERS_CELL_MS`) e 60 al minuto in tutto (`OPENWATERS_PER_MIN`; Open
  Waters ne permette 120 al minuto per indirizzo e Render condivide l'indirizzo); una cella non più guardata da 5 min non
  si chiede più; dopo un 429 un minuto di pausa;
- ogni nave arriva con l'ora vera della posizione (`seen`), solo se più recente di quella in memoria ed entro la sua
  conservazione (porta comune `admit()` di `sources/merge.js`: dal gruppo 6 una posizione di un'altra fonte entro 5 s è un
  doppione e non entra); per gli aggiornamenti incrementali conta come cambiata all'arrivo; i radiofari (AIS-SART, MOB, EPIRB) di Open
  Waters si ignorano, perché un dato vecchio di ore diventerebbe un allarme appena ricevuto; nelle risposte ha
  `src: 'ow'` (colonna `src` in coda di `fmt=2`) e la scheda scrive «Fonte: Open Waters AIS»;
- `OPENWATERS_TOKEN` (facoltativo, segreto, mai nei file): token personale gratuito da openwaters.io/ais/token/, da creare
  **senza** limitarlo a un indirizzo IP (Render cambia indirizzo); senza token valgono i limiti anonimi, che le celle
  rispettano. Gli stream di Open Waters (2 per token) restano per la VM (punto 88.1, da fare);
- stato in `openwaters` di `/api/status` (`ok`, `errors`, `lastError`, `active`, `cells`, `lastMin`, `pausedS`, `credits`);
  con Open Waters attivo `hasKey` e `connected` valgono per la pagina anche senza aisstream. Il riquadro «Stato del server»
  continua a dire «Manca la chiave di aisstream», che è vero.
- Attribuzione: nella mappa «Open Waters» con il link a openwaters.io/ais/ (corta: su telefono un'attribuzione su tre righe
  copriva la mappa sopra il pannello), dal gruppo 6 solo quando il server la dichiara attiva; le licenze delle fonti
  (Kystverket NLOD, AISHub, ricevitori volontari ODbL) nella riga «Fonte» della scheda di ogni nave arrivata da Open Waters
  e nella riga «Fonti» della legenda.
- Scia della nave aperta (Piano 88.4, sezione «Storico: memoria e traffico», paragrafo «Scia da Open Waters»):
  `/v1/vessels/{mmsi}/track` quando la scia locale è corta, con un budget suo di 20 richieste al minuto: con le 60 delle
  celle sono al più 80 delle 120 al minuto per indirizzo che Open Waters concede agli anonimi, contate insieme su
  `/v1/vessels`, `/track` e gli altri endpoint. La pausa è condivisa: un 429 (o un 403 senza token) di una scia ferma per un
  minuto anche le celle, e viceversa (un 401 o 403 con il token: 10 min). Gli errori della scia non cambiano lo stato
  della fonte né `lastError` (hanno i loro contatori in `openwaters.tracks`), salvo il token rifiutato: un 401 (o 403 con il
token) di una scia mette la fonte in `paused` con il motivo («token rifiutato (401): controlla OPENWATERS_TOKEN») in
`sources.openwaters.error`, come per le celle. Su Render l'indirizzo è condiviso con altri
  servizi, quindi i 429 possono arrivare prima: la pausa è voluta. L'attribuzione che Open Waters manda con la scia va nella
  riga «Scia» della scheda e, finché la scia mostrata ha punti suoi, Open Waters resta fra le fonti citate sulla mappa.

`config.js` contiene l'elenco nell'ordine VM, poi Render:

```js
window.BOATRADAR_APIS = [{"url":"https://boatradar.130-61-10-20.sslip.io/api","name":"VM Oracle","sleeps":false},{"url":"https://boatradar-xxxx.onrender.com/api","name":"Render","sleeps":true}];
window.BOATRADAR_API = window.BOATRADAR_APIS[0].url;
```

La pagina usa il primo indirizzo e passa da sola al successivo quando il primo non risponde (vedi
«Passaggio automatico nella pagina» qui sotto).

**Non impostare `VM_HOST` (né `API_HOST`) finché la VM non esiste e non risponde.** Con il secret
impostata `config.js` mette la VM al primo posto anche se non c'è: ogni scheda nuova la prova due volte
(fino a circa 20 s senza navi del mondo se l'indirizzo non risponde) prima di passare a Render, ogni scheda
su Render ci riprova ogni 5 min e *Deploy backend* fallisce a ogni esecuzione. Finché c'è solo Render imposta
solo `RENDER_HOST`: `config.js` avrà una sola voce e la pagina userà Render direttamente. Senza nessuna variabile `config.js` resta un
commento e la pagina mostra solo il Baltico. Se `API_HOST` (o il nome sslip.io di `VM_HOST`) e
`RENDER_HOST` sono lo stesso indirizzo, in `config.js` resta una sola voce, quella della VM. Un valore
che non è un nome di host (per esempio con spazi o virgolette, una porta fuori da 1-65535, o
`https://` in `VM_HOST`, che *Deploy backend* usa per ssh così com'è) fa fallire il workflow
*GitHub Pages* con un messaggio che riporta il valore inserito, invece di finire nella pagina.

### Passaggio automatico nella pagina

`boatradar.html` legge l'elenco con `apiList` e sceglie il server con `createFailover` (entrambe in
`public/ais-logic.js`, con `networkDown`; test in `test/backend-pagina.test.js` e `test/pagina-backend.test.js`):

- Decide **solo la richiesta della vista** (`/api/locations?bbox=…`): errore di rete, risposta non ok
  (per esempio 503) o nessuna risposta entro 8 s. `/api/status`, `include=`, `/api/vessel` e la ricerca
  vanno al server attivo, ma un loro errore non fa cambiare server.
- **Niente passaggio per un errore isolato della VM.** Dalla VM (`"sleeps":false`) la pagina passa a Render
  solo dopo **due errori di fila** della vista: dopo il primo riprova la VM dopo 3 s (riga di stato «Mondo:
  server non raggiungibile, riprovo tra 3 s (ora solo Baltico)»). Una risposta in mezzo azzera il conto.
- **Rete dell'utente assente.** Un errore della vista senza nessuna risposta (errore di rete o nessuna risposta
  entro 8 s) non conta quando il browser dice di essere offline (`navigator.onLine` falso) oppure quando nello
  stesso giro anche la richiesta al Baltico (Digitraffic, un altro sito) fallisce con un errore di rete. Il
  Baltico vale come prova solo se ha risposto negli ultimi 2 min: se Digitraffic è bloccato dalla rete
  dell'utente, o la rete manca da più di 2 min, gli errori contano di nuovo e la pagina può passare a Render.
  Una risposta di errore della VM (per esempio 503) conta sempre, anche con il browser offline: una risposta
  dice che la rete c'è. Gli errori che non contano non avvicinano al passaggio e fanno riprovare lo stesso
  server con un'attesa crescente a parte (3, 5, 10, 20, 40, poi ogni 60 s), azzerata da una risposta; quando
  la rete torna (evento `online` del browser) la pagina riprova subito. La richiesta al Baltico ha 15 s, poi
  si annulla e il giro va avanti senza. Quando il server ha già il Baltico (Digitraffic fra le sue fonti, gruppo
  6) la pagina non lo chiede: un errore di rete della vista in quel giro non conta e al giro dopo la pagina
  rilegge il Baltico, usando come prova della rete l'ultima vista riuscita (`balticWitnessAt`, valida 2 min).
  Caso raro: con Digitraffic bloccato dalla rete dell'utente (adblock, firewall) e la VM morta, il passaggio a
  Render arriva dopo circa 2 min e 20 s invece che subito; nel frattempo la pagina dice «nessun dato» e riprova.
- Dopo il secondo errore di fila la VM si riprova dopo 5 s, poi 10, 20, 40 e al massimo 60 s; con due
  server nel frattempo la pagina passa subito all'altro, con un server solo mostra il Baltico e «riprovo
  tra N s».
- **Render che si sveglia**: l'avvio parte al primo errore di Render se la pagina non lo sente (né errori né
  risposte) da 15 min, o non l'ha mai sentito: dopo 15 min senza visite si addormenta davvero. Finché non
  risponde, per 90 s da quel primo errore la pagina resta su di lui (riga di stato «Mondo: server di riserva
  in avvio, circa un minuto…»), e in quel periodo la richiesta della vista a Render ha **45 s** invece di 8
  (Render tiene le richieste finché il servizio non è pronto); intanto gli altri giri non ne aprono altre.
  Dopo, se non ha ancora risposto, torna a provare la VM. Se Render ha sbagliato o risposto da poco è sveglio
  e un suo errore fa passare subito: con **entrambi i server giù** la riga di stato dice quindi «Mondo:
  server non raggiungibile, riprovo tra N s (ora solo Baltico)» e non più «in avvio». La stessa regola vale
  con **un solo server che dorme** (solo `RENDER_HOST`): «in avvio» al primo errore dopo 15 min senza
  contatti, poi «riprovo tra N s».
- Quando il server attivo non è il primo dell'elenco, la riga di stato finisce con «server di riserva
  (Render)».
- **Ritorno alla VM.** Mentre è su Render (o su un altro server che non è il primo), ogni 5 min
  (`PRIMARY_RECHECK_MS` in `boatradar.html`) la pagina prova la VM con una sola richiesta della **stessa
  vista** del giro (`/api/locations?bbox=…`, uguale per tutti e servita dalla cache della VM; timeout 8 s), a
  parte dal giro: la mappa continua con Render. Se la VM risponde con l'elenco delle navi, dal giro successivo
  la pagina torna alla VM e lo ricorda in `sessionStorage`. Un elenco **vuoto** vale solo se anche
  `/api/status` della VM dice `hasKey` e `connected` (una VM appena ripartita o senza chiave risponde con zero
  navi): una richiesta in più solo in quel caso. Se non risponde o risponde con un errore, la pagina resta su
  Render senza segnalare errori e riprova dopo un altro intervallo. Mai più di una prova in corso.
- **Scheda nascosta** (in secondo piano o con lo schermo spento, finché il browser la tiene attiva) su Render:
  i giri non chiedono nulla a Render (né la vista né `/api/status`), la mappa resta com'era e continua solo la
  prova della VM. Quando la scheda torna visibile su Render riparte subito un giro normale; se l'ultima prova è
  finita da almeno 60 s e l'intervallo non è raddoppiato (VM che oscilla, sotto), la pagina prova prima la VM
  e aspetta la risposta (al massimo 8 s) prima di chiedere la vista: se la VM risponde, la vista del giro è
  la risposta della prova (nessun secondo download). Il Baltico non aspetta la prova.
- **VM che oscilla.** Se la VM ricade entro 10 min da un ritorno con la prova, l'intervallo delle prove
  raddoppia: 5, 10, 20 e al massimo 40 min. Dopo 30 min di VM senza ricadute torna a 5 min.
- Il server attivo resta per la **sessione della scheda** (`sessionStorage`, chiave `boatradar:api`):
  ricaricando la scheda su Render la pagina prova **subito** la VM (sempre, anche entro 60 s) e aspetta la
  risposta (al massimo 8 s) prima della prima vista: se la VM risponde si riparte dalla VM, con la sua
  risposta come prima vista, altrimenti da Render. Una scheda nuova riparte dalla VM.

**Quota di Render.** Una VM che risponde non fa mai passare la pagina a Render: si cambia solo dopo due
errori di fila della vista, e non per un buco di rete dell'utente. Una scheda passata a Render ci resta al
massimo circa 5 min dopo che la VM è tornata in linea, **anche se è nascosta** (con lo schermo spento
alcuni browser rallentano i giri fino a uno al minuto: qualche decina di secondi in più); una scheda
nascosta su Render non gli chiede nulla, e se il browser la ferma del tutto alla riapertura la prima
richiesta è la prova della VM (se l'ultima è di almeno 60 s prima). Il traffico di Render dopo un guasto
della VM è quindi quello dei minuti del guasto passati con la scheda in primo piano, al massimo circa 5 min
per scheda aperta dopo il ritorno della VM (vista mondo: circa 5 MB, sotto). Se la VM oscilla, ogni
ricaduta lascia la scheda su Render fino a 10, 20 o 40 min (vista mondo: fino a circa 37 MB per scheda a
ricaduta) invece di farla rimbalzare ogni 5 min. La prova pesa sulla VM, non su Render: una vista ogni
5 min per ogni scheda che sta su Render (vista mondo: 227,5 KB gzip, circa 2,7 MB all'ora, dai 10 TB della VM). Con la
quota di 5 GB al mese (sotto) non serve chiudere e riaprire le schede dopo un guasto; per tornare subito
alla VM basta ricaricare la scheda (prova immediata).

#### Le mie navi: traffico di include=

Le navi salvate in «Le mie navi» (lotto B, punto 26, al più 49) vanno sempre nella richiesta `include=` del giro, anche a
scheda chiusa, insieme alla nave selezionata (al più 50 MMSI, il tetto del server); `include=` è fuori dalla cache e va al
server attivo come la vista. Con 49 navi la risposta GeoJSON pesa circa 3 KB gzip a giro (un giro ogni 15 s): circa
0,7 MB all'ora per scheda in primo piano, sulla VM o, durante un guasto della VM, su Render (con la quota di 5 GB al mese
sono circa 7.000 ore di scheda; senza preferite `include=` c'è solo con la scheda di una nave aperta, come prima). A
scheda nascosta i giri non chiedono niente a nessun server; solo con una regola di avviso attiva e le notifiche di
sistema permesse (punto 28) `alertTick` chiede ogni 60 s `include=` delle mie navi e **solo alla VM** (mai a Render, mai la
vista): circa 0,2 MB all'ora per scheda nascosta con 49 navi, dai 10 TB della VM. «Solo le mie navi» (filtro della sola
pagina) toglie vista e Baltico: resta solo `include=`. Preferite, regole e storico degli avvisi stanno nel browser
(`localStorage`): il server non sa niente di chi segue quali navi. Anche le zone del punto 47 (lotto B, media-4) e i loro
avvisi stanno solo nel browser e non aggiungono traffico: le navi di una zona sono quelle della vista già chiesta (scope
«navi nella zona», solo con la zona nella vista) o le mie navi di `include=` (anche a scheda nascosta con `alertTick`).

Gruppo 5, lotto B (punti 79, 39, 59): con il **risparmio dati** acceso (`localStorage['boatradar:risparmio']`, spento di
default; proposto una volta per sessione se il browser dice `saveData` o una rete 2G) la pagina non chiede niente senza un
tocco: niente giri periodici, niente giro spostando la mappa, tornando sulla scheda o al ritorno della rete, niente navi
sparite, oggetti e copertura a ogni spostamento o tornando sulla scheda, niente dati statici del Baltico ogni 10 min (mai
neanche a scheda nascosta, col risparmio spento); un tocco su «Aggiorna quest'area» fa un giro. Restano solo il primo giro all'apertura,
`alertTick` delle regole di avviso scelte dall'utente (~0,2 MB all'ora, solo alla VM) e le tile della mappa (scaricate da
Leaflet, dalla cache del browser quando può): meno traffico anche sulla quota di Render. Viste salvate e unità di misura
stanno solo nel browser (`localStorage['boatradar:viste']`, `['boatradar:unita']`): nessuna richiesta e niente sul server.

### Compatibilità fra pagina e server (tipi di nave del lotto A, formato del lotto C)

La pagina su Pages si aggiorna appena il commit è pubblicato; la VM e Render solo con il loro deploy, e una scheda
aperta tiene la pagina vecchia finché non si ricarica. Per un po' possono quindi parlarsi versioni diverse. Il filtro
vale sempre anche nella pagina (`passesFilter` su ogni risposta), quindi la mappa non mostra mai navi che il filtro
esclude; il rischio è solo che il server ne tolga qualcuna che il filtro vorrebbe. Ogni risposta della vista dice in
`filter` il filtro che il server ha applicato: se è diverso da quello mandato (chiavi che il server non conosce), dal
giro dopo la pagina nuova manda a quel server solo i campi applicati uguali (`acceptedFilterKey`, campo per campo) e il
resto lo applica da sola; un server ripartito o aggiornato (`boot` diverso) riceve di nuovo il filtro intero. «Vecchio»
qui sotto = prima dei lotti A e C (sette categorie, solo GeoJSON); «nuovo» = con entrambi.

| Pagina | Server | Cosa succede |
|---|---|---|
| nuova (nove categorie, `fmt=2`) | vecchio | **Formato:** il server ignora `fmt`, `dim`, `since` e `boot` e risponde ogni volta con il GeoJSON completo (`decodeLocations` lo legge); niente `X-Server-Time` né stato nella risposta, quindi `/api/status` a ogni giro come prima; niente `length`, `cls` né `dim` nella vista: simboli a grandezza fissa e sagoma solo per la nave selezionata se `include=` porta le dimensioni (dal server vecchio no). **Tipi:** il server non conosce `highspeed`, `tug` e `authority` e li scarta: con `types=cargo,tug` risponde con `filter: types=cargo`, quindi solo al primo giro mancano rimorchi, piloti e servizi; dal giro dopo la pagina non gli manda più `types` (`acceptedFilterKey`) e filtra da sola (a zoom mondo la vista diventa un campione di tutti i tipi: «M di N nei dintorni»). Se nessuna chiave è nota (`types=tug,authority`) il server non filtra e la pagina filtra da sola. `types=…,other` senza `highspeed` torna uguale (per lui `other` comprende anche le unità veloci): lo accetta e la pagina toglie le unità veloci. |
| vecchia (sette categorie, GeoJSON) | nuovo | **Formato:** senza `fmt` il server risponde con il GeoJSON di prima, in più `length` e `cls` (la pagina vecchia li ignora). **Tipi:** la pagina vecchia manda `service`: il server nuovo lo legge come `tug` + `authority` e, con `service` nella richiesta, `other` comprende anche le unità veloci come prima (`legacyTypes`). Senza `service` (es. `types=cargo,other`) il server nuovo non sa che la pagina è vecchia e le unità veloci (20-29, 40-49) mancano: la pagina vecchia non ha `acceptedFilterKey` (e `filter` torna uguale a quello mandato), quindi mancano finché non si ricarica. |
| nuova (storico, lotto A media-3) | senza `/api/track` e `/api/ghosts` | 404: niente scia (riga «Scia»: «non disponibile su questo server») e nessun nuovo tentativo fino alla prossima nave scelta; navi sparite: nota «Navi sparite non disponibili su questo server.» nella legenda e nessun'altra richiesta a quel server; nessun errore in console. Senza i dati di viaggio in `include=` (`destination`, `draught`, `eta`, `aisClass`) la pagina li prende come sempre da `/api/vessel`. |
| vecchia | con lo storico | proprietà in più in `include=` ignorate; `/api/track` e `/api/ghosts` mai chiesti |
| nuova (oltre le navi, lotto A media-4) | senza `/api/objects` e `/api/coverage` | nessun `alarms` né `cov` nella vista (nessun radiofaro attivo, nessun avviso «pochi segnali»); strati accesi → 404: nota «Strati non disponibili su questo server.» nella legenda e nessun'altra richiesta a quel server. Da GitHub Pages il 404 di un server di prima della revisione del lotto A non ha CORS e arriva come errore di rete: dopo 2 errori di rete di fila sullo stesso endpoint (con la rete dell'utente presente e la vista riuscita) la pagina fa lo stesso (anche per `/api/ghosts`); i server nuovi rispondono a ogni `/api/…` sconosciuto con un 404 JSON con CORS |
| vecchia | con gli oggetti | `alarms` e `cov` della vista ignorati, `/api/objects` e `/api/coverage` mai chiesti; i radiofari di emergenza (MMSI 970/972/974), che prima comparivano come navi, spariscono dalla mappa della pagina vecchia finché non si ricarica |
| nuova (gruppo 5, lotto A) | senza diretta né `health` | niente `status.stream`: la pagina non apre mai la diretta (polling come prima); «Stato del server» dice «Il server non dà questi dati.»; niente `rep`/`approx`: niente puntini né «via ripetitore» |
| vecchia | con diretta e salute | colonne `rep` e `approx` in coda a `cols` ignorate; `status.stream` e `health` ignorati, `/api/stream` mai chiesto; le copie ritrasmesse entro 60 s da un fix diretto non spostano più le navi (meglio anche per lei) |
| nuova (gruppo 5) | Render (`STREAM_MAX=0`, `sleeps`) | mai la diretta: `/api/stream` 503 anche a mano |
| nuova (Piano 88.4, scia da Open Waters) | senza `ext` in `/api/track` | riga «Scia» come prima, nessuna riprova, Open Waters citato solo se lo dicono le fonti del server |
| vecchia | con la scia da Open Waters | la pagina vecchia riceve le righe di Open Waters in `rows` della risposta completa e le disegna, ma ignora `ext`: né la riga «Scia» né l'attribuzione citano Open Waters per quella scia (lo citano solo se Open Waters è già fra le fonti del server, come oggi su VM e Render) finché la scheda non si ricarica |
| nuova | nuovo | nessun problema: `filter` torna sempre uguale a quello mandato (la pagina scrive solo chiavi nuove, mai `service`; test in `test/filtri-logica.test.js`). Un filtro salvato dalla pagina vecchia (senza il marcatore `v=2`) con `other` viene letto con `highspeed` in più. |

Ordine consigliato: prima il deploy della VM e di Render (il server nuovo capisce anche la pagina vecchia, tranne il caso
`types=…,other` senza `service`), poi Pages. Il periodo misto dura al più fino al deploy dei due backend più il tempo in
cui una scheda resta aperta senza ricaricare.

Zone (punto 47, lotto B di media-4; solo pagina, nessun server coinvolto): due schede dello stesso browser con una pagina di
prima del punto 47 e una nuova condividono `localStorage`. La pagina vecchia non conosce le zone: `parseAlerts` di prima
scarta le regole con i tipi `enter`/`exit`/`cross` o lo scope `zone`, e `parseHistory` di prima scarta le voci di storico
con l'id che finisce in `:z…` (`mmsi:tipo:ora:<id zona>`). Basta che quella scheda salvi qualcosa (una regola, un avviso
nuovo nello storico, «Cancella lo storico») perché in `boatradar:avvisi` e `boatradar:storico-avvisi` restino solo le voci
che lei capisce: le regole di zona **e le voci di storico delle zone** si perdono. Le zone (`boatradar:zone`) restano.
Rimedio: ricaricare le schede aperte dopo la pubblicazione su Pages.

### Costi e quote di Render

Fonti: <https://render.com/docs/free> e <https://render.com/docs/outbound-bandwidth>, verificate il 26/11/2026.

| Voce | Workspace Hobby (0 $/mese) |
|---|---|
| Ore dei servizi Free | 750 al mese |
| Minuti di build | 500 al mese |
| Traffico in uscita | 5 GB al mese, **condivisi da tutti i servizi del workspace** |
| Oltre i 5 GB, con un metodo di pagamento | 0,15 $/GB |
| Oltre i 5 GB, senza metodo di pagamento | Render sospende **tutti** i servizi Free del workspace fino a fine mese |

Quanto consuma una scheda aperta (misura con `node --expose-gc tools/carico.js --navi 30000`, 26/11/2026,
stesse navi di `docs/prestazioni.md`): la vista mondo restituisce 5979 navi (il massimo è 6000,
`MAX_FEATURES` di `server.js`), **227,5 KB gzip** per risposta. La pagina la richiede ogni 15 s
(`REFRESH_MS` di `boatradar.html`), cioè 240 volte all'ora:

- vista mondo: 227,5 KB × 240 ≈ **56 MB all'ora** per scheda, circa 1,3 GB al giorno;
- vista porto (Rotterdam, 1427 navi, 53,2 KB gzip): circa 13 MB all'ora.

**Con Render come unico server, circa 90 ore di una scheda aperta sulla vista mondo esauriscono la
quota di 5 GB del mese** (meno di 4 giorni di una sola scheda lasciata aperta, o una sera con una
ventina di schede). Il conto non include intestazioni HTTP, `/api/status` e le richieste in più
quando si sposta la mappa, quindi il consumo reale è un po' più alto; la quota è anche condivisa con
gli altri servizi del workspace. La VM Oracle include invece 10 TB al mese. Per questo **la VM resta
il server principale e Render la riserva**: Render va usato per brevi periodi, quando la VM non
risponde, e senza metodo di pagamento il superamento lo spegne fino al mese successivo.

**Dopo il lotto C (punti 21, 66, 56; misura del 29/11/2026, `tools/carico.js --formato 2`, `docs/prestazioni.md`,
«Aggiornamenti incrementali").** La pagina chiede la vista nel formato compatto `fmt=2`: vista mondo **136,6 KB gzip**
invece di 254,8 (32,8 MB all'ora per scheda in primo piano), vista porto 30,6 KB invece di 57,8 (7,3 MB all'ora); lo
stato del server arriva con la vista (niente `/api/status` dopo il primo giro), gli spostamenti dentro la vista chiesta
non fanno richieste e **una scheda nascosta non chiede nulla a nessun server**. Con Render come unico server la quota di
5 GB vale quindi **circa 150 ore di una scheda in primo piano sulla vista mondo** (la vista mondo è sempre un campione di
6000 navi: resta completa a ogni giro); le pagine vecchie (GeoJSON) restano a circa 90 ore. Le viste senza campione (porto,
regione) dopo il primo giro ricevono solo i cambi (`since=`, fase C2): con il 5 % delle navi cambiate fra due giri il
delta del porto pesa 2,1 KB invece di 30,3 (6,9 %), quello di una regione come l'Europa (5203 navi) 6,0 KB invece di 108,3.
Con dati veri la quota delle navi cambiate in 15 s è più alta (una nave in moto trasmette ogni 2-10 s, una ferma ogni
3 min): nel caso peggiore, tutte cambiate, il delta pesa come la completa (più una risposta completa all'ora; in una
vista stretta di un porto affollato fino al 114 % per le navi del riquadro esterno, `docs/prestazioni.md`). La vista
porto vale quindi da circa 680 ore (tutte cambiate) a molte migliaia (porto fermo).

### Creare il servizio su Render (una volta sola)

1. Crea una **seconda chiave** su <https://aisstream.io>, diversa da quella della VM. aisstream accetta
   una sola connessione per chiave. Con la stessa chiave sui due server le connessioni si chiudono a
   vicenda e nessuno dei due riceve dati con continuità.
2. Su <https://dashboard.render.com>: **New → Blueprint**, collega la repo `lorenzomp7/BoatRadar` e
   come branch scegli **`main`**: `render.yaml` deve essere già su `main` (fai prima il merge), perché
   Render legge il Blueprint dal branch scelto e poi si aggiorna solo da quello (`branch: main`).
   Poi Render chiede il valore di `AISSTREAM_KEY` (lo chiede solo a questa prima
   creazione; per cambiarlo dopo: servizio → *Environment*). Incolla lì la seconda chiave: non va mai
   nel file né nella repo.
3. Alla fine del primo deploy Render mostra l'indirizzo del servizio, per esempio
   `https://boatradar-xxxx.onrender.com`. Controlla che `https://boatradar-xxxx.onrender.com/api/status`
   risponda con `"hasKey":true`.
4. Su GitHub, in **Settings → Secrets and variables → Actions → Variables**, aggiungi
   `RENDER_HOST` = `boatradar-xxxx.onrender.com` (anche con `https://` e `/` finale va bene). Poi lancia
   il workflow *GitHub Pages* da **Actions → Run workflow**: un cambio di variabile non lo fa
   partire da solo.

Dopo, Render si aggiorna da solo a ogni push su `main` che tocca un file dell'immagine
(`buildFilter` di `render.yaml`). Non serve nessun secret su GitHub per Render.

### Cambiare l'ordine o spegnere un backend

- **Ordine**: è in `backends()` di `tools/config-pages.js` (prima la VM). Per mettere Render per primo
  inverti i due `list.push` e aggiorna il test `test/backend.test.js`. Per usare solo Render basta
  spegnere la VM come sotto.
- **Spegnere la VM**: togli il secret `VM_HOST` e la variabile `API_HOST`. Così si ferma anche *Deploy backend*.
  Poi rilancia *GitHub Pages*. Il container sulla VM resta acceso finché non lo fermi
  (`sudo docker compose -p boatradar -f /opt/apps/boatradar/deploy/compose.yml down`), e intanto
  usa la sua chiave aisstream.
- **Spegnere Render**: togli la variabile `RENDER_HOST` e rilancia *GitHub Pages*. Poi su Render:
  servizio → *Settings* → **Suspend Service**, per non consumare ore e non tenere aperta la sua
  connessione aisstream.

Un server che risponde ma non ha la chiave (`"hasKey":false` in `/api/status`) conta come
funzionante: la richiesta della vista riesce (senza navi). La pagina resta su quel server e mostra solo
il Baltico, senza passare all'altro.
In quel caso sistema la chiave di quel server, oppure toglilo come sopra.

## Servizi esterni della scheda (Open-Meteo, OpenSeaMap, Natural Earth, UN/LOCODE)

Gruppo 5, lotto C (UN/LOCODE: Piano 37 e 69). Nessuno passa dal server (né dalla VM né da Render) e nessuno vuole una
chiave: costi 0 €.

- **Open-Meteo** (meteo e onde, punto 51): `api.open-meteo.com/v1/forecast` e `marine-api.open-meteo.com/v1/marine`
  chiesti dal browser di chi apre la scheda. API gratuita solo per uso **non commerciale** (BoatRadar lo è: niente
  abbonamenti né pubblicità; se diventasse commerciale servirebbe il loro abbonamento), limiti per indirizzo IP: meno di
  10.000 chiamate al giorno, 5.000 all'ora, 600 al minuto (avvertono che dagli IP condivisi di piattaforme come Render si
  viene limitati prima: per questo non passa dal server). Dati CC BY 4.0: la scheda mostra «Dati meteo: Open-Meteo.com (CC
  BY 4.0)» con il link accanto ai dati. Cosa ricevono: solo il centro della cella di 0,25° della nave (circa 28 × 20 km),
  mai la posizione esatta né l'MMSI. Quanto: 2 chiamate per cella ogni 30 min al più, solo con la scheda aperta e
  visibile, 600 ms dopo la scelta (una persona che apre 30 navi in un minuto fa 60 chiamate, un decimo del limite al
  minuto). Un errore o un esito parziale non si riprova per 5 min; dopo un 429 la pagina non chiede più niente a
  Open-Meteo per 10 min. Con il risparmio dati il meteo resta: parte solo aprendo una scheda.
- **OpenSeaMap** (segnali nautici, punto 53): tile `tiles.openseamap.org/seamark/{z}/{x}/{y}.png`, dati CC BY-SA 2.0
  («© OpenSeaMap contributors» nell'attribuzione della mappa). Solo con l'interruttore acceso (spento di default) e da zoom
  9, dal browser dell'utente, senza scaricamenti in blocco. La loro politica d'uso delle tile non è nel sorgente e il wiki
  (`wiki.openseamap.org`) non era raggiungibile: uso prudente come la politica delle tile di OpenStreetMap; **da rileggere**
  quando il wiki è raggiungibile.
- **Natural Earth** (mari e porti, punto 50): pubblico dominio, file nella repo (`vendor/naturalearth/`, provenienza e
  SHA-256 nel suo README). Servito da Pages e dalla VM (con un giorno di cache e `?v=` dallo SHA-256 nella pagina); su
  Render solo se la pagina è aperta da Render. Banda di Pages: ~70 KB con gzip alla prima scheda di ogni visitatore
  (poi dalla cache del browser), molto sotto il limite morbido di 100 GB al mese. Dalla VM (o da Render) arriva senza
  gzip, 175 KB: `server.js` serve i file di `ASSETS` così come sono; la pagina normale sta su Pages. Una VM non ancora aggiornata risponde
  404 a `mari.json`: «Dove si trova» dice «non disponibile» finché non arriva il deploy (da Pages c'è sempre).
- **UN/LOCODE** (porti di destinazione, Piano 37 e 69): elenco dei porti dell'UNECE dal pacchetto datasets/un-locode a un
  commit fissato, ridotto in `vendor/unlocode/porti.json` (provenienza, SHA-256 e comando nel suo README). Licenza **non
  chiara**: i termini del sito UNECE permettono l'uso personale e non commerciale senza ridistribuzione, il piè di pagina
  dello stesso sito dice che gli standard UN/CEFACT sono CC BY 4.0, la GPL-3.0 del repository vale per il codice; scelta di
  Lorenzo dell'11/12/2026: usarlo con l'attribuzione («Porti: UN/LOCODE (UNECE)» sotto la riga del porto, `ATTRIBUTION.txt`
  nell'immagine Docker e su Pages). Se l'UNECE dicesse di no, si toglie come detto nel README (5 posti): la scheda dice
  «Elenco dei porti non disponibile ora.» e il resto resta. Servito da Pages e dalla VM come `mari.json` (un giorno di cache
  e `?v=` dallo SHA-256). Banda di Pages: ~174 KB con gzip alla prima scheda con una destinazione che non sia rumore
  («FOR ORDERS», «AT SEA»…) di ogni visitatore (poi dalla cache del browser); dalla VM 328 KB senza gzip. Anche con il
  risparmio dati, come il meteo: parte solo aprendo una scheda, una volta per pagina. Nessun dato della nave lascia la
  pagina: il confronto con la destinazione si fa nel browser. Costi 0 €. Una VM non ancora aggiornata risponde 404: «Elenco dei porti non disponibile
  ora.» finché non arriva il deploy (da Pages c'è sempre). Un porto trovato per nome che non torna si mostra come «Forse
  <porto>, a N NM: potrebbe essere un altro porto con lo stesso nome.», senza le righe «Distanza» e «Arrivo stimato» né
  linea; un'ETA dichiarata lo conferma solo se la velocità necessaria è fra 6 e 25 kn e vicina (±35 %) a quella della
  nave e nessun porto del paese o dello stato di un omonimo è più vicino alla nave (terza revisione): regole e limiti in
  `vendor/unlocode/README.md`, «Cosa mostra la scheda» e «Limiti noti».

## Comandi utili sulla VM

```bash
ssh -i chiave.key ubuntu@IP
sudo docker ps                                  # container attivi
sudo docker logs -f <app>                       # log di un'app
sudo docker compose -p <app> -f /opt/apps/<app>/deploy/compose.yml restart
```
