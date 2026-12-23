# Cadrage — une page Notion créée par une session s'affiche seule dans ses liens

- **Sans ticket.** Origine : une session crée des pages Notion (cadrage, compte rendu, fiche de fonctionnalité) par
  son connecteur, et rien ne les rattache à elle sur Sessions Desk. Il faut les retrouver dans Notion, puis les lier
  à la main depuis l'écran 📄. Besoin de l'utilisateur : chaque page qu'une session crée apparaît dans les liens de
  cette session, sans geste à la main.
- Date : 21/12/2026. **Lots 1 et 2 codés le 23/12/2026** (`createdFromHook`, `takeCreated`, `holdCreated` dans `server/src/notion-watcher.ts`), ainsi que le correctif du risque « une session lancée par une autre » (même jour).
- Voisins : le cadrage du connecteur Notion et celui de la fiche de fonctionnalité (même dossier), dont celui-ci est
  la suite ; `docs/ARCHITECTURE.md`, ligne « Tasks from Notion pages » ; `server/src/notion-watcher.ts`.

## 1. Constat

Lu dans le dépôt le 21/12/2026, sur `origin/main` (5184da4), et mesuré sur un poste.

**Deux chemins rattachent aujourd'hui une page à une session, et aucun ne part de la création :**

| Chemin | Comment | Ce qui manque |
|---|---|---|
| Page confiée (`_links.json`, `PageLink`) | à la main depuis l'écran 📄 (`/api/notion-link`, `attach`), ou par une ligne de base à faire | rien ne la pose quand la session crée la page |
| Fiche de fonctionnalité (`_features.json`, `holdStep`) | par le ticket : `sessionTicketId` lit le ticket de la session (sujet, titre, nom, étiquettes, puis messages : le premier trouvé) et `featureFor` cherche la fiche dont la propriété le cite | une session qui crée la fiche d'un AUTRE ticket que le sien ne la tient pas |

**Cas réel du 21/12/2026.** Une session titrée sur un ticket A a cadré un ticket B ouvert depuis A, et a créé la
fiche de B. La fiche ne lui a pas été rattachée : `sessionTicketId` rendait A (le titre passe avant les messages) et
la propriété « Ticket » de la fiche ne citait que B. Il a fallu écrire A et B dans la propriété pour que la passe
suivante la rattache.

**Le hook existe déjà, pour un autre outil.** `HOOK_MATCHER` (`mcp__.*notion-create-comment`) déclenche la commande
`record` du veilleur après chaque commentaire posé par une session : elle note une attente si le commentaire pose une
question (`waitFromHook`). Le hook est posé par `install-hook`, que `Deploy.ps1` relance à chaque déploiement :
changer le motif suffit pour qu'il change sur tous les postes. `withHook` remplace l'entrée qui nomme
`notion-watcher` ; une seule entrée par événement.

**Ce que le hook recevrait.** Lu dans les transcripts du poste : l'appel `notion-create-pages` donne `parent`
(`teamspace_id`, `data_source_id`, ou rien) et `pages[]` ; sa réponse rend, pour chaque page créée, `id`, `url` et le
titre. Les 19 réponses lues portaient toutes `pages` (aucune création différée). Le hook a donc l'id, l'adresse et
le titre sans appeler Notion.

**Volumes, du 24/11 au 21/12/2026, sur un poste** (tous les transcripts du poste ; biais : un seul poste, et les
transcripts effacés depuis ne comptent pas) :

| | Appels | Pages | Sessions |
|---|---|---|---|
| `notion-create-pages` | 19 | 26 | 14 |
| `notion-update-page` | 120 | — | 16 |

Parents des créations : 8 à la racine d'un espace d'équipe, 5 dans une base, 6 autres ou non précisés. Moins d'une
page par jour : le rattachement coûte peu ; le suivi des modifications ensuite non plus.

**L'intégration ne voit pas toutes ces pages.** Le veilleur lit Notion avec le jeton d'une intégration, qui ne voit
que ce qui lui est partagé. Une page créée par le connecteur de la session, au nom de l'utilisateur, à la racine d'un
espace d'équipe, ne lui est pas forcément partagée. La correction #921 traite déjà ce cas pour une attente
(`isUnreadable`, `waitLostPrompt`). Combien des 26 pages l'intégration voit n'est **pas mesuré** : le lot 1 le
comptera.

