# Cadrage — suivre sur plusieurs écrans ce qui attend l'utilisateur : la vue mosaïque

- **Sans ticket.** Origine : sur un poste à plusieurs écrans, la page n'occupe utilement qu'une fenêtre ; pour voir
  ce que demande chaque session qui attend, il faut les ouvrir une à une.
- Date : 23/11/2026. **Le lot 1 est fait** (`page/app.js`, section « Mosaïque » ; `server/test/mosaic-page.test.ts`).
  **Les lots 2 et 3 aussi** (même section, « Deux fenêtres qui se parlent » et « Répondre à un dialogue depuis la
  tuile »).
- Voisins : `docs/ARCHITECTURE.md` (sections « The page », « The HTTP server », « The driver »), `page/app.js`
  (sections « Navigation », « Dialogues », « Conversations Teams », « Lanceur »), le cadrage de la machine à états, dans ce dossier
  (la vue d'une demande du lanceur, réutilisée ici).

## 1. Constat

Lu dans le dépôt le 23/11/2026, sur `main`.

**La page est faite pour une fenêtre.** `#app` est une grille à deux colonnes : la liste (`aside`, largeur réglable)
et un seul détail (`main`). Une seule session est ouverte à la fois (`selected`). Sous 820 px, la page passe en une
colonne (téléphone).

**Plusieurs fenêtres marchent déjà, sans se connaître.** Chaque onglet relit `/api/state` toutes les 2 s de son
côté ; la session ouverte est gardée par onglet (`sessionStorage`, `?sel=`), les réglages d'affichage sont communs
(`localStorage`). On peut donc poser deux fenêtres sur deux écrans, mais chacune montre liste + détail, et un clic
dans l'une ne fait rien dans l'autre. Aucun code ne relie deux fenêtres (ni `BroadcastChannel`, ni `window.open`).

**Ce qui attend l'utilisateur est réparti sur trois écrans.**

| Quoi | Où c'est montré | D'où ça vient |
|---|---|---|
| Sessions bloquées sur une question, en attente d'une décision, terminées à relire | groupe « À traiter » de la liste (`GROUPS`, états `waiting`, `ask`, `done`) | `/api/state`, toutes les 2 s |
| Demandes du lanceur « à toi » (carte de question, feu vert, PR à valider, livraison refusée) | pastille sur la ligne (`runTodo`), groupe 🤖 | `/api/launcher` et les cartes, module `launcher` |
| Conversations Teams « à toi de répondre » | écran 💬 (`chatGroups`, groupe `reply`) | `/api/teams-conversations`, relu toutes les 30 s **seulement quand l'écran 💬 est ouvert** ; l'état ne porte que les compteurs |

**Un résumé de tuile ne coûte presque rien pour une session.** L'état envoyé toutes les 2 s porte déjà, par
session : titre, statut, depuis quand, dernière réponse de Claude (`reply`), dernier prompt, `waitingFor`, tags, PR.
Rien à demander de plus au serveur pour l'afficher.

**Le contenu d'un dialogue, lui, coûte une lecture d'écran.** Les options d'un dialogue ou d'un menu ne sont pas
dans l'état : la page les tire du texte du terminal (`/api/screen` → `parseDialog`). Chaque lecture fait deux appels
au pilote (`read`, `suggestion`), et le pilote ne s'attache qu'à **une console à la fois** : N sessions lues = N
lectures à la suite, en concurrence avec les envois de touches. Délai maximal d'une lecture : 5 s
(`DEFAULT_TIMEOUTS`).

**Ouvrir une session la marque lue** (`select` → `/api/ack`). Le serveur marque aussi lue une session dont l'onglet
de terminal est au premier plan (`watch.ts`). Aucun autre geste ne marque lu.

Biais et manques : la durée réelle d'une lecture d'écran n'est **pas mesurée** (le journal de performance ne la
trace pas) ; le nombre habituel de sessions « À traiter » en même temps non plus. Les deux sont des hypothèses
(« quelques-unes », « bien moins de 2 s chacune ») à vérifier avant le lot 3.

