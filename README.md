# BoatRadar

🇮🇹 Italiano · [🇬🇧 English](README.en.md)

Mappa live delle imbarcazioni in stile Flightradar24, con dati AIS aperti e gratuiti.

## Cosa fa

- **Tutto il mondo, da più fonti AIS**: il server unisce le posizioni di [aisstream.io](https://aisstream.io)
  (chiude il 31/12/2026: dal 1/1/2027 viene messo a riposo da solo), Open Waters AIS,
  Fintraffic / Digitraffic (Baltico) e BarentsWatch (Norvegia). Una nave ha una sola posizione, quella della fonte più
  recente. Le fonti senza credenziali restano spente senza errori; il Baltico funziona anche senza chiavi.
  Le fonti si scelgono con `AIS_SOURCES` ([deploy/README.md](deploy/README.md#fonti-ais-dal-122026)).
- **Mappa**: la pagina carica solo l'area visibile (da lontano un campione delle navi più importanti, avvicinandosi tutte).
  Le navi in movimento sono frecce sulla rotta, quelle ferme pallini; con lo zoom vicino compare la sagoma vera della nave
  (dimensioni AIS), con vettore di rotta, nomi e pile di navi sovrapposte. Movimento fluido e posizione stimata tra due
  segnali. Aggiornamenti in diretta (SSE) o a intervalli, con modalità «risparmio dati».
- **Ricerca** per nome, MMSI, IMO o nominativo su tutte le navi ricevute, anche fuori dalla mappa visibile, con ricerche e
  navi recenti.
- **Filtri**: per tipo (nastro rapido e pannello), movimento, velocità, ultimo segnale, stato di navigazione e carichi
  pericolosi, più «Solo le mie navi».
- **Scheda nave**: tipo, dimensioni, bandiera, IMO, MMSI, viaggio dichiarato (destinazione, ETA, pescaggio), porto di
  destinazione con linea indicativa sulla mappa, posizione e ora a bordo, mare o porto più vicino, navi vicine, meteo e mare
  (Open-Meteo), scia dei movimenti, navi sparite nelle ultime 48 h, viaggi e storico dei porti (con l'archivio sul server
  principale).
- **Le mie navi e avvisi**: preferite con nome e simbolo personali, avvisi (arrivo, partenza, destinazione, velocità,
  ricomparsa…) e zone disegnate sulla mappa (entra, esce, attraversa). Preferite, regole, zone e viste salvate restano
  nel browser.
- **Oltre le navi**: aiuti alla navigazione (AtoN), stazioni base, aerei di soccorso, radiofari di emergenza con avvisi,
  segnali nautici OpenSeaMap e copertura delle stazioni.
- **Preferenze**: unità di misura (nodi, km/h, mph; NM, km, mi; formato delle coordinate), link condivisibili, tastiera e
  lettori di schermo, telefono e computer.

La copertura dipende dalle stazioni AIS a terra delle fonti: ottima lungo coste, porti e stretti, scarsa in mare aperto
(lì servirebbe l'AIS satellitare, a pagamento).

## Proprietario della nave

La scheda di ogni nave guida in tre passi:

1. **Trova il proprietario**: copia l'IMO (o l'MMSI) e apre Equasis (o ITU MARS).
2. Incolli il nome del proprietario nel campo della scheda: resta salvato su quella nave (nel browser) e compare in cima
   ai dati.
3. Un clic cerca quel nome su OpenCorporates, Companies House, registro di Malta, altre navi in Equasis, web e notizie.

Sotto, a seconda della nave: siti sugli yacht, visura e Guardia Costiera per le barche italiane, società di
classificazione (Lloyd's Register, DNV, ABS, ClassNK, Bureau Veritas, RINA), VesselFinder e MarineTraffic, servizi a
pagamento. Il pulsante **📚 Registri** in alto elenca tutte le fonti anche senza scegliere una nave.

## Mappa VesselFinder

Il pulsante **🌍 VesselFinder** in alto passa alla mappa gratuita di VesselFinder (widget ufficiale, uso non commerciale),
centrata sulla stessa zona. Dalla scheda di una nave, **Mostra sulla mappa VesselFinder** la segue con la sua rotta.

## Online (gratuito)

- **Pagina**: GitHub Pages, <https://lorenzomp7.github.io/BoatRadar/>. Si aggiorna da sola a ogni push su `main`
  (workflow `.github/workflows/pages.yml`).
- **Server principale** (`server.js`): VM Oracle Cloud *Always Free* con Docker e Caddy, 0 €/mese, sempre accesa. Si
  aggiorna da solo a ogni push su `main` (workflow `.github/workflows/deploy-backend.yml`). Tiene in memoria le navi e,
  con `ARCHIVE_FILE`, un archivio SQLite di cambi, soste nei porti e viaggi.
- **Server di riserva** su Render Free (`render.yaml`), senza archivio: ruoli, costi e come cambiare backend in
  [deploy/README.md, «Due backend»](deploy/README.md#due-backend-vm-oracle-e-render).
- **Cancello di deploy**: la chiave SSH di ogni progetto pubblica solo quel progetto sulla VM. Il cancello è nella repo
  [lorenzomp7/GateVM](https://github.com/lorenzomp7/GateVM).

Configurazione, una volta sola: segui [deploy/README.md](deploy/README.md) per la VM, poi in
**Settings → Secrets and variables → Actions** aggiungi i secret `VM_HOST` (l'IP della VM: secret, mai nei file della
repo), `VM_SSH_KEY`, `AISSTREAM_KEY` e, per le altre fonti, i secret descritti in deploy/README.md (per esempio
`BARENTSWATCH_CLIENT_ID` e `BARENTSWATCH_CLIENT_SECRET`); in **Settings → Pages** scegli *GitHub Actions* come sorgente.
Il server risponde su `https://boatradar.<IP con i trattini>.sslip.io` e la pagina lo usa in automatico.

Finché il server non è configurato la pagina su Pages mostra solo il Baltico (dati aperti di Digitraffic, letti dal
browser).

## Avvio in locale

Richiede Node.js 22 o superiore (l'archivio SQLite usa `node:sqlite`).

```bash
npm install
node server.js
```

Poi apri http://localhost:8765.

Per le fonti con chiave imposta le variabili d'ambiente (per aisstream anche il file `aisstream-key.txt`, escluso da git):
`AISSTREAM_KEY`, `OPENWATERS_TOKEN`, `BARENTSWATCH_CLIENT_ID` e `BARENTSWATCH_CLIENT_SECRET`.
Le variabili facoltative del server sono elencate in [deploy/README.md](deploy/README.md#variabili-del-server-facoltative).

## Test

```bash
npm test
```

I test usano un finto aisstream e finte fonti locali: nessuna rete vera. Le misure di prestazioni sono in
[docs/prestazioni.md](docs/prestazioni.md); le app di tracciamento analizzate per confronto in
[docs/app-analizzate](docs/app-analizzate/README.md).

## Struttura

- `server.js`: stato in memoria, API (`/api/locations`, `/api/search`, `/api/vessel`, `/api/track`, `/api/status`, …) e
  diretta SSE.
- `sources/`: una fonte AIS per file (aisstream, Open Waters, Digitraffic, BarentsWatch) e regola di unione.
- `boatradar.html`, `public/ais-logic.js`: pagina e funzioni pure (modulo UMD, testato in Node).
- `archive.js`, `snapshot.js`, `track.js`, `objects.js`, `health.js`, `stream.js`: archivio, dati dopo il riavvio, scie,
  oggetti non-nave, salute del flusso, diretta.
- `vendor/`: Leaflet, mari e porti di Natural Earth, porti UN/LOCODE (con le rispettive licenze).
- `deploy/`, `render.yaml`, `Dockerfile`, `.github/workflows/`: pubblicazione.
- `AGENTS.md`: descrizione dettagliata dei moduli per chi sviluppa (anche con agenti di IA).