**Ce qui suit déjà une session.** Une passation (`#handoffFollow`, étape Notion) et une copie de session
(`#copyFollow`) déplacent ses liens par `moveLinks`. Les sessions d'une fiche, elles, se recalculent par le ticket à
chaque passe : rien ne les déplace.

## 2. Décisions

Prises avec l'utilisateur le 21/12/2026 :

1. **Seules les pages créées comptent.** Le hook suit `notion-create-pages`, pas `notion-update-page`. Raison : une
   page créée est celle de la session ; une page modifiée est souvent une page de passage (la fiche qu'elle tient à
   jour, la page d'un collègue), et les 120 modifications du mois en feraient du bruit.
2. **Une page créée devient une page confiée, déjà remise.** Le lien est posé avec `deliveredAt` et `editSeen` à
   l'heure de la création : rien n'est envoyé à la session pour la page elle-même. Ensuite, une modification faite
   pendant son repos et les commentaires d'autres personnes lui sont remis, comme pour une page confiée à la main
   (`editStep`, `tellComments`). Une modification faite pendant qu'elle travaille est tenue pour la sienne, comme
   aujourd'hui.
3. **Une fiche de fonctionnalité créée par une session est tenue par elle, quel que soit le ticket.** La session
   s'ajoute aux sessions de la fiche (`_features.json`), marquée comme ayant reçu la fiche (`toldAt` à la création :
   on ne lui remet pas une fiche qu'elle vient d'écrire). Les sessions du ticket de la fiche la tiennent aussi, par
   la règle actuelle. Plus besoin d'écrire deux tickets dans la propriété. Une fiche n'est pas posée en plus comme
   page confiée : elle a déjà son propre chemin.

Prises ici, parce qu'elles ont un défaut évident :

4. **Le hook n'écrit pas `_links.json`.** La passe lit ce fichier, le modifie et le récrit entier : une écriture du
   hook pendant une passe serait perdue. Le hook dépose la création dans une boîte à part, un fichier par session
   (`_created/<session>.json`), et la passe, sous son verrou, la verse dans `_links.json` ou `_features.json`, puis
   l'efface.
5. **La page s'affiche dans les secondes qui suivent.** Après le dépôt, le hook lance une passe détachée, comme le
   fait déjà un rattachement à la main depuis la page. Si une passe tourne déjà, la suivante (cinq minutes au plus)
   la prend.
6. **Fiche ou page simple : c'est la passe qui tranche, pas le hook.** Une page créée dont l'id figure parmi les
   fiches lues (`file.features`) va aux sessions de la fiche ; sinon, c'est un lien. Raison : le parent donné par
   l'appel est l'id de la source de données, et le réglage de la base ne le connaît pas forcément ; la liste des
   fiches, elle, est sûre. Une fiche créée après la lecture de sa base est classée à la passe suivante.
7. **Une page que l'intégration ne voit pas reste affichée, avec ce que le hook en sait.** Titre et adresse viennent
   de la réponse de l'outil. Après une première lecture refusée (`isUnreadable`), le lien est marqué `unreadable` :
   le veilleur ne la relit plus à chaque passe. La page dit, sur la session, que ses modifications et ses
   commentaires ne lui arriveront pas tant qu'elle n'est pas partagée avec l'intégration. Raison : sans cela, chaque
   page à la racine d'un espace ajouterait une erreur à chaque passe.
8. **Le lien suit la session.** Passation et copie : `moveLinks` déplace déjà les liens, la page créée suit sans
   code. La place de la créatrice parmi les sessions d'une fiche (décision 3) suit aussi : `moveLinks` la reporte
   sur la session qui reprend, qui ne reçoit pas la fiche une seconde fois.
9. **Une page créée puis détachée à la main ne revient pas.** Le hook ne joue qu'à la création ; détacher reste le
   bouton de l'écran 📄.
10. **Rien de plus n'est gardé qu'aujourd'hui.** Id, titre, adresse, heure : ce qu'un rattachement à la main garde
    déjà, jamais le contenu. Une page privée ou qui porte des données personnelles de clients se rattache comme les
    autres. Son titre est déjà visible sur le poste et chez ses pairs (`peerHost`) quand on la confie à la main.
    L'outil est personnel, la page reste dans Notion, et la règle « pas de données de clients dans une page de
    General » reste celle des sessions.
