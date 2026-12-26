# Cadrage — lancer et piloter des sessions sans terminal depuis Sessions Desk

- **Sans ticket.** Origine : le formulaire « Nouvelle session » n'ouvre que des sessions dans un terminal. Pour une
  consigne d'une phrase (« crée un ticket pour tel sujet », que l'orchestrateur du poste prendra ensuite), ouvrir un
  onglet, attendre, lire, fermer est de trop. Besoin de l'utilisateur : lancer la même consigne en session sans
  terminal (`claude -p`), et piloter toutes ces sessions depuis un seul écran.
- Date : 22/12/2026. **État au 22/12/2026 : les lots 1 à 5 et la révision des droits sont codés et livrés ; le lot 6 est abandonné.**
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
   Ensuite : la question s'affiche, la réponse relance la conversation sans terminal. *Précisée par la décision 39
   (lot 4) : la tâche ne reste pas en attente — elle s'arrête toujours, et c'est la réponse qui relance sa session.*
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

### Relecture du 22/12/2026 : ce qui corrige les décisions ci-dessus

Une relecture indépendante a confronté le document au code et à l'aide de la CLI (version 2.1.355). Les décisions
ci-dessous **remplacent** ce qu'elles citent.

23. **« Lecture seule » se construit, elle ne se déclare pas** (corrige 10). `--allowedTools` pré-approuve des outils
    et n'en retire aucun ; `-p` saute le dialogue de confiance du dossier ; les réglages du poste (hooks, permissions,
    serveurs MCP, plugins) s'ajoutent à tout. Le type intégré part donc avec `--tools "Read,Grep,Glob"`,
    `--strict-mcp-config`, `--permission-prompts none` et `--restricted` (réglages utilisateur, projet et locaux
    ignorés, outils de fichiers confinés au dossier). Il refuse un dossier marqué non sûr (`untrusted`). À essayer
    au lot 1 : la session s'authentifie-t-elle sous `--restricted` ; sinon `--setting-sources` vide et `--tools`.
24. **Un type déclaré dit tout ce qu'il charge** (corrige 3 et 9). Ses `args` doivent porter `--tools` (ou
    `--restricted`), un mode de permission ou `--permission-prompts none`, et `--strict-mcp-config` dès qu'il nomme
    un serveur : sans cela le type est refusé à la lecture du réglage, avec la raison. `--dangerously-skip-permissions`
    et le mode `bypassPermissions` sont refusés. La ligne « Ce type peut » affiche **la liste d'outils tirée des
    `args`**, puis le texte `can` : le texte seul ne prouve rien. Un plafond `--max-budget-usd` par type est conseillé
    dans le README.
25. **Qui peut lancer** (complète 16). Un process du poste peut appeler la route comme la page : l'en-tête d'origine
    ne distingue pas les deux. Une session interactive, ou une tâche qui aurait un outil de commande, peut donc
    lancer une tâche d'un autre type. Parades : chaque lancement est journalisé avec sa provenance (page, relais,
    pair, sans navigateur) et l'écran la montre ; la commande `sd` des sessions ne reçoit pas ce lancement ; le README
    dit de ne jamais donner un outil de commande large à un type.
26. **Ce qu'une tâche lit est une donnée** (ajoute un risque). Un ticket voisin, une pull request, une page viennent
    de tiers. La consigne de fin le dit ; un type qui lit du contenu tiers ne reçoit que l'outil d'écriture qu'il lui
    faut ; les `links` rendus n'acceptent que `http(s)` et montrent leur hôte.
27. **L'arrêt vise la session, pas un nom de process** (corrige 15). Un pid se réattribue, et sur un poste où
    tournent des dizaines de `claude` le contrôle par le nom ne protège pas une session interactive. Le témoin garde
    l'identifiant de session ; « en vie » et « à arrêter » exigent que le fichier de session de ce pid porte cet
    identifiant. L'arrêt tue l'arbre (sous Windows `taskkill /T /F`), hors de la file des actions.
28. **L'état d'une tâche vient de son dossier** (corrige 8 et 14). Dossier nommé par l'identifiant de session (deux
    tâches dans la même seconde ne se marchent pas dessus). `task.json`, écrit avant le lancement : type, consigne,
    session, dossier, modèle, poste, provenance, avis demandé. La reprise après redémarrage le relit : un type retiré
    du réglage depuis n'empêche pas de finir la tâche. La sortie d'erreur va dans un fichier du dossier.
29. **Ce qui est commun avec les automatisations est petit** (corrige 8) : le lancement détaché, la vie et l'arrêt
    d'un pid, la lecture de la sortie. `#busy`, l'historique par automate, `passLine` et les créneaux restent dans
    `automation-run.ts`. L'extraction est une pull request à part, sans changement de comportement.
