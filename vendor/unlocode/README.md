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
in `server.js`, la `COPY` del `Dockerfile` e le righe di `pages.yml`): la riga «Porto» della scheda dice «Elenco dei porti
non disponibile ora.» e il resto della scheda resta com'è. La repo è pubblica: un file tolto resta comunque nella
storia di git (nei commit di prima) finché la storia non viene riscritta.

## File d'origine

| File | Byte | SHA-256 |
|---|---|---|
| `data/code-list.csv` di datasets/un-locode @ 15762f4 | 7.320.947 | `1dc3bf5baf762ae644ec4247fefcb58f92cb1720fa84170417d71598b77843f0` |
| `data/alias.csv` di datasets/un-locode @ 15762f4 | 2.729 | `7ad7c802d3411f4dd83d74323fdd85df2b09e6a85314cdc88a20ed9e09bffe93` |
| `ATTRIBUTION.txt` di datasets/un-locode @ 15762f4 | 1.522 | `f7f2c790135c2feabfa7d4d0974d0eecc3c1858f846f5514b8d7e8763a48e828` |
| `geojson/ne_10m_ports.geojson` di Natural Earth v5.1.2 | 279.075 | `c5a5028f5187a5e1b9fe7f0fab99804a8be7482099a2365d404fb7e9dd6b5457` |

## Comando

Controlla gli SHA-256 dei tre file di dati ed esce con errore se non tornano; uscita deterministica (stessi file d'origine →
stessi byte):

```
node tools/porti-locode.js                    # scarica i tre file da raw.githubusercontent.com
node tools/porti-locode.js --da cartella/     # con code-list.csv, alias.csv e ne_10m_ports.geojson già scaricati
```

Cosa fa:

- solo le righe con la funzione «porto» (1 al primo posto di Function) e non cancellate, una per codice (quella con le
  coordinate, poi la più recente); coordinate in primi d'arco interi (la precisione della fonte);
- senza coordinate: quelle del porto di Natural Earth con lo stesso nome, se è uno solo nel riquadro del paese allargato di
  1°; per i porti in `EXTRA_COORDS` quelle del porto di Natural Earth scelto a mano per `ne_id` (mai coordinate scritte a
  mano): USPDX e USPWM (le due Portland, Oregon e Maine, che col solo nome si annullano a vicenda), CAVAN (Vancouver),
  USNPT (Newport, Rhode Island), USJAX (Jacksonville, Florida), NGLOS (Lagos: il porto di Natural Earth è «Tin Can
  Island», controllato a meno di 30 km dalla città NGLAG), PAMIT (Manzanillo, Panamá: il porto di Natural Earth è «Colon»,
  controllato a meno di 30 km da PAONX). Il generatore controlla il nome del porto di Natural Earth e la distanza dalla
  città UN/LOCODE con lo stesso nome quando ha le coordinate, e si ferma con un errore se non tornano;
- codici usati in AIS che in questa versione sono aeroporti (`CODE_ALIASES`, campo `k`): CNNGB → CNNBG (Ningbo) e CNTAO →
  CNQDG (Qingdao), solo perché il porto di Natural Earth con quel nome è a meno di 20 km dal porto dell'elenco (controllato);
- un porto è «grande» (rango) se entro 15 km c'è un porto di Natural Earth, o entro 50 km uno con lo stesso nome
  (Alessandria d'Egitto è a 25 km dal suo); il rango è lo `scalerank` del più importante (più basso = più importante);
- per i porti degli Stati Uniti la suddivisione (lo stato, «HOUSTON TX»);
- alias (campo `a`): i nomi alternativi della fonte, `alias.csv` e gli esonimi scritti a mano in `EXTRA_ALIASES` (GENOA,
  LEGHORN, VENICE, NAPLES, SPEZIA, MARSEILLES, MARSIGLIA, ANVERSA, AMBURGO, LISBONA, LISBON, PIREO, BARCELLONA, ODESSA,
  ODESA, GOTHENBURG, COPENHAGEN, COPENAGHEN, DUNKIRK, FLUSHING, CORUNNA, BOMBAY, MADRAS, CALCUTTA, SAIGON, RANGOON, PUSAN,
  DAMMAM, PORT KELANG, CHITTAGONG), scritti sempre e vincenti anche sopra un nome dell'elenco (NAPLES è anche un paese
  del Maine, VENICE uno della Louisiana, ODESSA uno dell'Ontario);
- nomi ambigui (campo `x`): se un porto di Natural Earth ha un nome dell'elenco ma è a oltre 50 km da tutti i porti
  dell'elenco con quel nome (per esempio Port Elizabeth del Sudafrica, che nell'elenco si chiama Gqeberha), la sua
  posizione, così la pagina non mostra come certo un omonimo lontano a una nave vicina a quello.

