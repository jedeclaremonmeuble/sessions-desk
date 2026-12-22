# Cadrage — lancer et piloter des sessions sans terminal depuis Sessions Desk

- **Sans ticket.** Origine : le formulaire « Nouvelle session » n'ouvre que des sessions dans un terminal. Pour une
  consigne d'une phrase (« crée un ticket pour tel sujet », que l'orchestrateur du poste prendra ensuite), ouvrir un
  onglet, attendre, lire, fermer est de trop. Besoin de l'utilisateur : lancer la même consigne en session sans
  terminal (`claude -p`), et piloter toutes ces sessions depuis un seul écran.
- Date : 22/12/2026. **Rien n'est codé.**
- Voisins : `docs/ARCHITECTURE.md` (lignes « Modules », « Quick prompts », « Task class », « Remote ») ;
  `server/src/automation-run.ts` (un prompt joué en `claude -p`) ; README, « An automation that is a prompt ».

## 1. Constat

Lu dans le dépôt le 22/12/2026, sur `origin/main` (c2f8f9a), et mesuré sur un poste.

**Trois choses tournent déjà sans terminal, chacune avec son écran :**

| Origine | Qui la lance | Où on la voit | Ce qui manque pour une consigne à la demande |
|---|---|---|---|
| Passe d'une automatisation (`run`, `automation-run.ts`) | le serveur, aux heures du réglage, ou « Lancer maintenant » | écran Automatisations | le prompt est un fichier fixe : rien ne se saisit au lancement ; une seule passe à la fois, tous automates confondus (`#busy`) |
| Run du lanceur (module `launcher`) | un orchestrateur extérieur | écran Lanceur | Sessions Desk ne lance rien : il lit les runs |
| Appel court sans outil (`asks-judge.ts` : brouillon d'un prompt rapide, classement d'une tâche) | une route de la page | nulle part, rien n'est gardé | aucun outil, aucune session |

**La mécanique d'une passe est réutilisable telle quelle** (`automation-run.ts`) : `claude -p --output-format json`
détaché, le prompt sur l'entrée standard, entrée et sortie dans des fichiers du dossier de la passe, un témoin qui
permet au serveur redémarré de la reprendre (`recover`), un délai, la réponse finale gardée comme compte rendu, le
coût et l'identifiant de session lus dans la sortie. Les droits viennent des `args` du réglage, protégé.