30. **Pas de verdict n'est pas un échec** (corrige 11). Une tâche peut avoir créé son ticket et oublié la dernière
    ligne : l'afficher ✗ ferait relancer, et créer deux fois. La fin se lit par `--json-schema` (état, résumé,
    `created`, `links`, `question`), à essayer au lot 1 ; à défaut, la dernière ligne `TASK`. Sans l'un ni l'autre :
    état « finie, à lire », réponse affichée, jamais « échec ».
31. **Le ticket créé est celui que la tâche nomme `created`** (corrige 12) : la réponse cite aussi les voisins
    qu'elle a lus, le motif du module `tickets` ne dit pas lequel est le sien. Lu dès le lot 1.
32. **Une tâche reprise dans un terminal reste visible** (corrige 18) : la reprise garde l'identifiant, donc la
    session interactive n'est pas absorbée par la ligne de la tâche (la règle que le lanceur applique déjà à un run
    repris). La ligne dit « reprise dans un terminal ». « Répondre » (lot 4) est refusé tant qu'un onglet tient la
    conversation. Les identifiants des tâches sont aussi écartés de la liste « Fermées ».
33. **États d'une tâche** : en attente de lancement, en cours, finie, bute, finie à lire, échec, lancement
    impossible, arrêtée, interrompue (poste redémarré), reprise dans un terminal. Une erreur de l'API (quota épuisé,
    compte déconnecté) se lit dans l'état de la session et s'affiche sur la ligne, au lieu d'attendre le délai.
34. **Un seul serveur tient les tâches** : le serveur principal, en écriture, hors `--no-background`, comme pour les
    passes. L'instance en lecture seule lit les dossiers. Lancement différé et réponse passent la garde du
    redémarrage planifié.
35. **Entre postes** (précise 17). Les routes relayées sont nommées dans `PEER_DEEP` : `new`, `stop`, `seen`,
    `resume`, `file`, et `answer` au lot 4. La règle « les ordres d'un automate restent sur leur poste » ne s'applique pas : une tâche
    est une session que le propriétaire lance, comme `/api/new`, déjà relayée. L'état d'un pair expose ses types
    (identifiant, libellé, icône, outils, `can`, `cwdChoice`), jamais leurs `args` ; `/api/headless` rend par tâche
    son état, son dernier message et sa durée, puisque l'état d'un pair ne liste pas ses sessions sans terminal. Le
    script de page est servi dès qu'un pair a le module.
36. **Le coût se lit à la fin.** Rien ne le donne en cours de tâche ; une tâche arrêtée ou hors délai lit le sien
    dans le transcript. La cellule de signaux monte au lot 1 : c'est la parade d'une tâche qui bute.
37. **Textes et classement** : le bandeau « lancé par un script, se pilote depuis son lanceur » et le refus 409 sont
    réécrits pour une tâche ; l'en-tête du prompt porte une marque que le classement des sessions reconnaît (origine
    « à la demande »), pour que la mesure ne mélange pas tâches et automates. `docs/ARCHITECTURE.md` et la skill
    `sessions-desk` sont mis à jour dans chaque lot.
38. **Le brouillon du formulaire garde le mode et le type.**

### Lot 4 (22/12/2026) : répondre depuis la page

39. **Une tâche qui bute s'arrête ; la réponse relance SA session** (précise 4, 20 et 32). Rien ne reste en attente :
    la tâche finit `blocked` avec sa `question`, comme depuis le lot 1, et son process a disparu. La réponse saisie
    dans la page lance un nouveau `claude -p --resume <session>` détaché, par la mécanique du premier lancement
    (témoin, délai, arrêt gardé par le pid, reprise après redémarrage du serveur). La tâche garde son identifiant,
    son dossier et sa consigne. « Reprendre dans un terminal » reste proposé à côté, et reste la seule voie quand la
    réponse ne peut pas partir.
