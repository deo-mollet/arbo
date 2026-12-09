<p align="center">
  <img src="docs/logo.svg" width="88" height="88" alt="">
</p>

<h1 align="center">Arbo</h1>

<p align="center">
  Partage un dossier en direct avec ton équipe. Chacun le garde où il veut et l'ouvre dans son éditeur.
</p>

<p align="center">
  <a href="https://github.com/deo-mollet/arbo/actions/workflows/test.yml"><img src="https://github.com/deo-mollet/arbo/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2020-339933?logo=node.js&logoColor=white" alt="Node.js 20 ou plus">
  <img src="https://img.shields.io/badge/Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-supporté-555" alt="Windows, macOS et Linux">
  <img src="https://img.shields.io/badge/installation-aucune-2457C5" alt="Aucune installation">
  <img src="https://img.shields.io/badge/chiffrement-AES--256--GCM-1E7F4F" alt="Chiffrement AES-256-GCM">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/deo-mollet/arbo?color=6B4E2E" alt="Licence MIT"></a>
</p>

<p align="center">
  <a href="#démarrage-rapide">Démarrage rapide</a> ·
  <a href="#utilisation">Utilisation</a> ·
  <a href="#tableau-croquis">Tableau croquis</a> ·
  <a href="#sécurité">Sécurité</a> ·
  <a href="#dépannage">Dépannage</a> ·
  <a href="docs/protocole.md">Fonctionnement interne</a>
</p>

<p align="center">
  <img src="docs/tableau.png" width="900" alt="Le tableau croquis d'Arbo : trois personnes dessinent un schéma ; à droite, l'équipe connectée, l'arborescence partagée avec les fichiers modifiés surlignés, et le fil d'activité.">
</p>

---

Alice héberge le projet sur son Mac et code dans WebStorm. Bob l'a dans `D:\hackathon` et code dans VS Code. Chloé l'a sur son bureau. Quand l'un d'eux enregistre un fichier, les autres l'ont **en moins d'une seconde**. Pas de compte, pas de cloud, pas de `git pull` toutes les cinq minutes.

## Fonctionnalités

