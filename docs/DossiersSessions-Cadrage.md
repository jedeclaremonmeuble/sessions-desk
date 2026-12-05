# Cadrage — ranger les sessions dans des dossiers

- **Sans ticket.** Origine : question de l'utilisateur le 05/12/2026, « comment organiser des sessions dans des
  sous-dossiers ? ». La liste n'a aujourd'hui que des groupes par état ; rien ne permet de regrouper des sessions par
  sujet.
- Date : 05/12/2026. **Rien n'est codé.**
- Voisins : `docs/ARCHITECTURE.md` (lignes « Parent and child sessions », « A session put off until later », « Points
  of a session »), `server/src/lineage.ts`, `server/src/state.ts` (favoris, sessions masquées), `page/app.js`
  (`GROUPS`, `renderList`, `nestChildren`).

## 1. Constat

Lu dans le dépôt le 05/12/2026, sur `main` (8a6e0b3).

**La liste se découpe par état, et seulement par état.** `GROUPS` (`page/app.js`) fixe dix groupes : à traiter,
brouillons à envoyer, empêchées, au travail, attente Teams, reprendront seules, remises à plus tard, inactives,
lanceur, fermées. `renderList` range chaque session dans le groupe de son état, puis trie dans le groupe (urgence ou
ancienneté, favoris d'abord). Un groupe se replie ; ce pli est gardé par le navigateur (`cc.collapsed`).

**Ce qui sert déjà à trier, et pourquoi ça ne suffit pas :**

- les **favoris** (★, `sessions-dashboard-favs.json`) remontent une session en tête de son groupe : un seul niveau,
  pas de nom ;
- les **tags** sont posés par le tagger, pas par l'utilisateur, et servent de filtre de recherche, pas de rangement
  visible ; `/api/tags` corrige un tag existant, il ne crée pas d'axe libre ;
- la **filiation** (`lineage.ts`, `nestChildren`) met une fille en retrait sous sa mère quand les deux sont dans le
  même groupe d'état. C'est la seule imbrication de la liste, et elle prouve que le rendu en retrait tient dans la
  boucle de 2 s ;
- le **masquage** retire une session fermée de la liste ; il ne classe rien.

**Il n'y a pas de sélection multiple dans la liste.** Les cases à cocher n'existent que dans des panneaux de la vue
d'ensemble (ménage des inactives, propositions en attente, redémarrage : `ovRow`, `ovCheck`).

**Les autres postes.** Une session d'un pair arrive dans l'état de ce pair (`peerItems`) ; d'après l'en-tête de
`peers.ts`, « favoris, tags, transcripts restent sur le poste qui porte la session », et seules les routes de
`PEER_POST` sont relayées. Un classement gardé sur le poste de la session demande donc une route relayée de plus et
une table de plus dans ce que `peerHost` garde d'un pair.

## 2. Existant réutilisable

- **Magasin** : `Lineage` (`lineage.ts`) est le bon modèle — une table id → valeur, élaguée à la lecture
  (`lineageKept`, pure), écrite d'un bloc (`setContentAtomic`), suivie à la passation (`#handoffFollow`).
- **Passation** : `#handoffFollow` (`http.ts`) recopie déjà favori, filiation, points ; le dossier s'y ajoute en une
  ligne.
- **Lancement d'une fille** : `/api/new` reçoit déjà `parent` (ou `reportTo`) ; c'est là que la fille prend le dossier
  de sa mère.
- **Rendu en retrait** : les classes `kid kid1…3` de `nestChildren`.
- **Boîte de saisie** : `formDialog` (utilisé par « Détacher un sujet »), et `ovRow`/`ovCheck` pour une liste à cocher.

## 3. Décisions

Questions posées à l'utilisateur le 05/12/2026 ; réponses entre guillemets. Le reste est décidé ici, avec sa raison.

1. **Un dossier n'est qu'un chemin posé sur une session** (« il naît et meurt avec ses sessions »). `Clients/Export`
   est une chaîne ; il n'y a pas d'objet dossier à créer, renommer ou supprimer. Plus aucune session dedans, ouverte
   ou fermée encore listée : il disparaît. Renommer un dossier, c'est reranger ses sessions (lot 3).
2. **Ranger : une action dans le détail et un rangement à plusieurs** (« menu + sélection »). Pas de glisser-déposer
   au premier lot. La liste n'ayant pas de sélection multiple, la « sélection » est une boîte qui liste les sessions
   avec une case à cocher (`ovRow`, `ovCheck`) plutôt qu'un mode de sélection ajouté à la liste : moins de code dans
   `renderList`, qui se redessine toutes les 2 s.
3. **Affichage : sous-titres imbriqués dans chaque groupe d'état** (« sous-titres imbriqués »). Dans « Au travail »,
   `Clients` puis `Export` en retrait, chacun avec son compteur et repliable. Les sessions sans dossier restent en tête
   du groupe, comme aujourd'hui. Un dossier ne s'affiche que dans les groupes où il a des sessions. Le pli d'un
   sous-titre est gardé par le navigateur, par groupe et par chemin (`cc.collapsed`, clé `g:<groupe>/<chemin>`).
4. **« À traiter » ne se découpe pas** (« étiquette seulement »). Il garde son ordre d'urgence, à plat ; chaque ligne
   rangée porte une étiquette 📁 du dossier. Rien d'urgent ne se cache sous un sous-titre replié. Le groupe
   « Lanceur » ne se découpe pas non plus : un run ou une passe n'est pas une session qu'on range.
5. **Le classement est gardé sur le poste de la session** (« sur le poste de la session »). Le geste est relayé à ce
   poste (`session-folder` ajouté à `PEER_POST`), et chaque page, de tout appareil, voit le même rangement. Fichier :
   `sessions-folders.json` dans le dossier d'état, table id de session → `{ path, at }`.
6. **Une fille prend le dossier de sa mère au lancement** (« oui, au lancement »), par ⑂, ↘ Déléguer ou `sd new` :
   `/api/new` avec `parent` recopie le chemin de la mère s'il en a un. Ensuite chacune vit sa vie. Une fille et sa mère
   dans le même dossier et le même groupe d'état se suivent en retrait comme aujourd'hui (`nestChildren` s'applique à
   l'intérieur d'un sous-titre).
7. **Passation** : la session neuve prend le dossier de l'ancienne (`#handoffFollow`), comme le favori. Un sujet
   détaché naît lui aussi dans le dossier de la session d'où il part, que la filiation l'enregistre comme fille ou
   non (à vérifier au lot 1 dans le chemin de `/api/detach`).
8. **Forme d'un chemin** : segments séparés par `/`, espaces autour retirés, segments vides supprimés ; 3 niveaux au
   plus (la profondeur que `nestChildren` sait dessiner) ; 40 caractères par segment, 120 en tout ; ni caractère de
   contrôle ni `\`. Chemin vide : la session sort de son dossier. La casse est gardée, mais `clients` et `Clients` sont
   le même dossier (le premier écrit l'emporte à l'affichage). Validation par une fonction pure, la même côté serveur
   et côté page (copie testée égale, comme `ROOM_ICONS`).
9. **Durée** : un classement est gardé tant que la session est ouverte ou listée parmi les fermées, et oublié 30 jours
   après son dernier geste quand la session n'est plus listée (même règle que la filiation). 2 000 entrées au plus.
10. **Recherche** : `dossier:` tapé dans la recherche liste les dossiers, `dossier:clients` filtre sur un dossier et
    ses sous-dossiers, comme `demandeur:`.
11. **Instance en lecture seule et page à distance sans droit d'écriture** : le dossier s'affiche, le geste est refusé
    (`canWrite`), comme le favori.

## 4. Lots proposés

### Lot 1 — ranger une session et voir les sous-titres

Apporte la valeur seul : on range ses sessions une par une et la liste les regroupe.

- Serveur : `folders.ts` (magasin sur le modèle de `lineage.ts` ; `folderPath`, `foldersKept`, pures), route
  `POST /api/session-folder` `{ id, path }` dans `ACTIONS` et dans `security.test.ts`, état `folders` (id → chemin) pour les
  sessions ouvertes et fermées listées. Suivi à la passation. Recopie à la fille dans `/api/new`.
- Page : action « 📁 Dossier… » dans le détail (champ avec les chemins existants proposés, `datalist`), sous-titres
  imbriqués dans `renderList` (`folderTree`, pure : groupe → arbre de chemins → lignes, sessions sans dossier en tête),
  étiquette 📁 dans « À traiter ».
- Sans réglage ni module : c'est du cœur, éteint de fait tant qu'aucune session n'est rangée.
- Tests : `folders.test.ts` (forme d'un chemin, élagage, passation, fille), `folders-page.test.ts` (`folderTree`,
  pli, « À traiter » à plat), `security.test.ts`.
- Recette : sur la démo (port libre, profil jetable), ranger trois sessions dans `A`, `A/B` et `C`, vérifier les
  sous-titres dans deux groupes d'état, le pli, l'étiquette dans « À traiter », la passation et une fille ⑂.

### Lot 2 — ranger plusieurs sessions d'un coup

- Page : depuis l'action « 📁 Dossier… », un lien « Ranger d'autres sessions ici » ouvre la liste à cocher des
  sessions ouvertes et fermées listées (titre, état, dossier actuel), cochées celles déjà dans ce dossier. Un envoi
  par session décochée ou cochée qui change, par `/api/session-folder` (pas de route de masse : quelques dizaines de sessions).
- Tests : la fonction pure qui calcule les changements à partir des cases.

### Lot 3 — les sessions des autres postes, et renommer un dossier

- Serveur : `session-folder` dans `PEER_POST` ; `peerHost` garde la table `folders` du pair ; la page range une session de pair
  par `/api/peer/<poste>/session-folder`.
- Page : sur un sous-titre, « Renommer » reranger toutes ses sessions (et ses sous-dossiers) vers le nouveau chemin,
  poste par poste ; ce qui échoue sur un poste injoignable est dit.
- Recherche `dossier:` (décision 10).
- Tests : `peers.test.ts` (route relayée), la fonction pure du renommage (préfixe de chemin, insensible à la casse).

## 5. Risques, et ce qu'on ne fera pas

- **Une liste plus haute.** Chaque sous-titre est une ligne de plus dans chaque groupe d'état. Atténué par le pli
  gardé par sous-titre ; à revoir à l'usage si un dossier s'étale sur cinq groupes.
- **Le même dossier replié dans un groupe et ouvert dans un autre** : voulu (le pli est par groupe), mais peut
  surprendre.
- **Un poste éteint** garde le rangement de ses sessions ; la page ne peut ni le lire ni le changer tant qu'il ne
  répond pas, comme pour tout ce qui reste sur le poste de la session.
- **Pas de glisser-déposer**, pas de dossier vide, pas d'ordre manuel des dossiers (ordre alphabétique), pas de
  couleur ni d'icône par dossier, pas de dossier dans la mosaïque. Pas de rangement automatique par dépôt, ticket ou
  tag : c'était l'autre voie, écartée par l'utilisateur.

## 6. Questions ouvertes

Aucune décision n'attend l'utilisateur pour le lot 1. À revoir après usage du lot 1 : faut-il afficher les dossiers
dans la mosaïque, et le glisser-déposer vaut-il son coût ?
