#!/usr/bin/env python3
"""Controlli del cancello di deploy della VM Oracle (installato in /usr/local/lib/deploy-gate/cancello.py).

  cancello.py estrai <cartella>                              pacchetto tar.gz da stdin → cartella
  cancello.py controlla <progetto> <prefisso> <cartella> <config.json> [<prefissi degli altri progetti>]
  cancello.py prepara   <progetto> <prefisso> <cartella> <config.json> <prefissi altri> <uscita.json>

«prepara» controlla e scrive la configurazione da avviare con i limiti del cancello (rinforza): il deploy avvia
esattamente quella, non i file del pacchetto.

«estrai» rifiuta percorsi assoluti, «..», link, file speciali e pacchetti oltre MAX_PACCHETTO byte (compresso)
o MAX_ESTRATTO byte (estratto). «controlla» legge l'uscita di «docker compose config --format json» e rifiuta
tutto ciò che darebbe a un progetto il controllo della VM o degli altri progetti: container privilegiati,
cartelle della VM montate, porte aperte, reti o volumi non suoi, nomi di container di altri. Le chiavi non
previste sono rifiutate (elenco chiuso): meglio un deploy fermo con un messaggio chiaro che un buco.
Uscita 0 = va bene, 1 = rifiutato (motivi su stderr), 2 = uso sbagliato.
"""
import json
import os
import sys
import tarfile

MAX_PACCHETTO = 300 * 1024 * 1024
MAX_ESTRATTO = 1024 * 1024 * 1024
MAX_FILE = 100_000

SERVIZIO = {
    'build', 'image', 'container_name', 'restart', 'environment', 'env_file', 'command', 'entrypoint',
    'mem_limit', 'mem_reservation', 'memswap_limit', 'cpus', 'cpu_shares', 'pids_limit', 'networks', 'volumes',
    'depends_on', 'healthcheck', 'stop_grace_period', 'stop_signal', 'profiles', 'labels', 'user', 'working_dir',
    'init', 'read_only', 'cap_drop', 'expose', 'tmpfs', 'shm_size', 'pull_policy', 'platform',
    'hostname', 'tty', 'stdin_open', 'extra_hosts', 'logging', 'domainname',
}
BUILD = {'context', 'dockerfile', 'dockerfile_inline', 'args', 'target', 'labels', 'cache_from', 'pull',
         'no_cache', 'platforms'}
RETE = {'name', 'ipam', 'driver', 'internal', 'labels', 'attachable', 'external', 'enable_ipv6'}
VOLUME = {'name', 'driver', 'labels', 'external'}
LOGGING = {'json-file', 'local', 'none'}
MEM_MAX = 3 * 1024 ** 3          # al più 3 GB per container (la VM ne ha 12 per tutti i progetti)
MEM_DEFAULT = 1024 ** 3          # mem_limit messo dal cancello se manca
PIDS_DEFAULT = 1024
LOG_DEFAULT = {'driver': 'json-file', 'options': {'max-size': '10m', 'max-file': '3'}}


def byte(v):
    """mem_limit di «docker compose config» (byte in stringa o numero) → int, None se non leggibile."""
    try:
        return int(str(v))
    except ValueError:
        return None


def estrai(dest, src=None):
    src = src or sys.stdin.buffer
    if not hasattr(tarfile, 'data_filter'):
        print('python3 senza tarfile.data_filter: aggiorna Python', file=sys.stderr)
        return 1
    letti = 0

    class Limitato:
        def read(self, n=-1):
            nonlocal letti
            b = src.read(n if n and n > 0 else 1 << 20)
            letti += len(b)
            if letti > MAX_PACCHETTO:
                raise ValueError(f'pacchetto oltre {MAX_PACCHETTO // 1024 // 1024} MB')
            return b

    totale = 0
    contati = 0
    try:
        with tarfile.open(fileobj=Limitato(), mode='r|gz') as tf:
            for m in tf:
                contati += 1
                if contati > MAX_FILE:
                    raise ValueError(f'oltre {MAX_FILE} file')
                nome = m.name
                parti = nome.replace('\\', '/').split('/')
                if nome.startswith('/') or '..' in parti:
                    raise ValueError(f'percorso non ammesso: {nome}')
                if not (m.isfile() or m.isdir()):
                    raise ValueError(f'tipo di file non ammesso (link o speciale): {nome}')
                totale += m.size
                if totale > MAX_ESTRATTO:
                    raise ValueError('pacchetto estratto oltre 1 GB')
                tf.extract(m, dest, filter='data')
    except (ValueError, tarfile.TarError, OSError, EOFError) as e:
        print(f'pacchetto rifiutato: {e}', file=sys.stderr)
        return 1
    if contati == 0:
        print('pacchetto vuoto', file=sys.stderr)
        return 1
    return 0


