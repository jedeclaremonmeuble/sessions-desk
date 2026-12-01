# Cadrage — « vu par » : savoir qui a vu ce qu'une session a écrit à un collègue

- **Sans ticket.** Origine : l'outil de tickets de l'équipe affiche « vu par … » sous une note interne, y compris
  sous les notes qu'une session y dépose. Une session qui pose une question en note, ou dans un fil Teams, attend
  aujourd'hui une réponse sans savoir si son message a seulement été lu. La demande : exploiter ce « vu par » des
  notes, et suivre de la même façon qui a vu les messages envoyés par Teams.
- Date : 01/12/2026. **Les trois lots sont faits** (`parseSeenBy`, `askedNote`, `seenCase`, `seenPhrase`, `ticketSeenText`,
  `reactionsSeen`, `reminderSeen`, `teamsSeenText`, `saveSeen`, `seenOf`, `runTickets` et `runPass` dans
  `server/src/teams-watcher.ts`, `teamsAlertsDue` dans `server/src/teams-waits.ts`, `waitSeenLine` et `validationLine` dans
  `page/app.js`). Écarts avec ce qui était proposé : la trace d’une vue n’est pas un événement du journal des validations
  mais un fichier voisin (`<session>.seen.ndjson`), parce qu’un événement d’un genre inconnu y serait lu comme une décision
  par un serveur plus ancien ; une lecture inconnue n’affiche rien plutôt que « lecture inconnue ». Les trois questions
  ouvertes sont closes : la commande du poste rend `seenBy` pour les notes des sessions, Graph rend `reactions` sur un
  message de fil, et l’injection unique part aussi quand les relances autonomes sont éteintes.
- Voisins : `docs/ARCHITECTURE.md` (ligne « Standalone programs », section « Files written outside the repository »),
  `server/src/teams-watcher.ts` (attentes, relances, tickets, validations), `server/src/teams-http.ts`,
  `page/teams.js`, le README (module `teams`, `ticketWatch`).

## 1. Constat

Lu dans le dépôt le 01/12/2026, sur `main`, et mesuré sur un poste.

- **Aucun « vu par » dans le dépôt.** Toutes les marques de lecture qui existent sont une heure, sans personne et
  sans message : le « vu » d'une session (`Dashboard.seen`, une heure par session), le bouton « Vu » d'une
  conversation Teams (`_conv-seen.json`, une heure par fil), l'état `seen` d'un point (`by: 'user'`, un littéral).
  Toutes disent que **le propriétaire du poste** a regardé ; aucune ne parle d'un collègue.
- **Une attente ne connaît qu'un signe de lecture : la réponse.** Un message envoyé par une session ouvre une attente
  (`Wait`, un fichier par message). `judge()` et `judgeTicket()` ne retiennent que les messages et les notes d'un
  autre, postérieurs à la question. Entre l'envoi et la réponse, l'attente ne sait rien.
- **Notes de ticket.** La commande du poste (`ticketWatch.command`) rend
  `{ title?, notes: [{ id, at, from, text | html, own?, auto? }] }`, relue toutes les 10 minutes. Le contrat n'a aucun
  champ de lecture. L'outil de tickets, lui, enregistre la première vue de chaque note par chaque agent (nom, heure)
  et la rend avec le ticket : l'information existe à la source, la commande du poste ne la transmet pas.
  - Ce que cette vue veut dire : la note est restée affichée environ 1,5 s dans le fil du ticket, onglet visible.
    Seule la première vue est gardée. Une note lue dans une notification ou un courriel ne compte pas. Les vues de
    l'auteur ne comptent pas, ni les notes automatiques.
  - Sans relance autonome sur ce canal : sans réponse, le propriétaire est alerté le jour ouvré suivant.
- **Teams.** Le veilleur lit `/chats/{id}/messages` et n'utilise ni réaction ni état de lecture (`viewpoint` ne sert
  qu'à écarter les fils masqués). Microsoft Graph ne donne **pas** les accusés de lecture des autres membres d'un
  fil : `viewpoint.lastMessageReadDateTime` ne décrit que l'utilisateur connecté, `conversationMember` n'a aucun
  champ de lecture, les notifications de changement ne portent aucun événement de lecture (documentation Microsoft
  Learn des ressources `chatViewpoint`, `chat`, `chatMessage`, `conversationMember`, lue le 01/12/2026). Ce qui est
  lisible : les **réactions** d'un message (`reactions[]` : qui, quand, laquelle) et les réponses.
