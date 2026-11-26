# Cadrage — relire le diff là où la session a vraiment travaillé

- **Sans ticket.** Origine : une session lancée dans un worktree partagé a fait sa modification dans un autre worktree,
  qu'elle a créé à côté, et y a ouvert sa pull request. « Relire le diff », ouvert depuis elle, montre le dossier de
  lancement : « 0 fichier, rien de commité sur cette branche », alors que la pull request est affichée juste au-dessus.
- Date : 26/11/2026. **Le lot 1 est fait** (`server/src/review-places.ts`, route `/api/review/places`, `page/app.js`
  section « Relecture du diff », « lieux de la session » ; `server/test/review-places.test.ts`,
  `server/test/review-places-page.test.ts`). **Le lot 2 aussi** (`opt.head` dans `server/src/review.ts`,
  `Worktrees.prOf` et `prGone`, lieu « gone » ; `server/test/review-pr.test.ts`). **Le lot 3 aussi** (`pickWorkWt` et `Dashboard.gitDir` dans
  `server/src/state.ts`, `Worktrees.prPlace`, `sessionUses`).
- Voisins : le cadrage de la relecture du diff, dans `docs/` (ses trois lots sont faits) ; `docs/ARCHITECTURE.md`
  (« Where a session's status comes from ») ; `server/src/review.ts`, `server/src/review-turn.ts`,
  `server/src/worktrees.ts`, `server/src/state.ts` (`workCites`, choix du worktree de travail),
  `server/src/indicators.ts` (`scanOutputs`), `page/app.js` (section « Relecture du diff »).

## 1. Constat

Lu dans le dépôt sur `main` et mesuré sur un poste le 26/11/2026, par les routes de lecture du serveur en service
(`/api/state`, `/api/worktrees`, `/api/indicators`) et par des commandes git de lecture.

**La relecture s'ouvre sur un seul dossier : le « dossier git » de la session** (`it.git.top`, touche `v` et lien
« relire le diff »). Ce dossier vient de `Dashboard.gitDir` : le worktree de travail deviné dans le transcript
(`wt`), sinon le dossier de lancement.

**Le worktree deviné est faux quand la session est lancée dans un worktree.** `workCites` compte, pour chacun des dix
derniers messages, les worktrees `.claude/worktrees/<nom>` cités par le dossier courant, les fichiers écrits et les
`cd` / `git -C`. Le dossier courant figure sur toutes les lignes : une session lancée dans un worktree le cite donc à
chaque message, et il l'emporte sur celui où elle a écrit. Dans le cas d'origine : dossier git = worktree de lancement
(tête détachée, au niveau de la branche principale), alors que le seul fichier du dépôt écrit par la session est dans
un autre worktree, sur la branche de sa pull request.

**Le serveur connaît déjà les deux bons indices.**

| Indice | Où | Ce qu'il donne dans le cas d'origine |
|---|---|---|
| Fichiers écrits par la session, sur toute sa durée | `scanOutputs` (`indicators.ts`), servi par `/api/indicators` | 3 fichiers, dont 1 dans le worktree de la pull request et 2 hors de tout dépôt |
| Worktree qui tient un chemin | `Worktrees.containing` + `ownerRoot` (`review-turn.ts`) | la racine du bon worktree |
| Worktree d'une pull request | `repo.prs` (branche → PR) et `git worktree list`, dans `worktrees.ts` | le bon worktree, mais seulement après le relevé suivant (liste toutes les 5 min, PR toutes les 10 min) : absent au moment de la mesure, 3 minutes après le commit |

L'onglet « Dernier tour » s'en sert déjà (« ce tour a écrit dans X — clique pour relire là »), mais pour le dernier
tour seulement : les onglets « Branche », « Non commité » et « Commits » restent sur le dossier git.

**Ampleur, sur 62 sessions interactives ouvertes** (un instantané, un seul poste) :

| Mesure | Sessions |
|---|---|
| Avec une pull request | 27 |
| … dont le worktree de la PR est bien le dossier relu | 6 |
| … dont le worktree de la PR est ailleurs sur le poste | 10 |
|     — relecture vide (cas d'origine) | 6 |
|     — relecture **d'une autre branche** que celle de la PR | 4 |
| … dont la PR n'a aucun worktree sur le poste | 11 (7 mergées, 2 ouvertes, 1 fermée, 1 d'état inconnu) |

