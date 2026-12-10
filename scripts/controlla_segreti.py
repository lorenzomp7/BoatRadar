#!/usr/bin/env python3
"""Nessuna chiave nei file tracciati da git (Piano 97 di BoatRadar).

Le repo sono pubbliche: una chiave finita in un file tracciato va considerata già letta da altri. Questo script cerca
nei file tracciati (o in quelli passati come argomenti) chiavi private, token e chiavi dei servizi usati dai progetti, e
i file che non devono mai essere tracciati (.env, *.pem, chiavi SSH di deploy…). Solo libreria standard.

Uso, dalla radice della repo:
    python3 -I scripts/controlla_segreti.py              tutti i file tracciati (git ls-files)
    python3 -I scripts/controlla_segreti.py file …       solo questi file
    python3 -I scripts/controlla_segreti.py --modelli    elenco dei modelli e dei nomi di file vietati
    python3 -I scripts/controlla_segreti.py --versione   versione dello script

Codici d'uscita: 0 nessuna chiave; 1 chiavi o file vietati trovati (elencati, mai con la chiave intera); 2 errore
(git non va, eccezione scritta male, opzione sconosciuta).

Come aggiungere un modello: una riga in MODELLI_COMUNI (servizi usati da tutti) o nel blocco del progetto in
MODELLI_PROGETTI, con un tipo leggibile, l'espressione e il gruppo che contiene il valore; poi un caso «ferma» e, se
serve, uno «passa» in scripts/test_controlla_segreti.sh, con i valori di prova costruiti a pezzi (mai scritti interi).
I modelli si provano nell'ordine: se due coprono lo stesso punto vince il primo, e il punto si segnala una volta sola.

Come aggiungere un'eccezione (solo per un valore che non è un segreto, per esempio una chiave pubblica di prova): una
riga in ECCEZIONI con il percorso esatto, il tipo (o '*'), i primi caratteri del valore (o ''), il motivo (almeno 10
caratteri: senza, lo script esce con 2) e il progetto. Un'eccezione non usata si segnala solo se il suo file esiste.

Copia canonica: lorenzomp7/BoatRadar, scripts/controlla_segreti.py. Si cambia lì e si ricopia identica nelle altre repo,
insieme a scripts/test_controlla_segreti.sh e .github/workflows/segreti.yml.
"""
import argparse
import fnmatch
import re
import subprocess
import sys
from collections import namedtuple
from pathlib import Path

VERSIONE = "1 (10/12/2026)"
RADICE = Path(__file__).resolve().parents[1]
SE_STESSO = "scripts/controlla_segreti.py"
MAX_BYTE = 5 * 1024 * 1024  # oltre, il contenuto si salta (il nome si controlla sempre)

# tipo leggibile, espressione compilata, gruppo con il valore (0 = tutto), controllo in più sul match (o None)
Modello = namedtuple("Modello", "tipo regex gruppo controlla", defaults=(0, None))

# Nomi di variabili il cui valore è un segreto anche se il nome non finisce con KEY, SECRET, TOKEN, PASSWORD o PASSWD.
NOMI_SEGRETI = {
    "AUTHORIZATION", "COOKIE", "CREDENTIALS", "JWT",
    # BoatRadar
    "BARENTSWATCH_CLIENT_ID", "OCI_CONFIG",
}
FINALI_SEGRETI = ("KEY", "SECRET", "TOKEN", "PASSWORD", "PASSWD")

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
    return True


def _nome_segreto(nome):
    alto = nome.upper()
    if alto in NOMI_SEGRETI:
        return True
    # finisce con KEY, SECRET… scritto tutto maiuscolo, tutto minuscolo o in camelCase (APIKey, apiKey, api_key)
    for f in FINALI_SEGRETI:
        if nome.endswith(f) or nome.endswith(f.lower()) or nome.endswith(f.capitalize()):
            return True
    return False


def _assegnazione(m):
    return _nome_segreto(m.group("nome")) and valore_plausibile(m.group("valore"))


def _non_esempio(m):
    # i domini di documentazione (RFC 2606) non sono account veri
    return not re.search(r"@(?:[\w-]+\.)*example\.(?:com|org|net):", m.group(0), re.I)


