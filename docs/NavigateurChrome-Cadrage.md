# Cadrage — savoir si Chrome est pilotable, et lequel une session pilote

- **Sans ticket.** Origine : la ligne de signaux dit si les outils en ligne de commande du poste sont connectés (un
  nuage, un hébergeur de code), mais rien sur le navigateur Chrome que les sessions pilotent par l'extension pour
  dérouler une recette. Et quand plusieurs ordinateurs ont un Chrome connecté au même compte, on ne sait ni lequel
  une session pilote, ni où il se trouve.
- Date : 28/11/2026. **Le lot 1 est fait** (`server/src/connections.ts`, sonde « chrome » ; `signalsView` dans
  `page/app.js`). **Le lot 2 aussi** (`server/src/browser.ts` ; `browserLine`, `browserTag` dans `page/app.js`), avec
  un écart : une session arrêtée n'est plus signalée dès que l'utilisateur lui a envoyé un prompt, pour qu'un refus
  vu et laissé de côté ne reste pas affiché jusqu'à la fermeture de la session. **Le lot 3 aussi** (`pairedBrowser`
  dans l'état, `browserPlace` dans `page/app.js`), sur une base plus modeste que prévu : voir H1, section 6.
- Voisins : `docs/ARCHITECTURE.md` (« Where a session's status comes from » pour les serveurs MCP, « The page » pour
  la ligne de signaux), `server/src/connections.ts`, `server/src/mcp.ts`, `signalsView` dans `page/app.js`, le
  README (« Sign-in of command-line tools »).

## 1. Constat

Lu dans le dépôt et mesuré sur un poste le 28/11/2026.

**La ligne de signaux sait interroger une commande, pas Chrome.** Le module `connections` lance, pour chaque entrée
de la configuration, la commande `check` qui répond « suis-je connecté ? » par son code de sortie ; une case par
outil (`signalsView`), une notification quand une connexion se perd. Aucune commande ne répond à cette question
pour l'extension Chrome.

**Les serveurs MCP d'une session sont déjà suivis, mais sans le navigateur.** `mcp.ts` reconstitue depuis le
transcript quels serveurs sont connectés ; `claude-in-chrome` y figure parmi les serveurs intégrés. Ses outils
sont annoncés même quand aucun navigateur ne répond : « connecté » ne dit donc pas « pilotable ».

**Ce que les transcripts d'un poste disent, sur un mois** (du 27/10 au 28/11/2026, 2 878 transcripts lus, sessions
de ce poste seulement) :

| Mesure | Valeur |
|---|---|
| Sessions qui ont piloté Chrome | 326 |
| Sessions arrêtées par « plusieurs navigateurs connectés à ce compte, aucun choisi pour cette session » | 16 |
| Sessions arrêtées par « l'extension n'est pas connectée » | 17 |
| Demandes de choix dans Chrome (`switch_browser`) | 25, dont 6 sans réponse dans le délai |
| Choix direct par identifiant (`select_browser`) | 4 |
| Listes de navigateurs demandées (`list_connected_browsers`) | 22 lues : 12 vides, 10 à un seul navigateur |

Une session sur dix environ bute donc sur le navigateur avant de pouvoir commencer.

**Ce que la liste des navigateurs donne, et ne donne pas.** Chaque navigateur a un identifiant stable
(`deviceId`), un nom, un système, l'heure de connexion, `isLocal` et `inUse`. Deux identifiants distincts ont été
vus sur le mois, tous deux sous le même système et tous deux `isLocal` : ce champ dit « même système que ce
poste », pas « ce poste ». Dans la liste, le nom est générique (« Browser 1 ») ; un nom libre n'apparaît que dans la
réponse d'un choix fait depuis Chrome. Le champ `onThisComputer`, que la description de l'outil annonce, était
absent des dix listes lues. **Rien, dans ce que reçoit une session, ne dit sur quel ordinateur est un navigateur.**

**Ce que le poste sait sans passer par une session.**

- Sous Windows, un tube nommé `claude-mcp-browser-bridge-<utilisateur>` existe tant qu'un Chrome de ce poste fait
  tourner l'extension (son hôte de messagerie native le tient). Sa présence se lit sans s'y connecter.
- `.claude.json` porte `chromeExtension.pairedDeviceId` et `pairedDeviceName` : le navigateur auquel Claude Code
  de ce poste s'est apparié. Sur le poste mesuré, c'est l'identifiant du seul navigateur connecté, local.

**Ce que le poste ne sait pas.** La liste des navigateurs connectés au compte n'est servie qu'aux outils MCP d'une
session. Le serveur n'a pas de session : il ne peut pas la demander.

Biais et manques : un seul poste mesuré, un seul navigateur connecté au moment de la mesure ; le cas « deux
ordinateurs allumés » n'a été vu que par ses messages d'erreur. Deux **hypothèses** restent à vérifier (section 6) :
que `pairedDeviceId` est bien l'identifiant du Chrome **de ce poste**, et où se trouve l'équivalent du tube nommé
hors de Windows.

## 2. Existant

