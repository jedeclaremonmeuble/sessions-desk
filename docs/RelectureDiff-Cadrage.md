# Cadrage — relire le diff d'une session et lui renvoyer des commentaires

- **Sans ticket.** Origine : la page montre l'écran et la conversation d'une session, et l'état git de son worktree,
  mais pas ce qu'elle a changé dans le code. Pour relire, il faut ouvrir un éditeur ou la pull request, puis retaper
  ses remarques dans la session.
- Date : 25/11/2026. **Le lot 1 est fait** (`server/src/review.ts`, `page/app.js` section « Relecture du diff »,
  `server/test/review.test.ts`, `server/test/review-page.test.ts`). **Le lot 2 aussi** (même section de la page,
  « commentaires » ; `server/test/review-comments-page.test.ts`). **Le lot 3 aussi** (`server/src/review-turn.ts`,
  périmètres `commits` et `last-turn` de `review.ts` ; `server/test/review-turn.test.ts`,
  `server/test/review-scopes-page.test.ts`). Tout le cadrage est fait.
- Inspiration : les panneaux de relecture de diff des multiplexeurs de terminaux pour agents (diff à côté de l'agent,
  commentaires par ligne envoyés d'un coup).
- Voisins : `docs/ARCHITECTURE.md` (sections « Where a session's status comes from », « The HTTP server », « The
  page »), `server/src/gitpr.ts`, `server/src/worktrees.ts`, `server/src/indicators.ts`, `server/src/files.ts`,
  `server/src/upload.ts`, `server/src/actions.ts`, `page/app.js` (section « Worktrees du poste »).

## 1. Constat

Lu dans le dépôt le 25/11/2026, sur `main`, et mesuré sur un poste.

**Aucun diff n'est montré pour une session ordinaire.** Le seul diff de la page est celui d'une livraison du module
`launcher` (`/api/launcher/delivery-diff`), fourni par l'orchestrateur lui-même. Pour une session, la page connaît
seulement des compteurs : fichiers non commités (15 noms au plus), commits non poussés, avance et retard sur la
branche principale (`gitInfo`, `gitpr.ts`), et la même chose par worktree (`worktrees.ts`).

**Le serveur sait déjà lancer git sans gêner.** `run('git', ['--no-optional-locks', '-C', dir, …])` avec délai et
tampon de 16 Mo ; la branche principale d'un dépôt est déjà déterminée (`info.base`). Les lectures lourdes se font
hors de la file des actions (boucle de fond des worktrees, `/api/indicators` à la demande).

**Ce que le transcript dit des changements d'un tour** (mesuré sur un transcript de 9,4 Mo d'une session de ce
dépôt) :

| Élément | Occurrences | Ce qu'il donne |
|---|---|---|
| `structuredPatch` et `originalFile` dans `toolUseResult` | 20 | le patch exact de chaque Edit ou Write réussi |
| `turn_duration` | 44 | la fin de chaque tour, donc ses bornes |
| `file-history-snapshot` | 18 | un instantané par message de l'utilisateur ; copies sous `~/.claude/file-history/<session>/` |

Biais : une seule session mesurée ; le format n'est pas documenté et peut changer avec Claude Code. Un fichier
modifié par une commande shell (formateur, génération de code, `git mv`) n'apparaît dans aucun de ces éléments.

**Un message envoyé depuis la page tient sur une ligne.** `cleanLine` (`actions.ts`) aplatit sauts de ligne et
tabulations. Le texte long passe déjà par un fichier : `/api/upload` l'écrit sous `~/.claude/uploads<suffixe>/<jour>/`
et la page insère son chemin dans le message ; ce dossier est déjà lisible par `/api/file`.

**Les vues pleine page existent.** Worktrees, mosaïque, déploiements : une adresse `?view=…`, une touche, ouvrables
dans une seconde fenêtre.

## 2. Existant

- `indicators.ts` relève déjà, de façon incrémentale, les fichiers qu'une session a écrits (`scanOutputs`, sur
  `toolUseResult.filePath`) et la durée des tours (`scanTurns`). Il ne lit pas `structuredPatch`.
- `files.ts` sert un fichier d'une session avec ses refus : secrets (`.env`, clés, certificats), `.git`, partages
  réseau, 20 Mo, jamais exécuté sur l'origine du serveur.
- La vue worktrees liste chaque worktree avec sa session, sa branche et sa pull request, et sait ouvrir la session.
- L'envoi à une session refuse une invite non vide, un dialogue ou un menu ouvert, et relit l'écran avant de taper.
- Aucune tentative passée de vue de diff dans l'historique du dépôt.

