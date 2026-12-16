---
name: sicurezza-privacy
description: Passaggio di sicurezza (CWE) e privacy (GDPR) su un diff di BoatRadar; lo usa il Reviewer.
---

# Sicurezza e privacy

Metodo ispirato a facebookresearch/secpriv-skill (licenza MIT, commit cbda04e); testo riscritto.

Si applica al diff in 5 fasi, nell'ordine. Il risultato va nella sezione «Sicurezza e privacy» della risposta del Reviewer.

## Inventario dei dati personali e delle chiavi

1. **Chiave aisstream** (`AISSTREAM_KEY`): solo nei secret di GitHub, nella `.env` scritta da «Deploy backend» sulla VM e in
   Render con `sync: false`; in locale `aisstream-key.txt` (ignorato da git e da `.dockerignore`). Mai in file, log,
   risposte API (`/api/status` dà solo `hasKey`) o pagina.
2. **Chiavi di fonti AIS**: `OPENWATERS_TOKEN`, `BARENTSWATCH_CLIENT_ID` e `BARENTSWATCH_CLIENT_SECRET`, come la chiave aisstream.
3. **Chiavi di deploy della VM**: `VM_SSH_KEY` (privata, solo secret; il cancello GateVM la limita a BoatRadar). Con lei
   l'indirizzo della VM `VM_HOST`: secret nei workflow (già controllato da `test/backend.test.js`), ma `pages.yml` lo scrive
   nel `config.js` pubblico come indirizzo sslip.io, quindi lì non è un'esposizione da segnalare. Poi le credenziali Oracle
   `OCI_CONFIG` e `OCI_API_KEY` di `crea-vm-oracle.yml`.
4. **Chiavi di deploy di Render**: `RENDER_API_KEY` (secret, usato da `chiavi-render.yml`, `render-info.yml`,
   `staffetta-render.yml`); `AISSTREAM_STANDBY_URL` contiene l'IP della VM, quindi `sync: false`.
5. **Posizioni delle navi**: dati AIS pubblici, ma una nave da diporto può ricondurre a una persona (GDPR). Stanno in
   memoria (30 min in moto, 6 h ferme), nelle scie (12 h) e nell'archivio SQLite sulla VM (navi, cambi e soste 365 giorni,
   passaggi 30 giorni, `archive.js`); escono da `/api/locations`, `/api/vessel`, `/api/nave/<mmsi>/storia` e `/viaggi`.
   Dal browser al server vanno: l'area della mappa, i filtri (nella query di `/api/locations`), gli MMSI delle navi
   preferite e della nave aperta (in `include=`) e il testo cercato. Restano solo nel browser (`localStorage`) i nomi dei
   proprietari scritti dall'utente (`owner:<mmsi>`), le unità e le viste.

Le chiavi si controllano anche con `scripts/controlla_segreti.py`; questa skill non lo sostituisce.

## Fase 1 – Contesto

Protezioni già presenti: elenco fisso ASSETS (nessun altro file della repo è raggiungibile), `cleanText` e `esc()` sui
testi AIS, `controlla_segreti.py` con la push protection, secret di GitHub, `sync: false` su Render, messaggi d'errore senza
percorsi.

Confini di fiducia. NON fidati: i messaggi AIS (nomi e destinazioni da terzi), i parametri delle richieste HTTP (`bbox`,
`q`, `include`…), le risposte delle fonti esterne (Open Waters, Digitraffic, BarentsWatch, Open-Meteo), l'URL della pagina.
Fidati: solo le costanti del codice e le variabili d'ambiente impostate dal deploy.

## Fase 2 – Flussi sorgente → destinazione

Per ogni flusso toccato dal diff, annotare lo stato del dato all'arrivo. Adeguato: hash con sale per record, aggregato con
k ≥ 5, cifrato con una chiave fuori dal codice. Non adeguato: dato grezzo, hash senza sale, base64 o esadecimale.

## Fase 3 – Categorie

Solo queste.

Sicurezza (20, con CWE): iniezione di comandi (CWE-78), SQL (CWE-89), di codice (CWE-94), XSS (CWE-79), attraversamento di
percorsi (CWE-22), SSRF (CWE-918), reindirizzamento aperto (CWE-601), deserializzazione (CWE-502), XXE (CWE-611),
segreto nel codice (CWE-798), segreti nei log (CWE-532), cifratura debole (CWE-327), casualità debole (CWE-338),
autenticazione assente (CWE-306), autorizzazione assente (CWE-862), CSRF (CWE-352), upload non limitato (CWE-434),
consumo di risorse non limitato (CWE-400), TLS non verificato (CWE-295), espressioni regolari catastrofiche (CWE-1333).

Privacy (10, con articolo GDPR): dati personali esposti in log o errori (art. 5(1)(f)), conservazione senza limite
(art. 5(1)(e)), più dati del necessario (art. 5(1)(c)), assenza di base giuridica (art. 6), terzi senza accordo (art. 28),
pseudonimizzazione debole (art. 4(5)), uso per uno scopo diverso (art. 5(1)(b)), misure di sicurezza insufficienti
(art. 32), trasferimento fuori dall'UE (artt. 44-49), cancellazione impossibile (art. 17).

Regola anti-doppione: un dato personale nei log (per esempio un'email) è solo privacy, art. 5(1)(f); CWE-532 vale solo per
segreti, token e credenziali.

## Fase 4 – Falsi positivi

- R1: nessun percorso concreto fino al problema: si scarta.
- R2: una protezione già presente lo neutralizza: si scarta.
- R3: in `test/` e nelle fixture si scartano segreti e dati personali finti (non gli errori di logica). Una chiave «finta»
  è solo un segnaposto ovvio (`YOUR_KEY`, `xxx…`, `<chiave>`, `changeme`); un valore con l'aspetto di una chiave vera
  (lunghezza e caratteri da chiave) scritto nel codice si segnala anche se è un esempio di prova.
- R4: valore letto da una variabile d'ambiente fidata (`process.env.AISSTREAM_KEY`, `${{ secrets.AISSTREAM_KEY }}`) o
  costante non segreta: si scarta come SORGENTE (non è un segreto scritto nel codice), ma non per la destinazione:
  `console.log(process.env.AISSTREAM_KEY)`, o un segreto messo in una risposta o in un log, si segnala comunque
  (CWE-532, o art. 5(1)(f) se è un dato personale).
- R5: il dato arriva con una trasformazione adeguata (Fase 2): si scarta.
- R6: stesso scopo per cui il dato è raccolto: si scarta.
- R7: mai scartati: chiave privata, token o password scritti per intero nel codice (in `test/` i campioni si costruiscono a
  pezzi, vedi AGENTS.md).

Soglia: sotto 0,8 di confidenza si scarta, senza citarla. La confidenza 0,8 è quanto sei sicuro che sia un problema reale (0,8 = quattro volte su cinque).

## Fase 5 – Segnalazioni

Ogni segnalazione ha `file:riga`, categoria, CWE o articolo GDPR, una frase sul problema e la correzione concreta. Se non ne
resta nessuna: «Nessun problema di sicurezza o privacy».
