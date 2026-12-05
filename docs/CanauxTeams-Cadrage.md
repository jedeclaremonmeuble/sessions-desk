# Cadrage — suivre des canaux Teams, et les traiter depuis la page

- **Sans ticket.** Origine : le veilleur Teams ne lit que les chats (1:1, groupes, réunions). Ce qui se dit dans les
  canaux d'équipe n'arrive ni dans la vue 💬 ni dans une session : il faut ouvrir Teams pour le voir.
- Date : 04/12/2026. **Les six lots sont faits** (`server/src/teams-watcher.ts`, section « canaux suivis » ; `page/teams.js` ;
  `server/test/teams-channels.test.ts`).
- Voisins : `docs/ARCHITECTURE.md` (lignes « Waiting on someone else », « Teams on several machines », « A thread per
  session », « A reply sent according to the evidence »), l'en-tête de `server/src/teams-watcher.ts` (sections
  « CONVERSATIONS », « FIL ET RÉPONSE », « FIL CONFIÉ », « DEMANDES ENTRANTES »), `page/teams.js`.

## 1. Constat

Lu dans le dépôt le 04/12/2026, sur `main`, et mesuré le même jour sur le compte de l'utilisateur.

**Le veilleur ne connaît que les chats.** Toutes ses lectures Graph partent de `/me/chats` et de `/chats/<id>/…`
(`runConversations`, `runInbound`, `runPass`). Les droits demandés au `login` sont ceux des chats (`Chat.Read`, puis
selon les réglages `Chat.ReadWrite`, `ChatMessage.Send`, `Chat.Create`) et du courrier. Aucun droit, aucun chemin,
aucun fichier d'état ne concerne une équipe ou un canal. La liste fermée des lectures qu'un autre poste peut demander
au poste veilleur (`GRAPH_CHAT`) ne contient que des chemins de chat.

**Un canal n'a pas la forme d'un chat.** Un chat est une suite de messages à plat. Un canal est une liste de
**conversations** : un post d'origine, parfois avec un objet, et ses réponses. Ce qu'on suit, ce qu'on confie et ce à
quoi on répond est une conversation, pas le canal entier. Deux conséquences :

- l'identifiant d'un fil n'est plus un seul id de chat mais trois : équipe, canal, post d'origine ;
- Graph ne tient pas, pour un canal, d'état « lu » par personne. Le pointage « Vu » de la page (`_conv-seen.json`),
  déjà indépendant de l'état lu de Teams, est le seul repère possible.

**Ce que l'utilisateur a sous les yeux aujourd'hui** (connecteur Microsoft 365, 04/12/2026) : **89 canaux dans
13 équipes**, standards et privés mêlés ; un canal privé est listé sans adresse (l'utilisateur est dans l'équipe, pas
dans le canal). Deux canaux lus en échantillon, douze posts chacun :

| Canal lu | Qui écrit | Forme | Rythme observé |
|---|---|---|---|
| Un canal d'alertes de supervision | une application (aucun compte utilisateur) | carte, **aucun texte** dans le message | 12 posts en 4 heures |
| Un canal où l'outil de tickets annonce chaque bug | un compte utilisateur de service | texte avec objet, une conversation par ticket | 4 posts le 04/12, 3 le 03/12 |

Biais : deux canaux sur 89, une seule journée. Le rythme des canaux tenus par des personnes n'est **pas mesuré** ;
« quelques conversations par jour et par canal » est une hypothèse. Dans la liste rendue par Graph, les conversations
viennent dans l'ordre de leur dernière activité (observé sur l'échantillon : une conversation d'un mois, relancée
par une réponse, remonte avec celles du jour).

**Le droit de lire un canal n'est pas celui d'un chat.** D'après la documentation de Graph : lister ses équipes et
leurs canaux (`Team.ReadBasic.All`, `Channel.ReadBasic.All`) se consent seul ; **lire les messages**
(`ChannelMessage.Read.All`, délégué) demande le consentement d'un administrateur du tenant ; répondre
(`ChannelMessage.Send`) se consent seul. À confirmer au premier `login` du lot 1.

## 2. Existant

Ce qui se réutilise tel quel, ou presque :

- **La vue par conversation** : `_conversations.json` écrit par la passe, `conversationRows` qui range chaque fil en
  « à toi de répondre », « à voir », « à jour », le pointage « Vu », le fil montré en entier (`ConvMsg`), les
  expéditeurs à traiter comme des applications (`conversations.mute`). Côté page : `chatGroups`, `renderChats`,
  `chatMsg`, `chatSeen` dans `page/teams.js`.
