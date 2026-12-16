# Wikidata: identità delle navi (Piano 107)

`navi.json` alimenta il riquadro «Identità» della scheda nave: anno di entrata in servizio, cantiere, proprietari attuali, porto
di registro e foto di Wikimedia Commons con autore e licenza, solo ciò che c'è già in Wikidata, con fonte e link alla voce. Lo
genera `tools/wikidata-navi.js`, lanciato ogni settimana dal workflow `.github/workflows/wikidata-navi.yml`; il server lo legge
una volta all'avvio (`WIKIDATA_FILE`, stringa vuota = spento) e la pagina non lo scarica: i dati arrivano da `/api/vessel`
(`wikidata`). Nessuna chiamata a Wikidata dal server né dal browser (la foto sì, da Commons, solo scheda aperta e senza risparmio dati).

## Fonte e licenza

- I dati di Wikidata sono CC0 (nessun diritto riservato): https://www.wikidata.org/wiki/Wikidata:Data_access
- Le foto di Commons hanno la loro licenza: lo script legge autore (`Artist`) e licenza (`LicenseShortName`) con l'API di Commons
  e scarta le foto senza licenza; la scheda scrive «Foto: <autore>, <licenza>, Wikimedia Commons» con il link al file.
- Policy di Wikimedia: `User-Agent` informativo con contatto (`BoatRadar/<versione> (https://github.com/lorenzomp7/BoatRadar)`,
  la repo come contatto, nessuna email), dopo un 429 si aspetta `Retry-After`, richieste in POST con `Accept` JSON.
- Proprietà: P587 MMSI, P458 IMO, P127 proprietario (con rango e P582 data di fine: i proprietari terminati o deprecati si
  scartano, si tengono tutti gli attuali), P729 entrata in servizio, P176 costruttore, P532 porto di registro, P18 immagine.

## Formato

`{ "v": 1, "generated": ISO, "source", "s": [testi: cantieri e porti], "w": [[numero Q, nome]] proprietari, "f": [[file, autore, licenza]] foto,
"n": [[numero Q, mmsi|0, imo|0, anno|0, cantiere (indice di s)|-1, proprietari ([indici di w])|0, porto (indice di s)|-1, foto (indice di f)|-1]] }`,
una voce per riga, ordinate per numero Q; gli zeri e i -1 finali si tolgono. Un MMSI o un IMO su due voci diverse è ambiguo e non
si usa. Tetto di 10 MB (circa 6,5 MB per 100.000 voci), controllato dallo script e da un test; il file non si riscrive se i dati
sono uguali (salvo `generated`). Il file nella repo parte vuoto e valido: fino alla prima esecuzione del workflow la sentinella
apre l'issue «dati Wikidata non aggiornati» (voluto: ricordati di lanciare il workflow).

## Comando

`node tools/wikidata-navi.js` (opzioni: `--out`, `--endpoint`, `--commons`, `--lotto` 5000, `--pausa` 1000, `--min-mmsi` 30000, `--ora`).
Una query a lotti (sottoquery con `LIMIT`/`OFFSET`); su timeout o 5xx il lotto si dimezza fino a 500. Sotto `--min-mmsi` MMSI o oltre
il tetto l'uscita è 1 e il file di prima resta com'è. Nessuna chiave.

## Come toglierlo

`WIKIDATA_FILE=` vuoto per spegnerlo, oppure togli `vendor/wikidata/`, il workflow e lo script.