- `ConnectionsProbe` (`connections.ts`) : cadence, état gardé, `since`, vue envoyée dans `/api/state`. Une case de
  plus s'y ajoute sans nouvelle boucle.
- `McpScan` (`mcp.ts`) lit déjà chaque transcript ouvert, ligne à ligne, par une lecture partagée (`LineTap`).
  `mcpDown` remonte déjà dans l'état les serveurs tombés d'une session, et `signalsView` les réunit en une case 🔌.
- Les autres postes du propriétaire (`peers`) échangent déjà leur état ; chacun a sa case 🖧.
- Une session arrêtée par « plusieurs navigateurs » pose une question à l'utilisateur : la page la montre déjà
  comme tout dialogue. Rien ne dit en revanche laquelle des options est le Chrome du poste.
- Aucune tentative passée sur ce sujet dans le dépôt.

## 3. Décisions

Prises avec l'utilisateur le 28/11/2026 (1 à 3), puis celles qui en découlent (4 à 9).

1. **Le bon navigateur est toujours celui du poste où tourne la session.** Une session qui pilote le Chrome d'un
   autre poste est une erreur, pas un choix : la page la signale en rouge.

2. **Le poste d'un navigateur se déduit tout seul.** Chaque poste où tourne sessions-desk publie l'identifiant de
   son Chrome ; la page traduit un identifiant en nom de poste. Rien à nommer à la main dans l'extension. *Limite
   acceptée : un ordinateur sans sessions-desk reste « poste inconnu ».*

3. **La page montre, elle n'agit pas.** Elle ne choisit pas de navigateur à la place d'une session et ne lui écrit
   rien. On répond à la session comme aujourd'hui. *Raison : aucun risque de faire agir une session sur un
   navigateur par erreur.*

4. **La case « Chrome » dit une chose : un Chrome de CE poste fait tourner l'extension.** Pas « le compte est
   connecté », que le poste ne peut pas savoir (constat). L'infobulle le dit en toutes lettres.

5. **Chrome fermé n'est pas une panne.** Case orange « fermé », jamais rouge, et **aucune notification** : on ferme
   Chrome tous les soirs. *Raison : la notification du module `connections` vaut pour une connexion qui expire
   sans prévenir.*

6. **La case est une entrée de `modules.connections`**, avec `"probe": "chrome"` à la place de `check` : une seule
   liste, un seul ordre des cases, éteinte par défaut comme les autres. Pas de `login`. *Raison : pas de nouveau
   module ni de nouvelle clé de premier niveau pour une case.* Hors de Windows, tant que l'hypothèse n'est pas
   levée, l'entrée est acceptée et la case dit « non pris en charge sur ce système ».

7. **Le serveur ne se connecte ni au tube, ni au pont du compte, et ne lit pas le profil de Chrome.** Il regarde
   si le tube existe et lit deux champs de `.claude.json`, déjà lu pour les dossiers de confiance et MCP.
   *Raison : format non documenté ; se brancher dessus pourrait gêner une recette en cours.*

8. **Ce qu'une session pilote se lit dans son transcript**, comme les serveurs MCP : le dernier résultat utile
   d'un outil de navigateur donne `choisi` (nom, et identifiant s'il est connu), `à choisir` (plusieurs
   navigateurs, aucun choisi), `absent` (extension non connectée) ou `sans réponse`. État du dernier appel, pas
   de l'instant : même réserve que pour MCP, écrite dans l'infobulle.

9. **Deux signes font une session « au mauvais endroit »**, sans rien demander au compte : (a) l'identifiant
   qu'elle pilote est celui d'un autre poste connu ; (b) elle pilote Chrome avec succès alors que la case du poste
   dit « fermé » — c'est le cas silencieux, un seul navigateur connecté, ailleurs, pris d'office.

## 4. Lots proposés

Aucun n'ajoute de dépendance ni de migration. Chacun : `npm run typecheck` et `npm test` dans `server/`, puis une
pull request ; fusionner, c'est livrer aux postes en mise à jour automatique.

### Lot 1 — la case « Chrome » du poste