Le dossier relu est souvent partagé : 36 sessions ont pour dossier git la copie principale d'un même dépôt, 9 un même
worktree de lancement. Dans un dossier partagé, « Branche » montre la branche qui s'y trouve, quelle que soit la
session d'où l'on vient : c'est le second défaut, plus trompeur que le vide.

**Sans worktree, le diff reste lisible en local.** Sur les 500 dernières pull requests d'un dépôt, le commit de tête
est dans les objets git locaux pour 464 (25 ouvertes sur 26, 424 mergées sur 459, 15 fermées sur 15) ; pour les 18
pull requests de ce dépôt portées par une session ouverte, 18 sur 18.

Biais : un poste, un instantané, une façon de travailler (sessions lancées par un orchestrateur dans un worktree
partagé, puis un worktree par chantier). Le lien session → PR vient de la ligne `pr-link` du transcript, héritée entre
sessions qui se relaient : une session peut porter la PR d'un travail qu'elle n'a pas écrit elle-même.

## 2. Existant

- `Review.list(dir, scope)` sait relire n'importe quelle racine de worktree relevé ; `/api/review` refuse tout autre
  dossier. Rien à changer pour relire un autre worktree connu.
- La page garde la session d'origine quand on change de dossier (`rvFrom`, `rvSessions`) : les commentaires partent à
  elle, même si son dossier git est ailleurs.
- `elsewhere` (`review-turn.ts`) regroupe des chemins écrits par worktree connu, en écartant les fichiers disparus et
  ceux d'un dépôt imbriqué non relevé.
- `scanOutputs` relève les fichiers écrits de façon incrémentale, sous-agents compris, mais ne les range pas par
  worktree et n'est lu qu'à la demande.
- Aucune tentative passée, hors le correctif « ce tour a écrit dans… » du lot 3 de la relecture.

## 3. Décisions

D1 à D3 prises par le propriétaire du dépôt le 26/11/2026 ; les suivantes par défaut évident.

- **D1 — « Relire le diff » s'ouvre dans le bon worktree**, avec en tête une rangée « lieux de la session » pour
  passer de l'un à l'autre, dossier de lancement compris. Écarté : rester sur le dossier de lancement avec un bandeau
  (un écran vide et un clic de plus à chaque fois) ; une vue fusionnée de tous les worktrees (chaque lieu a sa branche,
  sa base et ses commits : « Commits » et « Non commité » deviendraient ambigus).
- **D2 — Une pull request sans worktree se relit depuis git local, en lot 2** : `git diff <base>...<tête>` quand le
  commit de tête est dans les objets du dépôt, sans worktree ni réseau. Écarté : `gh pr diff` (appel réseau lent,
  dépend d'un `gh` connecté, inutilisable sur l'instance en lecture seule).
- **D3 — La relecture d'abord ; le choix du dossier git de la session, à part (lot 3).** Ce choix sert aussi au bloc
  git du détail et à « une session ouverte dedans » de l'écran Worktrees, qui protège un worktree de la suppression.
- **D4 — Les lieux viennent de deux sources, dans cet ordre** : les worktrees connus où la session a écrit des fichiers
  (transcript, toute la session : exact et immédiat), puis le worktree de sa pull request (couvre ce qu'une commande
  shell a commité, mais arrive avec le relevé suivant). Le dossier de lancement reste toujours offert, en dernier.
- **D5 — Lieu ouvert par défaut** : le worktree de la pull request s'il est connu, sinon celui de l'écriture la plus
  récente, sinon le dossier git actuel. Un choix fait à la main dans la rangée est gardé pour la session (onglet).
- **D6 — La vue dit pourquoi elle montre ce lieu** (« la session y a écrit 4 fichiers », « branche de la PR »,
  « dossier de lancement ») et, dans un dossier partagé où la session n'a rien écrit, que la branche montrée n'est pas
  la sienne. Jamais un vide muet.
- **D7 — Les lieux se calculent à la demande**, à l'ouverture de la vue et sur « Actualiser », hors de la file des
  actions et hors de l'état servi chaque seconde. Rien n'est ajouté à `/api/state`.