11. **Un automate (`claude -p`) ne rattache rien**, comme pour les attentes (`CLAUDE_CODE_ENTRYPOINT`). Un module
    `notion` éteint non plus.
12. **Le lien garde qu'il vient d'une création** (`created: true`). La puce de la page peut le dire, et la mesure du
    lot 1 le compte.

## 3. Lots proposés

Chaque lot : `npm run typecheck` et `npm test` dans `server/`, une pull request, puis la chaîne de livraison du
dépôt. Aucune migration, aucun nouveau réglage : tout est derrière le module `notion`, déjà éteint par défaut. Les
tests appellent le faux serveur Notion, jamais le vrai.

### Lot 1 — une page créée s'affiche dans les liens de la session

Apporte seul : le besoin de départ, pour toute page qui n'est pas une fiche.

Écarts à ce qui suit, décidés en codant :

- **Une page illisible est relue une fois par jour**, pas jamais (décision 7) : elle a pu être partagée avec
  l'intégration depuis. Une base qui la rend la dit lisible aussitôt.
- **La première lecture de la page fixe ce que la session en connaît** (`firstRead`) : la session écrit souvent dans
  la page après l'avoir créée, et une passe qui la trouverait au repos lui signalerait sinon ses propres écritures.
  Une modification faite par un autre avant cette première lecture (cinq minutes au plus) n'est donc pas signalée.
- **Une page créée dans une base attend que les bases de fiches aient été relues** (un jour au plus) avant d'être
  rangée : sinon une fiche toute neuve deviendrait une page confiée. Une fiche reconnue est laissée à son ticket
  jusqu'au lot 2.

- **Hook** : `HOOK_MATCHER` devient `mcp__.*notion-create-(comment|pages)`. `record` aiguille selon l'outil :
  `waitFromHook` pour un commentaire (inchangé), `createdFromHook` (pure) pour une création. Celle-ci lit `session_id`,
  `tool_response` (`pages[].id`, `url`, titre) et ignore un appel en échec. `Deploy.ps1` relance déjà `install-hook` :
  le motif change seul sur chaque poste.
- **Boîte** : `_created/<session>.json`, écrite par le hook (décision 4), puis la passe détachée (décision 5).
- **Passe** : une étape `takeCreated`, avant `deliverLinks`, verse la boîte dans `_links.json` (`deliveredAt`,
  `editSeen`, `created`). Une page déjà confiée à une autre session n'est pas reprise.
- **Page illisible** (décision 7) : `unreadable` sur le lien, plus relu ; un mot sur la puce et dans le bloc de la
  session (`page/notion.js`).
- **Tests** : `notion-watcher.test.ts` (hook de création, boîte, versement, page illisible, passation),
  `notion-page.test.ts` pour l'affichage.
- **Mesure** : dans le journal de passe, le nombre de pages créées rattachées et de pages illisibles.
- **Recette** : une session crée une page à la racine d'un espace et une sous une page partagée avec l'intégration ;
  les deux s'affichent sur la session dans la minute. Un commentaire posé par quelqu'un d'autre sur la seconde lui
  est remis ; la première dit qu'elle n'est pas lisible.

### Lot 2 — la session qui crée une fiche la tient

Apporte seul : le cas réel du constat, sans toucher la propriété « Ticket ».

Écarts à ce qui suit, décidés en codant :

- **`holdStep` n'avait rien à retirer** : il ne retire une session que d'une fiche sortie de la base. Il tient
  désormais à jour le nom et la dernière vue de la créatrice, que son ticket ne désigne pas.
- **À une passation, l'ancienne session reste dans l'histoire de la fiche** ; la session qui reprend y prend une place
  à elle, déjà remise.
- **La puce 🧵 montre la première fiche tenue** : une session qui tient la fiche de son ticket et celle qu'elle a créée
  voit les deux dans l'écran Notion, une seule sur sa ligne.

- `takeCreated` reconnaît une fiche (décision 6) et ajoute la session à ses sessions, `toldAt` posé (décision 3).
  `holdStep` ne retire pas la créatrice quand son ticket ne cite pas la fiche (une marque `created` sur la place).
