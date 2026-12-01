# Natural Earth: mari e porti (gruppo 5, lotto C, punto 50)

`mari.json` è ricavato da [Natural Earth](https://www.naturalearthdata.com/) vettoriale, repository
[nvkelso/natural-earth-vector](https://github.com/nvkelso/natural-earth-vector), tag **v5.1.2**. Licenza: pubblico
dominio (`LICENSE`, copia di `LICENSE.md` del tag): nessun permesso né attribuzione richiesti; la pagina la cita comunque
(«Mari e porti: Natural Earth»).

File d'origine (scaricati da `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/…`):

| File | Byte | SHA-256 |
|---|---|---|
| `ne_10m_geography_marine_polys.geojson` (306 mari e oceani, nomi anche in italiano) | 1.692.635 | `53f865e8ffa966cdd402145c82c5cd14ee7ce974cd0eb9a3f59f03a4cfd2d66c` |
| `ne_10m_ports.geojson` (1.081 porti) | 279.075 | `c5a5028f5187a5e1b9fe7f0fab99804a8be7482099a2365d404fb7e9dd6b5457` |

Comando (controlla gli SHA-256 qui sopra ed esce con errore se non tornano; uscita deterministica):

```
node tools/mari-ne.js                     # scarica i due file dal tag v5.1.2
node tools/mari-ne.js --da cartella/      # con i due file già scaricati
```

Risultato: 289 mari con un nome (`name_it`, altrimenti `name`, con le maiuscole uniformi di `seaName`: «mar Ligure»,
«mare di Bering», «oceano Antartico»), 19.261 vertici dopo Douglas-Peucker a 0,05°, coordinate
in centesimi di grado (anelli a differenze), 1.081 porti; 175.396 byte, 69.465 byte con gzip -9
(da Pages arriva compresso; dalla VM no: `server.js` serve i file di `ASSETS` senza gzip). SHA-256 fissato in
`test/mari.test.js`. La pagina lo chiede con `?v=` uguale ai primi 12 caratteri dello SHA-256 (`MARI_V` in
`boatradar.html`), così la cache di un giorno della VM e quella di Pages non tengono una versione vecchia.

I porti hanno il nome inglese di Natural Earth (`name`: «Venice», «Naples»), senza traduzione.

Limiti noti: i confini fra mari di Natural Earth non sono quelli IHO (davanti a Livorno è «mar Tirreno»), non ci sono
ZEE né acque territoriali, alcuni porti mancano (Genova).