40. **Les droits d'une reprise sont ceux des options repassées** (ferme la question ouverte, essai ci-dessous). La
    reprise repasse exactement les `args` du type, **relus au moment de la réponse** : un type retiré ou refusé
    entre-temps ne permet plus de répondre (409, la raison sur la ligne) ; un type dont les options ont changé
    reprend avec celles d'aujourd'hui. `--resume` remplace `--session-id`, jamais les deux ; le serveur seul le
    pose (`headlessArgsRefusal` le refuse dans les `args` d'un type). Le dossier et le modèle restent ceux de la tâche.
41. **Quand on peut répondre** : tâche `blocked` avec une `question`, pas reprise dans un terminal (décision 32), sur
    le serveur qui tient les tâches, type encore déclaré, hors redémarrage prévu (`answer` est dans
    `NEW_SESSION_ROUTES` : elle lance un process). Réponse de 20 000 caractères au plus ; **dix réponses au plus par
    tâche**, ensuite « reprends-la dans un terminal ». C'est le serveur de la tâche qui dit si l'on peut, et sinon
    pourquoi (`answer` dans sa liste) ; la page ajoute ce qu'elle seule sait (poste muet, lecture seule, poste d'une
    version d'avant).
42. **Les tours s'accumulent.** `task.json` garde chaque question et sa réponse (`turns` : heures, provenance de la
    réponse décidée par le serveur, comme pour un lancement). Le délai du type repart de zéro à chaque tour ; la
    durée affichée est celle du travail, sans l'attente de la réponse. Le compte rendu et le texte à copier du tour
    d'avant sont gardés (`report-1.md`, `draft-1.txt`…) ; ce qu'un tour d'avant a créé ou cité reste dans les liens.
    Une tâche qui bute de nouveau repasse « À toi » avec sa nouvelle question, et prévient de nouveau.
43. **Le coût d'une tâche reprise est celui que rend son dernier tour** : celui de toute la session (essai
    ci-dessous). Il remplace le précédent, sans addition, et ne descend jamais dessous ; un tour fini sans coût
    lisible garde celui des tours d'avant, dit approché.
