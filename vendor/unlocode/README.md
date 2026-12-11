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
- senza coordinate: quelle del porto di Natural Earth con lo stesso nome, se è uno solo nel riquadro della suddivisione
  (lo stato, la contea, la provincia: con almeno 5 righe con coordinate; allargato di 2°, perché le coordinate della fonte
  sono rade, e con almeno 50 righe dal 2° al 98° percentile, perché anche lì ci sono coordinate sbagliate) o, senza, del
  paese (min/max allargato di 1°), e se non c'è un porto UN/LOCODE con lo stesso nome di un altro paese a meno di 50 km
  (dalla terza revisione contano solo i porti: un luogo di strada o un aeroporto straniero con lo stesso nome no);
  un porto di Natural Earth che andrebbe bene per codici di due paesi non riempie nessuno dei due. Prima (fino alla
  seconda revisione) il riquadro era quello del paese da min a max: per gli Stati Uniti e il Regno Unito quasi tutto il
  mondo, e sei porti avevano le coordinate di un omonimo di un altro paese (USBEL di Belfast in Irlanda del Nord, USFPO
  delle Bahamas, USROC del Kent, USSJC del Guatemala, GBNWK del New Jersey, GBCTM del New Brunswick), più CNCYH (Haimen
  del Guangdong con quelle di Haimen dello Zhejiang), USCRW (Charleston, Virginia Occidentale, con quelle della Carolina
  del Sud) e USDTT (Detroit, Illinois, con quelle del Michigan). Ora non ci sono più, con AUTIS (Thursday Island) e AUWYN
  (Wyndham), fuori dal riquadro della loro suddivisione (l'Australia Occidentale ha oltre 50 righe con coordinate e va
  dal 2° al 98° percentile: il margine di 2° non basta); in più CAHAM (Hamilton, Ontario), GBNPT (Newport, Galles), GBPME e USPSM (le due Portsmouth),
  JPWKJ (Wakkanai), USBAY (Bayonne) e USILG (Wilmington, Delaware), che col riquadro del paese avevano due candidati;
- per i porti in `EXTRA_COORDS` quelle del porto di Natural Earth scelto a mano per `ne_id` (mai coordinate scritte a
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
  DAMMAM, PORT KELANG, CHITTAGONG, PALMA, AQABA, AKABA, TRANA, TRAENA, LAS PALMAS), scritti sempre e vincenti anche sopra
  un nome dell'elenco (NAPLES è anche un paese del Maine, VENICE uno della Louisiana, ODESSA uno dell'Ontario). PALMA →
  ESPMI (Palma di Maiorca): è il modo più comune di scriverla in AIS e nessun porto dell'elenco si chiama Palma (quella del
  Mozambico è un aeroporto, quella del Brasile un luogo di strada, e fanno di PALMA un nome condiviso: da lontano
  «Forse»). Terza revisione: AQABA e AKABA → JOAQJ (nell'elenco «Al 'Aqabah»; AQABA era letto come codice compatto AQ ABA,
  Aboa in Antartide, a 6.462 NM), TRANA e TRAENA → NOTRN (Træna: l'alfabeto AIS non ha la Æ, e TRANA era TR ANA, Anamur in
  Turchia), LAS PALMAS → ESLPA (nell'elenco «Las Palmas de Gran Canaria»; con un'ETA lunga da Gran Canaria era scelto
  ARLPS, Las Palmas del Chaco sul Paraná);
- nomi ambigui (campo `x`): se un porto di Natural Earth ha un nome dell'elenco ma è a oltre 50 km da tutti i porti
  dell'elenco con quel nome (per esempio Port Elizabeth del Sudafrica, che nell'elenco si chiama Gqeberha), la sua
  posizione, così la pagina non mostra come certo un omonimo lontano a una nave vicina a quello;
- omonimi di posizione ignota (campo `u`): per ogni nome dell'elenco o di un alias generato, i paesi («US-PA» per gli
  Stati Uniti, con lo stato) dei porti con quel nome scartati perché senza posizione, salvo quelli nello stesso paese e
  nella stessa suddivisione di un porto tenuto (lo stesso luogo con due codici) e salvo gli alias scritti a mano: ALBANY
  (USALB, Albany NY), PORTLAND (GBPTL del Dorset, e uno del Michigan), KINGSTON (CAKIN, Ontario, e uno dell'Australia
  Meridionale), CHESTER (USCHT, Pennsylvania), FREEPORT (USFPO, Texas, e uno delle Bermuda) e altri 148 nomi;