- **Synchro en direct** : créations, modifications, suppressions et renommages, dans les deux sens.
- **N'importe quel éditeur** : Arbo surveille le disque, pas l'éditeur. WebStorm, VS Code, Vim, tout fonctionne.
- **L'hôte décide** : chaque personne doit être acceptée. `kick` et `ban` à tout moment.
- **Chiffré de bout en bout** : code de session secret et AES-256-GCM. Sur le Wi-Fi d'un hackathon, personne d'autre ne peut lire vos fichiers.
- **Tableau croquis partagé** : schémas à plusieurs, curseurs des autres, et qui modifie quel fichier, en direct.
- **Rien ne se perd** : rejoindre avec un dossier déjà rempli envoie tes fichiers à l'équipe au lieu de les supprimer.
- **Tes secrets restent chez toi** : `.env`, clés SSH et certificats ne sont jamais partagés.
- **Rien à installer** : Node.js suffit, sur Windows, macOS et Linux. Pas de `npm install` (la seule bibliothèque utilisée, [`ws`](https://github.com/websockets/ws), est incluse dans `vendor/`).

## Démarrage rapide

Il faut seulement [Node.js](https://nodejs.org) 20 ou plus récent (version « LTS »). Sur Windows : `winget install OpenJS.NodeJS.LTS`, puis ferme et rouvre le terminal.

Récupère Arbo avec `git clone https://github.com/deo-mollet/arbo.git`, ou télécharge le [ZIP](https://github.com/deo-mollet/arbo/archive/refs/heads/main.zip) et décompresse-le. **Aucune installation** : pas de `npm install`.

### Le plus simple : laisse Arbo te guider

| Système | Lance Arbo |
|---------|------------|
| **Windows** | **Double-clique sur `arbo.cmd`** dans le dossier `arbo` |
| **macOS / Linux** | `node bin/arbo.js` dans un terminal ouvert dans le dossier `arbo` |

Arbo pose ensuite les questions une à une :

```
● Arbo : partage un dossier en direct avec ton équipe

  1  Héberger : je partage un de mes dossiers
  2  Rejoindre : on m'a envoyé une invitation

Ton choix (1 ou 2) : 2
Colle l'invitation reçue (la ligne qui commence par « arbo join ») : arbo join 192.168.1.20:4242 projet --name <nom> --code ZtQVG_…
Ton nom : [bob] Bob
Où mettre le dossier partagé ? [C:\Users\bob\Arbo\projet]
```

- **Héberger** : choisis `1` et glisse ton dossier dans la fenêtre. Arbo affiche une **invitation** : envoie-la à ton équipe en message privé.
- **Rejoindre** : choisis `2` et colle l'invitation. Appuie sur Entrée pour garder les réponses proposées entre crochets.

Si Node.js manque, `arbo.cmd` le dit et ouvre la page de téléchargement.

### En ligne de commande

Les mêmes actions existent en une seule commande. Dans les exemples ci-dessous, remplace `arbo` par `arbo.cmd` sur Windows ou `node bin/arbo.js` sur macOS/Linux.

> [!TIP]
> Pour taper simplement `arbo` depuis n'importe quel dossier, lance `npm link` une fois dans le dossier `arbo`.

**1. Une personne héberge le dossier :**

```bash
arbo host ~/hackathon/projet --name Alice
```

```
● Arbo partage projet /Users/alice/hackathon/projet

  Envoie cette commande à ton équipe, en message privé :
    arbo join 192.168.1.20:4242 projet --name <nom> --code ZtQVG_LB0fcrP985Z5vy9g

  Tableau croquis : http://127.0.0.1:56239/?t=a1d5…  (tape « tableau » pour l'ouvrir)
```

**2. Les autres rejoignent avec cette commande**, en mettant leur nom et le dossier de leur choix :

```bash
arbo join 192.168.1.20:4242 ~/code/projet --name Bob --code ZtQVG_LB0fcrP985Z5vy9g
```

**3. L'hôte accepte :**

```
? Bob (192.168.1.34) veut rejoindre. Accepter ? [o/N] o
+ Bob a rejoint
```

Le dossier de Bob se remplit. Chacun ouvre son dossier dans son éditeur et travaille normalement. **Garde le terminal `arbo` ouvert** pendant la session.

## Utilisation

### Commandes

| Commande | Description |
|----------|-------------|
| `arbo` | Mode guidé : Arbo pose les questions une à une |
| `arbo host <dossier>` | Partage un dossier (il est créé s'il n'existe pas) |
| `arbo join <ip:port> <dossier> --name <nom> --code <code>` | Rejoint une session dans un dossier local |

| Option | Par défaut | Description |
|--------|------------|-------------|
| `--name` | ton nom d'utilisateur | Nom affiché aux autres (obligatoire pour `join`) |
| `--code` | | Code de session donné par l'hôte (`join`) |
| `--port` | `4242` | Port de l'hôte |
| `--max-size` | `10` | Taille maximale d'un fichier, en Mo |

### Dans le terminal de l'hôte

| Tape | Pour |
|------|------|
| `o` / `n` | Accepter ou refuser la demande affichée |
| `users` | Voir qui est connecté |
| `kick <nom>` | Déconnecter quelqu'un |
| `ban <nom>` | Déconnecter quelqu'un et refuser ses prochaines demandes |
| `code` | Réafficher la commande à envoyer à l'équipe |
| `tableau` | Ouvrir le tableau croquis dans le navigateur |
| `Ctrl+C` | Arrêter la session (les fichiers restent sur chaque ordinateur) |

Côté client, `tableau` ouvre aussi le tableau.

### Ignorer des fichiers

Crée un fichier `.arboignore` à la racine du dossier, avec un motif par ligne :

```gitignore
dist
*.log
coverage
```

`.git`, `node_modules`, `.idea`, `.vscode` et les secrets sont déjà ignorés ([liste complète](docs/protocole.md#fichiers-ignorés)).

## Tableau croquis

Chaque personne reçoit **son propre lien** dans son terminal. Le tableau tourne sur son ordinateur et passe par la connexion chiffrée.

- Dessine à la souris, au stylet ou au doigt, chacun dans sa couleur.
- Vois les **curseurs** des autres et qui est en train de dessiner.
- Suis l'**arborescence en direct** : un fichier modifié s'illumine dans la couleur de son auteur.
- Lis le **fil d'activité** : « Bob a modifié src/api.js, à l'instant ».
- Enregistre le tableau en **PNG**.

| Raccourci | Action |
|-----------|--------|
| `P` | Crayon |
| `E` | Gomme (efface les traits touchés) |
| `1` `2` `3` | Trait fin, moyen, épais |
| `Ctrl+Z` / `⌘Z` | Annuler mon dernier trait |
| `Échap` | Annuler « Tout effacer » |

Le tableau suit le thème clair ou sombre du système et s'adapte aux petits écrans.

## Sécurité

| Qui | Ce qu'il peut faire |
|-----|---------------------|
| Quelqu'un sur le même Wi-Fi, sans le code | **Rien** : il ne voit que des octets chiffrés, et sa connexion est coupée avant d'atteindre l'hôte |
| Quelqu'un qui a le code | Demander à entrer. **Rien** n'est envoyé tant que l'hôte n'a pas accepté |
| Une personne acceptée | Lire et modifier les fichiers **du dossier partagé seulement** |
| Un site web ouvert dans ton navigateur | **Rien** : le tableau n'accepte que sa propre page, avec son jeton |

- **Code de session de 128 bits**, nouveau à chaque lancement : impossible à deviner.
- **Chaque message est chiffré et authentifié** (AES-256-GCM, clés uniques par connexion). Un message écouté, modifié ou rejoué est inutilisable.
- **Confinement** : les chemins qui sortent du dossier (`..`, chemins absolus) et les liens symboliques sont refusés.
- **Secrets jamais partagés** : `.env`, `*.pem`, `*.key`, clés SSH.

> [!WARNING]
> Une personne acceptée peut modifier **tout** le dossier partagé, y compris les scripts de `package.json`. N'accepte que ton équipe, et envoie le code en message privé.

Les détails (poignée de main, dérivation des clés) sont dans [docs/protocole.md](docs/protocole.md#chiffrement).

## Dépannage

<details>
<summary><b>« Connexion impossible : personne n'écoute à cette adresse »</b></summary>

Vérifie l'IP et le port affichés par l'hôte, et que `arbo host` tourne toujours. La première fois, macOS ou Windows demande si Node.js peut accepter les connexions entrantes : l'hôte doit répondre **Autoriser** (sur Windows, cocher « Réseaux privés »).
</details>

<details>
<summary><b>« Hôte injoignable » sur le Wi-Fi d'un événement</b></summary>

Beaucoup de réseaux publics isolent les appareils entre eux. Deux solutions :

- un **partage de connexion** depuis un téléphone pour toute l'équipe ;
- **[Tailscale](https://tailscale.com)** sur chaque ordinateur, puis l'IP Tailscale de l'hôte (`100.x.x.x:4242`).
</details>

<details>
<summary><b>« Le port 4242 est déjà utilisé »</b></summary>

Lance l'hôte sur un autre port, par exemple `arbo host ./projet --port 5000`, et les autres rejoignent avec `:5000`.
</details>

<details>
<summary><b>Windows : « .\arbo.cmd n'est pas reconnu »</b></summary>

- Le terminal n'est pas ouvert dans le bon dossier. Avec le ZIP, le dossier s'appelle souvent `arbo-main`, parfois un dans l'autre : ouvre celui qui contient `arbo.cmd`. Le plus simple reste de **double-cliquer sur `arbo.cmd`** dans l'Explorateur.
- Ta copie date d'avant l'ajout de `arbo.cmd` : lance `git pull`, ou retélécharge le ZIP.
- PowerShell bloque `npm` et le raccourci de `npm link` (« l'exécution de scripts est désactivée ») : Arbo n'en a pas besoin, utilise `arbo.cmd`.
</details>

<details>
<summary><b>Windows : « node n'est pas reconnu »</b></summary>

Node.js n'est pas installé, ou le terminal a été ouvert avant l'installation. Installe-le (`winget install OpenJS.NodeJS.LTS` ou [nodejs.org](https://nodejs.org)), puis **ferme et rouvre** le terminal. Vérifie avec `node --version` : il faut 20 ou plus.
</details>

<details>
<summary><b>Deux personnes ont modifié le même fichier en même temps</b></summary>

La dernière sauvegarde gagne. Arbo synchronise des fichiers, pas des frappes : répartissez-vous les fichiers, ou parlez-vous avant de toucher au même.
</details>

## Limites

- **Conflits** : la dernière sauvegarde écrase la précédente. Pas d'édition simultanée caractère par caractère.
- **Fichiers entiers** : chaque sauvegarde renvoie tout le fichier. Idéal pour du code, pas pour des vidéos.
- **L'hôte doit rester connecté** : s'il s'arrête, la session aussi. Les copies locales restent intactes.
- **Reconnexion** : un fichier supprimé pendant ton absence revient quand tu te reconnectes (Arbo préfère un fichier en trop à un fichier perdu).
- Les dossiers vides ne sont pas synchronisés, et le tableau est effacé quand l'hôte s'arrête.

## Développement

```bash
npm test
```

Les tests lancent un hôte et deux clients dans des dossiers temporaires, puis vérifient la synchro, les refus, le chiffrement (rejeu, altération, mauvais code), les secrets et le tableau. L'intégration continue les exécute sur Linux, macOS et Windows, avec Node 20 et 22, sans `npm install`, et vérifie que `arbo.cmd` fonctionne même quand PowerShell bloque les scripts.

```
arbo/
├── bin/arbo.js          Interface en ligne de commande
├── src/
│   ├── host.js          Serveur, acceptation, rediffusion, tableau
│   ├── client.js        Connexion, synchro initiale, relais du tableau
│   ├── sync.js          Surveillance du dossier, écriture atomique
│   ├── secure.js        Code de session et chiffrement
│   ├── board-server.js  Page du tableau, servie en local
│   ├── paths.js         Validation des chemins, fichiers ignorés
│   └── term.js          Couleurs et questions du terminal
├── public/board.html    Tableau croquis (une seule page, sans dépendance)
├── vendor/ws/           Bibliothèque WebSocket ws 8.23.1 (MIT), incluse pour éviter npm
├── arbo.cmd             Lanceur Windows (double-clic)
└── test/                Tests (node:test)
```

Les contributions sont bienvenues : ouvre une [issue](https://github.com/deo-mollet/arbo/issues) pour discuter d'une idée, ou une pull request avec un test.

## Licence

[MIT](LICENSE)
