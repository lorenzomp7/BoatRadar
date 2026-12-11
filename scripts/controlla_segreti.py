#!/usr/bin/env python3
"""Nessuna chiave nei file tracciati da git (Piano 97 di BoatRadar).

Le repo sono pubbliche: una chiave finita in un file tracciato va considerata già letta da altri. Questo script cerca
nei file tracciati (o in quelli passati come argomenti) chiavi private, token e chiavi dei servizi usati dai progetti, e
i file che non devono mai essere tracciati (.env, *.pem, chiavi SSH di deploy…). Solo libreria standard.

Uso, dalla radice della repo:
    python3 -I scripts/controlla_segreti.py              tutti i file tracciati (git ls-files)
    python3 -I scripts/controlla_segreti.py file …       solo questi file (una cartella o un file che non c'è: uscita 2)
    python3 -I scripts/controlla_segreti.py --modelli    elenco dei modelli e dei nomi di file vietati
    python3 -I scripts/controlla_segreti.py --versione   versione dello script

Codici d'uscita: 0 nessuna chiave; 1 chiavi o file vietati trovati (elencati, mai con la chiave intera); 2 errore
(git non va, eccezione scritta male, opzione sconosciuta, argomento che non è un file, file illeggibile).

Come aggiungere un modello: una riga in MODELLI_COMUNI (servizi usati da tutti) o nel blocco del progetto in
MODELLI_PROGETTI, con un tipo leggibile, l'espressione e il gruppo che contiene il valore; poi un caso «ferma» e, se
serve, uno «passa» in scripts/test_controlla_segreti.sh, con i valori di prova costruiti a pezzi (mai scritti interi).
I modelli si provano nell'ordine: se due coprono lo stesso punto vince il primo, e il punto si segnala una volta sola.

Come aggiungere un'eccezione (solo per un valore che non è un segreto, per esempio una chiave pubblica per natura come
la chiave web di Firebase, o una chiave finta di un test che non si può costruire a runtime): una riga in ECCEZIONI con
il percorso esatto, il tipo (o '*'), i primi caratteri del valore (o ''), il motivo (almeno 10 caratteri: senza, lo
script esce con 2) e il progetto. Come inizio va un prefisso lungo della chiave precisa (16 caratteri o più, se no un
avviso su stderr), non solo quello del tipo («AIza»): l'eccezione vale per quel percorso in ogni repo in cui lo script
è copiato, e con il solo prefisso del tipo ammetterebbe anche un'altra chiave vera finita nello stesso file.
Un'eccezione non usata si segnala solo se il suo file esiste. Una chiave vera trovata copiando lo script in un'altra
repo va revocata prima di toglierla dal file (resta nella storia di git).

Limiti noti:
- si legge il file sul disco, non quello nell'indice di git: una chiave aggiunta con git add e poi tolta solo dal disco
  non si vede, né un file tracciato cancellato dal disco (in CI disco e commit coincidono);
- il contenuto dei file oltre 5 MB non si controlla (sono elencati), il loro nome sì; i binari (un NUL nei primi 8 KB,
  salvo i file UTF-16 come quelli scritti da PowerShell) si saltano e si contano;
- un link simbolico tracciato si controlla come percorso (quello che git salva), non il file a cui punta;
- un file UTF-16 senza BOM con anche un solo carattere fuori da Latin-1 nei primi 8 KB (es. «€», greco, cirillico) è
  trattato come binario: contenuto saltato e contato fra i binari saltati (con il BOM si decodifica sempre);
- un segreto senza formato (aisstream, secret di BarentsWatch) si vede solo come assegnazione «NOME=valore» o
  «NOME: valore» sulla stessa riga, o come `<string name="…key…">valore</string>` delle risorse Android: non si
  vedono `setx NOME valore` (senza = né :), `NOME := valore` di Go o Python (il valore preso è «=», scartato), il
  nome `key` da solo (`key = valore` di un file INI: `key` è quasi sempre un nome di campo, si prende solo dopo un
  trattino, `X-Api-Key`), un valore che comincia con «/» (scartato come percorso), un valore di meno di 20 caratteri o
  senza cifre;
- il `<string>` Android si vede solo con il valore sulla stessa riga del tag di apertura: con il valore a capo
  (`<string name="api_key">` e il valore sulla riga dopo) no;
- i token il cui corpo contiene «-» (JWT, sk-…, AIza…, ak1.…) non si prendono attaccati a un «-» davanti («x-eyJ…»):
  è il prezzo dei tempi lineari (vedi INIZIO); dopo spazi, «=», «:», virgolette o «Bearer » sì;
- di un valore si guardano al più i primi 256 caratteri (tempi lineari anche su una riga lunghissima senza spazi): un
  segreto più lungo si prende lo stesso se il suo inizio è plausibile.

Copia canonica: lorenzomp7/BoatRadar, scripts/controlla_segreti.py. Si cambia lì e si ricopia identica nelle altre repo,
insieme a scripts/test_controlla_segreti.sh e .github/workflows/segreti.yml.
"""
import argparse
import bisect
import fnmatch
import os
import re
import subprocess
import sys
from collections import namedtuple
from pathlib import Path