## 3. Décisions

Prises par le propriétaire du dépôt le 25/11/2026 (D1 à D4), les suivantes par défaut évident.

- **D1 — Le périmètre par défaut est « branche ».** Tout ce que la branche a changé depuis son point de départ sur
  la branche principale (`git diff <merge-base>...`), commits compris, plus le non commité en second onglet du même
  lot. Raison : les sessions commitent et ouvrent leur pull request seules ; « non commité » seul serait souvent vide.
- **D2 — « Dernier tour » vient des patchs du transcript.** Exact pour ce que Claude a écrit par ses outils, sans rien
  écrire dans le dépôt. La vue dit en clair que les fichiers changés par une commande shell n'y figurent pas.
  Écarté : un instantané git par tour (écrit des objets dans les dépôts, coûte à chaque tour, ne couvre que l'avenir).
- **D3 — Une vue pleine page**, `?view=review`, liste des fichiers à gauche et diff à droite, ouverte depuis une
  session ou depuis une ligne de worktree, même sans session ouverte dedans. Écarté : un onglet du détail, trop étroit
  et inutilisable pour un worktree sans session.
- **D4 — Les commentaires partent dans un fichier joint.** Un fichier Markdown (fichier, lignes, extrait, texte de
  chaque commentaire) écrit dans le dossier des pièces jointes, puis une ligne envoyée à la session qui lui dit de le
  lire. Raison : un message tient sur une ligne ; le fichier garde la mise en forme et reste consultable.
- **D5 — Lecture seule côté dépôt.** La vue ne modifie aucun fichier, n'indexe rien, ne commite rien et ne publie
  rien sur la pull request. Seules des commandes git de lecture, avec `--no-optional-locks`.
- **D6 — L'envoi reste une action explicite**, soumise aux garde-fous existants : session ouverte, invite vide, ni
  dialogue ni menu, écran relu au clic. Refusé : les commentaires restent dans la page. Tout part ou rien.
- **D7 — Le diff se calcule à la demande**, hors de la file des actions et hors de l'état servi chaque seconde :
  d'abord la liste des fichiers (`--numstat`), puis le diff d'un fichier quand on l'ouvre.
- **D8 — Mêmes refus que les fichiers.** Un fichier de secrets n'est jamais montré, même modifié (son nom apparaît,
  pas son contenu) ; un binaire et un fichier au-delà d'un plafond (2 Mo ou 50 000 lignes) ne sont pas diffés.
- **D9 — Lisible à distance, envoi compris**, comme l'écran et la conversation aujourd'hui : le diff ne révèle rien
  de plus que `/api/file` sur les mêmes dossiers.
- **D10 — Pas de coloration syntaxique** au lot 1 : la page n'a ni dépendance ni étape de build. Ajouts et retraits
  se distinguent par la couleur **et** par le signe `+` / `-`.
- **D11 — Les commentaires non envoyés vivent dans le navigateur** (`localStorage`, par worktree et par commit de
  tête). Quand le code sous un commentaire a changé, il est marqué périmé, pas supprimé.

## 4. Lots proposés

Aucun réglage nouveau et aucune migration. Chaque lot : une pull request, serveur et page.

### Lot 1 — lire le diff d'une branche

- Serveur : `server/src/review.ts`. Deux routes de lecture, ajoutées aux ensembles de routes de `http.ts` et à
  `server/test/security.test.ts` : la liste des fichiers changés d'un dossier pour un périmètre (`branch`,
  `uncommitted`), et le diff d'un fichier. Le dossier doit être celui d'une session connue ou d'un worktree relevé.
- Page : vue `?view=review`, onglets « Branche » et « Non commité », liste des fichiers avec ajouts et retraits,
  diff unifié, changement suivant et précédent au clavier, lien vers la pull request. Entrées : bouton dans l'en-tête
  d'une session, action sur une ligne de worktree.
- Recette : sur le profil de démonstration, une session dont le worktree porte deux commits et un fichier non commité ;
  un fichier renommé, un binaire, un `.env` modifié, un fichier trop gros ; un dépôt sans branche principale connue.
- Valeur seule : relire ce qu'une session a fait sans quitter la page, y compris depuis le téléphone.

### Lot 2 — commenter et renvoyer

- Page : sélection d'une ligne ou d'une plage, commentaire, liste des commentaires, marque « périmé ».
- Serveur : une action qui écrit le fichier de relecture dans les pièces jointes et tape la ligne dans la session,
  par la file des actions, avec les garde-fous de l'envoi. Un préfixe facultatif (« Corrige chaque commentaire, puis
  lance les tests ») s'ajouterait en réglage d'affichage si le besoin se confirme.
