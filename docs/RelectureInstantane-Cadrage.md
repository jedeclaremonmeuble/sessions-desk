# Cadrage — ce que la relecture du diff reprend des panneaux de relecture pour agents

- **Sans ticket.** Origine : comparaison de la vue « Relecture du diff » avec les extensions de relecture d'un
  multiplexeur de terminaux pour agents, lues dans leur documentation publique. Quatre idées en sortaient.
- Date : 27/11/2026. **Rien n'est codé.**
- Voisins : les deux cadrages de la relecture, dans `docs/` (la vue et ses commentaires ; les lieux d'une session),
  tous deux faits ; `docs/ARCHITECTURE.md` (paragraphe « The diff review ») ; `server/src/review.ts`,
  `server/src/review-turn.ts`, `server/src/worktrees.ts`, `server/src/watch.ts`, `page/app.js` (section « Relecture
  du diff »).

## 1. Constat

Lu dans le dépôt sur `main` et mesuré sur un poste, le 27/11/2026.

**Deux des quatre idées sont déjà là.**

| Idée | État | Où |
|---|---|---|
| Marquer un commentaire périmé quand le code a bougé | déjà fait | `rvLocate` dans `page/app.js` : retrouvé par numéros de ligne et texte, sinon *périmé* |
| Refuser l'envoi quand la session attend une permission | déjà fait | l'envoi passe par `/api/send`, qui refuse une invite non vide, un menu ou un dialogue ouvert (`actions.ts`) ; les commentaires restent |
| Base de comparaison autre que la branche principale | absent pour un worktree | `review.ts` : `origin/master`, sinon `origin/main` |
| « Dernier tour » qui voit aussi ce qu'une commande a changé | absent | `review-turn.ts` ne lit que les écritures des outils dans le transcript |

**La base d'une pull request est déjà relevée, mais ne sert qu'à moitié.** Le relevé des pull requests
(`worktrees.ts`, `gh pr list`) garde la branche visée et son commit. `review.ts` ne s'en sert que pour une pull request
sans worktree (`opt.baseOid`). Pour un worktree présent, le diff part toujours de la branche principale : une branche
empilée sur une autre montre aussi les commits de celle-ci.

Mesure (`gh pr list --state all --limit 500` sur les deux dépôts du poste) : 6 pull requests sur 826 visent une autre
branche que la principale, aucune n'est ouverte ce jour. Le cas est rare.

**« Dernier tour » manque des fichiers.** Mesure sur les 15 sessions ouvertes qui sont seules dans leur worktree :
fichiers de la branche (commités, non commités, non suivis) comparés aux fichiers que la session a écrits par ses
outils, sous-agents compris.

| | Sessions | Fichiers de la branche | Non écrits par les outils |
|---|---|---|---|
| Toutes | 15 | 657 | 565 (86 %) |
| Sans une session atypique (499 fichiers sur 501) | 14 | 156 | 66 (42 %) |

11 sessions sur 15 ont au moins un fichier changé autrement ; la médiane est de 2 fichiers par session.

Biais : c'est un **majorant**. Un fichier « non écrit par les outils » peut venir d'une commande shell de la session
(formateur, génération, `git mv`, suppression), mais aussi d'une session précédente du même worktree, d'une autre
session ou d'une personne. La mesure porte sur la branche entière, pas sur un tour. Un seul poste, un seul jour.

**Coût d'un passage de git sur le dossier de travail.** `git status` : 0,3 s sur le plus gros dépôt du poste
(19 612 fichiers suivis, 117 modifiés), 0,1 s sur celui-ci. Le temps d'un instantané complet n'est pas mesuré : il
écrit dans le dépôt, ce que le cadrage ne fait pas.

**Le début d'un tour n'est connu que par le statut.** Le serveur relit le statut de chaque session chaque seconde. Le
seul hook installé signale la fin d'un tour, pas son début.

## 2. Existant

- `review-turn.ts` : lit la fin du transcript jusqu'au dernier message reçu, puis chaque écriture d'outil ; un diff
  par fichier, une modification après l'autre. La vue dit que les fichiers changés par une commande n'y figurent pas.
- `review.ts` : toutes les commandes git sont de lecture, avec `--no-optional-locks`, `--no-ext-diff`,
  `--no-textconv` ; aucune révision ne vient de l'appelant.
- `worktrees.ts` : par pull request, branche visée (`base`) et son commit (`baseOid`).
- Le premier cadrage de la relecture avait écarté l'instantané git par tour : il écrit des objets dans les dépôts,
  coûte à chaque tour et ne couvre que l'avenir. Ces trois limites restent vraies.

## 3. Décisions

Prises par le propriétaire du dépôt le 27/11/2026 (D1 à D4), les suivantes par défaut évident.

- **D1 — « Dernier tour » s'appuie sur un instantané git du début de tour.** Le diff du tour couvre alors tous les
  fichiers, quelle que soit la façon dont ils ont changé. Cela revient sur la décision « lecture seule côté dépôt » du
  premier cadrage, pour ce périmètre seulement et sous réglage. Écarté : une empreinte en lecture seule (commit courant
  et condensat des fichiers déjà modifiés), qui ne sait pas montrer le diff d'un fichier déjà modifié avant le tour.
- **D2 — Un réglage du poste, éteint par défaut.** Sans lui, rien ne change : « Dernier tour » reste lu dans le
  transcript. Une machine qui installe l'outil n'a aucune écriture dans ses dépôts sans l'avoir demandée.
- **D3 — Tous les fichiers, avec une marque.** L'instantané ne dit pas qui a changé un fichier. La vue liste tout ce
  qui a changé pendant le tour ; les fichiers que la session a écrits par ses outils (lus dans le transcript, comme
  aujourd'hui) portent une marque, les autres sont dits « changé autrement ». Les deux sources sont gardées.
- **D4 — Le diff d'un worktree part de la base de sa pull request.** Automatique, sans réglage ni choix dans la vue.
  Une branche sans pull request garde la branche principale. Écarté : une base au choix dans la vue (cas rare, voir la
  mesure), et une révision tapée à la main (aucune révision ne vient de l'appelant).
- **D5 — L'instantané ne laisse aucune trace visible dans le dépôt.** Un index privé, copié de celui du worktree et
  rangé dans le dossier de données du serveur ; `git add -A` sur cet index, puis `git write-tree`. Ni commit, ni
  branche, ni référence, ni remise ; l'index du worktree et son verrou ne sont pas touchés. Seuls des objets non
  référencés s'ajoutent, que `git gc` retire de lui-même (deux semaines par défaut).
- **D6 — Une lecture ne déclenche jamais d'écriture.** L'instantané est pris par le serveur quand le statut passe au
  travail, hors de la file des actions. Les routes de relecture restent des lectures, à distance comprises : le diff du
  tour est `git diff <arbre de début>` contre le dossier de travail, plus les fichiers non suivis apparus depuis.
- **D7 — Mêmes refus que les fichiers.** Les fichiers de secrets (`.env`, clés, certificats) et les fichiers non suivis
  au-delà du plafond de diff (2 Mo) sont exclus de l'instantané ; `.gitignore` s'applique.
- **D8 — Un instantané par dossier et par session, le dernier tour seulement.** Dossiers : le dossier git de la session
  et ses lieux connus au début du tour, trois au plus. Le serveur garde l'arbre, le commit courant et l'heure, dans son
  état, relus après un redémarrage.
- **D9 — Sans instantané, le transcript.** Réglage éteint, tour commencé serveur arrêté, objet retiré par `git gc`,
  instantané en échec ou trop lent : la vue retombe sur la lecture d'aujourd'hui et dit laquelle des deux elle montre.
- **D10 — Le réglage est protégé** (`PROTECTED`, `config-edit.ts`) : il fait écrire le serveur dans des dépôts.

## 4. Lots proposés

Chaque lot : une pull request, serveur et page. Le lot 1 vaut seul et ne dépend pas du lot 2.

### Lot 1 — la base de la pull request

- Serveur : pour un worktree dont la branche porte une pull request relevée, `review.ts` prend la branche que cette
  pull request vise (`origin/<base>` si elle est dans le dépôt local, sinon la branche principale) pour les périmètres
  `branch` et `commits`. La valeur vient du relevé, jamais de l'appelant. `ReviewList.base` dit la base retenue.
- Page : rien de neuf, la vue affiche déjà la base. Les compteurs d'avance et de retard du détail et de la vue
  worktrees ne changent pas : ils restent contre la branche principale.
- Aucun réglage, aucune migration.
- Recette : un dépôt de test avec une branche empilée sur une autre et une pull request relevée vers celle-ci (le diff
  ne montre que ses propres commits) ; la même sans pull request (branche principale) ; une base absente du dépôt
  local (branche principale).

### Lot 2 — l'instantané du début de tour

- Serveur : un module à part (prise de l'instantané, pure pour ce qui peut l'être), appelé depuis la boucle de statut
  quand une session passe au travail ; périmètre `last-turn` de `review.ts` servi depuis l'arbre quand il existe.
  `review-turn.ts` reste, pour la marque de D3 et pour le repli de D9.
- Réglage : un booléen, éteint par défaut, dans `server/src/modules.ts`, `config.schema.json`, `config.example.json`,
  le README, et `PROTECTED`. Pas dans `restartKeys` : il s'applique au tour suivant.
- Page : la liste de « Dernier tour » porte la marque de D3 et une ligne qui dit la source (instantané ou transcript) ;
  avec l'instantané, un fichier modifié plusieurs fois dans le tour a un seul diff.
- Aucune migration.
- Recette, sur un dépôt de test jetable : un tour qui modifie un fichier par un outil et un autre par une commande ;
  un fichier déjà modifié avant le tour, puis modifié pendant ; un fichier créé puis supprimé ; un `.env` modifié
  (nom seul) ; un fichier non suivi trop gros (exclu, dit) ; l'index et `git status` du dépôt identiques avant et
  après ; réglage éteint (aucun objet écrit) ; redémarrage du serveur en cours de tour ; arbre introuvable (repli).
- À mesurer au début du lot : la durée d'un instantané sur un gros dépôt, premier passage et suivants.

## 5. Risques et ce qu'on ne fera pas

- **Retard de prise.** Le serveur voit le début du tour jusqu'à une seconde après, plus la durée de git. Une écriture
  faite dans cet intervalle entre dans l'instantané et manque au diff du tour. La marque de D3 la rattrape pour les
  écritures d'outils : un fichier écrit par un outil et absent du diff de l'instantané est quand même listé.
- **Dossier partagé.** Plusieurs sessions dans la copie principale : le tour de l'une montre les changements des
  autres, dits « changé autrement ». L'instantané est par dossier, pas par session.
- **Poids.** Chaque tour écrit les objets des fichiers modifiés et non suivis du moment. Un contenu déjà écrit ne l'est
  pas deux fois. Le plafond de D7 borne les gros fichiers ; le reste part avec `git gc`.
- **Secrets.** Un fichier non suivi et non ignoré est copié en objet dans le dépôt local. Il n'est jamais poussé (aucune
  référence) ; D7 exclut les noms de secrets connus, pas un secret rangé sous un autre nom.
- **Fichier non suivi au début du tour, modifié pendant.** `git diff <arbre>` contre le dossier de travail ne suit que
  les chemins de l'index. À traiter à part dans le lot 2, avec un test.
- On ne fera pas : une base au choix ou tapée à la main ; un commit ou une référence cachés ; un instantané à la
  demande d'une requête ; les tours précédents au premier passage ; les sessions d'une autre machine ; un hook de début
  de tour à installer sur le poste.

## 6. Questions ouvertes

Toutes au propriétaire du dépôt ; aucune ne bloque le lot 1.

1. **Faut-il garder les tours précédents ?** Change D8 : un arbre par tour au lieu du dernier, et un sélecteur de tour
   dans la vue. À décider après usage du lot 2.
2. **Quel nom pour le réglage ?** Change `config.schema.json` et le README ; à fixer à l'ouverture du lot 2.
