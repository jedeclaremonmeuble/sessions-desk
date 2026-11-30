# Cadrage — l'état des feature flags qu'une session ou une demande concerne

- **Sans ticket.** Origine : une session qui ajoute ou touche un feature flag livre un code dont l'effet dépend d'un
  interrupteur tenu ailleurs (Unleash, ou un autre outil). La page montre la branche, la pull request, l'environnement
  de test et le déploiement d'une session, mais rien de cet interrupteur : pour savoir si le flag existe, s'il est
  allumé en test, s'il l'est en production, il faut ouvrir l'outil de flags et y chercher le nom.
- Date : 30/11/2026. **Le lot 1 est fait** (`server/src/flags.ts`, `page/app.js` section « Feature flags de la
  session », `server/test/flags.test.ts`, `server/test/flags-page.test.ts`).
- Voisins : `docs/ARCHITECTURE.md` (lignes « Test environments », « Sessions under AI-DLC », « Tickets », section
  « Where a launcher request's state comes from »), `server/src/environments.ts`, `server/src/aidlc.ts`,
  `server/src/tickets.ts`, `server/src/launcher-view.ts`, `page/app.js` (`envBlock`), `page/launcher.js`.

## 1. Constat

Lu dans le dépôt le 30/11/2026, sur `main`.

- **Aucun module ne lit un outil de flags.** Le mot n'apparaît qu'une fois dans la page : le lanceur peut conclure un
  diagnostic par « pas de correctif de code, geste à faire à la main (feature flag) » (`fixKinds`, `page/launcher.js`).
  Le flag en question n'est pas nommé, et son état n'est pas montré.
- **Le serveur n'a aucune dépendance et ne connaît aucun outil d'équipe.** Tout ce qui est propre à un poste passe par
  une commande déclarée dans la configuration, lancée sans shell, qui imprime du JSON : `environments` (une passe pour
  tout le poste), `aidlc` avec `command` (la liste des sessions sur son entrée), `tickets.lookup`, `workflows.command`.
- **Ce qui rattache un flag à une session n'est pas lisible par le serveur.** Savoir quels flags une branche crée ou
  touche demande de connaître la façon dont le dépôt les déclare (un fichier de constantes, une convention de nom) :
  c'est propre à chaque dépôt.
- **L'outil de flags n'est pas toujours joignable du poste.** Sur le poste d'origine, son adresse publique est derrière
  une connexion d'entreprise : un jeton seul n'y suffit pas. Le serveur ne doit donc pas l'appeler lui-même.

## 2. Décisions

Prises par le propriétaire du dépôt le 30/11/2026 (D1 à D3), les suivantes par défaut évident.

- **D1 — Trois endroits montrent la même chose** : la fiche d'une session, le détail d'une demande du lanceur, et
  l'outil de tickets lui-même (hors de ce dépôt). Une seule lecture de l'état les alimente.
- **D2 — Le serveur ne parle pas à l'outil de flags.** Un module `flags`, éteint par défaut, lance une commande du
  poste. C'est elle qui sait où lire l'état (ici : une route en lecture seule de l'application, qui rend chaque
  environnement) et comment reconnaître les flags d'une branche.
- **D3 — « Concerné » a plusieurs origines, toujours affichées.** La commande dit pourquoi un flag est rattaché :
  `created` (la branche le déclare), `touched` (le diff le lit ou le modifie), `plan` (la pull request l'annonce),
  `ticket` (le ticket le porte). La détection dans un diff peut se tromper ; l'origine permet d'en juger.
- **D4 — Lecture seule.** Aucune route ne crée, n'allume ni n'éteint un flag. Ces gestes restent là où ils sont
  validés aujourd'hui.
- **D5 — L'état est porté par la session elle-même** (`flags` sur une session de l'état, comme `aidlc`) : les sessions
  d'un autre poste apportent le leur, sans ligne à ajouter au relevé des pairs. Rien n'est gardé par identifiant de
  session : une passation n'a rien à suivre.
- **D6 — Une passe détachée**, toutes les `everyMinutes` (5 par défaut), une seule exécution pour toutes les sessions,
  jamais attendue par la boucle d'état, pas lancée avec `--no-background`. Une passe qui échoue garde le dernier
  relevé, qui vieillit et porte `error`.
- **D7 — Trois cas sont signalés, le reste est informatif** : un flag que le code lit mais que l'outil ne connaît pas
  (`missing`) ; un flag créé par la branche, éteint en production alors que la pull request est mergée ; un flag
  allumé dans un environnement et éteint dans l'autre. Les deux derniers sont une étiquette orange, le premier rouge.

## 3. Le contrat de la commande

```jsonc
// modules.flags : { "command": ["python", "C:\\outils\\flags.py"], "everyMinutes": 5 }

// Entrée standard
{ "sessions": [ { "id": "…", "cwd": "…", "workDir": "…", "branch": "feat/x", "pr": 42, "prState": "open", "ticket": "111111" } ],
  "tickets": ["111111", "222222"] }          // les demandes du lanceur que la page liste

// Sortie standard
{ "flags": [ { "name": "mon-flag", "url": "https://flags.example.com/…", "missing": false,
      "envs": [ { "name": "dev",  "state": "on" },
                { "name": "prod", "state": "partial", "detail": "10 %", "restrictions": ["userId parmi a, b"] } ] } ],
  "sessions": [ { "id": "…", "flags": [ { "name": "mon-flag", "why": ["created", "plan"] } ] } ],
  "tickets":  [ { "id": "111111", "flags": [ { "name": "mon-flag", "why": ["ticket"] } ] } ] }
```

- `state` : `on`, `off`, `partial` ; autre chose est montré tel quel, en gris. `envs` garde l'ordre de la commande.
- Bornes : 200 flags, 6 environnements, 12 flags par session ou par ticket, 8 restrictions, textes coupés. `url` :
  `http(s)` seulement. Une entrée mal écrite est ignorée sans éteindre les autres.
- Aucun nom d'outil dans le contrat ni dans le code : un poste dont l'outil répond autrement écrit sa commande.

## 4. Lots proposés

Chaque lot : une pull request, serveur et page.

### Lot 1 — le module et la fiche d'une session

- Serveur : `server/src/flags.ts` (`parseFlags`, `readFlags` pure, `FlagsProbe`), réglage dans `modules.ts`,
  `config.schema.json`, `config.example.json`, README ; `modules.flags` dans `PROTECTED` (il lance un programme) ;
  relu à chaud. `flags` sur chaque session de l'état. Contrôle dans `doctor.ts` (le programme existe). Fichier ajouté
  à `core-scope.test.ts` : aucun nom d'outil de flags dans le cœur.
- Page : `page/flags.js` et `page/flags-off.js` (listés dans `page-modules.ts`). Bloc « Flags » dans la fiche, sous
  l'environnement de test : une ligne par flag, une pastille par environnement, l'origine, le lien. Étiquette sur la
  ligne de la session pour les cas de D7 (`flagTag`, `flagRows`, pures, testées).
- Recette : profil de démonstration avec une commande fictive — un flag créé et éteint partout, un flag en rampe avec
  restrictions, un flag `missing`, une commande qui échoue, une sortie illisible.
- Valeur seule : voir d'un coup d'œil, depuis la session, si le flag qu'elle livre existe et où il est allumé.

Retenu au lot 1 (30/11/2026) :

- **Le code de la page est dans `page/app.js`**, à côté du bloc de l'environnement de test, et non dans un script de
  module : il tient en six fonctions et le cœur les appelle depuis la ligne et la fiche, comme `aidlc`.
- **L'entrée ne porte pas encore `tickets`** : la liste des demandes du lanceur arrive avec le lot 2.
- **Deux cas signalés, pas trois** : le flag absent de l'outil (rouge) et le flag créé encore éteint dans le dernier
  environnement une fois la pull request mergée (orange). « Allumé dans un environnement, éteint dans l'autre » n'est
  pas signalé : c'est l'état normal d'une recette (question 2).
- **Le dernier environnement de la liste est pris pour la production** : la commande donne l'ordre, le serveur ne
  connaît aucun nom d'environnement.
- **Pas de profil de démonstration** : la recette se fait par les tests et, sur un poste, avec sa commande.

### Lot 2 — le détail d'une demande du lanceur

- Serveur : `tickets` de la sortie gardés par identifiant ; `/api/launcher` joint à chaque demande ses flags (rien si
  le module est éteint).
- Page : le même bloc dans le détail d'une demande ; quand le diagnostic conclut « geste à faire à la main (feature
  flag) », le bandeau nomme le flag et son état au lieu du seul mot.