## 2. Existant

- Navigation par adresse : `?view=board|launcher|chats|new|bc|find`, un seul point d'écriture (`syncRoute`),
  `routeParse` / `routeUrl` / `navStep` pures et testées. Une vue de plus s'y ajoute sans rien inventer.
- Le tableau ▦ (`?view=board`) est déjà une vue pleine largeur faite de cartes, à partir des mêmes éléments
  (`allItems`).
- `runTodo` (pure, testée) dit déjà ce qu'une demande du lanceur attend ; `chatGroups` (pure, testée) range déjà
  les conversations.
- Le rendu Markdown des réponses et `parseDialog` / `renderDialog` existent pour le détail. `renderDialog` écrit
  dans un élément unique (`#dialog`) et s'appuie sur des variables globales (`lastDialogSig`, `keying`) : il ne se
  réutilise pas tel quel pour plusieurs tuiles.
- Aucune tentative passée de vue multi-fenêtres ou mosaïque dans ce dépôt.

## 3. Décisions

Prises avec l'utilisateur le 23/11/2026 (1 à 6), puis celles qui en découlent (7 à 12).

1. **L'usage servi d'abord : une mosaïque sur un écran, la page habituelle sur l'autre.** Pas de fenêtre « liste
   seule » ni de détails détachés dans ce cadrage. *Raison : c'est la vue d'ensemble qui manque ; deux fenêtres
   habituelles côte à côte existent déjà.*

2. **La mosaïque montre ce qui attend l'utilisateur, rien d'autre.** Les sessions « À traiter » (`waiting`, `ask`,
   `done`). Ni les sessions au travail, ni les inactives. *Raison : une mosaïque vide veut dire « rien à faire ».*

3. **Y compris hors des sessions, dès le premier lot** : une tuile par demande du lanceur « à toi » et par
   conversation Teams « à toi de répondre ». Chacune n'existe que si son module est actif.

4. **Une tuile est un résumé**, pas un terminal : titre, état, depuis quand, fin de la dernière réponse mise en
   forme (ou la question posée), dialogue en attente s'il y en a un. *Raison : c'est ce que l'état porte déjà ; N
   terminaux en direct feraient N lectures de console à la suite toutes les 2 s.*

5. **Depuis une tuile de session, on répond aux dialogues ; le reste se fait dans le détail.** Les options d'un
   dialogue ou d'une question se cliquent dans la tuile, avec les gardes du détail. Message libre, pièce jointe,
   commandes « / » : un clic ouvre le détail.

6. **Afficher une tuile ne marque rien lu.** Une session « à relire » quitte la mosaïque par un bouton « Vu » sur
   la tuile (`/api/ack`) ou par l'ouverture de son détail. *Raison : rien ne disparaît sans un geste.*

7. **La mosaïque est une vue de la page, pas une deuxième page** : `?view=mosaic`, un bouton dans la barre, un
   raccourci clavier. En mosaïque, la colonne de liste est masquée (la fenêtre entière sert aux tuiles) ; Échap ou
   « ← Sessions » revient à la page habituelle. *Raisons : même script, même boucle de 2 s, même rechargement
   après un déploiement ; l'adresse se met en favori ou s'ouvre dans une fenêtre posée sur l'autre écran. Rien à
   ajouter au serveur.*

8. **Aucun réglage, aucune route dans le lot 1.** La mosaïque lit `/api/state`, `/api/launcher` et
   `/api/teams-conversations`, déjà autorisées à distance en lecture. Elle marche donc aussi sur l'instance en
   lecture seule (sans « Vu » ni dialogues).

9. **Les tuiles du lanceur et de Teams sont en lecture dans ce cadrage** : la pastille (`runTodo`) et la question
   de la carte pour l'une, l'auteur et le dernier message pour l'autre ; un clic ouvre le détail du run ou la
   conversation. *Raison : un ordre au lanceur passe par une confirmation, une réponse Teams est un envoi ; les
   deux ont leur écran, avec leurs gardes. La décision 5 ne parle que des dialogues de session.* À rouvrir si
   l'usage le demande (question ouverte 3).