- **Confier un fil à une session** : `linkConversation`, `_links.json` (chat → session), `runLinks` qui remet les
  messages puis les suivants, la remise unique, les messages de référence, la consigne jointe, une session neuve
  ouverte à la première remise, le fil tenu pour une session d'un autre poste.
- **Répondre depuis la page** : `sendChatReply`, réglage `conversations.reply`, envoi par Graph au nom de
  l'utilisateur, sur son clic.
- **Ouvrir une session toute seule** : `runInbound` pour les chats 1:1 (domaines admis, curseur par chat, une session
  par demande, dossier `inbound.cwd`).
- **Ce qui suit une session** : `moveSession` (relève, sujet détaché), `sessionChats`.
- **Plusieurs postes** : la vue par conversation n'existe que sur le poste veilleur ; la page des autres la lit par
  le relais (`teamsBoard`, `teamsApi`).

Ce qui ne se réutilise pas sans travail : chaque chemin Graph construit à partir d'un id de fil
(`/chats/<id>/messages`, `markChatReadForUser`, les membres, `roomUrl`, `teamsMsgUrl`) suppose un chat.

## 3. Décisions

Prises avec l'utilisateur le 04/12/2026 :

1. **Les canaux suivis sont choisis un par un**, et chacun a son niveau : `tout` (chaque nouveau post, chaque
   réponse) ou `moi` (ce qui concerne l'utilisateur). Raison : 89 canaux, dont des canaux bavards ; un niveau unique
   noierait la vue ou cacherait l'essentiel.
2. **Canaux tenus par des personnes d'abord.** Les cartes d'alerte sans texte sont hors champ. Raison : le volume
   (une carte toutes les vingt minutes sur un seul canal) et le fait que rien ne s'y lit sans décoder la carte.
3. **Quatre gestes** : lire, pointer « Vu » et ouvrir dans Teams ; confier une conversation à une session ; répondre
   depuis la page ; ouvrir une session toute seule sur un nouveau post d'un canal désigné.
4. **L'utilisateur est administrateur du tenant** : le consentement à `ChannelMessage.Read.All` ne dépend de
   personne d'autre.

Prises ici, parce qu'elles ont un défaut évident :

5. **L'unité est la conversation** (post d'origine et réponses), jamais le canal. Une ligne de la vue, un lien vers
   une session, un pointage « Vu », une réponse : tous portent sur une conversation.
6. **Une clé de fil unique, lue en un seul endroit.** Un fil de canal se nomme `canal:<équipe>:<canal>:<post>` ; un
   chat garde son id. Une fonction pure rend, pour une clé, sa nature et ses chemins Graph (lire, répondre, adresse
   dans Teams). Raison : `_links.json`, `_conv-seen.json`, `moveSession` et `sessionChats` marchent alors sans
   changer de forme, et aucun chemin de chat ne reçoit par erreur une clé de canal.
7. **Un fichier d'état à part**, `_channels.json` (canaux suivis, leurs conversations récentes), écrit par une passe
   à part (`runChannels`). Raison : la liste des chats reste complète même si la lecture d'un canal échoue, et
   inversement.
8. **Niveau `moi`** : une mention de l'utilisateur, une mention du canal ou de l'équipe, une réponse dans une
   conversation où il a écrit (lui, ou une session en son nom), une conversation confiée à une session. Raison : ce
   sont les cas où Teams lui-même le notifie.
9. **Une application ne fait jamais « à voir »**, comme dans les chats. Un compte de service qui poste du texte se
   range par son nom dans `mute`, réglage déjà là.
10. **Dans la même vue 💬**, un groupe « Canaux » à côté des chats, avec le nom de l'équipe et du canal sur chaque
    ligne. Raison : c'est la même question (« qu'est-ce qui m'attend dans Teams ? ») et les mêmes gestes.
11. **Seul le poste veilleur lit les canaux**, comme la vue par conversation. Rien à ajouter aux lectures qu'un
    autre poste peut demander.
12. **Rien ne part seul dans un canal.** Une réponse y est lue par toute l'équipe : l'envoi selon la preuve
    (`inbound.replyMin`) et l'envoi différé (`outbound`) ne s'appliquent pas aux canaux. Une session propose,
    l'utilisateur envoie.
13. **Répondre, pas publier.** La page répond dans une conversation existante ; elle ne crée pas de nouveau post.
14. **Une lecture par canal et par passe, pas plus souvent que toutes les cinq minutes**, quinze canaux suivis au
    plus. Raison : la passe tourne toutes les deux minutes et attend Microsoft ; quinze appels de plus à chaque
    passe l'allongeraient pour un gain nul sur un canal.

## 4. Lots proposés

Chaque lot : `npm run typecheck` et `npm test` dans `server/`, une pull request, puis la chaîne de livraison du
dépôt. Aucune migration : les fichiers d'état sont nouveaux ou gardent leur forme.