MODELLI_COMUNI = [
    Modello(TIPO_PEM_SA, re.compile(r'"private_key"\s*:\s*"-----BEGIN', re.M)),
    Modello("chiave di service account", re.compile(r'"private_key_id"\s*:\s*"([0-9a-f]{40})"', re.M), 1),
    Modello(TIPO_PEM, re.compile(r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----", re.M)),
    Modello("token GitHub", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{36,}\b", re.M)),
    Modello("token GitHub", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{22,}", re.M)),
    Modello("chiave Anthropic", re.compile(r"\bsk-ant-[A-Za-z0-9_-]{20,}", re.M)),
    Modello("chiave OpenRouter", re.compile(r"\bsk-or-[A-Za-z0-9_-]{20,}", re.M)),
    Modello("chiave OpenAI", re.compile(r"\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}", re.M)),
    Modello("chiave xAI", re.compile(r"\bxai-[A-Za-z0-9]{20,}", re.M)),
    Modello("chiave Google", re.compile(r"\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])", re.M)),
    Modello("JWT", re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*", re.M)),
    Modello("chiave AWS", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b", re.M)),
]

# Chiavi dei servizi dei progetti: unione di tutti i progetti, un blocco per progetto. Si cerca in ogni repo.
MODELLI_PROGETTI = [
    # BoatRadar: Open Waters (token «ak1.<base64url>.<base64url>»), BarentsWatch (client_id «utente@dominio:client»,
    # il secret non ha un formato pubblicato: lo prende la regola delle assegnazioni), Oracle Cloud (file di
    # configurazione della CLI: fingerprint, OCID di utente e tenancy, key_file). aisstream non ha un formato pubblicato
    # (un modello «40 esadecimali» prenderebbe gli SHA dei commit): la prende la regola delle assegnazioni.
    Modello("token Open Waters", re.compile(r"\bak1\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}", re.M)),
    Modello("client_id BarentsWatch",
            re.compile(r"(?<![\w.%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}:[A-Za-z][A-Za-z0-9._-]*(?![/\w])",
                       re.M), 0, _non_esempio),
    Modello("fingerprint OCI", re.compile(r"^\s*fingerprint\s*=\s*((?:[0-9a-fA-F]{2}:){15}[0-9a-fA-F]{2})", re.M), 1),
    Modello("utente o tenancy OCI", re.compile(r"^\s*(?:user|tenancy)\s*=\s*(ocid1\.\S*)", re.M), 1),
    Modello("OCID OCI", re.compile(r"\bocid1\.(?:user|tenancy)\.oc1\.\.[a-z0-9]{20,}", re.M)),
    Modello("key_file OCI", re.compile(r"^\s*key_file\s*=\s*(\S+)", re.M), 1),
]

# Ultima, dopo tutti i modelli con un formato: un nome da segreto, poi = o :, poi un valore plausibile.
MODELLO_ASSEGNAZIONE = Modello(
    "segreto assegnato",
    re.compile(r"(?<![A-Za-z0-9_])(?P<nome>[A-Za-z_][A-Za-z0-9_]*)[\"']?\s*[:=]\s*[\"']?"
               r"(?:(?:Bearer|Basic|token)\s+)?(?P<valore>[^\s\"'`,;()\[\]{}<>]+)", re.M),
    "valore", _assegnazione)

MODELLI = MODELLI_COMUNI + MODELLI_PROGETTI + [MODELLO_ASSEGNAZIONE]

# (modello del nome, tipo): con «/» si confronta la fine del percorso, altrimenti il nome del file (minuscolo).
# Ammessi: chiavi pubbliche (.pub) ed esempi (.env.example).
NOMI_FILE = [
    (".env", "file di variabili d'ambiente"),
    ("*.pem", "chiave o certificato PEM"),
    ("*.key", "file di chiave"),
    ("*.p12", "archivio di chiavi PKCS#12"),
    ("*.pfx", "archivio di chiavi PKCS#12"),
    ("*.jks", "archivio di chiavi Java"),
    ("*.keystore", "archivio di chiavi Java"),
    ("id_rsa", "chiave privata SSH"),
    ("id_dsa", "chiave privata SSH"),
    ("id_ecdsa", "chiave privata SSH"),
    ("id_ed25519", "chiave privata SSH"),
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

# (percorso esatto, tipo o '*', inizio del valore o '', motivo, progetto)
ECCEZIONI = [
    ("prova/eccezione-dichiarata.txt", "chiave Google", "AIza",
     "file creato solo da scripts/test_controlla_segreti.sh per provare le eccezioni", "tutti"),
]


class Errore(Exception):
    """Errore che fa uscire con 2."""


def trova_nel_testo(testo):
    """[(riga, tipo, valore)] in ordine di posizione; un punto coperto da un modello non si segnala di nuovo."""
    presi = []  # (inizio, fine, tipo, valore)
    for mod in MODELLI:
        for m in mod.regex.finditer(testo):
            if mod.controlla and not mod.controlla(m):
                continue
            a, b = m.span(mod.gruppo)
            if any(a < fine and inizio < b for inizio, fine, _, _ in presi):
                continue
            presi.append((a, b, mod.tipo, m.group(mod.gruppo)))
    presi.sort()
    return [(testo.count("\n", 0, a) + 1, tipo, valore) for a, _, tipo, valore in presi]


def trova_nel_nome(rel):
    """Il tipo se il percorso è di un file che non va mai tracciato, altrimenti None."""
    rel = rel.replace("\\", "/")
    nome = rel.rsplit("/", 1)[-1].lower()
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
    for ecc in ECCEZIONI:
        if len(ecc) != 5 or len(str(ecc[3]).strip()) < 10:
            raise Errore(f"eccezione senza motivo (almeno 10 caratteri): {ecc[0]!r}, {ecc[1]!r}")


def file_tracciati(radice):
    try:
        out = subprocess.run(["git", "ls-files", "-z"], cwd=radice, capture_output=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError) as e:
        raise Errore(f"git ls-files non funziona in {radice}: {e}")
    return [f for f in out.decode("utf-8", errors="replace").split("\0") if f]


def mostra(valore):
    """Solo i primi 4 caratteri: l'elenco finisce nei log, che sono pubblici."""
    return valore[:4] + "…"


def leggi_testo(percorso):
    """(testo, motivo) con testo None se il contenuto non si controlla: binario, troppo grande o illeggibile."""
    try:
        if percorso.stat().st_size > MAX_BYTE:
            return None, "grande"
        dati = percorso.read_bytes()
    except OSError:
        return None, "illeggibile"
    if b"\0" in dati[:8192]:
        return None, "binario"
    return dati.decode("utf-8", errors="replace"), None  # anche i file non UTF-8 si controllano


def elenco_modelli():
    righe = [f"controlla_segreti.py, versione {VERSIONE}", "", "Modelli (nell'ordine in cui si provano):"]
    for mod in MODELLI:
        righe.append(f"  - {mod.tipo}: {mod.regex.pattern}")
    righe += ["", "Nomi di file vietati:"]
    righe += [f"  - {modello}: {tipo}" for modello, tipo in NOMI_FILE]
    righe += ["", f"Eccezioni: {len(ECCEZIONI)}"]
    righe += [f"  - {e[0]} ({e[1]}, inizia con «{e[2]}»): {e[3]} [{e[4]}]" for e in ECCEZIONI]
    return "\n".join(righe)


def relativo(arg):
    """Percorso rispetto alla radice se il file è dentro la repo, altrimenti com'è stato scritto."""
    try:
        return Path(arg).resolve().relative_to(RADICE).as_posix()
    except ValueError:
        return arg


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
    if a.modelli:
        print(elenco_modelli())
        return 0
    try:
        controlla_eccezioni()
        if a.file:
            io = Path(__file__).resolve()
            voci = [(Path(f), relativo(f), f) for f in a.file if Path(f).resolve() != io and not Path(f).is_dir()]
            tutti = False
        else:
            voci = [(RADICE / f, f, f) for f in file_tracciati(RADICE) if f != SE_STESSO]
            tutti = True
    except Errore as e:
        print(f"Errore: {e}", file=sys.stderr)
        return 2

    trovati, usate, saltati = [], set(), {"grande": 0, "binario": 0, "illeggibile": 0}
    for percorso, rel, nome in voci:
        tipo = trova_nel_nome(rel)
        if tipo:
            ecc = ammesso(rel, tipo, "")
            if ecc:
                usate.add(ecc)
            else:
                trovati.append(f"{nome}: file da non tracciare ({tipo})")
        if not percorso.is_file():
            continue
        testo, motivo = leggi_testo(percorso)
        if testo is None:
            saltati[motivo] += 1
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
    if saltati["grande"] or saltati["illeggibile"]:
        print(f"Contenuto non controllato: {saltati['grande']} file oltre 5 MB, "
              f"{saltati['illeggibile']} illeggibili (nomi controllati)")
    if trovati:
        print("Chiavi o file segreti nei file della repo (la repo è pubblica):")
        for t in trovati:
            print("  -", t)
        print("Togli la chiave, revocala e mettila in un secret (Settings → Secrets and variables → Actions). "
              "Se non è un segreto, aggiungi un'eccezione con il motivo in scripts/controlla_segreti.py.")
        return 1
    print(f"OK: nessuna chiave in {len(voci)} file controllati ({len(usate)} eccezioni usate)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
