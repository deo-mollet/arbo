# Fonctionnement interne

Ce document décrit comment Arbo synchronise les dossiers et ce qui circule sur le réseau. Pour utiliser Arbo, le [README](../README.md) suffit.

## Rôles

- **Hôte** (`arbo host`) : serveur WebSocket et son propre dossier. C'est la **source de vérité** : chaque changement passe par lui, puis il le rediffuse aux autres.
- **Client** (`arbo join`) : se connecte, attend l'acceptation, synchronise son dossier local, puis envoie et reçoit les changements.

Les chemins échangés sont toujours **relatifs à la racine partagée** (`src/app.js`, jamais `/Users/bob/…`). C'est pourquoi chacun peut placer le dossier où il veut, même sur un autre système (les `\` de Windows deviennent `/`).

## Connexion

```mermaid
sequenceDiagram
    participant C as Client (Bob)
    participant H as Hôte (Alice)
    C->>H: nonce (16 octets aléatoires, en clair)
    H->>C: nonce
    Note over C,H: Clés = HKDF-SHA256(code de session, nonces)<br/>Tout ce qui suit est chiffré (AES-256-GCM)
    C->>H: hello { name }
    alt mauvais code
        H--xC: fermeture 4001, l'hôte n'est pas sollicité
    end
    H->>C: pending { host }
    Note over H: « Bob veut rejoindre. Accepter ? »
    H->>C: accepted { color }
    H->>C: manifest { chemin: hash }
    C->>H: get { path } pour chaque fichier manquant ou différent
    H->>C: put { path, hash, data }
```

1. **Poignée de main** : chaque côté envoie 16 octets aléatoires. Les deux dérivent, à partir du code de session et des deux nonces, une clé par sens, propre à cette connexion.
2. Le client envoie `hello`, chiffré. Si l'hôte ne peut pas le déchiffrer, la connexion est coupée (code `4001`) et l'hôte ne voit qu'une ligne « mauvais code ».
3. L'hôte décide dans son terminal : `accepted` ou `rejected`.
4. Le client compare le `manifest` avec son disque et demande les fichiers manquants ou différents : **la version de l'hôte gagne**. Les fichiers qui n'existent que chez le client sont **envoyés** à l'hôte, jamais supprimés.
5. Ensuite, synchro en direct dans les deux sens.

## Chiffrement

- Code de session : 128 bits aléatoires (`crypto.randomBytes(16)`), nouveau à chaque lancement de l'hôte.
- Clés : `HKDF-SHA256(code, nonceClient ‖ nonceHôte, "arbo v1")`, 64 octets coupés en une clé client→hôte et une clé hôte→client.
- Messages : JSON chiffré en AES-256-GCM, envoyé en trame binaire. L'IV est un compteur propre à chaque sens. Un message rejoué, réordonné ou modifié ne se déchiffre pas, et la connexion est coupée.
- Code source : [`src/secure.js`](../src/secure.js).

## Synchro en direct

Chaque côté surveille son dossier avec `fs.watch(dossier, { recursive: true })`. Pour chaque événement :

1. On attend ~100 ms sans nouvel événement sur ce chemin : WebStorm et VS Code font plusieurs écritures ou renommages pour une seule sauvegarde.
2. On relit le fichier (ou on constate qu'il n'existe plus) et on calcule son SHA-1.
3. Si le hash est égal au **dernier hash connu** pour ce chemin, on ignore : c'est notre propre écriture qui revient en écho.
4. Sinon on envoie `put` ou `delete`, et on mémorise le nouveau hash.

En **réception**, le hash est mémorisé **avant** d'écrire, pour que l'événement qui suit soit ignoré à l'étape 3. L'écriture passe par un fichier temporaire puis un `rename` atomique : un éditeur ne lit jamais un fichier à moitié écrit.

Un renommage est transmis comme `delete` suivi de `put`.

## Messages

| Message                                      | Sens          | Rôle                                            |
|----------------------------------------------|---------------|-------------------------------------------------|
| `hello { name }`                             | client → hôte | Demande d'accès                                 |
| `pending { host }`                           | hôte → client | Code valide, en attente de la décision          |
| `accepted { color }` / `rejected { reason }` | hôte → client | Décision de l'hôte (aussi envoyé à l'expulsion) |
| `manifest { files: { path: hash } }`         | hôte → client | État complet du dossier                         |
| `get { path }`                               | client → hôte | Demande le contenu d'un fichier                 |
| `put { path, hash, data, by? }`              | les deux sens | Contenu d'un fichier (`data` en base64)         |
| `delete { path, by? }`                       | les deux sens | Suppression d'un fichier ou d'un dossier        |
| `presence { users: [{ name, color, host }] }`| hôte → tous   | Qui est connecté                                |
| `board { msg }`                              | les deux sens | Message du tableau, relayé                      |

Quand l'hôte reçoit un `put` ou un `delete`, il l'applique sur son disque puis le rediffuse aux autres, avec `by` (l'auteur).

## Tableau croquis

Chaque `arbo` sert la page du tableau sur `127.0.0.1` uniquement ([`src/board-server.js`](../src/board-server.js)), avec un jeton aléatoire et une vérification de l'`Origin`. Le client relaie les messages de la page vers l'hôte dans `board { msg }`, à l'intérieur du canal chiffré ; `open` et `close` signalent l'ouverture et la fermeture d'un onglet.

| Message                                     | Sens          | Rôle                                        |
|---------------------------------------------|---------------|---------------------------------------------|
| `board { token }`                           | page → local  | Ouvre le tableau (jeton invalide : fermé)    |
| `init { me, folder, strokes, files }`       | hôte → page   | État complet à l'ouverture                  |
| `draw { id, w, pts }`                       | les deux sens | Points ajoutés à un trait (`w` = épaisseur) |
| `erase { ids }`                             | les deux sens | Traits effacés (gomme, annulation)          |
| `clear`                                     | les deux sens | Efface tout le tableau                      |
| `cursor { x, y }`                           | les deux sens | Position de la souris                       |
| `activity { user, color, op, path }`        | hôte → page   | Quelqu'un a modifié ou supprimé un fichier  |

Les traits vivent en mémoire chez l'hôte (au plus 5 000 traits de 20 000 points).

## Fichiers ignorés

| Catégorie | Motifs |
|-----------|--------|
| Outils et éditeurs | `.git`, `node_modules`, `.idea`, `.vscode`, `.DS_Store` |
| Fichiers temporaires | `*.swp`, `*~`, `*___jb_tmp___`, `*___jb_old___`, `.arbo-tmp-*` |
| Secrets | `.env`, `.env.*local`, `.env.development`, `.env.production`, `.env.test`, `*.pem`, `*.key`, `*.p12`, `id_rsa*`, `id_ed25519*` |

`.git`, `.idea` et `.vscode` restent locaux : chacun garde la configuration de son éditeur, et personne ne peut y glisser un hook ou une tâche qui s'exécute toute seule. Un motif s'applique à un nom de fichier ou de dossier, pas à un chemin.