def dentro(percorso, base):
    p = os.path.realpath(percorso)
    b = os.path.realpath(base)
    return p == b or p.startswith(b + os.sep)


def motivi(app, prefisso, cartella, cfg, altri=()):
    m = []
    if not isinstance(cfg, dict):
        return ['configurazione non leggibile']
    for k in cfg:
        if k not in ('name', 'services', 'networks', 'volumes') and not k.startswith('x-'):
            m.append(f'chiave principale non ammessa: {k}')
    if cfg.get('name') != app:
        m.append(f'nome del progetto diverso da «{app}»: {cfg.get("name")!r}')
    nostro = f'{app}_'

    reti = cfg.get('networks') or {}
    for n, r in reti.items():
        r = r or {}
        for k in r:
            if k not in RETE and not k.startswith('x-'):
                m.append(f'rete {n}: chiave non ammessa: {k}')
        ipam = r.get('ipam') or {}
        if any(k != 'driver' for k in ipam):
            m.append(f'rete {n}: indirizzi della rete (ipam) non ammessi')
        if r.get('external'):
            if r.get('name', n) != 'web':
                m.append(f'rete {n}: solo la rete esterna «web» è ammessa')
        else:
            if not str(r.get('name', '')).startswith(nostro):
                m.append(f'rete {n}: il nome deve iniziare con «{nostro}»')
            if r.get('driver') not in (None, 'bridge'):
                m.append(f'rete {n}: driver non ammesso: {r.get("driver")}')

    volumi = cfg.get('volumes') or {}
    for n, v in volumi.items():
        v = v or {}
        for k in v:
            if k not in VOLUME and not k.startswith('x-'):
                m.append(f'volume {n}: chiave non ammessa: {k}')
        if v.get('external'):
            m.append(f'volume {n}: i volumi esterni (di altri progetti) non sono ammessi')
        if not str(v.get('name', '')).startswith(nostro):
            m.append(f'volume {n}: il nome deve iniziare con «{nostro}»')
        if v.get('driver') not in (None, 'local'):
            m.append(f'volume {n}: driver non ammesso: {v.get("driver")}')

    servizi = cfg.get('services') or {}
    if not servizi:
        m.append('nessun servizio')
    for s, d in servizi.items():
        d = d or {}
        for k in d:
            if k not in SERVIZIO and not k.startswith('x-'):
                m.append(f'servizio {s}: chiave non ammessa: {k}')
        su_web = any(reti.get(n, {}) and (reti.get(n) or {}).get('external') for n in (d.get('networks') or {}))
        if su_web and (s == 'caddy' or any(s == p or s.startswith(p + '-') for p in altri)):
            m.append(f'servizio {s}: sulla rete «web» il nome non può essere quello di un altro progetto o di Caddy')
        nome = d.get('container_name')
        if nome is not None and nome != prefisso and not str(nome).startswith(prefisso + '-'):
            m.append(f'servizio {s}: container_name deve essere «{prefisso}» o iniziare con «{prefisso}-»')
        for k in ('labels',):
            lab = d.get(k) or {}
            chiavi = lab.keys() if isinstance(lab, dict) else [str(x).split('=')[0] for x in lab]
            for c in chiavi:
                if str(c).startswith('com.docker.'):
                    m.append(f'servizio {s}: etichetta riservata a Docker: {c}')
        log = d.get('logging') or {}
        if log and log.get('driver') not in (None, *LOGGING):
            m.append(f'servizio {s}: driver dei log non ammesso: {log.get("driver")}')
        mem = d.get('mem_limit')
        if mem is not None and (byte(mem) is None or byte(mem) > MEM_MAX):
            m.append(f'servizio {s}: mem_limit oltre 3 GB')
        b = d.get('build')
        img = d.get('image')
        if b is not None and img is not None and not (str(img).startswith(app + '-') or str(img).startswith(app + '_')):
            m.append(f'servizio {s}: con build l\'immagine deve chiamarsi «{app}-…» (non si sovrascrivono immagini di altri)')
        if b is not None:
            b = b if isinstance(b, dict) else {'context': b}
            for k in b:
                if k not in BUILD and not k.startswith('x-'):
                    m.append(f'servizio {s}: build.{k} non ammesso')
            ctx = b.get('context', '.')
            if '://' in str(ctx) or str(ctx).startswith('git@') or not os.path.isabs(str(ctx)) \
                    or not dentro(str(ctx), cartella):
                m.append(f'servizio {s}: build.context deve stare dentro {cartella}')
            df = b.get('dockerfile')
            if df and not dentro(os.path.join(str(ctx), str(df)), cartella):
                m.append(f'servizio {s}: build.dockerfile deve stare dentro {cartella}')
        for v in d.get('volumes') or []:
            if not isinstance(v, dict):
                m.append(f'servizio {s}: volume in forma non prevista: {v!r}')
                continue
            t = v.get('type')
            if t == 'volume':
                src = v.get('source')
                if src and src not in volumi:
                    m.append(f'servizio {s}: volume {src} non dichiarato nel progetto')
            elif t == 'tmpfs':
                pass
            else:
                m.append(f'servizio {s}: montaggio «{t}» non ammesso (solo volumi del progetto e tmpfs): '
                         f'{v.get("source")}')
        reti_s = d.get('networks') or {}
        for n in (reti_s if isinstance(reti_s, (dict, list)) else []):
            if n not in reti:
                m.append(f'servizio {s}: rete {n} non dichiarata nel progetto')
            if isinstance(reti_s, dict) and reti_s.get(n):
                m.append(f'servizio {s}: opzioni della rete {n} (alias, indirizzi) non ammesse')
    return m