- **Serveur** : `connections.ts` — `parseConnections` accepte une entrée `{ "id", "label", "icon", "probe":
  "chrome" }` (`check` et `probe` s'excluent) ; une sonde pure pour l'essentiel (liste des tubes → présent ou
  non), passée par la même cadence, une fois par minute ; la vue gagne `kind` et, pour Chrome, le nom du
  navigateur apparié. Pas de `lost` pour cette sorte (décision 5).
- **Page** : `signalsView` — vert `✓`, orange « fermé », gris « non pris en charge » ; l'infobulle dit ce que la
  case prouve et ne prouve pas, et le navigateur apparié. Clic : rien.
- **Réglage** : `modules.ts` (commentaire), `config.schema.json`, `config.example.json`, README. `PROTECTED`
  inchangé (`modules.connections` y est déjà). Relu à chaud, comme le reste de la liste.
- **Tests** : `parseConnections` (entrée `probe`, les deux à la fois, sorte inconnue), la sonde avec une liste de
  tubes simulée, `signalsView` dans le test de page des signaux.
- **Recette** : sur un poste Windows, ajouter l'entrée, voir la case verte ; fermer Chrome, la voir passer à
  « fermé » en une minute sans notification ; rouvrir, la voir revenir.
- **Valeur seule** : oui. C'est la case demandée à côté des autres.

### Lot 2 — ce que chaque session pilote

- **Serveur** : un abonné de plus à la lecture partagée des transcripts. Il retient les identifiants des appels
  aux outils de navigateur et ne décode que les lignes de résultat qui les portent — un résultat de capture
  d'écran pèse lourd, on ne le décode pas. L'état d'une session gagne `browser` : `{ state, name, deviceId, at }`.
- **Page** : dans la fiche de la session, sur la ligne `claude-in-chrome` de la section MCP : « pilote <nom> »,
  « navigateur à choisir », « extension non connectée ». Dans la ligne de signaux, la case « Chrome » compte les
  sessions arrêtées (`à choisir`, `absent`) et un clic ouvre la première, comme la case 🔌. Signe (b) de la
  décision 9 : la session passe en rouge, « pilote un Chrome qui n'est pas celui de ce poste ».
- **Tests** : la lecture du transcript sur des lignes fictives (les quatre états, un `/compact`, un choix qui suit
  un refus), le filtre des lignes lourdes, `signalsView`.
- **Recette** : serveur de démonstration avec un transcript fictif par état ; puis, sur un poste, une session qui
  ouvre un onglet de test et sa fiche qui le dit.
- **Valeur seule** : oui, même avec un seul ordinateur : les 33 sessions arrêtées du mois se voient d'un coup d'œil.

### Lot 3 — sur quel poste est un navigateur

- **Serveur** : l'état d'un poste publie l'identifiant de son Chrome (`pairedDeviceId`, hypothèse H1). Rien d'autre
  ne change dans l'échange entre postes.
- **Page** : une table identifiant → poste, faite de l'état d'ici et de celui des `peers`. La fiche d'une session
  dit « pilote le Chrome de <poste> » ; rouge si ce n'est pas le sien (signe (a) de la décision 9). Quand une
  session pose la question du choix, l'option dont l'identifiant est celui du poste porte « ce poste ».
- **Tests** : la table (deux postes, un identifiant inconnu, un poste injoignable), l'annotation des options.
- **Recette** : deux postes allumés, Chrome ouvert sur les deux ; lancer une session qui pilote Chrome sur chacun
  et vérifier le nom de poste affiché, puis l'option « ce poste » dans la question du choix.
- **Dépend de** : H1 vérifiée, et du lot 2.

## 5. Risques, et ce qu'on ne fera pas

- **Formats non documentés** (nom du tube, champs de `.claude.json`, texte des messages d'erreur) : une mise à
  jour de Claude Code peut les changer. Comme pour MCP : une lecture qui ne reconnaît rien rend « inconnu »,
  jamais une erreur ; les textes reconnus sont réunis en un seul endroit, testés sur des exemples.
- **Vert ne veut pas dire pilotable.** L'extension peut tourner sans être connectée au compte. Le lot 2 rattrape
  ce cas par les sessions (`absent`).
- **Deux profils Chrome sur un poste** tiennent le même tube : la case reste verte tant qu'il en reste un, et le
  lot 3 ne connaît qu'un identifiant par poste. Le second profil serait « poste inconnu ».
- **État daté.** Ce qu'une session pilote est connu à son dernier appel ; un Chrome fermé depuis ne se voit que
  par la case du poste.
- **On ne fera pas** : choisir ou changer le navigateur d'une session depuis la page (décision 3) ; interroger le
  pont du compte ; notifier la fermeture de Chrome ; renommer les navigateurs ; lire le profil de Chrome.

## 6. Questions ouvertes

Aucune décision n'attend. Deux vérifications techniques, avant le lot qu'elles conditionnent :

| | À vérifier | Qui | Ce que la réponse change |
|---|---|---|---|
| H1 — **levée le 28/11/2026 : c'est le dernier navigateur choisi**, celui qu'une session prend d'office (l'outil le dit : « the one picked last and will be used »). Aucun autre fichier du poste ne porte l'identifiant de son propre Chrome (cherché hors transcripts). Le lot 3 parle donc de navigateur « apparié à un poste », pas « situé sur un poste », et signale deux postes appariés au même navigateur. | `pairedDeviceId` est-il l'identifiant du Chrome de CE poste, ou le dernier navigateur choisi par Claude Code, où qu'il soit ? À lire sur un second poste, les deux Chrome ouverts, après un choix croisé. | Le propriétaire, sur son second poste | Faux : le lot 3 n'a pas de source pour « mon Chrome ». Il faudrait alors la demander à une session, ou s'en tenir au signe (b). |
| H2 | Hors de Windows, quel fichier joue le rôle du tube nommé ? | Qui a un poste macOS ou Linux avec l'extension | Tant que c'est inconnu, la case y dit « non pris en charge ». |