- **D8 — Lecture seule, mêmes refus.** Aucun `git fetch`, aucun dossier hors des worktrees relevés, secrets nommés mais
  jamais montrés, mêmes plafonds. Les commentaires restent rangés par dossier et partent à la session d'origine.
- **D9 — « Dernier tour » ne change pas de sens** : il reste le tour de la session d'origine, filtré sur le lieu
  ouvert ; son bandeau « ce tour a écrit dans… » est remplacé par la rangée des lieux.

## 4. Lots proposés

Aucun réglage nouveau et aucune migration. Chaque lot : une pull request, `npm run typecheck` et `npm test`.

### Lot 1 — les lieux d'une session

- Serveur : une route de lecture `/api/review/places?id=<session>` (ensembles de routes de `http.ts`,
  `server/test/security.test.ts`) : les lieux de la session, chacun avec sa racine, sa branche, sa raison (écritures et
  leur nombre, pull request, lancement) et la date de la dernière écriture. Fonction pure de rangement (fichiers
  écrits → worktrees, à partir de `elsewhere`), testée ; lecture des écritures par `scanOutputs`.
- Page : `openReview` depuis une session demande les lieux, ouvre celui de D5 ; rangée des lieux sous le titre ;
  phrases de D6 ; choix gardé par session. Depuis une ligne de l'écran Worktrees : inchangé.
- Recette (profil de démonstration, données fictives) : une session lancée dans un worktree en tête détachée qui écrit
  dans un second worktree avec deux commits ; une session qui écrit dans deux worktrees ; une session dans la copie
  principale partagée qui n'y a rien écrit ; un fichier écrit dans un worktree depuis supprimé ; une session sans
  aucune écriture (comportement d'aujourd'hui).
- Valeur seule : le cas d'origine et les 10 sessions sur 27 dont le travail est ailleurs sur le poste.

Retenu au lot 1 (26/11/2026) :

- La page passe son dossier git à la route (`dir`), accepté comme pour `/api/review` ; la route ne rend que des
  racines que `/api/review` accepte.