VERSIONE = "4 (11/12/2026)"
RADICE = Path(__file__).resolve().parents[1]
SE_STESSO = "scripts/controlla_segreti.py"
MAX_BYTE = 5 * 1024 * 1024  # oltre, il contenuto si salta (il nome si controlla sempre)

# tipo leggibile, espressione compilata, gruppo con il valore (0 = tutto), controllo in più sul match (o None)
Modello = namedtuple("Modello", "tipo regex gruppo controlla", defaults=(0, None))

# Nomi di variabili il cui valore è un segreto anche se nessuna parte del nome è in PAROLE_SEGRETE.
NOMI_SEGRETI = {
    "AUTHORIZATION", "COOKIE", "CREDENTIALS", "JWT",
    # BoatRadar
    "BARENTSWATCH_CLIENT_ID", "OCI_CONFIG",
}
# Una parte del nome (divisa su «_» e sul camelCase) che finisce così è da segreto: AISSTREAM_KEY, APIKey, apikey,
# CHIAVE_AISSTREAM, AISSTREAM_KEY_VM…
PAROLE_SEGRETE = ("KEY", "SECRET", "TOKEN", "PASSWORD", "PASSWD", "CHIAVE", "SEGRETO")
# …salvo se dopo viene una di queste: TOKEN_URL, KEY_FILE, SECRET_NAME sono nomi di altre cose.
PAROLE_NON_SEGRETE_DOPO = {
    "URL", "URI", "PATH", "FILE", "FILES", "DIR", "NAME", "NAMES", "ID", "IDS", "TYPE", "LEN", "LENGTH", "SIZE",
    "HEADER", "PARAM", "FIELD", "VAR", "ENV", "MODE", "TTL", "EXPIRY", "EXPIRES", "AT", "COUNT", "MS", "PREFIX",
    "FORMAT", "HINT", "LABEL", "REF", "LINK",
}

TIPO_PEM = "chiave privata"
TIPO_PEM_SA = "chiave privata di service account"
SENZA_INIZIO = (TIPO_PEM, TIPO_PEM_SA)  # per questi tipi l'elenco non mostra nemmeno l'inizio del valore


def valore_plausibile(v):
    """Vero se v può essere un segreto vero e non un segnaposto, una variabile o un percorso."""
    if len(v) < 20 or not re.search(r"[A-Za-z]", v) or not re.search(r"[0-9]", v):
        return False
    if v[0] in "$%<{([`=":
        return False
    if any(s in v for s in ("${", "secrets.", "process.env", "os.environ", "…")):
        return False
    if re.match(r"[~./]", v) or "/." in v:
        return False
    if re.fullmatch(r"[a-z]+(?:[._:-][a-z0-9]+)+", v):  # parole minuscole separate: segnaposto o nome di una chiave
        return False
    return True