- **Volumes**, attentes enregistrées sur un poste du 19/11 au 01/12/2026 (fichiers `teams-waits/`, toutes sessions) :

  | Canal | Attentes | Avec réponse | Sans réponse |
  |---|---|---|---|
  | Teams | 509 | 299 | 210 |
  | Note de ticket | 23 | 5 | 18 |
  | Courriel | 28 | 4 | 24 |

  Biais : « sans réponse » compte aussi les attentes remplacées par un message plus récent (118 sur Teams), écartées
  à la main ou encore ouvertes ; ce n'est pas un taux de silence. Le chiffre utile est ailleurs : sur les notes de
  ticket, 15 attentes sur 23 sont encore ouvertes, et rien ne dit lesquelles ont été lues.

## 2. Existant et tentatives

- **`markRead`** (option du module `teams`) va dans l'autre sens : il marque le fil lu **pour le propriétaire** dans
  Teams quand une session l'a traité. Il ne lit la lecture de personne.
- **Validations** (`validation expect | record`) : un journal par session, en ajout seul (`ValEvent`), avec la
  personne à qui la question est posée (`to`). L'état d'une question est calculé : attendue, non qualifiée, sans
  réponse, tranchée. C'est là qu'une preuve de lecture a sa place.
- **Relances** : sur Teams, première relance après 4 heures ouvrées, deuxième le jour ouvré suivant, puis alerte ;
  automatiques seulement avec `reminders: true`. Les tours de relance ne comptent pas comme une nouveauté de la
  session (`RELANCE_MARK`, `quiet.ts`).

## 3. Décisions

Prises le 01/12/2026 par le propriétaire du dépôt, sauf mention.

1. **Le « vu par » dont on parle est celui de l'outil de tickets.** On ne crée pas de marque de lecture par message
   dans la page : la page n'a qu'un lecteur, son propriétaire.
2. **Quatre usages**, tous retenus : l'afficher sur l'attente, ajuster les relances, le dire à la session, le garder
   comme preuve dans l'historique des validations.
3. **Teams : une réaction vaut signe de lecture.** Une réaction d'un autre membre sur le message envoyé par la
   session devient « vu par X ». Sans réaction ni réponse, la page dit « lecture inconnue », jamais « non lu » :
   l'absence de signe ne prouve rien sur Teams.
4. **La session l'apprend à l'échéance seulement.** Aucune injection à la lecture. Quand le délai de la première
   relance tombe sans réponse, une seule injection dit l'état : « vu par X depuis 10:12, sans réponse » ou « vu par
   personne ». Raison : chaque injection réveille la session et coûte un tour. La page montre le « vu » dès qu'il
   existe.
5. **Relances : une alerte vers le propriétaire, selon le cas.** Sur une note de ticket, aucun message automatique au
   collègue ; l'alerte distingue « pas vu par X » (le prévenir autrement) de « vu par X sans réponse » (le relancer).
   Sur Teams, les relances automatiques gardent leur calendrier et changent de formulation selon le cas.
6. **Le contrat de la commande du poste s'étend, le serveur ne parle à aucun outil.** (Défaut du dépôt.) Une note
   gagne un champ facultatif `seenBy: [{ name, at }]`. Champ absent : lecture inconnue. Tableau vide : vu par
   personne. Le serveur ne connaît ni l'outil de tickets ni son adresse.
7. **Une vue n'est jamais une réponse ni une décision.** (Défaut.) Une réaction ou une vue ne ferme pas l'attente,
   ne tranche pas une question de validation et n'arrête pas les relances. Seule la formulation change.
8. **Seules les attentes ouvertes sont suivies.** (Défaut.) Le « vu par » est lu sur la note ou le message de la
   question, tant que l'attente vit. Pas de suivi de toutes les notes qu'une session dépose.
9. **Destinataire attendu ou autre lecteur.** (Défaut.) Quand la question nomme son destinataire (`to` de
   `validation expect`), la page et l'alerte distinguent « vu par le destinataire » de « vu par d'autres ». Les noms
   sont comparés sans casse ni accents ; un nom qui ne correspond pas est montré tel quel, jamais écarté.

## 4. Lots proposés

Chaque lot est une pull request, livrée par la chaîne habituelle. Aucun réglage nouveau : tout dépend de ce que la
commande du poste rend, et du module `teams` déjà allumé.

### Lot 1 — le « vu par » d'une note de ticket, affiché sur l'attente

Apporte de la valeur seul : sur les attentes ouvertes de ticket, on voit lesquelles ont été lues.

- `teams-watcher.ts` : `TicketNote.seenBy` (facultatif), gardé par `parseTicketNotes` ; l'attente retient les vues de
  la note de la question (celle que `judgeTicket` reconnaît déjà) : `ticket.seen: [{ name, at }]` et
  `ticket.seenKnown`. Le résumé lu par la page (`_summary.json`) les porte.