### Lot 1 — lire et voir

Apporte seul : les canaux choisis apparaissent dans la vue 💬, avec ce qui est nouveau depuis le dernier « Vu ».

- **Veilleur** : droits de lecture des canaux ajoutés à `loginScope` quand le réglage est allumé ; commande
  `channels` qui liste les équipes et les canaux de l'utilisateur avec leurs ids (pour remplir le réglage) ;
  `runChannels` : pour chaque canal suivi, les conversations récentes avec leurs réponses, rangées dans
  `_channels.json` ; une erreur sur un canal (canal privé dont on n'est pas membre, canal supprimé) reste sur ce
  canal et se dit dans la page, sans arrêter la passe. Fonctions pures : la clé de fil, le classement d'une
  conversation selon le niveau du canal.
- **Résumé et page** : les conversations de canal entrent dans la vue (`conversationsView`) avec leur nature ;
  groupe « Canaux », conversation en entier au clic, « Vu » par conversation et « Tout le canal vu », lien vers
  Teams ; le compteur 💬 les compte.
- **Réglage** : `modules.teams.channels` — `enabled`, `list` (équipe, canal, niveau `tout` ou `moi`),
  `everyMinutes` (5), `days` (fenêtre, celle des chats par défaut). À écrire dans `modules.ts`,
  `config.schema.json`, `config.example.json` et le README. Éteint par défaut.
- **Fait avec la lecture simple** : la liste des vingt conversations les plus récemment actives, réponses
  comprises, en un appel par canal. **Reste à vérifier sur le poste**, au premier `login` avec le réglage allumé :
  le consentement d'administrateur, et que cette lecture rend bien toutes les réponses d'une longue conversation.
  La lecture des seuls changements (`delta`) n'est à faire que si la mesure la demande.
- **Recette** : trois canaux tenus par des personnes, un en `tout`, deux en `moi`. Un post d'un collègue apparaît
  en moins de dix minutes ; « Vu » le fait passer « à jour » ; une réponse le fait revenir ; un canal d'alertes
  ajouté par erreur ne produit aucun « à voir ».

### Lot 2 — confier une conversation à une session

- `linkConversation` et `runLinks` acceptent une clé de canal : première remise = le post et ses réponses (ou les
  messages de référence choisis), puis chaque réponse suivante, jusqu'au détachement. Le texte remis nomme l'équipe,
  le canal et l'objet du post, et dit que **toute réponse y est publique**.
- `moveSession` et `sessionChats` : rien à changer si la clé unique tient ; un test le prouve.
- Page : « Confier » et « → session » sur une conversation de canal, comme sur un chat ; fil confié à une session
  d'un autre poste par le même chemin (`machine`).
- Pas de réglage nouveau. Recette : confier une conversation à une session ouverte, puis à une session neuve ;
  écrire une réponse dans Teams, la voir remise ; détacher.
- **Fait.** Deux choix pris en codant : même sous mandat, la session ne poste jamais seule dans un canal (une réponse
  y est publique) ; la conversation confiée ne figure pas encore dans la liste des fils de sa session.

### Lot 3 — répondre depuis la page

- Envoi d'une réponse dans la conversation par Graph, au nom de l'utilisateur, sur son clic. L'id du message envoyé
  est connu du veilleur : il ne compte pas comme un message à voir.
- **Réglage** : `channels.reply` (demande `ChannelMessage.Send` au `login`), éteint par défaut, protégé comme
  `conversations.reply` l'est (à lire dans `config-edit.ts` au moment de coder).
- Route : la même que pour un chat si elle accepte la clé de canal, sinon une route à ajouter dans les ensembles de
  `http.ts` et dans `security.test.ts`.
- Recette : dans l'équipe de test, répondre à un post depuis la page ; la réponse est sous le bon post, signée de
  l'utilisateur.
- **Fait.** La route et la commande sont celles d'un chat (`/api/teams-reply`, `send`). `conversations.reply` n'est
  pas un réglage protégé ; `channels.reply` l'est, parce qu'une réponse dans un canal est publique.

### Lot 4 — ouvrir une session toute seule

- Un canal marqué `open` : un **nouveau post** d'un collègue (ni l'utilisateur, ni une application, domaine admis
  par `inbound.domains`) ouvre une session liée à cette conversation, par le chemin du lot 2 (lien avec session
  neuve). Les réponses suivantes vont à la même session. La session diagnostique et propose ; rien ne part.
- Garde-fou : un plafond de sessions ouvertes par canal et par jour (5 par défaut) ; au-delà, le post reste « à
  voir » et la page dit pourquoi.