def parti_del_nome(nome):
    """AISSTREAM_KEY_VM → [AISSTREAM, KEY, VM]; APIKey → [API, Key]; apiKey → [api, Key]."""
    return re.findall(r"[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+", nome)


def nome_segreto(nome, prima=""):
    """Vero se il nome è di una variabile con un segreto; prima = il carattere davanti al nome."""
    if nome.upper() in NOMI_SEGRETI:
        return True
    parti = [p.upper() for p in parti_del_nome(nome)]
    if parti == ["KEY"] and prima != "-":  # «key» da solo è quasi sempre un nome di campo; X-Api-Key sì
        return False
    ultima = max((i for i, p in enumerate(parti) if p.endswith(PAROLE_SEGRETE)), default=None)
    if ultima is None:
        return False
    return not any(p in PAROLE_NON_SEGRETE_DOPO for p in parti[ultima + 1:])


def _assegnazione(m):
    a = m.start()
    prima = m.string[a - 1] if a else ""
    return nome_segreto(m.group("nome"), prima) and valore_plausibile(m.group("valore"))


def _non_esempio(m):
    # i domini di documentazione (RFC 2606) non sono account veri
    return not re.search(r"@(?:[\w-]+\.)*example\.(?:com|org|net):", m.group(0), re.I)


# Inizio dei token il cui corpo contiene «-»: davanti né lettera, cifra, «_» né «-». Con «\b» un token poteva
# cominciare subito dopo un «-», cioè a ogni ripetizione di «eyJ-», e per ogni partenza il corpo del JWT scorreva tutta
# la riga cercando il «.» che non c'è: tempi quadratici (eyJ- × 10.000 0,5 s, × 50.000 9,4 s). Così una sequenza di
# caratteri del corpo ha una partenza sola: eyJ- × 1.000.000 (4 MB) 0,9 s per tutto lo script.
INIZIO = r"(?<![A-Za-z0-9_-])"