- `moveLinks` reporte cette place à la session qui reprend (décision 8).
- **Tests** : `notion-features.test.ts` (fiche d'un autre ticket, création suivie d'une passation, fiche créée
  avant la lecture de sa base).
- **Recette** : une session titrée sur un ticket crée la fiche d'un autre ; la fiche s'affiche sur elle (🧵) et sur
  les sessions de l'autre ticket, sans message de remise à la créatrice.

## 4. Risques, et ce qu'on ne fera pas

- **Des pages que l'intégration ne voit pas**, sans doute nombreuses (racine d'espace). Le lien s'affiche, mais rien
  n'en revient. Parade : la décision 7 le dit sur la page ; partager une page avec l'intégration reste un geste de
  l'utilisateur dans Notion.
- **Une page de passage créée par une session** (brouillon, essai) encombre ses liens. Parade : le bouton
  « détacher » existe ; la mesure du lot 1 dira si c'est fréquent.
- **Le hook retarde l'outil.** Il ne fait qu'écrire un fichier et lancer un processus détaché, sous le délai de
  quinze secondes du hook ; une erreur est avalée et journalisée, comme `record` aujourd'hui.
- **Une session d'un autre poste.** Le hook joue sur le poste où tourne la session ; un seul poste lit Notion
  (décision 17 du connecteur). Sur un poste où le module est éteint, rien n'est rattaché.
- **Une session lancée par une autre hérite de la fiche de l'autre** (constaté le 21/12/2026, sur la session qui a
  écrit ce cadrage). Ce risque existe déjà, sans ces lots. Une session ouverte par une autre, sans ticket à elle,
  reçoit un premier message qui cite le ticket de la session qui l'envoie (ici, dans le titre de l'expéditrice).
  `sessionTicketId` lit les messages quand le titre, le nom et les étiquettes ne citent rien : la session a pris ce
  ticket pour le sien. Elle a reçu la fiche, puis, deux jours plus tard, l'avis d'une modification qui ne la
  concernait pas. Le lot 2 l'aggraverait si la créatrice d'une fiche en devenait aussi le ticket : il ne le fait pas
  (décision 3, la place de la créatrice ne passe pas par le ticket). Piste : que `sessionTicketId` ne lise pas un
  message envoyé par une autre session (`/api/send` peut le marquer), ni l'en-tête qui nomme l'expéditrice
  (« 📨 Session « … » »).

Ce qu'on ne fera pas dans ces lots : rattacher une page seulement modifiée ; écrire quoi que ce soit dans Notion pour
ce rattachement (partage avec l'intégration, propriété « Ticket ») ; envoyer un message à la session pour la page
qu'elle vient de créer ; changer la règle qui donne son ticket à une session (voir le risque ci-dessus, qui appelle
un correctif à part).

## 5. Questions ouvertes

| Question | Qui répond | Ce que la réponse change |
|---|---|---|
| Faut-il, plus tard, rattacher aussi une page seulement modifiée, à la demande de la session ? | l'utilisateur, après deux semaines du lot 1 | une commande du veilleur de plus ; rien d'office (décision 1) |
| Combien des pages créées l'intégration voit-elle ? | la mesure du lot 1 | si presque aucune, partager la racine de l'espace avec l'intégration (geste dans Notion, hors dépôt) ou se contenter de l'affichage |
| Une session d'un autre poste doit-elle rattacher ses pages au poste qui lit Notion ? | l'utilisateur, après le lot 1 | un relais de la boîte entre postes ; un lot de plus |
| ~~Le ticket d'une session se lit-il encore dans un message qu'une autre session lui a envoyé ?~~ Non, décidé le 23/12/2026 et corrigé : l'étiqueteur (`fromSession`, premier message), la page (`sessionTicket`) et le veilleur (`sessionTicketId`) ignorent ces messages en entier, pas seulement l'en-tête (le corps cite aussi les tickets de l'expéditrice) ; une session que son ticket ne désigne plus ne reçoit plus rien de la fiche (`stillHolds`), sa place reste dans l'histoire | l'utilisateur, avant un correctif à part | si non, `sessionTicketId` (et `sessionTicket` côté page, dont il est la copie) ignore ces messages ; une session lancée par une autre ne reçoit plus la fiche de l'expéditrice |