10. **Ordre des tuiles stable** : la plus ancienne attente en premier, comme le groupe « À traiter » ; une tuile
    qui arrive se place à la fin de sa catégorie, les autres ne bougent pas. Grille à colonnes automatiques
    (largeur minimale d'une tuile, autant de colonnes que la fenêtre en contient), hauteur de tuile plafonnée, la
    réponse défile dans la tuile. Sous 820 px : une colonne.

11. **Entre deux fenêtres, un clic sur une tuile ouvre le détail dans la page habituelle** si une telle fenêtre
    est ouverte sur le même serveur, sinon dans la fenêtre de la mosaïque (retour par Précédent). Par
    `BroadcastChannel` : la mosaïque annonce la clé, la fenêtre habituelle qui a eu le focus en dernier répond et
    l'ouvre ; sans réponse sous un court délai, la mosaïque l'ouvre elle-même. *Raison : aucune dépendance, aucun
    passage par le serveur, même origine seulement.*

12. **Un clic sur une option de dialogue relit l'écran avant d'envoyer.** Si le dialogue lu n'est plus celui que
    la tuile affichait, rien n'est envoyé et la tuile se met à jour. *Raison : la règle du détail — Entrée et
    Échap ne répondent jamais à un dialogue que personne n'a vu — doit tenir quand l'écran n'est relu que toutes
    les quelques secondes.*

## 4. Lots proposés

Aucun n'ajoute de dépendance ni de migration. Chacun : `npm run typecheck` et `npm test` dans `server/`, puis une
pull request ; fusionner, c'est livrer aux postes en mise à jour automatique.

### Lot 1 — la vue mosaïque, en lecture, avec « Vu »

- **Page** (`page/app.js`, `app.css`, `index.html`) : la vue `mosaic` dans `routeParse` / `routeNow` /
  `applyRoute`, son bouton et son raccourci ; une fonction **pure** `mosaicTiles(items, chats, now)` qui rend la
  liste ordonnée des tuiles (sorte, clé, titre, état, depuis quand, texte, pastille) à partir de `allItems()` et
  des conversations ; le rendu des trois sortes de tuiles ; « Vu » ; clic → détail dans la même fenêtre ; le
  chargement des conversations Teams toutes les 30 s tant que la mosaïque est ouverte ; l'état vide (« Rien ne
  t'attend » et le nombre de sessions au travail).
- **Serveur** : rien.
- **Tests** : `mosaicTiles` dans un test de page (sessions des trois états, module coupé, demande du lanceur avec
  et sans carte, conversation à répondre, ordre stable) ; la vue `mosaic` dans les tests de navigation existants.
- **Documentation** : README (la vue et son raccourci), `docs/ARCHITECTURE.md` (liste des sections de la page).
- **Recette** : `npm run demo` (port 8851), deux fenêtres ; vérifier qu'une session « à relire » reste tant que
  « Vu » n'est pas cliqué, qu'elle disparaît des deux fenêtres ensuite, que la mosaïque se vide et se remplit
  seule, et le rendu en thème sombre et sous 820 px.
- **Valeur seule** : oui, y compris sur un seul grand écran.

### Lot 2 — les deux fenêtres se parlent

- **Page** : le canal entre fenêtres (décision 11) ; dans la mosaïque, la tuile de la session ouverte dans la
  page habituelle est repérée ; un bouton « ouvrir la mosaïque dans une fenêtre » depuis la page habituelle.
- **Tests** : la décision « qui ouvre » en fonction pure (fenêtre habituelle présente ou non, plusieurs
  candidates, pas de réponse).
- **Recette** : deux fenêtres sur deux écrans, puis la mosaïque seule ; une troisième fenêtre habituelle.

### Lot 3 — répondre aux dialogues depuis la tuile

- **Avant de coder : mesurer** la durée d'un `read` + `suggestion` par session sur un poste réel (trace de
  performance) et le nombre de sessions `waiting` simultanées. Le rythme de relecture en dépend.
