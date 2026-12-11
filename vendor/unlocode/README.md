# UN/LOCODE: porti di destinazione (Piano 37 e 69)

`porti.json` serve alla pagina per riconoscere il porto di destinazione dichiarato dalla nave («IT GOA», «ITGOA»,
«GENOVA») e dire nella scheda distanza in linea d'aria e tempo d'arrivo alla velocità attuale, con una linea indicativa
sulla mappa. È ricavato da UN/LOCODE, l'elenco dei codici dei luoghi di commercio e trasporto dell'UNECE, nella versione
del pacchetto [datasets/un-locode](https://github.com/datasets/un-locode) al commit
**15762f4972d79fe933635061b4c58a99f424cff9**, più i porti di Natural Earth v5.1.2 (pubblico dominio, gli stessi di
`vendor/naturalearth/`).

## Licenza

Situazione non chiara, detta anche in `ATTRIBUTION.txt` (copia identica di quello del pacchetto allo stesso commit):

- i termini del sito dell'UNECE (https://unlocode.unece.org/terms) permettono l'uso personale e non commerciale, senza
  diritto di ridistribuire o creare opere derivate;
- il piè di pagina dello stesso sito dice «All UN/CEFACT standards are free to use under CC By 4.0 license»;
- la licenza GPL-3.0 del repository datasets/un-locode vale per il suo codice, non per i dati, e i suoi manutentori
  suggeriscono a chi li usa di chiedere prima una conferma scritta all'UNECE.

Scelta di Lorenzo dell'11/12/2026: UN/LOCODE con attribuzione. La pagina cita la fonte sotto la riga del porto («Porti:
UN/LOCODE (UNECE)», con il link al sito) e `ATTRIBUTION.txt` va con il file nell'immagine Docker e su Pages. Se l'UNECE
chiarisse che la ridistribuzione non è permessa, il file si toglie (`porti.json`, `ATTRIBUTION.txt`, la riga di `ASSETS`
in `server.js`, la `COPY` del `Dockerfile` e le righe di `pages.yml`): la pagina senza il file dice «porto non
riconosciuto» e il resto della scheda resta com'è.

## File d'origine

| File | Byte | SHA-256 |
|---|---|---|
| `data/code-list.csv` di datasets/un-locode @ 15762f4 | 7.320.947 | `1dc3bf5baf762ae644ec4247fefcb58f92cb1720fa84170417d71598b77843f0` |
| `data/alias.csv` di datasets/un-locode @ 15762f4 | 2.729 | `7ad7c802d3411f4dd83d74323fdd85df2b09e6a85314cdc88a20ed9e09bffe93` |
| `ATTRIBUTION.txt` di datasets/un-locode @ 15762f4 | 1.522 | `f7f2c790135c2feabfa7d4d0974d0eecc3c1858f846f5514b8d7e8763a48e828` |
| `geojson/ne_10m_ports.geojson` di Natural Earth v5.1.2 | 279.075 | `c5a5028f5187a5e1b9fe7f0fab99804a8be7482099a2365d404fb7e9dd6b5457` |

## Comando

Controlla gli SHA-256 dei tre file di dati ed esce con errore se non tornano; uscita deterministica:

```
node tools/porti-locode.js                    # scarica i tre file da raw.githubusercontent.com
node tools/porti-locode.js --da cartella/     # con code-list.csv, alias.csv e ne_10m_ports.geojson già scaricati
```

Solo le righe con la funzione «porto» (1 al primo posto di Function) e non cancellate, una per codice (quella con le
coordinate, poi la più recente); coordinate in primi d'arco interi (la precisione della fonte); senza coordinate quelle
del porto di Natural Earth con lo stesso nome, se è uno solo nel riquadro del paese allargato di 1°; un porto è «grande»
se entro 15 km c'è un porto di Natural Earth (il numero è il suo `scalerank`, più basso = più importante). Alias: i nomi
alternativi della fonte, `alias.csv` e pochi nomi italiani e inglesi scritti a mano in `EXTRA_ALIASES` (GENOA, LEGHORN,
VENICE, NAPLES, SPEZIA, MARSEILLES, MARSIGLIA, ANVERSA, AMBURGO, LISBONA, PIREO).

Risultato: 12.288 porti (452 con la posizione da Natural Earth, 2.374 grandi; 5.279 scartati perché senza posizione),
103 alias; 314.594 byte, 170.988 byte con gzip -9 (da Pages arriva compresso; dalla VM no: `server.js` serve i file di
`ASSETS` senza gzip). SHA-256 `1a10dab649d788ad6b0a6f948f7bf51e069f2c41a30d5cde4e288a27fed835a2`, fissato in
`test/porti.test.js`. La pagina lo chiede solo aprendo la scheda di una nave con una destinazione, una volta, con `?v=`
uguale ai primi 12 caratteri dello SHA-256 (`PORTI_V` in `boatradar.html`): rigenerandolo vanno cambiati tutti e due.

## Limiti noti

- Alcuni porti importanti non hanno coordinate nella fonte né un porto di Natural Earth con lo stesso nome (Piombino,
  Felixstowe, Jebel Ali, Tanger Med): la pagina dice «porto non riconosciuto».
- Le coordinate sono al primo d'arco (circa 1,8 km) e spesso sono quelle della città, non delle banchine.
- Un nome libero uguale in più paesi (es. «ROTTERDAM» o «PORTLAND») si risolve col porto grande o col più vicino alla
  nave, e la scheda dice quante alternative c'erano.
- Distanza e tempo sono in linea d'aria (ortodromia oltre 1.500 NM, lossodromia sotto), non la rotta reale.
