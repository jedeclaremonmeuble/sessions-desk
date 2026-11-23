# Cadrage — une proposition de prompt quand Claude Code n'en affiche pas

- **Sans ticket.** Origine : une session finie sur une question claire (« … Do you want me to commit and open the
  PR? ») dont la ligne 💡 est restée vide, et la question « est-ce une config ? ».
- Date : 23/11/2026. **Le lot 1 est fait** ; les lots 2 et 3 ne sont pas commencés.
- Voisins : `server/src/asks-judge.ts` (juge « attend l'utilisateur ? »), `server/src/usage.ts`
  (`promptSuggestionSetting`), `driver/src/ConScreen.cs` (`Suggestion`), `page/app.js` (`suggestionMode`,
  `renderSuggest`), `docs/ARCHITECTURE.md`.

## 1. Constat

### Ce n'est pas un réglage

La ligne 💡 ne montre que ce que Claude Code a écrit en gris dans son invite : le pilote le lit à l'écran
(`ConScreen.Suggestion`), le serveur ne génère rien. Sur la machine du constat, `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION`
vaut `true` dans le bloc `env` des réglages de Claude Code et dans l'environnement de la session. Ce réglage ne lève
que deux des refus ci-dessous.

### Quand Claude Code renonce à proposer

Lu dans le code de Claude Code 2.1.330 (code minifié, non documenté : la liste peut changer d'une version à l'autre).
À la fin d'un tour, il renonce dans chacun de ces cas, sans rien afficher :

| Raison interne | Cas | Levé par le réglage forcé ? |
|---|---|---|
| `unfocused` | **le terminal n'a pas le focus à la fin du tour** | non |
| `early_conversation` | moins de deux messages de l'assistant | non |
| `last_response_error` | le dernier message est une erreur d'API | non |
| `plan_mode`, `pending_permission`, `elicitation_active` | mode plan, permission ou question en attente | non |
| `rate_limit` | quota ni « allowed » ni en simple alerte (limite atteinte) | non |
| `rate_limit` | quota en alerte | **oui** |
| `not_user_started` | plus de 8 tours de suite sans personne devant le terminal | **oui** |
| `usage_credits` | tour facturé en crédits supplémentaires | non |
| `cache_cold` | dernier appel avec plus de 10 000 jetons hors cache | non |
| `empty`, `tool_call` | le modèle se tait (consigne : se taire si la suite n'est pas évidente) ou appelle un outil | non |
| filtres | proposition de plus de 12 mots, de 100 caractères, en plusieurs phrases, évaluative… | non |

La première ligne explique l'usage de sessions-desk : on regarde la page, pas le terminal. Un tour qui finit pendant
que la fenêtre du terminal est en arrière-plan ne reçoit aucune proposition, et rien n'est regénéré quand le focus
revient.

### Le cas de la capture

Un seul prompt, un tour de 8 min 35, 128 messages de l'assistant, dernier appel presque entièrement en cache
(2 jetons en entrée, 949 en sortie), pas d'erreur, pas de mode plan. Les refus `early_conversation`, `cache_cold`,
`last_response_error` et `plan_mode` sont donc écartés. Claude Code a écrit son résumé d'absence trois minutes après
la fin du tour : le terminal n'avait pas le focus. **Cause probable : `unfocused`.** Non prouvée — Claude Code ne
journalise pas la raison sur le disque ; un silence du modèle reste possible.

### Ce que ça pèse

Journal des envois d'une machine, du 14/11 au 23/11/2026 (9 jours) :

- 2 065 envois depuis la page, dont **582 propositions acceptées (28 %)** ;
- 194 fermetures, et environ 316 réponses courtes tapées à la main (40 caractères au plus), dont 85 fois « go »
  seul, puis « go merge », « envoie », « go les 2 »… : la réponse qu'une proposition aurait dû porter.
- Juge « attend l'utilisateur ? » : 210 « oui » sur les 400 derniers verdicts.

Biais : une seule machine ; les réponses courtes tapées ne sont pas toutes des cas sans proposition (le journal ne
dit pas si une proposition était à l'écran au moment de l'envoi) ; la part de tours finis sans proposition n'est pas
mesurée — le lot 1 la rend mesurable.

## 2. Existant

- **Juge `asks-judge.ts`.** À chaque fin de tour d'une session ouverte, un petit modèle lit les 1 200 derniers
  caractères du dernier message et dit qui doit agir (`utilisateur`, `tiers`, `personne`). Un appel par (session,
  fin de message), en arrière-plan, deux à la fois, verdict gardé en mémoire et sur disque. Serveur en écriture
  seulement, pas pendant les tests.
- **Envoi d'une proposition.** `Actions.send(…, suggested = true)` relit la proposition à l'écran et refuse si elle
  a disparu ou changé. Un texte tapé part par le même chemin sans cette vérification, et l'envoi est refusé si
  l'invite n'est pas vide.
- **Page.** `suggestionMode` explique l'absence de proposition par le quota seulement.

## 3. Décisions

1. **Périmètre : les sessions qui attendent l'utilisateur.** (Décidé le 23/11/2026.) Seulement quand le juge répond
   `utilisateur`. Un compte rendu fini reste sans proposition : la suite n'est pas dans la fin du message.
2. **Même appel que le juge.** Le juge rend, en plus de `qui`, la réponse la plus probable. Aucun appel de plus,
   aucun réglage de plus, aucune route de plus. `ASK_PROMPT_VERSION` passe à 4 (les verdicts en cache sont rejoués).
3. **Geste : envoi direct, proposition marquée.** (Décidé le 23/11/2026.) Mêmes gestes que la ligne 💡 : ▶ l'envoie,
   la touche `p` la recopie dans la zone de réponse. Une marque (💭) et une infobulle disent qu'elle vient du petit
   modèle et de la seule fin du message. Elle part comme un texte tapé (rien à relire à l'écran), et le serveur la
   refuse si le verdict a changé entre-temps.
4. **La proposition de Claude Code passe devant.** Dès qu'il y en a une à l'écran, c'est elle qui est montrée et
   envoyée. Celle du juge ne sert que si l'écran n'en porte pas.
5. **Mêmes règles de forme que Claude Code** : 2 à 12 mots, une seule phrase, ni question ni formule de politesse,
   dans la langue et le style du dernier prompt de l'utilisateur (donné au modèle avec la fin du message). Hors
   règles, ou réponse non évidente : pas de proposition. Le filtre est une fonction pure, testée.
6. **Trace.** L'envoi note `guessed: true` dans le journal des envois, pour comparer au bout d'une semaine le taux
   d'acceptation des deux origines.

## 4. Lots

**Lot 1 — proposition de repli.** Apporte la valeur seul.
- `server/src/asks-judge.ts` : consigne et lecture de la réponse (`reponse`), filtre de forme, version 4.
- `server/src/state.ts` : le dernier prompt de l'utilisateur est passé au juge ; `askVerdict` porte la proposition.
- `page/app.js` : choix de la proposition montrée (fonction pure : écran d'abord, sinon juge), marque, touche `p`,
  champ `guessed` à l'envoi. `server/src/actions.ts` : `guessed` dans le journal.
- Pas de réglage, pas de migration, pas de route. Tests : consigne, lecture, filtre, choix côté page.
- Recette : une session finie sur une question, terminal en arrière-plan → la ligne 💡 marquée apparaît, `p`
  l'envoie ; terminal au premier plan → la proposition de Claude Code est montrée à la place.

**Lot 2 — mesurer et expliquer.** Après une semaine : taux d'acceptation `guessed` contre `suggested`, part des
tours sans proposition. Ligne d'explication dans la page quand le quota n'est pas en cause.

**Lot 3 — à explorer, non engagé : la cause.** Faire croire à Claude Code que son terminal a le focus à la fin du
tour (séquence de prise de focus tapée par le pilote) rendrait la proposition d'origine, faite avec toute la
conversation. À essayer à part : cela change aussi ses notifications et son résumé d'absence.

## 5. Risques et ce qu'on ne fera pas

- **Une réponse devinée part en un clic.** Le modèle ne lit que la fin du message : « go » sur une question à
  plusieurs options serait faux. Parades : la marque, le filtre, et la consigne de se taire quand le choix n'est pas
  évident. Si le taux d'acceptation du lot 2 est faible, passer au pré-remplissage.
- **Quota.** Aucun appel de plus, quelques jetons de sortie en plus par verdict.
- **Dépendance à une liste non documentée.** Le tableau des refus sert à comprendre ; le lot 1 n'en dépend pas : il
  regarde seulement si l'écran porte une proposition.
- Pas de proposition pour les sessions qui n'attendent personne, pas de second modèle, pas de lecture de toute la
  conversation.

## 6. Questions ouvertes

Aucune ne bloque le lot 1.
- Lot 3 : à tenter ou non, une fois le lot 2 mesuré (à décider par le mainteneur).