**Une session sans terminal est déjà reconnue par la page** (`headless`, lu de l'`entrypoint` du fichier de session) :
rangée dans le groupe des automates, son dernier message et sa conversation se lisent dans le détail. Treize routes
lui sont refusées (`HEADLESS_REFUSED` : envoi, touches, interruption, mode, fermeture, relance, passation…). **Rien ne
permet de l'arrêter depuis la page**, sauf le délai de sa passe.

**Le formulaire « Nouvelle session »** (`openNew`, `launchNew`, `POST /api/new`) choisit déjà le dossier, le modèle,
le poste (`newHost`, relayé au pair) et la classe de tâche, proposée par un petit modèle qui lit le premier message
(`task-class.ts`). Il garde des brouillons. `/api/new` ouvre toujours un onglet de terminal.

**Entre postes** : l'état d'un pair ne liste jamais ses sessions sans terminal (`peerSessions`) ; ses automatisations
se lisent par le relais, mais leurs ordres ne sont jamais relayés.

**Volumes, du 24/11 au 22/12/2026, sur un poste** (1 051 transcripts ; biais : un seul poste, les transcripts
effacés ne comptent pas, et un message remis par un veilleur compte comme un message tapé, ce qui sous-estime les
sessions courtes) :

| | Sessions |
|---|---|
| Sans terminal (lanceur, automatisations) | 961 |
| Dans un terminal | 90 |
| … dont au plus deux messages tapés et aucun fichier modifié | 10 (2 ont posé une question) |
| … dont une création de ticket | 23 |
| … dont une création de ticket en au plus deux messages | 0 |

Ce que cela dit : le poste fait déjà tourner dix fois plus de sessions sans terminal que de sessions interactives,
mais aucune n'est lancée à la main. Une création de ticket se fait aujourd'hui **toujours au milieu d'une session
plus longue**, jamais dans une session ouverte pour cela : le besoin ne remplace pas un usage mesuré, il en ouvre un
(noter un sujet sans interrompre ce qu'on fait). Une session interactive sur neuf est assez courte pour être
candidate. Ces chiffres ne décident donc pas du volume à venir : c'est une **hypothèse**, que le lot 1 mesurera.

## 2. Les dix cas, et ce que chacun demande

« Type de tâche » : voir la décision 3. « Déclaré » : une entrée de la configuration du poste, sans code.

| # | Cas | Type de tâche | Ce que la page montre à la fin | Lot |
|---|---|---|---|---|
| 1 | Créer un ticket à partir d'une phrase | déclaré, écrit par le connecteur de tickets du poste | le numéro du ticket, en lien | 1 |
| 2 | Petit geste sur un ticket (note, classement, priorité) | déclaré | le ticket, en lien, et ce qui a changé | 3 |
| 3 | Question à réponse unique, en lecture | « libre, lecture seule » (intégré) pour les fichiers ; déclaré pour lire un ticket ou une mesure | la réponse | 1 |
| 4 | Rapport ou synthèse ; brouillon de message | déclaré, en lecture | le compte rendu ; un brouillon se copie, rien n'est envoyé | 3 |
| 5 | Revue de code | déclaré, dossier au choix | le rapport, la pull request en lien | 3 |
| 6 | Entretien d'un dépôt (rebase, dépendance, tri) | déclaré, **écrit dans un dépôt** | la pull request, en lien | 6 |
| 7 | Tenue d'une page de suivi | déclaré, écrit par le connecteur de pages | la page, en lien | 3 |
| 8 | Plusieurs consignes d'un coup | n'importe lequel | une ligne par tâche | 5 |
| 9 | Depuis le téléphone, par le relais | n'importe lequel | la même liste, sur une colonne ; répondre à une question | 1, 2, 4 |
| 10 | Lancement différé | n'importe lequel | la tâche dans « Programmées », annulable | 5 |

## 3. Décisions

Prises avec l'utilisateur le 22/12/2026 :

1. **On lance depuis le formulaire « Nouvelle session ».** Il gagne un choix en tête : « Dans un terminal » ou
   « Sans terminal ». Un seul endroit pour lancer, sur le poste comme au téléphone.
2. **Un écran unique, « Sans terminal », réunit tout ce qui tourne sans terminal** : tâches lancées à la demande,
   passes des automatisations, runs du lanceur. Les écrans Automatisations et Lanceur restent pour leur détail.
3. **Les droits viennent d'un type de tâche déclaré**, plus un type intégré « libre, lecture seule ». Chaque type
   déclaré porte ses options de `claude -p` (outils permis, serveurs MCP, mode de permission), dans un réglage
   protégé. Le formulaire ne propose rien d'autre. Raison : personne n'approuve rien en cours de route.
4. **Une tâche qui bute s'arrête, puis, dans un lot suivant, pose sa question dans la page.** D'abord : elle finit
   en disant ce qui manque, et « Reprendre dans un terminal » rouvre la même conversation en session interactive.
   Ensuite : la question s'affiche, la réponse relance la conversation sans terminal.
5. **Le type « créer un ticket » crée le ticket tout de suite.** La page affiche son numéro dès la fin ; un
   classement à corriger se corrige sur le ticket.
6. **Aucune limite au nombre de tâches en même temps.** Tout part tout de suite. Les automatisations gardent leur
   règle (une passe à la fois).
7. **Une tâche se lance sur n'importe lequel des postes du propriétaire, dès le début.** Le formulaire propose le
   poste, comme pour une session interactive.

Prises ici, parce qu'elles ont un défaut évident :

8. **Un module à part, `headless`, éteint par défaut**, et pas une extension du module `automations`. Raison : une
   automatisation est un prompt fixe, récurrent, une passe à la fois, avec un historique par automate ; une tâche est
   une consigne saisie, unique, en parallèle, lancée sur un poste choisi. Le lancement détaché, le témoin, la reprise
   après redémarrage et la lecture de la sortie sont **sortis de `automation-run.ts` dans un fichier commun** : les
   deux modules s'en servent, aucun n'est copié.
9. **Le code ne connaît ni prompt ni outil de ticket.** Un type déclaré est : `id`, `label`, `icon`, `promptFile` (le
   cadre du type : « cherche d'abord un ticket voisin, crée, rends le numéro »), `cwd`, `cwdChoice` (le formulaire
   peut-il changer le dossier), `model`, `args`, `timeoutMinutes`. Le README donne en exemple un type « créer un
   ticket » avec des noms fictifs.
10. **Le type intégré ne lit que des fichiers** : `Read`, `Grep`, `Glob`, aucun serveur MCP
    (`--strict-mcp-config`), dans un dossier que le formulaire propose déjà. Lire un ticket ou une mesure passe par
    un type déclaré : c'est lui qui nomme le serveur.
11. **Le prompt envoyé** : le cadre du type, la consigne saisie, puis une consigne de fin écrite par le serveur,
    sur le modèle de `runPrompt` : personne ne répondra ; n'attends aucun accord ; la réponse finale est le compte
    rendu ; dernière ligne `TASK <done|blocked|failed> | <résumé>`. Facultatif : un bloc `task-json` avec `links`
    (libellé, adresse) et, quand elle bute, `question`. La consigne passe par l'entrée standard, jamais par la ligne
    de commande.
12. **Le lien du ticket créé se lit dans la réponse** avec le motif du module `tickets` (`pattern`, `url`), comme
    partout ailleurs dans la page. Sans ce module, la référence reste du texte.
13. **L'identifiant de session est fixé au lancement** (`--session-id`), comme `/api/new` : la conversation se lit
    dans le détail dès la première seconde. À vérifier au lot 1 avec `-p` ; sinon il est lu dans la sortie, à la fin.
14. **Une tâche survit au redémarrage du serveur**, comme une passe : chaque déploiement le redémarre.
15. **Une tâche s'arrête depuis la page.** L'arrêt vérifie que le pid est encore un `claude` avant de le tuer
    (`defaultKill`) et ne touche qu'une tâche que ce module a lancée. Permis par le relais au propriétaire : il
    n'arrête que ce que la page a démarré.
16. **Les routes suivent les règles de `/api/new`** : `POST /api/headless/new` est une action, dans
    `NEW_SESSION_ROUTES` (refusée pendant un redémarrage planifié), permise au propriétaire par le relais ;
    `/api/headless` (la liste) et `/api/headless/file` sont des lectures ; `stop`, `seen`, `resume`, puis `answer`,
    des actions. `resume` ouvre un onglet sur le poste de la tâche, comme `/api/reopen` rouvre une session fermée.
    Toutes dans `security.test.ts`.
17. **Les tâches d'un autre poste** se lisent par le relais, dans la liste de ce poste, comme `farAutomations` le
    fait pour les automatisations ; lancement et arrêt y sont relayés (`peers.forward`). Les types proposés sont ceux
    du poste choisi, lus dans son état. L'état d'un pair continue de ne pas lister ses sessions sans terminal.
18. **La session d'une tâche n'apparaît qu'une fois** : la ligne de la tâche l'absorbe, comme un run du lanceur
    absorbe la sienne (`runGroup`). Dans la vue d'ensemble, les tâches n'ajoutent pas de lignes : une cellule de la
    ligne des signaux les compte.
19. **On est prévenu d'une tâche qui échoue ou qui bute**, par la notification existante (et `push` s'il est
    allumé). Une tâche finie sans rien à dire ne notifie pas, sauf case « me prévenir » du formulaire.
20. **Une tâche ne reçoit rien** : ni message d'un veilleur, ni relance. La consigne de fin le dit, et lui interdit
    de poser à quelqu'un une question dont elle attendrait la réponse.
21. **Les dossiers des tâches sont gardés 30 jours**, puis retirés : consigne, compte rendu, fichiers laissés.
22. **Le lanceur n'est pas touché.** Le ticket créé est pris par l'orchestrateur comme n'importe quel ticket. Quand
    le module `launcher` est allumé et qu'il liste ce ticket, la ligne de la tâche montre où il en est (lot 3).

## 4. L'interface

### Le formulaire

```
 Nouvelle session                         [ Dans un terminal | Sans terminal ]
 ┌──────────────────────────────────────────────────────────────────────────┐
 │ Type   ( 🎫 Créer un ticket ) ( 🔎 Libre, lecture seule ) ( 📋 Revue… )  │
 │ Consigne  ┌─────────────────────────────────────────────────────────────┐│
 │           │ L'export des factures oublie les avoirs du mois précédent   ││
 │           └─────────────────────────────────────────────────────────────┘│
 │ Poste [ celui-ci ▾ ]   Dossier [ … ▾ ]   Modèle [ du type ▾ ]            │
 │ Ce type peut : lire et créer des tickets. Rien d'autre.                  │
 │ ☐ Me prévenir à la fin                    [ Brouillon ]  [ Lancer ]      │
 └──────────────────────────────────────────────────────────────────────────┘
```

- Le choix « Sans terminal » n'apparaît que si le module est allumé sur le poste choisi. Il est retenu d'une fois sur
  l'autre, par poste.
- Le dossier n'est proposé que si le type le permet (`cwdChoice`). Ce qui ne s'applique pas disparaît : branche,
  copie d'une conversation, classe de tâche.
- **La ligne « Ce type peut »** résume les droits en clair, à partir d'un champ `can` du type (un texte écrit par
  celui qui déclare le type) : les `args` eux-mêmes ne sortent pas du serveur.
