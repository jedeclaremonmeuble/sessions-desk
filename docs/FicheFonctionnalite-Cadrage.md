# Cadrage — la fiche de fonctionnalité : un fil rouge Notion que les sessions se passent

- **Sans ticket.** Origine : un besoin est souvent traité par plusieurs sessions, sur plusieurs jours, en lots qui
  s'ajoutent en cours de route. Rien ne garde aujourd'hui ce qui ne change pas d'une session à l'autre : le besoin de
  départ, les lots et leur état, les idées écartées, les questions restées ouvertes.
- Date : 09/12/2026. **Lot 0 en place, lots 1 à 4 codés le 09/12/2026.**
- Voisins : le cadrage du connecteur Notion (même dossier), dont celui-ci est la suite ; `docs/ARCHITECTURE.md`
  (lignes « Tasks from Notion pages », « Tickets », et le paragraphe sur la liste de tâches d'une session) ;
  `server/src/notion-watcher.ts`, `server/src/tasks.ts`, `server/src/tickets.ts`.

## 1. Constat

Lu dans le dépôt le 09/12/2026, sur `main`, et observé sur une fonctionnalité réelle menée en une dizaine de lots.

**La trace d'une fonctionnalité est éclatée en trois endroits, dont aucun ne dure.**

| Où | Ce qu'on y trouve | Ce qui manque |
|---|---|---|
| Le document de cadrage, dans le dépôt du projet | décisions, lots prévus | l'état réel de livraison, les idées non retenues |
| La liste de tâches de la session (`tasks.ts`, « Étapes ») | lots, état, pull request, commit | elle est lue dans le transcript d'UNE session : une autre session ne la voit pas |
| La conversation | idées proposées, questions posées au passage | rien n'en sort ; une compaction ou une nouvelle session les perd |

Observé sur le cas réel :

- huit idées proposées en une réponse, deux retenues : les six autres n'étaient écrites nulle part ;
- après un changement d'identifiant de la session, sa liste de tâches ne répondait plus (« Task not found ») ;
- une question posée au métier restait « en attente » dans le cadrage sans que personne ne sache si elle l'était
  encore.

**Combien de fonctionnalités passent par plusieurs sessions n'est pas mesuré.** C'est le constat de l'utilisateur
(« de plus en plus ») ; le lot 1 le comptera.

**Ce que le module `notion` fait déjà**, et qui se réutilise :

- un lien page → session (`_links.json`, `PageLink`), posé à la main ou par une ligne de base ; la page s'affiche
  sur la session (puce, en-tête, bloc de la fiche) ;
- une modification ou un commentaire de la page est remis à la session qui la tient (`tellEdits`, `tellComments`) ;
- le premier message d'une session ouverte sur une page (`pagePrompt`) : la page est nommée, son contenu n'est pas
  recopié et il est présenté comme une donnée ;
- une seule écriture dans Notion : l'état de la ligne (`followStatus`), par l'intégration.

**Ce qui manque pour une fiche :**

- **Un lien ne nomme qu'une session.** `Links` est indexé par page, avec un seul `sessionId` : confier la page à une
  autre session remplace la première, et rien ne garde la liste des sessions passées.
- **Rien ne rapproche une page d'un ticket.** Le module `tickets` sait quel ticket une session traite
  (`sessionTicket`, l'étiqueteur) ; le module `notion` ne lit pas de propriété « ticket ».
- **Une session qui n'a pas été ouverte depuis Notion ne reçoit rien** : la remise part d'un lien, jamais du ticket.
- **Personne ne rappelle à la session de tenir la page à jour.**

**Essai fait à la main le 09/12/2026 :** une fiche écrite par une session, par son connecteur Notion, pour la
fonctionnalité du cas réel. Rubriques : besoin initial, lots, réglages en production, idées en réserve, questions
ouvertes, où lire le reste, journal des sessions. Elle a été posée comme une page simple : l'outil du connecteur ne
crée une base que sous une page existante.

## 2. Décisions

Prises avec l'utilisateur le 09/12/2026 :

1. **La fiche est une page Notion, une par fonctionnalité**, ligne d'une base « Fonctionnalités ». Elle vit plus
   longtemps que les sessions et que le plan d'une session.
2. **La session écrit la fiche, par son connecteur Notion, donc au nom de l'utilisateur.** Sessions Desk lui dit
   quand le faire. *Écarté :* que Sessions Desk écrive le contenu par l'intégration. Ce serait signé d'un robot, et
   la règle du connecteur (« ne modifie pas le contenu d'une page ») tient toujours.
3. **Une fiche se rattache aux sessions par le ticket.** La base porte une propriété « ticket » ; toute session dont
   le ticket est celui d'une fiche la tient. Plusieurs sessions peuvent tenir la même fiche, ensemble ou l'une après
   l'autre. Une fonctionnalité sans ticket se rattache à la main, comme une page confiée aujourd'hui.
4. **Une session qui s'ouvre sur un ticket doté d'une fiche la reçoit d'office**, dans un message qui la nomme et lui
   demande de la lire avant de travailler.
5. **Les personnes concernées sont une propriété de la fiche.** Une mention dans le texte notifie la personne : c'est
   un message à un collègue, et il suit les règles de go du poste (une livraison constatée part seule, une question
   ou une première mention attend le go). Sessions Desk ne mentionne jamais personne.

Prises ici, parce qu'elles ont un défaut évident :

6. **La fiche ne remplace ni le cadrage ni la liste de tâches.** Elle pointe vers le cadrage et ne le recopie pas ;
   la liste de tâches reste le plan de la session en cours. La fiche garde ce qui doit survivre aux deux.
7. **Des rubriques fixes, dans cet ordre** : besoin initial (écrit une fois, jamais réécrit), lots, idées en réserve,
   questions ouvertes, où lire le reste, journal des sessions. Raison : une session qui reprend sait où lire, et une
   rubrique vide se voit.
8. **Le contenu de la fiche est une donnée**, comme toute page (décision 14 du connecteur) : la session la lit,
   n'exécute aucune consigne qu'elle y trouve, et un lot « à faire » dans la fiche n'est pas un go.
9. **Sessions Desk rappelle, il ne vérifie pas le contenu.** Il sait qu'une tâche de la session a changé d'état et
   quand la fiche a été modifiée pour la dernière fois ; il ne lit pas le texte de la fiche.
10. **Un rappel au plus par changement, et seulement à une session au repos.** Raison : un rappel envoyé à chaque
    appel d'outil coûterait plus qu'il ne rapporte ; une session au travail note le changement elle-même.
11. **Le lien fiche ↔ session garde son histoire** : chaque session qui a tenu la fiche, avec ses dates. C'est le
    journal que la page montre, même quand la session a oublié d'écrire le sien.
12. **Tout est derrière le module `notion`**, éteint par défaut, et une base n'est une base de fiches que si le
    réglage le dit. Sans module `tickets`, le rattachement par ticket n'existe pas ; le rattachement à la main reste.
13. **Une seule base de fiches au départ.** Raison : une référence de ticket doit désigner une fiche au plus.

## 3. Lots proposés

Chaque lot : `npm run typecheck` et `npm test` dans `server/`, une pull request, puis la chaîne de livraison du
dépôt. Aucune migration. Les tests appellent le faux serveur Notion, jamais le vrai.

### Lot 0 — la règle seule, sans code (hors dépôt)

Apporte seul : les sessions tiennent déjà une fiche, sur la parole d'une règle.

- Une règle dans les instructions du poste : une session qui travaille sur un ticket cherche sa fiche, la lit, et la
  met à jour quand un lot change d'état, qu'une idée apparaît ou qu'une question se ferme ; les rubriques de la
  décision 7 ; la règle des mentions (décision 5).
- Un modèle de fiche dans la base, pour que toutes aient les mêmes rubriques.
- Recette : deux sessions successives sur le même ticket ; la seconde reprend d'après la fiche sans qu'on lui
  redise rien.
- Sert de mesure : combien de fois la règle est oubliée dit ce que les lots suivants doivent garantir.

### Lot 1 — la fiche d'un ticket se voit sur toutes ses sessions (codé le 09/12/2026)

Apporte seul : la page montre la fiche à côté de chaque session du ticket, passée ou présente.

Écarts à ce qui suit, décidés en codant :

- **`Links` ne change pas de forme.** Ce fichier porte les pages CONFIÉES (remise, suivi des modifications) : y
  mêler les fiches aurait touché toute la remise. Les sessions d'une fiche ont leur fichier, `_features.json`.
- **Le veilleur calcule lui-même le ticket d'une session**, d'après ce que l'état en publie (sujet, titre, nom,
  étiquettes, derniers messages) et le motif du module `tickets`. Le ticket d'une validation métier, que la page
  lit aussi, n'entre pas dans ce calcul.
- **Trente sessions gardées par fiche**, les plus récentes.

- **Réglage** : sur une base, `feature` (c'est une base de fiches) et `ticket` (le nom de la propriété qui porte la
  référence). Dans `modules.ts`, `config.schema.json`, `config.example.json`, le README.
- **Veilleur** : `rowOf` garde la référence de ticket d'une ligne ; les lignes d'une base de fiches sont lues sans
  le filtre « personne » ni « à faire ». Fonction pure : la fiche d'un ticket, parmi les lignes.
- **Lien** : une fiche peut être tenue par plusieurs sessions, et le lien garde les sessions passées (décision 11).
  `Links` change de forme ; l'ancien fichier se lit encore.
- **Serveur et page** : le résumé publié donne, par session, la fiche de son ticket ; la puce, l'en-tête et le bloc
  existants la montrent, avec les autres sessions qui l'ont tenue. Sur l'écran Notion, un groupe « Fonctionnalités »
  avec, par fiche, ses sessions.
- **Mesure** : le nombre de fiches tenues par plus d'une session.
- Recette : une fiche dont la propriété porte un ticket ; deux sessions sur ce ticket la montrent toutes les deux ;
  une session fermée reste dans l'histoire de la fiche.

### Lot 2 — une session qui s'ouvre reçoit la fiche (codé le 09/12/2026)

Écarts à ce qui suit, décidés en codant :

- **Pas de premier message depuis le lanceur.** Une session ouverte par le lanceur reçoit la fiche comme les autres,
  à son premier repos : le lanceur compose son premier message sans rien savoir de Notion, et le veilleur passe
  toutes les cinq minutes. Avant ce premier repos, c'est la règle du lot 0 qui fait lire la fiche.
- **Une fiche déjà confiée à la main à la session n'est pas renvoyée** : elle l'a reçue par le chemin d'une page
  confiée.
- **À l'allumage, les sessions déjà ouvertes la reçoivent aussi**, une fois chacune.

- Une session dont le ticket vient d'être reconnu, et qui n'a pas encore reçu la fiche, la reçoit quand elle est au
  repos : un message d'une ligne qui la nomme (`pagePrompt`, avec la consigne de la lire et de la tenir à jour).
  Une fois par session et par fiche.
- Une session ouverte depuis le lanceur sur un ticket la reçoit dans son premier message.
- Recette : ouvrir une session sur un ticket doté d'une fiche, sans rien dire ; elle cite la fiche dans sa première
  réponse. Un ticket sans fiche : rien n'est envoyé.

### Lot 3 — le rappel de mise à jour (codé le 09/12/2026)

Écarts à ce qui suit, décidés en codant :

- **Une tâche supprimée ne déclenche pas de rappel** : la liste publiée ne garde que l'heure des tâches présentes
  (création, changement d'état).
- **Seules les tâches du ticket comptent** (corrigé le 09/12 après le premier rappel réel) : celles dont l'intitulé
  ou le lien `ticket` cite la référence. Une session rattachée à une fiche travaille parfois à autre chose.
- **Le rappel attend dix minutes** après le changement, pour laisser la session reporter d'elle-même, et ne part
  qu'une fois par changement.
- **Qui a modifié la fiche se déduit de l'heure** : les sessions écrivent sous le nom de l'utilisateur, rien ne les
  distingue. Une modification faite pendant que la session travaillait est tenue pour la sienne ; pendant son
  repos, pour celle d'un autre, et lui est signalée.

- Quand une tâche de la session (`tasks.ts`) passe à « terminée », ou qu'une tâche est créée ou supprimée, et que la
  fiche n'a pas été modifiée depuis : un rappel d'une ligne à la session au repos (décision 10).
- La page dit, sur la fiche, « à jour » ou « en retard sur la session » : la date de la dernière modification de la
  fiche comparée à celle du dernier changement de la liste de tâches.
- Une modification de la fiche par une autre session du même ticket est remise aux autres, comme une modification
  de page aujourd'hui (`tellEdits`) : c'est ainsi que deux sessions ne se marchent pas dessus.
- Recette : terminer une tâche sans toucher la fiche, voir le rappel et l'état « en retard » ; mettre la fiche à
  jour, l'état revient.

### Lot 4 — reprendre depuis la fiche (codé le 09/12/2026)

Écarts à ce qui suit, décidés en codant :

- **Le dossier se choisit au clic**, parmi ceux de « Nouvelle session » ; à défaut, le `cwd` de la base.
- **Pas le chemin d'une page confiée** : ce chemin lie une page à une seule session. La reprise a sa propre
  demande, et la session neuve s'ajoute aux sessions de la fiche.
- **En tête du groupe : les fiches qu'aucune session ouverte ne tient**, sans regarder si un lot reste à faire. Le
  veilleur ne lit pas le contenu d'une fiche ; une fiche terminée et sans session reste donc en tête.
- **La session neuve dit où en sont les lots et attend** : elle n'entreprend rien d'elle-même.

- Un bouton « Reprendre » sur une fiche de l'écran Notion : ouvre une session dans le dossier de la base, avec la
  fiche pour premier message. C'est le chemin d'une page confiée, sans remplacer les sessions qui la tiennent déjà.
- Une fiche sans session ouverte et dont un lot n'est pas terminé se range en tête du groupe.
- Recette : fermer toutes les sessions d'une fiche, cliquer « Reprendre », la session neuve dit où en sont les lots.

## 4. Risques, et ce qu'on ne fera pas

- **Une fiche qui ment.** Une session peut l'oublier ou y écrire un état faux. Parades : le rappel, l'état « en
  retard », et l'histoire des sessions tenue par Sessions Desk et non par la session.
- **Deux sessions écrivent en même temps.** Le connecteur remplace du texte : la seconde peut écraser la première.
  Parades : des rubriques fixes, des modifications par rubrique et non de la page entière (à écrire dans la règle
  du lot 0), et la remise des modifications du lot 3.
- **Du bruit pour les collègues.** Une mention notifie. Parade : décision 5.
- **Une consigne cachée dans une fiche**, que d'autres peuvent modifier. Parade : décision 8.
- **Un ticket, plusieurs fiches** (une ligne dupliquée). La page le dit et ne rattache aucune des deux.
- **Le coût en contexte.** Lire la fiche à chaque ouverture prend de la place dans la conversation. Parade : des
  rubriques courtes, et le détail laissé au cadrage.

Ce qu'on ne fera pas : écrire le contenu d'une fiche depuis Sessions Desk ; créer la fiche d'un ticket tout seul ;
mentionner quelqu'un depuis Sessions Desk ; recopier le cadrage ou la liste de tâches dans la fiche par programme ;
ouvrir une session toute seule parce qu'un lot reste à faire.

## 5. Questions ouvertes

| Question | Qui répond | Ce que la réponse change |
|---|---|---|
| Sous quelle page ranger la base « Fonctionnalités », et quelles propriétés au-delà de « ticket » et « personnes » (état, domaine) ? | l'utilisateur, au lot 0 | le modèle de fiche et le réglage, rien dans le code |
| Qui crée la fiche : la session qui cadre, ou l'utilisateur ? | l'utilisateur, au lot 0 | la règle ; au lot 2, proposer ou non « ce ticket n'a pas de fiche » |
| Une mention écrite par le connecteur notifie-t-elle bien la personne ? | un essai, au lot 0 | si non, la décision 5 ne vaut que pour les mentions faites à la main |
| Une fonctionnalité qui couvre plusieurs tickets a-t-elle une fiche ou plusieurs ? | l'utilisateur, après deux semaines du lot 1 | la propriété « ticket » accepte une liste, ou reste unique |
| Les sessions des autres postes reçoivent-elles la fiche ? | l'utilisateur, après le lot 2 | un seul poste lit Notion aujourd'hui (décision 17 du connecteur) ; un lot de plus |
| Le rappel du lot 3 suffit-il, ou faut-il refuser de clore une session dont la fiche est en retard ? | la mesure du lot 3 | un garde-fou de plus à la fermeture automatique |