MODELLI_COMUNI = [
    Modello(TIPO_PEM_SA, re.compile(r'"private_key"\s*:\s*"-----BEGIN', re.M)),
    Modello("chiave di service account", re.compile(r'"private_key_id"\s*:\s*"([0-9a-f]{40})"', re.M), 1),
    Modello(TIPO_PEM, re.compile(r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----", re.M)),
    Modello("token GitHub", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{36,}\b", re.M)),
    Modello("token GitHub", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{22,}", re.M)),
    Modello("chiave Anthropic", re.compile(INIZIO + r"sk-ant-[A-Za-z0-9_-]{20,}", re.M)),
    Modello("chiave OpenRouter", re.compile(INIZIO + r"sk-or-[A-Za-z0-9_-]{20,}", re.M)),
    Modello("chiave OpenAI", re.compile(INIZIO + r"sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}", re.M)),
    Modello("chiave xAI", re.compile(r"\bxai-[A-Za-z0-9]{20,}", re.M)),
    Modello("chiave Google", re.compile(INIZIO + r"AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])", re.M)),
    Modello("JWT", re.compile(INIZIO + r"eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*", re.M)),
    Modello("chiave AWS", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b", re.M)),
]

# Chiavi dei servizi dei progetti: unione di tutti i progetti, un blocco per progetto. Si cerca in ogni repo.
MODELLI_PROGETTI = [
    # BoatRadar: Open Waters (token «ak1.<base64url>.<base64url>»), BarentsWatch (client_id «utente@dominio:client»,
    # la parte client comincia con una lettera, così le porte «host.it:8080» non contano; il secret non ha un formato
    # pubblicato: lo prende la regola delle assegnazioni), Oracle Cloud (file di configurazione della CLI: fingerprint,
    # OCID di utente e tenancy, key_file; a inizio riga dopo spazi o BOM, mai dopo righe vuote: con «\s» ogni inizio di
    # riga scorreva tutte le righe vuote che seguono, 20.000 righe vuote 2,6 s, quadratico). aisstream non ha un formato
    # pubblicato (un modello «40 esadecimali» prenderebbe gli SHA dei commit): la prende la regola delle assegnazioni.
    Modello("token Open Waters", re.compile(INIZIO + r"ak1\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}", re.M)),
    Modello("client_id BarentsWatch",
            re.compile(r"(?<![\w.%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}:[A-Za-z][A-Za-z0-9._-]*(?![\w./-])",
                       re.M), 0, _non_esempio),
    Modello("fingerprint OCI",
            re.compile(r"^(?:[^\S\n]|\ufeff)*fingerprint\s*=\s*((?:[0-9a-fA-F]{2}:){15}[0-9a-fA-F]{2})", re.M), 1),
    Modello("utente o tenancy OCI", re.compile(r"^(?:[^\S\n]|\ufeff)*(?:user|tenancy)\s*=\s*(ocid1\.\S*)", re.M), 1),
    Modello("OCID OCI", re.compile(r"\bocid1\.(?:user|tenancy)\.oc1\.\.[a-z0-9]{20,}", re.M)),
    Modello("key_file OCI", re.compile(r"^(?:[^\S\n]|\ufeff)*key_file\s*=\s*(\S+)", re.M), 1),
]

# Risorse Android (res/values/strings.xml): <string name="api_key">valore</string>, con lo stesso controllo del nome e del
# valore delle assegnazioni; un riferimento (@string/…, ?attr/…) non è un valore. Una chiave Google (AIza…) la prende
# prima il suo modello.
MODELLO_STRINGA_ANDROID = Modello(
    "segreto in <string> Android",
    re.compile(r"<string[ \t]+name[ \t]*=[ \t]*[\"'](?P<nome>[A-Za-z_][A-Za-z0-9_.]{0,127})[\"'][^<>\n]{0,200}>[ \t]*"
               r"(?P<valore>[^\s<@?][^\s<]{0,255})", re.M),
    "valore", _assegnazione)

# Ultima, dopo tutti i modelli con un formato: un nome da segreto, poi = o : sulla stessa riga, poi un valore
# plausibile, di cui si guardano al più 256 caratteri (senza tetto, su una riga lunga senza spazi come «a=1&» ripetuto
# ogni nome faceva scorrere il valore fino a fine riga: tempi quadratici). Tutto in lookahead (larghezza zero):
# un'assegnazione scartata non copre quella che la segue («env:AISSTREAM_KEY=…», «--env=AISSTREAM_KEY=…»). Fra nome e separatore una virgoletta, anche con la barra
# davanti (JSON dentro una stringa) e con «]» dopo (os.environ["NOME"] = …); `[NOME]:` senza virgolette no.
# Prima di tutto il resto un filtro veloce: il nome contiene una delle parole da segreto (nome_segreto poi decide). È
# preso dalle stesse costanti, quindi non toglie niente; evita di scorrere il valore per ogni nome qualunque.
_PAROLE_NEL_NOME = "|".join(sorted({re.escape(p) for p in PAROLE_SEGRETE} | {re.escape(n) for n in NOMI_SEGRETI},
                                   key=lambda w: (-len(w), w)))
MODELLO_ASSEGNAZIONE = Modello(
    "segreto assegnato",
    re.compile(r"(?<![A-Za-z0-9_])(?=[A-Za-z0-9_]*?(?i:" + _PAROLE_NEL_NOME + r"))(?=(?P<nome>[A-Za-z_][A-Za-z0-9_]*)(?:\\?[\"']\]?)?[ \t]*[:=][ \t]*\\?[\"']?"
               r"(?:(?:Bearer|Basic|token)[ \t]+)?(?P<valore>[^\s\\\"'`,;()\[\]{}<>]{1,256}))", re.M),
    "valore", _assegnazione)

MODELLI = MODELLI_COMUNI + MODELLI_PROGETTI + [MODELLO_STRINGA_ANDROID, MODELLO_ASSEGNAZIONE]

# (modello del nome, tipo): con «/» si confronta la fine del percorso, altrimenti il nome del file; tutto in minuscolo.
NOMI_FILE = [
    (".env", "file di variabili d'ambiente"),
    (".env.*", "file di variabili d'ambiente"),
    ("*.env", "file di variabili d'ambiente"),
    ("*.pem", "chiave o certificato PEM"),
    ("*.key", "file di chiave"),
    ("*.p12", "archivio di chiavi PKCS#12"),
    ("*.pfx", "archivio di chiavi PKCS#12"),
    ("*.jks", "archivio di chiavi Java"),
    ("*.keystore", "archivio di chiavi Java"),
    ("key.properties", "password della chiave di firma Android"),
    ("*.ppk", "chiave privata PuTTY"),
    ("id_rsa", "chiave privata SSH"),
    ("id_dsa", "chiave privata SSH"),
    ("id_ecdsa", "chiave privata SSH"),
    ("id_ed25519", "chiave privata SSH"),
    ("id_*_sk", "chiave privata SSH"),
    ("*_deploy", "chiave di deploy"),
    ("credentials.json", "credenziali"),
    ("*service*account*.json", "chiave di service account"),
    ("oci/config", "configurazione di Oracle Cloud"),
    (".oci/config", "configurazione di Oracle Cloud"),
    # BoatRadar
    ("aisstream-key.txt", "chiave aisstream"),
    ("*.proxelar.json", "sessione di Proxelar (contiene la chiave aisstream)"),
    ("*.har", "registrazione HTTP (può contenere chiavi e cookie)"),
]
# Nomi ammessi anche se un modello li prende: esempi e la chiave di debug di Android (pubblica, uguale per tutti).
NOMI_AMMESSI = {"debug.keystore", "example.env", "sample.env", "template.env"}
FINALI_AMMESSI = (".example", ".sample", ".template", ".pub")

# (percorso esatto, tipo o '*', inizio del valore o '', motivo, progetto). Vuota nella copia canonica di oggi.
ECCEZIONI = [
]


class Errore(Exception):
    """Errore che fa uscire con 2."""


def trova_nel_testo(testo):
    """[(riga, tipo, valore)] in ordine di posizione; un punto coperto da un modello non si segnala di nuovo."""
    inizi, fini, presi = [], [], []  # intervalli presi, ordinati e disgiunti
    for mod in MODELLI:
        for m in mod.regex.finditer(testo):
            if mod.controlla and not mod.controlla(m):
                continue
            a, b = m.span(mod.gruppo)
            b = max(b, a + 1)
            i = bisect.bisect_right(inizi, a)
            if (i and fini[i - 1] > a) or (i < len(inizi) and inizi[i] < b):
                continue
            inizi.insert(i, a)
            fini.insert(i, b)
            presi.insert(i, (a, mod.tipo, m.group(mod.gruppo)))
    if not presi:
        return []
    a_capo = [m.start() for m in re.finditer("\n", testo)]  # una volta sola, poi bisect per ogni segnalazione
    return [(bisect.bisect_left(a_capo, a) + 1, tipo, valore) for a, tipo, valore in presi]


def trova_nel_nome(rel):
    """Il tipo se il percorso è di un file che non va mai tracciato, altrimenti None."""
    rel = rel.replace("\\", "/").lower()
    nome = rel.rsplit("/", 1)[-1]
    if nome in NOMI_AMMESSI or nome.endswith(FINALI_AMMESSI):
        return None
    for modello, tipo in NOMI_FILE:
        if "/" in modello:
            if rel == modello or rel.endswith("/" + modello):
                return tipo
        elif fnmatch.fnmatchcase(nome, modello):
            return tipo
    return None


def ammesso(rel, tipo, valore):
    """L'eccezione che ammette questo valore in questo file, altrimenti None."""
    for ecc in ECCEZIONI:
        file, t, inizio = ecc[0], ecc[1], ecc[2]
        if file == rel and t in ("*", tipo) and valore.startswith(inizio):
            return ecc
    return None


def controlla_eccezioni():
    tipi_di_nome = {tipo for _, tipo in NOMI_FILE}  # per un nome di file l'inizio è sempre '' (non c'è un valore)
    for n, ecc in enumerate(ECCEZIONI, 1):
        if not isinstance(ecc, tuple) or len(ecc) != 5 or not all(isinstance(x, str) for x in ecc):
            raise Errore(f"eccezione n. {n} scritta male: servono 5 testi (file, tipo, inizio, motivo, progetto)")
        if len(ecc[3].strip()) < 10:
            raise Errore(f"eccezione senza motivo (almeno 10 caratteri): {ecc[0]!r}, {ecc[1]!r}")
        if 0 < len(ecc[2]) < 16 and ecc[1] not in tipi_di_nome:
            print(f"Avviso: eccezione n. {n} ({ecc[0]!r}, {ecc[1]!r}): l'inizio del valore ha solo {len(ecc[2])} "
                  "caratteri; usa un prefisso della chiave precisa di 16 o più, o ammetterebbe anche un'altra chiave "
                  "dello stesso tipo nello stesso file", file=sys.stderr)


def file_tracciati(radice):
    try:
        out = subprocess.run(["git", "ls-files", "-z"], cwd=radice, capture_output=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError) as e:
        raise Errore(f"git ls-files non funziona in {radice}: {e}")
    return [os.fsdecode(f) for f in out.split(b"\0") if f]


def leggibile(nome):
    """Il nome stampabile anche se il file system ha byte non UTF-8."""
    return nome.encode("utf-8", "surrogateescape").decode("utf-8", "replace")


def mostra(valore):
    """Solo i primi 4 caratteri: l'elenco finisce nei log, che sono pubblici."""
    return valore[:4] + "…"


def decodifica(dati):
    """Testo del file, o None se è binario. UTF-16 (BOM o NUL alternati, come i file scritti da PowerShell) prima del
    controllo dei binari; il resto UTF-8 con i caratteri non validi sostituiti (anche i file latin-1 si controllano)."""
    testa = dati[:8192]
    if testa.startswith((b"\xff\xfe", b"\xfe\xff")):
        return dati.decode("utf-16", errors="replace")
    pari, dispari = testa[0::2], testa[1::2]
    if len(testa) >= 4 and b"\0" not in pari and dispari.count(0) == len(dispari):
        return dati.decode("utf-16-le", errors="replace")
    if len(testa) >= 4 and b"\0" not in dispari and pari.count(0) == len(pari):
        return dati.decode("utf-16-be", errors="replace")
    if b"\0" in testa:
        return None
    return dati.decode("utf-8-sig", errors="replace")


def leggi_testo(percorso):
    """(testo, motivo): testo None se il contenuto non si controlla («grande», «binario», «illeggibile»).
    Un link simbolico si controlla come il percorso a cui punta, che è il contenuto tracciato da git."""
    try:
        if percorso.is_symlink():
            return os.fsdecode(os.readlink(percorso)), None
        if percorso.stat().st_size > MAX_BYTE:
            return None, "grande"
        dati = percorso.read_bytes()
    except OSError:
        return None, "illeggibile"
    testo = decodifica(dati)
    return (testo, None) if testo is not None else (None, "binario")


def elenco_modelli():
    righe = [f"controlla_segreti.py, versione {VERSIONE}", "", "Modelli (nell'ordine in cui si provano):"]
    for mod in MODELLI:
        righe.append(f"  - {mod.tipo}: {mod.regex.pattern}")
    righe += ["", "Nomi di file vietati:"]
    righe += [f"  - {modello}: {tipo}" for modello, tipo in NOMI_FILE]
    righe += [f"  (ammessi: {', '.join(sorted(NOMI_AMMESSI))} e i nomi che finiscono con {', '.join(FINALI_AMMESSI)})"]
    righe += ["", f"Eccezioni: {len(ECCEZIONI)}"]
    righe += [f"  - {e[0]} ({e[1]}, inizia con «{e[2]}»): {e[3]} [{e[4]}]" for e in ECCEZIONI]
    return "\n".join(righe)


def relativo(arg):
    """Percorso rispetto alla radice se il file è dentro la repo, altrimenti com'è stato scritto."""
    try:
        return Path(os.path.abspath(arg)).relative_to(RADICE).as_posix()
    except ValueError:
        return arg


def voci_da_argomenti(argomenti):
    io = Path(__file__).resolve()
    voci = []
    for f in argomenti:
        p = Path(f)
        if p.is_symlink():
            voci.append((p, relativo(f), f))
        elif not p.exists():
            raise Errore(f"{f}: il file non esiste")
        elif p.is_dir():
            raise Errore(f"{f}: è una cartella (passa i file, o niente per tutti i file tracciati)")
        elif p.resolve() != io:
            voci.append((p, relativo(f), f))
    return voci


def main(argv):
    p = argparse.ArgumentParser(
        prog="controlla_segreti.py",
        description="Cerca chiavi e file segreti nei file tracciati da git (o in quelli indicati).")
    p.add_argument("file", nargs="*", help="file da controllare (senza: tutti i file tracciati)")
    p.add_argument("--modelli", action="store_true", help="elenca modelli, nomi di file vietati ed eccezioni")
    p.add_argument("--versione", action="store_true", help="mostra la versione")
    a = p.parse_args(argv)
    if a.versione:
        print(f"controlla_segreti.py {VERSIONE}")
        return 0
    try:
        controlla_eccezioni()
        if a.modelli:
            print(elenco_modelli())
            return 0
        if a.file:
            voci, tutti = voci_da_argomenti(a.file), False
        else:
            voci = [(RADICE / f, f, f) for f in file_tracciati(RADICE) if f != SE_STESSO]
            tutti = True
    except Errore as e:
        print(f"Errore: {e}", file=sys.stderr)
        return 2

    trovati, usate, grandi, illeggibili, binari = [], set(), [], [], 0
    for percorso, rel, nome in voci:
        nome = leggibile(nome)
        tipo = trova_nel_nome(rel)
        if tipo:
            ecc = ammesso(rel, tipo, "")
            if ecc:
                usate.add(ecc)
            else:
                trovati.append(f"{nome}: file da non tracciare ({tipo})")
        if not percorso.is_symlink() and not percorso.is_file():
            continue  # cancellato dal disco o sottomodulo (un'altra repo)
        testo, motivo = leggi_testo(percorso)
        if motivo == "grande":
            grandi.append(nome)
        elif motivo == "illeggibile":
            illeggibili.append(nome)
        elif motivo == "binario":
            binari += 1
        if testo is None:
            continue
        for riga, tipo, valore in trova_nel_testo(testo):
            ecc = ammesso(rel, tipo, valore)
            if ecc:
                usate.add(ecc)
            elif tipo in SENZA_INIZIO:
                trovati.append(f"{nome}:{riga}: {tipo}")
            else:
                trovati.append(f"{nome}:{riga}: {tipo} (inizia con «{mostra(valore)}»)")

    if tutti:
        for ecc in ECCEZIONI:
            if ecc not in usate and (RADICE / ecc[0]).exists():
                print(f"Avviso: eccezione non usata: {ecc[0]} ({ecc[1]}, inizia con «{ecc[2]}»)")
    if grandi:
        print(f"Contenuto non controllato, oltre 5 MB (nome controllato): {', '.join(grandi)}")
    for nome in illeggibili:
        print(f"Avviso: {nome}: file illeggibile, contenuto non controllato")
    if trovati:
        print("Chiavi o file segreti nei file della repo (la repo è pubblica):")
        for t in trovati:
            print("  -", t)
        print("Togli la chiave, revocala e mettila in un secret (Settings → Secrets and variables → Actions). "
              "Se non è un segreto, aggiungi un'eccezione con il motivo in scripts/controlla_segreti.py.")
    if illeggibili:
        return 2
    if trovati:
        return 1
    print(f"OK: nessuna chiave in {len(voci)} file controllati ({len(usate)} eccezioni usate, "
          f"{binari} binari saltati)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
