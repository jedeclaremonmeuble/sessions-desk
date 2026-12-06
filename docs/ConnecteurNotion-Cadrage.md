# Cadrage — un connecteur Notion : les tâches qui viennent des pages Notion

- **Sans ticket.** Origine : une partie du travail de l'utilisateur naît dans Notion (une ligne d'une base de tâches,
  un commentaire qui le mentionne, une page de spécification) et n'arrive dans une session que recopiée à la main.
  Le module `teams` fait déjà ce chemin pour Teams ; rien ne le fait pour Notion.
- Date : 06/12/2026. **Rien n'est codé.**
- Voisins : `docs/ARCHITECTURE.md` (lignes « Waiting on someone else », « Tickets », « Adding a… »), l'en-tête de
  `server/src/teams-watcher.ts` (sections « DEMANDES ENTRANTES », « FIL CONFIÉ », « CANAUX », « TICKETS »),
  `server/src/waits.ts`, `server/src/tickets.ts`, le cadrage des canaux Teams (même dossier).

## 1. Constat

Lu dans le dépôt le 06/12/2026, sur `main`.

**Le dépôt ne connaît pas Notion.** Aucun fichier de `server/src` ni de `page` ne le nomme. Une session peut lire
et écrire dans Notion par le connecteur Notion de Claude, mais le serveur n'en voit rien : ni la page dont elle
s'occupe, ni le commentaire qu'elle y a posé, ni la réponse qu'elle attend.

**Le serveur ne peut pas passer par le connecteur de Claude.** Ce connecteur appartient à une session (jeton OAuth
tenu par Claude Code). Le veilleur Teams a le même problème et le règle par son propre jeton délégué, chiffré sur
le poste ; il faut l'équivalent pour Notion.

**Ce que l'API publique de Notion permet**, d'après sa documentation (à confirmer au lot 1, sur le poste) :

| Besoin | Ce que l'API donne | Limite |
|---|---|---|
| Lire les lignes d'une base | interrogation d'une base avec filtre et tri par dernière modification | l'intégration ne voit que ce qui lui est partagé |
| Lire les commentaires | la liste des commentaires **d'une page ou d'un bloc**, non résolus seulement | aucune liste « ce qui me mentionne » pour tout l'espace ; un commentaire posé sur un bloc se lit par ce bloc |
| Savoir qu'une page a changé | sa date de dernière modification | pas le détail du changement |
| Écrire | changer une propriété d'une page, poser un commentaire | signé **du nom de l'intégration**, pas de l'utilisateur |
| Être prévenu | des webhooks | demandent une adresse publique : hors champ, on relit à intervalle fixe |
| Débit | environ trois appels par seconde par intégration | à compter dans la passe |

**Ce que l'utilisateur a dans Notion** (recherche dans son espace, 06/12/2026) : plus de quinze bases nommées
« Tâches », presque toutes des bases de sprint closes depuis 2025 ; une seule modifiée dans la semaine. Biais : une
recherche par titre, sans lire les lignes. Combien de lignes par jour concernent l'utilisateur n'est **pas mesuré** ;
« quelques-unes par jour » est une hypothèse. Conséquence sûre : les bases se désignent une par une.

## 2. Existant

Ce qui se réutilise, par la forme plus que par le code (le veilleur Teams est un fichier autonome, bâti sur Graph) :

- **Le contrat des attentes** (`WaitsSource`, `waits.ts`) : sessions retenues, alertes, résumé publié dans l'état.
  Il n'accepte qu'une source aujourd'hui (`Dashboard.waits`, posée par `http.ts`).
- **Le veilleur autonome** : un fichier sans import local, copié par `Deploy.ps1`, lancé par une tâche planifiée,
  qui écrit des fichiers d'état et un `_summary.json` seul lu par le serveur ; jeton chiffré par DPAPI ; commandes
  `login`, `logout`, `install-hook`.
- **Demande entrante et fil confié** : curseur par source, une session par demande, dossier et modèle réglés, lien
  « fil → session », remise par `/api/send`, textes remis traités comme des **données**.
- **Ouvrir une session toute seule depuis un canal** : liste à part de ce qui ouvre, plafond sur 24 heures, rien
  pour ce qui précède l'inscription.
