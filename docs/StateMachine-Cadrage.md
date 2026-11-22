# Cadrage — une seule source pour l'état d'une demande du lanceur

- **Sans ticket.** Origine : un détail de run qui proposait « Livrer la PR » pendant que l'agent de développement
  tournait encore, et la question « faut-il XState, ou un équivalent, pour gérer la machine à états ? ».
- Date : 22/11/2026. **Les trois lots sont faits** (`server/src/launcher-view.ts`, `docs/ARCHITECTURE.md`).
- Voisins : `docs/ARCHITECTURE.md` (sections « The page » et « Tests »), `server/src/launcher.ts`,
  `page/app.js` (section « launcher and its runs »), `server/test/page-delivering.test.ts`.

## 1. Constat

Mesuré dans le dépôt le 22/11/2026, sur `main`.

**sessions-desk ne possède pas la machine à états.** Les étapes d'une demande (`diagnosis-held`, `dev-running`,
`pr-awaiting-approval`, `delivering`…) sont écrites par le lanceur, un programme extérieur, dans son `stages.json`.
Le serveur les lit (`Launcher.view`), la page en déduit ce qu'elle montre. Aucune transition n'est déclenchée ici :
un ordre donné depuis la page est une commande tapée au lanceur, qui refait ses propres gardes.

**La déduction est éparpillée.** 18 noms d'étape apparaissent dans le code, en chaînes littérales : 62 occurrences
dans `page/app.js`, 19 dans `server/src/launcher.ts`. Douze endroits lisent l'étape chacun de leur côté :

| Ce qui est montré | Où | Entrées lues |
|---|---|---|
| Couleur de la ligne | `launcherGroup` | run en cours, code du run, étape de l'attente |
| Pastille « à toi » | `runTodo` | cartes, étape, refus de livraison, `runOrders` |
| Gestes proposés | `runOrders`, `orderStage`, `deliveryOrders`, `renderOrders` | phase du run, étape, PR, refus |
| « Abandonner le sujet » | `canAbandon` | étape de la demande (pas celle de l'attente) |
| Bandeau de livraison | `deliveryState` | étape, PR |
| Note « livraison en cours » | `requestWait`, `deliveringNote` | attente du dernier run |
| Bandeau du run | `runBanner` | run en cours |
| Libellé d'étape | `STAGE_FR` | étape |
| Demandes en attente | `Launcher.view` (filtre `waiting`) | étape, `waitingOn` |

Ces lecteurs ne partent pas de la même étape : certains lisent celle de l'attente publiée, d'autres celle de la
demande, d'autres retombent de l'une sur l'autre. Et « le run tourne-t-il ? » a deux réponses possibles : le
processus reconnu par le serveur, ou le statut `running` que le lanceur note lui-même.

**Ce que ça coûte.** Sur 107 commits depuis le 22/10/2026, huit pull requests touchent cette même déduction :
quatre correctifs d'incohérence (#24, #80, #104, #107) et quatre évolutions qui ajoutent chacune un lecteur de
l'étape (#102, #106, #108, #110). Deux branches ouvertes le jour du cadrage corrigent encore deux cas de la même
famille (run dont le processus est illisible, vue pas relue après un ordre). Le schéma se répète : un affichage est
corrigé, un autre qui lit la même étape autrement reste faux.

Biais : le comptage est fait sur les titres de commits ; les correctifs glissés dans une autre pull request ne sont
pas comptés.

**Contraintes du dépôt qui pèsent sur le choix.** Le serveur n'a aucune dépendance d'exécution (`package.json` :
des `devDependencies` seulement). La page est un seul `app.js` de 4 643 lignes, servi tel quel, sans bundler. Les
tests de page découpent les fonctions par expression régulière et les exécutent hors navigateur : ils imposent des
fonctions pures et figent leur ligne de signature.

## 2. Existant

- Les fonctions listées plus haut sont pures et testées (`page-delivering.test.ts`, `page-pure.test.ts`), mais une
  par une : aucun test ne vérifie que la pastille, les boutons et le bandeau d'un même état disent la même chose.
- Aucune tentative passée d'outil de machine à états dans ce dépôt.
- Le serveur calcule déjà une part de la vue (`waiting`, `running`, `live`) ; la frontière avec la page n'est écrite
  nulle part.

## 3. Décisions

1. **Périmètre : les demandes du lanceur seulement.** Étape, run en cours ou soldé, gestes proposés, pastille,
   bandeaux. Le statut des sessions ordinaires (`stateOf` : occupée, libre, à lire…) et l'état des formulaires ne
   bougent pas. *Raison : c'est là que sont les huit pull requests ; le statut des sessions dépend de
   comportements non documentés de Claude Code et se traite à part.*

2. **Pas de XState : une table typée côté serveur.** Un module du serveur déclare, pour chaque étape, ce qu'on
   montre et ce qu'on propose ; une fonction pure en tire la vue d'une demande ; `/api/launcher` la renvoie toute
   calculée et la page l'affiche. *Raisons :*
   - *XState apporte un moteur de transitions (événements, gardes, acteurs). Ici il n'y a aucune transition à
     exécuter : on n'utiliserait que la description des états, ce qu'un `Record<Étape, …>` fait sans dépendance.*
   - *Le compilateur vérifie l'exhaustivité (`Record` sur l'union des étapes, `satisfies`) : une étape ajoutée sans
     sa ligne ne compile pas. Dans la page, rien ne le vérifierait.*
   - *Côté page, XState demanderait un fichier vendorisé ou une étape de build, et casserait l'extraction des
     fonctions par les tests. Côté serveur, ce serait sa première dépendance d'exécution.*
   - *À revoir si sessions-desk devait un jour posséder des transitions (ordres en file, reprises automatiques).*