- `page/teams.js` : sur la carte de l'attente, « vu par X à 10:12 », « vu par personne » ou « lecture inconnue » ;
  le destinataire attendu mis en avant.
- README et schéma : le champ `seenBy` du contrat de `ticketWatch.command`.
- **Hors dépôt** : la commande du poste doit rendre `seenBy`. Sans elle, le lot affiche « lecture inconnue » partout.
- Recette : tests purs de `parseTicketNotes` (champ absent, vide, mal formé, heure ISO) et de la ligne de la carte ;
  sur le poste, une attente de ticket réelle dont la note a été vue montre le nom et l'heure.

### Lot 2 — l'échéance : alerte, injection, preuve

- Alerte du jour ouvré suivant (ticket) : deux textes, « pas vu par X » et « vu par X depuis … sans réponse ».
- Une injection unique dans la session à cette échéance, avec la même distinction. Elle porte la marque des relances
  (`RELANCE_MARK`) pour ne pas compter comme une nouveauté.
- Journal des validations : un événement `seen` (`q`, `by`, `at`, la note en preuve), en ajout seul, écrit par le
  veilleur. L'état de la question ne change pas ; la page des validations l'affiche sous la question.
- Recette : tests purs du texte de l'alerte et de l'injection selon les trois cas (vu par le destinataire, vu par
  d'autres, vu par personne), et de l'événement `seen` qui laisse l'état « attendue ».

### Lot 3 — Teams : les réactions

- `teams-watcher.ts` : la passe lit `reactions[]` du message de la question dans la réponse qu'elle demande déjà à
  Graph. Une réaction d'un autre que le propriétaire et qu'un robot donne `seen: [{ name, at, reaction }]` sur
  l'attente. Aucune permission nouvelle attendue (`Chat.Read`).
- Page : même ligne que le lot 1, avec la réaction ; « lecture inconnue » sans signe.
- Relances automatiques : la formulation dit « tu as vu ce message … » ou ne dit rien de la lecture. L'événement
  `seen` du lot 2 vaut aussi pour Teams.
- Recette : tests purs sur un message avec réactions (un autre, le propriétaire, un robot, réaction retirée) ; sur le
  poste, une réaction posée sur un message de session apparaît à la passe suivante.

## 5. Risques et ce qu'on ne fera pas

- **Vu n'est pas lu.** 1,5 s d'affichage dans un fil de ticket, ou un pouce levé, ne dit pas que la question a été
  comprise. Les textes disent « vu », jamais « lu » ni « pris en compte ».
- **Pas vu n'est pas « ignoré ».** Une note lue par sa notification ou son courriel n'est pas comptée. L'alerte « pas
  vu » dit ce que l'outil a tracé, pas ce que la personne sait.
- **Une réaction prise pour un accord.** Un pouce levé sous une question de validation ressemble à un oui. Décision 7 :
  il ne tranche rien. Le texte injecté le répète à la session.
- **Regard sur la lecture des collègues.** L'information est déjà visible de tous dans l'outil de tickets ; ici elle
  reste dans les fichiers d'état du poste et n'est publiée nulle part. Elle ne sert pas à compter qui lit quoi.
- On ne fera pas : d'accusé de lecture Teams (Graph ne le donne pas), de marque « vu » par message dans la page, de
  message automatique à un collègue sur le canal ticket, de suivi des courriels, de lecture déduite des journaux
  d'accès de l'outil de tickets.

## 6. Questions ouvertes

| Question | Qui répond | Ce que la réponse change |
|---|---|---|
| La commande du poste qui lit les notes peut-elle rendre `seenBy` pour les notes écrites par une session ? L'outil de tickets ne trace ni les vues de l'auteur ni les notes automatiques : selon l'identité sous laquelle la session écrit, la vue du propriétaire du poste peut manquer. | Le propriétaire du poste, sur une note réelle | Sans `seenBy`, le lot 1 n'affiche que « lecture inconnue ». |
| Graph rend-il `reactions[]` sur les messages d'un fil (et pas seulement d'un canal) avec la permission actuelle ? La documentation liste le champ sans le confirmer pour les fils. | À vérifier sur un fil réel au début du lot 3 | Champ absent : le lot 3 tombe, Teams reste suivi par les seules réponses. |
| À l'échéance d'une attente Teams sans relance automatique (`reminders` éteint), l'injection unique part-elle quand même ? | Le propriétaire du dépôt, au lot 2 | Défaut proposé : oui, elle remplace la relance que la session aurait décidée seule. |