- **Réglage** : `open` et `cwd` par canal, plafond `openMax` ; protégés (ils lancent un programme).
- Recette : un post dans l'équipe de test ouvre une session, un second post une autre, une réponse sous le premier
  ne rouvre rien ; plafond à 1 : le second post n'ouvre rien.
- **Fait.** Choix pris en codant : les canaux qui ouvrent sont une liste à part, `channels.open` (`team`, `channel`,
  `cwd`, `model`), pour que `channels.list` reste modifiable depuis la page au lot 6 ; le dossier est celui du canal,
  à défaut celui des demandes entrantes (la question ouverte est ainsi réglée par les deux) ; le plafond compte sur
  24 heures glissantes ; l'adresse de l'auteur se lit chez les membres du canal, ce qui demande
  `ChannelMember.Read.All` au `login` ; un post retenu par le plafond ne s'ouvre pas le lendemain.

### Lot 5 — une session qui écrit dans un canal attend sa réponse

- Le hook enregistre une attente quand une session répond dans un canal avec le connecteur ; la réponse d'un
  collègue dans la même conversation lui est remise, comme dans un chat. Relances autonomes : non (décision 12).
- Recette : une session répond dans l'équipe de test, un collègue répond, la session est réveillée avec le texte.
- **Fait.** Choix pris en codant : ce n'est pas une attente (pas de relance, pas de récap, rien dans la liste des
  attentes) mais la conversation confiée à la session à partir de son envoi, par le chemin du lot 2 ; le canal doit
  être suivi, sinon la session lit qu'elle ne recevra rien. Le hook est à reposer une fois (`install-hook`) pour
  que son filtre nomme les deux outils de canal.

### Lot 6 — choisir les canaux dans la page

- Écran de choix : équipes et canaux de l'utilisateur, case à cocher, niveau ; écrit le réglage par le chemin des
  réglages modifiables depuis la page. Jusque-là, la liste se remplit dans le fichier de configuration à partir de
  la commande `channels`.
- **Fait.** Choix pris en codant : une liste par niveau plutôt qu'une case à cocher (« ne pas suivre », « ce qui me
  concerne », « tout ») ; l'écran n'existe que sur le poste qui lit Teams ; il ne règle ni la réponse dans un canal
  ni les canaux qui ouvrent une session, qui restent des réglages protégés du fichier.

## 5. Risques, et ce qu'on ne fera pas

- **Consentement refusé ou droit absent du jeton** : la surveillance des chats continue, la passe dit ce qui
  manque (comme pour `markRead`).
- **Volume** : un canal en `tout` très actif remplit la vue. Parade : le niveau `moi`, `mute`, la fenêtre en jours ;
  la page dit combien de conversations un canal a produites, pour décider de baisser son niveau.
- **Message modifié ou supprimé après lecture** : la conversation est relue quand sa dernière activité change ; un
  message supprimé disparaît de la vue à la lecture suivante. Une session a pu recevoir un texte retiré depuis :
  même limite que pour les chats.
- **Chemin de chat appelé avec une clé de canal** : c'est le risque principal du lot 2. La fonction de la
  décision 6 est le seul endroit qui construit un chemin, et un test refuse tout autre `/chats/` bâti à partir
  d'une clé de fil.
- **Canaux privés et partagés** : lus seulement si l'utilisateur en est membre ; un canal partagé avec une autre
  organisation n'est pas dans le champ tant qu'il n'a pas été essayé.
- **Une session qui répond dans un canal écrit devant toute l'équipe** : le texte remis le dit, et aucun envoi
  autonome n'existe pour les canaux.

Ce qu'on ne fera pas : lire les cartes d'alerte ; créer un nouveau post ; réagir par emoji ; marquer « lu » dans
Teams (Graph ne le permet pas pour un canal) ; suivre tous les canaux d'office ; lire les fichiers joints.

## 6. Questions ouvertes

| Question | Qui répond | Ce que la réponse change |
|---|---|---|
| Quels canaux suivre en premier, et à quel niveau ? | l'utilisateur, à la recette du lot 1 | la liste du réglage, rien dans le code |
| Une mention du canal ou de l'équipe doit-elle compter pour le niveau `moi` (décision 8) ? | l'utilisateur, après une semaine d'usage | une ligne du classement ; un réglage par canal si la réponse dépend du canal |
| Dans quel dossier s'ouvre la session d'un canal marqué `open` ? | l'utilisateur, avant le lot 4 | `cwd` par canal, ou le dossier des demandes entrantes pour tous |
| Lecture complète ou lecture des seuls changements ? | la mesure du lot 1 | la forme de `_channels.json` (un curseur par canal ou non) et le nombre d'appels par passe |