- nomi condivisi (campo `s`, senza le posizioni, che sarebbero 58 KB in più): per i nomi di porti con rango, i paesi
  («US-PA» per gli Stati Uniti, con lo stato) dei luoghi UN/LOCODE di ogni funzione con coordinate e con quel nome a oltre
  50 km da tutti i porti dell'elenco con quel nome (BARCELONA: Brasile; SANTA CRUZ: undici paesi fra cui il Portogallo;
  PLYMOUTH: sei stati USA; HAMBURG: cinque): 360 nomi. Fino alla seconda revisione c'erano tutti i 1.308 nomi senza paesi
  (14 KB); per un porto senza rango la pagina fa comunque il controllo di lontananza, e i paesi servono alla conferma con
  l'ETA (sotto);
- parole (campo `w`): 28 parole di 5 lettere che sono il nome di un luogo UN/LOCODE di ogni funzione o di un porto di
  Natural Earth, non sono il nome di un porto dell'elenco né un alias e lette come codice compatto sono un porto
  dell'elenco (SEARA, Seara del Brasile, è SE ARA, Arboga; CAVAN, Cavan in Australia, è CA VAN, Vancouver): la pagina fa
  anche per loro il controllo di lontananza;
- chiavi dei nomi anche senza spazi nella pagina («NEWYORK», «PORTSAID», «GEORGE TOWN» = «GEORGETOWN»).

Risultato: 12.299 porti (456 con la posizione da Natural Earth per nome, 7 per codice, 2.403 grandi; 5.268 scartati
perché senza posizione, nessuno per un porto di Natural Earth rifiutato), 127 alias, 2 codici in più, 11 nomi ambigui,
153 nomi con omonimi di posizione ignota, 360 nomi condivisi, 28 parole; 336.125 byte (limite del test 340 KB = 348.160
byte), 178.479 byte con gzip -9 (da Pages arriva compresso; dalla VM no: `server.js` serve i file di `ASSETS` senza
gzip). SHA-256
`82e266ca77b4fee0260030e276906a2d89ffbe4c3a184c126c036b91cf3e2093`, fissato in `test/porti.test.js`. La pagina lo chiede
solo aprendo la scheda di una nave con una destinazione che non sia rumore («FOR ORDERS», «AT SEA», «ANCHORAGE» da
solo…), una volta, anche con il risparmio dati (come il meteo: parte solo aprendo una scheda), con `?v=` uguale ai primi
12 caratteri dello SHA-256 (`PORTI_V` in `boatradar.html`): rigenerandolo vanno cambiati tutti e due.

## Cosa mostra la scheda