- **Page** : pour les seules tuiles `waiting`, lecture de `/api/screen` l'une après l'autre, jamais deux à la
  fois, suspendue quand la fenêtre est cachée ; `parseDialog` réutilisée ; un rendu de dialogue par tuile, sans
  les variables globales du détail ; la garde de la décision 12.
- **Serveur** : rien si la mesure tient. Sinon, une lecture groupée à débit borné côté serveur — à décider sur
  les chiffres.
- **Tests** : la garde « le dialogue a changé » en fonction pure ; un test d'intégration sur une console de test
  (le dialogue change entre l'affichage et le clic : rien n'est envoyé).
- **Recette** : deux sessions bloquées en même temps, réponse depuis la tuile pendant que le détail d'une autre
  session envoie des touches.

### Ce que le lot 3 a mesuré et retenu (23/11/2026)

- **Mesure**, sur un poste réel de 40 sessions ouvertes, toutes lisibles : une lecture d'écran (`/api/screen`,
  soit `read` + `suggestion`) prend 8 ms en médiane, 11 ms au 90e centile, 41 ms au pire ; les 40 à la suite,
  331 ms. Aucune session n'était bloquée sur une question au moment de la mesure : le nombre habituel de sessions
  bloquées en même temps reste non mesuré, mais même 40 tiendraient dans le tour de 2 s.
- **Donc rien au serveur** : la page lit elle-même l'écran des sessions bloquées, l'une après l'autre, à chaque
  tour ; pas de lecture groupée.
- **Dans la tuile** : les dialogues simples (une question, un choix) et Échap. Choix multiple, plusieurs
  questions, réponse libre, menus sans options : la tuile le dit et renvoie au détail.
- **Garde** (décision 12) : le clic relit l'écran ; dialogue différent (libellés, question, curseur) ⇒ rien ne
  part, la tuile se met à jour. Le serveur revérifie ensuite le libellé de l'option, comme pour le détail.
- **Écart avec le lot prévu** : pas de test d'intégration sur une console de test. La garde est dans la page,
  qu'aucun test n'exécute dans un navigateur ; elle est couverte par des tests de fonctions pures et par une
  vérification à la main sur le profil de démonstration.

### Lot 4 — répondre depuis la tuile (ajouté le 23/11/2026, fait)

Décidé par l'utilisateur après quelques heures d'usage, en revenant sur la décision 5 (« le reste se fait dans le
détail ») et sur « une zone de saisie par tuile » de la liste de ce qu'on ne fera pas.

- **« Répondre »** sur les tuiles dont le tour est fini (à relire, attend ta décision) : déplie une zone de
  texte, repliée par défaut. Entrée envoie, Maj+Entrée va à la ligne, Échap referme. Même route que le détail ;
  les gardes sont celles du serveur.
- **La proposition de prompt** se lance depuis la tuile, ou se recopie dans la zone (« Modifier »).
- **Le brouillon suit entre fenêtres**, par le canal du lot 2 : c'est le même brouillon que celui du détail.
- **Les commandes « / » partent aussi de la tuile** (une proposition « /… » complétée après « Modifier », par
  exemple), avec les gardes du détail : confirmation de ce qui ne se rattrape pas, « Envoyer quand même » pour une
  commande inconnue. Une commande qui ouvre un menu dans le terminal est refusée dans la tuile, avec le renvoi au
  détail, qui le pilote au pavé de touches ; de même toute commande quand la liste des commandes n'a pas pu être lue.
- **Restent dans le détail** : les commandes à menu, les pièces jointes, le changement de modèle, fermer ou
  dupliquer la session (fermer : revu au lot 6).

### Lot 5 — la tuile d'une demande du lanceur en dit plus (ajouté le 24/11/2026, fait)

Décidé par l'utilisateur à l'usage : la tuile ne montrait que le titre, la pastille « à toi » et la ligne du run ;
il fallait ouvrir chaque demande pour savoir quel geste faire. La décision 9 tient pour le reste : lecture seule.

- **Où en est la demande** : la ligne d'état du détail (conclusion du diagnostic et sa nature, PR, livraison),
  le détail de l'attente, le lien de la PR. Déjà dans l'état reçu.
