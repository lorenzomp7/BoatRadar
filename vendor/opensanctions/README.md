# OpenSanctions: navi sanzionate o fermate (Piano 104)

`navi.json` dice alla scheda nave se una nave è nei dati di OpenSanctions (avviso «Nave sanzionata» o «Fermata in porto») e
alimenta il filtro rapido «Segnalate». Lo genera `tools/opensanctions-navi.js`, lanciato ogni giorno dal workflow
`.github/workflows/opensanctions-navi.yml`; il server lo legge una volta all'avvio (`OPENSANCTIONS_FILE`, stringa vuota = spento)
e la pagina non lo scarica mai: i dati arrivano da `/api/vessel` (`sanctions`) e dalla colonna `flg` di `/api/locations`.

## Fonte e licenza (letta il 16/12/2026)

- Dataset «Maritime-related sanctions», https://www.opensanctions.org/datasets/maritime/ (aggiornato ogni giorno; fonti fra cui
  Tokyo MoU, Paris MoU, Black Sea MoU, OFAC SDN, Unione europea, Regno Unito, ONU).
- Licenza: Creative Commons Attribution-NonCommercial 4.0 (CC BY-NC 4.0), https://www.opensanctions.org/licensing/. È un uso non
  commerciale: BoatRadar è un progetto personale senza ricavi né pubblicità. Se BoatRadar diventasse commerciale servirebbe una
  licenza di OpenSanctions o va tolto questo file.
- Download libero, senza account né chiave API (documentazione «bulk» di OpenSanctions): `https://data.opensanctions.org/datasets/latest/maritime/index.json`
  elenca i file e `maritime.csv` è quello che si legge. L'attribuzione è in `ATTRIBUTION.txt` (nell'immagine Docker) e in ogni
  avviso della scheda («Dati: OpenSanctions (CC BY-NC 4.0), uso non commerciale»).

## Formato

`{ "v": 1, "generated": ISO, "version": versione del dataset, "source", "c": [società], "n": [[mmsi|0, imo|0, "s"|"d", "AAAA-MM-GG"|"", [indici di c]|0, id]] }`,
una voce per riga, ordinate per id e motivo (`s` sanzione, `d` fermo in porto). `id` è quello della scheda
`https://www.opensanctions.org/entities/<id>/`. Il file non si riscrive se i dati sono uguali (salvo `generated` e `version`):
niente commit, niente deploy. Tetto di 4 MB, controllato dallo script e da un test.

## Colonne di `maritime.csv` (da confermare alla prima esecuzione)

Il parser legge le colonne **per nome** (`COLONNE` e `OPZIONALI` in `tools/opensanctions-navi.js`) e si ferma con
«colonne mancanti: …» se manca una delle obbligatorie: `id`, `schema`, `name`, `imoNumber`, `mmsi`, `topics`. I nomi sono quelli
delle proprietà FtM di OpenSanctions: **non erano verificabili dal sandbox** (data.opensanctions.org non si raggiunge), quindi alla
prima esecuzione vera del workflow vanno controllati e, se serve, corretti nella costante. Stesso discorso per i temi: la
sanzione è il tema `sanction` esatto, il fermo un tema con «detain» o «detention». Facoltative: `owner`/`ownerName` (società)
e `startDate`/`listingDate` (data del fermo); senza data la scheda dice «Fermata in porto» senza data.

Le società vengono solo da righe `Company` o `Organization` collegate per id alla nave: le persone e i nomi liberi non entrano mai.
Se il CSV non collega le navi alle società, il campo è vuoto e la scheda non mostra nessuna società.

## Come toglierlo

Togli `vendor/opensanctions/` e il workflow, `OPENSANCTIONS_FILE=` vuoto per spegnerlo senza togliere il codice.