- codice («IT GOA», «ITGOA», «IT-GOA») o nome riconosciuto: «Porto» con il nome, il paese e il codice, la fonte, e se ci
  sono più porti con quel nome la regola usata («scelto il più vicino alla nave», «scelto quello segnato come porto
  principale (Natural Earth)», cioè a distanza simile dal più vicino o senza la posizione della nave, «scelto l'unico
  raggiungibile entro l'ETA dichiarata»); poi «Distanza» e «Arrivo stimato»;
- un porto trovato per nome che non torna: «Forse <porto>, <paese> (<codice>), a N NM:
  potrebbe essere un altro porto con lo stesso nome.»; per una parola del campo `w` letta come codice compatto «… a N NM:
  la destinazione potrebbe non essere un codice UN/LOCODE.». La distanza resta nel testo come motivo del dubbio (decisione del coordinatore), ma senza le righe
  «Distanza» e «Arrivo stimato» e senza la linea sulla mappa. Succede (codici e alias scritti a mano a parte, vedi sotto):
  - se il porto è a oltre 2.000 NM (circa una settimana a 12 kn) senza un'ETA dichiarata che lo confermi (sotto), quando
    non ha rango oppure ha rango ma il nome è anche di altri luoghi (campi `x`, `u`, `s`), o è una parola del campo `w`
    letta come codice compatto: il rango di Natural Earth non misura l'importanza (Albany in Australia ha 6, Napoli 8), e
    da lontano la distanza non dice quale dei luoghi con quel nome;
  - se un omonimo noto (di Natural Earth, o un porto dell'elenco con lo stesso nome di un alias) è a meno di metà strada
    dalla nave;
  - se il nome è anche di un porto senza posizione (campo `u`) e la nave è a oltre 100 NM dal porto trovato, salvo
    un'ETA che lo confermi (ALBANY dall'ingresso di New York, PORTLAND dalla Manica, KINGSTON dal lago Ontario, CHESTER
    dalla baia del Delaware);
  - fra più porti con quel nome e la nave a oltre 100 NM dal più vicino: se il più vicino è piccolo e ce n'è uno più grande,
    o se il più grande è a distanza simile (entro 2 volte il più vicino più 50 NM) ma oltre 200 NM più lontano (MANZANILLO
    dal Pacifico: Messico a 4.624 NM, Panamá a 6.140 dall'altra parte del canale). Il più grande è scelto solo a distanza
    simile e al più 200 NM più lontano del più vicino;
  - se per arrivare entro l'ETA dichiarata servirebbero oltre 40 kn (allora lo dice: «per arrivare entro l'ETA dichiarata
    servirebbero 52,3 kn»);

  un'ETA dichiarata conferma il porto (terza revisione) solo se la velocità necessaria in linea d'aria è fra 6 e 25 kn e
  vicina a quella della nave (entro il 35 %, con la nave oltre 3 kn: senza la velocità nessuna conferma), e mai se un porto
  dell'elenco del paese o dello stato di un omonimo (campi `u` e `s`) è più vicino alla nave del porto trovato. Un omonimo
  più vicino è compatibile con qualsiasi ETA (si arriva prima e si aspetta): prima un'ETA qualunque fra 3 e 40 kn
  confermava, e KINGSTON dal lago Ontario con l'ETA fra 2 giorni dava Kingston della Giamaica, PLYMOUTH dal Massachusetts
  Montserrat, PORTLAND dalla Manica il Maine. BALTIMORE dalla baia di Chesapeake resta certo con un'ETA coerente (Baltimore
  dell'Irlanda è lontana); con il paese o lo stato scritti («PORTLAND ME», «ALBANY AU», «PORTLAND, UNITED STATES») contano
  solo gli omonimi di quel paese o stato. Entro 100 NM dal porto più vicino con quel nome nessun «Forse» per la scelta fra
  omonimi né per un omonimo di posizione ignota (VICTORIA a 11 NM dalle Seychelles);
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
- Un nome libero può ancora finire su un omonimo sbagliato dato per certo quando il porto vero non c'è in nessuna forma:
  né nell'elenco (con o senza posizione) né fra i porti di Natural Earth né fra i luoghi UN/LOCODE con coordinate, e la
  nave è entro 2.000 NM dal porto trovato (per un porto con rango e un nome usato solo da lui anche oltre). Un'ETA
  dichiarata coerente con il porto trovato e con la velocità della nave lo conferma anche se la nave stesse andando a un
  omonimo i cui paesi o stati sono tutti più lontani del porto trovato. Il paese è grossolano: per gli omonimi che non
  sono porti (campo `s`) basta un porto qualsiasi di quel paese o stato più vicino alla nave. Codici («IT GOA») e nomi
  con il paese («GENOVA, ITALIA», «ROTTERDAM NL», «HOUSTON TX») evitano il problema.
- Il controllo dei 2.000 NM fa dire «Forse» anche a porti giusti quando la nave è lontana e non dichiara un'ETA, o la
  dichiara ma è ferma o la sua velocità non torna: senza rango (Genova da Singapore, anche con un'ETA coerente finché la
  nave è in banchina) o con un nome condiviso (Hamburg, New York, Valencia, Manzanillo hanno omonimi altrove). Con un
  omonimo nel paese o nello stato vicino resta «Forse» anche con l'ETA: HAMBURG dall'ingresso di New York (Hamburg dello
  stato di New York, un paese sul lago Erie) fino a metà dell'Atlantico. È voluto: un «Forse» costa meno di un porto
  sbagliato dato per certo.
- Le parole che sembrano un codice compatto ma non sono il nome di nessun luogo delle due fonti (com'era AQABA prima
  dell'alias) restano lette come codice senza controlli, come i codici veri: dalle sole lettere non si distinguono (DEHAM
  e PAMIT sembrano parole), e il controllo per tutti i porti senza rango darebbe «Forse» a ITGOA da Singapore.
- Il riempimento per nome perde alcuni porti veri ai margini delle suddivisioni con poche coordinate (Thursday Island,
  Wyndham): la scheda dice «Non trovato».
- Le coordinate sono al primo d'arco (circa 1,8 km) e spesso sono quelle della città, non delle banchine.
- Distanza e tempo sono in linea d'aria (ortodromia oltre 1.500 NM o alle latitudini alte, lossodromia sotto), non la
  rotta reale; la linea sulla mappa taglia le terre.