3. **sessions-desk reste lecteur ; la liste des étapes devient un contrat.** Le cadrage ne change rien au lanceur.
   L'union des étapes et les champs lus de `stages.json` sont écrits à un seul endroit et décrits dans
   `docs/ARCHITECTURE.md`. *Raison : un vrai moteur de machine à états aurait sa place dans le lanceur, mais c'est
   un autre programme et un autre chantier.*

4. **Une seule étape et un seul « en cours » par demande.** La fonction de vue résout une fois l'étape qui fait foi
   (attente publiée, sinon étape de la demande) et l'état du run (`en cours`, `résultat attendu`, `soldé`) ; tout le
   reste en découle. *Raison : c'est la cause directe des incohérences constatées.*

5. **Étape inconnue : affichée telle quelle, aucun geste proposé, bandeau neutre.** Le serveur l'écrit une fois dans
   son journal. *Raison : le lanceur évolue sans prévenir ; mieux vaut ne rien proposer qu'un geste faux.*

6. **Le serveur renvoie des codes, la page garde les libellés.** Les textes français et anglais (`T(...)`) restent
   dans `app.js`. *Raison : la langue est un choix de la page, pas du poste.*

7. **L'état local de la page reste dans la page** : formulaire d'ordre ouvert, envoi en cours, feu vert donné à
   l'instant et pas encore visible côté lanceur (`goHeldFor`). *Raison : ce sont des états d'interface, inconnus du
   serveur.*

## 4. Lots proposés

### Lot 1 — la table, et les gestes qui la lisent

- Nouveau module `server/src/launcher-view.ts` : l'union des étapes, la table, la fonction pure
  `requestView(...)` qui rend `{ stage, run, orders, todo }`. `Launcher.view` l'ajoute à chaque run, sans rien
  retirer de la réponse.
- Page : le bloc « Piloter » (`renderOrders`) et la pastille (`runTodo`) lisent `orders` et `todo` de la vue. Les
  fonctions `runOrders`, `orderStage`, `deliveryOrders` et `runTodo` sont supprimées avec leurs tests.
- Valeur seule : un run en cours ou pas encore soldé ne propose plus aucun geste, et la pastille ne peut plus
  annoncer un geste que le détail n'offre pas.