- « Lancer » ferme le formulaire et dit, en bas de page, « Tâche lancée », avec un lien vers sa ligne.
- Lot 5 : « Quand » (maintenant, ou une heure) et « une tâche par ligne ».

### L'écran « Sans terminal »

```
 Sans terminal      2 en cours · 1 à toi · 14 finies aujourd'hui · 0,84 $       [ ＋ Nouvelle tâche ]
 Origine ( Toutes ) ( À la demande ) ( Automatisations ) ( Lanceur )    Poste ( Tous ▾ )

 À TOI
  ❓ 🎫 Créer un ticket   « Le rapprochement bancaire… »   bute : deux tickets voisins   [ Reprendre ] [ Vu ]
 EN COURS
  ⏳ 📋 Revue             pull request 412 · lit les tests · 4 min · 0,21 $               [ Arrêter ]
  ⏳ 🩺 Veille des coûts  automatisation · passe de 08:30 · 2 min                         [ Arrêter ]
 PROGRAMMÉES
  🕗 🔎 Libre             « Quelles routes ne sont pas… »   à 22:00                       [ Annuler ]
 TERMINÉES
  ✓ 🎫 Créer un ticket    « L'export des factures… »   → HD-111111   40 s · 0,06 $        [ Relancer ]
  ✓ 🤖 Lanceur            HD-111112 · diagnostic · 12 min
  ✗ 📋 Revue              délai dépassé (30 min)                                          [ Relancer ] [ Vu ]
```