- Les écritures viennent de la lecture des indicateurs, sans son plafond de 100 fichiers (`IndicatorReader.written`).
- Un fichier écrit puis supprimé ne compte pas (`ownerRoot` exige qu'il existe) : un worktree dont tous les fichiers
  écrits ont disparu n'est offert que s'il porte la pull request.
- Le bandeau « ce tour a écrit dans… » de « Dernier tour » reste quand la rangée des lieux n'est pas affichée
  (relecture ouverte depuis l'écran Worktrees, ou un seul lieu).
- L'avertissement « la branche montrée ici n'est peut-être pas la sienne » s'affiche dans le dossier git de la
  session quand elle n'y a rien écrit et qu'elle a un autre lieu, ou que d'autres sessions ouvertes le partagent.
- La recette sur le profil de démonstration n'est pas faite : contrôle sur le serveur en service après déploiement.

### Lot 2 — une pull request sans worktree

- Serveur : `review.ts` accepte, à la place d'un dossier de travail, un couple dépôt + commit de tête connu de
  `repo.prs` (jamais un commit libre) ; périmètres `branch` et `commits` seulement. `repo.prs` garde la base de la PR.
- Page : un lieu « PR #n (plus de worktree) » dans la rangée ; « Non commité » et « Dernier tour » absents ; si le
  commit manque en local, la phrase le dit et renvoie au lien de la pull request.
- Recette : PR mergée en squash dont la branche locale est supprimée ; PR dont le commit de tête est absent ; dépôt
  sans `gh` (aucune PR connue : le lieu n'est pas offert).
- Valeur : les 11 sessions sur 27 dont la PR n'a plus de worktree.

Retenu au lot 2 (26/11/2026) :

- **Aucune route nouvelle** : `/api/review` et `/api/review/file` prennent `pr=<numéro>`, `dir` étant alors le dossier
  principal du dépôt. Les commits viennent du relevé des PR (`gh pr list`, 500 dernières, toutes les 10 min) : une PR
  plus ancienne, ou ouverte depuis moins de 10 minutes, n'est pas encore un lieu.
- **Le départ** est le commit commun avec la base relevée de la PR (`baseRefOid`), à défaut avec la branche
  principale : une PR intégrée par un commit de fusion a sa tête dans la branche principale.
- **Rang du lieu** : après une écriture encore sur le disque, avant le dossier git de la session. Il ne s'offre que
  si aucun worktree ne porte la branche de la PR.
- Les commentaires d'une PR relue ainsi sont rangés à part (dossier + numéro) et ne partent qu'à la session
  d'origine ; le fichier de relecture dit que la PR n'a plus de worktree sur le poste.
- Le relevé des PR ne tourne que sur le serveur principal : l'instance en lecture seule n'offre pas ce lieu.

### Lot 3 — le dossier git de la session

- Serveur : dans le choix du worktree de travail (`state.ts`), le dossier courant ne compte plus comme une citation
  quand un fichier a été écrit dans un autre worktree sur les mêmes messages. Suit : bloc git du détail, compteurs,
  « session ouverte dedans ».
- Les tests de parité figent le choix actuel : chaque cas modifié est revu un par un, aucun n'est supprimé pour passer.
- Recette : une session de lancement partagé n'est plus comptée dans ce worktree dès qu'elle écrit ailleurs, et le
  worktree où elle écrit devient « occupé » (non supprimable tant qu'elle est ouverte).

Retenu au lot 3 (26/11/2026) :

- **Question 2 tranchée : le bloc git suit la pull request.** Le dossier git d'une session est le worktree dont la
  branche porte sa PR tant qu'elle est ouverte, où que la session ait été lancée et quel que soit son chemin. PR
  intégrée ou fermée : le worktree où la session travaille maintenant l'emporte, celui de la PR ne vaut qu'à défaut.
  Sans PR relevée : le worktree de travail, puis le dossier de lancement.
- **Worktree de travail** : le dossier courant, écrit sur chaque ligne du transcript, ne départage plus que si aucun
  outil ne cite de worktree. Les messages d'outil sont cherchés au-delà des 10 derniers messages. Mesuré avant
  livraison sur 62 sessions ouvertes : 1 seule change par cette règle ; les autres cas passent par la PR.
- **Protection plus large, pas déplacée** : le worktree où une session a été lancée reste « occupé » et refusé à la
  suppression tant qu'elle est ouverte, même si elle n'y est plus comptée ; celui où elle travaille l'est aussi.
- **Tests de parité** : aucun cas figé ne change (le cas existant cite son worktree par ses outils).
- Reste hors de portée : une session sans PR qui écrit dans un worktree hors de `.claude/worktrees` garde son
  dossier de lancement pour dossier git ; la relecture, elle, y va déjà par ses lieux (lot 1).

## 5. Risques et ce qu'on ne fera pas

- **Format du transcript non documenté** : si les écritures ne se lisent plus, la rangée retombe sur la pull request et
  le dossier de lancement ; la vue le dit.
- **PR héritée** : une session peut porter la PR d'un travail relayé. D6 l'expose (« branche de la PR », sans écriture
  de la session) au lieu de le cacher.
- **Fraîcheur du relevé** : un worktree créé depuis moins de 5 minutes peut être inconnu de `containing`. Le lot 1
  relance la liste des worktrees du dépôt quand un fichier écrit n'a pas de racine connue, une fois par ouverture.
- **Lot 3** : il change quel worktree est protégé de la suppression. La suppression reste limitée aux worktrees livrés
  et revérifiée au moment même ; le risque est un worktree de lancement partagé tenu pour libre alors qu'une session y
  a son dossier courant — le renommage d'essai le refuse déjà.
- On ne fera pas : une vue fusionnée de plusieurs worktrees, `git fetch` ou `gh pr diff` pour un commit absent, la
  relecture d'un dossier hors des worktrees relevés, la relecture du worktree d'une autre machine.

## 6. Questions ouvertes

Toutes tranchées.

1. ~~Le lien « relire le diff » doit-il s'afficher pour une session sans état git lu mais avec des lieux connus ?~~
   Tranché le 26/11/2026 : oui. Le lien, la touche `v` et la palette s'offrent pour toute session ouverte ; sans
   état git lu, la page demande d'abord les lieux de la session et ouvre celui que le serveur propose, ou dit
   qu'aucun lieu n'est connu (`openReviewFor` dans `page/app.js`).
2. ~~Lot 3 : le bloc git du détail doit-il suivre le lieu le plus récent, ou celui de la PR ?~~ Tranché le
   26/11/2026 : celui de la PR (voir « Retenu au lot 3 »).
