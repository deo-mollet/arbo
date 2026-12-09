# Arbo — une arborescence de fichiers partagée en live

Arbo permet à un groupe de personnes de travailler sur **le même dossier** en même temps, chacun sur son ordinateur :

- Un ordinateur **héberge** le dossier (l'hôte).
- Les autres **rejoignent** avec leur nom. L'hôte **accepte ou refuse** chaque connexion.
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

# Sur l'ordinateur qui héberge (il affiche son IP et la commande à donner aux autres)
arbo host ./mon-projet --name Alice

# Sur chaque autre ordinateur (le dossier local peut être n'importe où)
arbo join 192.168.1.20:4242 ~/n-importe-ou/mon-projet --name Bob
```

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

L'hôte sert une page web sur le même port. Chaque personne reçoit **son propre lien** dans son terminal :

```
Tableau croquis : http://192.168.1.20:4242/?t=3f9a…
```

Sur ce tableau :

- **Dessin en direct** : chaque trait apparaît chez les autres pendant qu'il est tracé, dans la couleur de son auteur. Le bouton « Tout effacer » efface pour tout le monde.
- **Curseurs** des autres participants, avec leur nom.
- **Connectés** : la liste des personnes dans la session.
- **Fichiers partagés** : l'arborescence en direct ; un fichier modifié est surligné quelques secondes avec le nom de son auteur.
- **Activité en direct** : « 14:02:31 Bob a modifié src/app.js ».

Le lien contient un jeton secret donné seulement aux personnes acceptées : il cesse de fonctionner quand la personne se déconnecte ou est expulsée. Les dessins vivent en mémoire chez l'hôte (perdus quand il s'arrête).

---

## Comment ça marche

### Rôles

- **Hôte** : serveur WebSocket + son propre dossier. C'est la **source de vérité** : tout changement passe par lui et il le rediffuse aux autres.
- **Client** : se connecte, attend l'acceptation, synchronise son dossier local, puis envoie/reçoit les changements.

Les chemins échangés sont toujours **relatifs à la racine partagée** (`src/app.js`, jamais `/Users/bob/...`), c'est pourquoi chacun peut mettre le dossier où il veut, même sur un OS différent (les `\` Windows sont convertis en `/`).

### Cycle de vie d'une connexion

1. Le client envoie `hello { name }`.
2. L'hôte demande la décision dans son terminal → `accepted` ou `rejected`.
3. Si accepté, l'hôte envoie un jeton (pour le tableau) et le `manifest` : `{ chemin: hash }` de tous les fichiers.
4. Le client compare avec son disque et demande (`get`) les fichiers manquants ou différents : **la version de l'hôte gagne**. Les fichiers qui n'existent que chez le client sont **envoyés** à l'hôte, jamais supprimés : rejoindre ne détruit pas de travail local.
5. Ensuite, synchro live dans les deux sens.

### Synchro live

Chaque côté surveille son dossier avec `fs.watch(dir, { recursive: true })`. À chaque événement :

1. On relit le fichier (ou on constate qu'il n'existe plus).
2. On calcule son hash SHA-1.
3. Si le hash est identique au **dernier hash connu** pour ce chemin → on ignore (c'est notre propre écriture qui revient en écho, ou un événement en double de l'éditeur).
4. Sinon on envoie `put` ou `delete`, et on mémorise le nouveau hash.

Quand on **reçoit** un `put`/`delete`, on mémorise le hash **avant** d'écrire sur le disque, pour que l'événement du watcher soit ignoré à l'étape 3. Les écritures se font dans un fichier temporaire puis `rename` (atomique), pour qu'un éditeur ne lise jamais un fichier à moitié écrit.

Les événements sont regroupés (debounce ~100 ms par chemin) : WebStorm et VS Code font souvent plusieurs écritures/renommages pour une seule sauvegarde (« safe write »).

Un renommage est simplement vu comme `delete` + `put` : c'est suffisant pour un hackathon.

### Protocole (messages JSON sur WebSocket)

| Message                                   | Sens            | Rôle                                  |
|-------------------------------------------|-----------------|---------------------------------------|
| `hello { name }`                          | client → hôte   | Demande d'accès                       |
| `accepted { token, color }` / `rejected { reason }` | hôte → client | Décision de l'hôte (aussi envoyé à l'expulsion) |
| `manifest { files: { path: hash } }`      | hôte → client   | État complet du dossier               |
| `get { path }`                            | client → hôte   | Demande le contenu d'un fichier       |
| `put { path, hash, data }`                | les deux sens   | Contenu d'un fichier (`data` en base64) |
| `delete { path }`                         | les deux sens   | Suppression d'un fichier ou dossier   |
| `presence { users: [{name,color}] }`      | hôte → tous     | Qui est connecté                      |

Quand l'hôte reçoit un `put`/`delete` d'un client, il l'applique sur son disque puis le **rediffuse à tous les autres clients**.

Messages du tableau (même WebSocket, page web ↔ hôte) :

| Message                                     | Sens           | Rôle                                   |
|---------------------------------------------|----------------|----------------------------------------|
| `board { token }`                           | page → hôte    | Ouvre le tableau (jeton invalide = fermé) |
| `init { me, strokes, files }`               | hôte → page    | État complet à l'ouverture             |
| `draw { id, pts: [[x,y]] }`                 | les deux sens  | Points ajoutés à un trait              |
| `clear`                                     | les deux sens  | Efface le tableau pour tous            |
| `cursor { x, y }` / `{ name, color, x, y }` | les deux sens  | Position de la souris                  |
| `activity { user, color, op, path }`        | hôte → page    | Quelqu'un a modifié/supprimé un fichier |

### Fichiers ignorés

Par défaut : `.git/`, `node_modules/`, `.idea/`, `.vscode/`, `.DS_Store`, et les fichiers temporaires d'éditeur (`*.swp`, `*~`, `___jb_tmp___`, `___jb_old___`).
`.idea/` et `.vscode/` sont ignorés exprès : chacun garde la config de **son** éditeur.

Ajoutez vos propres règles dans un fichier `.arboignore` à la racine (un motif par ligne, ex. `dist/`, `*.log`).

---

## Sécurité

- **L'hôte décide** : aucune donnée n'est envoyée avant l'acceptation explicite.
- **Chemins validés** : tout `path` reçu qui est absolu ou contient `..` est rejeté (empêche d'écrire en dehors du dossier partagé).
- **Taille max** par fichier (10 Mo par défaut, `--max-size`).
- **Liens symboliques** : jamais suivis ni écrits à travers, pour qu'on ne puisse pas lire ou écrire hors du dossier.
- **Tableau** : texte des autres toujours affiché avec `textContent` (pas d'injection HTML) ; jeton requis.
- **Pas de chiffrement en local** : le WebSocket est en clair. Sur un réseau public ou via Internet, passez par un tunnel chiffré (Tailscale, `ngrok http 4242` → `wss://…`).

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
│   ├── client.js       # connexion, synchro initiale
│   ├── sync.js         # watcher + hash + écriture atomique (partagé host/client)
│   └── paths.js        # normalisation et validation des chemins, ignore
├── public/board.html   # tableau croquis (une seule page, sans dépendance)
└── test/
    └── sync.test.js    # 2 dossiers temporaires, vérifie qu'un changement se propage
```

## Tests

```bash
npm test
```

Lance un hôte et deux clients dans des dossiers temporaires et vérifie : synchro initiale, envoi des fichiers locaux, propagation client → hôte → autre client, suppression, refus d'un utilisateur, accès au tableau (jeton valide et invalide).

## Idées pour la suite

- Interface web de l'hôte avec boutons Accepter/Refuser
- Mot de passe de session en plus de l'approbation
- Gomme / annuler sur le tableau, export PNG
- Édition simultanée d'un même fichier sans conflit (CRDT, Yjs)