- **Quatre sections, dans cet ordre** : « À toi » (bute, ou en échec et pas encore vue), « En cours »,
  « Programmées », « Terminées » (48 heures ; le reste par « Voir plus »).
- **Une ligne, la même forme pour les trois origines** : état, type ou origine, début de la consigne, ce qu'elle
  fait maintenant ou son résumé, liens rendus, durée, coût, gestes.
- **Le détail d'une tâche à la demande** s'ouvre à droite, comme celui d'une session : consigne entière, type et ce
  qu'il peut, poste, conversation en direct (la lecture qui sert déjà aux sessions sans terminal), compte rendu,
  fichiers laissés, liens. Gestes : Arrêter, Relancer (même consigne, même type), Reprendre dans un terminal, ✓ Vu ;
  Répondre, au lot 4.
- **Une passe d'automatisation ou un run du lanceur** s'affiche dans la liste, et un clic mène à son détail actuel,
  sur son écran. Ses gestes restent ceux de son écran, sauf l'arrêt d'une passe-prompt, ajouté ici (même mécanique).
- **Compteurs en tête** et **une cellule dans la ligne des signaux** de la vue d'ensemble (« ⚙ 2 en cours, 1 à
  toi » ; orange quand une tâche attend, rouge sur un échec non vu). Un clic ouvre l'écran.
