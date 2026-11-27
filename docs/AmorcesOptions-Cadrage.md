# Cadrage — des options à choisir sur une amorce de « Nouvelle session »

- **Sans ticket.** Origine : l'amorce d'un flux de travail fourni par le dépôt pose aujourd'hui une suite d'arguments
  fixe en tête du premier message. Changer un seul réglage (moins de questions, un autre périmètre) demande de
  retaper l'option à la main, en connaissant son nom et ses valeurs. Le besoin : choisir ces réglages d'un clic, et
  pouvoir brancher plus tard un autre flux du même genre par la seule configuration.
- Date : 27/11/2026. **Le lot 1 est fait** (`Starter.options` et `parseStarterOptions` dans `server/src/commands.ts` ;
  `page/app.js`, section « Options d'une amorce » ; `server/test/commands.test.ts`, `server/test/page-pure.test.ts`).
- Voisins : `README.md` (ligne `newSession.starters`) ; `server/src/commands.ts` (`Starter`, `parseStarters`) ;
  `server/src/branch-commands.ts` ; `server/src/config.schema.json` ; `page/app.js` (section « Amorces du formulaire
  « Nouvelle session » », `withCommand`, `branchProposal`, `launchNew`).

## 1. Constat

Lu dans le dépôt sur `main` le 27/11/2026 et sur la configuration d'un poste.

**Une amorce est un bouton qui pose une commande en tête du premier message.** Ses clés : `label`, `command`, `hint`,
`newBranch` (la commande vient du dépôt, la session part d'une branche neuve) et `args` (une chaîne de 200 caractères
au plus, posée telle quelle après la commande). Huit amorces au plus, une seule par commande.

**`args` est une chaîne fixe.** Sur le poste observé, une seule amorce en porte une : deux options d'un flux de
travail, écrites à la suite. Le flux en question en accepte une quinzaine ; quatre servent à régler la longueur d'un
passage (profondeur des questions, périmètre, deux cérémonies à couper ou non). Pour en changer une, la personne
édite le texte du message.

**Le serveur ne connaît pas les arguments.** Il lit la configuration, la sert à la page (`/api/commands`) et, au
lancement, ne regarde que la commande qui ouvre le message (`branchStarterOf`) pour exiger une branche. Tout le
reste se passe dans la page : `withCommand` écrit le début du message, `branchProposal` retire `args` avant de
proposer un nom de branche.

**Deux défauts de l'existant touchent ce sujet.**

- Changer d'amorce retire la commande précédente mais laisse ses arguments : `withCommand` ne coupe que le nom de la
  commande. Les options de la première amorce se retrouvent derrière la seconde.
- Une seule amorce par commande (`parseStarters` écarte les doublons) : on ne peut pas tenir deux préréglages du même
  flux.

**Ce qui a été vérifié à l'usage.** Une session lancée par l'amorce, avec ses deux options placées avant le besoin,
a bien démarré le flux : celui-ci a lu la ligne et posé sa première question. Il n'a pas été vérifié que chaque
option a produit son effet dans le flux.

**Volume.** Un poste, une amorce avec arguments, un flux. C'est une hypothèse d'usage, pas une mesure : le bouton est
en service depuis la veille.

## 2. Décisions

Les quatre premières sont celles du propriétaire du poste (27/11/2026). Les suivantes en découlent.

1. **Des groupes de boutons, un par option.** Au clic sur une amorce qui a des options, une ligne par option
   apparaît sous les amorces, sur le modèle du choix du modèle : un libellé, puis ses valeurs, une seule active. Le
   début du message se réécrit à chaque clic et reste modifiable à la main. Écartés : plusieurs boutons préréglés
   pour la même commande (un bouton par combinaison), et le mélange des deux.
2. **La valeur de départ est celle de la configuration**, à chaque ouverture du formulaire. Le navigateur ne retient
   pas le dernier choix : deux lancements identiques donnent le même message.
3. **Les options se décrivent dans `config.json` du poste**, sous l'amorce. Ajouter un flux, c'est ajouter un bloc de
   configuration. Le dépôt qui fournit le flux ne décrit rien.
4. **Premier contenu : quatre options** pour l'amorce du flux de travail du poste — profondeur, périmètre,
   apprentissages, capteurs. Les autres options du flux restent tapables dans le message.
5. **Une valeur est un morceau de texte, pas un drapeau.** Chaque valeur porte son libellé et le texte exact à poser
   (`--depth minimal`, `--no-review`, `mode=rapide`, ou rien). Sessions Desk ne suppose aucune syntaxe : c'est ce qui
   rend la clé utilisable pour un autre produit sans code. Une valeur au texte vide signifie « laisser le flux
   décider ».
6. **`args` reste**, comme partie fixe posée avant les morceaux des options. Une configuration existante continue de
   fonctionner sans retouche.
7. **La page réécrit un début qu'elle sait relire, jamais un texte retouché.** Elle ne garde rien en mémoire : à chaque
   clic et à chaque frappe, elle relit le début du message (commande, `args`, puis une valeur par option, dans
   l'ordre). Un clic sur une valeur le réécrit s'il se relit. Si la personne l'a retouché au point qu'il ne se relit
   plus, aucune valeur n'est marquée, le clic n'écrit rien et le dit ; effacer le début puis recliquer l'amorce le
   repose. Recliquer l'amorce sur un début lisible remet ses valeurs de départ.
8. **Changer d'amorce retire tout le début écrit**, arguments et options compris. Le premier défaut du constat est
   corrigé par la même mécanique.
9. **Le nom de branche proposé ignore tout le début écrit**, pas seulement `args`.
10. **Un brouillon ne retient pas les choix : il n'en a pas besoin.** Il garde le texte du message, où ils figurent.
    À la réouverture, les groupes relisent ce texte et marquent les valeurs qu'il porte.
11. **Le serveur ne change que de lecture** : validation de la clé, schéma, service à la page. Le lancement n'est pas
    touché.

### Forme de la configuration

```json
{
  "label": "Workflow",
  "command": "/my-workflow",
  "newBranch": true,
  "options": [
    { "label": "Profondeur", "default": "minimal", "choices": [
      { "label": "minimal", "text": "--depth minimal" },
      { "label": "standard", "text": "--depth standard" },
      { "label": "complète", "text": "--depth comprehensive" } ] },
    { "label": "Périmètre", "default": "auto", "choices": [
      { "label": "auto", "text": "" },
      { "label": "feature", "text": "--scope feature" },
      { "label": "bugfix", "text": "--scope bugfix" } ] }
  ]
}
```

Bornes : 6 options par amorce, 8 valeurs par option, libellé de 40 caractères, texte de 80, sans caractère de
contrôle. `default` nomme le libellé d'une valeur ; absent ou inconnu : la première. Deux valeurs d'une même option ne
portent ni le même libellé ni le même texte : la seconde est ignorée, car la relecture du message ne les
distinguerait pas. Une option sans libellé ou sans valeur valide est écartée ; le schéma signale une clé manquante
ou mal typée, pas une liste de valeurs vide.

## 3. Lots

**Lot 1 — options d'une amorce, par configuration.** Apporte seul toute la valeur demandée.

- Serveur : `Starter.options` et sa lecture dans `parseStarters` ; `config.schema.json` ; `config.example.json`.
- Page : groupes de boutons sous les amorces ; composition et réécriture du début (décisions 7 à 9).
- `README.md` : ligne `newSession.starters`.
- Tests : lecture de la clé et de ses bornes ; fonctions pures de la page (composition, remplacement, changement
  d'amorce, proposition de branche).
- Recette : sur un port de recette, dans le navigateur — cliquer l'amorce, changer chaque option, changer d'amorce,
  retoucher le début à la main puis cliquer, lancer une session et lire le premier message reçu.
- Sur le poste : remplacer `args` de l'amorce par les quatre options de la décision 4. Défauts : profondeur
  minimale, périmètre laissé au flux, apprentissages coupés, capteurs laissés au flux.
- Ni drapeau ni migration.

**Lot 2 — options décrites par le dépôt.** À ne faire que si un second poste ou un second flux le demande. Le dépôt
qui fournit le flux décrirait ses options dans son dossier `.claude`, lues sur la branche de base comme la présence
de la commande l'est déjà (`branch-commands.ts`). La configuration du poste garderait le dernier mot.

## 4. Risques, et ce qu'on ne fera pas

- **Une option que le flux n'accepte pas.** Sessions Desk pose du texte ; il ne sait pas si le flux le comprend. La
  recette du lot 1 lit le premier message et la première réponse du flux, rien de plus.
- **Hauteur du formulaire.** Six options ajoutent six lignes. Les groupes n'apparaissent que pour l'amorce active.
- **Texte posé dans un message.** La valeur vient de la configuration du poste, comme `args` aujourd'hui ; la clé
  suit les mêmes règles d'édition depuis la page que `newSession.starters`.

On ne fera pas : mémoire du dernier choix ; option à saisie libre (le message sert à cela) ; option qui dépend d'une
autre ; plusieurs amorces pour la même commande ; contrôle des valeurs contre le flux.

## 5. Questions ouvertes

Aucune ne bloque le lot 1.

- Lot 2 : à rouvrir quand un second poste ou un second flux se présente. La réponse dit si la description des
  options quitte la configuration du poste.