- Dépend, côté lanceur, de ce qu'il nomme le flag de sa conclusion (hors de ce dépôt).

Retenu au lot 2 (30/11/2026) :

- Le lanceur publie `fixFlags` (des noms) à côté de `fixKinds` dans `stages.json` ; l'état vient de la commande, qui
  reçoit `tickets`. Sans relevé, le bandeau nomme le flag seul.
- **Demandes passées** : celles que la page a listées et qui ne sont ni closes ni en production, 30 au plus. Tant que
  personne n'a ouvert la page : aucune.
- Les flags voyagent dans la vue de la demande (`view.flags`), absents sans relevé.
- L'origine `diagnostic` a ses mots.

### Lot 3 — notifier un changement (à décider après usage)

- Un flag d'une session ouverte qui change d'état entre deux passes : une ligne des notifications (genre `flag`, que
  le module `events` connaît). Pas avant d'avoir vu si le bloc suffit.

## 5. Risques et ce qu'on ne fera pas

- **Relevé périmé** : cinq minutes de retard au plus, et l'âge du relevé est écrit dans le bloc. Un geste ne se
  décide jamais sur cet affichage.
- **Faux rattachements** : la détection dans un diff est celle de la commande ; la page montre l'origine et ne
  signale (D7) que ce qui vient de `created`, `plan` ou `ticket`, jamais de `touched` seul.
- **Commande lente** : 60 s au plus, détachée ; elle ne peut pas ralentir la page.
- On ne fera pas : écrire dans l'outil de flags, appeler son API depuis le serveur, garder un historique des états,
  lister tous les flags du poste dans une vue à part.

## 6. Questions ouvertes

Aucune ne bloque le lot 1.

1. **Faut-il montrer les flags d'une session fermée ?** La passe ne reçoit que les sessions ouvertes ; une session
   fermée dont la pull request vient d'être mergée est pourtant celle où « éteint en production » compte le plus.
2. **Le cas « allumé en test, éteint en production » doit-il vraiment être orange ?** C'est l'état normal d'un flag
   en cours de recette ; à ajuster après une semaine d'usage.