- Recette : envoi à une session inactive ; refus sur un dialogue de permission, sur une invite occupée, sur une
  session fermée ; les commentaires restent après un refus.

Retenu au lot 2 (25/11/2026) : **aucune route nouvelle**. La page écrit le fichier par `/api/upload` puis envoie la
ligne par `/api/send` : les garde-fous de l'envoi s'appliquent tels quels, et une session au travail met la relecture
en file comme n'importe quelle réponse. Le préfixe facultatif n'est pas fait (pas de besoin constaté) ; « Copier »
sert quand aucune session n'est ouverte dans le dossier. Avec plusieurs sessions dans le dossier, on choisit la cible.

### Lot 3 — « dernier tour » et « commits »

- Serveur : `indicators.ts` relève `structuredPatch` par tour, de façon incrémentale ; périmètre `last-turn` servi
  depuis ces patchs ; périmètre `commits` (un commit ou une plage choisis dans la liste des commits de la branche).
- Page : deux onglets de plus ; « Dernier tour » porte l'avertissement de D2 et se vide quand un tour commence.
- Recette : un tour qui modifie deux fois le même fichier ; un tour sans écriture ; un transcript dont une ligne est
  illisible (ignorée, jamais fatale).

### Ce que le lot 3 a mesuré et retenu (25/11/2026)

- **Le fichier d'origine n'est plus gardé pour une modification** (`originalFile` vide, `contentNotInModelContext`) :
  seul le patch l'est. Plusieurs modifications d'un même fichier dans un tour ne peuvent donc pas être fusionnées en
  un diff : elles sont montrées l'une après l'autre, chacune avec les numéros de ligne du moment. La vue le dit.
- **Le tour commence au dernier message reçu** (dernière ligne `user` qui n'est ni un résultat d'outil, ni une ligne
  interne, ni celle d'un sous-agent), pas à une ligne `turn_duration` : celle-ci ne s'écrit qu'en fin de tour.
- **Les sous-agents comptent** : leurs écritures datées d'après le début du tour sont lues dans leurs transcripts.
- **Pas de relecture automatique** : « Actualiser » relit le tour ; la vue ne se vide pas seule quand un tour commence.
- **Commits** : seuls les commits de la branche se choisissent (200 au plus) ; la plage est remise dans l'ordre par
  le serveur. Un commentaire posé sur une plage ne vaut que pour elle, et le fichier de relecture la cite.
- `indicators.ts` n'a pas été touché : la lecture du tour part de la fin du transcript, à la demande.
- **Constaté en service le jour même** : une session lancée dans la copie principale écrit dans un worktree qu'elle
  crée à côté ; « dernier tour », ouvert depuis elle, relisait donc la copie principale et ne montrait rien. Corrigé :
  la vue nomme les worktrees relevés où le tour a écrit, un clic y ouvre la relecture, et la session d'origine reste
  celle dont on lit le tour et à qui partent les commentaires.

## 5. Risques et ce qu'on ne fera pas

- **Format du transcript non documenté** (lot 3) : une mise à jour de Claude Code peut vider « dernier tour ». La vue
  le dit (« aucun patch lu ») au lieu de montrer un diff faux ; les autres périmètres n'en dépendent pas.
- **Gros diffs** : une branche de plusieurs centaines de fichiers. La liste est plafonnée et le diff se charge fichier
  par fichier ; un délai dépassé rend une erreur lisible, jamais une page figée.
- **Secrets dans un diff** : mêmes refus que `files.ts`, vérifiés par un test de sécurité.
- **Renommages** : git peut apparier le mauvais fichier ; on affiche ce que git dit, sans heuristique de plus.
- On ne fera pas : éditer un fichier depuis la page, indexer ou commiter, publier des commentaires sur la pull
  request, une vue côte à côte, la coloration syntaxique, la relecture d'un dépôt d'une autre machine (`peers`) au
  premier lot.

## 6. Questions ouvertes

Toutes au propriétaire du dépôt ; aucune ne bloque le lot 1.

1. **Le fichier de relecture doit-il aussi lister les fichiers relus sans commentaire ?** Change le contenu du
   fichier du lot 2 : la session saurait ce qui a été approuvé tel quel.
2. **Faut-il relire à distance le worktree d'une autre machine ?** Demanderait de relayer les deux routes de lecture
   aux pairs ; à décider après usage du lot 1.
3. ~~Un raccourci clavier pour la vue ?~~ Fait au lot 1 : `v` depuis une session ; dans la vue, `j` / `k` (bloc),
   `J` / `K` (fichier), `u` (périmètre).