Risultato: 12.303 porti (460 con la posizione da Natural Earth per nome, 7 per codice, 2.407 grandi; 5.264 scartati
perché senza posizione), 121 alias, 2 codici in più, 16 nomi ambigui; 322.102 byte, 173.954 byte con gzip -9 (da Pages
arriva compresso; dalla VM no: `server.js` serve i file di `ASSETS` senza gzip). SHA-256
`2afb70568fa494a07c20b8cf185e73e23c5df9b6d95b38f4d973874c2726c478`, fissato in `test/porti.test.js`. La pagina lo chiede
solo aprendo la scheda di una nave con una destinazione che non sia rumore («FOR ORDERS», «AT SEA», «ANCHORAGE» da
solo…), una volta, anche con il risparmio dati (come il meteo: parte solo aprendo una scheda), con `?v=` uguale ai primi
12 caratteri dello SHA-256 (`PORTI_V` in `boatradar.html`): rigenerandolo vanno cambiati tutti e due.

## Cosa mostra la scheda

- codice («IT GOA», «ITGOA», «IT-GOA») o nome riconosciuto: «Porto» con il nome, il paese e il codice, la fonte, e se ci
  sono più porti con quel nome la regola usata («scelto il più vicino alla nave», «scelto quello segnato come porto
  principale (Natural Earth)», cioè a distanza simile dal più vicino o senza la posizione della nave, «scelto l'unico
  raggiungibile entro l'ETA dichiarata»); poi «Distanza» e «Arrivo stimato»;
- un porto trovato per nome che non torna: «Forse <porto>, <paese> (<codice>), a N NM:
  potrebbe essere un altro porto con lo stesso nome.», senza distanza, tempo né linea. Succede se il porto è a oltre 2.000 NM senza rango e senza un'ETA
  dichiarata che lo confermi, se un omonimo noto (di Natural Earth, o un porto dell'elenco con lo stesso nome di un alias)
  è a meno di metà strada dalla nave, se il più vicino è piccolo e c'è uno più grande lontano, o se per arrivare entro
  l'ETA dichiarata servirebbero oltre 40 kn (allora lo dice: «per arrivare entro l'ETA dichiarata servirebbero 52,3 kn»);
- «Non trovato nell'elenco dei porti UN/LOCODE con posizione.» quando il nome o il codice non c'è;
- «Nome di più porti: non scelto.» con più porti dello stesso rango e senza la posizione della nave;
- «Elenco dei porti non disponibile ora.» se il file non arriva o non è valido;
- niente per una destinazione vuota o di solo rumore.

## Limiti noti

- Porti importanti che non hanno coordinate nella fonte né un porto di Natural Earth abbinabile (la scheda dice «Non
  trovato nell'elenco dei porti UN/LOCODE con posizione.»): Piombino, Salerno, Felixstowe, Koper, Ashdod, Bizerte, Tanger
  Med, Jebel Ali, Kuwait, Mundra, Nagoya, Tanjung Priok (con «JAKARTA» sì), CNSZX (codice di un aeroporto: «SHENZHEN» e
  «YANTIAN» sì). La World Port Index della NGA, che ha le coordinate con il codice UN/LOCODE, non era raggiungibile da qui:
  è la prossima fonte da valutare (pubblico dominio).
- Un nome libero può ancora finire su un omonimo sbagliato a meno di 2.000 NM quando il porto vero non è nell'elenco né
  fra i porti di Natural Earth (per esempio una località omonima nella stessa regione): la scheda lo mostra come certo.
  Codici («IT GOA») e nomi con il paese («GENOVA, ITALIA», «ROTTERDAM NL», «HOUSTON TX») evitano il problema.
- Il controllo dei 2.000 NM fa dire «Forse» anche a porti giusti senza rango quando la nave è lontana e non dichiara
  un'ETA (Genova da Singapore): è voluto, un «Forse» costa meno di un porto sbagliato dato per certo.
- Le coordinate sono al primo d'arco (circa 1,8 km) e spesso sono quelle della città, non delle banchine.
- Distanza e tempo sono in linea d'aria (ortodromia oltre 1.500 NM o alle latitudini alte, lossodromia sotto), non la
  rotta reale; la linea sulla mappa taglia le terre.