- **Au téléphone** : une colonne, les sections repliables, « À toi » toujours dépliée.
- L'écran est celui du module `headless` : script `page/headless.js`, remplaçant vide `page/headless-off.js`, une
  ligne dans `PAGE_MODULES`. Il liste les deux autres origines quand leur module est allumé.

## 5. Lots proposés

Chaque lot : `npm run typecheck` et `npm test` dans `server/`, une pull request, puis la chaîne de livraison du
dépôt. Tout est derrière le module `headless`, éteint par défaut : aucune migration. Un nouveau réglage par lot au
plus, dans `modules.ts`, `config.schema.json`, `config.example.json`, le README et `PROTECTED`. Les tests ne lancent
jamais `claude` : ils injectent le lancement, comme `automation-run.test.ts`.

### Lot 1 — lancer une tâche sans terminal et la voir finir

Apporte seul : le besoin de départ, créer un ticket d'une phrase depuis le formulaire, sur n'importe quel poste.
Deux pull requests ; le lot est fini quand la seconde est livrée.

- **1a, sur le poste.** Fichier commun sorti de `automation-run.ts` (décision 8), sans changement de comportement
  pour les automatisations. Module `headless` : types déclarés (décision 9) et type intégré (décision 10),
  `Tasks` (`headless.ts`) : lancer, lister, arrêter, reprendre après redémarrage, garder 30 jours. Routes
  `new`, liste, `file`, `stop`, `seen`, `resume` (décision 16). Formulaire : le choix du mode, le type, « Ce type
  peut ». Écran « Sans terminal » avec les seules tâches à la demande : sections, détail, liens du ticket
  (décision 12), notification (décision 19).
- **1b, les autres postes.** Types et tâches d'un pair lus par le relais, lancement et arrêt relayés
  (décision 17) ; le poste dans le formulaire et dans le filtre de l'écran.
- **Tests** : fonctions pures (prompt, verdict `TASK`, bloc `task-json`, tri des sections, résumé des droits),
  cycle d'une tâche avec un lancement injecté, reprise après redémarrage, arrêt d'un pid réattribué,
  `security.test.ts`, `page-syntax.test.ts` pour le remplaçant.
- **Mesure** : dans le journal du serveur, par tâche, le type, la durée, le coût, l'issue, et le plus grand nombre
  de tâches en même temps.
- **Recette** : depuis le formulaire, une phrase et le type « créer un ticket » ; la ligne passe de « En cours » à
  « Terminées » avec le numéro en lien, sans onglet ouvert. Une question « libre, lecture seule » rend sa réponse.
  Une tâche arrêtée le dit. Un redémarrage du serveur en cours de tâche ne la perd pas. La même chose lancée vers un
  autre poste.

### Lot 2 — l'écran unique

- Les passes des automatisations et les runs du lanceur entrent dans la liste (décision 2), avec le filtre par
  origine, les compteurs, la cellule des signaux (décision 18), l'arrêt d'une passe-prompt.
- **Recette** : une passe en cours et un run en cours se voient à côté d'une tâche ; un clic mène au détail de
  chacun ; la passe s'arrête depuis l'écran.

### Lot 3 — ce qu'une tâche rend : liens, rapport, suite

- Liens du bloc `task-json` (pull request, page, fichier), compte rendu affiché en entier, brouillon à copier,
  « Relancer », état du ticket chez le lanceur (décision 22). Exemples de types dans le README : geste sur un
  ticket, rapport, revue de code, page de suivi (cas 2, 4, 5, 7).