- Composants : serveur et page, déployés ensemble (la page se recharge d'elle-même après un déploiement). Pas de
  flag, pas de réglage, pas de migration. Aucune route nouvelle.
- Recette : un test de matrice qui parcourt toutes les combinaisons étape × phase du run × état du run × refus ×
  PR et compare la table aux fonctions actuelles de la page, avant de les supprimer ; les écarts sont soit des
  bugs corrigés (listés dans la pull request), soit des erreurs de la table. Puis `npm run typecheck` et
  `npm test`.

**Fait.** La comparaison a porté sur 26 286 combinaisons, pour le dernier run d'une demande et pour un run plus
ancien choisi dans la frise. Aucun écart sur la pastille, ni sur un run en cours ou pas encore soldé. Les écarts,
tous sur un run soldé, sont voulus :

| Cas | Avant | Maintenant |
|---|---|---|
| Demande en production ou en livraison **sans attente publiée**, vue depuis un run de dev ou de relecture | « Livrer », « Relire »… | aucun geste |
| Run `merge`, `production` ou `doc` d'une demande en diagnostic, en dev, en relecture, en déploiement raté ou en retour arrière | feu vert, ou gestes de PR | aucun geste |
| **Run plus ancien** de la frise, PR en attente | gestes déduits de sa seule phase (un feu vert sur un run de diagnostic, « Livrer » malgré un refus) | les gestes de la demande, refus compris |
| **Run plus ancien**, demande en déploiement ou en production | « Livrer », feu vert | aucun geste |
| Étape inconnue | gestes déduits de la phase | aucun geste |
| PR en attente vue depuis un run `go` | pastille « PR à valider » sans aucun bouton | les gestes de PR |

Restent pour le lot 2 : les étapes sans règle propre (`deploy-failed`, `reverting`…) offrent encore les gestes de PR
quand l'attente porte un numéro de PR ; et un run pas encore soldé masque aussi ses cartes de questions.

### Lot 2 — le reste de l'affichage

- La vue porte aussi la couleur de la ligne, le bandeau de livraison, le bandeau du run et « abandonner ».
  `deliveryState`, `canAbandon`, `runBanner` et le calcul de couleur de `launcherGroup` quittent la page ; le
  filtre `waiting` du serveur lit la même table.
- Les cartes de questions entrent dans la vue (le serveur les a déjà), ce qui retire à la page son dernier filtre
  sur le feu vert.
- Recette : même matrice, étendue ; un test par état vérifie que couleur, pastille, gestes et bandeaux sont
  cohérents entre eux.

**Fait, avec deux écarts au plan.** Comparé à `main` sur 219 856 combinaisons : aucun écart sur la couleur, la
pastille ni les attentes publiées. Les écarts sont voulus :

| Cas | Avant | Maintenant |
|---|---|---|
| Déploiement raté ou pas vu, retour arrière (PR déjà mergée) | « Livrer », « Relire », « Reprendre », ou feu vert | aucun geste (le verdict d'un diagnostic reste) |
| Étape inconnue | bandeau « aucun correctif prêt » ou « PR ouverte », « abandonner » offert | bandeau neutre qui dit l'étape telle quelle, pas d'abandon |
| Run pas encore soldé qui a des cartes de questions | pastille « question pour toi », mais cartes masquées dans le détail | les cartes s'affichent, sans les gestes |

Le premier écart avait été décidé sans connaître toutes les règles du lanceur pour ces étapes. Il a été confirmé
par le mainteneur le 22/11/2026, après la mise en production : une fois la PR mergée, la livrer, la relire ou la
reprendre n'a plus d'objet.

Ce qui n'a pas été fait comme prévu :

- **Les cartes de questions restent dans la page.** Les faire entrer dans la vue ne retirait pas le filtre sur le feu
  vert : il dépend aussi d'états que le serveur ne connaît pas (feu vert donné à l'instant, ancienne décision en
  attente). Le gain ne valait pas le déplacement.
- **`runBanner` reste dans la page** : il ne lit plus l'étape, seulement l'état du run donné par la vue, et choisit
  un texte selon qu'une conversation existe — ce que la page seule sait.

### Lot 3 — le contrat écrit

- `docs/ARCHITECTURE.md` : une section « Where a launcher request's state comes from » (étapes, champs lus,
  étape inconnue, ce qui reste à la page) et une ligne dans « Adding a… » pour une nouvelle étape.
- Un test qui échoue si un nom d'étape en chaîne littérale reparaît dans `page/app.js` hors des libellés.

**Fait.** Le test (`server/test/launcher-stage-literals.test.ts`) compte les noms d'étape hors de la table et liste
les exceptions avec leur raison : dans la page, la note « livraison en cours » qu'elle date elle-même et le choix du
texte de reprise d'un dev en échec ; dans le serveur, les alertes du lanceur, qui lisent encore l'étape de leur
côté — un lecteur de plus, hors du périmètre de ce cadrage.

## 5. Risques, et ce qu'on ne fera pas

- **Tests de page à réécrire.** Les fonctions déplacées emportent leurs tests ; la matrice du lot 1 est là pour ne
  rien perdre en route. C'est le gros du travail.
- **Cache de 15 s du serveur.** La vue est calculée avec lui ; la note « livraison en cours depuis N min » continue
  d'être datée par la page.
- **Page et serveur de versions différentes** pendant un déploiement : la page se recharge sur l'empreinte des
  fichiers, la fenêtre est de quelques secondes. Le lot 1 garde les champs actuels dans la réponse.
- **Un changement de comportement passe pour un refactor.** Chaque écart de la matrice est listé dans la pull
  request, pas corrigé en silence.
- On ne touche pas au lanceur, ni au statut des sessions ordinaires, ni à la structure de la page (pas de bundler,
  pas de découpage de `app.js`).
- On n'ajoute pas de bibliothèque, ni de génération de diagramme.

## 6. Questions ouvertes

| Question | Qui répond | Ce que la réponse change |
|---|---|---|
| La liste des 18 étapes relevées dans le code est-elle complète, et le lanceur en prévoit-il d'autres ? | Le mainteneur du lanceur | Le contenu de l'union du lot 1 ; une étape oubliée tomberait en « inconnue ». |
| Le lanceur peut-il dater le moment où il solde un run, plutôt que de laisser `running` jusqu'à sa passe suivante ? | Le mainteneur du lanceur | L'état « résultat attendu » deviendrait exact au lieu d'être déduit des dates. |


Réglé depuis : les deux branches ouvertes le jour du cadrage sont mergées (#111, #113) ; le lot 1 part de leur
comportement (un run dont le processus est illisible est tenu pour vivant).