- **Les cartes** : la question posée et ses options, la recommandée marquée. La réponse se donne dans le détail.
- **La demande** : demandeur, type, priorité, statut, début de la description, liens. Une lecture du ticket par
  demande, avec le cache du détail (5 min).
- **La note du run** (diagnostic, recette, production), rendue comme dans le détail ; à défaut celle du run fini le
  plus récent qui en a une. Elle prend toute sa hauteur : seule la tuile défile.
- **Charge** : une lecture de ticket et une lecture de note au plus à la fois ; la tuile n'est refaite que si ce
  qu'elle montre change.

### Lot 6 — les actions du détail sur la tuile d'une session (ajouté le 03/12/2026, fait)

Demandé par l'utilisateur à l'usage : fermer une session, ou la sortir de « À traiter », sans ouvrir son détail.

- **« ✕ » sur la tuile** ferme la session, avec la confirmation du détail. Dès que la fermeture est demandée, la
  tuile part ; elle revient si la fermeture échoue.
- **Un menu « ⋯ »** porte les autres : remettre à plus tard (1 h, 3 h, demain 9 h — la tuile part au clic),
  afficher l'onglet, favori, copier la commande de reprise, fermer et rouvrir, passer la main à une session neuve.
- **Ce sont les actions du détail** (`actionsFor`) : mêmes règles d'état, mêmes grisés, mêmes gestes. Une session
  d'un autre poste n'a donc ni fermeture ni remise, comme dans son détail.
- **Restent dans le détail** : ce qui ouvre un de ses formulaires (nouvelle session à partir de celle-ci, écrire à
  une autre session, relecture de PR, transfert à un collègue), la passation automatique, « remettre en non lue ».

## 5. Risques et ce qu'on ne fera pas

- **Charge des lectures d'écran (lot 3).** Non mesurée. Bornée par construction (sessions `waiting` seulement,
  une à la fois), mais dix sessions bloquées relues en boucle retardent les touches du détail. D'où la mesure
  préalable.
- **Deux rendus de dialogue à tenir d'accord** (détail et tuile). Limité en partageant `parseDialog` et la
  fabrication des boutons ; le test d'intégration du lot 3 couvre la garde.
- **`ask` dépend du juge** (« attend l'utilisateur ? »), qui ne tourne que sur le serveur principal : sur
  l'instance en lecture seule, la mosaïque suit l'heuristique de la page, comme la liste.
- **Sessions des autres postes** : elles entrent dans la mosaïque comme dans la liste ; un poste injoignable
  retire ses tuiles, le bandeau de la page habituelle le dit. À vérifier en recette du lot 1.
- **On ne fera pas** : des terminaux en direct dans les tuiles ; une zone de saisie par tuile ; le placement
  automatique des fenêtres sur les écrans (API de gestion des fenêtres : une autorisation de plus, un seul moteur
  de navigateur — le navigateur retient déjà la place de ses fenêtres) ; un marquage « lu » au bout d'un délai ;
  une fenêtre « liste seule » ou des détails détachés ; un réglage pour composer la mosaïque.

## 6. Questions ouvertes

1. **Rythme de relecture des dialogues dans les tuiles (lot 3).** Répondu par la mesure : lecture depuis la page,
   à chaque tour de 2 s, rien au serveur.
2. **Raccourci clavier et pictogramme de la mosaïque.** Le lot 1 a pris `g` et ⊞. Répond : l'utilisateur, à la
   revue. Ne change rien d'autre.
3. **Agir depuis une tuile du lanceur ou de Teams** (répondre à une carte, donner le feu vert, répondre à un
   collègue). Répond : l'utilisateur, après quelques jours d'usage du lot 1. Change : un lot 4, avec les
   confirmations de ces écrans.
4. **Les conversations « à voir »** (du nouveau, sans que ce soit à l'utilisateur de répondre) entrent-elles dans
   la mosaïque ? Décidé non par défaut (décision 2 : seulement ce qui attend un geste). Répond : l'utilisateur.