- **Recette** : une revue rend son rapport et le lien de la pull request ; un type « note sur un ticket » rend le
  ticket.

### Lot 4 — répondre depuis la page

- Une tâche `blocked` qui a écrit `question` l'affiche dans « À toi » ; la réponse relance la conversation
  (`claude -p --resume <session>`), avec les mêmes droits. Route `answer`, action permise par le relais.
- **Recette** : au téléphone, répondre à « lequel de ces deux tickets ? » ; la tâche reprend et finit.

### Lot 5 — plusieurs à la fois, et plus tard

- « Une tâche par ligne » dans le formulaire (cas 8). « Quand » : une heure ; la tâche attend dans « Programmées »,
  la boucle du serveur principal la lance, rattrapée six heures après un poste éteint, comme une passe (cas 10).
- **Recette** : cinq lignes donnent cinq tâches ; une tâche programmée part à l'heure, une autre s'annule.

### Lot 6 — les tâches qui écrivent dans un dépôt

- Cas 6. Une telle tâche travaille dans un worktree à elle, jamais dans le dossier principal, et rend une pull
  request. Dépend de la première question ouverte.

## 6. Risques, et ce qu'on ne fera pas

- **Le quota, sans limite de tâches en même temps** (décision 6). Dix tâches lancées d'un coup consomment en même
  temps que les sessions interactives. Parade : l'écran compte ce qui tourne et ce que cela coûte, la mesure du
  lot 1 garde le pic ; une limite reste un réglage à ajouter si le pic gêne.
- **Un type déclaré trop large.** Un type qui permet d'écrire le permet sans témoin. Parade : réglage protégé, la
  ligne « Ce type peut » sous les yeux à chaque lancement, et le README qui dit de ne donner à un type que ce qu'il
  lui faut.
- **Deux tickets pour un sujet.** Une tâche relancée après un échec tardif peut créer une seconde fois. Parade : le
  cadre du type fait chercher un ticket voisin avant de créer, et « Relancer » prévient quand la tentative
  précédente a rendu un lien.
- **Un classement faux, créé sans relecture** (décision 5). Parade : le compte rendu dit le classement choisi ; il
  se corrige sur le ticket.
- **Une tâche qui bute sans que personne le voie.** Parade : section « À toi », notification, cellule des signaux.
- **Un serveur MCP déconnecté** fait échouer la tâche. Parade : l'échec le dit ; la cellule des serveurs MCP existe
  déjà.
- **Arrêter le mauvais process** après une réattribution de pid. Parade : la vérification du nom avant de tuer.

Ce qu'on ne fera pas : un mode libre qui écrit ; s'attacher au terminal d'une tâche en cours (on la reprend une fois
finie) ; planifier une tâche récurrente (c'est une automatisation) ; remplacer ou piloter l'orchestrateur ; faire
attendre à une tâche la réponse d'une personne ; proposer d'office le mode sans terminal à la place de l'utilisateur.

## 7. Questions ouvertes

| Question | Qui répond | Ce que la réponse change |
|---|---|---|
| Qu'a le droit de faire une tâche qui écrit dans un dépôt : pousser, ouvrir une pull request, la merger ? | l'utilisateur, avant le lot 6 | le contenu du lot 6, ou son abandon |
| « Quand le quota se libère » doit-il être une condition de lancement, en plus d'une heure ? | l'utilisateur, avant le lot 5 | une lecture du quota dans la boucle de lancement différé |
| Le pic de tâches en même temps gêne-t-il ? | la mesure du lot 1, après deux semaines | un réglage de limite, avec file d'attente visible |
| Le formulaire doit-il suggérer le mode sans terminal quand le petit modèle juge la consigne assez simple ? | l'utilisateur, après deux semaines du lot 1 | une réponse de plus de `task-class.ts`, appliquée comme une suggestion |
| `claude -p` accepte-t-il `--session-id`, et `--resume` garde-t-il les droits passés en options ? | l'essai du lot 1, puis du lot 4 | décision 13 (lecture en direct dès le début, ou à la fin) ; forme du lot 4 |