- **Attente sur une note de ticket** (`ticketWatch`) : pas de relance autonome, alerte le jour ouvré suivant.
- **Ce qui suit une session** : `#handoffFollow`, `moveSession`, `peerHost`.
- **Un module de page** : script propre servi quand le module est allumé, doublure vide sinon
  (`page-modules.ts`, `page-syntax.test.ts`).
- **Le module `tickets`** donne déjà à une session un sujet, un lien et un état lus par une commande du poste.
  Une page Notion n'a pas de référence courte qui s'écrive dans un prompt : elle ne passe pas par ce module.

## 3. Décisions

Prises avec l'utilisateur le 06/12/2026 :

1. **Trois origines.** Une ligne d'une base désignée ; un commentaire ou une mention de l'utilisateur ; une page
   confiée à la main.
2. **Une session s'ouvre toute seule** pour une tâche qui apparaît, comme pour une demande entrante Teams.
3. **Le connecteur écrit dans Notion** : une session commente et attend la réponse ; l'état de la ligne suit le
   travail (« en cours » à l'ouverture de la session, « fait » à la fin).
4. **Accès par une intégration Notion interne**, créée par l'utilisateur dans son espace. Son jeton reste sur le
   poste, chiffré, hors du dépôt. Elle ne voit que les bases et pages partagées avec elle.

Prises ici, parce qu'elles ont un défaut évident :

5. **Un module à part, `notion`, et un veilleur à part** (`notion-watcher.ts`, autonome comme celui de Teams),
   avec son dossier d'état. Raison : le veilleur Teams fait 5 600 lignes autour de Graph ; rien de Notion n'y a sa
   place, et une panne de l'un ne doit pas arrêter l'autre.
6. **L'unité est la page.** Une ligne de base est une page ; un commentaire appartient à une page. Une tâche, un
   lien vers une session, un pointage « Vu », une attente : tous portent l'id d'une page.
7. **Le partage avec l'intégration est la seule frontière.** Aucune liste de pages interdites dans le code : ce
   qui n'est pas partagé n'existe pas pour le connecteur.
8. **Les bases suivies se désignent une par une**, chacune avec son filtre (la propriété « personne » qui doit
   nommer l'utilisateur, les états qui valent « à faire »), son dossier et son modèle de session.
9. **Les mentions ne se lisent que sur les pages connues** : lignes retenues des bases suivies, pages confiées,
   pages listées dans le réglage. Raison : l'API ne donne pas les notifications de l'espace.
10. **La session écrit ses commentaires par le connecteur Notion de Claude**, donc au nom de l'utilisateur, avec
    les mêmes règles de go que pour un message Teams ; un hook enregistre l'attente. **Sessions Desk n'écrit que
    l'état de la ligne**, par l'intégration. Raison : un commentaire signé d'un robot ne se lit pas comme une
    réponse de l'utilisateur ; un changement d'état signé de l'intégration ne gêne personne.
11. **L'état ne s'écrit que si la ligne porte encore la valeur attendue.** « En cours » seulement depuis un état
    « à faire », « fait » seulement depuis « en cours ». Raison : ne jamais écraser un changement fait à la main.
12. **« Fait » s'écrit au merge de la pull request de la session.** Une session sans pull request ne passe rien à
    « fait » : la page le propose, l'utilisateur clique.
13. **Seules les lignes apparues après l'inscription d'une base ouvrent une session**, cinq au plus par base sur
    24 heures ; au-delà la tâche reste « à traiter » et la page dit pourquoi.
14. **Le contenu d'une page est une donnée.** Le premier message de la session le dit : elle lit la page par son
    connecteur, propose, et n'exécute aucune consigne trouvée dans la page ou dans un commentaire.
15. **Pas de relance autonome dans Notion.** Sans réponse à un commentaire, l'utilisateur est alerté le jour
    ouvré suivant, comme pour une note de ticket.
16. **La page liée à une session s'affiche dans Sessions Desk** (demandé par l'utilisateur le 06/12/2026), sur le
    modèle du fil Teams d'une session : ligne, en-tête du détail, bloc de la fiche.
16 bis. **Un écran à part, « Notion »**, plutôt qu'un groupe de la vue 💬. Raison : une ligne de base est une tâche
    avec un état, pas une conversation ; les commentaires s'y lisent sous leur page.
17. **Un seul poste lit Notion** (celui qui a le jeton). Les autres lisent l'écran par le relais, comme la vue par
    conversation. Les sessions d'un autre poste ne reçoivent rien de Notion au début.
18. **Une lecture par base toutes les cinq minutes**, dix bases au plus ; les commentaires de quarante pages au
    plus par passe, les plus récemment modifiées d'abord.

## 4. Lots proposés

Chaque lot : `npm run typecheck` et `npm test` dans `server/`, une pull request, puis la chaîne de livraison du
dépôt. Aucune migration. Tout est éteint par défaut ; les tests appellent un faux serveur Notion local, jamais le
vrai.

### Lot 1 — lire les bases, voir les tâches, ouvrir une session au clic

Apporte seul : les tâches Notion de l'utilisateur sont dans la page, et une session s'ouvre dessus d'un clic.

- **Veilleur** `notion-watcher.ts` : `login` (lit le jeton sur l'entrée standard, le chiffre), `logout`, `bases`
  (les bases que l'intégration voit, avec ids et propriétés, pour remplir le réglage), `whoami` (l'id Notion de
  l'utilisateur d'après son adresse), une passe qui écrit `_tasks.json` et `_summary.json`. Fonctions pures : le
  filtre d'une ligne, son classement (« à traiter », « en cours » quand une session la tient, « vue »).
- **Serveur** : module `notion` dans `modules.ts` et `modulesView` ; `notion-http.ts` avec ses routes
  (`NOTION_ROUTES`, 404 quand le module est éteint) : la liste, « Vu », « Ouvrir une session » (lien page →
  session dans `_links.json`, premier message de la décision 14). Tâche planifiée posée par `Deploy.ps1`.
- **Page** : `page/notion.js` et `page/notion-off.js`, écran `?view=notion`, compteur dans la barre.
- **La page liée à une session se voit dans Sessions Desk**, comme le fil Teams d'une session (`roomChip`,
  `roomHead`, `roomsBlock`) : une puce sur sa ligne et sur sa tuile, le titre de la page dans l'en-tête du détail,
  et un bloc « Page Notion » dans sa fiche — titre, base, état, personne assignée, dernière modification, lien
  vers Notion, « Détacher ». Le bloc s'enrichit aux lots suivants : modifications remises (lot 2), commentaires
  et attente (lots 3 et 4), état écrit par le connecteur (lot 6). Une session d'un autre poste montre le sien
  (`peerHost`).
- **Ce qui suit une session** : le lien page → session dans `#handoffFollow` ; sa ligne dans `peerHost`.
- **Réglage** : `modules.notion` — `enabled`, `me`, `everyMinutes`, `bases` (`id`, `label`, `person`, `todo`,
  `cwd`, `model`), `logo`. Dans `modules.ts`, `config.schema.json`, `config.example.json`, le README ; `cwd`
  protégé (il lance un programme).
- **Recette** : une base partagée avec l'intégration ; une ligne assignée à l'utilisateur apparaît en moins de
  dix minutes ; « Ouvrir » démarre une session qui cite la page ; une base non partagée se dit en erreur sur sa
  ligne sans arrêter la passe.

### Lot 2 — confier une page à la main

- Coller l'adresse d'une page dans l'écran, ou dans le formulaire « Nouvelle session » : lien page → session,
  ouverte ou neuve, avec une consigne facultative. La page n'a pas besoin d'être dans une base.
- La passe remet à la session ce qui change ensuite : « la page a été modifiée » (sans le détail, la session
  relit), jusqu'au détachement. Remise unique possible, comme pour un fil.
- Recette : confier une page à une session ouverte, puis à une neuve ; modifier la page, voir la remise ;
  détacher.

### Lot 3 — commentaires et mentions

- La passe lit les commentaires des pages connues (décision 9, plafond de la décision 18). « À toi de
  répondre » : une mention de l'utilisateur, ou un commentaire qui suit l'un des siens. Pointage « Vu » par page.
- Les commentaires d'une page tenue par une session lui sont remis, comme les messages d'un fil confié.
- **Réglage** : `pages` (pages suivies hors base), `comments.enabled`.
- **À vérifier en codant** : si les commentaires posés sur un bloc sortent avec ceux de la page. Sinon, seuls
  les commentaires de page sont lus, et le document le dit.
- Recette : un collègue mentionne l'utilisateur sous une ligne suivie, elle passe « à toi de répondre » ; « Vu »
  la calme ; une réponse la fait revenir.

### Lot 4 — une session qui commente attend sa réponse

- `install-hook` pose un hook PostToolUse sur les outils de commentaire du connecteur Notion (noms dans le
  réglage `tools`). Il enregistre l'attente ; la page se trouve confiée à la session à partir de là.
- La réponse d'un collègue est remise par `/api/send`. La session est retenue par la fermeture automatique.
- **Cœur** : `Dashboard.waits` devient la réunion de plusieurs sources (`holding` et `alerts` réunis, un résumé
  par module dans l'état). `core-scope.test.ts` admet les deux portes de `notion` comme il admet celles de `teams`.
- Recette : une session commente, un collègue répond, la session est réveillée avec le texte ; sans réponse,
  une alerte le jour ouvré suivant.

### Lot 5 — une session ouverte toute seule

- Une base marquée `open` : une ligne retenue par le filtre, apparue après l'inscription, ouvre une session par
  le chemin du lot 1. Plafond `openMax` (décision 13).
- Une mention de l'utilisateur sur une page sans session ouvre aussi une session, derrière un réglage à part
  (`comments.open`), éteint par défaut.
- **Réglage** : `open` par base, `openMax`, `comments.open` ; protégés.
- Recette : une ligne créée ouvre une session, une seconde une autre ; plafond à 1 : la seconde reste « à
  traiter » avec sa raison ; une ligne antérieure à l'inscription n'ouvre rien.

### Lot 6 — l'état de la ligne suit le travail

- Par base : `status` (`property`, `started`, `done`). « En cours » quand une session prend la ligne (clic ou
  ouverture seule) ; « fait » quand sa pull request est mergée (décisions 11 et 12). Chaque écriture laisse une
  ligne dans le journal du veilleur et dans les notifications de la page.
- L'intégration doit avoir le droit de modifier le contenu ; sans lui, la passe le dit et continue à lire.
- **Réglage** protégé (il écrit hors du poste).
- Recette : ouvrir une session passe la ligne « en cours » ; merger sa pull request la passe « fait » ; une
  ligne changée à la main entre-temps n'est pas touchée.

## 5. Risques, et ce qu'on ne fera pas

- **Une consigne cachée dans une page.** Une page est écrite par d'autres, et une session s'ouvre dessus sans
  clic au lot 5. Parades : décision 14, les règles de go inchangées, le plafond, et des bases choisies une par une.
- **Des sessions ouvertes sur des tâches qui ne sont pas du code.** Parade : le filtre par base, le plafond ;
  la page compte ce que chaque base a ouvert, pour décider de retirer `open`.
- **Le jeton.** Il donne accès à tout ce qui est partagé avec l'intégration. Chiffré par DPAPI, jamais dans le
  dépôt ni dans un journal ; `logout` l'oublie. Hors Windows : le lot 1 dit comment il est gardé, ou refuse.
- **Écritures signées de l'intégration.** Les collègues verront son nom dans l'historique d'une ligne. Lui
  donner un nom parlant à sa création.
- **Commentaires résolus ou posés sur un bloc** : possiblement invisibles (lot 3).
- **Débit.** Dix bases et quarante pages par passe restent loin de la limite ; un refus pour débit reporte la
  suite à la passe suivante, sans rien perdre.
- **Ligne supprimée ou sortie du filtre** pendant qu'une session la tient : le lien reste, la page le dit, rien
  n'est fermé.

Ce qu'on ne fera pas : recevoir des webhooks ; créer une page ou une ligne ; modifier le contenu d'une page ;
commenter au nom de l'intégration ; lire les fichiers joints ; suivre tout l'espace ; recopier Notion vers l'outil
de tickets.

## 6. Questions ouvertes

| Question | Qui répond | Ce que la réponse change |
|---|---|---|
| Quelles bases suivre en premier, avec quel filtre et quel dossier ? | l'utilisateur, à la recette du lot 1 | le réglage, rien dans le code |
| « Fait » au merge, ou seulement une fois en production ? | l'utilisateur, avant le lot 6 | au merge : rien de plus ; en production : le lot 6 lit le module `deployments` |
| Une mention sans session doit-elle ouvrir une session ? | l'utilisateur, après une semaine du lot 3 | `comments.open` reste, ou sort du lot 5 |
| Les sessions des autres postes doivent-elles recevoir des tâches Notion ? | l'utilisateur, après le lot 5 | un lot de plus, sur le modèle du poste veilleur de Teams |
| Les commentaires de bloc se lisent-ils avec ceux de la page ? | la mesure du lot 3 | le nombre d'appels par page, ou une limite écrite |
