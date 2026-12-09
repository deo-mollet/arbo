# Arbo — une arborescence de fichiers partagée en live

Arbo permet à un groupe de personnes de travailler sur **le même dossier** en même temps, chacun sur son ordinateur :

- Un ordinateur **héberge** le dossier (l'hôte).
- Les autres **rejoignent** avec leur nom et le **code secret** de la session. L'hôte **accepte ou refuse** chaque connexion.
- Tout le trafic est **chiffré** (AES-256-GCM) : sur le même Wi-Fi, personne d'autre ne peut lire ni modifier tes fichiers.
- Chaque modification (création, édition, suppression, renommage) est **propagée en live** à tout le monde.
- Chacun place sa copie **où il veut** sur sa machine et l'ouvre avec **l'éditeur de son choix** (WebStorm, VS Code, Vim…). Arbo surveille le disque, pas l'éditeur.
- Un **tableau croquis** dans le navigateur : tout le monde dessine dessus en direct, voit les curseurs des autres, l'arborescence partagée et qui modifie quel fichier.

```
             ┌──────────── Hôte (Alice) ────────────┐
             │  ~/projets/hackathon   ← source de vérité
             │  arbo host ./hackathon               │
             └───────▲──────────────────▲───────────┘
                     │ WebSocket        │ WebSocket
     ┌───────────────┴───┐        ┌─────┴──────────────────┐
     │ Bob — VS Code     │        │ Chloé — WebStorm       │
     │ D:\code\hack      │        │ ~/Desktop/equipe       │
     │ arbo join …       │        │ arbo join …            │
     └───────────────────┘        └────────────────────────┘
```

---

## Démarrage rapide

Prérequis : **Node.js 20+** (pour `fs.watch` récursif sur macOS, Windows et Linux). Tout le monde récupère ce dépôt, puis :

```bash
npm install
npm link        # rend la commande `arbo` disponible partout (sinon : node bin/arbo.js …)

# Sur l'ordinateur qui héberge (il affiche son IP, le code secret et la commande à donner aux autres)
arbo host ./mon-projet --name Alice

# Sur chaque autre ordinateur (le dossier local peut être n'importe où)
arbo join 192.168.1.20:4242 ~/n-importe-ou/mon-projet --name Bob --code ZtQVG_LB0fcrP985Z5vy9g
```

Le code change à chaque démarrage de l'hôte. **Envoie-le en message privé** (pas sur un écran projeté ni dans un canal public).

Options : `--port 4242` (hôte), `--max-size 10` (taille max d'un fichier, en Mo).

Côté hôte, chaque demande s'affiche :

```
? Bob (192.168.1.34) veut rejoindre. Accepter ? [o/N]
```

- `o` → Bob reçoit tout le dossier, puis les changements en live.
- `N` (ou Entrée) → la connexion est fermée, Bob voit « Refusé par l'hôte ».

Commandes disponibles dans le terminal de l'hôte :

| Commande        | Effet                                        |
|-----------------|----------------------------------------------|
| `users`         | Liste les personnes connectées               |
| `kick <nom>`    | Déconnecte quelqu'un                         |
| `ban <nom>`     | Déconnecte et refuse automatiquement ce nom  |

---

## Tableau croquis

Chaque personne reçoit **son propre lien** dans son terminal, qui pointe vers **son propre ordinateur** :

```
Tableau croquis (sur cet ordinateur) : http://127.0.0.1:56243/?t=3f9a…
```

`arbo` sert la page uniquement sur 127.0.0.1 et relaie le tableau vers l'hôte dans la connexion chiffrée : rien du tableau ne passe en clair sur le réseau.

Sur ce tableau :

- **Dessin en direct** : chaque trait apparaît chez les autres pendant qu'il est tracé, dans la couleur de son auteur. Le bouton « Tout effacer » efface pour tout le monde.
- **Curseurs** des autres participants, avec leur nom.
- **Connectés** : la liste des personnes dans la session.
- **Fichiers partagés** : l'arborescence en direct ; un fichier modifié est surligné quelques secondes avec le nom de son auteur.
- **Activité en direct** : « 14:02:31 Bob a modifié src/app.js ».

Le lien contient un jeton aléatoire, et seule la page d'Arbo elle-même (vérification de l'`Origin`) peut s'y connecter : un site web ouvert dans un autre onglet ne peut pas y accéder. Les dessins vivent en mémoire chez l'hôte (perdus quand il s'arrête).

---

## Comment ça marche

### Rôles

- **Hôte** : serveur WebSocket + son propre dossier. C'est la **source de vérité** : tout changement passe par lui et il le rediffuse aux autres.
- **Client** : se connecte, attend l'acceptation, synchronise son dossier local, puis envoie/reçoit les changements.

Les chemins échangés sont toujours **relatifs à la racine partagée** (`src/app.js`, jamais `/Users/bob/...`), c'est pourquoi chacun peut mettre le dossier où il veut, même sur un OS différent (les `\` Windows sont convertis en `/`).

### Cycle de vie d'une connexion

1. **Poignée de main** : chaque côté envoie un nombre aléatoire (`nonce`, en clair). Les deux dérivent des clés propres à cette connexion à partir du code de session et des deux nonces (HKDF-SHA256).
2. Le client envoie `hello { name }`, **chiffré**. Si l'hôte ne peut pas le déchiffrer (mauvais code), la connexion est coupée (code 4001) **sans même te le demander**.
3. L'hôte demande la décision dans son terminal → `accepted` ou `rejected`.
4. Si accepté, l'hôte envoie le `manifest` : `{ chemin: hash }` de tous les fichiers.
5. Le client compare avec son disque et demande (`get`) les fichiers manquants ou différents : **la version de l'hôte gagne**. Les fichiers qui n'existent que chez le client sont **envoyés** à l'hôte, jamais supprimés : rejoindre ne détruit pas de travail local.
6. Ensuite, synchro live dans les deux sens.

### Synchro live

Chaque côté surveille son dossier avec `fs.watch(dir, { recursive: true })`. À chaque événement :

1. On relit le fichier (ou on constate qu'il n'existe plus).
2. On calcule son hash SHA-1.
3. Si le hash est identique au **dernier hash connu** pour ce chemin → on ignore (c'est notre propre écriture qui revient en écho, ou un événement en double de l'éditeur).
4. Sinon on envoie `put` ou `delete`, et on mémorise le nouveau hash.

Quand on **reçoit** un `put`/`delete`, on mémorise le hash **avant** d'écrire sur le disque, pour que l'événement du watcher soit ignoré à l'étape 3. Les écritures se font dans un fichier temporaire puis `rename` (atomique), pour qu'un éditeur ne lise jamais un fichier à moitié écrit.

Les événements sont regroupés (debounce ~100 ms par chemin) : WebStorm et VS Code font souvent plusieurs écritures/renommages pour une seule sauvegarde (« safe write »).

Un renommage est simplement vu comme `delete` + `put` : c'est suffisant pour un hackathon.

### Protocole (messages JSON chiffrés sur WebSocket)

Après la poignée de main, chaque message est du JSON chiffré en AES-256-GCM, envoyé en trame binaire : une clé par sens, un compteur comme IV. Un message rejoué, réordonné ou modifié ne se déchiffre pas et coupe la connexion.

| Message                                   | Sens            | Rôle                                  |
|-------------------------------------------|-----------------|---------------------------------------|
| `hello { name }`                          | client → hôte   | Demande d'accès                       |
| `accepted { color }` / `rejected { reason }` | hôte → client | Décision de l'hôte (aussi envoyé à l'expulsion) |
| `manifest { files: { path: hash } }`      | hôte → client   | État complet du dossier               |
| `get { path }`                            | client → hôte   | Demande le contenu d'un fichier       |
| `put { path, hash, data }`                | les deux sens   | Contenu d'un fichier (`data` en base64) |
| `delete { path }`                         | les deux sens   | Suppression d'un fichier ou dossier   |
| `presence { users: [{name,color}] }`      | hôte → tous     | Qui est connecté                      |
| `board { msg }`                           | les deux sens   | Message du tableau relayé (voir plus bas) |

Quand l'hôte reçoit un `put`/`delete` d'un client, il l'applique sur son disque puis le **rediffuse à tous les autres clients**.

Messages du tableau (page web ↔ `arbo` local, puis relayés à l'hôte dans `board { msg }`, avec `open`/`close` quand un onglet s'ouvre ou se ferme) :

| Message                                     | Sens           | Rôle                                   |
|---------------------------------------------|----------------|----------------------------------------|
| `board { token }`                           | page → local   | Ouvre le tableau (jeton invalide = fermé) |
| `init { me, strokes, files }`               | hôte → page    | État complet à l'ouverture             |
| `draw { id, pts: [[x,y]] }`                 | les deux sens  | Points ajoutés à un trait              |
| `clear`                                     | les deux sens  | Efface le tableau pour tous            |
| `cursor { x, y }` / `{ name, color, x, y }` | les deux sens  | Position de la souris                  |
| `activity { user, color, op, path }`        | hôte → page    | Quelqu'un a modifié/supprimé un fichier |

### Fichiers ignorés

Par défaut : `.git/`, `node_modules/`, `.idea/`, `.vscode/`, `.DS_Store`, et les fichiers temporaires d'éditeur (`*.swp`, `*~`, `___jb_tmp___`, `___jb_old___`).
`.idea/` et `.vscode/` sont ignorés exprès : chacun garde la config de **son** éditeur, et personne ne peut y glisser une tâche qui s'exécute toute seule (ni un hook dans `.git/`).

**Secrets jamais partagés** : `.env`, `.env.local`, `.env.*.local`, `.env.development`, `.env.production`, `.env.test`, `*.pem`, `*.key`, `*.p12`, `id_rsa*`, `id_ed25519*`. (`.env.example` est partagé.)

Ajoutez vos propres règles dans un fichier `.arboignore` à la racine (un motif par ligne, ex. `dist/`, `*.log`).

---

## Sécurité

Qui peut faire quoi :

| Personne                                | Ce qu'elle peut faire                                                   |
|-----------------------------------------|-------------------------------------------------------------------------|
| Quelqu'un sur le même Wi-Fi, sans le code | Rien : il ne voit que des octets chiffrés, et sa connexion est coupée avant d'atteindre l'hôte |
| Quelqu'un qui a le code, pas encore accepté | Attendre ; rien n'est envoyé tant que l'hôte n'a pas tapé `o`         |
| Une personne acceptée                   | Lire et modifier les fichiers **du dossier partagé seulement**          |
| Un site web ouvert dans ton navigateur  | Rien : le tableau refuse les autres origines et exige le jeton          |

Protections :

- **Code de session de 128 bits**, nouveau à chaque démarrage : impossible à deviner, même hors ligne à partir du trafic capturé.
- **Chiffrement et authentification de chaque message** (AES-256-GCM, clés uniques par connexion et par sens via HKDF). Protège contre l'écoute, la modification et le rejeu.
- **L'hôte décide** : seule une personne qui a le code arrive jusqu'à la question « Accepter ? ». `kick`/`ban` à tout moment. Les tentatives avec un mauvais code s'affichent chez l'hôte.
- **Connexions inactives coupées** après 15 s si la personne ne s'est pas présentée.
- **Confinement au dossier** : chemins absolus ou contenant `..` refusés ; liens symboliques jamais suivis (ni en lecture ni en écriture) ; `.git/`, `.vscode/`, `.idea/` et les secrets jamais échangés.
- **Taille max** par fichier (10 Mo par défaut, `--max-size`).
- **Tableau local** : servi sur 127.0.0.1 uniquement, jeton aléatoire, `Origin` vérifiée, texte des autres affiché avec `textContent` (pas d'injection HTML).

Ce que ça ne protège pas :

- **Les personnes que tu acceptes** peuvent modifier tout le dossier partagé (ex. un script `npm` dans `package.json`). N'accepte que ton équipe.
- **Le code lui-même** : quiconque le voit peut demander à entrer (mais tu dois toujours accepter).
- L'hôte ne prouve pas son identité autrement que par la connaissance du code : vérifie l'IP que tu tapes.

---

## Limites connues (choix assumés pour le hackathon)

- **Conflits : la dernière écriture gagne.** Si deux personnes sauvegardent le même fichier à la même seconde, l'une des deux versions est écrasée. Pas d'édition collaborative caractère par caractère (ce serait du CRDT, type Yjs).
- **Fichiers entiers** envoyés à chaque sauvegarde, pas des diffs. Parfait pour du code, pas pour des vidéos de 2 Go.
- **Hôte obligatoire** : si l'hôte se déconnecte, la session s'arrête. Les copies locales restent intactes.
- Les dossiers vides ne sont pas synchronisés (comme Git).
- Un fichier supprimé par les autres pendant qu'on était déconnecté **revient** quand on se reconnecte (on préfère renvoyer un fichier en trop que d'en perdre un).
- `.arboignore` : un motif s'applique à un nom (`dist`, `*.log`), pas à un chemin (`src/*.js`).

---

## Structure du projet

```
arbo/
├── package.json        # dépendance unique : ws
├── bin/arbo.js         # CLI : `host` et `join`, prompt d'acceptation
├── src/
│   ├── host.js         # serveur WebSocket, approbation, rediffusion
│   ├── client.js       # connexion, synchro initiale, relais du tableau
│   ├── secure.js       # code de session, poignée de main, chiffrement AES-256-GCM
│   ├── board-server.js # serveur local (127.0.0.1) de la page du tableau
│   ├── sync.js         # watcher + hash + écriture atomique (partagé host/client)
│   └── paths.js        # normalisation et validation des chemins, ignore
├── public/board.html   # tableau croquis (une seule page, sans dépendance)
└── test/
    └── sync.test.js    # hôte + 2 clients en local, sécurité comprise
```

## Tests

```bash
npm test
```

Lance un hôte et deux clients dans des dossiers temporaires et vérifie : synchro initiale, envoi des fichiers locaux, propagation client → hôte → autre client, suppression, refus d'un utilisateur, mauvais code coupé sans solliciter l'hôte, trame en clair refusée, chiffrement (rejeu, altération, mauvais code), secrets non partagés, tableau (jeton, `Origin`, relais chiffré).

## Idées pour la suite

- Interface web de l'hôte avec boutons Accepter/Refuser
- Code de session réutilisable entre deux redémarrages de l'hôte
- Gomme / annuler sur le tableau, export PNG
- Édition simultanée d'un même fichier sans conflit (CRDT, Yjs)
