# Guide du code

Ce document explique comment le code d'Arbo est découpé et par où passer pour le modifier. Pour ce qui circule sur le réseau, voir [protocole.md](protocole.md) ; pour utiliser Arbo, le [README](../README.md).

## Vue d'ensemble

```mermaid
flowchart LR
    cli[cli.ts<br/>commandes, mode guidé] --> host[host.ts]
    cli --> client[client.ts]
    cli --> term[term.ts]
    host --> sync[sync.ts]
    client --> sync
    host --> secure[secure.ts]
    client --> secure
    host --> board[board-server.ts]
    client --> board
    sync --> paths[paths.ts]
    host --> paths
    client --> paths
    board -.sert.-> page[public/board.html<br/>+ board.js ← src/board/main.ts]
```

`protocol.ts` ne contient que des types : tous les modules l'importent.

## Les modules

| Fichier | Rôle | Exporte |
|---------|------|---------|
| `src/cli.ts` | Lit les arguments, lance `runHost`, `runJoin` ou le mode guidé (`wizard`), traite les commandes tapées (`users`, `kick`, `ban`, `code`, `tableau`). Seul fichier qui touche à `process.argv` et `process.exit`. | rien (point d'entrée) |
| `src/host.ts` | Serveur WebSocket. Poignée de main, demande d'acceptation (`onHello`), application et rediffusion des changements (`onPeerMessage`), état du tableau (traits en mémoire, couleurs, présence). | `host(dir, options): Promise<Host>` |
| `src/client.ts` | Connexion à l'hôte, synchro initiale à partir du `manifest`, application des `put`/`delete` reçus, relais des onglets du tableau vers l'hôte. | `join(addr, dir, options): Session` |
| `src/sync.ts` | Tout ce qui touche au disque : scan, surveillance `fs.watch`, anti-écho par hash, écriture atomique, confinement des liens symboliques. Partagé par l'hôte et le client. | `createSync(root, options): Sync` |
| `src/secure.ts` | Code de session, lecture du nonce, canal chiffré AES-256-GCM (`seal` / `open`). | `newCode`, `readNonce`, `channel` |
| `src/paths.ts` | Validation des chemins reçus (`safeRel`) et motifs ignorés (`makeIgnore`, avec `.arboignore`). | `safeRel`, `makeIgnore` |
| `src/board-server.ts` | Petit serveur HTTP + WebSocket sur `127.0.0.1` pour la page du tableau, avec jeton et vérification de l'`Origin`. | `serveBoard(onSocket)` |
| `src/term.ts` | Couleurs, horodatage des lignes, question qui reste en bas pendant que les logs défilent, ouverture du navigateur. | `style`, `terminal`, `openInBrowser` |
| `src/protocol.ts` | Types des messages (`PutMsg`, `DeleteMsg`, `BoardEvent`, `BoardAction`…). | types seulement |
| `src/board/main.ts` | Script de la page du tableau (navigateur) : dessin, gomme, annulation, curseurs, arborescence, fil d'activité, export PNG. | rien (compilé en `public/board.js`) |
| `scripts/build.ts` | esbuild : `src/cli.ts` → `arbo.js` (un seul fichier, `ws` inclus) et `src/board/main.ts` → `public/board.js`. | |

`host` et `join` ne lisent jamais le terminal : ils reçoivent `approve` et `log` en paramètres. C'est ce qui permet aux tests de lancer un hôte et deux clients dans le même processus.

## Ce qui se passe quand quelqu'un enregistre un fichier

Exemple : Bob (client) enregistre `src/api.js`.

1. **Chez Bob**, `sync.ts` reçoit l'événement de `fs.watch`, attend 100 ms de calme, relit le fichier et calcule son SHA-1 (`check`). Le hash diffère du dernier connu : il appelle `onChange(put)`.
2. `client.ts` a branché `onChange` sur `send` : le `put` est chiffré par `channel.seal` et envoyé.
3. **Chez l'hôte**, `host.ts` déchiffre (`ch.open`), voit que Bob est accepté et passe à `onPeerMessage`. `sync.applyPut` valide le chemin (`safeRel`, motifs ignorés, taille, confinement), mémorise le hash **puis** écrit via un fichier temporaire et `rename`.
4. L'hôte rediffuse le `put` aux autres clients avec `by: 'Bob'` (`toPeers`) et envoie un `activity` aux tableaux ouverts.
5. **Chez Alice et Chloé**, `client.ts` appelle `sync.applyPut`. Le `fs.watch` qui suit l'écriture retrouve le même hash et s'arrête : pas d'écho.

Quand c'est l'hôte qui enregistre, l'étape 3 n'existe pas : son propre `onChange` envoie directement à tous les clients.

## Où modifier quoi

| Je veux… | Fichier(s) |
|----------|-----------|
| Ajouter une commande au terminal de l'hôte | `src/cli.ts` (`runHost`), et la méthode correspondante dans l'objet retourné par `host()` |
| Ajouter une option (`--quelque-chose`) | `src/cli.ts` (`parseArgs` et `USAGE`), puis la passer à `host()` ou `join()` |
| Ajouter un type de message réseau | `src/protocol.ts` (le type), `host.ts` (`onPeerMessage`), `client.ts` (le `switch`), puis le tableau de [protocole.md](protocole.md#messages) |
| Ajouter un outil au tableau | `src/board/main.ts` et `public/board.html` ; si le message est nouveau, `BoardAction`/`BoardEvent` et `onBoardMessage` dans `host.ts` |
| Ignorer un nouveau type de fichier par défaut | `DEFAULT_IGNORE` dans `src/paths.ts`, et la liste de [protocole.md](protocole.md#fichiers-ignorés) |
| Changer la façon d'écrire sur le disque | `applyPut` / `applyDelete` dans `src/sync.ts` |

Après tout changement : `npm run check` (types, tests, build), puis commiter `arbo.js` et `public/board.js` régénérés avec les sources. La CI échoue si `arbo.js` n'est pas à jour.

## Règles à garder

- **Tout ce qui arrive du réseau est non fiable.** Le type `Msg` l'annonce : chaque champ est vérifié là où il sert (`typeof`, `safeRel`, `Number.isFinite`, bornes sur la taille des traits).
- **Rien n'est envoyé avant l'acceptation.** Un message d'une connexion non acceptée qui n'est pas `hello` est ignoré.
- **Les chemins réseau sont relatifs, avec des `/`.** Conversion vers le système seulement dans `sync.ts` (`abs`).
- **L'anti-écho repose sur le hash mémorisé avant l'écriture.** Écrire sur le disque sans passer par `applyPut` ferait repartir le fichier vers tout le monde.
- Les commentaires du code sont en anglais, les messages affichés en français. Une simplification assumée porte un commentaire `shortcut:` (exemple : les motifs de `.arboignore` ne s'appliquent qu'à un nom, pas à un chemin).

## Tests

`test/arbo.test.ts` utilise `node:test` sur les sources `.ts` (Node 22+ les exécute sans compilation) :

- `safeRel` et les motifs ignorés ;
- le canal chiffré : mauvais code, message rejoué, message altéré ;
- un scénario complet : un hôte et deux clients dans des dossiers temporaires, synchro dans les deux sens, `.env` jamais envoyé, demande refusée par l'hôte, mauvais code coupé avant que l'hôte soit sollicité, tableau (jeton, `Origin`, traits relayés, gomme).

`kick` et `ban` ne sont pas encore couverts par les tests.

Un nouveau comportement s'accompagne d'une assertion dans ce scénario ou d'un nouveau `test(...)`.