44. **Le prompt d'une reprise** : la réponse saisie, puis le rappel de la consigne de fin, mot pour mot celle du
    lancement (complète 11 et 20 : la réponse saisie dans la page est la seule chose qu'une tâche reçoit jamais).
    Le cadre du type n'est pas redit : il est dans la conversation.

### Enchaîner sur une tâche finie (26/12/2026)

- Demande de l'utilisateur : poursuivre une tâche sans terminal comme une session interactive, un nouveau message la
  relançant sans terminal. Élargit 39 et 41 : la route `answer` accepte aussi une tâche **finie** (faite, à lire, en
  échec, arrêtée, interrompue, hors délai, ou qui bute sans question), avec les mêmes droits et les mêmes contrôles.
- Un tour à la fois : pas de message mis en attente pendant qu'elle tourne.
- La borne de 41 passe de dix réponses à **trente messages**, réponses et suites confondues.
- Le champ est dans le détail ; la ligne n'a qu'un bouton « Enchaîner », pour ne pas porter un champ par tâche finie.

### Continuer un run du lanceur (26/12/2026)

- Demande de l'utilisateur : poser une question ou demander une suite à partir de ce qu'un run terminé a déjà lu, sans
  ouvrir de terminal. Le détail du run porte « ▶ Continuer sans terminal », qui ouvre le formulaire d'une tâche.
- **Une copie, jamais l'originale** : `--resume <source> --fork-session --session-id <tâche>`. L'identifiant de la tâche
  reste celui de sa session, tout ce qui en dépend (suivi, reprise, arrêt) est inchangé, et le lanceur garde son run.
- **Dans le dossier de la source, sur le poste qui la porte** : `claude --resume` ne la retrouve que là. Un type au
  dossier fixe est donc refusé, comme un dossier disparu ou pas encore approuvé. Les droits sont ceux du type choisi.
- **Seule et tout de suite** : ni plusieurs tâches, ni plus tard, ni brouillon — la source pourrait avoir disparu.
- **Le coût** rendu par une copie comprend celui de la source (constaté avec `claude` ce jour) : le relevé de la source au
  départ en est retranché. Sans relevé, le détail le dit.
- Un poste dit qu'il sait le faire (`copy` dans sa vue). Sans cela le formulaire refuse : une version d'avant ignorerait
  la source et lancerait une tâche vierge.

### Essai du lot 4 (22/12/2026), sur un vrai `claude` 2.1.355, dans un dossier jetable

- `claude -p --resume <id de session> --output-format json --json-schema <schéma> <mêmes options du type>`, la
  réponse sur l'entrée standard : reprend la **même** session (`session_id` identique), rend de nouveau
  `structured_output`, et finit `done`.
- **Les droits sont ceux des options repassées à cette commande.** Avec `--restricted --tools Read,Grep,Glob
  --strict-mcp-config --permission-prompts none`, la session reprise n'a toujours que Read, Grep, Glob : une
  écriture demandée dans la réponse n'a pas eu lieu. Rien n'est hérité du premier lancement (décision 40).
- `--session-id` ne se repasse pas avec `--resume`.
- **Coût** (lu dans les deux sorties de cet essai) : au second tour, `modelUsage` porte les jetons des DEUX tours
  (544 puis 1 475 jetons de sortie, pour 931 au second tour seul) et `total_cost_usd` vaut le `costUSD` de ce
  `modelUsage` (0,00058 $ puis 0,00122 $) : c'est le coût de toute la session, pas du tour (décision 43). Constaté
  sur cette version et sur un seul essai : la règle « ne descend jamais » borne l'erreur si une version le rendait
  par tour (le coût serait alors sous-estimé, jamais compté deux fois).

### Essais du lot 1b (22/12/2026), sur un vrai `claude` 2.1.355, dans un dossier jetable

- `--session-id` est accepté avec `-p` : la conversation porte l'identifiant fixé (décision 13, sans repli).
- `--restricted --tools Read,Grep,Glob --strict-mcp-config --permission-prompts none` s'authentifie, ne voit que
  ces trois outils et aucun outil MCP, ne lit pas hors de son dossier et n'écrit rien (décision 23, telle quelle).
- `--json-schema` rend l'objet dans `structured_output` ; avec lui la réponse texte n'est que cet objet, donc le
  compte rendu est un champ `report` du schéma (précise la décision 30).
- Le fichier de session d'une tâche apparaît dans la seconde ; l'arrêt, accepté dès qu'il existe, tue le process
  (décision 27). Lancée par le code du lot, une tâche finit en 4 secondes, une autre s'arrête en moins d'une.
- **Un type déclaré porte toujours `--strict-mcp-config`** (durcit la décision 24) : sans lui, les serveurs MCP du
  poste s'ajoutent au type, avec ce que les réglages du poste leur permettent déjà.

### Révision du 22/12/2026 : les droits d'une session

**Décision de l'utilisateur, le 22/12/2026 : une tâche sans terminal a exactement les mêmes outils et les mêmes
droits qu'une session interactive ouverte depuis la page.**

Raison : les types fermés ont bloqué un besoin courant dès le premier jour — analyser des messages de la messagerie
par un connecteur du poste. Le type intégré ne lit que des fichiers, et chaque besoin de ce genre aurait demandé de
déclarer un type, son fichier de serveurs et sa liste d'outils. C'est le cas général, pas l'exception.

Cette révision **remplace** :

- la décision 3 (« les droits viennent d'un type de tâche déclaré […] le formulaire ne propose rien d'autre ») : un
  type intégré « Comme une session » est proposé en premier et choisi par défaut ;
- la décision 24 et son durcissement des essais du lot 1b (« un type déclaré dit tout ce qu'il charge », « porte
  toujours `--strict-mcp-config` ») : `--tools` ou `--restricted`, une option de permission et
  `--strict-mcp-config` ne sont plus exigés ;
- dans la section 6, « ce qu'on ne fera pas : un mode libre qui écrit » : c'est ce type.

Elle **garde** : la décision 10 et la décision 23 (le type « Libre, lecture seule », inchangé, second : le choix
prudent et bon marché) ; dans la décision 24, le refus des permissions sautées et l'affichage de ce qui est tiré des
`args` ; les décisions 25 et 26 (provenance journalisée, ce qu'une tâche lit est une donnée).

45. **Type intégré `session`, « Comme une session »**, premier de la liste. Ses options sont celles d'une session
    ouverte depuis la page : la ligne `claudeArgs` du poste, relue à chaque lancement, sans `--restricted`, ni
    `--tools`, ni `--strict-mcp-config`. Dossier au choix, parmi les dossiers approuvés ; délai de 60 minutes.
46. **Son mode de permission est `auto`**, sauf si `claudeArgs` en pose déjà un. Réglage facultatif
    `modules.headless.sessionPermissionMode` pour un poste où ce mode n'existe pas : `default`, `acceptEdits`,
    `plan`, `dontAsk` ; jamais celui qui saute les permissions.
47. **Le contrôle des options ne refuse plus que deux choses** : sauter les permissions
    (`--dangerously-skip-permissions`, `--allow-dangerously-skip-permissions`, `--permission-mode
    bypassPermissions`) et redire une option que le serveur pose. Un type déclaré sans option de permission reçoit
    le mode de la décision 46 — sans lui, chaque demande d'accord serait refusée ; un type qui pose
    `--permission-mode` ou `--permission-prompts` garde le sien. Un type peut toujours se restreindre : les types
    déjà déclarés restent valables tels quels, sans changement de comportement.
48. **La ligne « Ce type peut » dit « comme une session ouverte depuis la page : réglages, outils et connecteurs du
    poste »** et le mode de permission, pour un type qui ne retire rien ; un type restreint s'affiche comme avant.
49. **Les permissions sautées ne passent pas par `claudeArgs` non plus** (prise ici) : si la ligne du poste les
    saute, une tâche « Comme une session » part sans cette option, dans le mode de la décision 46. De même, les
    options que le serveur pose sont retirées de la ligne ; `--model` n'en est retiré que si la demande choisit un
    modèle. C'est le seul écart avec une session ouverte depuis la page : personne ne regarde une tâche.

**Essais du 22/12/2026, sur un vrai `claude` 2.1.355 :**

- `claude -p` sans option restrictive charge les réglages du poste et tous ses outils : commandes, écriture et
  modification de fichiers, serveurs MCP, connecteurs du compte.
- En mode de permission par défaut, personne ne répond à une demande d'accord : l'appel d'un connecteur est
  **refusé** (`permission_denials` dans la sortie), alors qu'une commande simple passe.
- Avec `--permission-mode auto`, le même appel **réussit**. C'est le mode qui donne à une tâche ce qu'une session
  interactive obtient quand son propriétaire approuve ; le classement du mode automatique garde la main sur les
  actions risquées. Ce que le mode refuse est refusé, et la tâche le dit (`denials`, « Refus » dans son détail).

**Accepté en connaissance de cause :**

- Une tâche lancée à distance (par le relais) ou depuis un autre poste du propriétaire a les droits d'une session,
  comme `/api/new`, qui y ouvre déjà une session.
- Personne ne la regarde travailler : ce qu'elle écrit, lance ou envoie par un connecteur est fait quand on lit son
  compte rendu.
- Le mode automatique est la seule garde en route. Une consigne cachée dans ce que la tâche lit (décision 26) n'a
  plus, pour l'arrêter, que ce mode et la consigne de fin ; un type restreint reste la parade pour une tâche qui lit
  du contenu de tiers.
- Un process du poste peut lancer une tâche (décision 25) : elle a désormais les droits d'une session, que ce
  process a déjà s'il est lui-même une session.

Ce que cela change aux lots : le lot 4 reprend une tâche avec les options de son type **telles que `Tasks.argsOf`
les calcule** (pour « Comme une session », `kind.args` ne porte que le mode) ; le lot 6 n'attend plus une décision
de droits (voir les questions ouvertes).

### Lot 5 (22/12/2026) : plusieurs à la fois, et plus tard

50. **Plusieurs d'un coup : une seule demande, tout ou rien sur les contrôles.** La case « Une tâche par ligne » fait
    de chaque ligne non vide une tâche (même type, dossier, modèle, poste, « me prévenir »). La page envoie les
    consignes en UNE demande (`texts`), pas une demande par ligne : le serveur du poste contrôle tout — type,
    dossier, modèle, cadre, liste, heure — avant de créer quoi que ce soit, et un relais ou un refus (redémarrage
    prévu) vaut pour toutes. **Vingt consignes au plus** ; au-delà, refus avec la raison, rien ne part. Une fois
    les contrôles passés, chaque tâche a son dossier et son lancement : celle dont le dossier ne s'écrit pas est
    rendue avec son rang (`failed`), celle dont le lancement échoue se lit « lancement impossible » sur sa ligne ;
    les autres partent. Pas de limite au nombre de tâches en même temps (décision 6) : la borne de vingt est celle
    d'une demande, pas du poste.
51. **Plus tard : une heure, et rien d'autre.** « Quand » vaut maintenant, ou une date et une heure dans les **sept
    jours** (heure du navigateur, envoyée en millisecondes, contrôlée à l'horloge du poste : refusée si elle n'est
    pas un nombre, passée de plus d'une minute, ou trop lointaine). « Quand le quota se libère » n'est pas codé :
    la question reste ouverte.
52. **Une tâche programmée existe dès la demande** : dossier, `task.json` avec l'heure (`at`) et `pending`, état
    `scheduled`. Rien n'est lancé. Elle se lit dans la section « Programmées », entre « En cours » et
    « Terminées », avec son heure et « Annuler » ; son détail ajoute « Lancer maintenant ». Elle ne compte ni « en
    cours » ni « à toi » (tuile à part ; la case des signaux ne la compte pas).
53. **Le type est relu à l'heure du lancement** (comme pour une réponse, décision 40) : options, délai et cadre sont
    ceux de ce moment. Type retiré ou refusé depuis, cadre illisible : elle ne part pas, finit `nostart` avec la
    raison, va dans « À toi » et prévient. Le dossier et le modèle restent ceux de la demande.
54. **Rattrapage : six heures.** Un poste éteint ou un serveur arrêté à l'heure dite lance la tâche à son retour si
    le retard est de six heures au plus, comme le créneau d'une passe ; au-delà elle ne part pas (`nostart`,
    « heure dépassée »), va dans « À toi », et se relance par « Relancer ». Pendant un redémarrage prévu elle
    attend ; la règle des six heures s'applique quand il est levé.
55. **Jamais deux lancements : l'état sur disque fait foi.** `pending` est retiré de `task.json` AVANT le lancement,
    et rien n'est lancé si cette écriture échoue (le tour de boucle suivant réessaie). Un serveur arrêté entre
    l'écriture et le lancement retrouve une tâche partie sans process : il la dit `interrupted` (« À toi »), il ne
    la relance pas. On préfère une tâche à relancer à la main à une tâche jouée deux fois (un ticket créé deux fois).
56. **Annuler est un état, pas une suppression** : `cancelled`, lisible dans « Terminées », jamais « À toi », sans
    avis, avec « Relancer ». Pas de confirmation : rien n'a tourné. Deux routes, `cancel` et `launch`, plutôt que
    `stop` étendu : « lancer maintenant » lance un process et se refuse pendant un redémarrage prévu, « annuler »
    non. Les deux sont permises à distance et relayées ; une tâche programmée chez un autre poste y est créée par
    le relais, et c'est lui qui la lance.
57. **Un poste d'une version d'avant ne propose ni l'un ni l'autre.** Il ignorerait `at` et lancerait tout de suite
    une tâche qu'on voulait différer : la page ne montre la case et « Quand » que pour un poste dont la liste dit
    `later`.
58. **Programmer est refusé pendant un redémarrage prévu**, comme lancer : c'est la même route. Une tâche déjà
    programmée, elle, attend (décision 54).
59. **Le brouillon garde la case, pas l'heure** : une heure enregistrée serait souvent passée à la réouverture.
60. **« Me prévenir à la fin » ne change pas** : l'avis part à la fin réelle. Une tâche programmée qui ne peut pas
    partir prévient, comme tout lancement impossible.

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
- Lot 5 (codé) : sous la consigne, « ☐ Une tâche par ligne » (le compte suit la saisie, le bouton dit « Lancer
  5 tâches ») ; avant « Me prévenir », « Quand ( Maintenant ) ( Plus tard ) » et, pour plus tard, un champ date et
  heure (le bouton dit « Programmer »).

### L'écran « Sans terminal »

```
 Sans terminal      2 en cours · 1 à toi · 14 finies aujourd'hui · 0,84 $       [ ＋ Nouvelle tâche ]
 Origine ( Toutes ) ( À la demande ) ( Automatisations ) ( Lanceur )    Poste ( Tous ▾ )

 À TOI
  ❓ 🎫 Créer un ticket   « Le rapprochement bancaire… »   bute : deux tickets voisins   [ Reprendre ] [ Vu ]
 EN COURS
  ⏳ 📋 Revue             pull request 412 · lit les tests · 4 min                        [ Arrêter ]
  ⏳ 🩺 Veille des coûts  automatisation · passe de 08:30 · 2 min                         [ Arrêter ]
 PROGRAMMÉES
  🕗 🔎 Libre             « Quelles routes ne sont pas… »   à 22:00                       [ Annuler ]
 TERMINÉES
  ✓ 🎫 Créer un ticket    « L'export des factures… »   → HD-111111   40 s · 0,06 $        [ Relancer ]
  ✓ 🤖 Lanceur            HD-222222 · diagnostic · 12 min
  ✗ 📋 Revue              délai dépassé (30 min)                                          [ Relancer ] [ Vu ]
```

- **Quatre sections, dans cet ordre** : « À toi » (bute, ou en échec et pas encore vue), « En cours »,
  « Programmées » (la prochaine à partir d'abord ; toutes, quelle que soit la fenêtre), « Terminées » (48 heures ; le
  reste par « Voir plus » ; une tâche annulée s'y lit).
- **Une ligne, la même forme pour les trois origines** : état, type ou origine, début de la consigne, ce qu'elle
  fait maintenant ou son résumé, liens rendus, durée, coût, gestes.
- **Le détail d'une tâche à la demande** s'ouvre à droite, comme celui d'une session : consigne entière, type et ce
  qu'il peut, poste, conversation en direct (la lecture qui sert déjà aux sessions sans terminal), compte rendu,
  fichiers laissés, liens. Gestes : Arrêter, Relancer (même consigne, même type), Reprendre dans un terminal, ✓ Vu ;
  Répondre, au lot 4.
- **Une tâche qui bute sur une question** (lot 4) l'affiche en entier sous sa ligne, dans « À toi », avec un champ et
  « Répondre » (Ctrl+Entrée) ; de même dans son détail, qui liste aussi les questions et réponses déjà échangées.
  Après l'envoi, la ligne passe « En cours ». Sans réponse possible (poste muet, serveur qui ne lance pas, type
  retiré, dix réponses déjà données, lecture seule) : pas de champ, la raison est dite.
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
Quatre pull requests ; le lot est fini quand la dernière est livrée.

- **1a, l'extraction.** Le lancement détaché, la vie et l'arrêt d'un pid, la lecture de la sortie sortent de
  `automation-run.ts` dans un fichier commun (décision 29). Aucun changement de comportement :
  `automation-run.test.ts` reste vert sans être touché.
- **1b, le serveur.** Module `headless` (`modules.ts`, schéma, exemple, README, `PROTECTED`, `restartKeys`) :
  types déclarés et leur contrôle (décision 24), type intégré (décision 23). `Tasks` (`headless.ts`) : lancer,
  lister, arrêter (décision 27), reprendre après redémarrage (décision 28), états (décision 33), fin lue par schéma
  (décisions 30 et 31), garder 30 jours, journal de provenance (décision 25). Routes `new`, liste, `file`, `stop`,
  `seen`, `resume`, dans les ensembles de `http.ts` et `security.test.ts`. Les essais de la CLI se font ici
  (`--session-id` avec `-p`, `--restricted`, `--json-schema`) : ce qu'ils disent corrige ce document.
- **1c, la page.** Formulaire : le mode, le type, « Ce type peut », brouillon (décision 38). Écran « Sans
  terminal » avec les tâches à la demande : sections, détail, ticket créé en lien, reprise dans un terminal
  (décision 32), cellule de signaux (décision 36), notification (décision 19), textes (décision 37).
- **1d, les autres postes.** Décision 35 ; le poste dans le formulaire et dans le filtre de l'écran ; un pair d'une
  version plus ancienne répond 404 et l'écran le dit.
- **Tests** : fonctions pures (prompt, lecture de la fin, contrôle d'un type, tri des sections, outils tirés des
  `args`), cycle d'une tâche avec un lancement injecté, deux tâches dans la même seconde, type retiré pendant une
  tâche, reprise après redémarrage, arrêt d'un pid réattribué à un autre `claude`, `security.test.ts`,
  `page-syntax.test.ts` pour le remplaçant.
- **Mesure** : dans le journal du serveur, par tâche, le type, la provenance, la durée, le coût, l'issue, et le plus
  grand nombre de tâches en même temps.
- **Recette** : depuis le formulaire, une phrase et le type « créer un ticket » ; la ligne passe de « En cours » à
  « Terminées » avec le numéro en lien, sans onglet ouvert. Une question « libre, lecture seule » rend sa réponse, et
  ne peut ni écrire ni lire hors de son dossier. Une tâche arrêtée le dit, et rien d'autre n'est arrêté. Un
  redémarrage du serveur en cours de tâche ne la perd pas. La même chose lancée vers un autre poste.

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
- Codé le 22/12/2026 : décisions 39 à 44 et essai du lot 4. `POST /api/headless/answer { id, text }` : 404 tâche
  inconnue, 409 avec la raison, relayée vers un autre poste (`PEER_DEEP`), refusée pendant un redémarrage prévu.
- **Recette** : au téléphone, répondre à « lequel de ces deux tickets ? » ; la tâche reprend et finit.

### Lot 5 — plusieurs à la fois, et plus tard

- « Une tâche par ligne » dans le formulaire (cas 8). « Quand » : une heure ; la tâche attend dans « Programmées »,
  la boucle du serveur principal la lance, rattrapée six heures après un poste éteint, comme une passe (cas 10).
- Codé le 22/12/2026 : décisions 50 à 60. `POST /api/headless/new` accepte `texts` (vingt au plus) et `at` ;
  `POST /api/headless/cancel { id }` et `/api/headless/launch { id }` pour une tâche programmée. « Quand le quota
  se libère » n'est pas codé (question ouverte, ci-dessous).
- **Recette** : cinq lignes donnent cinq tâches ; une tâche programmée part à l'heure, une autre s'annule.

### Lot 6 — les tâches qui écrivent dans un dépôt (abandonné le 22/12/2026)

- Cas 6. Une telle tâche travaille dans un worktree à elle, jamais dans le dossier principal, et rend une pull
  request. Dépend de la première question ouverte, que la révision du 22/12/2026 a changée : le type « Comme une
  session » peut déjà écrire dans un dépôt.
- **Abandonné** (décision de l'utilisateur, 22/12/2026) : aucun type dédié. Une tâche « Comme une session » suit les
  consignes du dépôt où elle travaille, comme une session ; un poste qui veut l'imposer déclare son propre type avec
  son cadre.

## 6. Risques, et ce qu'on ne fera pas

- **Le quota, sans limite de tâches en même temps** (décision 6). Dix tâches lancées d'un coup consomment en même
  temps que les sessions interactives. Parade : l'écran compte ce qui tourne et ce que cela coûte, la mesure du
  lot 1 garde le pic ; une limite reste un réglage à ajouter si le pic gêne.
- **Un type déclaré trop large.** Un type qui permet d'écrire le permet sans témoin (accepté pour « Comme une
  session », révision du 22/12/2026). Parade : réglage protégé, la
  ligne « Ce type peut » sous les yeux à chaque lancement, et le README qui dit de ne donner à un type que ce qu'il
  lui faut.
- **Deux tickets pour un sujet.** Une tâche relancée après un échec tardif peut créer une seconde fois. Parade : le
  cadre du type fait chercher un ticket voisin avant de créer, et « Relancer » prévient quand la tentative
  précédente a rendu un lien.
- **Un classement faux, créé sans relecture** (décision 5). Parade : le compte rendu dit le classement choisi ; il
  se corrige sur le ticket.
- **Une tâche qui bute sans que personne le voie.** Parade : section « À toi », notification, cellule des signaux.
- **Un serveur MCP déconnecté, un compte déconnecté, un quota épuisé** font échouer la tâche. Parade : la ligne le
  dit (décision 33) et la sortie d'erreur est gardée dans son dossier ; la cellule des serveurs MCP ne regarde pas
  les sessions sans terminal.
- **Une consigne cachée dans ce que la tâche lit** (ticket, pull request, page). Parade : décision 26.
- **Les consignes globales du poste** (fichier d'instructions de l'utilisateur) s'appliquent à un type qui charge
  les réglages utilisateur. Parade : un type dit quelles sources il charge (décision 24).
- **Arrêter le mauvais process** après une réattribution de pid. Parade : la vérification du nom avant de tuer.

Ce qu'on ne fera pas : un mode libre qui écrit ; s'attacher au terminal d'une tâche en cours (on la reprend une fois
finie) ; planifier une tâche récurrente (c'est une automatisation) ; remplacer ou piloter l'orchestrateur ; faire
attendre à une tâche la réponse d'une personne ; proposer d'office le mode sans terminal à la place de l'utilisateur.

## 7. Questions ouvertes

| Question | Qui répond | Ce que la réponse change |
|---|---|---|
| ~~Une tâche qui écrit dans un dépôt doit-elle travailler dans un worktree à elle et rendre une pull request ?~~ **Fermée le 22/12/2026 : pas de type dédié, le lot 6 est abandonné.** Depuis la révision du 22/12/2026, ses droits sont ceux d'une session (pousser, ouvrir une pull request, merger : ce que les consignes du dépôt et le mode de permission laissent faire) ; la question n'est plus « qu'a-t-elle le droit de faire » mais « que lui impose le type ». | l'utilisateur | aucun changement : « Comme une session » le fait déjà |
| ~~« Quand le quota se libère » doit-il être une condition de lancement, en plus d'une heure ?~~ **Fermée le 22/12/2026 : laissée de côté.** Seule condition de lancement différé : une heure. | l'utilisateur | aucun changement ; à rouvrir si le besoin revient |
| Le pic de tâches en même temps gêne-t-il ? | la mesure du lot 1, après deux semaines | un réglage de limite, avec file d'attente visible |
| Le formulaire doit-il suggérer le mode sans terminal quand le petit modèle juge la consigne assez simple ? | l'utilisateur, après deux semaines du lot 1 | une réponse de plus de `task-class.ts`, appliquée comme une suggestion |
| ~~`--resume` avec `-p` demande-t-il de repasser les droits du type ?~~ **Fermée le 22/12/2026 : oui.** Les droits d'une session reprise sont ceux des options de la commande qui la reprend ; la reprise repasse les options du type, calculées au moment de la réponse (`Tasks.argsOf` : pour « Comme une session », celles d'une session ouverte depuis la page) (essai du lot 4, décision 40). | l'essai du lot 4 | forme du lot 4 |
| Une session peut-elle confier une tâche sans terminal et en recevoir le compte rendu (commande `sd`) ? | l'utilisateur, après le lot 1 | décision 25 : aujourd'hui non |
