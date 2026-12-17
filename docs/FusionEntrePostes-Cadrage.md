# Cadrage — fusionner deux sessions ouvertes sur deux postes

- **Sans ticket.** Origine : la fusion de deux sessions (#912, #914) ne vaut que sur un même poste, alors que le bandeau
  « Même sujet que… » (#913) signale aussi une session d'un autre poste, sans rien proposer.
- Date : 17/12/2026. **Le lot 1 est codé** (même jour ; écarts avec ce cadrage en fin de § 4, lot 1). Le lot 2 n'est
  pas décidé.
- Voisins : `server/src/handoff.ts` (passation et fusion), `server/src/peers.ts` (autres postes du propriétaire),
  `server/src/team.ts` (transfert à un collègue), `server/src/teams-watcher.ts` (« plusieurs postes »), `page/app.js`
  (`mergeChoices`, `twinBlock`, `mergeMandates`), le README (« Several machines »).

## 1. Constat

**Le besoin est réel mais rare.** Relevé unique du 17/12/2026, sur trois postes joignables et en même version, avec la
règle de la page (`twinsOf`) :

| | Nombre |
|---|---|
| Sessions ouvertes avec un terminal | 173 |
| Paires « même sujet » ou « peut-être le même sujet » | 21 |
| dont à cheval sur deux postes | 5 |
| dont sur un indice sûr (ici, la même pull request) | 1 |

Les quatre autres paires à cheval sont des « peut-être » : trois tickets cités en passant, un titre proche. Biais : un
instant, un seul propriétaire, et une règle qui ne voit pas deux sessions du même sujet sans ticket, pull request ni
titre commun. Aucune fusion n'était encore enregistrée sur les trois postes : on ne sait pas ce que l'usage demandera.

**Ce qui manque n'est pas le transport.** Un poste sait déjà appeler un autre poste du même propriétaire
(`Peers.forward`), et un transfert à un collègue envoie déjà une note de serveur à serveur. Une note pèse 7 à 13 Ko
(deux notes relevées), pour un corps de requête plafonné à 1 Mo.

**Ce qui change d'un poste à l'autre :**

- **Les fichiers.** La session gardée ne lit pas le disque de l'autre poste : ni la note, ni le worktree, ni les
  fichiers pas commités. Le code ne voyage que par git. Sur 49 dossiers de travail distincts, 10 ont des fichiers non
  commités, 4 des commits non poussés, 1 une branche jamais poussée.
- **La conversation.** `claude --resume` ne retrouve que les conversations du poste.
- **Les rangements par session.** Points, dossier, tags, favori, environnement, filiation, pages Notion, attentes et
  validations sont des fichiers de chaque poste. Sur un même poste, la fusion les déplace en une fois
  (`#handoffFollow`) ; entre deux postes, rien ne rend ce déplacement indivisible.
- **Les fils Teams sont tenus à deux endroits.** Le poste veilleur tient le lien « ce fil va à cette session, sur ce
  poste » ; le poste de la session tient ses attentes, et une copie du registre des fils dédiés. Deux postes non
  veilleurs qui fusionnent en impliquent donc un troisième.
- **Les mandats.** Même celui d'un ticket est un fichier du poste où il a été posé (`_mandates.json`). Sur un même
  poste, il vaut aussi dans la session gardée ; entre deux postes, non.

## 2. Existant

| Mécanisme | Ce qu'on en reprend | Ce qui ne convient pas |
|---|---|---|
| Fusion sur un poste (`Handoffs.merge`) | Le déroulé : note, ligne à la session gardée, puis fermeture. Rien ne bouge tant que la ligne n'est pas partie | La note est un chemin local ; les deux sessions sont cherchées dans la même liste |
| Transfert à un collègue (`Transfers`) | Le paquet (note, dépôt, branche, commit), le renvoi sans risque, le refus du travail non poussé « sauf à insister » | Il ouvre une session neuve, dans une boîte à accepter, et laisse l'origine ouverte |
| Relais (`/api/peer/<poste>/…`) | La page d'un poste commande une session d'un autre | Un relais ne se relaie pas : le poste de l'absorbée doit appeler lui-même celui de la gardée |
| « Écrire à une autre session », `sd send` | Une session joint déjà une session d'un autre poste | Ni note, ni fermeture, ni suivi |

## 3. Décisions

Prises par le propriétaire du dépôt le 17/12/2026 :

1. **La note d'abord.** Le premier lot fait voyager la note, pas les fils. Le transfert des fils, des attentes, des
   questions métier et des points se décide après usage. Raison : une seule paire sûre entre deux postes au jour du
   relevé, contre la partie la plus risquée à construire.
2. **Du travail non poussé fait refuser la fusion, sauf à insister.** La boîte dit ce qui manque et propose « Fusionner
   quand même ». Même règle que le transfert à un collègue ; rien n'est commité sans l'utilisateur.

Prises par défaut dans ce cadrage, à contester si besoin :

3. **L'absorbée ne se ferme que si elle ne tient rien.** Fil confié, réponse attendue, question métier ouverte, page
   Notion confiée, compte rendu attendu d'une session fille : elle reste ouverte, et la page dit pourquoi. Fermée, elle
   serait rouverte par la première réponse. Elle reçoit une ligne : ne plus travailler sur ce sujet, et faire suivre
   toute réponse à la session gardée par `sd send`.
4. **Les points ouverts sont recopiés au bas de la note** par le serveur ; ils restent aussi sur leur poste.
5. **Aucun mandat ne passe**, celui d'un ticket compris. Le rappel de la boîte le dit, avec un texte différent de celui
   d'une fusion sur un même poste.
6. **La conversation ne voyage pas.** La note nomme le poste et la session d'origine. La joindre reste possible plus
   tard, par le mécanisme du transfert à un collègue.
7. **C'est le poste de l'absorbée qui conduit**, parce que lui seul peut la fermer.
8. **Jamais automatique**, et aucun code fusionné avant la décision de l'utilisateur, comme sur un même poste.

## 4. Lots proposés

### Lot 1 — la note voyage

Utile seul : deux sessions de deux postes se réconcilient, sans recopier à la main.

**Déroulé.**

1. La page envoie `POST /api/merge` au poste de l'absorbée (par le relais au besoin), avec `to` et un champ neuf, `machine`.
2. Ce poste vérifie **avant de rien demander à la session** : l'absorbée au repos, son état git, et l'accord de l'autre
   poste (joignable, version qui connaît la route, session gardée ouverte et libre).
3. L'absorbée écrit sa note, pour un lecteur sans accès à ce poste : chemins expliqués, aucun secret.
4. Le paquet part vers une route neuve du poste de la gardée, `POST /api/merge-note` : identifiant, sessions, titre, poste
   d'origine, note, dépôt, branche, commit. Ce poste range la note et tape la ligne dans la session gardée.
5. Une fois la ligne partie, et pas avant, le poste de l'absorbée la ferme, ou lui envoie la ligne de la décision 3.

**Coupure au milieu.** La route est rejouable : le même identifiant ne crée rien de plus et rend où en est la remise. Le
poste de l'absorbée renvoie donc le paquet toutes les 15 s jusqu'à « remise » ou « échec ». Réponse perdue, serveur
redémarré, poste endormi : c'est le même renvoi. Le délai d'abandon du poste qui envoie est plus long que celui du poste
qui remet (20 min), pour ne pas déclarer ratée une fusion remise à la dernière minute. Au pire, la gardée a lu la note et
l'absorbée est restée ouverte : rien n'est perdu.

**Composants.** `handoff.ts` (étape d'envoi, textes, réception), `http.ts` (route neuve dans les ensembles de routes, et
`security.test.ts`), une fonction commune avec `team.ts` pour l'état git, `page/app.js` (bouton du bandeau,
`mergeChoices` ouvert aux autres postes, « Fusionner quand même », rappel des mandats), README, `docs/ARCHITECTURE.md`.

**Déploiement.** Les postes, par la mise à jour habituelle. Ni réglage, ni migration. Versions mêlées sans danger : un
serveur d'avant ce lot ignore `machine`, ne trouve pas la session à garder et refuse ; un poste destinataire d'avant ce
lot est refusé à l'étape 2.

**Recette.**
- Tests : deux serveurs fictifs reliés par un `fetch` de test ; réponse perdue, renvoi, redémarrage de chaque côté, poste
  injoignable, version ancienne, session gardée fermée entre-temps, absorbée qui tient un fil, travail non poussé.
- Sur deux vrais postes : une fusion de deux sessions ouvertes pour l'occasion, lancée par le propriétaire. Aucun test
  automatique ne traverse le vrai réseau.

**Écarts à la réalisation.**
- L'état git est relu sur le moment, dans le worktree où la session travaille : celui que la page affiche peut dater de
  trois minutes, ou manquer. Une branche jamais poussée dont tous les commits sont déjà dans la branche de référence ne
  fait plus refuser (le transfert à un collègue en profite aussi).
- Le contenu du paquet et sa lecture sont dans un module à part, `merge-far.ts`.
- Un mandat déjà posé sur le poste de la gardée pour le même ticket n'est pas rappelé.
- Le délai d'abandon est de 30 min sans accusé de réception, puis de 25 min après lui.

### Lot 2 — les fils et les attentes suivent (non décidé)

À ouvrir si l'usage montre que les absorbées restent souvent ouvertes à cause de leurs fils. Pour pouvoir le dire, le
lot 1 garde ses fusions entre postes 30 jours, avec ce qui a retenu l'absorbée. Ce que ce lot devra régler :

- **Une réponse ni perdue ni remise deux fois.** Geler les attentes de l'absorbée, les copier, attendre l'accusé de
  réception, puis seulement les retirer. Aujourd'hui, rien n'est remis à travers le réseau, et c'est ce qui garantit
  cette règle : ce lot y ferait la première exception.
- **Le lien d'un fil change de poste chez le veilleur**, sans perdre où en est la remise. Le geste actuel (« confier »)
  repart de maintenant, et sauterait un message pas encore remis, ou de zéro, et en remettrait d'anciens.
- **Le registre des fils dédiés** change sur le poste veilleur et sur les deux autres.
- **Validations** : questions, preuves, notes déjà écrites sur le ticket, réponses déjà reçues de l'outil de tickets, sans
  seconde note ni seconde remise.
- **Veilleur éteint** : refuser la fusion des fils, plutôt que d'en déplacer la moitié.

## 5. Risques, et ce qu'on ne fera pas

- **Une porte de plus entre les postes.** La route neuve tape une ligne dans une session. Elle n'accorde rien de neuf :
  un poste du propriétaire peut déjà écrire dans les sessions des autres. Elle reste réservée au propriétaire, comme
  toute écriture à distance ; champs bornés, note plafonnée, chemin du fichier choisi par le poste qui reçoit.
- **L'état git parle du dossier, pas de la session.** Plusieurs sessions partagent parfois un dossier : le refus peut
  venir du travail d'une autre. D'où « Fusionner quand même ».
- **La réponse transmise par `sd send` dépend de l'absorbée**, qui peut l'oublier. Elle reste visible sur sa fiche.
- **On ne fera pas** : copier un worktree ou des fichiers d'un poste à l'autre, commiter ou pousser à la place de
  l'utilisateur, ouvrir la fusion aux sessions d'un collègue (le transfert à un collègue est fait pour cela).

## 6. Questions ouvertes

| Question | Qui répond | Ce que la réponse change |
|---|---|---|
| Ouvrir le lot 2 ? | Le propriétaire, après un mois d'usage du lot 1 | Les fils suivent, ou la décision 3 devient définitive |