def rinforza(cfg):
    """Aggiunge i limiti che il compose non mette: niente CAP_NET_RAW (niente ARP spoofing sulla rete «web»),
    al più PIDS_DEFAULT processi, MEM_DEFAULT di memoria e log ruotati, se mancano."""
    for d in (cfg.get('services') or {}).values():
        # «config» ha già tenuto solo i servizi dei profili attivi: senza profili partono tutti quelli rimasti
        d.pop('profiles', None)
        drop = list(d.get('cap_drop') or [])
        if 'ALL' not in drop and 'NET_RAW' not in drop:
            drop.append('NET_RAW')
        d['cap_drop'] = drop
        d.setdefault('pids_limit', PIDS_DEFAULT)
        if d.get('mem_limit') is None:
            d['mem_limit'] = str(MEM_DEFAULT)
        if not d.get('logging'):
            d['logging'] = json.loads(json.dumps(LOG_DEFAULT))
    return cfg


def controlla(app, prefisso, cartella, file, altri='', uscita=None):
    try:
        with open(file, encoding='utf-8') as f:
            cfg = json.load(f)
    except (OSError, ValueError) as e:
        print(f'configurazione non leggibile: {e}', file=sys.stderr)
        return 1
    m = motivi(app, prefisso, cartella, cfg, [x for x in altri.split(',') if x and x != prefisso])
    for x in m:
        print(f'cancello: {x}', file=sys.stderr)
    if m:
        return 1
    if uscita:
        fd = os.open(uscita, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            json.dump(rinforza(cfg), f)
    return 0


def main(argv):
    if len(argv) == 3 and argv[1] == 'estrai':
        return estrai(argv[2])
    if len(argv) in (6, 7) and argv[1] == 'controlla':
        return controlla(*argv[2:])
    if len(argv) == 8 and argv[1] == 'prepara':
        return controlla(*argv[2:7], uscita=argv[7])
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv))
