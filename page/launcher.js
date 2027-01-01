// LANCEUR — la partie de la page propre au module « launcher » : un orchestrateur extérieur qui lance des sessions
// sans terminal, ses demandes, leurs runs, leurs cartes, les ordres qu'on lui donne. Le serveur ne sert ce fichier que
// si le module est allumé ; sinon il sert launcher-off.js, qui définit à vide ce que le cœur (app.js) appelle d'ici.
// Chargé APRÈS app.js et AVANT start.js : il lit les aides du cœur, et le cœur ne l'appelle qu'une fois tout chargé.
// Aucune forme de référence de ticket n'est écrite ici : refOf et citedIds passent par le module « tickets ».

// ── « Écarter » une demande du lanceur : sa tuile quitte la mosaïque SANS toucher à la demande (ni ordre au lanceur,
// ni clôture, ni message au demandeur), jusqu'à ce que ce qui t'attend change : nouveau run, nouvelle étape, nouvelle
// pastille (carte ajoutée ou répondue). Une session a « Vu » (acquittée par le serveur) ; une demande n'avait rien, et un
// « dev abandonné » réglé autrement restait affiché jusqu'à minuit. Retenu dans ce navigateur (toutes ses fenêtres).
// runSeenSig et mosaicUnseen sont PURES (testées par server/test/mosaic-page.test.ts).
function runSeenSig(it) {
  const r = (it && it.run) || {}, v = r.view || {};
  return [r.at || 0, v.stage || '', it && it.todo ? it.todo.kind + '|' + it.todo.text : ''].join('|');
}
// Les demandes écartées dont rien n'a changé sont masquées (hidden : mosaicTiles les saute) ; les autres passent telles quelles.
function mosaicUnseen(items, seen) {
  return (items || []).map(it => it && it.kind === 'run' && it.todo && seen && seen[it.key] === runSeenSig(it) ? { ...it, hidden: true } : it);
}
const RUN_SEEN_KEY = 'cc.runSeen';
const runSeenRead = () => { try { const o = JSON.parse(localStorage.getItem(RUN_SEEN_KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; } };
// Écarter la tuile ; seules restent notées les demandes encore « à toi » (le reste ne sert plus).
function mosaicDismiss(it) {
  const seen = runSeenRead(), live = new Set(allItems().concat(runGroup().aside).filter(x => x.kind === 'run' && x.todo).map(x => x.key)), keep = {};
  for (const k of Object.keys(seen)) if (live.has(k)) keep[k] = seen[k];
  keep[it.key] = runSeenSig(it);
  sharedSet(RUN_SEEN_KEY, JSON.stringify(keep));
  runSeenChanged();
}
// Remettre une demande écartée parmi celles qui t'attendent.
function runUndismiss(it) {
  const seen = runSeenRead(); delete seen[it.key];
  sharedSet(RUN_SEEN_KEY, JSON.stringify(seen));
  runSeenChanged();
}
function runSeenChanged() { if (!data) return; if (mosaicMode) renderMosaic(); else { renderList(); if (launchMode) renderLauncher(); } }
// Écartée dans une autre fenêtre (la mosaïque sur l'autre écran) : la retirer ici aussi.
addEventListener('storage', e => { if (e.key === RUN_SEEN_KEY) runSeenChanged(); });
// ── Tuile d'une demande du lanceur : de quoi décider sans l'ouvrir. L'état de livraison et les cartes sont déjà dans
// l'état reçu ; seul le ticket (/api/launcher/hd, gardé 5 min) se lit, UN À LA FOIS, à l'ouverture de la mosaïque —
// jamais six lectures de front. La note du run n'y est pas : elle prenait la tuile entière, elle se lit dans le détail.
// En lecture seule : les ordres au lanceur restent dans le détail, avec leurs confirmations.
// mosaicCardRows est PURE (testée par server/test/mosaic-page.test.ts).
// Une carte (cardForm) → ses questions en clair : le texte posé (à défaut son intitulé) et les libellés des options,
// la recommandée d'abord, marquée.
function mosaicCardRows(form) {
  return ((form && form.questions) || []).map(q => ({ text: q.question || q.header, options: (q.options || []).map(o => (o.recommended ? '★ ' : '') + o.label) }));
}
// Ce qu'il manque aux tuiles du lanceur : une lecture de ticket au plus à la fois ; chaque réponse redessine la
// mosaïque, qui demande la suivante.
function mosaicRunReads(tiles) {
  for (const t of tiles) if (t.kind === 'run' && !Object.values(hdInfo).some(c => c.loading)) hdWant(t.it.run.hd);
}
// La tuile d'une demande, dans le cadre que mosaicTile (cœur) a préparé : titre, sous-titre, corps, « Écarter ».
function mosaicRunTile(t, node, head, title, sub, bs) {
  const it = t.it;
  title.append('🤖 ' + label(it));
  sub.append(el('span', 'todo ' + it.todo.kind, t.pill), ' ', el('span', 'mwhen'));
  { const x = runTrackTagEl(it, 'tag'); if (x) sub.append(' ', x); }
  const body = el('div', 'mbody mrun'), r = it.run, vw = viewOf(it), wait = requestWait(it);
  // Ordre en route sur cette demande (donné ici ou dans une autre fenêtre) : la même ligne qu'en tête du bloc « Piloter ».
  { const p = tileOrder(String(r.hd)); if (p) body.append(pendingLine(p, true)); }
  // Où en est la demande, comme en tête du détail : conclusion du diagnostic, PR, livraison.
  const withPr = it.pr ? it : (it.runs || []).find(x => x.pr);
  const ds = closedOf(it) === 'dropped' ? null : deliveryState(vw.band, vw.stage, withPr ? withPr.pr : null, pendingDelivery(it.runs, wait), vw.fixKinds, flagsNamed(vw.fixFlags, vw.flags), settingsDue(vw.flags));
  if (ds) body.append(el('div', 'dstate ' + ds.look, ds.text));
  { const oc = closedOf(it) === 'dropped' ? null : openAtDelivery(vw.band, it.cards); if (oc) body.append(el('div', 'dstate cards', oc.text)); }
  if (wait && wait.detail) body.append(el('div', 'mline', T('Demande : ', 'Request: ') + wait.detail));
  // Les cartes : la question posée et ses options, en lecture (la réponse se donne dans le détail).
  for (const c of it.cards || []) {
    const f = cardForm(c); body.append(el('div', 'mcard', f.title));
    for (const q of mosaicCardRows(f)) {
      body.append(el('div', 'mq', q.text));
      if (q.options.length) { const ul = el('ul', 'mopts'); for (const o of q.options) ul.append(el('li', null, o)); body.append(ul); }
    }
  }
  body.append(hdBox(r.hd, hdInfo[r.hd] && hdInfo[r.hd].value));
  const foot = el('div', 'mline', runSub(it)), a = prLink(withPr || it); if (a) foot.append(' · ', a);
  body.append(foot);
  if (r.detail && r.detail !== (wait && wait.detail)) body.append(el('div', 'mline', r.detail));
  node.append(head, body);
  const b = el('button', null, T('Écarter', 'Dismiss'));
  b.title = T('Retirer cette demande de la mosaïque, sans y toucher (ni ordre au lanceur, ni clôture) : elle revient au prochain changement — nouveau run, nouvelle étape, nouvelle carte', 'Remove this request from the mosaic without touching it (no order to the launcher, no closing): it comes back at the next change — new run, new stage, new card');
  b.onclick = e => { e.stopPropagation(); b.disabled = true; mosaicDismiss(it); };
  bs.append(b);
  node.title = T('Clic : ouvrir la demande du lanceur', 'Click: open the launcher request');
}
// Ce qu'une fenêtre vient de FAIRE sur une demande du lanceur (ordre, carte répondue, consigne, réglage), ou de LIRE
// de nouveau, dit aux autres : elles relisent tout de suite au lieu d'attendre leur tour de 30 s, et retiennent ce que
// seule la page sait — le feu vert tout juste donné (goHeld), la carte tout juste répondue. runsNews est PURE (testée
// par server/test/mosaic-page.test.ts) : message reçu → ce qu'il faut en retenir, null s'il n'est pas lisible.
//   hd : la demande · held : le run de tête au moment du feu vert · card : la carte répondue · watch : suivre de près
//   sending : un ordre PART (libellé du geste, '' s'il est inconnu) · at, pre : l'ordre accepté — son heure et l'attente
//   de la demande AVANT lui (waitSig) —, pour que les autres fenêtres disent elles aussi « en attente du lanceur »
function runsNews(m) {
  if (!m || typeof m !== 'object' || m.t !== 'runs') return null;
  const hd = /^[0-9]{1,9}$/.test(String(m.hd)) ? String(m.hd) : null, str = v => hd && typeof v === 'string' && v && v.length <= 300 ? v : null;
  const card = hd && m.card && typeof m.card === 'object' && m.card.id != null && String(m.card.id).length <= 100 ? m.card : null;
  const watch = !!hd && m.watch === true, at = watch && Number.isFinite(m.at) && m.at > 0 ? m.at : null;
  return { hd, held: str(m.held), card, watch, sending: hd && typeof m.sending === 'string' && m.sending.length <= 100 ? m.sending : null, at, pre: at ? str(m.pre) : null };
}
function runsTell(m) { if (winChan) winChan.postMessage({ t:'runs', ...m }); }
function runsHeard(m) {
  const n = runsNews(m); if (!n || launcherOff()) return;
  // Un ordre part ailleurs : rien à relire encore, la tuile le dit. Tout autre message sur la demande clôt cet envoi.
  if (n.sending != null) { orderSaid.set(n.hd, { label: n.sending, at: Date.now() }); tilePending(n.hd); return; }
  const followed = n.watch && n.at && n.pre;   // accepté : « envoi » laisse place à « en attente » une fois la demande relue, sans trou
  if (n.hd && !followed && orderSaid.delete(n.hd)) tilePending(n.hd);
  if (n.held) goHeld.set(n.hd, n.held);
  if (n.card) {
    cardSent.set(n.hd + ':' + String(n.card.id), Date.now());
    answeredCards.set(n.hd, [n.card].concat(answeredFor(n.hd).filter(c => String(c.id) !== String(n.card.id)))); cardFresh = null; delete hdInfo[n.hd];
    if (runData) runData.cards = (runData.cards || []).filter(c => !(String(c.hd) === n.hd && String(c.id) === String(n.card.id)));
  }
  if ((n.held || n.card) && data) { renderList(); renderDetail(); }
  // Comme la fenêtre qui a agi : une carte répondue se relit 3 s plus tard, un ordre tout de suite puis de près.
  if (n.card) setTimeout(() => loadRuns(true), 3000);
  // L'ordre accepté ailleurs se suit ici comme là-bas : retenu une fois la demande relue (orderWatchOf la compare à
  // l'attente d'avant l'ordre — sur une vue d'avant, elle le croirait déjà pris).
  else loadRuns(true).then(() => { if (!n.watch) return; if (followed) { orderWatched = { hd: n.hd, at: n.at, pre: n.pre, timedOut: false }; orderSaid.delete(n.hd); } watchOrder(n.hd); tilePending(n.hd); });
}
// Ordres en cours d'ENVOI dans une autre fenêtre : demande → { label, at }. Oublié au bout de 30 s si elle ne dit plus rien.
const orderSaid = new Map();
// Ce que la tuile d'une demande dit d'un ordre en route : orderPending, nourri de ce que cette fenêtre a entendu ou fait.
function tileOrder(hd) {
  const s = orderSaid.get(hd);
  if (s && Date.now() - s.at > 30000) orderSaid.delete(hd);
  return orderPending(orderSaid.has(hd) ? orderSaid.get(hd).label : null, orderWatchOf(hd), Date.now());
}
// La ligne d'attente des tuiles de cette demande, en place chaque seconde ; la mosaïque n'est redessinée que si la ligne
// apparaît, change d'allure ou s'efface (mosaicRunSig porte cette allure).
function tilePending(hd) {
  if (!mosaicMode || !data) return;
  const p = tileOrder(String(hd)); let stale = false;
  for (const [k, c] of mosaicNodes) {
    const it = byKey(k); if (!it || it.kind !== 'run' || String(it.run.hd) !== String(hd)) continue;
    const cur = c.node.querySelector('.orderpend');
    if (p && cur && cur.classList.contains(p.look)) cur.querySelector('.pt').textContent = p.text; else if (p || cur) stale = true;
  }
  if (stale) renderMosaic();
}
// Tout ce dont dépend le rendu d'une tuile du lanceur : la tuile n'est refaite que s'il change.
function mosaicRunSig(it) {
  const r = it.run, vw = viewOf(it), wait = requestWait(it), h = hdInfo[r.hd];
  return [runSub(it), JSON.stringify(it.cards || []), vw.stage, vw.band && vw.band.kind, vw.band && vw.band.look, vw.band && vw.band.pr, vw.band && (vw.band.flagsOff || []).join(','), vw.band && (vw.band.flagsOn || []).join(','), (vw.fixKinds || []).join(','), flagsNamed(vw.fixFlags, vw.flags), JSON.stringify(trackTag(vw.tracking)), wait && wait.detail, wait && wait.stage, r.detail, it.pr,
    closedOf(it), JSON.stringify((h && h.value) || null), (tileOrder(String(r.hd)) || {}).look || ''].join('|');
}
// ── Lanceur (🤖) : supervision des claude -p du diagnostic automatique — santé, runs en cours, tickets qui attendent,
// runs récents par phase avec leurs fichiers (texte brut / captures) et la conversation à rouvrir. Rafraîchi toutes les 10 s. ──
const STAGE_FR = { 'pr-awaiting-approval':T('PR en attente de validation', 'PR awaiting approval'), 'pr-review':T('le lanceur travaille la PR', 'launcher working on the PR'), 'delivering':T('livraison en cours', 'delivery in progress'), 'deploying':T('en déploiement', 'deploying'), 'dev-failed':T('dev en échec', 'dev failed'), 'diagnosis-held':T('diagnostic posé', 'diagnosis posted'),
  'in-production':T('en production', 'in production'), 'diagnosis-skipped':T('diagnostic écarté', 'diagnosis skipped'), 'dev-abandoned':T('dev abandonné', 'dev abandoned'), 'pr-closed':T('PR fermée', 'PR closed'),
  'diagnosing':T('diagnostic en cours', 'diagnosis in progress'), 'diagnosis-failed':T('diagnostic en échec', 'diagnosis failed'), 'dev-queued':T('dev en file', 'dev queued'), 'dev-running':T('dev en cours', 'dev in progress'),
  'deploy-failed':T('déploiement en échec', 'deployment failed'), 'deploy-unknown':T('pas vue en production', 'not seen in production'), 'rollback-requested':T('retour arrière demandé', 'rollback requested'), 'reverting':T('retour arrière en cours', 'rollback in progress') };
// L'étape d'une demande, en mots. « En production » avec un flag de la livraison éteint se dit : sinon l'étiquette
// est la même que pour une livraison active. PURE (testée : server/test/page-delivering.test.ts).
function stageWord(v) {
  if (!v || !v.stage) return '';
  const w = STAGE_FR[v.stage] || v.stage, b = v.band;
  return b && b.look === 'dark' ? w + T(', flag éteint', ', flag off') : w;
}
// LE LANCEUR TOURNE SUR UN SEUL POSTE. Sur un autre poste du même propriétaire (réglage modules.launcher.host, que
// l'état porte : launcherHost), cette page lit et commande le lanceur de ce poste-là par le relais — launcherApi donne
// le chemin à appeler, comme teamsApi pour le poste veilleur de Teams. Ses sessions (conversation d'un run rouverte,
// reprise, cadrage) sont celles de ce poste-là, et une session neuve s'y lance. Les modes d'enchaînement ne se
// changent que là-bas (/api/launcher/mode n'est jamais admis à distance).
// launcherHost est PURE (testée : server/test/launcher-host-page.test.ts) : état → nom du poste, '' si le lanceur est ici.
function launcherHost(d) { const h = d && d.launcherHost; return typeof h === 'string' ? h : ''; }
const launcherApi = path => sx({ machine: launcherHost(data) }, path);
// Ce que l'écran dit du poste du lanceur quand ce n'est pas celui-ci : où il tourne, et s'il ne répond pas — la vue
// affichée est alors la dernière lue. PURE (testée) : poste, pairs de l'état, dernière lecture échouée → texte, ou ''.
function launcherFarNote(host, peers, down) {
  if (!host) return '';
  const p = (peers || []).find(x => x && x.name === host);
  if (!p) return T('⚠ Lanceur du poste « ' + host + ' » : ce poste n’est pas lu d’ici (réglages peers ou peerDiscovery).', '⚠ Launcher of machine "' + host + '": that machine is not read from here (settings peers or peerDiscovery).');
  if (!p.ok || down) return T('⚠ Lanceur du poste « ' + host + ' » : injoignable' + (p.error ? ' (' + p.error + ')' : '') + ' — dernière vue lue.', '⚠ Launcher of machine "' + host + '": unreachable' + (p.error ? ' (' + p.error + ')' : '') + ' — last view read.');
  return T('Lanceur du poste « ' + host + ' ».', 'Launcher of machine "' + host + '".');
}
let launcherDown = false;   // dernière lecture du lanceur d'un autre poste : échouée
const PHASE_FR = { diagnostic:T('diagnostic', 'diagnosis'), go:'go', dev:'dev', recette:T('recette', 'testing'), relecture:T('relecture', 'code review'), reprise:T('reprise', 'rework'), conflit:T('conflit', 'conflict'), merge:'merge', flag:T('flag en prod', 'flag in prod'), script:T('script à publier', 'script to publish') };
function openLauncher() { if (launcherOff()) return; deployMode = false; envsMode = false; htMode = false; wtMode = false; histMode = false; memMode = false; hostsMode = false; cfgMode = false; pointsMode = false; reviewMode = false; findMode = false; newMode = false; bcMode = false; boardMode = false; mosaicMode = false; chatsMode = false; notionMode = false; selected = null; sessionStorage.removeItem('cc.sel'); launchMode = true; setPane(true);
  clearInterval(launchTimer); launchTimer = setInterval(loadLauncher, 10000); renderList(); renderDetail(true); loadLauncher(); }
function closeLauncher() { launchMode = false; deployMode = false; setPane(false); clearInterval(launchTimer); renderDetail(true); }
async function loadLauncher() {
  if (!launchMode) { clearInterval(launchTimer); return; }
  // Les demandes (en tête de l'écran) viennent des mêmes données que la liste : relues avec lui.
  try { const [l] = await Promise.all([fetch(launcherApi('/api/launcher?hours=') + launchHours, { cache:'no-store' }).then(r => { if (!r.ok && launcherHost(data)) throw new Error('relais'); return r.json(); }), loadRuns()]); launchData = l; if (launchMode) renderLauncher(); } catch { say(T('lanceur illisible', 'could not read the launcher')); if (launchMode && launcherHost(data)) renderLauncher(); }
}
async function viewLaunchFile(dir, name) {
  const key = dir + '/' + name; if (launchView === key) { launchView = null; launchViewText = null; return renderLauncher(); }
  launchView = key; launchViewText = name.endsWith('.png') ? null : '…'; renderLauncher();
  if (!name.endsWith('.png')) { let t; try { t = await (await fetch(launcherApi('/api/launcher/file?path=') + encodeURIComponent(dir + '\\' + name), { cache:'no-store' })).text(); } catch { t = T('(illisible)', '(unreadable)'); } if (launchView !== key) return; launchViewText = t; renderLauncher(); }
}
async function openRunConversation(r) {
  if (!r.sessionId) return say(T('identifiant de session inconnu pour ce run', 'unknown session id for this run'));
  if (!await ask(T('Rouvrir la conversation du run ' + (PHASE_FR[r.phase] || r.phase) + ' de ' + refOf(r.hd) + ' dans un nouvel onglet (claude --resume) ?\n\nPour l’inspecter ou la questionner. Le lanceur ne la reprend pas : ce que tu y fais ne change pas son run.', 'Reopen the conversation of the ' + (PHASE_FR[r.phase] || r.phase) + ' run of ' + refOf(r.hd) + ' in a new tab (claude --resume)?\n\nTo inspect or question it. The launcher does not resume it: what you do there does not change its run.'), T('Rouvrir', 'Reopen'))) return;
  // Le refus reste sous les boutons du run (runRefusal) : la ligne d'état, en haut de page, ne le garde que 5 s.
  let err = null;
  try { const x = await post(launcherApi('/api/reopen?id=') + r.sessionId); err = x.error || null; say(err ? T('refusé : ', 'refused: ') + err : T('onglet ouvert — la session s’affiche ici dès qu’elle est listée', 'tab opened — the session shows here as soon as it is listed')); } catch { err = T('échec de la demande', 'request failed'); say(err); }
  runRefusal = err ? { sid: r.sessionId, text: err, at: Date.now() } : null;
  runOpening = err ? null : { sid: r.sessionId, from: whereNow(), until: Date.now() + 90000 };
  renderDetail(true);
}
// Conversation d'un run rouverte dans un onglet : la session ouverte est un AUTRE élément de la liste que la demande
// (clé = son identifiant, pas `hd:<n>`). La page l'affiche d'elle-même dès que l'état la liste, au lieu de laisser
// la chercher par son numéro — sauf si l'on est allé voir ailleurs entre-temps (`from`), ou passé 90 s.
// runOpenStep est PURE (testée : server/test/run-open-page.test.ts) : 'show', 'wait' ou 'drop'.
let runOpening = null;   // { sid, from, until }
const whereNow = () => launchMode ? '🤖' : selected && !mosaicMode && !boardMode ? 'sel:' + selected : null;
function runOpenStep(w, sessions, where, now) {
  if (!w) return 'wait';
  if (!w.from || w.from !== where || now > w.until) return 'drop';
  return (sessions || []).some(s => !s.headless && s.sessionId === w.sid) ? 'show' : 'wait';
}
function followRunOpen() {
  const w = runOpening, a = runOpenStep(w, sessionsOn(launcherHost(data), data), whereNow(), Date.now());
  if (a === 'wait') return;
  runOpening = null;
  if (a === 'show') select(w.sid, true);
}
let runRefusal = null;   // dernier refus de « Reprendre dans un onglet » : { sid, text, at }, affiché une minute dans le détail de ce run
let versOpen = false;   // détail des versions de production déplié
function renderLauncher() {
  const main = $('main'); const L = launchData; detailKey = '__launch__';
  const keepScroll = main.scrollTop; main.replaceChildren();
  main.append(el('div', 'dtitle', T('Demandes du lanceur', 'Launcher requests')));
  { const far = launcherFarNote(launcherHost(data), data && data.peers, launcherDown); if (far) main.append(el('div', 'meta', far)); }
  if (!L) { main.append(loader(null, true)); return; }
  if (!L.present) { main.append(el('div', 'empty', T('Lanceur absent de ce poste.', 'No launcher on this machine.'))); return; }
  // D'abord les DEMANDES, rangées par qui a la main ; l'état du lanceur lui-même (santé, erreurs, runs) vient après.
  const hidden = hiddenNow(), shows = x => hiddenShown || !hidden.has(String(x.hd));
  hiddenLine(main, hidden);
  inboxSection(main, shows);
  chainSection(main, L);
  main.append(el('h2', 'ibx-h', T('🤖 État du lanceur', '🤖 Launcher status')));
  main.append(el('div', 'meta', T('Coût des runs affichés : ' + L.cost.toLocaleString(LOCALE) + ' $', 'Cost of the runs shown: $' + L.cost.toLocaleString('en-GB'))));
  // Santé
  const hb = L.heartbeat ? L.now - L.heartbeat : null;
  const tiles = el('div', 'tiles');
  const th = el('div', 'tile ' + (hb != null && hb < 5 * 60000 ? 'busy' : 'waiting')); th.append(el('b', null, hb == null ? '?' : ago(hb)), el('span', null, T('depuis son dernier battement' + (hb != null && hb >= 5 * 60000 ? ' — arrêté ?' : ''), 'since its last heartbeat' + (hb != null && hb >= 5 * 60000 ? ' — stopped?' : '')))); tiles.append(th);
  // Versions : le lanceur, puis la production (clic : le détail par composant).
  const vv = versionsView(L.versions, L.now);
  if (vv && vv.launcher) { const t = el('div', 'tile ' + vv.launcher.level); t.append(el('b', null, vv.launcher.big), el('span', null, vv.launcher.sub)); tiles.append(t); }
  if (vv && vv.prod) {
    const t = el('button', 'tile ' + vv.prod.level + (versOpen ? ' on' : '')); t.type = 'button'; t.append(el('b', null, vv.prod.big), el('span', null, vv.prod.sub));
    t.title = vv.prod.lines.map(x => x.name + ' · ' + x.sha + ' · ' + x.text).join('\n') ||(L.versions.prod.error || '');
    t.onclick = () => { versOpen = !versOpen; renderLauncher(); }; tiles.append(t);
  }
  for (const q of L.quota || []) {
    // Remise à zéro déjà passée : le relevé de ce compte n'a pas été rafraîchi par le lanceur — on le dit.
    const stale = q.weeklyResetsAt && new Date(q.weeklyResetsAt).getTime() < L.now;
    if (stale) { const t = el('div', 'tile idle'); t.append(el('b', null, (q.weeklyPct ?? '?') + ' % ?'), el('span', null, T('quota ' + (q.alias || '') + ' · relevé périmé (remise du ' + new Date(q.weeklyResetsAt).toLocaleDateString(LOCALE) + ' passée)', 'quota ' + (q.alias || '') + ' · outdated reading (reset of ' + new Date(q.weeklyResetsAt).toLocaleDateString('en-GB') + ' passed)'))); tiles.append(t); continue; }
    const t = el('div', 'tile ' + qLevel(q.weeklyPct, 'idle')); t.append(el('b', null, (q.weeklyPct ?? '?') + ' %'), el('span', null, T('quota semaine ', 'weekly quota ') + (q.alias || '') + (q.weeklyResetsAt ? T(' · remise ', ' · reset ') + new Date(q.weeklyResetsAt).toLocaleString(LOCALE, { weekday:'short', hour:'2-digit', minute:'2-digit' }) : ''))); tiles.append(t);
    // Limite propre à un modèle (« Fable ») : sa tuile, mêmes seuils.
    for (const l of (q.limits || []).filter(l => l.model && l.pct != null)) { const tm = el('div', 'tile ' + qLevel(l.pct, 'idle')); tm.append(el('b', null, Math.round(l.pct) + ' %'), el('span', null, T('quota semaine ', 'weekly quota ') + l.model + ' ' + (q.alias || ''))); tiles.append(tm); } }
  // Les runs EN COURS restent tous dits : c'est l'état du lanceur. Attentes, décisions et runs récents suivent le masque.
  const running = L.runs.filter(r => r.running), waiting = L.waiting.filter(shows);
  const tr = el('div', 'tile busy'); tr.append(el('b', null, running.length), el('span', null, T('run(s) en cours', 'run(s) in progress'))); tiles.append(tr);
  const tw = el('div', 'tile ask'); tw.append(el('b', null, waiting.length), el('span', null, T('ticket(s) qui attendent', 'waiting ticket(s)'))); tiles.append(tw);
  main.append(tiles);
  if (versOpen && vv && vv.prod) {
    const box = el('div', 'notifs');
    if (L.versions.prod.error) { const d = el('div', 'notif idle'); d.style.cursor = 'default'; d.append(el('span', 'dot'), el('span', 'when', ''), el('span', 'nt', T('lecture en échec', 'read failed')), el('span', 'nx', L.versions.prod.error)); box.append(d); }
    for (const x of vv.prod.lines) { const d = el('div', 'notif ' + x.level); d.style.cursor = 'default'; d.append(el('span', 'dot'), el('span', 'when', x.sha), el('span', 'nt', x.name), el('span', 'nx', x.text)); box.append(d); }
    main.append(box);
  }
  const errs = (L.errors || []).filter(e => L.now - e.at < 7 * 86400000);
  if (errs.length) {
    main.append(el('h2', null, T('Dernières erreurs du lanceur', 'Latest launcher errors')));
    const box = el('div', 'notifs');
    for (const e of errs) { const d = el('div', 'notif ' + (L.now - e.at < 86400000 ? 'waiting' : 'idle')); d.style.cursor = 'default'; d.append(el('span', 'dot'), el('span', 'when', T('il y a ' + ago(L.now - e.at), ago(L.now - e.at) + ' ago')), el('span', 'nt', e.kind), el('span', 'nx', e.message)); box.append(d); }
    main.append(box);
  }
  // En cours
  main.append(el('h2', null, T('En cours — ', 'In progress — ') + running.length));
  if (!running.length) main.append(el('div', 'empty', T('Aucun claude -p du lanceur ne tourne.', 'No launcher claude -p is running.')));
  for (const r of running) {
    const c = el('div', 'fhit busy'); const t = el('div', 'ft'); t.append(el('span', 'dot'), el('span', null, refOf(r.hd) + ' · ' + (PHASE_FR[r.phase] || r.phase) + ' — ' + (r.title || '')), el('span', 'n', T('depuis ', 'for ') + ago(L.now - r.at) + (r.tokens ? ' · ' + ktok(r.tokens) : '') + ' · pid ' + r.pid)); c.append(t);
    if (r.reply) c.append(el('div', 'snip', tailOf(r.reply).slice(-400)));
    if (r.liveSessionId) { const a = el('div', 'actions'); const b = el('button', null, T('Voir la session', 'View the session')); b.onclick = () => select(r.liveSessionId, true); b.dataset.opens = r.liveSessionId; a.append(b); c.append(a); }
    main.append(c);
  }
  // Tickets qui attendent
  main.append(el('h2', null, T('Tickets qui attendent — ', 'Waiting tickets — ') + waiting.length));
  if (waiting.length) {
    const w = el('div', 'tablewrap'), tb = el('table'), hr = el('tr'); [T('Depuis', 'Since'), 'Ticket', T('Étape', 'Stage'), T('Attend', 'Waiting on'), 'PR', T('Détail', 'Detail')].forEach(h => hr.append(el('th', null, h))); tb.append(hr);
    for (const x of waiting) { const r = el('tr'); r.append(el('td', null, x.since ? T('il y a ' + ago(L.now - x.since), ago(L.now - x.since) + ' ago') : ''), el('td', 'w', refOf(x.hd) + ' ' + (x.title || '')), el('td', null, STAGE_FR[x.stage] || x.stage), el('td', null, x.waitingOn || ''));
      const pc = el('td'); if (x.prUrl && /^https:\/\/github\.com\//.test(x.prUrl)) { const a = el('a', null, '#' + x.prNumber); a.href = x.prUrl; a.target = '_blank'; a.rel = 'noopener'; pc.append(a); } r.append(pc, el('td', 'w', x.detail || '')); tb.append(r); }
    w.append(tb); main.append(w);
  } else main.append(el('div', 'empty', T('Aucun.', 'None.')));
  // Décisions de la Tech en attente (carte ✅ sous la dernière note) : ouvrir le run pour trancher
  const decs = (L.decisions || []).filter(shows);
  main.append(el('h2', null, T('Décisions de la Tech en attente — ', 'Pending tech decisions — ') + decs.length));
  if (decs.length) {
    const w = el('div', 'tablewrap'), tb = el('table'), hr = el('tr'); [T('Depuis', 'Since'), 'Ticket', T('Carte', 'Card'), 'Question', ''].forEach(h => hr.append(el('th', null, h))); tb.append(hr);
    for (const x of decs) { const f = decisionForm(x); const r = el('tr');
      r.append(el('td', null, x.since ? T('il y a ' + ago(L.now - x.since), ago(L.now - x.since) + ' ago') : ''), el('td', 'w', refOf(x.hd) + ' ' + (x.title || '')), el('td', null, f.title), el('td', 'w', f.question));
      const c = el('td'); const b = el('button', null, T('Trancher', 'Decide')); b.onclick = () => openRun(String(x.hd)); c.append(b); r.append(c); tb.append(r); }
    w.append(tb); main.append(w);
  } else main.append(el('div', 'empty', T('Aucune.', 'None.')));
  // Runs récents
  const hh = el('h2', null, 'Runs — ' + (launchHours <= 48 ? T('48 dernières heures', 'last 48 hours') : T('7 derniers jours', 'last 7 days')) + ' · ' + L.runs.filter(shows).length + ' '); const sw = el('a', null, launchHours <= 48 ? T('voir 7 jours', 'show 7 days') : T('revenir à 48 h', 'back to 48 h')); sw.href = '#'; sw.style.textTransform = 'none'; sw.style.fontWeight = '400';
  sw.onclick = e => { e.preventDefault(); launchHours = launchHours <= 48 ? 168 : 48; launchData = null; renderLauncher(); loadLauncher(); }; hh.append(sw); main.append(hh);
  const fi = el('input'); fi.className = 'lfilter'; fi.placeholder = T('filtrer : ticket, titre, phase, résultat…', 'filter: ticket, title, phase, outcome…'); fi.value = launchFilter; fi.oninput = () => { launchFilter = fi.value; renderLauncher(); const n = document.querySelector('.lfilter'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }; main.append(fi);
  const toks = norm(launchFilter).split(/\s+/).filter(Boolean);
  const runs = L.runs.filter(r => shows(r) && toks.every(t => norm([refOf(r.hd), r.title, r.phase, r.outcome, r.verdict, r.detail, r.stage].join(' ')).includes(t)));
  const list = el('div', 'lruns');
  for (const r of runs) {
    const ok = /^(posted|ready|pr-open|merged|ok|success|done|in-production)$/i.test(r.outcome || '') && r.verdict !== 'a-reprendre';
    const ko = /fail|abandon|error|refus|denied/i.test((r.outcome || '') + ' ' + (r.verdict || ''));
    const row = el('div', 'lrun ' + (r.running ? 'busy' : ko ? 'waiting' : ok ? 'done' : 'idle'));
    const h = el('div', 'lh');
    h.append(el('span', 'dot'), el('span', 'lt', new Date(r.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' })), el('span', 'lp', PHASE_FR[r.phase] || r.phase),
             el('span', 'lx', refOf(r.hd) + ' — ' + (r.title || '')),
             el('span', 'lo', r.running ? T('en cours', 'running') : [r.outcome, r.verdict].filter(Boolean).join(' · ') || '—'),
             el('span', 'lm', [r.minutes != null ? Math.round(r.minutes) + ' min' : null, r.turns ? r.turns + T(' tours', ' turns') : null, r.costUsd != null ? T((Math.round(r.costUsd * 100) / 100).toLocaleString(LOCALE) + ' $', '$' + (Math.round(r.costUsd * 100) / 100).toLocaleString('en-GB')) : null].filter(Boolean).join(' · ')));
    row.append(h);
    if (r.detail) row.append(el('div', 'ld', r.detail));
    { const lv = r.running ? runLiveLine(r.live, Date.now()) : null;
      if (lv) row.append(el('div', 'ld runlive-l' + (lv.stale ? ' stale' : ''), [lv.stale ? '⚠️ ' + lv.moved : null, lv.text, lv.todos].filter(Boolean).join(' · '))); }
    const fl = el('div', 'lf');
    for (const f of r.files) { const b = el('button', 'quick' + (launchView === r.dir + '/' + f.name ? ' on' : ''), f.name); b.title = Math.max(1, Math.round(f.size / 1024)) + T(' Ko', ' KB'); b.onclick = () => viewLaunchFile(r.dir, f.name); fl.append(b); }
    if (r.sessionId && !r.running) { const b = el('button', 'quick', '↻ conversation'); b.title = T('Rouvrir cette conversation dans un onglet (claude --resume ' + r.sessionId.slice(0, 8) + '…)', 'Reopen this conversation in a tab (claude --resume ' + r.sessionId.slice(0, 8) + '…)'); b.onclick = () => openRunConversation(r); fl.append(b); }
    row.append(fl);
    if (launchView && launchView.startsWith(r.dir + '/')) {
      const name = launchView.slice(r.dir.length + 1);
      if (name.endsWith('.png')) { const img = el('img', 'lview'); img.src = launcherApi('/api/launcher/file?path=') + encodeURIComponent(r.dir + '\\' + name); row.append(img); }
      else if (launchViewText === '…') row.append(loader(T('lecture…', 'loading…')));
      else row.append(el('pre', 'lview', launchViewText));
    }
    list.append(row);
  }
  if (!runs.length) list.append(el('div', 'empty', T('Aucun run.', 'No run.')));
  main.append(list);
  main.scrollTop = keepScroll;
}

// ── DEMANDES du lanceur rangées par « qui a la main », en tête de l'écran 🤖 : ce qui t'attend (par geste attendu, la
// plus ancienne attente d'abord), ce que le lanceur travaille, ce que tu as répondu, et le reste. Les mêmes éléments
// que la liste (runGroup : un par demande, avec son « à toi ») — l'écran et la liste ne peuvent pas se contredire.
// inboxOf est PURE (testée : server/test/page-inbox.test.ts) : éléments de la liste → { mine, moving, others, rest }. Qui a la
// main vient de la vue du serveur (run.view.ball) ; la page y ajoute ce qu'elle seule sait : le « à toi » des cartes
// (it.todo), le sujet repris dans une session (it.carried) et la carte répondue que le lanceur n'a pas encore lue
// (it.answered) : elle lui rend la main, même sur une demande en production.
const TODO_ORDER = ['question', 'answer', 'refused', 'pr', 'go', 'scope', 'close', 'manual', 'other'];
function inboxOf(items, now) {
  const mine = [], moving = [], others = [], rest = [];
  for (const it of items || []) {
    if (!it || it.kind !== 'run' || !it.run) continue;
    const r = it.run, v = r.view || {}, w = it.wait || null;
    const row = { it, hd: String(r.hd), since: (w && w.since) || it.since || r.at || now, why: String((w && w.detail) || r.detail || '') };
    if (it.todo) mine.push({ ...row, kind: TODO_ORDER.includes(it.todo.kind) ? it.todo.kind : 'other', pill: it.todo.text });
    else if (r.running) moving.push({ ...row, kind: 'running', since: r.at || now });
    else if (it.carried) moving.push({ ...row, kind: 'session', pill: it.carried.text });
    else if (v.ball === 'launcher' || it.answered) moving.push({ ...row, kind: w && w.dropped ? 'ordered' : 'launcher' });
    // Attendue de quelqu'un d'autre (questions posées au demandeur, collègue interrogé) : une attente, pas une demande
    // sans suite — elle a sa section, visible, au lieu de se replier avec les livrées et les closes.
    else if (v.ball === 'other') others.push({ ...row, kind: v.asked ? 'asked' : 'other' });
    else rest.push({ ...row, kind: v.ball === 'done' ? 'done' : 'none' });
  }
  mine.sort((a, b) => TODO_ORDER.indexOf(a.kind) - TODO_ORDER.indexOf(b.kind) || a.since - b.since);
  moving.sort((a, b) => b.since - a.since); others.sort((a, b) => a.since - b.since); rest.sort((a, b) => b.since - a.since);
  return { mine, moving, others, rest };
}
// Ce que tu as RÉPONDU : les ordres et les réponses aux cartes passés par cette page (journal du serveur, `given` de
// /api/launcher), plus ce qui se lit dans les runs quand l'ordre est venu d'ailleurs (carte du ticket, GitHub) : un
// run `go`, `merge` ou `abandon` est la trace d'un feu vert, d'une livraison ou d'un abandon. Un run qui suit de près
// un ordre du journal est le même geste : il n'est pas répété. givenRows est PURE (testée : server/test/page-inbox.test.ts) :
// la plus récente d'abord, 7 jours au plus.
const GIVEN_RUN = { go: ['go', 'answer', 'decide'], merge: ['merge'], abandon: ['abandon', 'close', 'delivered'] };
function givenRows(given, runs, now) {
  const out = [];
  for (const e of given || []) if (e && e.hd && e.at && e.order) out.push({ at: e.at, hd: String(e.hd), order: String(e.order), value: e.value || '', text: e.text || '', adopt: !!e.adopt, answers: Array.isArray(e.answers) ? e.answers : null, said: e.said || '', src: 'page', ...(e.auto ? { auto: true } : {}) });
  const page = out.slice();
  for (const r of runs || []) {
    const same = r && GIVEN_RUN[r.phase]; if (!same) continue;
    const hd = String(r.hd);
    if (page.some(x => x.hd === hd && same.includes(x.order) && r.at >= x.at - 60000 && r.at - x.at < 30 * 60000)) continue;
    out.push({ at: r.at, hd, order: r.phase, value: '', text: '', adopt: false, answers: null, said: String(r.detail || ''), src: 'run' });
  }
  return out.filter(x => now - x.at < 7 * 86400000).sort((a, b) => b.at - a.at);
}
const GIVEN_FR = { go:T('▶ Feu vert donné', '▶ Go-ahead given'), merge:T('🚀 Livraison demandée', '🚀 Delivery requested'), review:T('🔎 Relecture demandée', '🔎 Review requested'), rework:T('🔁 Reprise demandée', '🔁 Rework requested'), resolve:T('🔀 Résolution du conflit demandée', '🔀 Conflict resolution requested'),
  'recette-skip':T('⏭ Recette sautée', '⏭ Testing skipped'), abandon:T('🗑️ Sujet abandonné', '🗑️ Subject dropped'), close:T('✔ Demande close sans correctif', '✔ Request closed without a fix'), delivered:T('✅ Demande close, livrée sans code', '✅ Request closed, delivered without code'),
  unlink:T('✂ Sortie du groupe « même panne »', '✂ Taken out of the "same failure" group'),
  verdict:T('⚖️ Verdict du diagnostic', '⚖️ Diagnosis verdict'), decide:T('✅ Décision donnée', '✅ Decision given'), answer:T('💬 Carte répondue', '💬 Card answered') };
// Une réponse en deux morceaux : le geste, puis ce qui a été dit avec lui (choix, valeur, texte libre). PURE (testée, idem).
function givenLine(x) {
  const more = x.order === 'answer'
    ? (x.answers || []).map(a => (a.q || '?') + ' → ' + [(a.picked || []).join(', '), a.other ? '« ' + a.other + ' »' : ''].filter(Boolean).join(' — ')).join(' ; ')
    : [x.value, x.adopt ? T('commits ajoutés relus', 'added commits reviewed') : '', x.text ? '« ' + x.text + ' »' : ''].filter(Boolean).join(' · ');
  return { head: x.auto ? T('🤖 Livraison lancée par ta consigne', '🤖 Delivery started by your standing order') : GIVEN_FR[x.order] || x.order, more };
}
// Où en est la demande MAINTENANT, en quelques mots (à droite d'une réponse donnée : « → maintenant : … »).
function requestNow(it) {
  if (!it || !it.run) return '';
  const r = it.run, v = viewOf(it);
  if (closedOf(it) === 'dropped') return T('demande close', 'request closed');
  if (r.running) return '⏳ ' + (RUN_FR[r.phase] || r.phase) + T(' en cours', ' running');
  if (it.todo || it.carried) return (it.todo || it.carried).text;
  if (it.wait && it.wait.dropped) return T('⏳ ordre déposé, le lanceur le prend à sa prochaine passe', '⏳ order filed, the launcher takes it on its next pass');
  return stageWord(v) || it.outcome || '';
}
// Ouvrir le détail d'une demande SUR un geste : le formulaire de l'ordre est déjà déplié (confirmation de livraison,
// consigne du feu vert, mot de clôture) — rien ne part sans le bouton du formulaire.
function openRunWith(it, order) {
  orderUi = { key: it.key, open: order, text: order === 'close' ? CLOSE_WORD : '', busy: false, result: null, diff: null };
  if (launchMode) closeLauncher();
  runPick.delete(it.key); select(it.key, true);
  setTimeout(() => { const o = $('orders'); if (o && o.scrollIntoView) o.scrollIntoView({ block:'center' }); }, 80);
}
const TODO_GROUP_FR = { question:T('❓ Questions pour toi', '❓ Questions for you'), answer:T('⚖️ Décisions attendues', '⚖️ Decisions awaited'), refused:T('⚠ Livraisons refusées', '⚠ Refused deliveries'), pr:T('🚀 PR à valider', '🚀 PRs to approve'), go:T('▶ Feux verts attendus', '▶ Go-aheads awaited'), scope:T('📐 Cadrages à faire', '📐 Scoping to do'),
  close:T('✔ Pas de correctif à lancer — à voir, puis clore', '✔ No fix to start — check, then close'), manual:T('🔧 Gestes manuels à faire', '🔧 Manual actions needed'), other:T('👉 Suite à décider', '👉 Next step to decide') };
const QUICK_FR = { merge:T('🚀 Livrer…', '🚀 Ship…'), go:T('▶ Feu vert…', '▶ Go-ahead…'), close:T('✔ Clore…', '✔ Close…') };
// Qui a fait la demande et depuis quand elle existe (lus par le serveur dans le ticket, en tâche de fond) : « demandée
// par MARTIN Camille il y a 12 j ». Rien tant que le ticket n'est pas lu. PURE (testée : server/test/page-inbox.test.ts).
function originText(r, now) {
  const who = r && r.requester ? String(r.requester) : '', at = r && r.askedAt > 0 ? r.askedAt : 0;
  if (!who && !at) return '';
  return T('demandée' + (who ? ' par ' + who : '') + (at ? ' il y a ' + ago(now - at) : ''), 'requested' + (who ? ' by ' + who : '') + (at ? ' ' + ago(now - at) + ' ago' : ''));
}
// Demandes MASQUÉES de l'écran 🤖 : celles des demandeurs que le poste du lanceur écarte (modules.launcher.hiddenRequesters,
// portés par /api/launcher), pour n'y lire que ce que les autres demandent. Le nom se compare sans égard à la casse, aux
// accents ni à l'ordre des mots. Demandeur pas encore lu : la demande reste montrée. La liste, la mosaïque et les
// notifications les gardent. PURE (testée : server/test/page-inbox.test.ts) : runs, noms → numéro de demande → demandeur.
function hiddenRequests(runs, names) {
  const key = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[\s,]+/).filter(Boolean).sort().join(' ');
  const off = new Set((Array.isArray(names) ? names : []).map(key).filter(Boolean)), out = new Map();
  if (off.size) for (const r of runs || []) if (r && r.requester && off.has(key(r.requester))) out.set(String(r.hd), String(r.requester));
  return out;
}
let hiddenShown = false;   // « les afficher » : vaut pour cette fenêtre, jusqu'au rechargement
const hiddenNow = () => hiddenRequests([...((runData && runData.runs) || []), ...((launchData && launchData.runs) || [])], (runData || launchData || {}).hiddenRequesters);
// La ligne qui le dit, en tête de l'écran : combien, de qui, combien t'attendent — et le lien qui les réaffiche.
function hiddenLine(main, hidden) {
  if (!hidden.size) return;
  const n = hidden.size, who = [...new Set(hidden.values())].join(', '), box = el('div', 'meta');
  const wait = allItems().filter(it => it.kind === 'run' && it.todo && hidden.has(String(it.run.hd))).length;
  box.append(hiddenShown ? T('👁 Demandes de ' + who + ' affichées (' + n + ') — ', '👁 Requests from ' + who + ' shown (' + n + ') — ')
    : T('🙈 ' + plural(n, 'demande masquée', 'demandes masquées') + ' (' + who + ')' + (wait ? ', dont ' + wait + ' à toi' : '') + ' — ', '🙈 ' + plural(n, 'request hidden', 'requests hidden') + ' (' + who + ')' + (wait ? ', ' + wait + ' of them for you' : '') + ' — '));
  const a = el('a', null, hiddenShown ? T('les masquer', 'hide them') : T('les afficher', 'show them')); a.href = '#';
  a.title = T('Demandeurs masqués par la configuration du poste du lanceur (modules.launcher.hiddenRequesters)', 'Requesters hidden by the configuration of the launcher’s machine (modules.launcher.hiddenRequesters)');
  a.onclick = e => { e.preventDefault(); hiddenShown = !hiddenShown; renderLauncher(); };
  box.append(a); main.append(box);
}
// La session qui traite la demande (sujet repris en session, cadrage mené en session) : son identifiant, pour le bouton
// « Voir la session » de la ligne. Rien tant qu'elle n'est pas listée (session de cadrage tout juste lancée) : il n'y
// aurait rien à afficher. PURE (testée : server/test/page-inbox.test.ts).
function inboxSession(it) {
  const c = it && it.carried;
  return c && c.sid && !c.starting ? String(c.sid) : null;
}
function inboxRow(x, now, aside) {
  const it = x.it, r = it.run, mine = !!it.todo;
  const c = el('div', 'irow ' + (aside ? 'idle' : x.kind === 'refused' ? 'waiting' : mine ? 'ask' : it.look || 'idle'));
  const txt = el('div', 'it'), h = el('div', 'ih');
  if (x.pill) h.append(el('span', 'todo ' + x.kind, x.pill));
  { const t = runTrackTagEl(it, 'tag'); if (t) h.append(t); }
  { const s = standingOf(r.hd); if (s && (s.state === 'armed' || s.state === 'firing')) { const t = el('span', 'todo resumed', T('🤖 livraison seule', '🤖 ships unattended')); t.title = standingText(s).text; h.append(t); } }
  h.append(el('span', 'ix', refOf(r.hd) + (r.title ? ' — ' + r.title : '')),
    el('span', 'iw', mine ? T('attend depuis ' + ago(now - x.since), 'waiting for ' + ago(now - x.since)) : r.running ? T('depuis ' + ago(now - x.since), 'for ' + ago(now - x.since)) : T('il y a ' + ago(now - x.since), ago(now - x.since) + ' ago')));
  txt.append(h);
  // Ce que le lanceur dit de l'attente, puis le chemin parcouru ; un run en cours : ce qu'il fait maintenant.
  const why = it.wait && it.wait.detail ? String(it.wait.detail) : '';
  const sub = el('div', 'id', r.running ? runSub(it) : [why, it.runCount > 1 ? phaseChain(it.phases) : RUN_FR[r.phase] || r.phase, plural(it.runCount || 1, 'run', 'runs') + (it.costTotal != null ? ' · ' + money(it.costTotal) : '')].filter(Boolean).join(' · '));
  const a = prLink(it); if (a) { a.onclick = e => e.stopPropagation(); sub.append(' · ', a); }
  { const o = originText(r, now); if (o) { const w = el('div', 'io', '👤 ' + o); if (r.askedAt) w.title = T('Demande ouverte le ', 'Request opened on ') + new Date(r.askedAt).toLocaleString(LOCALE, { weekday:'short', day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' }); txt.append(w); } }
  txt.append(sub); c.append(txt);
  const acts = el('div', 'ia');
  // Le geste attendu, à un clic : il ouvre le détail sur son formulaire (jamais un ordre parti depuis la liste).
  const quick = !mine || aside || (it.cards && it.cards.length) ? null : { pr:'merge', go:'go', close:'close' }[x.kind];
  if (quick && canWrite && viewOf(it).orders.includes(quick)) { const b = el('button', 'primary', QUICK_FR[quick]); b.onclick = e => { e.stopPropagation(); openRunWith(it, quick); }; acts.append(b); }
  // Sujet porté par une session ouverte : y aller d'un clic, sans passer par le détail de la demande.
  { const sid = inboxSession(it); if (sid) { const b = el('button', 'quick', T('Voir la session', 'View the session')); b.title = T('Afficher la session qui traite cette demande', 'Show the session working on this request'); b.onclick = e => { e.stopPropagation(); if (launchMode) closeLauncher(); select(sid, true); }; acts.append(b); } }
  if (mine) {
    const b = el('button', 'quick', aside ? T('Remettre', 'Put back') : T('Écarter', 'Set aside'));
    b.title = aside ? T('Remettre cette demande parmi celles qui t’attendent', 'Put this request back among those waiting for you')
      : T('La retirer de ce qui t’attend (liste, mosaïque) sans toucher à la demande : ni ordre au lanceur, ni message au demandeur. Elle revient dès que quelque chose change.', 'Remove it from what waits for you (list, mosaic) without touching the request: no order to the launcher, no message to the requester. It comes back as soon as something changes.');
    b.onclick = e => { e.stopPropagation(); aside ? runUndismiss(it) : mosaicDismiss(it); }; acts.append(b);
  }
  if (acts.firstChild) c.append(acts);
  c.title = T('Ouvrir la demande', 'Open the request'); c.onclick = () => openRun(r.hd);
  return c;
}
function inboxSection(main, shows) {
  if (!data || !runData) return;
  const now = Date.now(), items = allItems().filter(it => it.kind === 'run' && shows(it.run)), box = inboxOf(items, now), aside = inboxOf(runGroup().aside.filter(it => shows(it.run)), now).mine;
  const given = givenRows(runData.given, runData.runs, now).filter(shows), byHd = new Map(items.map(it => [String(it.run.hd), it]));
  const tiles = el('div', 'tiles');
  const tile = (look, n, text, id) => { const t = el('button', 'tile ' + look + (n ? '' : ' zero')); t.type = 'button'; t.append(el('b', null, n), el('span', null, text)); t.onclick = () => { const s = document.getElementById(id); if (s) { if (s.tagName === 'DETAILS') s.open = true; s.scrollIntoView({ block:'start' }); } }; tiles.append(t); };
  tile('ask', box.mine.length, T('à toi', 'for you'), 'ibx-mine'); tile('busy', box.moving.length, T('chez le lanceur', 'with the launcher'), 'ibx-moving');
  tile('idle', box.others.length, T('chez quelqu’un d’autre', 'with someone else'), 'ibx-others');
  tile('done', given.length, T('réponses données (7 j)', 'answers given (7 d)'), 'ibx-given'); tile('idle', box.rest.length + aside.length, T('écartées ou sans suite', 'set aside or no follow-up'), 'ibx-rest');
  main.append(tiles);
  const hm = el('h2', 'ibx-h', T('👉 À toi — ', '👉 For you — ') + box.mine.length); hm.id = 'ibx-mine'; main.append(hm);
  if (!box.mine.length) main.append(el('div', 'empty', T('Rien ne t’attend chez le lanceur.', 'Nothing is waiting for you at the launcher.')));
  for (const k of TODO_ORDER) {
    const rows = box.mine.filter(x => x.kind === k); if (!rows.length) continue;
    main.append(el('div', 'isub', TODO_GROUP_FR[k] + ' — ' + rows.length));
    for (const x of rows) main.append(inboxRow(x, now));
  }
  const hv = el('h2', 'ibx-h', T('🤖 Chez le lanceur — ', '🤖 With the launcher — ') + box.moving.length); hv.id = 'ibx-moving'; main.append(hv);
  if (!box.moving.length) main.append(el('div', 'empty', T('Aucune demande en cours de traitement.', 'No request being worked on.')));
  for (const x of box.moving) main.append(inboxRow(x, now));
  if (box.others.length) {
    const ho = el('h2', 'ibx-h', T('⏳ Chez quelqu’un d’autre — ', '⏳ With someone else — ') + box.others.length); ho.id = 'ibx-others'; main.append(ho);
    for (const x of box.others) main.append(inboxRow({ ...x, pill: x.kind === 'asked' ? T('❓ questions sans réponse', '❓ unanswered questions') : T('⏳ attend un collègue', '⏳ waiting for a colleague') }, now));
  }
  const hg = el('h2', 'ibx-h', T('✅ Tes réponses — 7 derniers jours — ', '✅ Your answers — last 7 days — ') + given.length); hg.id = 'ibx-given'; main.append(hg);
  if (!given.length) main.append(el('div', 'empty', T('Aucun ordre ni réponse donnés.', 'No order or answer given.')));
  const grow = x => {
    const it = byHd.get(x.hd), l = givenLine(x), run = (runData.runs || []).find(r => String(r.hd) === x.hd), title = (it && it.run.title) || (run && run.title) || '';
    // Demande sortie de la liste (livrée hier, close) : son étape se lit encore sur son dernier run.
    const d = el('div', 'notif done'), state = requestNow(it) || (run && run.view && stageWord(run.view)) || '';
    d.append(el('span', 'dot'), el('span', 'when', new Date(x.at).toLocaleString(LOCALE, { weekday:'short', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' })),
      el('span', 'nt', l.head + ' · ' + refOf(x.hd) + (title ? ' — ' + title : '')));
    if (l.more) d.append(el('span', 'nx', l.more));
    if (state) d.append(el('span', 'nx', T('→ maintenant : ', '→ now: ') + state));
    if (x.src === 'run') d.title = T('Vu dans les runs du lanceur (ordre donné ailleurs que depuis cette page)', 'Seen in the launcher runs (order given elsewhere than from this page)');
    if (it) d.onclick = () => openRun(x.hd); else d.style.cursor = 'default';
    return d;
  };
  if (given.length) {
    const g = el('div', 'notifs'); for (const x of given.slice(0, 6)) g.append(grow(x)); main.append(g);
    if (given.length > 6) {
      const more = el('details', 'ibx-more'); more.open = inboxOpen.given; more.ontoggle = () => { inboxOpen.given = more.open; };
      more.append(el('summary', null, T(plural(given.length - 6, 'réponse plus ancienne', 'réponses plus anciennes'), plural(given.length - 6, 'earlier answer', 'earlier answers'))));
      const g2 = el('div', 'notifs'); for (const x of given.slice(6)) g2.append(grow(x)); more.append(g2); main.append(more);
    }
  }
  const dr = el('details', 'ibx-more'); dr.id = 'ibx-rest'; dr.open = inboxOpen.rest; dr.ontoggle = () => { inboxOpen.rest = dr.open; };
  dr.append(el('summary', null, T('Écartées — ' + aside.length + ' · sans rien d’attendu (livrées, closes, sans suite) — ' + box.rest.length, 'Set aside — ' + aside.length + ' · nothing awaited (shipped, closed, no follow-up) — ' + box.rest.length)));
  for (const x of aside) dr.append(inboxRow(x, now, true));
  for (const x of box.rest) dr.append(inboxRow(x, now));
  main.append(dr);
}
const inboxOpen = { given: false, rest: false };   // sections dépliées : gardées d'un rafraîchissement à l'autre

// ── ENCHAÎNEMENTS du lanceur (écran 🤖) : ce qui part SEUL d'une étape à la suivante, et où une demande t'attend. Le
// lanceur a quatre réglages (tri des réponses, développement, recette, reprise), lus dans son état ; ils n'étaient
// qu'une ligne de codes (« triage shadow · dev pr… ») que rien n'expliquait ni ne permettait de changer d'ici. La page
// dit ce que chacun enchaîne, et le change par la commande du lanceur (POST /api/launcher/mode, jamais à distance).
// chainOf est PURE (testée : server/test/page-chain.test.ts) : réglages → les étapes d'une demande, dans l'ordre.
//   who : 'auto' (part seul) · 'cond' (seul sous conditions, sinon t'attend) · 'you' (t'attend) · 'off' (ne se fait pas)
//   mode, value : le réglage du lanceur qui gouverne l'étape, et sa valeur (absente : celle par défaut, éteint).
function chainOf(m) {
  const dev = (m && m.devMode) || 'off', rec = (m && m.recetteMode) || 'off', rew = (m && m.reworkMode) || 'off', tri = (m && m.triage) || 'off', on = dev !== 'off';
  return [
    { key:'triage', icon:'🧹', label:T('Tri des réponses', 'Reply triage'), who: tri === 'on' ? 'auto' : 'off', mode:'triage', value: tri,
      note: tri === 'on' ? T('une réponse sans élément nouveau ne relance rien', 'a reply with nothing new restarts nothing') : tri === 'shadow' ? T('à blanc : le tri est noté, mais chaque réponse relance un diagnostic', 'dry run: the verdict is recorded, but every reply restarts a diagnosis') : T('éteint : chaque réponse relance un diagnostic', 'off: every reply restarts a diagnosis') },
    { key:'diagnosis', icon:'🔍', label:T('Diagnostic', 'Diagnosis'), who:'auto', note:T('part seul à l’arrivée d’une demande ou d’une réponse', 'starts by itself when a request or a reply arrives') },
    { key:'go', icon:'▶', label:T('Feu vert', 'Go-ahead'), who: on ? 'cond' : 'you',
      note: on ? T('seul quand le diagnostic conclut « correctif simple » ; sinon il t’attend', 'by itself when the diagnosis concludes "simple fix"; otherwise it waits for you') : T('il t’attend — et rien ne part tant que le développement est éteint', 'it waits for you — and nothing starts while development is off') },
    { key:'dev', icon:'🛠️', label:T('Développement', 'Development'), who: on ? 'auto' : 'off', mode:'dev', value: dev,
      note: on ? T('ouvre une PR, jamais mergée sans relecture', 'opens a PR, never merged without a review') : T('éteint : aucun correctif automatique', 'off: no automatic fix') },
    { key:'review', icon:'🔎', label:T('Relecture', 'Review'), who: on ? 'auto' : 'off', note:T('chaque PR ouverte par le lanceur est relue', 'every PR the launcher opens is reviewed') },
    { key:'testing', icon:'🖥️', label:T('Recette', 'Testing'), who: rec === 'on' ? 'auto' : 'off', mode:'recette', value: rec,
      note: rec === 'on' ? T('à l’écran, pour une PR qui touche un écran (captures en note)', 'on screen, for a PR that touches a screen (screenshots in a note)') : T('éteinte : aucune recette à l’écran', 'off: no on-screen testing') },
    { key:'rework', icon:'🔁', label:T('Reprise', 'Rework'), who: rew === 'on' ? 'auto' : 'you', mode:'rework', value: rew,
      note: rew === 'on' ? T('seule après une relecture « à reprendre » ou une recette KO', 'by itself after a "needs rework" review or failed testing') : T('elle t’attend : « Reprendre la PR »', 'it waits for you: "Rework the PR"') },
    { key:'delivery', icon:'🚀', label:T('Livraison', 'Delivery'), who: dev === 'merge' ? 'auto' : dev === 'relu' ? 'cond' : 'you',
      note: dev === 'merge' ? T('seule dès que build et tests sont verts, sans relecture', 'by itself as soon as build and tests are green, with no review')
        : dev === 'relu' ? T('seule pour un correctif « simple » couvert par un test, relu ✅ (et recette ✅) ; sinon elle t’attend', 'by itself for a "simple" fix covered by a test, reviewed ✅ (and tested ✅); otherwise it waits for you')
        : T('elle t’attend : « Livrer la PR »', 'it waits for you: "Ship the PR"') },
    { key:'production', icon:'🏁', label:T('Production', 'Production'), who:'auto', note:T('rebase, contrôles rejoués, merge, puis déploiement suivi jusqu’au bout', 'rebase, checks replayed, merge, then the deployment followed to the end') },
  ];
}
// Où une demande t'attend avec ces réglages, en une phrase. PURE (testée, idem).
function chainSummary(steps) {
  const mine = (steps || []).filter(s => s.who === 'you').map(s => s.label), cond = (steps || []).filter(s => s.who === 'cond').map(s => s.label);
  if (!mine.length && !cond.length) return T('Avec ces réglages, une demande va de bout en bout sans toi.', 'With these settings, a request goes from end to end without you.');
  return T('Avec ces réglages, une demande t’attend ', 'With these settings, a request waits for you ')
    + [mine.length ? T('à : ', 'at: ') + mine.join(', ') : '', cond.length ? T('parfois à : ', 'sometimes at: ') + cond.join(', ') : ''].filter(Boolean).join(T(' ; ', '; ')) + '.';
}
// Ce qui s'enchaîne SANS TOI après ton geste, d'après les réglages. PURE (testée, idem) : '' quand rien à annoncer.
function chainAfter(kind, m, armed) {
  const rec = m && m.recetteMode === 'on', rew = m && m.reworkMode === 'on';
  if (kind === 'go') return T('développement → relecture', 'development → review') + (rec ? T(' → recette à l’écran si la PR touche un écran', ' → on-screen testing if the PR touches a screen') : '')
    + (rew ? T(' (reprise automatique si l’une d’elles la refuse)', ' (automatic rework if one of them rejects it)') : '') + (armed ? T(', puis livraison seule si tout est ✅ (ta consigne) — sinon la PR revient vers toi', ', then unattended delivery if everything is ✅ (your standing order) — otherwise the PR comes back to you')
      : T(', puis la PR revient vers toi pour la livraison', ', then the PR comes back to you for delivery'));
  if (kind === 'pr') return T('rebase, contrôles rejoués (20 à 40 min), merge, déploiement — jusqu’en production', 'rebase, checks replayed (20 to 40 min), merge, deployment — all the way to production');
  return '';
}
const WHO_FR = { auto:T('🤖 seul', '🤖 by itself'), cond:T('🤖 ou ✋ selon le cas', '🤖 or ✋ depending'), you:T('✋ t’attend', '✋ waits for you'), off:T('⏸ éteint', '⏸ off') };
// Valeurs d'un réglage : leur nom, et ce que le choisir change (dit avant de confirmer).
const MODE_FR = {
  triage: { off:[T('éteint', 'off'), T('chaque réponse d’un demandeur relance un diagnostic.', 'every reply from a requester restarts a diagnosis.')],
    shadow:[T('à blanc', 'dry run'), T('le tri est noté pour être jugé, sans rien changer : chaque réponse relance encore un diagnostic.', 'the triage verdict is recorded to be judged, changing nothing: every reply still restarts a diagnosis.')],
    on:[T('allumé', 'on'), T('une réponse sans élément nouveau (un merci, un accusé de réception) ne relance plus de diagnostic.', 'a reply with nothing new (a thank-you, an acknowledgement) no longer restarts a diagnosis.')] },
  dev: { off:[T('éteint', 'off'), T('plus aucun correctif automatique ne part, même après un feu vert.', 'no automatic fix starts any more, even after a go-ahead.')],
    pr:[T('PR à valider', 'PR to approve'), T('chaque PR ouverte par le lanceur attend ta validation avant d’être livrée.', 'every PR the launcher opens waits for your approval before it ships.')],
    relu:[T('livraison seule si relue ✅', 'ships alone if reviewed ✅'), T('une PR relue ✅ part SEULE en production quand le correctif était « simple », couvert par un test et que sa recette est ✅ — seulement les PR ouvertes à partir de maintenant. Les autres attendent toujours ta validation.', 'a PR reviewed ✅ ships to production BY ITSELF when the fix was "simple", covered by a test and its testing is ✅ — only for the PRs opened from now on. The others still wait for your approval.')],
    merge:[T('merge sans relecture', 'merge without review'), ''] },
  recette: { off:[T('éteinte', 'off'), T('plus de recette à l’écran : la relecture part sans elle.', 'no more on-screen testing: the review starts without it.')],
    on:[T('allumée', 'on'), T('une PR qui touche un écran est déployée sur l’environnement de dev et recettée à l’écran avant sa relecture ; un verdict autre que ✅ retient une livraison seule.', 'a PR that touches a screen is deployed to the dev environment and tested on screen before its review; a verdict other than ✅ holds back an unattended delivery.')] },
  rework: { off:[T('éteinte', 'off'), T('après une relecture « à reprendre » ou une recette KO, la PR t’attend.', 'after a "needs rework" review or failed testing, the PR waits for you.')],
    on:[T('allumée', 'on'), T('après une relecture « à reprendre » ou une recette KO, le lanceur reprend la PR lui-même, puis la fait relire.', 'after a "needs rework" review or failed testing, the launcher reworks the PR itself, then has it reviewed.')] },
};
const MODE_VALUES = { triage:['off', 'shadow', 'on'], dev:['off', 'pr', 'relu'], recette:['off', 'on'], rework:['off', 'on'] };
let chainUi = { open: null, busy: false, result: null };   // open : { mode, value } à confirmer
async function sendMode(mode, value) {
  if (!canWrite || REMOTE || launcherHost(data) || chainUi.busy) return;
  chainUi.busy = true; chainUi.result = null; renderLauncher();
  let res;
  try {
    const r = await fetch('/api/launcher/mode', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ key: mode, value }) });
    const j = await r.json().catch(() => ({}));
    res = !r.ok || j.error ? { ok: false, text: '⛔ ' + (j.error || T('réglage refusé (' + r.status + ')', 'setting refused (' + r.status + ')')) } : { ok: true, text: '✅ ' + (j.message || T('réglage changé', 'setting changed')) };
  } catch { res = { ok: false, text: T('⛔ lanceur injoignable', '⛔ launcher unreachable') }; }
  chainUi = { open: res.ok ? null : chainUi.open, busy: false, result: res };
  say(res.text.split('\n')[0]);
  await loadLauncher(); if (launchMode) renderLauncher();
}
function chainSection(main, L) {
  const steps = chainOf(L), can = canWrite && !REMOTE && !launcherHost(data);   // les modes se changent sur le poste du lanceur
  main.append(el('h2', 'ibx-h', T('⚙️ Enchaînements — ce qui part seul', '⚙️ Chaining — what runs by itself')));
  main.append(el('div', 'meta', chainSummary(steps)));
  const row = el('div', 'chain');
  steps.forEach((s, i) => {
    if (i) row.append(el('span', 'ch-arr', '→'));
    const c = el('div', 'ch-step ' + s.who);
    c.append(el('div', 'ch-l', s.icon + ' ' + s.label), el('div', 'ch-w', WHO_FR[s.who]), el('div', 'ch-n', s.note));
    if (s.mode) {
      const vals = MODE_VALUES[s.mode].includes(s.value) ? MODE_VALUES[s.mode] : MODE_VALUES[s.mode].concat(s.value), sw = el('div', 'ch-sw');
      for (const v of vals) {
        const cur = v === s.value, b = el('button', 'quick' + (cur ? ' on' : ''), (MODE_FR[s.mode][v] || [v])[0]);
        b.disabled = cur || !can || chainUi.busy || !MODE_VALUES[s.mode].includes(v);
        b.title = cur ? T('Réglage actuel', 'Current setting') : !can ? T('Se change depuis le poste lui-même, écriture permise', 'Changed from the machine itself, with write allowed') : (MODE_FR[s.mode][v] || ['', ''])[1];
        b.onclick = () => { chainUi = { open: { mode: s.mode, value: v, label: s.label }, busy: false, result: null }; renderLauncher(); };
        sw.append(b);
      }
      c.append(sw);
    }
    row.append(c);
  });
  main.append(row);
  { const n = ((runData && runData.standing) || []).filter(x => x.state === 'armed').length;
    main.append(el('div', 'meta', T('Demande par demande : « 🤖 Livrer seule dès que relue ✅ », dans le détail d’une demande ou au moment du feu vert, la livre sans autre clic quelle que soit la valeur du réglage ci-dessus — ', 'Request by request: "🤖 Ship unattended once reviewed ✅", in a request’s detail or when giving the go-ahead, ships it with no further click whatever the setting above — ')
      + (n ? T(plural(n, 'consigne posée', 'consignes posées'), plural(n, 'standing order set', 'standing orders set')) : T('aucune consigne posée', 'no standing order set')) + '.')); }
  const o = chainUi.open;
  if (o) {
    const f = el('div', 'orderform confirm'), names = MODE_FR[o.mode];
    f.append(el('div', null, T('⚙️ ' + o.label + ' → « ' + names[o.value][0] + ' » : ', '⚙️ ' + o.label + ' → "' + names[o.value][0] + '": ') + names[o.value][1]));
    const ok = el('button', 'primary', T('Confirmer le réglage', 'Confirm the setting')); ok.disabled = chainUi.busy; ok.onclick = () => sendMode(o.mode, o.value);
    const cancel = el('button', null, T('Annuler', 'Cancel')); cancel.onclick = () => { chainUi = { open: null, busy: false, result: null }; renderLauncher(); };
    const a = el('div', 'actions'); a.append(ok, cancel);
    f.append(a, el('div', 'hint', T('Commande du lanceur « ' + o.mode + ' ' + o.value + ' » — elle vaut pour toutes les demandes, à partir de sa prochaine passe.', 'Launcher command "' + o.mode + ' ' + o.value + '" — it applies to every request, from its next pass on.')));
    main.append(f);
  }
  if (chainUi.busy) main.append(el('div', 'meta', T('Réglage en cours de transmission au lanceur…', 'Sending the setting to the launcher…')));
  else if (chainUi.result) main.append(el('pre', 'orderres ' + (chainUi.result.ok ? 'ok' : 'ko'), chainUi.result.text));
  if (!can) main.append(el('div', 'meta', T('Les réglages se changent depuis le poste lui-même (jamais à distance), écriture permise.', 'The settings are changed from the machine itself (never remotely), with write allowed.')));
}

// ── Runs du lanceur DANS LA LISTE (groupe 🤖) : une ligne par DEMANDE (runsByHd, plus bas) regroupant ses runs du jour (depuis minuit) et tout run en cours, avec le
// détail d'une session manuelle (conversation, fichiers, coût, PR). Lecture seule. Source : /api/launcher?hours=24, relu
// toutes les 30 s page visible (le serveur garde 15 s en cache) — aucune route nouvelle.
// launcherGroup est PURE (testée : server/test/page-pure.test.ts) : runs → éléments de liste ; la session headless
// d'un run en cours (même pid, ou même sessionId) est ABSORBÉE par lui — elle ne figure plus seule dans la liste.
// Étapes scriptées (go, merge, production, doc : pas de claude -p) : ligne sans conversation.
// Run TERMINÉ dont la conversation a été rouverte dans un onglet (« Reprendre ») : une session interactive porte son
// identifiant. Elle n'est PAS absorbée (c'est là qu'on répond) ; le run la désigne (`resumed`), pour y mener.
// Couleur (look) : en cours = busy · échec = waiting · PR qui attend la validation de l'utilisateur = ask · réussi = done —
// choisie par le serveur (run.view.look) ; vue absente : en cours ou neutre.
function launcherGroup(runs, waiting, open, since) {
  const SCRIPTED = ['go', 'merge', 'production', 'doc'];
  const wait = new Map((waiting || []).map(w => [String(w.hd), w]));
  const live = new Map();
  for (const s of open || []) if (s.headless) { if (s.pid) live.set('pid:' + s.pid, s); if (s.sessionId) live.set('sid:' + s.sessionId, s); }
  const tabs = new Set();
  for (const s of open || []) if (!s.headless && s.sessionId) tabs.add(s.sessionId);
  const latest = new Map();
  for (const r of runs || []) if (!latest.has(String(r.hd)) || latest.get(String(r.hd)).at < r.at) latest.set(String(r.hd), r);
  const items = [], absorbed = new Set();
  for (const r of runs || []) {
    if (!r.running && !(r.at >= since)) continue;
    const s = (r.pid && live.get('pid:' + r.pid)) || (r.liveSessionId && live.get('sid:' + r.liveSessionId)) || null;
    if (s) absorbed.add(s.sessionId);
    const w = latest.get(String(r.hd)) === r ? wait.get(String(r.hd)) || null : null;
    const o = [r.outcome, r.verdict].filter(Boolean).join(' · ');
    // Run que le lanceur note encore `running` sans process reconnu (fini à l'instant, résultat pas encore noté) : ni
    // le code brut « running », ni la couleur de l'attente de l'étape d'AVANT (vue du serveur : run `unsettled`).
    const pending = !r.running && !!r.view && r.view.run === 'unsettled';
    const look = r.running ? 'busy' : (r.view && r.view.look) || 'idle';
    const sessionId = (s && s.sessionId) || r.liveSessionId || r.sessionId || null;
    items.push({ kind:'run', key:'run:' + r.dir, run:r, wait:w, look, sessionId, resumed: !r.running && r.sessionId && tabs.has(r.sessionId) ? r.sessionId : null, scripted: SCRIPTED.includes(r.phase) && !sessionId,
      title: refOf(r.hd) + ' · ' + r.phase + (r.title ? ' — ' + r.title : ''), outcome: r.running ? T('en cours', 'running') : pending ? T('résultat attendu du lanceur', 'awaiting the launcher’s result') : o,
      at: r.at, since: r.running || r.minutes == null ? r.at : r.at + Math.round(r.minutes * 60000),
      model: (s && s.model) || r.model || null, tokens: (s && s.tokens) || r.tokens || null, reply: (s && s.reply) || r.reply || null,
      pid: r.pid || null, cwd: s ? s.cwd : null, tags: r.tags || (s && s.tags) || null,
      pr: w && w.prNumber ? w.prNumber : null, prUrl: w && w.prUrl ? w.prUrl : null });
  }
  items.sort((a, b) => (b.run.running - a.run.running) || b.at - a.at);
  return { items, absorbed };
}
// Une ligne par DEMANDE, pas par run : un HD qui passe diagnostic → dev → relecture → recette → merge faisait 5 lignes.
// runsByHd est PURE (testée : server/test/page-pure.test.ts) : éléments de launcherGroup → un élément par HD, qui
// REPREND le run en cours s'il y en a un, sinon le plus récent (titre, couleur, PR, conversation), et porte la liste de
// ses runs (du plus récent au plus ancien), leur enchaînement de phases et leur coût cumulé. Clé stable `hd:<n>` : la
// sélection survit au run suivant de la même demande.
function runsByHd(items) {
  const by = new Map();
  for (const it of items || []) { const k = String(it.run.hd); if (!by.has(k)) by.set(k, []); by.get(k).push(it); }
  const out = [];
  for (const [hd, list] of by) {
    list.sort((a, b) => b.at - a.at);
    const head = list.find(i => i.run.running) || list[0];
    const withPr = list.find(i => i.pr);
    const costs = list.filter(i => i.run.costUsd != null);
    out.push({ ...head, key: 'hd:' + hd, runs: list, runCount: list.length, phases: list.map(i => i.run.phase).reverse(),
      costTotal: costs.length ? Math.round(costs.reduce((s, i) => s + i.run.costUsd, 0) * 100) / 100 : null,
      pr: head.pr || (withPr ? withPr.pr : null), prUrl: head.prUrl || (withPr ? withPr.prUrl : null),
      // Tags de la demande : ceux de TOUS ses runs (diagnostic, dev, relecture…), sans doublon, le run repris d'abord.
      tags: (() => { const seen = new Set(), ts = []; for (const i of [head].concat(list)) for (const t of i.tags || []) { const k = t.axis + ':' + t.v; if (!seen.has(k)) { seen.add(k); ts.push(t); } } return ts.length ? ts : null; })() });
  }
  out.sort((a, b) => (b.run.running - a.run.running) || b.at - a.at);
  return out;
}
// Run de la demande affiché dans le détail : le run choisi dans la frise (clé de groupe → dossier du run), sinon celui
// que reprend la ligne.
const runPick = new Map();
function pickRun(it) {
  if (!it || !it.runs) return it;
  const dir = runPick.get(it.key), sub = dir && it.runs.find(r => r.run.dir === dir);
  return sub && sub.run.dir !== it.run.dir ? { ...sub, key: it.key, runs: it.runs, runCount: it.runCount, phases: it.phases, costTotal: it.costTotal, picked: true } : it;
}
// Chaque fenêtre relit le lanceur à son rythme (30 s) : la fiche et la mosaïque, sur deux écrans, se contredisaient
// jusqu'à la relecture de l'autre. Une lecture qui CHANGE la vue le dit donc aux autres fenêtres (runsTell), qui
// relisent aussitôt — la vue du serveur est en cache, elles reçoivent la même. `heard` : relecture demandée par une
// autre fenêtre, qui ne le redit pas.
let runText = null;
async function loadRuns(heard) {
  if (launcherOff()) { runData = null; return; }
  if (document.visibilityState === 'hidden' && runData) return;
  try {
    // L'heure du serveur (`now`) change à chaque vue calculée : elle ne compte pas pour dire que la vue a changé.
    const started = Date.now(), resp = await fetch(launcherApi('/api/launcher?hours=24&requests=1'), { cache:'no-store' }); launcherDown = !resp.ok && !!launcherHost(data); if (launcherDown) throw new Error('relais');
    const raw = await resp.text(), r = JSON.parse(raw), text = raw.replace(/"now":[0-9]+/, ''), moved = runText !== null && text !== runText;
    runText = text; runData = r && r.present ? r : null; runsRead = true;
    // Vue demandée AVANT une réponse à une carte : elle la rend encore ouverte, et la question serait reposée.
    if (runData && Array.isArray(runData.cards)) runData.cards = cardsStillOpen(runData.cards, cardSent, started); if (data) { renderList(); renderDetail(); }
    if (moved && heard !== true) runsTell({});
  } catch {}
  runsRead = true;
  if (pendingRun && data && runData) { const hd = pendingRun; pendingRun = null; openRun(hd); }
}
// Notification « HD-x t'attend » (cloche ou notification Windows ?run=x) : le DERNIER run de la demande, dans la liste ;
// à défaut (run d'avant minuit), la vue 🤖.
let pendingRun = new URLSearchParams(location.search).get('run');
function openRun(hd) {
  const it = allItems().filter(i => i.kind === 'run' && String(i.run.hd) === String(hd)).sort((a, b) => b.at - a.at)[0]
    || runGroup().aside.find(i => String(i.run.hd) === String(hd));   // écartée : la sélectionner la ramène dans la liste
  if (!it) { openLauncher(); return; }
  if (launchMode) closeLauncher();
  runPick.delete(it.key);
  select(it.key, true);
}
// Un run PRÉCIS d'une demande (ligne de l'écran « Sans terminal », headless.js) : la demande s'ouvre, sur ce run-là
// plutôt que sur celui qu'elle reprend. Run inconnu de la demande : elle s'ouvre comme d'habitude.
function openRunAt(hd, dir) {
  openRun(hd);
  const it = byKey('hd:' + hd); if (!it || !it.runs || selected !== it.key) return;
  const head = (it.runs.find(i => i.run.running) || it.runs[0]).run.dir;
  if (dir && it.runs.some(i => i.run.dir === dir)) rdShowTab(it.key, 'run');   // un run désigné : son onglet
  if (dir && dir !== head && it.runs.some(i => i.run.dir === dir)) { runPick.set(it.key, dir); runFile = null; renderDetail(true); }
}
// Session OUVERTE (onglet) qui porte une demande de cadrage : son numéro est cité dans le titre, le sujet actuel ou les
// derniers messages tapés. PURE (testée par server/test/page-pure.test.ts) : numéro de la demande de cadrage, sessions
// ouvertes → l'identifiant de la session, ou null. Un numéro plus long qui commence pareil n'est pas le même.
function scopingSession(ticket, open) {
  if (!/^\d{4,10}$/.test(String(ticket || ''))) return null;
  for (const s of open || []) {
    if (!s || s.headless || !s.sessionId) continue;
    if (citedIds([s.title, s.name, s.topicHd, ...(s.prompts || []).map(p => p && p.text)].filter(Boolean).join('\n')).includes(String(ticket))) return s.sessionId;
  }
  return null;
}
// Session de cadrage LANCÉE d'ici à l'instant (« Démarrer une session de cadrage », puis « Lancer ») : elle met quelques
// secondes à apparaître — plus avec un worktree à créer —, et scopingSession ne la reconnaît qu'à son premier message lu.
// D'ici là la demande redisait « cadrage à faire : aucune session ne la porte encore ». `scopeHeld` retient, par demande
// de cadrage, la session lancée et jusqu'à quand l'attendre (le délai du formulaire). scopeStarting est PURE (testée par
// server/test/page-pure.test.ts) : ce qui est retenu, demande de cadrage, sessions ouvertes, maintenant →
// { sid, starting } ou null. Session apparue : elle mène le cadrage, même avant son premier message (`starting` faux) ;
// pas encore là : en cours d'ouverture jusqu'au délai ; passé le délai, rien — le lancement n'a pas abouti.
const scopeHeld = new Map();
function scopeStarting(held, ticket, open, now) {
  const h = held && held.get(String(ticket)); if (!h || !h.sid) return null;
  if ((open || []).some(s => s && !s.headless && s.sessionId === h.sid)) return { sid: h.sid, starting: false };
  return now < h.until ? { sid: h.sid, starting: true } : null;
}
// Session OUVERTE (onglet) qui a repris le SUJET d'une demande du lanceur par le formulaire « Nouvelle session »
// (« Reprendre dans une session neuve », « Confier le geste », « Lancer la mise à jour de la configuration », dev en échec ou abandonné) : ce n'est pas la conversation
// d'un run, rien ne la reliait donc à la demande, qui restait « à toi » sans la citer. Ces formulaires posent un tag
// `fonction` (TAKEN_FN), qui suit la session d'une passation à l'autre ; une session qui cite seulement le numéro — on y
// parle de la demande — n'est pas une reprise. PURE (testée par server/test/page-pure.test.ts) : numéro de la demande,
// sessions ouvertes → l'identifiant de la session, ou null. Un numéro plus long qui commence pareil n'est pas le même.
const TAKEN_FN = ['reprise-demande', 'geste-confie', 'reglage-applique', 'dev-en-echec', 'dev-abandonne'];
function takeoverSession(hd, open) {
  if (!/^\d{4,10}$/.test(String(hd || ''))) return null;
  for (const s of open || []) {
    if (!s || s.headless || !s.sessionId) continue;
    const tags = s.tags || [];
    if (!tags.some(t => t && t.axis === 'fonction' && TAKEN_FN.includes(t.v))) continue;
    if (citedIds([s.title, s.name, s.topicHd, ...tags.map(t => t && t.axis === 'hd' && t.v), ...(s.prompts || []).map(p => p && p.text)].filter(Boolean).join('\n')).includes(String(hd))) return s.sessionId;
  }
  return null;
}
// Le chemin INVERSE : la demande du lanceur que porte une session, pour la dire sur sa fiche (numéro en lien vers le
// ticket, étape chez le lanceur). La conversation d'un run rouverte dans un onglet porte la demande de ce run ; une
// session qui a repris le sujet (tag TAKEN_FN, la règle de takeoverSession) porte la première demande qu'elle cite que
// le lanceur connaît — titre, tags, sujet actuel, puis messages tapés —, à défaut la première citée. PURE (testée par
// server/test/page-pure.test.ts) : session, runs et attentes de /api/launcher → { hd, title, stage, phase, listed } ou
// null. `phase` : run en cours ; `listed` : le lanceur a un run de la demande dans sa vue. Session du poste du lanceur
// seulement (`host` : son nom, '' quand c'est celui-ci).
function sessionRequest(it, runs, waiting, host) {
  if (!it || (it.machine || '') !== (host || '') || !it.sessionId) return null;
  const list = runs || [], waits = waiting || [];
  const own = list.find(r => r && r.sessionId === it.sessionId);
  let hd = own ? String(own.hd) : null;
  if (!hd) {
    const tags = it.tags || [];
    if (!tags.some(t => t && t.axis === 'fonction' && TAKEN_FN.includes(t.v))) return null;
    const cited = [];
    for (const s of [it.title, it.name, ...tags.map(t => t && t.axis === 'hd' && t.v), it.topicHd, ...(it.prompts || []).map(p => p && p.text)])
      for (const id of citedIds(String(s || ''))) if (!cited.includes(id)) cited.push(id);
    hd = cited.find(n => list.some(r => r && String(r.hd) === n) || waits.some(w => w && String(w.hd) === n)) || cited[0] || null;
  }
  if (!hd) return null;
  const mine = list.filter(r => r && String(r.hd) === hd).sort((a, b) => b.at - a.at), run = mine.find(r => r.running) || mine[0] || null;
  const w = waits.find(x => x && String(x.hd) === hd) || null;
  return { hd, title: (run && run.title) || (w && w.title) || '', stage: (run && ((run.view && run.view.stage) || run.stage)) || (w && w.stage) || null,
    phase: run && run.running ? run.phase || null : null, listed: !!run };
}
// Ce que le lanceur ajoute au lien ticket d'une session (ticketLink, cœur) : la demande qu'il suit pour elle — elle
// passe avant le ticket que la session cite — et, après le lien, son étape, qui ouvre la demande dans la page.
const sessionRequestOf = it => (runData ? sessionRequest(it, runData.runs, runData.waiting, launcherHost(data)) : null);
function requestStageLink(q, box) {
  if (!q || !(q.listed || q.stage)) return;
  const state = abandonedOf(q.hd) ? T('demande close', 'request closed') : q.phase ? '⏳ ' + (RUN_FR[q.phase] || q.phase) + T(' en cours', ' running') : q.stage ? STAGE_FR[q.stage] || q.stage : '';
  const a = el('a', null, state || T('voir la demande', 'view the request')); a.href = '#';
  a.title = T('Où en est la demande chez le lanceur — ouvre la demande dans la page', 'Where the request stands with the launcher — opens the request in the page');
  a.onclick = e => { e.preventDefault(); openRun(q.hd); }; box.append(' · ', a);
}
const runGroup = () => {
  const runs = runData ? runData.runs : [], waiting = runData ? runData.waiting : [], open = sessionsOn(launcherHost(data), data), cards = cardsOn() ? runData.cards || [] : [];
  // Les demandes VIVANTES, chacune avec tous ses runs connus : ce qui t'attend ne quitte pas la liste à minuit.
  const g = launcherGroup(shownRuns(runs, cards, midnight(), selected), waiting, open, 0);
  // Conversation d'un run reprise en session, puis passée à une session neuve (passation de contexte) : c'est la
  // neuve, encore ouverte, qui porte la suite — la demande ne redevient pas « à toi ».
  const far = launcherHost(data);
  for (const x of g.items) {
    // Lanceur d'un autre poste : ses runs sont de ce poste-là — ce que la page lit d'un run par les routes d'une
    // session (sa conversation) passe par le relais, comme pour une session de ce poste-là (`sx`).
    if (far) x.machine = far;
    // Cadrage ouvert depuis la demande, déjà mené dans une session ouverte : la demande ne dit plus « cadrage à faire ».
    const sc = x.run.view && x.run.view.scoping; if (sc) x.scoped = scopingSession(sc, open);
    // Session de cadrage lancée d'ici, pas encore reconnue : apparue, elle le mène ; sinon elle s'ouvre (`starting`).
    if (sc && !x.scoped) { const st = scopeStarting(scopeHeld, sc, open, Date.now()); if (st && st.starting) x.starting = st.sid; else if (st) x.scoped = st.sid; }
    // Sujet repris dans une session neuve, encore ouverte : c'est elle qui porte la suite (runTodo).
    if (!x.run.running) x.taken = takeoverSession(x.run.hd, open);
    if (x.resumed || x.run.running || !x.run.sessionId) continue;
    const heir = handoffHeir(x.run.sessionId, hostOf({ machine: launcherHost(data) }, data).handoffs);
    if (heir && (open || []).some(s => !s.headless && s.sessionId === heir)) x.resumed = heir;
  }
  // « À toi » : la ligne prend la couleur « attend ta décision » (un échec garde la sienne) ; rien sur un sujet abandonné.
  const marked = withCards(runsByHd(g.items), cards).map(it => {
    const todo = closedOf(it) === 'dropped' ? null : !it.run.running && abandonRefusedOf(it) ? { kind:'refused', text:T('⚠ Abandon refusé', '⚠ Drop refused') }
      : runTodo(it, goHeldFor(goHeld, it.run.hd, headDirOf(it)));
    // Reprise en session : ce n'est plus « à toi » ICI (ni couleur, ni compte, ni tableau) — la pastille le dit (`carried`).
    if (todo && todo.kind === 'resumed') return { ...it, carried: todo };
    // Carte répondue qu'aucun run n'a suivie : tant que le lanceur ne l'a pas lue, ce n'est plus « à toi » ; restée
    // sans suite, la pastille le dit au lieu de redemander de décider.
    // Sans « à toi » (demande en production…), la réponse pas encore lue la remet chez le lanceur (`answered`).
    const dt = !todo || todo.kind !== 'refused' ? decidedTodo(it) : null;
    if (dt && dt.state === 'pending') return { ...it, answered: true };
    if (dt && todo) return { ...it, todo: { ...todo, text: T('👉 Réponse sans suite', '👉 Answer not followed') }, look: it.look === 'waiting' ? it.look : 'ask' };
    return todo ?{ ...it, todo, look: it.look === 'waiting' ? it.look : 'ask' } : it;
  });
  // Demande ÉCARTÉE (« Écarter » : mosaïque, écran des demandes) et inchangée depuis : elle ne tient dans la liste que
  // par son « à toi » — sans run du jour, ni run en cours, ni carte, elle la quitte. L'écran 🤖 la garde, repliée (`aside`).
  const seen = runSeenRead(), today = midnight();
  const aside = marked.filter(it => it.todo && it.key !== selected && seen[it.key] === runSeenSig(it) && !it.run.running && !(it.cards && it.cards.length) && !(it.runs || [it]).some(x => x.run.at >= today));
  const k = keepSelectedRun(aside.length ? marked.filter(it => !aside.includes(it)) : marked, heldRun, selected);
  heldRun = k.held;
  return { items: k.items, absorbed: g.absorbed, aside };
};
// La demande OUVERTE dans le détail ne quitte pas la liste sous l'utilisateur. Une demande dont le dernier run date
// d'avant minuit n'y tient que par sa carte : la carte répondue (ou le feu vert donné), elle en sortait, la sélection
// tombait et la page revenait à la vue d'ensemble, le temps que le run suivant apparaisse. On garde la dernière copie
// vue de la demande sélectionnée (sans ses cartes, déjà traitées) jusqu'à ce que le lanceur la renvoie ou qu'on en
// sélectionne une autre. Cette copie date : elle ne propose plus AUCUN geste (ordres, abandon, consigne) — elle offrait
// « Livrer la PR » sur une PR dont la livraison venait d'être demandée. PURE (testée par server/test/page-cards.test.ts).
function keepSelectedRun(items, held, sel) {
  if (!sel || !String(sel).startsWith('hd:')) return { items, held: null };
  const cur = items.find(i => i.key === sel);
  if (cur) return { items, held: cur };
  if (!held || held.key !== sel) return { items, held: null };
  const { cards, todo, ...rest } = held;
  const run = rest.run && rest.run.view ? { ...rest.run, view: { ...rest.run.view, orders: [], abandon: false, standing: false } } : rest.run;
  const kept = { ...rest, run, look: run && run.running ? rest.look : 'idle' };
  return { items: items.concat(kept), held: kept };
}
// ── « À toi » : ce que la demande attend de l'UTILISATEUR, dit en clair sur sa ligne. Un diagnostic posé qui attend le
// feu vert avait la pastille d'un run simplement réussi : rien ne le distinguait d'une demande où il n'y a rien à faire.
// runTodo est PURE (testée : server/test/page-pure.test.ts) : élément d'une demande (un par HD) → { kind, text } ou
// null. Les cartes de questions d'abord (la page seule les connaît), puis le « à toi » de la VUE du serveur
// (run.view.todo, server/src/launcher-view.ts) : l'étape n'est plus relue ici, la pastille ne peut donc plus annoncer un
// geste que le détail n'offre pas. goGiven : feu vert donné ici à l'instant, le run `go` n'est pas encore apparu (goHeldFor).
// Conversation d'un run de la demande rouverte dans un onglet (`resumed`) : un « à toi » sans geste à donner au lanceur
// (geste manuel, suite à décider) devient « reprise en session » (`kind: 'resumed'`, `sid` : la session) — c'est elle
// qui porte la suite, et qui se signale quand elle attend. Un geste attendu PAR le lanceur (carte, PR, feu vert,
// clôture) reste annoncé : la session ne le donne pas à sa place. Pareil pour le SUJET repris dans une session neuve
// (`taken`, posé par la page : takeoverSession).
function runTodo(it, goGiven) {
  const r = it && it.run; if (!r || r.running) return null;
  const cards = it.cards || [];
  if (cards.some(c => c.kind === 'validation')) return { kind:'go', text:T('▶ Feu vert à donner', '▶ Go-ahead to give') };
  // Carte que l'orchestrateur pose de lui-même après une livraison : le flag de la PR est encore éteint en production.
  if (cards.length && cards.every(c => c.kind === 'flag')) return { kind:'question', text:T('🚩 Flag à allumer en prod', '🚩 Flag to turn on in prod') };
  // Même retour de l'orchestrateur après une livraison : la nouvelle version d'un script attend sa publication.
  if (cards.length && cards.every(c => c.kind === 'script')) return { kind:'question', text:T('📜 Script à publier', '📜 Script to publish') };
  // Même retour après une livraison : un réglage de configuration que la PR annonce attend d'être posé en production.
  if (cards.length && cards.every(c => c.kind === 'setting')) return { kind:'question', text:T('⚙️ Réglage à poser en prod', '⚙️ Setting to set in prod') };
  if (cards.length && cards.every(c => c.kind === 'kpi')) return { kind:'question', text:T('📊 Tableau de suivi à décider', '📊 Tracking board to decide') };
  if (cards.length) return { kind:'question', text: cards.length > 1 ? T('❓ ' + cards.length + ' cartes pour toi', '❓ ' + cards.length + ' cards for you') : T('❓ Question pour toi', '❓ Question for you') };
  const t = r.view && r.view.todo;
  if (!t) return null;
  if (t.kind === 'pr') return { kind:'pr', text:T('🚀 PR à valider', '🚀 PR to approve') };
  if (t.kind === 'refused') return { kind:'refused', text:T('⚠ Livraison refusée', '⚠ Delivery refused') };
  if (t.kind === 'go') return goGiven ? null : { kind:'go', text:T('▶ Feu vert attendu', '▶ Go-ahead awaited') };
  // Le diagnostic ne conclut pas à un correctif de code : annoncer un feu vert faisait croire qu'il restait à lancer un dev.
  // Cause hors de l'outil (`external`) : la note y laisse souvent un geste à faire ailleurs (infrastructure, autre dépôt,
  // prestataire) — « rien à corriger, à clore » le faisait oublier.
  if (t.kind === 'close') return goGiven ? null : { kind:'close', text: (r.view.fixKinds || []).includes('external') ? T('🔎 Cause hors de l’outil — suite à voir', '🔎 Cause outside the tool — next step to check') : T('✔ Pas de correctif à lancer — à clore', '✔ No fix to start — to close') };
  // Cadrage ouvert depuis la demande (la vue le porte : `scoping`) : c'est lui qui est attendu, pas un feu vert. Une
  // session ouverte qui porte la demande de cadrage (`scoped`, posé par la page : scopingSession) le mène — ce n'est
  // plus « à toi » ici, comme pour un sujet repris en session.
  if (t.kind === 'scope') {
    const sc = it.scoped || ((it.runs || []).find(x => x.scoped) || {}).scoped, n = r.view.scoping;
    if (sc) return { kind:'resumed', text:T('📐 Cadrage en cours en session', '📐 Scoping under way in a session'), sid: sc };
    // Session de cadrage lancée d'ici, qui n'est pas encore apparue (`starting`, posé par la page : scopeStarting).
    const st = it.starting || ((it.runs || []).find(x => x.starting) || {}).starting;
    if (st) return { kind:'resumed', text:T('⏳ Session de cadrage lancée', '⏳ Scoping session starting'), sid: st, starting: true };
    return goGiven ? null : { kind:'scope', text:T('📐 Cadrage à faire' + (n ? ' : demande ' + refOf(n) : ''), '📐 Scoping to do' + (n ? ': request ' + refOf(n) : '')) };
  }
  const tab = (t.kind === 'manual' || t.kind === 'other') && (it.resumed || ((it.runs || []).find(x => x.resumed) || {}).resumed
    || it.taken || ((it.runs || []).find(x => x.taken) || {}).taken);
  if (tab) return { kind:'resumed', text:T('↪ Reprise en session', '↪ Taken over in a session'), sid: tab };
  if (t.kind === 'manual') return goGiven ? null : { kind:'manual', text:T('🔧 Geste manuel à faire', '🔧 Manual action needed') };
  // Le diagnostic pose des questions à l'utilisateur, et la carte n'est pas lisible d'ici (sinon elle serait passée devant).
  if (t.kind === 'answer') { const n = r.view.answers; return goGiven ? null : { kind:'answer', text: n > 1 ? T('⚖️ ' + n + ' décisions attendues', '⚖️ ' + n + ' decisions awaited') : T('⚖️ Décision attendue', '⚖️ Decision awaited') }; }
  // Question rédigée pour un collègue, pas encore partie (la vue la porte : `ask`) : c'est l'envoi qui est attendu.
  if (t.kind === 'send') { const to = r.view.ask && r.view.ask.referent; return goGiven ? null : { kind:'send', text:T('✉️ Question à envoyer' + (to ? ' à ' + to : ''), '✉️ Question to send' + (to ? ' to ' + to : '')) }; }
  return { kind:'other', text:'👉 ' + (STAGE_FR[t.stage] || t.stage) };
}
// Enchaînement des phases d'une demande, du premier au dernier run ; au-delà de 5, seules les 5 dernières.
const phaseChain = phases => (phases.length > 5 ? ['…'].concat(phases.slice(-5)) : phases).map(p => RUN_FR[p] || p).join(' → ');
const RUN_FR = { diagnostic:'diagnostic', suite:T('suite', 'follow-up'), dev:'dev', relecture:T('relecture', 'review'), recette:T('recette', 'testing'), reprise:T('reprise', 'rework'), conflit:T('conflit', 'conflict'), relance:T('relance', 'restart'), reveil:T('réveil', 'wake-up'), go:'go', merge:'merge', production:'production', doc:'doc' };
// ── Run EN COURS : ce qu'il fait maintenant (`r.live`, lu par le serveur dans le transcript du run). runLiveLine est
// PURE (testée) : l'outil en cours et depuis quand, sinon le dernier texte de Claude ; `stale` quand le transcript n'a
// plus bougé depuis RUN_STALE_MS (une commande longue fait battre le transcript toutes les 30 s : le silence est anormal).
const RUN_STALE_MS = 3 * 60000;
const TOOL_ICON = { Bash:'⌨️', PowerShell:'⌨️', Edit:'✏️', Write:'✏️', MultiEdit:'✏️', NotebookEdit:'✏️', Read:'📖', Grep:'🔎', Glob:'🔎', Agent:'🤖', Task:'🤖', WebFetch:'🌐', WebSearch:'🌐', TodoWrite:'📋' };
function runLiveLine(live, now) {
  if (!live) return null;
  const tool = x => (TOOL_ICON[x.name] || '🔧') + ' ' + (x.label && x.label !== x.name ? x.name + ' : ' + x.label : x.name) + (x.since ? T(' · depuis ', ' · for ') + ago(now - x.since) : '');
  const stale = live.lastAt != null && now - live.lastAt > RUN_STALE_MS;
  const text = live.now ? '⏳ ' + tool(live.now) + (live.now.inner ? ' › ' + tool(live.now.inner) : '') : live.text ? '💬 ' + live.text : T('démarre…', 'starting…');
  const todos = live.todos && live.todos.total ? T('📋 ' + live.todos.done + '/' + live.todos.total + ' tâches', '📋 ' + live.todos.done + '/' + live.todos.total + ' tasks') + (live.todos.current ? ' · ' + live.todos.current : '') : null;
  const tools = (live.partial ? '≥ ' : '') + live.tools + T(' outils appelés', ' tool calls');
  const moved = live.lastAt != null ? T('dernier mouvement il y a ' + ago(now - live.lastAt), 'last activity ' + ago(now - live.lastAt) + ' ago') + (stale ? T(' — bloqué ?', ' — stuck?') : '') : null;
  return { text, todos, tools, moved, stale };
}
function runSub(it) {
  const r = it.run, multi = it.runCount > 1;
  const tail = multi ? [phaseChain(it.phases), it.runCount + ' runs' + (it.costTotal != null ? ' · ' + money(it.costTotal) : '')] : [];
  const lv = r.running ? runLiveLine(r.live, Date.now()) : null;
  // Immobile : l'alerte passe EN TÊTE — en fin de ligne, l'ellipse de la liste la mangerait.
  if (lv) return (lv.stale ? ['⚠️ ' + lv.moved] : []).concat([lv.text], tail).join(' · ');
  if (r.running) return [T('travaille' + (r.at ? ' depuis ' + ago(Date.now() - r.at) : ''), 'working' + (r.at ? ' for ' + ago(Date.now() - r.at) : ''))].concat(tail, it.reply ? [lastLine(it.reply)] : []).join(' · ');
  // « À toi » affiché en pastille devant la ligne (todoPill) : l'étape ne le redit pas.
  return [!it.todo && it.wait && STAGE_FR[it.wait.stage] ? STAGE_FR[it.wait.stage] : null, it.outcome || null, it.scripted ? T('étape scriptée', 'scripted step') : null]
    .concat(multi ? tail : [r.minutes != null ? Math.round(r.minutes) + ' min' : null, r.costUsd != null ? money(r.costUsd) : null]).filter(Boolean).join(' · ') || '—';
}
// ── Résultat d'un run : ce que le lanceur a CONSTATÉ, lu dans ses propres fichiers — report.json (production : verdict,
// PR, images déployées), verdict.json (recette : verdict, résumé, étapes) et steps.json (journal d'une étape
// SCRIPTÉE, la livraison : pas de session, donc pas de conversation — ses étapes sont tout ce qu'on peut en voir).
// runResult est PURE (testée) : null quand le run n'a aucun des trois (l'en-tête montre déjà son `detail`).
const STEP_ICON = { ok:'✅', ko:'❌', running:'⏳', pending:'○', skipped:'–', warn:'⚠️' };
// Une ligne par étape : { status, icon, title, detail, time }. Deux formes d'étape, un seul rendu — celle du journal
// (status pending|running|ok|ko|skipped, startedAt, endedAt, detail) et celle de la recette (status ok|ko|autre,
// observed). PURE (testée).
function stepRows(steps, now) {
  return (Array.isArray(steps) ? steps : []).filter(s => s && typeof s === 'object' && (s.title || s.key)).map(s => {
    const status = ['ok', 'ko', 'running', 'pending', 'skipped'].includes(s.status) ? s.status : 'warn';
    const a = Date.parse(s.startedAt), b = Date.parse(s.endedAt);
    const time = status === 'running' && a ? T('depuis ', 'for ') + ago(now - a) : a && b && b - a >= 1000 ? ago(b - a) : null;
    // Recette : ce qui a été constaté ne se répète pas sous une étape conforme (la note du run le dit déjà).
    const detail = s.detail != null ? String(s.detail) : s.observed != null && status !== 'ok' ? String(s.observed) : null;
    return { status, icon: STEP_ICON[status], title: String(s.title || s.key), detail: detail || null, time };
  });
}
// Journal d'étapes d'une livraison : où elle en est (titre), ses lignes, et `live` tant qu'il peut encore changer —
// la page le relit alors (un journal muet depuis 3 jours n'est plus relu : son processus est mort). PURE (testée).
function stepsResult(j, now) {
  if (!j || typeof j !== 'object' || !Array.isArray(j.steps)) return null;
  const rows = stepRows(j.steps, now);
  if (!rows.length) return null;
  const done = rows.filter(r => r.status === 'ok').length, cur = rows.find(r => r.status === 'running'), ko = rows.find(r => r.status === 'ko');
  const t = j.outcome === 'in-production' ? ['done', T('🚀 Livrée, en production', '🚀 Delivered, in production')]
    : j.outcome === 'refused' ? ['waiting', T('❌ Livraison non faite', '❌ Delivery not done')]
    : j.outcome === 'merged' ? (ko ? ['waiting', T('⚠️ Mergée — déploiement à regarder', '⚠️ Merged — deployment needs a look')] : ['busy', T('🚚 Mergée — déploiement en cours', '🚚 Merged — deploying')])
    : ['busy', T('🚚 Livraison en cours', '🚚 Delivery in progress')];
  const at = Date.parse(j.updatedAt);
  return { look: t[0], title: t[1] + ' · ' + done + '/' + rows.length + T(' étape', ' step') + (rows.length > 1 ? 's' : '') + (cur ? ' — ' + cur.title : ko ? ' — ' + ko.title : ''),
    lines: [], rows, pr: null,
    live: !['refused', 'in-production'].includes(j.outcome) && rows.some(r => r.status === 'running' || r.status === 'pending') && !(at && now - at > 72 * 3600000) };
}
function runResult(report, verdict, steps, now) {
  if (report && typeof report === 'object' && report.verdict) {
    const live = report.verdict === 'in-production';
    const lines = [[report.mergeSha ? 'merge ' + String(report.mergeSha).slice(0, 10) : null,
      report.files != null ? report.files + T(' fichier', ' file') + (report.files > 1 ? 's' : '') : null,
      Array.isArray(report.sides) && report.sides.length ? report.sides.join(' + ') : null].filter(Boolean).join(' · ')].filter(Boolean);
    for (const d of Array.isArray(report.deployments) ? report.deployments : [])
      lines.push(String(d.name || '?').replace(/-deployment$/, '') + ' ' + (d.tag || '?') + ' · '
        + (d.carries && d.rolledOut ? T('déployé', 'deployed') : d.carries ? T('pas encore déployé partout', 'not deployed everywhere yet') : T('ne porte pas le correctif', 'does not carry the fix')) + (d.reason ? ' (' + d.reason + ')' : ''));
    return { look: live ? 'done' : 'ask', title: live ? T('🚀 En production', '🚀 In production') : T('⏳ Pas encore en production (' + report.verdict + ')', '⏳ Not in production yet (' + report.verdict + ')'), lines,
      pr: Number(report.pr) > 0 ? Number(report.pr) : null };
  }
  if (verdict && typeof verdict === 'object' && verdict.verdict) {
    const v = String(verdict.verdict).toLowerCase(), n = Array.isArray(verdict.steps) ? verdict.steps.length : 0;
    const t = v === 'ok' ? ['done', T('✅ Recette OK', '✅ Testing OK')] : v === 'ko' ? ['waiting', T('❌ Recette KO', '❌ Testing failed')] : ['ask', T('❔ Recette non concluante', '❔ Testing inconclusive')];
    return { look: t[0], title: t[1] + (n ? ' · ' + n + T(' étape', ' step') + (n > 1 ? 's' : '') : ''), lines: verdict.summary ? [String(verdict.summary)] : [], rows: stepRows(verdict.steps, now), pr: null };
  }
  return stepsResult(steps, now);
}
// Carte du résultat : titre, lignes, puis une ligne par étape (statut, titre, durée, détail).
function resultCard(res) {
  const card = el('div', 'rcard ' + res.look); card.id = 'rcard'; card.append(el('div', 'rtitle', res.title));
  for (const l of res.lines) card.append(el('div', 'rline', l));
  for (const s of res.rows || []) {
    const row = el('div', 'rstep ' + s.status), txt = el('div', 'rt');
    txt.append(el('span', null, s.title)); if (s.time) txt.append(el('span', 'rw', ' · ' + s.time));
    if (s.detail) txt.append(el('div', 'rd', s.detail));
    row.append(el('span', 'ri', s.icon), txt); card.append(row);
  }
  return card;
}
// Note ouverte d'office dans le détail d'un run : celle que l'on vient relire — ce qui change pour le métier
// (production), le compte rendu de recette, la note de doc, sinon la note postée sur le ticket. PURE (testée).
function runNote(phase, files) {
  const names = (files || []).map(f => f.name), first = { production:'resolution.html', recette:'recettenote.html', doc:'docnote.html' }[phase];
  return [first, 'devnote.html', 'note.html'].find(n => n && names.includes(n)) || null;
}
// Demande vue de bout en bout (frise des runs) : du premier run à la fin du dernier, dont le temps de travail du
// lanceur (somme des durées de run) — le reste est de l'attente (feu vert, file du lanceur, déploiement). PURE (testée).
function runSpan(runs, now) {
  const rs = (runs || []).map(i => i.run).filter(Boolean);
  if (rs.length < 2) return null;
  const first = rs.reduce((a, b) => (b.at < a.at ? b : a)), last = rs.reduce((a, b) => (b.at > a.at ? b : a));
  const end = Math.max(...rs.map(r => r.running ? now : r.at + Math.round((r.minutes || 0) * 60000)));
  const total = Math.max(0, Math.round((end - first.at) / 60000)), work = Math.min(total, Math.round(rs.reduce((s, r) => s + (r.minutes || 0), 0)));
  return { from: first.phase, fromAt: first.at, to: last.phase, toAt: last.at, totalMin: total, workMin: work, waitMin: total - work, running: rs.some(r => r.running) };
}
// Verdict d'un run en clair pour la frise : une icône et un mot au lieu du code du lanceur (« ready · inconclusive »).
// Le code brut reste dans l'infobulle ; look colore la pastille d'après le verdict (null : couleur du run). PURE (testée).
function runVerdict(run) {
  if (!run || run.running) return { icon:'⏳', text:T('en cours', 'running'), look:'busy' };
  const o = String(run.outcome || ''), v = String(run.verdict || '').toLowerCase();
  // Abandon : la session a renoncé d'elle-même, avec un motif (runWhy le montre) — pas une panne.
  if (/^abandon/i.test(o)) return { icon:'🛑', text:T('abandonné', 'abandoned'), look:'waiting' };
  if (/fail|abandon|error|erreur|refus|denied|timeout|crash/i.test(o)) return { icon:'❌', text:T('échec', 'failed') + ' (' + o + ')', look:'waiting' };
  const V = { ok:['✅', 'OK', 'done'], ko:['❌', T('KO', 'failed'), 'waiting'], faux:['❌', T('faux', 'wrong'), 'waiting'], partiel:['◐', T('partiel', 'partial'), 'ask'],
    inconclusive:['❔', T('non concluant', 'inconclusive'), 'ask'], 'a-reprendre':['🔁', T('à reprendre', 'needs rework'), 'ask'] };
  if (V[v]) return { icon:V[v][0], text:V[v][1], look:V[v][2] };
  if (!v && /^(posted|ready|pr-open|merged|ok|success|done|in-production)$/i.test(o)) return { icon:'✅', text:T('terminé', 'done'), look:'done' };
  // Run `go` : l'étape scriptée qui transmet le feu vert — ni verdict ni code, le fait qu'il existe EST le résultat.
  if (!o && !v && run.phase === 'go') return { icon:'▶', text:T('feu vert donné', 'go-ahead given'), look:'done', named:true };
  return { icon:'•', text:[o, v].filter(Boolean).join(' · ') || '—', look:null };
}
// POURQUOI un run n'a pas abouti, sous sa ligne dans la chronologie. PURE (testée : server/test/page-pure.test.ts).
// Le motif du lanceur (`run.detail`) pour tout run fini qui n'est pas une réussite. Un run peut aussi se dire
// « terminé » alors que rien n'est livré : sa session a rendu son travail, puis les contrôles ont échoué (`repair`
// abandonnée) ou le lanceur a classé le développement sans suite (`ended` : l'état final de son dossier) — sans cette
// ligne, « terminé » est suivi de rien et rien ne dit pourquoi. look = celui de runVerdict.
function runWhy(run, look) {
  if (!run || run.running) return [];
  const rp = run.repair, ok = look === 'done' || look === 'busy', dead = /abandon|fail/i.test(String(run.ended || ''));
  if (rp && /abandon|fail|échec|echec|error/i.test(String(rp.outcome || '')))
    return [[T('⚠ Contrôles en échec, réparation abandonnée', '⚠ Checks failed, repair abandoned'), rp.reason, rp.detail].filter(Boolean).join(' — ')];
  if (!run.detail || (ok && !dead)) return [];
  return [(ok ? T('⚠ Terminé, mais rien de livré — ', '⚠ Done, but nothing delivered — ') : T('Le lanceur : ', 'The launcher: ')) + run.detail];
}
// report.json / verdict.json d'un run TERMINÉ, lus une fois (ils ne changent plus) ; la page les relit par
// /api/launcher/file, route existante — rien de neuf côté serveur. steps.json fait exception : le journal d'une
// livraison en route est RELU toutes les 5 s. Un run scripté n'est jamais « en cours » pour la page (pas de processus
// Claude) : sans cette relecture, sa carte resterait figée à sa première lecture.
const runAux = new Map();
// Faut-il (re)lire, et quoi ? PURE (testée). c = ce qu'on a déjà lu de ce run ({ at, busy, steps… }), names = ses fichiers.
function runAuxWant(c, names, now) {
  if (!c) return ['report.json', 'verdict.json', 'steps.json'].filter(n => names.includes(n));
  if (c.busy || !names.includes('steps.json') || now - c.at < 5000) return [];
  const res = c.steps ? stepsResult(c.steps, now) : null;
  return !c.steps || (res && res.live) ? ['steps.json'] : [];
}
async function loadRunAux(r) {
  if (r.running) return;
  const c = runAux.get(r.dir), want = runAuxWant(c, (r.files || []).map(f => f.name), Date.now());
  if (!want.length) return;
  const aux = c || {}; aux.busy = true; aux.at = Date.now(); runAux.set(r.dir, aux);
  for (const n of want) { try { aux[n.replace('.json', '')] = JSON.parse(await (await fetch(launcherApi('/api/launcher/file?path=') + encodeURIComponent(r.dir + '\\' + n), { cache:'no-store' })).text()); } catch {} }
  aux.busy = false; aux.at = Date.now();
  if (!detailKey || !detailKey.endsWith('|' + r.dir)) return;
  // Relecture du journal : la carte seule est remplacée — reconstruire le corps effacerait une consigne en cours de frappe.
  const old = c && $('rcard'), res = old && runResult(aux.report, aux.verdict, aux.steps, Date.now());
  if (old && res) old.replaceWith(resultCard(res)); else renderDetail(true);
}
let runFile = null, runFileText = null;      // fichier du run affiché dans le détail : 'dir/nom'
async function viewRunFile(it, name) {
  const key = it.run.dir + '/' + name;
  if (runFile === key) { runFile = null; runFileText = null; return renderDetail(true); }
  openRunFile(it, name);
}
// quiet : appelé PENDANT le rendu du détail (note ouverte d'office) — pas de re-rendu immédiat, seulement à la lecture.
async function openRunFile(it, name, quiet) {
  const key = it.run.dir + '/' + name;
  runFile = key; runFileText = name.endsWith('.png') ? null : '…'; if (!quiet) renderDetail(true);
  if (!name.endsWith('.png')) { let t; try { t = await (await fetch(launcherApi('/api/launcher/file?path=') + encodeURIComponent(it.run.dir + '\\' + name), { cache:'no-store' })).text(); } catch { t = T('(illisible)', '(unreadable)'); } if (runFile === key) { runFileText = t; renderDetail(true); } }
}
// Livraison DEMANDÉE que le lanceur n'a pas encore prise : il n'y a pas de run tant qu'il n'a pas fait sa passe, donc
// rien dans la frise — « Livrer la PR » semblait sans effet. PURE (testée) : { at } (moment de la demande, ou null si
// le lanceur ne le dit pas), sinon null dès que le run de livraison existe ou hors étape `delivering`.
function pendingDelivery(runs, wait) {
  if (!wait || wait.stage !== 'delivering') return null;
  const since = wait.since || null;
  const taken = (runs || []).some(x => x.run && x.run.phase === 'merge' && (!since || x.run.at >= since - 60000));
  return taken ? null : { at: since };
}
// L'attente de la DEMANDE : celle du run affiché, sinon celle du run qui la porte (un run plus ancien choisi dans la
// frise n'en a pas — le dernier run seul la tient).
const requestWait = it => it.wait || ((it.runs || []).find(x => x.wait) || {}).wait || null;
// Ce que le lanceur DIT de l'étape de la demande : le détail de son attente, ou — étape sans attente publiée (dev
// abandonné : le motif de son refus) — celui de l'étape, porté par les runs. Ordre déposé : l'étape est en train de
// changer, son mot ne vaut plus. PURE (testée : server/test/page-pure.test.ts) : attente, run → texte ou null.
function launcherSaid(wait, run) {
  if (wait) return wait.detail && !wait.dropped ? String(wait.detail) : null;
  return run && run.stageDetail ? String(run.stageDetail) : null;
}
// ── UNE phrase d'état en tête du détail. La pastille (l'étape), la phrase « à toi » (guideOf), le bandeau de livraison
// (deliveryState) et « Le lanceur dit » redisaient souvent la même chose : « À toi — PR à valider », puis « Pas encore en
// production — PR ouverte, pas encore livrée ». On ne retire que la redite ; un bandeau qui apprend autre chose reste.
// bandEcho est PURE (testée : server/test/page-head.test.ts) : g = l'entrée de guideOf, band = run.view.band, pend =
// pendingDelivery(), kinds = view.fixKinds → true quand le bandeau de livraison ne dit rien que la phrase « à toi » ne
// dise déjà. Jamais sans « à toi » (le bandeau est alors seul à dire où en est la livraison), ni pour une livraison
// demandée, en cours, échouée ou faite, ni quand il nomme un type de geste ou un flag que la phrase ne nomme pas.
function bandEcho(g, band, pend, kinds) {
  if (!band || pend || !g || g.closed || g.running || g.decided || !g.todo) return false;
  const k = g.todo.kind, ks = Array.isArray(kinds) ? kinds : [];
  if (band.kind === 'pr-open') return k === 'pr' || k === 'refused';
  if (band.kind === 'no-fix') return k === 'go' || k === 'answer' || k === 'scope';
  if (band.kind === 'nothing-to-fix') return k === 'close' && ks.every(x => x === 'none' || x === 'external');
  if (band.kind === 'manual-fix') return k === 'manual' && !ks.length;
  return false;
}
// « Le lanceur dit : … » redit-il ce qui est déjà écrit au-dessus (pastille, phrase d'état, bandeau) ? Comparaison par
// mots (sans accents ni casse, mots de 4 lettres et plus) : tous y sont, ou tous sauf un quand au moins quatre y sont
// (« diagnostic posé, aucun correctif lancé » sous « diagnostic posé » et « aucun correctif prêt »). Un mot du lanceur
// qui apporte autre chose (un verdict de relecture, les déploiements, le motif d'un refus) reste affiché.
// PURE (testée : server/test/page-head.test.ts) : said = launcherSaid(), shown = les textes déjà affichés → booléen.
function saidEcho(said, shown) {
  const words = t => String(t == null ? '' : t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 4);
  const mine = [...new Set(words(said))], seen = new Set((shown || []).flatMap(words));
  if (!mine.length) return true;
  const hit = mine.filter(w => seen.has(w)).length, miss = mine.length - hit;
  return miss === 0 || (miss === 1 && hit >= 4);
}
// ── EN-TÊTE COLLANT du détail d'une demande : la demande et la phrase d'état restent à l'écran quand on fait défiler.
// Les ordres ne collent pas et ne sont PAS déplacés dans l'en-tête (il est redessiné toutes les 2 s, une consigne en
// cours de frappe y serait effacée) : une fois #orders sorti de l'écran, l'en-tête montre sur sa ligne « à toi » un
// RACCOURCI vers l'ordre attendu (orderProxy) — il ramène aux ordres et y ouvre le formulaire. Collés sous l'en-tête,
// les ordres prenaient 118 px de plus : il restait 317 px à la conversation dans une fenêtre de 720.
// runStick est PURE (testée : server/test/page-head.test.ts) : hauteurs à l'écran de l'en-tête et de la zone →
// { head, top } — s'il colle, et la hauteur du bloc collant. Un en-tête trop haut ne colle pas.
const RD_HEAD_MAX = 0.4;
function runStick(headH, viewH) {
  const head = headH > 0 && headH <= viewH * RD_HEAD_MAX;
  return { head, top: head ? headH : 0 };
}
// Le raccourci de l'en-tête vers les ordres. PURE (testée). Boutons de la rangée des ordres, dans l'ordre
// ({ label, lead, open, off }) → { i, label, off, more } : le rang et le libellé de l'ordre à montrer — celui dont le
// formulaire est ouvert, sinon l'ordre attendu ; i = -1 quand aucun ne ressort —, et combien d'autres restent. null
// sans ordre.
function orderProxy(btns) {
  const list = Array.isArray(btns) ? btns : []; if (!list.length) return null;
  let i = list.findIndex(b => b && b.open); if (i < 0) i = list.findIndex(b => b && b.lead);
  return i < 0 ? { i: -1, label: '', off: false, more: list.length } : { i, label: String(list[i].label || ''), off: !!list[i].off, more: list.length - 1 };
}
// La rangée des ordres telle qu'elle est à l'écran, et le geste du raccourci : les ordres reviennent sous l'en-tête,
// et l'ordre demandé s'y ouvre s'il ne l'est pas déjà — son formulaire reste celui de #orders, jamais une copie.
const orderBtns = () => [...document.querySelectorAll('#orders .actions.omain > button')];
function ordersGo(i) {
  const main = $('main'), head = $('head'), ob = $('orders'); if (!main || !ob) return;
  const stuck = head && getComputedStyle(head).position === 'sticky';
  main.scrollTop += ob.getBoundingClientRect().top - main.getBoundingClientRect().top - (stuck ? head.offsetHeight : 0);
  const b = i >= 0 ? orderBtns()[i] : null;
  if (b && !b.disabled && !b.classList.contains('primary')) b.click();
}
// LA mesure de ce qui reste collé en haut du détail : le bas du bloc collant (en-tête, barre d'onglets quand elle
// colle), dans l'unité d'un `top` collant — compté depuis le bord intérieur de la zone, sous
// sa marge haute. 0 quand rien ne colle (téléphone, en-tête trop haut). Le parcours (railStick) et la conversation
// (runStuck) la lisent tous les deux : un bloc de plus qui colle s'ajoute ici, et nulle part ailleurs.
const RD_STUCK = ['head', 'rdtabs'];
// La barre d'onglets colle-t-elle sous le bloc collant (haut de `top` px) ? PURE (testée). Seulement si l'ensemble
// reste sous RD_TABS_MAX de la zone : dans une fenêtre basse, 36 px de plus pris à la lecture ne valent pas le raccourci.
const RD_TABS_MAX = 0.45;
function rdTabsStick(top, tabsH, viewH) {
  return tabsH > 0 && top + tabsH <= viewH * RD_TABS_MAX;
}
function rdStuck() {
  let n = 0;
  for (const id of RD_STUCK) {
    const e = $(id), cs = e && e.offsetParent ? getComputedStyle(e) : null;
    if (cs && cs.position === 'sticky') n = Math.max(n, (parseFloat(cs.top) || 0) + e.offsetHeight);
  }
  return Math.max(0, n);
}
let rdWatch = null, rdScroll = false, rdStuckWas = -1;
function fitRunStick() {
  const main = $('main'), head = $('head'), ob = $('orders');
  if (!main || !head || !head.classList.contains('rdhead')) return;
  // Un `top` collant se compte depuis le bord intérieur de la zone (sous sa marge haute) ; l'en-tête, lui, la recouvre.
  const pad = parseFloat(getComputedStyle(main).paddingTop) || 0, hh = head.offsetHeight;
  // Téléphone : rien ne colle (app.css), donc rien à réserver sous le bloc.
  const s = NARROW.matches ? { head: false, top: 0 } : runStick(hh, main.clientHeight), stuck = main.scrollTop > 0;
  head.classList.toggle('free', !s.head); head.classList.toggle('stuck', stuck && s.head);
  // Les ordres sont passés sous l'en-tête collé : son raccourci se montre (la place lui est réservée, rien ne bouge).
  head.classList.toggle('ordaway', s.head && !!ob && ob.offsetHeight > 0 && ob.getBoundingClientRect().bottom <= head.getBoundingClientRect().bottom + 4);
  // Pour les blocs qui collent plus bas (colonne des runs, onglets) : le `top` où finit le bloc collant.
  main.style.setProperty('--rdtop', Math.max(0, s.top - pad) + 'px');
  // La barre d'onglets colle dessous tant que le bloc entier laisse plus de la moitié de la zone au contenu (RD_TABS_MAX).
  { const tb = $('rdtabs'); if (tb) tb.classList.toggle('rdstick', !NARROW.matches && rdTabsStick(s.top, tb.offsetHeight, main.clientHeight)); }
  // Le bloc collant a changé de hauteur : le parcours et la conversation se recalent sans attendre le prochain dessin.
  const now = rdStuck(); if (now !== rdStuckWas) { rdStuckWas = now; railPlace(); runConvFit(); }
}
function watchRunStick() {
  const main = $('main');
  if (!rdScroll) { rdScroll = true; main.addEventListener('scroll', fitRunStick, { passive: true }); }
  // Jamais de mesure ici : le corps est en reconstruction, une mise en page forcée remettrait le défilement à zéro.
  if (typeof ResizeObserver !== 'function') { requestAnimationFrame(fitRunStick); return; }
  if (rdWatch) rdWatch.disconnect();
  rdWatch = new ResizeObserver(fitRunStick);
  for (const e of [main, $('head'), $('orders')]) if (e) rdWatch.observe(e);
}
// ── CHRONOLOGIE d'une demande : UN fil, du plus récent au plus ancien — ses runs, ce que tu as répondu depuis la page,
// et les échanges de la demande (notes, réponses, messages Teams). Avant : une frise de runs à l'horizontale d'un côté,
// les échanges repliés de l'autre, et nulle part ce que l'utilisateur avait répondu.
// requestTimeline est PURE (testée : server/test/page-timeline.test.ts).
//   runs      : les runs de la demande ({ dir, at, phase, running, minutes })
//   given     : ce que l'utilisateur a donné pour elle (givenRows, déjà filtré sur la demande)
//   exchanges : ses échanges, tels que le serveur les donne ({ id, date, author, text… })
// → lignes { kind: 'run' | 'given' | 'msg', at, end, gap, … }, la plus récente d'abord. `gap` : le temps écoulé depuis la
// fin de l'événement précédent quand il dépasse TL_GAP_MS — l'attente se lit entre deux lignes.
const TL_GAP_MS = 30 * 60000;
function requestTimeline(runs, given, exchanges, now) {
  const ev = [], mine = (given || []).filter(g => g && g.src === 'page');
  for (const r of runs || []) {
    if (!r || !r.at) continue;
    // Run `go` qui suit un feu vert donné d'ici : le même geste, déjà dit par la réponse.
    if (r.phase === 'go' && mine.some(g => ['go', 'answer', 'decide'].includes(g.order) && r.at >= g.at - 60000 && r.at - g.at < 30 * 60000)) continue;
    ev.push({ kind:'run', at: r.at, end: r.running ? now : r.at + Math.round((r.minutes || 0) * 60000), run: r });
  }
  for (const g of mine) ev.push({ kind:'given', at: g.at, end: g.at, given: g });
  for (const x of exchanges || []) {
    const t = x && x.date ? Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(x.date) ? x.date : x.date + 'Z') : NaN;
    if (t) ev.push({ kind:'msg', at: t, end: t, msg: x });
  }
  ev.sort((a, b) => a.at - b.at);
  let prev = null;
  for (const e of ev) { e.gap = prev && e.at - prev.end >= TL_GAP_MS ? e.at - prev.end : 0; prev = e; }
  return ev.reverse();
}
// ── OÙ ON EN EST, et quoi faire : la phrase en tête du détail. Le « à toi » et « qui a la main » viennent de la vue
// (serveur) et de la liste ; ici, les mots. guideOf est PURE (testée : server/test/page-timeline.test.ts) :
// g = { todo, cards, carried, starting, running, phase, dropped, ball, closed, pr } → { look, who, text }.
function guideOf(g) {
  const pr = g.pr ? ' #' + g.pr : '';
  if (g.closed) return { look:'idle', who:T('🏁 Demande close', '🏁 Request closed'), text:T('Plus rien à faire ici.', 'Nothing left to do here.') };
  if (g.running) return { look:'busy', who:T('🤖 Le lanceur travaille', '🤖 The launcher is working'),
    text:T('Run « ' + g.phase + ' » en cours : rien à faire pour l’instant, les gestes reviennent quand il a fini.', '"' + g.phase + '" run in progress: nothing to do for now, the orders come back when it is over.') };
  // Réponse donnée à une carte, qu'aucun run n'a encore suivie (`decided` : { state, effect, when, text }, posé par la
  // page quand elle tient lieu de « à toi ») : le lanceur va la lire ; une heure après, elle est restée lettre morte —
  // on rappelle ce qui a été décidé et le geste qui reste, au lieu de redemander de décider.
  if (g.decided && g.decided.state === 'pending') return { look:'busy', who:T('⏳ Réponse donnée — chez le lanceur', '⏳ Answer given — with the launcher'),
    text: g.decided.effect === 'none' ? T('Il lit ta réponse à sa prochaine passe : rien à refaire, le run qui en part apparaîtra ici.', 'It reads your answer on its next pass: nothing to redo, the run it starts will show here.')
      : T('Il lit ta réponse à sa prochaine passe et reprend la demande : rien à refaire d’ici là.', 'It reads your answer on its next pass and takes the request up again: nothing to redo until then.') };
  if (g.decided && g.todo) {
    const said = T('Tu as déjà répondu : « ' + g.decided.text + ' ». ', 'You already answered: "' + g.decided.text + '". ');
    return { look:'ask', who:T('👉 À toi — ta réponse' + (g.decided.when ? ' du ' + g.decided.when : '') + ' est restée sans suite', '👉 Your turn — your answer' + (g.decided.when ? ' of ' + g.decided.when : '') + ' was not followed'),
      text: said + (g.decided.effect === 'close' ? T('La demande n’a pas été close : le geste mis en avant ci-dessous la clôt, ta réponse y est reprise comme mot au demandeur.', 'The request was not closed: the highlighted order below closes it, with your answer taken up as the note to the requester.')
        : g.decided.effect === 'ask' ? T('La question n’a pas été préparée pour le collègue : reprends le sujet dans une session pour la lui poser, ta réponse y est reprise en consigne.', 'The question was not prepared for the colleague: take the subject over in a session to ask it, with your answer taken up as the instruction.')
        : g.decided.effect === 'go' ? T('Aucun correctif n’est parti : donne le feu vert ci-dessous, ta réponse y est reprise en consigne.', 'No fix started: give the go-ahead below, with your answer taken up as the instruction.')
        : T('Le lanceur n’a lancé aucun run depuis : s’il reste un geste, il est ci-dessous, ta réponse y est proposée.', 'The launcher started no run since: if an action remains, it is below, with your answer offered there.')) };
  }
  if (g.todo) {
    const text = {
      question: T('Réponds à la carte ci-dessous : le lanceur lit ta réponse à sa prochaine passe et reprend la demande.', 'Answer the card below: the launcher reads your answer on its next pass and takes the request up again.'),
      go: g.cards ? T('Décide sur la carte ci-dessous : « Lancer » met le correctif en file.', 'Decide on the card below: "Start" queues the fix.')
        : T('Donne le feu vert (avec une consigne au besoin) pour mettre le correctif en file ; sinon, abandonne le sujet.', 'Give the go-ahead (with an instruction if needed) to queue the fix; otherwise, drop the subject.'),
      pr: T('Valide la PR' + pr + ' : « Livrer » la mène jusqu’à la production sans autre intervention ; sinon fais-la relire ou reprendre.', 'Approve PR' + pr + ': "Ship" takes it to production with no further action; otherwise have it reviewed or reworked.'),
      refused: g.refusal ? g.refusal.why + ' ' + g.refusal.todo
        : T('La livraison de la PR' + pr + ' a été refusée : les gestes proposés sont ceux qui lèvent ce refus.', 'The delivery of PR' + pr + ' was refused: the orders offered are the ones that clear this refusal.'),
      scope: T('Un cadrage a été ouvert pour ce sujet : rien ne sera développé avant lui, et personne ne le mène à ta place. Le numéro ci-dessus est celui de la demande de cadrage : aucune session ne la porte encore. « Démarrer une session de cadrage » en prépare une neuve sur cette demande. Le feu vert reste possible si tu décides de t’en passer ; cette demande-ci se clôt avec le chantier.',
        'A scoping was opened for this subject: nothing will be developed before it, and nobody runs it for you. The number above is that of the scoping request: no session carries it yet. "Start a scoping session" prepares a fresh one on that request. The go-ahead stays possible if you decide to do without it; this request closes with the work.'),
      close: g.external ? T('Le diagnostic place la cause hors de l’outil : aucun correctif à lancer ici, mais sa note peut laisser un geste à faire ailleurs (infrastructure, autre dépôt, prestataire, autre équipe). Lis sa conclusion : si un geste reste, il se fait hors du lanceur ; une fois fait, ou s’il n’y en a pas, clos la demande, ton mot prévient le demandeur.', 'The diagnosis puts the cause outside the tool: no fix to start here, but its note may leave an action to take elsewhere (infrastructure, another repository, a supplier, another team). Read its conclusion: if an action remains, it is done outside the launcher; once done, or if there is none, close the request, your note tells the requester.')
        : T('Le diagnostic ne conclut à aucun correctif à lancer. Lis la fin de sa note, qui peut demander une vérification ou une réponse, puis clos la demande : ton mot prévient le demandeur.', 'The diagnosis concludes there is no fix to start. Read the end of its note, which may ask for a check or an answer, then close the request: your note tells the requester.'),
      manual: T('Un geste est à faire à la main (réglage, donnée…), pas un correctif de code. S’il revient à quelqu’un d’autre, « Confier le geste à quelqu’un » ouvre une session qui lui prépare le message. Une fois fait, « Geste fait — clore la demande » la clôt et ton mot prévient le demandeur.', 'A manual action is needed (setting, data…), not a code fix. If it is someone else’s to do, "Hand the action to someone" opens a session that drafts the message to them. Once done, "Action done — close the request" closes it and your note tells the requester.'),
      other: T('Décide de la suite : relancer un correctif, reprendre le sujet dans une session, ou abandonner.', 'Decide what comes next: start a fix again, take the subject over in a session, or drop it.'),
      answer: T('Le diagnostic te demande de trancher avant la suite : réponds aux questions sous sa dernière note, dans la demande. Le lanceur reprend à partir de ta réponse. Le feu vert reste possible, il partirait sans elle.', 'The diagnosis asks you to decide before going on: answer the questions under its last note, in the request. The launcher takes over from your answer. The go-ahead stays possible, it would start without it.'),
      send: T('La question' + askAbout(g.ask) + ' est rédigée dans la dernière note de la demande, rien n’est parti : envoie-la, puis pose la réponse en note sur la demande — le lanceur reprend à partir d’elle.', 'The question' + askAbout(g.ask) + ' is written in the last note of the request, nothing was sent: send it, then put the answer in a note on the request — the launcher takes over from it.'),
    }[g.todo.kind] || '';
    const next = g.modes ? chainAfter(g.todo.kind, g.modes, !!g.armed) : '';
    return { look: g.todo.kind === 'refused' ? 'waiting' : 'ask', who: T('👉 À toi — ', '👉 Your turn — ') + String(g.todo.text || '').replace(/^\S+\s+/, ''), text, ...(next ? { next } : {}) };
  }
  // Feu vert donné d'ici à l'instant (`goGiven`, goHeldFor) : la vue du serveur dit encore « à toi » quelques secondes.
  if (g.goGiven) return { look:'busy', who:T('⏳ Feu vert donné — chez le lanceur', '⏳ Go-ahead given — with the launcher'), text:T('Le correctif est en file : rien à refaire, la demande change d’étape dans quelques secondes.', 'The fix is queued: nothing to redo, the request changes stage within a few seconds.') };
  // Session de cadrage lancée d'ici, pas encore apparue (`starting`) : ni « à toi », ni déjà « reprise dans une session ».
  if (g.starting) return { look:'busy', who:T('⏳ Session de cadrage lancée', '⏳ Scoping session starting'),
    text:T('Elle s’ouvre dans son onglet : rien à refaire, la demande dira « cadrage en cours » dès qu’elle apparaît. Si elle n’apparaît pas, « Démarrer une session de cadrage » revient ici.', 'It is opening in its tab: nothing to redo, the request will say "scoping under way" as soon as it appears. If it does not appear, "Start a scoping session" comes back here.') };
  if (g.carried) return { look:'idle', who:T('↪ Reprise dans une session', '↪ Taken over in a session'), text:T('La suite se joue dans la session ouverte : c’est elle qui se signale quand elle t’attend.', 'What follows happens in the open session: it flags itself when it waits for you.') };
  if (g.dropped) return { look:'busy', who:T('⏳ Ordre déposé', '⏳ Order filed'), text:T('Le lanceur le prend à sa prochaine passe (une à deux minutes) : rien à refaire.', 'The launcher takes it on its next pass (one to two minutes): nothing to redo.') };
  if (g.ball === 'launcher') return { look:'busy', who:T('🤖 Chez le lanceur', '🤖 With the launcher'), text:T('Il a la main : rien à faire, il revient vers toi dès qu’une décision est nécessaire.', 'It has the ball: nothing to do, it comes back to you as soon as a decision is needed.') };
  if (g.ball === 'done') return { look:'done', who:T('🏁 Terminée', '🏁 Done'), text:T('Plus rien à faire ici.', 'Nothing left to do here.') };
  // Question partie par carte : on dit QUI est attendu, et que le feu vert n'est plus le geste attendu.
  if (g.ask && g.ball === 'other') return { look:'idle', who:T('⏳ Attend ' + g.ask.referent, '⏳ Waiting for ' + g.ask.referent),
    text:T('La question' + askAbout(g.ask) + ' lui est posée sur la demande : sa réponse relance le lanceur, rien n’est attendu de toi. Le feu vert reste possible ci-dessous si la décision change.', 'The question' + askAbout(g.ask) + ' was put to them on the request: their answer starts the launcher again, nothing is expected from you. The go-ahead stays available below if the decision changes.') };
  // Questions posées au demandeur par le diagnostic : c'est lui qu'on attend — dit, au lieu de « feu vert attendu ».
  if (g.asked && g.ball === 'other') return { look:'idle', who:T('⏳ Attend les réponses du demandeur', '⏳ Waiting for the requester’s answers'),
    text:T('Le diagnostic lui a posé ses questions sur la demande : sa réponse relance le lanceur, rien n’est attendu de toi. Le feu vert reste possible, il partirait sans ses réponses.', 'The diagnosis put its questions to them on the request: their answer starts the launcher again, nothing is expected from you. The go-ahead stays possible, it would start without their answers.') };
  if (g.ball === 'other') return { look:'idle', who:T('⏳ En attente de quelqu’un d’autre', '⏳ Waiting for someone else'), text:T('Rien n’est attendu de toi pour l’instant.', 'Nothing is expected from you for now.') };
  return { look:'idle', who:T('Rien n’est attendu de toi', 'Nothing is expected from you'), text:T('Les gestes ci-dessous restent possibles.', 'The orders below remain available.') };
}
// « sur <sujet> », pour les phrases qui parlent d'une question posée à un collègue ; '' sans sujet. PURE.
function askAbout(ask) { return ask && ask.subject ? T(' sur « ' + ask.subject + ' »', ' about "' + ask.subject + '"') : ''; }
const TL_KINDS = ['all', 'run', 'given', 'msg'], TL_SHOWN = 14;
let tlSig = null, tlAll = false, tlFilter = (() => { try { const v = localStorage.getItem('sd-tl-filter'); return TL_KINDS.includes(v) ? v : null; } catch { return null; } })();
const tlOpen = new Set();   // échanges dépliés (leur identifiant) : gardés d'un redessin à l'autre
// Filtre en vigueur. Le choix que le navigateur garde (`sd-tl-filter`) l'emporte toujours ; sans choix, les échanges
// seuls quand le parcours (#rdrail) porte déjà les runs et les réponses — et qu'il y a des échanges à montrer —,
// sinon tout, comme avant. PURE (testée : server/test/page-rail.test.ts).
function tlPick(stored, rail, msgs) {
  return stored || (rail && msgs ? 'msg' : 'all');
}
const tlDay = t => new Date(t).toLocaleDateString(LOCALE, { weekday:'short', day:'2-digit', month:'2-digit' });
// Redessinée seule quand elle change (runs, réponses, échanges, run affiché, filtre) : le corps du détail n'est
// reconstruit qu'au changement de run, et un échange déplié ne se referme pas sous les yeux.
function renderTimeline(it) {
  const box = $('tl'), r = it.run; if (!box) return;
  const hd = String(r.hd), c = hdInfo[hd], h = c && c.value, ex = h && Array.isArray(h.exchanges) ? h.exchanges : [], runs = it.runs || [it];
  const given = givenRows(runData && runData.given, null, Date.now()).filter(g => g.hd === hd);
  const pend = pendingDelivery(it.runs, requestWait(it)), live = runs.some(x => x.run.running), rail = railOn();
  const sig = JSON.stringify([r.dir, rail, tlFilter, tlAll, [...tlOpen], pend, it.costTotal, runs.map(x => [x.run.dir, x.run.running, x.run.outcome, x.run.verdict, x.run.minutes, x.run.costUsd, x.run.detail, x.run.ended, x.run.repair && x.run.repair.outcome]),
    given.map(g => g.at), ex.length, ex.length ? ex[ex.length - 1].id : 0, live ? Math.floor(Date.now() / 60000) : 0]);
  if (sig === tlSig) return;
  tlSig = sig; box.replaceChildren();
  const now = Date.now(), byDir = new Map(runs.map(x => [x.run.dir, x]));
  const all = requestTimeline(runs.map(x => x.run), given, ex, now), count = k => all.filter(e => e.kind === k).length;
  const flt = tlPick(tlFilter, rail, count('msg'));
  const rows = flt === 'all' ? all : requestTimeline(flt === 'run' ? runs.map(x => x.run) : [], flt === 'given' ? given : [], flt === 'msg' ? ex : [], now);
  box.append(el('h2', null, T('Chronologie de ' + refOf(hd), 'Timeline of ' + refOf(hd)) + ' (' + plural(runs.length, 'run', 'runs') + (it.costTotal != null ? ' · ' + money(it.costTotal) : '') + ')'));
  const sp = runSpan(runs, now);
  if (sp) {
    const line = el('div', 'rspan', dur(sp.totalMin) + (sp.running ? T(' jusqu’ici', ' so far') : T(' au total', ' in all')) + T(', dont ', ': ')
      + dur(sp.workMin) + T(' de travail et ', ' of work and ') + dur(sp.waitMin) + T(' d’attente', ' of waiting') + (rail ? T(' — le plus récent en haut', ' — newest first') : T(' — le plus récent en haut ; cliquer sur un run pour l’afficher', ' — newest first; click a run to show it')));
    line.title = T('Travail : la somme des durées des runs. Attente : le temps entre deux runs (feu vert, file du lanceur, déploiement).',
      'Work: the runs’ durations added up. Waiting: the time between two runs (go-ahead, launcher queue, deployment).');
    box.append(line);
  }
  const FILTER_FR = { all:T('Tout', 'All'), run:T('Runs', 'Runs'), given:T('Tes réponses', 'Your answers'), msg:T('Échanges', 'Exchanges') };
  const bar = el('div', 'lf tl-filter');
  for (const k of TL_KINDS) {
    const n = k === 'all' ? all.length : count(k); if (k !== 'all' && !n) continue;
    const b = el('button', 'quick' + (flt === k ? ' on' : ''), FILTER_FR[k] + ' · ' + n);
    b.onclick = () => { tlFilter = k; tlAll = false; try { localStorage.setItem('sd-tl-filter', k); } catch {} renderTimeline(it); };
    bar.append(b);
  }
  if (bar.children.length > 2) box.append(bar);
  const list = el('div', 'tl');
  if (pend) {
    const p = el('div', 'tl-row pend'); p.append(el('span', 'tl-when', pend.at ? hhmm(pend.at) : ''), el('span', 'tl-dot'),
      el('span', 'tl-what', T('🚀 Livraison demandée — ⏳ le lanceur la prend à sa prochaine passe, son run apparaîtra ici.', '🚀 Delivery requested — ⏳ the launcher takes it on its next pass, its run will show here.')));
    list.append(p);
  }
  const headDir = (runs.find(i => i.run.running) || runs[0]).run.dir;     // le run que reprend la ligne
  let day = null;
  for (const e of tlAll ? rows : rows.slice(0, TL_SHOWN)) {
    const d = tlDay(e.at); if (d !== day) { day = d; list.append(el('div', 'tl-day', d)); }
    const row = el('div', 'tl-row ' + e.kind), what = el('span', 'tl-what');
    if (e.kind === 'run') {
      const xr = e.run, x = byDir.get(xr.dir), rv = runVerdict(xr), shown = xr.dir === r.dir;
      row.className += ' ' + (rv.look || (x && x.look) || 'idle') + (shown ? ' on' : '');
      what.append(el('b', null, rv.named ? rv.icon + ' ' + rv.text : RUN_FR[xr.phase] || xr.phase),
        ' ' + [rv.named || rv.text === '—' ? null : rv.icon + ' ' + rv.text, xr.minutes != null ? Math.round(xr.minutes) + ' min' : null, xr.costUsd != null ? money(xr.costUsd) : null].filter(Boolean).join(' · '));
      if (shown && !rail) what.append(el('span', 'tag cl', T('affiché', 'shown')));
      for (const w of runWhy(xr, rv.look)) what.append(el('div', 'tl-sub', w));
      row.title = (shown ? T('Run affiché dans « Run et conversation »', 'Run shown in "Run and conversation"') : T('Cliquer pour afficher ce run (fichiers, conversation)', 'Click to show this run (files, conversation)'))
        + (xr.running ? '' : T(' — code du lanceur : ', ' — launcher code: ') + ([xr.outcome, xr.verdict].filter(Boolean).join(' · ') || '—'));
      row.onclick = () => { if (xr.dir === headDir) runPick.delete(it.key); else runPick.set(it.key, xr.dir); runFile = null; rdShowTab(it.key, 'run'); renderDetail(true); railReveal(); };
    } else if (e.kind === 'given') {
      const l = givenLine(e.given);
      what.append(el('b', null, T('Toi · ', 'You · ') + l.head)); if (l.more) what.append(' — ' + l.more);
      if (e.given.said) what.append(el('div', 'tl-sub', T('Le lanceur : ', 'The launcher: ') + e.given.said));
    } else {
      const m = hdExchangeRows([e.msg])[0], id = String(e.msg.id), open = tlOpen.has(id), text = m.text || '';
      if (m.mine) row.className += ' mine';
      what.append(el('b', null, m.head.split(' · ').slice(1).join(' · ')));
      if (text) what.append(el('div', 'tl-text' + (open ? ' open' : ''), open ? text : text.replace(/\s*\n\s*/g, ' · ').slice(0, 400)));
      if (text.length > 220 || text.includes('\n')) { row.className += ' more'; row.title = open ? T('Cliquer pour replier', 'Click to fold') : T('Cliquer pour lire en entier', 'Click to read in full'); row.onclick = () => { if (String(getSelection())) return; open ? tlOpen.delete(id) : tlOpen.add(id); renderTimeline(it); }; }
    }
    row.prepend(el('span', 'tl-when', hhmm(e.at)), el('span', 'tl-dot'));
    row.append(what); list.append(row);
    if (e.gap) list.append(el('div', 'tl-gap', '⏳ ' + dur(Math.round(e.gap / 60000))));
  }
  box.append(list);
  if (!tlAll && rows.length > TL_SHOWN) {
    const b = el('button', 'quick', T('Voir toute la chronologie (' + (rows.length - TL_SHOWN) + ' de plus)', 'Show the whole timeline (' + (rows.length - TL_SHOWN) + ' more)'));
    b.onclick = () => { tlAll = true; renderTimeline(it); }; box.append(b);
  }
}
// ── PARCOURS d'une demande (#rdrail) : ses runs et ce que l'utilisateur a donné depuis la page, en colonne à droite du
// détail, toujours à l'écran. Avant, choisir un run dans la chronologie changeait un bloc affiché 2 400 px plus bas.
// La colonne n'existe que si la zone est assez large (app.css : requête de conteneur sur main) et que la demande a
// plus d'une ligne à y montrer ; sinon la chronologie reste telle qu'elle était, runs compris.
// railRows est PURE (testée : server/test/page-rail.test.ts) : les lignes de requestTimeline (sans les échanges), le
// run affiché, « tout déplier », le nombre de lignes montrées d'office → { rows, more }. Le run affiché n'est jamais
// replié : la liste s'allonge jusqu'à lui.
const RAIL_SHOWN = 8;
function railRows(events, shown, all, limit) {
  const ev = (events || []).filter(e => e && (e.kind === 'run' || e.kind === 'given'));
  const at = ev.findIndex(e => e.kind === 'run' && e.run.dir === shown), keep = all ? ev.length : Math.max(limit, at + 1);
  const rows = ev.slice(0, keep).map(e => e.kind === 'run'
    ? { kind:'run', at: e.at, dir: e.run.dir, phase: e.run.phase, on: e.run.dir === shown, running: !!e.run.running, minutes: e.run.minutes != null ? Math.round(e.run.minutes) : null, cost: e.run.costUsd != null ? e.run.costUsd : null, gapMin: Math.round((e.gap || 0) / 60000) }
    : { kind:'given', at: e.at, given: e.given, gapMin: Math.round((e.gap || 0) / 60000) });
  return { rows, more: ev.length - rows.length };
}
let rdRailSig = null, rdRailAll = false, rdRailKey = null;   // « tout déplier » vaut pour la demande, pas pour le run
// Du texte est-il sélectionné DANS le parcours ? (On ne le redessine pas dessous, et le clic qui finit la sélection ne choisit rien.)
function railSel(box) { const s = getSelection(); return !!(s && String(s) && s.anchorNode && box.contains(s.anchorNode)); }
// La colonne est-elle à l'écran ? (masquée par la feuille de style quand la zone est étroite, par renderRail quand
// la demande n'a qu'une ligne.) La chronologie s'y règle : filtre par défaut, mention « affiché ».
// Rien n'est mesuré ici : railOn est appelée PENDANT la reconstruction du corps, quand main ne contient encore que
// son début — une mesure y forcerait une mise en page, et le défilement de main retomberait à zéro (un clic sur un
// fichier du run renvoyait en haut de la page). La largeur est lue après coup par railPlace (`rdWide`).
let rdWide = false;
function railOn() { const c = $('rdcols'); return rdWide && !!c && !c.classList.contains('norail'); }
// Bas du bloc collant de main (en-tête, et ordres quand ils collent), compté depuis le haut de son contenu (0 quand
// rien ne colle) : le parcours colle dessous, et le run choisi s'y cale. Mesuré par rdStuck, pas supposé.
function railStick(main) {
  return rdStuck();
}
// Amène le bloc « Run affiché » en haut de la zone visible, sous l'en-tête collant. Rejoué pendant trois secondes : la
// note du run, lue à son ouverture, reconstruit le corps (le défilement repart de zéro), et ce qui est au-dessus
// (demande, diagnostic, développement) se remplit à la lecture. Dès que l'utilisateur défile, clique ou tape, on arrête.
let rdRevealTok = 0;
function railReveal() {
  const main = $('main'); if (!main) return;
  const tok = ++rdRevealTok, evs = ['wheel', 'touchstart', 'mousedown', 'keydown'], stop = () => { if (tok === rdRevealTok) rdRevealTok++; for (const e of evs) removeEventListener(e, stop, true); };
  for (const e of evs) addEventListener(e, stop, { capture: true, passive: true });
  const go = () => {
    const rh = $('runhead'), t = rh && (rh.previousElementSibling || rh); if (tok !== rdRevealTok || !t || !t.offsetParent) return;   // onglet du run caché : rien à mesurer
    const by = t.getBoundingClientRect().top - main.getBoundingClientRect().top - (parseFloat(getComputedStyle(main).paddingTop) || 0) - railStick(main) - 6;
    if (Math.abs(by) >= 1) main.scrollTop += by;
  };
  go(); for (const ms of [150, 500, 1000, 2000, 3000]) setTimeout(go, ms);
  setTimeout(stop, 3100);
}
// Où le parcours colle, et la hauteur qu'il peut prendre avant de défiler lui-même : sous l'en-tête collant.
function railPlace() {
  const box = $('rdrail'), cols = $('rdcols'), main = $('main'); if (!box || !cols || !main) return;
  // La feuille de style dit si la zone est assez large (--rdwide, posée par la requête de conteneur) ; un changement
  // redessine la chronologie sans attendre le prochain passage.
  const wide = getComputedStyle(cols).getPropertyValue('--rdwide').trim() === '1';
  if (wide !== rdWide) { rdWide = wide; renderDetail(); }
  if (!railOn()) return;
  const cs = getComputedStyle(main), top = railStick(main), room = Math.max(160, main.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0) - top);
  if (box.style.top !== top + 'px') box.style.top = top + 'px';
  if (box.style.maxHeight !== room + 'px') box.style.maxHeight = room + 'px';
}
// Coque du corps : #body > #rdcols > #rdmain (tout ce que le corps contenait, dans le même ordre) + #rdrail.
function railWrap(rdmain, it) {
  const body = el('div'), cols = el('div'), rail = el('div'); body.id = 'body'; cols.id = 'rdcols'; rail.id = 'rdrail';
  rdmain.replaceWith(body); rdmain.id = 'rdmain'; cols.append(rdmain, rail); body.append(cols);
  if (rdRailKey !== it.key) { rdRailKey = it.key; rdRailAll = false; }
  rdRailSig = null; renderRail(it);
}
// Redessiné seul quand il change (runs, réponses, run affiché), jamais sous une sélection de texte faite dedans ;
// son défilement est gardé. L'en-tête, lui, est refait toutes les 2 s.
function renderRail(it) {
  const box = $('rdrail'), cols = $('rdcols'), r = it.run; if (!box || !cols) return;
  const hd = String(r.hd), runs = it.runs || [it], now = Date.now(), live = runs.some(x => x.run.running);
  const given = givenRows(runData && runData.given, null, now).filter(g => g.hd === hd);
  const pend = pendingDelivery(it.runs, requestWait(it));
  requestAnimationFrame(railPlace);   // après l'en-tête, rempli plus bas dans le même passage
  const sig = JSON.stringify([r.dir, rdRailAll, pend, it.costTotal, runs.map(x => [x.run.dir, x.run.running, x.run.outcome, x.run.verdict, x.run.minutes, x.run.costUsd, x.look]), given.map(g => g.at), live ? Math.floor(now / 60000) : 0]);
  if (sig === rdRailSig) return;
  // Colonne encore vide (corps en reconstruction) : rien à protéger, et lire la sélection forcerait une mise en page.
  if (box.firstChild && railSel(box)) return;
  rdRailSig = sig;
  const { rows, more } = railRows(requestTimeline(runs.map(x => x.run), given, [], now), r.dir, rdRailAll, RAIL_SHOWN);
  // Une seule ligne : rien à choisir, la colonne prendrait la place du contenu pour rien.
  const off = rows.length + more < 2; cols.classList.toggle('norail', off);
  if (off) { box.replaceChildren(); return; }
  const keep = box.firstChild ? box.scrollTop : 0, byDir = new Map(runs.map(x => [x.run.dir, x])), headDir = (runs.find(i => i.run.running) || runs[0]).run.dir, sp = runSpan(runs, now);
  const when = t => new Date(t).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });
  const h = el('h2', null, [T('Parcours', 'Path'), plural(runs.length, 'run', 'runs'), it.costTotal != null ? money(it.costTotal) : null, sp ? dur(sp.totalMin) : null].filter(Boolean).join(' · '));
  if (sp) h.title = dur(sp.totalMin) + (sp.running ? T(' jusqu’ici', ' so far') : T(' au total', ' in all')) + T(', dont ', ': ') + dur(sp.workMin) + T(' de travail et ', ' of work and ') + dur(sp.waitMin) + T(' d’attente', ' of waiting');
  const list = el('div', 'rr-list');
  if (pend) { const p = el('div', 'rr pend'), t = el('span', 'rr-t'); t.append(el('b', null, T('🚀 Livraison demandée', '🚀 Delivery requested')), el('small', null, (pend.at ? when(pend.at) + ' · ' : '') + T('⏳ prochaine passe du lanceur', '⏳ next launcher pass'))); p.append(el('span', 'rr-dot'), t); list.append(p); }
  for (const x of rows) {
    const row = el('div', 'rr ' + x.kind), t = el('span', 'rr-t');
    if (x.kind === 'run') {
      const i = byDir.get(x.dir), xr = i.run, rv = runVerdict(xr);
      row.className += ' ' + (rv.look || i.look || 'idle') + (x.on ? ' on' : '') + (x.running ? ' live' : '');
      t.append(el('b', null, rv.named ? rv.icon + ' ' + rv.text : RUN_FR[x.phase] || x.phase), rv.named || rv.text === '—' ? '' : ' ' + (x.running ? rv.icon + ' ' + rv.text : rv.icon),
        el('small', null, [when(x.at), x.minutes != null ? x.minutes + ' min' : null, x.cost != null ? money(x.cost) : null].filter(Boolean).join(' · ')));
      row.title = [x.on ? T('Run affiché — cliquer pour y aller', 'Run shown — click to go to it') : T('Cliquer pour afficher ce run (fichiers, conversation)', 'Click to show this run (files, conversation)'),
        x.running ? null : rv.text + T(' — code du lanceur : ', ' — launcher code: ') + ([xr.outcome, xr.verdict].filter(Boolean).join(' · ') || '—'), ...runWhy(xr, rv.look)].filter(Boolean).join('\n');
      row.onclick = () => {
        if (railSel(box)) return;
        rdShowTab(it.key, 'run');   // le run se lit dans son onglet : on le montre avant d'y défiler
        if (!x.on) { if (x.dir === headDir) runPick.delete(it.key); else runPick.set(it.key, x.dir); runFile = null; renderDetail(true); }
        railReveal();
      };
    } else {
      const l = givenLine(x.given);
      t.append(el('b', null, T('Toi · ', 'You · ') + l.head), el('small', null, when(x.at)));
      row.title = [l.more, x.given.said ? T('Le lanceur : ', 'The launcher: ') + x.given.said : null].filter(Boolean).join('\n');
    }
    row.prepend(el('span', 'rr-dot')); row.append(t); list.append(row);
    if (x.gapMin) list.append(el('div', 'rr-gap', '⏳ ' + dur(x.gapMin) + T(' d’attente', ' of waiting')));
  }
  box.replaceChildren(h, list);
  if (more > 0) {
    const b = el('button', 'quick', T('Voir tout le parcours (' + more + ' de plus)', 'Show the whole path (' + more + ' more)'));
    b.onclick = () => { rdRailAll = true; renderRail(it); }; box.append(b);
  }
  if (keep) box.scrollTop = keep;
}
// Détail d'une DEMANDE du lanceur, du plus utile au plus détaillé : où on en est et quoi faire (en-tête), les gestes,
// la chronologie, la demande elle-même, ce qui a été développé, puis le run affiché (fichiers, conversation — suivie
// en direct pendant le run).
function renderRunDetail(it, force) {
  const main = $('main'), r = it.run;
  // Clé de détail = demande + run : le corps se reconstruit quand la demande passe au run suivant ou qu'on en choisit
  // un autre dans la chronologie.
  const dk = it.key + '|' + r.dir;
  // Résultat constaté (report.json / verdict.json) ; sa PR complète celle de la demande quand le lanceur ne la
  // donnait plus (étape scriptée hors attente : pas de `waiting`, donc pas de PR — l'en-tête n'avait aucun lien).
  loadRunAux(r);
  const aux = runAux.get(r.dir) || {}, res = runResult(aux.report, aux.verdict, aux.steps, Date.now());
  if (res && res.pr && !it.pr) it = { ...it, pr: res.pr, prUrl: ui().prUrl ? ui().prUrl + res.pr : null };
  if (detailKey !== dk || force) {
    rdOpen(it, detailKey);
    // Changement de run : sa note s'ouvre d'office (sauf fichier déjà choisi dans ce run).
    if (detailKey !== dk && !(runFile && runFile.startsWith(r.dir + '/'))) { const n = !r.running && runNote(r.phase, r.files); if (n) openRunFile(it, n, true); else { runFile = null; runFileText = null; } }
    detailKey = dk; main.replaceChildren();
    const head = el('div'); head.id = 'head'; const acts = el('div'); acts.id = 'dacts'; const body = el('div'); body.id = 'body'; main.append(head, body);
    // Sous l'en-tête collant, ce qui se consulte sans devoir rester à l'écran (flags, suivi) : redessiné avec lui.
    { const more = el('div'); more.id = 'headx'; head.after(more); }
    if (res) body.append(resultCard(res));
    // Deux colonnes : `body` devient la colonne principale (#rdmain) d'un nouveau #body, à côté du parcours (#rdrail).
    railWrap(body, it);
    // Bloc « Piloter » dans le CORPS (reconstruit au changement de run seulement) : la consigne en cours de frappe ne
    // doit pas être effacée par le rafraîchissement de l'en-tête, toutes les 2 s.
    const ob = el('div', 'orders'); ob.id = 'orders'; body.append(ob); renderOrders(it);
    // Les questions au diagnostic, juste sous les ordres : on les pose au moment de décider, pas après avoir défilé.
    const ax = el('div'); ax.id = 'askx'; body.append(ax); askSig = null;
    const hx = el('div'); hx.id = 'hdx'; body.append(hx); hdxSig = null;
    const tl = el('div'); tl.id = 'tl'; body.append(tl); tlSig = null; tlAll = false; renderTimeline(it);
    const hr = el('div'); hr.id = 'hdr'; body.append(hr); hdrSig = null;
    // Ce qui a été diagnostiqué, puis développé, quel que soit le run affiché.
    const gx = el('div'); gx.id = 'diagx'; body.append(gx); diagxSig = null;
    const dx = el('div'); dx.id = 'devx'; body.append(dx); devxSig = null;
    // Le RUN affiché : ce qu'il a coûté, ses fichiers, sa conversation, et ce qu'on peut en faire (la reprendre dans un onglet).
    body.append(el('h2', null, T('Run affiché — ', 'Run shown — ') + (RUN_FR[r.phase] || r.phase) + T(' du ', ' of ') + new Date(r.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' })));
    const rh = el('div'); rh.id = 'runhead'; body.append(rh, acts);
    if (r.files && r.files.length) {
      body.append(el('h2', null, T('Fichiers du run', 'Run files')));
      const fl = el('div', 'lf');
      for (const f of r.files) { const b = el('button', 'quick' + (runFile === r.dir + '/' + f.name ? ' on' : ''), f.name); b.title = Math.max(1, Math.round(f.size / 1024)) + T(' Ko', ' KB'); b.onclick = () => viewRunFile(it, f.name); fl.append(b); }
      body.append(fl);
      if (runFile && runFile.startsWith(r.dir + '/')) {
        const name = runFile.slice(r.dir.length + 1);
        if (name.endsWith('.png')) { const img = el('img', 'lview'); img.src = launcherApi('/api/launcher/file?path=') + encodeURIComponent(r.dir + '\\' + name); body.append(img); }
        else if (name.endsWith('.html') && runFileText !== '…') body.append(noteFrame(runFileText || ''));
        else if (runFileText === '…') body.append(loader(T('lecture…', 'loading…')));
        else body.append(el('pre', 'lview', runFileText));
      }
    }
    if (it.sessionId) { body.append(el('h2', null, T('Conversation complète', 'Full conversation')), convPane()); applyConvView(it); }
    else body.append(el('div', 'empty', it.scripted ? T('Étape scriptée du lanceur : aucune session Claude, donc pas de conversation (voir ses étapes ci-dessus quand elle en écrit, et ses fichiers).', 'Scripted launcher step: no Claude session, so no conversation (see its steps above when it writes some, and its files).') : T('Conversation introuvable : identifiant de session inconnu pour ce run.', 'Conversation not found: unknown session id for this run.')));
    rdPanes(it);
    watchRunStick();
  }
  // L'étape de la demande change sans changement de run (ordre pris, livraison démarrée) : le corps n'est pas reconstruit,
  // le bloc « Piloter » doit suivre quand même — sinon « Livrer la PR » reste offert alors que la livraison tourne.
  // Jamais sous les doigts : ni ordre en cours, ni saisie ; un formulaire ouvert ne cède qu'à la livraison.
  { const vw = viewOf(it), stg = vw.stage, ob = $('orders');
    const sig = ordersSig(vw, { dropped: !!(it.wait && it.wait.dropped), minute: stg === 'delivering' ? Math.floor(Date.now() / 60000) : '', cards: cardsOn(), decided: decidedSig(it), standing: standingSig(r.hd),
      closed: closedOf(it), abandonedAt: (abandonedOf(r.hd) || {}).at, refusedAt: (abandonRefusedOf(it) || {}).at, carried: it.carried ? it.carried.sid + (it.carried.starting ? ':…' : '') : '' });
    if (ob && orderUi.key === it.key && orderUi.sig !== sig && !orderUi.busy && !ob.contains(document.activeElement) && (!orderUi.open || stg === 'delivering')) {
      const first = orderUi.sig === undefined; orderUi.sig = sig;
      if (!first) { if (stg === 'delivering') orderUi.open = null; renderOrders(it); }
    } }
  renderRail(it);
  renderTimeline(it);
  // EN-TÊTE (redessiné toutes les 2 s) : la demande, où elle en est, et ce qui est attendu — rien du run affiché.
  const head = $('head'), more = $('headx'); head.replaceChildren(); more.replaceChildren(); head.className = it.look + ' rdhead' + (head.classList.contains('free') ? ' free' : '') + (head.classList.contains('stuck') ? ' stuck' : '') + (head.classList.contains('ordaway') ? ' ordaway' : '');
  // Run plus ancien choisi dans la chronologie : le « à toi », les cartes et le run en cours restent ceux de la DEMANDE.
  const vw = viewOf(it), wait = requestWait(it), withPr = it.pr ? it : (it.runs || []).find(x => x.pr) || it, req = (it.picked && byKey(it.key)) || it;
  head.append(el('div', 'dtitle', refOf(r.hd) + (r.title ? ' — ' + r.title : '')));
  // Demande close : la pastille le dit, au lieu de l'étape où elle s'est arrêtée (« dev abandonné » à côté de
  // « Demande close ») ; l'étape reste lisible au survol.
  const chip = el('span', 'chip'), stageLabel = stageWord(vw) || T('sans étape', 'no stage'), shut = closedOf(req);
  chip.append(el('span', 'dot'), shut ? (shut === 'dropped' && (abandonedOf(r.hd) || {}).delivered ? T('livrée sans code', 'delivered without code') : shut === 'dropped' && (abandonedOf(r.hd) || {}).noFix ? T('close sans correctif', 'closed without a fix') : CLOSED_FR[shut]) : stageLabel);
  if (shut) chip.title = T('Arrêtée à l’étape : ', 'Stopped at stage: ') + stageLabel;
  head.append(chip);
  { const a = prLink(withPr); if (a) head.append(' ', a); }
  { const dt = decidedTodo(req), dd = dt ? decidedState(req).all[0] : null;
    const gin = { decided: dt ? { state: dt.state, effect: dt.effect, when: decidedWhen(dd.at), text: decidedSummary(dd) } : null, todo: req.todo || null, goGiven: goHeldFor(goHeld, r.hd, headDirOf(req)), cards: (req.cards || []).length, carried: !!req.carried, starting: !!(req.carried && req.carried.starting), running: !!req.run.running, phase: RUN_FR[req.run.phase] || req.run.phase, dropped: !!(wait && wait.dropped), ball: vw.ball, ask: vw.ask || null, external: (vw.fixKinds || []).includes('external'), closed: closedOf(req) === 'dropped', pr: withPr.pr || null, modes: runData, armed: (standingOf(r.hd) || {}).state === 'armed', asked: !!vw.asked,
      refusal: req.todo && req.todo.kind === 'refused' && wait ? refusalHelp(wait.refusal) : null }, g = guideOf(gin);
    // Le bandeau de livraison et le mot du lanceur ne s'affichent que s'ils disent autre chose que cette phrase.
    const pend = pendingDelivery(it.runs, wait), ds = closedOf(req) === 'dropped' ? null : deliveryState(vw.band, vw.stage, withPr.pr || null, pend, vw.fixKinds, flagsNamed(vw.fixFlags, vw.flags), settingsDue(vw.flags));
    const box = el('div', 'guide ' + g.look), gh = el('div', 'ghead'); gh.append(el('div', 'gw', g.who)); box.append(gh, el('div', 'gt', g.text));
    // Raccourci vers les ordres, visible une fois qu'ils ont défilé sous l'en-tête (classe ordaway, fitRunStick).
    { const btns = orderBtns(), px = orderProxy(btns.map(b => ({ label: b.textContent, lead: b.classList.contains('lead'), open: b.classList.contains('primary'), off: b.disabled })));
      if (px) {
        const ga = el('div', 'gacts');
        if (px.i >= 0) { const b = el('button', 'lead', px.label); b.disabled = px.off; b.onclick = () => ordersGo(px.i); ga.append(b); }
        if (px.more) { const b = el('button', 'quick', (px.i >= 0 ? T(px.more > 1 ? px.more + ' autres ordres' : '1 autre ordre', px.more > 1 ? px.more + ' other orders' : '1 other order') : T(px.more > 1 ? px.more + ' ordres' : '1 ordre', px.more > 1 ? px.more + ' orders' : '1 order')) + ' ↑'); b.onclick = () => ordersGo(-1); ga.append(b); }
        gh.append(ga);
      } }
    if (g.next) box.append(el('div', 'gt gn', T('Ensuite, sans toi : ', 'Then, without you: ') + g.next + '.'));
    { const said = launcherSaid(wait, req.run); if (said && !saidEcho(said, [chip.textContent, g.who, g.text, ds && ds.text])) box.append(el('div', 'gs', T('Le lanceur dit : ', 'The launcher says: ') + said)); }
    // Les erreurs de la fin du journal du contrôle en échec : de quoi juger, sans ouvrir un journal de plusieurs Mo.
    if (g.refusal && g.refusal.errors.length) {
      const d = el('details', 'gerr'); if (refusalOpen.has(String(r.hd))) d.open = true;
      d.ontoggle = () => { if (d.open) refusalOpen.add(String(r.hd)); else refusalOpen.delete(String(r.hd)); };
      d.append(el('summary', null, T('Erreurs du journal' + (g.refusal.log ? ' « ' + g.refusal.log + ' »' : '') + ' (' + g.refusal.errors.length + ')', 'Log errors' + (g.refusal.log ? ' "' + g.refusal.log + '"' : '') + ' (' + g.refusal.errors.length + ')')),
        el('pre', null, g.refusal.errors.join('\n')));
      box.append(d);
    }
    head.append(box);
    if (ds && !bandEcho(gin, vw.band, pend, vw.fixKinds)) head.append(el('div', 'dstate ' + ds.look, ds.text)); }
  { const oc = closedOf(req) === 'dropped' ? null : openAtDelivery(vw.band, req.cards); if (oc) head.append(el('div', 'dstate cards', oc.text)); }
  { const fb = vw.flags ? flagBlock({ flags: vw.flags }) : null; if (fb) more.append(fb); }
  { const tb = vw.tracking ? trackBlock({ tracking: vw.tracking }) : null; if (tb) more.append(tb); }
  { const lv = r.running ? runLiveLine(r.live, Date.now()) : null;
    if (lv) {
      const box = el('div', 'runlive' + (lv.stale ? ' stale' : ''));
      box.append(el('div', 'rl-now', lv.text));
      if (lv.todos) box.append(el('div', 'rl-sub', lv.todos));
      if (r.live.now && r.live.text) box.append(el('div', 'rl-sub', '💬 ' + r.live.text));
      box.append(el('div', 'rl-sub', [lv.tools, lv.moved].filter(Boolean).join(' · ')));
      head.append(box);
    } }
  fillExchanges(String(r.hd));
  fillRequest(String(r.hd));
  fillDiagRecap(it);
  fillAsk(it);
  fillDevRecap(it);
  fillDecide(it);
  // LE RUN AFFICHÉ (plus bas, sous la chronologie) : son état, ce qu'il a coûté, sa conversation à reprendre.
  const rh = $('runhead');
  if (rh) {
    rh.replaceChildren();
    const rc = el('span', 'chip ' + it.look); rc.append(el('span', 'dot'), (r.running ? T('travaille · depuis ' + ago(Date.now() - r.at), 'working · for ' + ago(Date.now() - r.at)) : (it.outcome || T('terminé', 'done')) + T(' · il y a ' + ago(Date.now() - it.since), ' · ' + ago(Date.now() - it.since) + ' ago')));
    rh.append(rc);
    if (it.model) rh.append(modelBadge(it.model));
    if (it.tokens) rh.append(el('span', 'tok', T('  ·  contexte ', '  ·  context ')), ctxGauge(it.tokens));
    if ($('conv')) rh.append(runConvLink());
    rh.append(el('div', 'meta', [T('🤖 lanceur · ', '🤖 launcher · ') + (RUN_FR[r.phase] || r.phase), T('lancé le ', 'started ') + new Date(r.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }),
      r.minutes != null ? Math.round(r.minutes) + ' min' : null, r.turns ? r.turns + T(' tours', ' turns') : null, r.costUsd != null ? (Math.round(r.costUsd * 100) / 100).toLocaleString(LOCALE) + ' $' : null,
      it.pid ? 'pid ' + it.pid : null, it.sessionId].filter(Boolean).join(' · ')));
    if (r.detail) rh.append(el('div', 'meta', r.detail));
    rh.append(el('div', 'banner', runBanner(!!r.running, !!(it.sessionId || r.sessionId), vw.run === 'unsettled', !!r.cwdGone, !!it.resumed)));
    if (runRefusal && runRefusal.sid === (r.sessionId || it.sessionId) && !r.running && Date.now() - runRefusal.at < 60000) rh.append(el('pre', 'orderres ko', T('⛔ Conversation non rouverte : ', '⛔ Conversation not reopened: ') + runRefusal.text));
  }
  actionBar($('dacts'), it, actionsFor(it, actionCtx(it)));
  runConvFit();
}
// ── La conversation du run affiché : une seule molette ──
// Elle restait une boîte de hauteur fixe (--paneh : la fenêtre moins 250 px, réglée pour le détail d'une session) tout
// en bas d'une page qui défile déjà : il fallait amener la boîte à l'écran, puis défiler dedans, et la molette passait
// de l'un à l'autre. Ici la boîte prend au plus la hauteur VISIBLE de la page sous l'en-tête collant (#conv.fillv,
// --convh, app.css) : arrivée en bas de page, elle la remplit exactement. Le fil (.convlist) reste l'élément qui
// défile — « ↓ fin », le maintien en bas pendant un run, « charger plus ancien » et la position gardée par onglet en
// dépendent — et la molette est aiguillée : vers le bas, la PAGE défile d'abord jusqu'à ce que la boîte soit calée
// sous l'en-tête, puis le fil ; vers le haut, le fil jusqu'à son début, puis la page (relais de app.js, PANES).
// PURE (testée : server/test/run-conv-page.test.ts) : la hauteur laissée à la conversation, en px — celle de la zone
// qui défile, moins ce qui reste collé en haut, sa marge du bas et un écart de 8 px. 0 : trop peu de place (moins de
// 240 px), la boîte garde sa hauteur d'avant.
function runConvRoom(mainH, stuck, padBottom) {
  const h = Math.floor((+mainH || 0) - (+stuck || 0) - (+padBottom || 0) - 8);
  return h >= 240 ? h : 0;
}
// PURE (testée) : de combien la PAGE défile pour un cran de molette `dy` donné sur la conversation, quand celle-ci
// est encore `gap` px plus bas que sa place sous l'en-tête. 0 : la molette revient au fil (ou au relais de app.js).
function runConvWheel(gap, dy) {
  return dy > 0 && gap > 1 ? Math.min(dy, gap) : 0;
}
// Ce qui reste collé en haut de la page quand elle défile (en-tête, ordres, barre d'onglets : rdStuck), compté ici
// depuis le BORD de la zone, marge haute comprise — le bloc collant la recouvre, et la conversation se mesure depuis
// ce bord. Sans la marge, la boîte calée commençait sous l'en-tête, plus haut que son bas de toute la marge.
function runStuck() {
  const n = rdStuck(), m = $('main');
  return n > 0 && m ? n + (parseFloat(getComputedStyle(m).paddingTop) || 0) : 0;
}
// De combien la conversation est plus bas que sa place sous l'en-tête (négatif : plus haut) ; null si elle ne s'affiche
// pas. Le rapport `k` ramène les mesures d'écran aux px de défilement (réglage de taille de la page).
function runConvGap() {
  const m = $('main'), w = $('conv'); if (!m || !w || !w.offsetParent) return null;
  const mr = m.getBoundingClientRect(), k = mr.height ? m.offsetHeight / mr.height : 1;
  return (w.getBoundingClientRect().top - mr.top) * k - runStuck() - 8;
}
function runConvGo() { const g = runConvGap(); if (g != null) $('main').scrollBy({ top: g, behavior: 'smooth' }); }
function runConvLink() {
  const b = el('button', 'quick rdgo', T('Conversation ↓', 'Conversation ↓')); b.type = 'button';
  b.title = T('Amener la conversation de ce run en haut de la fenêtre', 'Bring this run’s conversation to the top of the window'); b.onclick = runConvGo;
  return b;
}
// À chaque dessin du détail : le retour vers le haut de la demande dans la barre de la conversation (une fois), et la
// hauteur de la boîte (la fenêtre ou l'en-tête ont pu changer).
function runConvFit() {
  const m = $('main'), w = $('conv'); if (!m || !w || !$('runhead')) return;
  const bar = w.querySelector('.convbar');
  if (bar && !bar.querySelector('.rdup')) {
    const b = el('button', 'quick rdup', T('↑ demande', '↑ request')); b.type = 'button';
    b.title = T('Revenir en haut de la demande', 'Back to the top of the request'); b.onclick = () => m.scrollTo({ top: 0, behavior: 'smooth' });
    bar.insertBefore(b, bar.querySelector('#convstat'));
  }
  const h = runConvRoom(m.clientHeight, runStuck(), parseFloat(getComputedStyle(m).paddingBottom));
  w.classList.toggle('fillv', h > 0); if (h > 0) w.style.setProperty('--convh', h + 'px');
}
addEventListener('resize', runConvFit);
// En capture : avant le relais de app.js (même élément), qui ferait défiler la page une seconde fois. Le fichier du
// run affiché (pre.lview) défile lui aussi dans la page : arrivé à un bout, la molette continue sur la page.
$('main').addEventListener('wheel', e => {
  if (e.ctrlKey || !e.target.closest || !$('runhead')) return;
  const m = $('main'), d = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? m.clientHeight : 1);
  let by = 0;
  if (e.target.closest('#conv.fillv')) { const g = runConvGap(); by = g == null ? 0 : runConvWheel(g, d); }
  else { const p = e.target.closest('#body pre.lview'); if (p && paneAtEdge(p.scrollTop, p.scrollHeight, p.clientHeight, d)) by = d; }
  if (!by) return;
  const before = m.scrollTop; m.scrollTop += by;
  if (m.scrollTop === before) return;
  e.preventDefault(); e.stopPropagation();
  // Le reste du cran, une fois la boîte calée, va au fil : la molette ne marque pas d'arrêt entre la page et lui.
  const l = by < d ? $('convlist') : null; if (l) l.scrollTop += d - (m.scrollTop - before);
}, { capture: true, passive: false });
// La demande elle-même (qui, quand, type, description entière), sous la chronologie : redessinée seulement quand sa
// lecture change — dans l'en-tête, refait toutes les 2 s, sa description perdait le défilement et la sélection.
let hdrSig = null;
function fillRequest(hd) {
  const box = $('hdr'); if (!box) return;
  const h = hdWant(hd), sig = hd + '|' + JSON.stringify(h ? [h.error, h.status, h.assignee, h.priority, (h.description || '').length, h.title] : null);
  if (sig === hdrSig) return;
  hdrSig = sig; box.replaceChildren(el('h2', null, T('La demande', 'The request')), hdBox(hd, h));
}
// La DEMANDE derrière un run (en-tête du détail) : demandeur, date, type, statut, assigné, client, liens Teams et
// de tickets, description entière — lue par GET /api/launcher/hd (commande de lecture des tickets du lanceur), gardée
// ici par HD (l'en-tête se redessine toutes les 2 s ; le serveur garde 5 min). hdParts est PURE (testée : server/test/page-pure.test.ts).
const HD_STATUS_FR = { New:T('Nouveau', 'New'), Open:T('Ouvert', 'Open'), InProgress:T('En cours', 'In progress'), Pending:T('En attente', 'Pending'), Waiting:T('En attente', 'Waiting'), Resolved:T('Résolu', 'Resolved'), Closed:T('Fermé', 'Closed') };
const HD_KIND_FR = { Bug:'🐞 Bug', Idee:T('💡 Idée', '💡 Idea') };
const HD_PRIO_FR = { Low:T('basse', 'low'), Medium:T('moyenne', 'medium'), High:T('haute', 'high'), Urgent:T('urgente', 'urgent') };
function hdParts(h) {
  const when = h.createdAt ? new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(h.createdAt) ? h.createdAt : h.createdAt + 'Z') : null;
  return [
    h.kind ? (HD_KIND_FR[h.kind] || h.kind) : null,
    h.status ? (HD_STATUS_FR[h.status] || h.status) : null,
    h.requester ? T('demandée par ', 'requested by ') + h.requester : null,
    when && !isNaN(when) ? T('le ', 'on ') + when.toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) : null,
    h.domain ? T('domaine ', 'domain ') + h.domain : null,
    Array.isArray(h.owners) && h.owners.length ? T('responsable du domaine ', 'domain owner ') + h.owners.join(', ') : null,
    h.severity ? T('sévérité ', 'severity ') + h.severity : null,
    h.priority ? T('priorité ', 'priority ') + (HD_PRIO_FR[h.priority] || h.priority) : null,
    h.assignee ? T('assignée à ', 'assigned to ') + h.assignee : null,
    h.clients ? h.clients + (h.clients > 1 ? T(' clients liés', ' linked clients') : T(' client lié', ' linked client')) : null,
  ].filter(Boolean);
}
const hdInfo = {};                              // hd → { at, value } | { at, loading }
function hdWant(hd) {
  const c = hdInfo[hd];
  if (!c || (!c.loading && Date.now() - c.at > (c.value.error ? 60000 : 300000))) {
    hdInfo[hd] = { at: Date.now(), loading: true, value: c && c.value };
    fetch(launcherApi('/api/launcher/hd?hd=') + encodeURIComponent(hd), { cache:'no-store' }).then(x => x.json()).catch(() => ({ error: T('serveur injoignable', 'server unreachable') }))
      .then(v => { hdInfo[hd] = { at: Date.now(), value: v }; renderDetail(); });
  }
  return hdInfo[hd].value;
}
const hdBlock = hd => hdBox(hd, hdWant(hd));
function hdBox(hd, h) {
  const box = el('div', 'hdreq');
  if (!h) { box.append(loader(T('📨 Demande ' + refOf(hd) + ' : lecture…', '📨 Request ' + refOf(hd) + ': loading…'))); return box; }
  if (h.error) { box.append(el('span', 'mute', T('📨 Demande ' + refOf(hd) + ' : ', '📨 Request ' + refOf(hd) + ': ') + h.error)); return box; }
  const line = el('div', 'hdl'); line.append(el('b', null, T('📨 Demande', '📨 Request')), ' · ' + hdParts(h).join(' · '));
  const link = (txt, url) => { const a = el('a', null, txt); a.href = url; a.target = '_blank'; a.rel = 'noopener'; return a; };
  { const t = tk(), u = t ? tkUrl(h.hd, t) : ''; if (u) line.append(' · ', link(((t && t.label) || 'Ticket') + ' ↗', u)); }
  if (h.teamsUrl) line.append(' · ', withLogo(link('Teams ↗', h.teamsUrl), 'teams'));
  if (h.questionsUrl) { const a = withLogo(link(T('Questions ↗', 'Questions ↗'), h.questionsUrl), 'teams'); a.title = T('Le fil où les questions de la demande sont posées', 'The chat where the questions of this request are asked'); line.append(' · ', a); }
  box.append(line);
  if (h.description) { const d = el('div', 'hdd', h.description); d.title = T('Description de la demande', 'Request description'); box.append(d); }
  return box;
}
// Les ÉCHANGES de la demande (notes internes, réponses, messages Teams) : ils se lisent dans la chronologie
// (renderTimeline), mêlés aux runs et aux réponses de l'utilisateur. hdExchangeRows met un échange en forme (du plus
// récent au plus ancien ; le serveur les donne dans l'autre sens) — PURE (testée : server/test/page-pure.test.ts).
const HD_TYPE_FR = { InternalNote:T('note interne', 'internal note'), PublicResponse:T('réponse', 'reply') };
function hdExchangeRows(list) {
  return (Array.isArray(list) ? list : []).map(x => {
    const when = x.date ? new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(x.date) ? x.date : x.date + 'Z') : null;
    return {
      head: [when && !isNaN(when) ? when.toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) : null,
        (x.author || T('inconnu', 'unknown')) + (x.requester ? T(' (demandeur)', ' (requester)') : ''),
        x.teams ? 'Teams' : (x.type ? HD_TYPE_FR[x.type] || x.type : null),
        x.files ? x.files + (x.files > 1 ? T(' pièces jointes', ' attachments') : T(' pièce jointe', ' attachment')) : null].filter(Boolean).join(' · '),
      text: x.text || '', mine: !!x.requester,
    };
  }).reverse();
}
// Validations MÉTIER qui nomment cette demande (`--hd` à l'enregistrement), toutes sessions confondues, de la plus
// ancienne à la plus récente — PURE (testée : server/test/page-pure.test.ts). « HD-123 » et « 123 » désignent la même.
function hdValidations(all, hd) {
  const out = [];
  for (const [sessionId, v] of Object.entries(all || {}))
    for (const i of (v && Array.isArray(v.items) ? v.items : [])) {
      // Une décision par personne, chacune avec son ticket : la question est du ticket dès qu'une d'elles l'est.
      const on = r => { const m = String(r || '').match(/\d+/); return !!m && m[0] === String(hd); };
      if (on(i.hd) || (Array.isArray(i.answers) && i.answers.some(a => a && on(a.hd)))) out.push({ ...i, sessionId });
    }
  return out.sort((a, b) => a.at - b.at);
}
let hdxSig = null;
function fillExchanges(hd) {
  const box = $('hdx'); if (!box) return;
  const vals = hdValidations(data && data.teams && data.teams.validations, hd);
  const sig = hd + '|' + vals.map(i => i.sessionId + i.q + i.state + i.at + (i.withdrawn ? 'w' : '') + (i.exported || '')).join(',');
  if (sig === hdxSig) return;
  hdxSig = sig; box.replaceChildren();
  if (vals.length) {
    const live = vals.filter(i => !i.withdrawn).length;
    const vb = valsBlock('hd:' + hd, vals, T('Validations métier de ' + refOf(hd) + ' (' + live + ') · une validation n’est pas un go', 'Business validations of ' + refOf(hd) + ' (' + live + ') · a validation is not a go'),
      () => hdValidations(data && data.teams && data.teams.validations, hd), true);
    box.append(vb);
  }
}
// ── Ce qui a été DÉVELOPPÉ pour la demande, lisible quel que soit le run affiché (relecture, recette, livraison…) : la
// description de la PR telle que le run de développement l'a écrite (pr.md), et le compte rendu de sa session
// (result.md, son dernier message). Sans ce bloc, il fallait ouvrir la PR ou retrouver le bon run dans la frise.
// devRecapOf est PURE (testée : server/test/page-pure.test.ts) : runs = les runs de la demande ({ dir, at, phase,
// running, files }) → { dir, phase, at, desc, recap } ou null. Le dernier run TERMINÉ qui a écrit une description
// (dev, reprise) ; à défaut le dernier qui en a reçu une copie (pr-body.md : relecture, recette), sans compte rendu.
function devRecapOf(runs) {
  const rs = (runs || []).filter(r => r && r.dir && !r.running).sort((a, b) => b.at - a.at);
  const has = (r, n) => (r.files || []).some(f => f.name === n);
  const dev = rs.find(r => has(r, 'pr.md'));
  if (dev) return { dir: dev.dir, phase: dev.phase, at: dev.at, desc: 'pr.md', recap: has(dev, 'result.md') ? 'result.md' : null };
  const pr = rs.find(r => has(r, 'pr-body.md'));
  return pr ? { dir: pr.dir, phase: pr.phase, at: pr.at, desc: 'pr-body.md', recap: null } : null;
}
// pr.md commence par le titre de la PR, sans « # » : on en fait un titre. PURE (testée).
function devDescText(name, text) {
  const t = String(text == null ? '' : text).replace(/^\s*\n/, '');
  return name === 'pr.md' && /^[^#\s]/.test(t) ? '# ' + t : t;
}
const devTexts = new Map();                     // 'dir/nom' → texte (null : lecture en cours ; '' : illisible). Run terminé : lu une fois.
// Replié d'office (1 400 px dépliés sur une demande réelle, avant le run affiché) ; déplié, il le reste pour CETTE
// demande tant que la page est ouverte.
const devxOpen = new Set();
let devxSig = null;
function fillDevRecap(it) {
  const box = $('devx'); if (!box) return;
  const d = devRecapOf((it.runs || [it]).map(x => x.run)), names = d ? [d.desc, d.recap].filter(Boolean) : [];
  for (const n of names) {
    const key = d.dir + '/' + n;
    if (devTexts.has(key)) continue;
    devTexts.set(key, null);
    fetch(launcherApi('/api/launcher/file?path=') + encodeURIComponent(d.dir + '\\' + n), { cache:'no-store' }).then(x => (x.ok ? x.text() : '')).catch(() => '')
      .then(t => { devTexts.set(key, t); renderDetail(); });
  }
  const got = n => devTexts.get(d.dir + '/' + n);
  const sig = d ? d.dir + '|' + names.map(n => n + ':' + (got(n) == null ? '…' : got(n).length)).join(',') : '';
  if (sig === devxSig) return;
  devxSig = sig; box.replaceChildren();
  if (!d) return;
  const hd = String(it.run.hd), det = el('details', 'hdx devx'); det.open = devxOpen.has(hd);
  det.ontoggle = e => { if (e.target !== det) return; if (det.open) devxOpen.add(hd); else devxOpen.delete(hd); };
  const when = new Date(d.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });
  det.append(el('summary', null, T('🛠️ Développement — ce qui a été fait', '🛠️ Development — what was done') + ' · ' + (RUN_FR[d.phase] || d.phase) + T(' du ', ' of ') + when));
  const part = n => got(n) == null ? loader(T('lecture…', 'loading…')) : got(n).trim() ? mdRender({ t: devDescText(n, got(n)) }) : el('div', 'mute', T('(illisible)', '(unreadable)'));
  det.append(part(d.desc));
  if (d.recap) {
    const r = el('details', 'devr');
    r.append(el('summary', null, T('Compte rendu de la session de développement', 'Report of the development session')), part(d.recap));
    det.append(r);
  }
  box.append(det);
}
// ── Ce qui a été DIAGNOSTIQUÉ pour la demande, lisible quel que soit le run affiché : la note que le diagnostic a
// posée sur le ticket (note.html). Sans ce bloc, elle ne se relisait qu'en retrouvant le run de diagnostic dans la
// frise, une fois la demande passée au développement. diagRecapOf est PURE (testée : server/test/page-pure.test.ts) :
// runs = les runs de la demande → { dir, phase, at, note } ou null — le dernier diagnostic (ou sa suite, après une
// réponse du demandeur) TERMINÉ qui a écrit une note. shown = le run affiché : déjà lisible plus bas, pas de doublon.
function diagRecapOf(runs, shown) {
  const d = (runs || []).filter(r => r && r.dir && !r.running && (r.phase === 'diagnostic' || r.phase === 'suite') && (r.files || []).some(f => f.name === 'note.html'))
    .sort((a, b) => b.at - a.at)[0];
  return d && d.dir !== shown ? { dir: d.dir, phase: d.phase, at: d.at, note: 'note.html' } : null;
}
const diagTexts = new Map();                    // 'dir/nom' → texte (null : lecture en cours ; '' : illisible). Run terminé : lu une fois.
let diagxOpen = (() => { try { return localStorage.getItem('sd-diagx-open') === '1'; } catch { return false; } })();
let diagxSig = null;
function fillDiagRecap(it) {
  const box = $('diagx'); if (!box) return;
  const d = diagRecapOf((it.runs || [it]).map(x => x.run), it.run && it.run.dir), key = d ? d.dir + '/' + d.note : '';
  if (d && !diagTexts.has(key)) {
    diagTexts.set(key, null);
    fetch(launcherApi('/api/launcher/file?path=') + encodeURIComponent(d.dir + '\\' + d.note), { cache:'no-store' }).then(x => (x.ok ? x.text() : '')).catch(() => '')
      .then(t => { diagTexts.set(key, t); renderDetail(); });
  }
  const got = d ? diagTexts.get(key) : null;
  const sig = d ? key + ':' + (got == null ? '…' : got.length) : '';
  if (sig === diagxSig) return;
  diagxSig = sig; box.replaceChildren();
  if (!d) return;
  const det = el('details', 'hdx diagx'); det.open = diagxOpen;
  // Note chargée repliée : son cadre n'a pas pu prendre sa hauteur (noteFrame la mesure au chargement) — on la reprend à l'ouverture.
  det.ontoggle = e => {
    if (e.target !== det) return; diagxOpen = det.open; try { localStorage.setItem('sd-diagx-open', diagxOpen ? '1' : '0'); } catch {}
    const f = det.open && det.querySelector('iframe'); if (f) try { f.style.height = Math.min(1200, f.contentDocument.documentElement.scrollHeight + 8) + 'px'; } catch {}
  };
  const when = new Date(d.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });
  det.append(el('summary', null, T('🔍 Diagnostic — ce qui a été trouvé', '🔍 Diagnosis — what was found') + ' · ' + (RUN_FR[d.phase] || d.phase) + T(' du ', ' of ') + when));
  det.append(got == null ? loader(T('lecture…', 'loading…')) : got.trim() ? noteFrame(got) : el('div', 'mute', T('(illisible)', '(unreadable)')));
  box.append(det);
}
// QUESTION COMPLÉMENTAIRE à un diagnostic terminé : la poser sans relancer de diagnostic ni rouvrir la conversation dans
// un onglet. La page ne fait que TAPER la commande du lanceur (`/api/launcher/ask`), qui reprend la conversation du run
// sur une COPIE, sans terminal : ni le run ni l'étape de la demande ne changent, et un feu vert reste un geste à part.
// Chaque question a son dossier (`<horodatage>-question`), que la vue range à part des runs (`asks`).
const ASK_PHASES = ['diagnostic', 'suite', 'relance', 'relance-demandee'];
// Le champ n'est offert que si le lanceur publie qu'il sait répondre (`versions.abilities`) : un lanceur plus ancien
// ne connaît pas la commande. Les questions déjà posées, elles, se lisent toujours.
// askTarget, askRows et askLine sont PURES (testées : server/test/page-pure.test.ts).
// Le run qu'une question reprend : le dernier diagnostic TERMINÉ de la demande dont la conversation se retrouve
// (identifiant connu, dossier de lancement encore là). `run` : le nom de son dossier, que la commande attend.
function askTarget(runs) {
  const d = (runs || []).filter(r => r && r.dir && !r.running && ASK_PHASES.includes(r.phase) && r.sessionId && !r.cwdGone).sort((a, b) => b.at - a.at)[0];
  return d ? { dir: d.dir, run: d.dir.split(/[\\/]/).pop(), phase: d.phase, at: d.at } : null;
}
// Les questions déjà posées sur la demande, de la plus ancienne à la plus récente.
function askRows(asks, hd) {
  return (asks || []).filter(a => a && String(a.hd) === String(hd)).sort((a, b) => a.at - b.at);
}
// Où en est une question : sa couleur et sa ligne d'état (durée et coût quand elle a répondu).
function askLine(a) {
  if (a.status === 'running') return { look:'busy', text:T('⏳ réponse en cours…', '⏳ answering…') };
  if (a.status === 'done') return { look:'done', text:[T('✅ répondu', '✅ answered'), a.seconds != null ? a.seconds + ' s' : null, a.costUsd != null ? (Math.round(a.costUsd * 100) / 100) + ' $' : null].filter(Boolean).join(' · ') };
  if (a.status === 'lost') return { look:'waiting', text:T('⛔ sans réponse : la session s’est interrompue', '⛔ no answer: the session was interrupted') };
  return { look:'waiting', text:T('⛔ pas de réponse', '⛔ no answer') + (a.detail ? ' — ' + a.detail : '') };
}
const askTexts = new Map();                     // dossier de la question → sa réponse (null : lecture en cours ; '' : illisible)
const askDraft = new Map();                     // demande → question en cours de frappe (survit au changement de run affiché)
const askOpen = new Set();                      // demandes dont le champ de question est déplié (replié d'office : 170 px sous les ordres)
const askUi = { busy:false, res:null, ok:false, hd:null, target:null };
let askSig = null, askPoll = 0;
async function sendAsk(hd, ta) {
  const text = ta.value.trim(), tg = askUi.target;
  if (!text || !tg || askUi.busy) return;
  askUi.busy = true; askUi.res = null; askUi.hd = hd; renderDetail();
  let j;
  try { j = await (await fetch(launcherApi('/api/launcher/ask'), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ hd, run: tg.run, text }) })).json(); }
  catch (e) { j = { error: String((e && e.message) || e) }; }
  askUi.busy = false; askUi.ok = !!(j && j.ok); askUi.res = askUi.ok ? j.message || '' : T('⛔ Question non posée : ', '⛔ Question not asked: ') + ((j && j.error) || T('refusée', 'refused'));
  if (askUi.ok) { ta.value = ''; askDraft.delete(hd); }
  await loadRuns(); renderDetail();
}
// « Ajouter à la demande » : la réponse devient une note interne sur la demande, posée par le lanceur, une seule fois.
async function keepAsk(hd, a) {
  if (askUi.busy) return;
  askUi.busy = true; askUi.res = null; askUi.hd = hd; renderDetail();
  let j;
  try { j = await (await fetch(launcherApi('/api/launcher/ask'), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ hd, note: a.dir.split(/[\\/]/).pop() }) })).json(); }
  catch (e) { j = { error: String((e && e.message) || e) }; }
  askUi.busy = false; askUi.ok = !!(j && j.ok); askUi.res = askUi.ok ? j.message || '' : T('⛔ Réponse non ajoutée : ', '⛔ Answer not added: ') + ((j && j.error) || T('refusée', 'refused'));
  await loadRuns(); renderDetail();
}
function fillAsk(it) {
  const box = $('askx'); if (!box) return;
  const can = runData && runData.versions && runData.versions.abilities || [], able = can.includes('question'), keep = can.includes('question-note') && canWrite;
  const hd = String(it.run.hd), target = able ? askTarget((it.runs || [it]).map(x => x.run)) : null, rows = askRows(runData && runData.asks, hd);
  askUi.target = target;
  if (!target && !rows.length) { if (askSig !== '') { askSig = ''; box.replaceChildren(); } return; }
  for (const a of rows) if (a.answer && !askTexts.has(a.dir)) {
    askTexts.set(a.dir, null);
    fetch(launcherApi('/api/launcher/file?path=') + encodeURIComponent(a.dir + '\\answer.md'), { cache:'no-store' }).then(x => (x.ok ? x.text() : '')).catch(() => '')
      .then(t => { askTexts.set(a.dir, t); renderDetail(); });
  }
  // Une question tourne : la vue se relit sans attendre le rythme de la liste, tant qu'elle n'a pas répondu.
  if (rows.some(a => a.running) && !askPoll) askPoll = setTimeout(() => { askPoll = 0; loadRuns(); }, 5000);
  // Champ replié d'office : une ligne l'ouvre. Une question en cours de frappe, ou le retour d'un envoi, le tient ouvert.
  const res = askUi.hd === hd ? askUi.res : null, open = askOpen.has(hd) || !!askDraft.get(hd) || !!res;
  const sig = [open, hd, target ? target.dir : '', rows.map(a => a.dir + ':' + a.status + ':' + (a.noted ? 'n' : '') + ':' + (askTexts.get(a.dir) == null ? '…' : askTexts.get(a.dir).length)).join(','), askUi.busy, res || '', keep].join('|');
  if (sig === askSig) return;
  askSig = sig;
  let thread = box.querySelector('.askthread'), form = box.querySelector('.askform');
  if (!thread) {
    box.replaceChildren(el('h2', null, T('Questions sur le diagnostic', 'Questions about the diagnosis')));
    thread = el('div', 'askthread'); form = el('div', 'askform');
    const op = el('button', 'quick askopen', T('❓ Poser une question au diagnostic', '❓ Ask the diagnosis a question'));
    op.title = T('Le diagnostic répond ici, sans être relancé : ni le run ni l’étape de la demande ne changent.', 'The diagnosis answers here, without being run again: neither the run nor the request’s stage changes.');
    op.onclick = () => { askOpen.add(hd); renderDetail(); const t = $('askx') && $('askx').querySelector('textarea'); if (t) t.focus(); };
    box.append(thread, op, form);
    const ta = el('textarea'); ta.rows = 3; ta.maxLength = 4000; ta.value = askDraft.get(hd) || '';
    ta.placeholder = T('Une précision avant de décider ? Pose ta question : le diagnostic répond ici, sans être relancé.', 'Need a detail before deciding? Ask: the diagnosis answers here, without being run again.');
    ta.oninput = () => askDraft.set(hd, ta.value);
    const b = el('button', 'quick', T('Poser la question', 'Ask')); b.onclick = () => sendAsk(hd, ta);
    form.append(ta, b, el('div', 'meta askhint'), el('pre', 'orderres askres'));
  }
  thread.replaceChildren();
  for (const a of rows) {
    const row = el('div', 'askrow'), ln = askLine(a), when = new Date(a.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });
    row.append(el('div', 'askq', '❓ ' + a.question), el('div', 'meta ' + ln.look, when + ' · ' + ln.text));
    if (a.status === 'done') { const t = askTexts.get(a.dir); row.append(t == null ? loader(T('lecture…', 'loading…')) : t.trim() ? mdBody('md aska', t, it) : el('div', 'mute', T('(réponse illisible)', '(unreadable answer)'))); }
    if (a.status === 'done' && a.noted) row.append(el('div', 'meta askkept', T('📌 en note interne sur la demande', '📌 kept as an internal note on the request')));
    else if (a.status === 'done' && a.answer && keep) { const b = el('button', 'quick askkeep', T('Ajouter à la demande', 'Add to the request')); b.title = T('Pose la question et sa réponse en note interne sur la demande. Rien d’autre ne change.', 'Posts the question and its answer as an internal note on the request. Nothing else changes.'); b.disabled = askUi.busy; b.onclick = () => keepAsk(hd, a); row.append(b); }
    thread.append(row);
  }
  const waitingOne = rows.some(a => a.running);
  box.querySelector('h2').style.display = rows.length || (target && open) ? '' : 'none';
  box.querySelector('.askopen').style.display = target && !open ? '' : 'none';
  form.querySelector('textarea').style.display = form.querySelector('button').style.display = form.querySelector('.askhint').style.display = target && open ? '' : 'none';
  form.querySelector('button').disabled = askUi.busy || waitingOne;
  form.querySelector('.askhint').textContent = !target ? '' : waitingOne ? T('Une question à la fois : la réponse arrive.', 'One question at a time: the answer is on its way.')
    : T('Posée au ' + (RUN_FR[target.phase] || target.phase) + ' du ' + new Date(target.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) + ', sur une copie de sa conversation : ni le run ni l’étape de la demande ne changent. '
      + (rows.some(a => a.status === 'done') ? 'Les questions qui se suivent coûtent peu.' : 'La première question relit toute la conversation : elle coûte plus que les suivantes.'),
      'Asked to the ' + (RUN_FR[target.phase] || target.phase) + ' of ' + new Date(target.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) + ', on a copy of its conversation: neither the run nor the request’s stage changes. '
      + (rows.some(a => a.status === 'done') ? 'Follow-up questions cost little.' : 'The first question re-reads the whole conversation: it costs more than the next ones.'));
  const out = form.querySelector('.askres'); out.style.display = res ? '' : 'none'; out.className = 'orderres askres' + (askUi.ok ? '' : ' ko'); out.textContent = res || '';
}
// ── ONGLETS du détail d'une demande. Le corps tenait en une colonne de plusieurs écrans : l'ordre à donner en haut, ce
// qu'il faut lire pour le donner (ce que change la PR, ce qu'a conclu la relecture) loin dessous. Sous les ordres, quatre
// onglets : « Pour décider » (le début de ce que les runs ont écrit, puis les textes entiers), « Échanges » (validations,
// chronologie), « La demande », « Run et conversation » (le run affiché). Les blocs gardent leur identifiant et leur
// redessin : un onglet caché n'est que masqué (`hidden`), rien n'y est reconstruit — texte en cours, échange déplié et
// conversation restent en l'état.
const RD_TABS = ['decide', 'talk', 'req', 'run'];
const RD_PANE_OF = { rddec:'decide', askx:'decide', diagx:'decide', devx:'decide', hdx:'talk', tl:'talk', hdr:'req' };
// L'onglet à l'OUVERTURE d'une demande. PURE (testée : server/test/page-pure.test.ts). ball = à qui est la main (vue du
// serveur), running = un run de la demande tourne, chosen = le dernier onglet choisi pour elle dans cette fenêtre,
// evidence = un run a écrit de quoi décider. Sans rien à lire, « Pour décider » serait vide : le run.
function rdTabOf(ball, running, chosen, evidence) {
  if (ball === 'user' && evidence) return 'decide';
  if (running) return 'run';
  return ['decide', 'talk', 'req', 'run'].includes(chosen) ? chosen : evidence ? 'decide' : 'run';
}
const rdChosen = (() => { try { return new Map(Object.entries(JSON.parse(sessionStorage.getItem('sd-rdtab') || '{}'))); } catch { return new Map(); } })();
let rdCur = { key: null, tab: 'run' };          // la demande affichée et son onglet
// Un onglet CHOISI (clic, run désigné) : retenu pour la demande, dans cette fenêtre.
function rdShowTab(key, tab) {
  rdChosen.delete(key); rdChosen.set(key, tab);
  while (rdChosen.size > 40) rdChosen.delete(rdChosen.keys().next().value);
  try { sessionStorage.setItem('sd-rdtab', JSON.stringify(Object.fromEntries(rdChosen))); } catch {}
  const was = rdCur.tab; rdCur = { key, tab }; rdApplyTab();
  // Onglet changé alors que la page a défilé sous la barre collée : le nouveau contenu commence juste dessous.
  const bar = $('rdtabs'), main = $('main'), p = was !== tab && bar && bar.parentNode.querySelector(':scope > .rdpane:not([hidden])');
  if (p && main && main.scrollTop > 0) { const by = p.getBoundingClientRect().top - bar.getBoundingClientRect().bottom - 12; if (by < -1) main.scrollTop += by; }
}
function rdApplyTab() {
  const bar = $('rdtabs'); if (!bar) return;
  for (const b of bar.children) { const on = b.dataset.pane === rdCur.tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1; }
  for (const p of bar.parentNode.querySelectorAll(':scope > .rdpane')) {
    const on = p.dataset.pane === rdCur.tab, was = !p.hidden; p.hidden = !on;
    // Note chargée dans un onglet caché : son cadre n'a pas pu prendre sa hauteur (noteFrame la mesure au chargement).
    if (on && !was) for (const f of p.querySelectorAll('iframe.lnote')) try { const h = f.contentDocument.documentElement.scrollHeight; if (h) f.style.height = Math.min(1200, h + 8) + 'px'; } catch {}
    if (on && !was && p.dataset.pane === 'run') runConvFit();   // la conversation, cachée jusque-là, reprend sa hauteur
  }
}
// La demande vient d'être ouverte (on arrive d'un autre écran ou d'une autre demande) : son onglet suit rdTabOf. Tant
// qu'elle reste affichée, il ne change que par un choix — jamais sous les yeux, au passage d'un run au suivant.
function rdOpen(it, was) {
  if (rdCur.key === it.key && String(was || '').startsWith(it.key + '|')) return;
  const req = (it.picked && byKey(it.key)) || it, runs = (it.runs || [it]).map(x => x.run);
  rdCur = { key: it.key, tab: rdTabOf(viewOf(req).ball, runs.some(r => r.running), rdChosen.get(it.key), !!(reviewRecapOf(runs) || devRecapOf(runs) || diagRecapOf(runs, null))) };
}
// Le corps vient d'être construit, en une colonne : tout ce qui suit les ordres est rangé dans son onglet (RD_PANE_OF ;
// le reste est le run affiché). Les ordres, et ce qui les précède, restent visibles sur tous les onglets.
function rdPanes(it) {
  const ob = $('orders'), host = ob && ob.parentNode; if (!host) return;
  const bar = el('div', 'rdtabs'); bar.id = 'rdtabs'; bar.setAttribute('role', 'tablist');
  const FR = { decide:T('Pour décider', 'To decide'), talk:T('Échanges', 'Exchanges'), req:T('La demande', 'The request'), run:T('Run et conversation', 'Run and conversation') }, panes = {};
  for (const k of RD_TABS) {
    const b = el('button', null, FR[k]); b.type = 'button'; b.dataset.pane = k; b.setAttribute('role', 'tab'); b.append(el('span', 'n'));
    b.onclick = () => rdShowTab(it.key, k);
    // ← → entre les onglets, quand l'un d'eux a le focus : aucun raccourci de la page n'est pris.
    b.onkeydown = e => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d || e.ctrlKey || e.altKey || e.metaKey) return; e.preventDefault(); e.stopPropagation(); const n = RD_TABS[(RD_TABS.indexOf(k) + d + RD_TABS.length) % RD_TABS.length]; rdShowTab(it.key, n); const nb = bar.querySelector('[data-pane="' + n + '"]'); if (nb) nb.focus(); };
    bar.append(b);
    panes[k] = el('div', 'rdpane'); panes[k].dataset.pane = k; panes[k].setAttribute('role', 'tabpanel');
  }
  const dec = el('div'); dec.id = 'rddec'; panes.decide.append(dec);
  for (let n = ob.nextSibling, next; n; n = next) { next = n.nextSibling; panes[RD_PANE_OF[n.id] || 'run'].append(n); }
  ob.after(bar, ...RD_TABS.map(k => panes[k]));
  decSig = null; rdApplyTab();
}
// Désigner un run (frise, lien d'une carte) montre « Run et conversation » ; name : le fichier du run à y ouvrir.
function rdOpenRun(it, dir, name) {
  const g = byKey(it.key) || it, runs = g.runs || [g], head = (runs.find(i => i.run.running) || runs[0]).run.dir;
  if (dir === head) runPick.delete(it.key); else runPick.set(it.key, dir);
  rdShowTab(it.key, 'run'); runFile = null;
  const t = pickRun(byKey(it.key) || it);
  if (name && t.run.dir === dir) openRunFile(t, name); else renderDetail(true);
  railReveal();
}
// Raccourci « h » (aller à la conversation) sur une demande : son onglet d'abord, puis la conversation sous le bloc
// collant (comme « Conversation ↓ »). Rend vrai quand c'est fait ; ailleurs, la page s'en charge.
function rdConvShow() {
  if (!rdCur.key || !$('rdtabs')) return false;
  if (rdCur.tab !== 'run') rdShowTab(rdCur.key, 'run');
  runConvGo(); return true;
}
// ── « Pour décider » : le DÉBUT de ce que les runs ont déjà écrit — jamais un résumé fabriqué. mdStart est PURE
// (testée : server/test/page-pure.test.ts) : texte markdown → { text, cut }. Le texte est découpé en sections par ses
// titres (« # … », ligne toute en gras, filet) ; on rend la première qui a de la matière (120 caractères : un titre de
// PR, « Bonjour X, merci pour votre retour. » ou une ligne d'en-tête n'en sont pas), sans son titre, bornée à maxLines lignes non vides et
// maxChars caractères — coupée entre deux lignes, ou à la fin d'une phrase quand la première ligne dépasse à elle
// seule. Aucune section assez longue : le texte entier, sans ses titres. cut : il reste à lire au-delà.
function mdStart(text, maxLines = 6, maxChars = 1000) {
  const HEAD = /^\s{0,3}#{1,6}(\s|$)/, BOLD = /^\s*\*\*(?:(?!\*\*).)+\*\*\s*:?\s*$/, HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
  const secs = [[]]; let fence = null;
  for (const l of String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n')) {
    const f = l.match(/^\s*(`{3,}|~{3,})/);
    if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; }
    else if (!fence && (HEAD.test(l) || BOLD.test(l) || HR.test(l))) { secs.push([]); continue; }
    secs[secs.length - 1].push(l);
  }
  const texts = secs.map(s => s.join('\n').replace(/^\s*\n/, '').trimEnd()).filter(t => t.trim());
  if (!texts.length) return { text: '', cut: false };
  const i = texts.findIndex(t => t.trim().length >= 120), pick = i < 0 ? texts.join('\n\n') : texts[i];
  const out = []; let lines = 0, chars = 0, cut = i >= 0 && i < texts.length - 1, open = false;
  for (const l of pick.split('\n')) {
    if (!l.trim()) { out.push(l); continue; }
    if (lines >= maxLines || chars + l.length > maxChars) {
      cut = true;
      if (!lines) {   // une première ligne plus longue que la borne : jusqu'à la fin d'une phrase, sinon d'un mot
        const head = l.slice(0, maxChars), stop = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '), head.lastIndexOf(' : '));
        out.push(stop > maxChars / 3 ? head.slice(0, stop + 1) + ' …' : head.replace(/\s+\S*$/, '') + '…');
      }
      break;
    }
    if (/^\s*(`{3,}|~{3,})/.test(l)) open = !open;
    out.push(l); lines++; chars += l.length;
  }
  while (out.length && !out[out.length - 1].trim()) out.pop();
  if (open) out.push('```');
  return { text: out.join('\n'), cut };
}
// Une note du lanceur est en HTML (note.html, devnote.html) : son texte, en markdown simple, pour en prendre le début
// comme d'un fichier .md — paragraphes, listes, gras (un paragraphe tout en gras y tient lieu de titre). PURE (testée).
function htmlMd(html) {
  const ENT = { nbsp:' ', lt:'<', gt:'>', quot:'"', apos:'\'', laquo:'«', raquo:'»', hellip:'…', rsquo:'’', lsquo:'‘', ndash:'–', mdash:'—', euro:'€', deg:'°',
    eacute:'é', egrave:'è', ecirc:'ê', euml:'ë', agrave:'à', acirc:'â', ccedil:'ç', ugrave:'ù', ucirc:'û', ocirc:'ô', icirc:'î', iuml:'ï', oelig:'œ' };
  const code = n => { try { return String.fromCodePoint(n); } catch { return ''; } };
  return String(html == null ? '' : html).replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/\s*[\r\n]+\s*/g, ' ')
    .replace(/<h[1-6]\b[^>]*>/gi, '\n\n## ').replace(/<li\b[^>]*>/gi, '\n- ').replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div|ul|ol|table|tr|blockquote|section|article|pre|hr|h[1-6])\b[^>]*>/gi, '\n\n').replace(/<\/(td|th)\s*>/gi, ' ')
    .replace(/<\/?(strong|b)\b[^>]*>/gi, '**').replace(/<\/?(em|i)\b[^>]*>/gi, '*').replace(/<\/?code\b[^>]*>/gi, '`').replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => code(parseInt(h, 16))).replace(/&#(\d+);/g, (m, d) => code(+d)).replace(/&([a-z]+);/gi, (m, n) => (n.toLowerCase() in ENT ? ENT[n.toLowerCase()] : m)).replace(/&amp;/gi, '&')
    .split('\n').map(l => l.replace(/[ \t\u00a0]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
// Un texte redit-il une source déjà affichée ? PURE (testée). Vrai quand un passage de 60 signes pris dans le texte
// (lettres et chiffres seuls, sans accents ni casse) se retrouve dans la source : la note d'un diagnostic postée dans
// le ticket EST le dernier échange — sa carte répétait celle du diagnostic, au mot près.
function echoOf(text, source) {
  const norm = v => String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const a = norm(text), b = norm(source); if (a.length < 100 || !b) return false;
  return [40, Math.floor(a.length / 2) - 30].some(at => b.includes(a.slice(at, at + 60)));
}
// Ce qu'un diff git change, en trois nombres. PURE (testée) : { files, added, removed }, ou null si ce n'en est pas un.
// Les lignes « --- a/… » et « +++ b/… » d'en-tête ne sont pas des lignes du code : on ne compte qu'à l'intérieur des blocs.
function diffCounts(text) {
  let files = 0, added = 0, removed = 0, hunk = false;
  for (const l of String(text == null ? '' : text).split('\n')) {
    if (l.startsWith('diff --git ')) { files++; hunk = false; }
    else if (l.startsWith('@@')) hunk = true;
    else if (hunk && l[0] === '+') added++;
    else if (hunk && l[0] === '-') removed++;
  }
  return files ? { files, added, removed } : null;
}
// La dernière relecture TERMINÉE de la demande et le fichier où lire ce qu'elle conclut (review.md, sinon sa note).
// PURE (testée) : runs = les runs de la demande → { dir, phase, at, text } ou null ; text null : le verdict seul.
function reviewRecapOf(runs) {
  const rv = (runs || []).filter(r => r && r.dir && !r.running && r.phase === 'relecture').sort((a, b) => b.at - a.at)[0];
  if (!rv) return null;
  const names = (rv.files || []).map(f => f.name);
  return { dir: rv.dir, phase: rv.phase, at: rv.at, text: ['review.md', 'devnote.html', 'note.html'].find(n => names.includes(n)) || null };
}
// Le diff à compter pour le développement `dev` (devRecapOf) : le pr.diff du dernier run terminé qui l'a reçu depuis
// (relecture), sinon le diff.patch du run de développement. PURE (testée) : { dir, name } ou null. Au-delà de 2 Mo, on
// ne le lit pas pour trois nombres.
function devDiffOf(runs, dev) {
  if (!dev) return null;
  const ok = (r, n) => (r.files || []).some(f => f.name === n && !(f.size > 2e6));
  const rs = (runs || []).filter(r => r && r.dir && !r.running && r.at >= dev.at).sort((a, b) => b.at - a.at);
  const pr = rs.find(r => ok(r, 'pr.diff')), own = rs.find(r => r.dir === dev.dir && ok(r, 'diff.patch'));
  return pr ? { dir: pr.dir, name: 'pr.diff' } : own ? { dir: own.dir, name: 'diff.patch' } : null;
}
const decTexts = new Map();                     // 'dir/nom' → texte, ou les nombres d'un diff (null : lecture en cours ; '' : illisible). Run terminé : lu une fois.
let decSig = null;
function fillDecide(it) {
  { const bar = $('rdtabs'), n = bar && bar.querySelector('[data-pane="talk"] .n'), c = hdInfo[String(it.run.hd)], ex = c && c.value && Array.isArray(c.value.exchanges) ? c.value.exchanges.length : 0;
    if (n && n.textContent !== (ex ? String(ex) : '')) n.textContent = ex ? String(ex) : ''; }
  const box = $('rddec'); if (!box) return;
  const hd = String(it.run.hd), runs = (it.runs || [it]).map(x => x.run), byDir = new Map(runs.map(r => [r.dir, r]));
  const rv = reviewRecapOf(runs), dv = devRecapOf(runs), dg = diagRecapOf(runs, null), df = devDiffOf(runs, dv);
  // Les mêmes textes que les blocs entiers (devTexts, diagTexts) : lus une fois, par qui les demande le premier.
  const want = (map, dir, name, read) => {
    const key = dir + '/' + name;
    if (!map.has(key)) {
      map.set(key, null);
      fetch(launcherApi('/api/launcher/file?path=') + encodeURIComponent(dir + '\\' + name), { cache:'no-store' }).then(x => (x.ok ? x.text() : '')).catch(() => '')
        .then(t => { map.set(key, read ? read(t) || '' : t); renderDetail(); });
    }
    return map.get(key);
  };
  const rvT = rv && rv.text ? want(decTexts, rv.dir, rv.text) : '', dvT = dv ? want(devTexts, dv.dir, dv.desc) : '', dgT = dg ? want(diagTexts, dg.dir, dg.note) : '', dfC = df ? want(decTexts, df.dir, df.name, diffCounts) : '';
  const c = hdInfo[hd], exs = c && c.value && Array.isArray(c.value.exchanges) ? c.value.exchanges : [], last = exs.length ? exs[exs.length - 1] : null;
  const len = t => (t == null ? '…' : t.length), running = runs.some(r => r.running);
  const sig = JSON.stringify([hd, it.run.dir, rv && [rv.dir, rv.text, len(rvT), byDir.get(rv.dir).outcome, byDir.get(rv.dir).verdict], dv && [dv.dir, dv.desc, len(dvT)], df && [df.dir, df.name, dfC], dg && [dg.dir, len(dgT)], exs.length, last && last.id, running]);
  if (sig === decSig) return;
  decSig = sig; box.replaceChildren();
  const when = at => new Date(at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });
  const meta = d => { const r = byDir.get(d.dir); return (RUN_FR[d.phase] || d.phase) + T(' du ', ' of ') + when(d.at) + (r && r.minutes != null ? ' · ' + Math.round(r.minutes) + ' min' : ''); };
  const card = (title, chip, right, raw, name, more, go) => {
    const k = el('div', 'rdcard'), h = el('div', 'rdc-h'); h.append(el('b', null, title)); if (chip) h.append(chip); h.append(el('span', 'rdc-r', right)); k.append(h);
    if (raw == null) k.append(loader(T('lecture…', 'loading…')));
    else { const s = mdStart(name && name.endsWith('.html') ? htmlMd(raw) : devDescText(name, raw)); if (s.text) { k.append(mdRender({ t: s.text })); if (s.cut) k.append(el('div', 'rdc-cut', '…')); } }
    const b = el('button', 'rdc-more', more + ' →'); b.type = 'button'; b.onclick = go; k.append(b);
    return k;
  };
  // Le texte entier est sous les cartes (bloc déplié, amené à l'écran) ; à défaut, dans le fichier de son run.
  // Amené sous le bloc collant, pas sous lui : scrollIntoView l'y cacherait.
  const unfold = (id, d, name) => () => {
    const det = $(id) && $(id).querySelector('details'), main = $('main'); if (!det) return rdOpenRun(it, d.dir, name);
    det.open = true;
    main.scrollTop += det.getBoundingClientRect().top - main.getBoundingClientRect().top - (parseFloat(getComputedStyle(main).paddingTop) || 0) - rdStuck() - 6;
  };
  const cards = [];
  if (rv) {
    const v = runVerdict(byDir.get(rv.dir)), chip = el('span', 'chip ' + (v.look || 'idle')); chip.append(el('span', 'dot'), v.icon + ' ' + v.text);
    const k = card(T('🔎 Relecture', '🔎 Review'), chip, meta(rv), rvT, rv.text, T('Ouvrir la relecture entière', 'Open the whole review'), () => rdOpenRun(it, rv.dir, rv.text));
    for (const w of runWhy(byDir.get(rv.dir), v.look)) k.querySelector('.rdc-h').after(el('div', 'rdc-why', w));
    cards.push([rv.at, k]);
  }
  if (dv) {
    const k = card(T('🛠 Ce que change la PR', '🛠 What the pull request changes'), null, meta(dv), dvT, dv.desc, T('Lire la description entière de la PR', 'Read the whole pull-request description'), unfold('devx', dv, dv.desc));
    if (dfC) { const kv = el('div', 'rdc-kv'); kv.append(el('b', null, String(dfC.files)), T(dfC.files > 1 ? ' fichiers' : ' fichier', dfC.files > 1 ? ' files' : ' file'), ' · ', el('b', null, '+' + dfC.added + ' −' + dfC.removed), T(' lignes', ' lines')); kv.title = df.name; k.lastChild.before(kv); }
    cards.push([dv.at, k]);
  }
  if (dg) cards.push([dg.at, card(T('🩺 Diagnostic', '🩺 Diagnosis'), null, meta(dg), dgT, dg.note, T('Lire le diagnostic entier', 'Read the whole diagnosis'), unfold('diagx', dg, dg.note))]);
  // Du plus récent au plus ancien : après une reprise, ce que change la PR passe devant la relecture qui l'a précédée.
  for (const [, k] of cards.sort((a, b) => b[0] - a[0])) box.append(k);
  if (last && !(dg && echoOf(last.text, /\.html?$/i.test(dg.note) ? htmlMd(dgT) : dgT))) {
    const m = hdExchangeRows([last])[0], k = el('div', 'rdcard'), h = el('div', 'rdc-h');
    h.append(el('b', null, T('💬 Dernier échange', '💬 Last exchange')), el('span', 'rdc-r', m.head)); k.append(h);
    if (m.text) k.append(el('div', 'rdc-ex', m.text.length > 400 ? m.text.slice(0, 400).replace(/\s+\S*$/, '') + '…' : m.text));
    const b = el('button', 'rdc-more', (exs.length > 1 ? T('Voir les ' + exs.length + ' échanges', 'See the ' + exs.length + ' exchanges') : T('Voir les échanges', 'See the exchanges')) + ' →'); b.type = 'button'; b.onclick = () => rdShowTab(it.key, 'talk'); k.append(b);
    box.append(k);
  }
  if (!box.children.length) box.append(el('div', 'empty', running ? T('Rien à lire pour décider pour l’instant : le run en cours n’a pas fini. Il se suit dans « Run et conversation ».', 'Nothing to read yet to decide: the run in progress is not over. Follow it in "Run and conversation".')
    : T('Rien à lire pour décider : ni diagnostic, ni développement, ni relecture terminé sur cette demande.', 'Nothing to read to decide: no finished diagnosis, development or review on this request.')));
}
// Bandeau du détail d'un run : il ne parle de conversation (ni de « Reprendre ») que si le run en a une — une étape
// scriptée (go, merge, production, doc) n'a pas de session Claude.
function runBanner(running, conv, unsettled, gone, resumed) {
  // Run que le lanceur note encore `running` sans process reconnu : ni « terminé », ni ordres (renderOrders).
  if (!running && unsettled) return T('Le lanceur note encore ce run « en cours » et n’a pas publié son résultat : les ordres reviennent dès qu’il l’a fait.', 'The launcher still records this run as running and has not published its result: orders come back as soon as it has.');
  if (running) return conv ? T('Run du lanceur en cours (claude -p, sans terminal) : on ne lui écrit pas — les ordres se donnent une fois le run terminé. La conversation défile en direct.', 'Launcher run in progress (claude -p, no terminal): you do not write to it — orders are given once the run is over. The conversation scrolls live.')
    : T('Étape scriptée du lanceur en cours : pas de session Claude ni de conversation ; les ordres se donnent une fois l’étape terminée.', 'Scripted launcher step in progress: no Claude session and no conversation; orders are given once the step is over.');
  if (conv && resumed) return T('Run du lanceur terminé, sa conversation est rouverte dans un onglet : elle continue dans la session ouverte (« Voir la session »), et défile ici en direct. Le lanceur ne la suit pas : une nouvelle réponse du demandeur lancera un run neuf ; « Piloter » lui donne un ordre.', 'Launcher run over, its conversation is reopened in a tab: it goes on in the open session ("View the session"), and scrolls here live. The launcher does not follow it: a new answer from the requester will start a fresh run; "Control" gives it an order.');
  if (conv && gone) return T('Run du lanceur terminé. Son dossier de lancement n’existe plus : sa conversation se lit ici, mais ne se rouvre plus dans un onglet ; « Piloter » donne un ordre au lanceur.', 'Launcher run over. Its launch folder no longer exists: its conversation can be read here, but can no longer be reopened in a tab; "Control" gives the launcher an order.');
  return conv ? T('Run du lanceur terminé. « Reprendre » rouvre sa conversation dans un onglet, sans rien changer pour le lanceur ; « Piloter » lui donne un ordre.', 'Launcher run over. "Resume" reopens its conversation in a tab, without changing anything for the launcher; "Control" gives it an order.')
    : T('Étape scriptée du lanceur terminée : pas de session Claude ni de conversation à reprendre ; « Piloter » donne un ordre au lanceur.', 'Scripted launcher step over: no Claude session and no conversation to resume; "Control" gives the launcher an order.');
}

// ── Piloter le lanceur depuis le détail d'un run : go + consigne, livrer la PR (confirmation), relire,
// sauter la recette, reprendre, verdict du diagnostic. La page ne fait que TAPER la commande du lanceur
// (POST /api/launcher/order ⇒ la commande du lanceur) : il refait ses gardes et dit son refus, que l'on affiche tel quel.
// Les gestes PROPOSÉS ne se déduisent plus ici : le serveur les calcule pour chaque run (run.view, table des étapes
// de server/src/launcher-view.ts) — un filtre de lisibilité, pas une garde (le lanceur refuse ce qui n'a pas lieu d'être).
// Vue absente (serveur plus ancien, le temps d'un déploiement) : aucun geste, plutôt qu'un geste deviné.
const viewOf = it => (it && it.run && it.run.view) || { stage: null, known: true, run: it && it.run && it.run.running ? 'running' : 'settled', held: !!(it && it.run && it.run.running), orders: [], abandon: false, todo: null, look: null, band: null, closed: null };
// ── Où en est la LIVRAISON de la demande, dit en une ligne en tête du détail : « en production » ou « pas encore »,
// et pourquoi. Sans elle, une PR prête (boutons de livraison offerts) et une demande livrée (plus aucun bouton) ne se
// distinguaient que par l'absence de boutons. Le serveur dit QUOI (run.view.band : sa couleur et son cas, les mêmes
// quel que soit le run affiché) ; ici, les mots. PURE (testée : server/test/page-delivering.test.ts) : { look, text },
// ou null (demande sans étape, vue absente).
// look est PROPRE au bandeau (prod, onway, failed, none) : avec les couleurs d'état de la page, « en production » sortait
// en violet (terminé) et « livraison en cours » en vert (au travail) — le vert se lisait « c'est livré ».
// pend = pendingDelivery() : livraison demandée que le lanceur n'a pas encore prise. Le bandeau dit alors D'ABORD que
// l'ordre est pris et attend (look `ordered`) — « pas encore en production » en tête se lisait « l'ordre n'est pas parti ».
// Les réglages de configuration d'une demande qui restent à poser dans le DERNIER environnement lu (absents, ou posés
// avec une autre valeur), par leur libellé : ce que le bandeau d'une demande en production ajoute. Un réglage pas lu
// n'y est pas. PURE (testée : server/test/flags-page.test.ts).
function settingsDue(fl) {
  const last = f => (Array.isArray(f.envs) && f.envs.length ? f.envs[f.envs.length - 1] : null);
  return (fl && Array.isArray(fl.list) ? fl.list : []).filter(f => f && f.kind === 'setting' && last(f) && (last(f).state === 'unset' || last(f).state === 'differs')).map(f => f.label || f.name);
}
// Les flags que la conclusion du diagnostic nomme, en mots, avec l'état que le module « flags » en a lu : sans relevé,
// le nom seul — jamais « éteint » par défaut. PURE (testée).
function flagsNamed(names, fl) {
  const list = fl && Array.isArray(fl.list) ? fl.list : [];
  return (Array.isArray(names) ? names : []).map(n => {
    const f = list.find(x => x.name === n); if (!f) return n;
    if (f.missing) return n + T(' — absent de l’outil', ' — not in the flag tool');
    const envs = (Array.isArray(f.envs) ? f.envs : []).map(e => e.name + ' ' + flagEnvView(e).text).join(', ');
    return envs ? n + ' — ' + envs : n;
  }).join(' · ');
}
// QUESTIONS RESTÉES SANS RÉPONSE À LA LIVRAISON : la demande a une PR ouverte, part en production ou y est déjà
// (bandeau `onway` ou `prod`, dit par le serveur), et des cartes de questions attendent encore. Le développement a
// donc tranché à leur place, par défaut : rien ne le disait une fois la PR livrée. Les cartes que le lanceur pose
// APRÈS la livraison (flag à allumer, tableau de suivi à préparer) et le feu vert ne comptent pas : elles ne portent
// pas sur ce qui a été codé — le bandeau rouge se lisait « erreur » sur une simple étape facultative.
// → { n, text } ou null. PURE (testée : server/test/page-delivering.test.ts).
function openAtDelivery(band, cards) {
  if (!band || (band.look !== 'onway' && band.look !== 'prod' && band.look !== 'dark')) return null;
  const n = (Array.isArray(cards) ? cards : []).filter(c => c && c.kind !== 'flag' && c.kind !== 'setting' && c.kind !== 'kpi' && c.kind !== 'validation').length;
  if (!n) return null;
  const done = band.look === 'prod' || band.look === 'dark';
  return { n, text: n > 1
    ? T('⚠ ' + (done ? 'Livrée' : 'En livraison') + ' avec ' + n + ' questions restées sans réponse : le développement a tranché par défaut. Réponds aux cartes pour confirmer ces choix ou les corriger.',
      '⚠ ' + (done ? 'Shipped' : 'Shipping') + ' with ' + n + ' questions left unanswered: the development decided by default. Answer the cards to confirm these choices or correct them.')
    : T('⚠ ' + (done ? 'Livrée' : 'En livraison') + ' avec 1 question restée sans réponse : le développement a tranché par défaut. Réponds à la carte pour confirmer ce choix ou le corriger.',
      '⚠ ' + (done ? 'Shipped' : 'Shipping') + ' with 1 question left unanswered: the development decided by default. Answer the card to confirm this choice or correct it.') };
}
function deliveryState(band, stage, pr, pend, kinds, flags, settings) {
  if (!band) return null;
  // En production avec un réglage de configuration pas encore posé : le code est déployé, la livraison n'est pas finie.
  const due = band.kind === 'in-production' && Array.isArray(settings) ? settings.filter(s => typeof s === 'string' && s) : [];
  const toSet = due.length ? T(' · ⚙️ réglage' + (due.length > 1 ? 's' : '') + ' à poser en production : ' + due.join(', '), ' · ⚙️ setting' + (due.length > 1 ? 's' : '') + ' to set in production: ' + due.join(', ')) : '';
  // En production : le lanceur dit les flags de la livraison. Un flag éteint — le code est déployé, la fonction
  // n'est pas active : ce n'est pas « livrée et déployée ». Sans flag publié, rien n'est affirmé d'eux.
  const off = band.kind === 'in-production' && Array.isArray(band.flagsOff) ? band.flagsOff : [], lit = band.kind === 'in-production' && Array.isArray(band.flagsOn) ? band.flagsOn : [];
  if (off.length) return { look: band.look, text: T('📦 En production, inactive — code déployé, flag' + (off.length > 1 ? 's ' : ' ') + off.join(', ') + (off.length > 1 ? ' éteints' : ' éteint') + ' en production',
    '📦 In production, inactive — code deployed, flag' + (off.length > 1 ? 's ' : ' ') + off.join(', ') + ' off in production') + toSet };
  // Diagnostic sans correctif de code : ce que la note annonce (types du lanceur), en mots. Type inconnu : tu.
  const kindFr = { none:T('rien à corriger dans l’outil', 'nothing to fix in the tool'), usage:T('question d’usage', 'usage question'), external:T('cause extérieure', 'external cause'),
    config:T('configuration', 'configuration'), data:T('données', 'data'), metabase:'Metabase', infra:T('infrastructure ou autre dépôt', 'infrastructure or another repository'), flag:T('feature flag', 'feature flag') + (flags ? T(' : ', ': ') + flags : '') };
  const why = (kinds || []).map(k => kindFr[k]).filter(Boolean).join(', ');
  if (band.kind === 'delivering' && pend) return { look:'ordered', text:T('✅ Livraison demandée' + (pend.at ? ' à ' + hhmm(pend.at) : '') + ' — ordre pris, en attente du lanceur (prochaine passe) · PR' + (pr ? ' #' + pr : '') + ' pas encore en production',
    '✅ Delivery requested' + (pend.at ? ' at ' + hhmm(pend.at) : '') + ' — order taken, waiting for the launcher (next pass) · PR' + (pr ? ' #' + pr : '') + ' not in production yet') };
  const n = pr ? ' #' + pr : '', not = T('⏳ Pas encore en production — ', '⏳ Not in production yet — '), none = T('⛔ Rien en production — ', '⛔ Nothing in production — ');
  const text = {
    'in-production': T('🚀 En production — livrée et déployée', '🚀 In production — shipped and deployed') + (lit.length ? T(' · flag' + (lit.length > 1 ? 's ' : ' ') + lit.join(', ') + (lit.length > 1 ? ' allumés' : ' allumé'), ' · flag' + (lit.length > 1 ? 's ' : ' ') + lit.join(', ') + ' on') : '') + toSet,
    'merged-outside': T('🚀 Livrée hors du lanceur — PR' + (band.pr ? ' #' + band.pr : n) + ' mergée', '🚀 Shipped outside the launcher — PR' + (band.pr ? ' #' + band.pr : n) + ' merged'),
    'deploying': not + T('PR' + n + ' mergée, déploiement en cours', 'PR' + n + ' merged, deploying'),
    'delivering': not + T('livraison de la PR' + n + ' en cours', 'PR' + n + ' delivery in progress'),
    'deploy-failed': T('⚠️ Pas en production — PR' + n + ' mergée, mais le déploiement a échoué', '⚠️ Not in production — PR' + n + ' merged, but the deployment failed'),
    'deploy-unknown': T('⚠️ PR' + n + ' mergée, mais pas vue en production', '⚠️ PR' + n + ' merged, but not seen in production'),
    'rollback': T('↩️ Retour arrière en cours — le correctif sort de la production', '↩️ Rollback in progress — the fix is leaving production'),
    'dev-abandoned': none + T('dev abandonné', 'dev abandoned'),
    'pr-closed': none + T('PR' + n + ' fermée sans merge', 'PR' + n + ' closed without merging'),
    'diagnosis-skipped': none + T('diagnostic écarté', 'diagnosis skipped'),
    'pr-open': not + T('PR' + n + ' ouverte, pas encore livrée', 'PR' + n + ' open, not shipped yet'),
    'no-fix': not + T('aucun correctif prêt', 'no fix ready'),
    // Cause extérieure : pas « il ne reste qu'à clore » — la note y laisse souvent un geste à faire hors de l'outil.
    'nothing-to-fix': (kinds || []).includes('external')
      ? T('🔎 Pas de correctif dans l’outil' + (why ? ' — ' + why : '') + ' : un geste peut rester à faire ailleurs, à lire dans la note avant de clore', '🔎 No fix in the tool' + (why ? ' — ' + why : '') + ': an action may remain elsewhere, read the note before closing')
      : T('✔ Pas de correctif à lancer' + (why ? ' — ' + why : '') + ' : il reste à clore la demande', '✔ No fix to start' + (why ? ' — ' + why : '') + ': the request remains to be closed'),
    'handled': T('✔ Demande traitée hors du lanceur — plus rien n’est attendu', '✔ Request handled outside the launcher — nothing more is expected'),
    'session-handled': T('🧑‍💻 Portée par une session — le lanceur n’attend rien', '🧑‍💻 Carried by a session — the launcher expects nothing'),
    'manual-fix': T('🔧 Pas de correctif de code — geste à faire à la main' + (why ? ' (' + why + ')' : ''), '🔧 No code fix — a manual action is needed' + (why ? ' (' + why + ')' : '')),
  }[band.kind];
  // Étape que cette version ne connaît pas : on la dit telle quelle, sans rien affirmer de la livraison.
  return { look: band.look, text: text || T('❔ Étape « ' + stage + ' » inconnue de cette version de la page', '❔ Stage "' + stage + '" unknown to this version of the page') };
}
const abandonedOf = hd =>((runData && runData.abandoned) || []).find(x => String(x.hd) === String(hd)) || null;
// Tout ce dont dépend le bloc « Piloter » : il n'est refait que si cette signature change. Demande close, abandon
// enregistré ou refusé en font partie : l'étape et les gestes n'en disent rien par eux-mêmes — sans cela « Abandonner
// le sujet » restait offert sous un en-tête qui disait déjà « Demande close ». PURE (testée :
// server/test/page-timeline.test.ts) : vue du serveur, et ce que la page seule sait → chaîne.
function ordersSig(vw, o) {
  return [vw.stage, vw.run, vw.held, (vw.orders || []).join(','), !!vw.abandon, !!vw.rediag, o.dropped, o.minute, o.cards, o.decided, o.standing, o.closed || '', o.abandonedAt || '', o.refusedAt || '', o.carried || '',
    vw.same ? (vw.same.same || []).map(m => m.hd + ':' + m.state).join(',') + '/' + (vw.same.related || []).join(',') : ''].join('|');
}
// La demande est-elle CLOSE ? Un seul point de lecture pour toute la page : la vue du serveur (`closed` : `dropped`,
// sujet abandonné ; `handled`, traitée hors du lanceur ; null) — elle en a déjà tiré les gestes, l'abandon, le « à toi »
// et la consigne. La liste des abandons ne sert plus qu'au motif et à la date, et de repli pour une vue qui ne le dit pas.
const closedOf = it => (it && it.run && ((it.run.view && it.run.view.closed) || (abandonedOf(it.run.hd) ? 'dropped' : null))) || null;
const CLOSED_FR = { dropped:T('sujet abandonné', 'subject dropped'), handled:T('traitée hors du lanceur', 'handled outside the launcher'), session:T('portée par une session', 'carried by a session') };
// Abandon REFUSÉ (outil de tickets, ou l'état de la demande à la relève) : le dernier refus de la demande, tant qu'aucun run
// n'est parti après lui. Sans cela la page restait sur « abandon enregistré » et le geste d'avant, le refus n'étant
// qu'au journal du lanceur. PURE (testée par server/test/page-pure.test.ts) : runs = les runs de la demande ({ at }).
function abandonRefusal(list, hd, runs) {
  const f = (list || []).find(x => String(x.hd) === String(hd));
  if (!f || !f.at) return null;
  return (runs || []).some(r => r && r.at > f.at) ? null : f;
}
const abandonRefusedOf = it => abandonRefusal(runData && runData.abandonRefused, it.run.hd, (it.runs || [it]).map(x => x.run));
// Livraison en cours (étape `delivering`) : ce que le bloc « Piloter » dit À LA PLACE des boutons de livraison. PURE.
// since = moment où le lanceur a enregistré la demande ; mergeAt = début de son run de livraison, s'il a démarré.
function deliveringNote(stage, since, mergeAt, now) {
  if (stage !== 'delivering') return null;
  const min = t => Math.max(0, Math.round((now - t) / 60000));
  const head = T('🚀 Livraison ', '🚀 Delivery ') + (since ? T('demandée à ' + hhmm(since) + ' — ', 'requested at ' + hhmm(since) + ' — ') : '') + (mergeAt ? T('en cours depuis ' + min(mergeAt) + ' min', 'running for ' + min(mergeAt) + ' min') : T('le lanceur la prend à sa prochaine passe', 'the launcher takes it on its next pass'));
  return head + T('. Rebase sur master, contrôles rejoués (20 à 40 min), puis squash-merge : rien à refaire ici, l’ordre est pris.', '. Rebase on master, checks replayed (20 to 40 min), then squash-merge: nothing to redo here, the order is taken.');
}
// ── Décision de la Tech (carte ✅ posée par le lanceur sous sa dernière note, `techDecision` de son state.json) :
// tranchée ICI comme sur la carte. decisionForm et decideBody sont PURES ; le
// lanceur refait toutes les gardes (ordre « decide ») et pose la note de trace qui ferme la carte.
const DECISION_KIND_FR = { validation:T('✅ Validation Tech', '✅ Tech validation'), cadrage:T('📐 Ouvrir un cadrage', '📐 Open a scoping'), doc:T('📝 Mémoire de domaine', '📝 Domain memory') };
function decisionForm(d) {
  let qs = [];
  try { qs = JSON.parse(d.questionsJson || '[]'); } catch { qs = []; }
  if (!Array.isArray(qs)) qs = [];
  const main = qs.find(q => q && q.id === 'decision') || { question:'', options:[] };
  const opts = q => (q.options || []).map(o => ({ id: String(o.id), label: String(o.label || o.id), recommended: !!o.recommended }));
  return {
    title: DECISION_KIND_FR[d.kind] || T('✅ Décision de la Tech', '✅ Tech decision'),
    question: String(main.question || ''),
    choices: qs.filter(q => q && q.id !== 'decision').map(q => ({ id: String(q.id), header: String(q.header || q.id), question: String(q.question || ''), options: opts(q) })),
    decisions: opts(main).map(o => ({ ...o, needsText: d.kind === 'validation' && o.id === 'non' })),
  };
}
function decideBody(hd, d, decision, picks, text) {
  const f = decisionForm(d);
  const dec = f.decisions.find(x => x.id === decision);
  if (!dec) return { error: T('décision inconnue', 'unknown decision') };
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (dec.needsText && !t) return { error: T('« ' + dec.label + ' » demande un motif : il est dit au demandeur', '"' + dec.label + '" needs a reason: it is told to the requester') };
  const choices = {};
  for (const c of f.choices) { const v = picks && picks[c.id]; if (v && c.options.some(o => o.id === v)) choices[c.id] = v; }
  return { hd: String(hd), order: 'decide', value: decision, choices, text: t };
}
const decisionOf = hd => ((runData && runData.decisions) || []).find(x => String(x.hd) === String(hd)) || null;
let decideUi = { key: null, picks: {}, text: '' };
function renderDecision(box, it, d) {
  const f = decisionForm(d), hd = String(it.run.hd);
  if (decideUi.key !== hd + ':' + d.interaction) {
    decideUi = { key: hd + ':' + d.interaction, picks: {}, text: '' };
    for (const c of f.choices) { const r = c.options.find(o => o.recommended); if (r) decideUi.picks[c.id] = r.id; }
  }
  const card = el('div', 'orderform decision');
  card.append(el('div', null, f.title + T(' — en attente depuis ', ' — waiting for ') + (d.since ? ago(Date.now() - d.since) : '?')));
  if (f.question) card.append(el('div', 'meta', f.question));
  for (const c of f.choices) {
    const line = el('div', 'meta'); line.append(c.header + ' — ' + c.question + ' ');
    const sel = el('select'); sel.append(el('option', null, T('— choisir —', '— choose —'))); sel.firstChild.value = '';
    for (const o of c.options) { const op = el('option', null, o.label + (o.recommended ? T(' (recommandé)', ' (recommended)') : '')); op.value = o.id; if (decideUi.picks[c.id] === o.id) op.selected = true; sel.append(op); }
    sel.onchange = () => { decideUi.picks[c.id] = sel.value; };
    line.append(sel); card.append(line);
  }
  const ta = el('textarea'); ta.value = decideUi.text; ta.maxLength = 2000; ta.rows = 2;
  ta.placeholder = T('Consigne (Lancer), motif (Ne pas faire : obligatoire, dit au demandeur) ou texte « Autre »', 'Instruction (Start), reason (Do not do: required, told to the requester) or "Other" text');
  ta.oninput = () => { decideUi.text = ta.value; };
  card.append(ta);
  const a = el('div', 'actions');
  for (const dec of f.decisions) {
    const b = el('button', dec.recommended ? 'primary' : null, dec.label); b.disabled = orderUi.busy;
    b.onclick = () => { const body = decideBody(hd, d, dec.id, decideUi.picks, decideUi.text); if (body.error) { orderUi.result = { ok: false, text: '⛔ ' + body.error }; renderOrders(it); return; } sendOrder(it, body); };
    a.append(b);
  }
  card.append(a, el('div', 'hint', T('Ordre « decide ' + hd + ' … » — rejouée comme un clic sur la carte ; une note visible le dit au demandeur et ferme la carte.', 'Order "decide ' + hd + ' …" — replayed as a click on the card; a visible note tells the requester and closes the card.')));
  box.append(card);
}
// ── Cartes de questions du lanceur (module « launcher », clé cardsApi — server/src/cards.ts) : ce que l'orchestrateur
// demande à l'opérateur sous une de ses notes se lit et se RÉPOND ici, comme le dialogue d'une session : options en
// boutons avec leur description, recommandée en premier, « Autre » en texte libre. Toutes les questions de la carte
// sont visibles ; rien ne part avant « Envoyer les réponses ». La réponse passe par la commande des cartes : dans le
// ticket, c'est un clic de l'opérateur sur la carte. cardRuns, withCards, cardForm et cardAnswers sont PURES
// (testées par server/test/page-cards.test.ts).
const CARD_FR = { arbitrage:T('⚖️ Question pour toi', '⚖️ Question for you'), question:T('❓ Question pour toi', '❓ Question for you'), validation:T('✅ Validation — lancer le développement ?', '✅ Validation — start the development?'), cadrage:T('📐 Ouvrir un cadrage ?', '📐 Open a scoping?'), doc:T('📝 Mémoire de domaine', '📝 Domain memory'), flag:T('🚩 Flag à allumer en production ?', '🚩 Turn the feature flag on in production?'), script:T('📜 Script à publier ?', '📜 Script to publish?'), kpi:T('📊 Tableau de suivi ?', '📊 Tracking board?'), setting:T('⚙️ Réglage à poser en production ?', '⚙️ Set the configuration setting in production?') };
// Les runs que la liste montre : ceux des demandes VIVANTES — un run en cours, un run depuis `since` (minuit), une carte
// qui attend, ou un « à toi » du lanceur sur son dernier run — et alors TOUS les runs connus de la demande : sa
// chronologie ne commence pas à minuit. Avant, seuls les runs du jour restaient : une PR à valider depuis la veille
// quittait la liste (et ne s'ouvrait plus) alors qu'elle attendait toujours. Vivante aussi : la demande que le lanceur
// a en main (ordre déposé, livraison en cours — `view.ball`), et celle qui est OUVERTE dans le détail (`sel`, sa clé
// `hd:<n>`). Sans cela, « Livrer la PR » sur une PR de la veille retirait le « à toi », donc la demande, de la liste :
// le détail retombait sur sa copie d'avant l'ordre (keepSelectedRun) et reproposait la livraison jusqu'au run `merge`.
// PURE (testée : server/test/page-cards.test.ts).
function shownRuns(runs, cards, since, sel) {
  const carded = new Set((cards || []).map(c => String(c.hd))), latest = new Map(), keep = new Set();
  for (const r of runs || []) { const k = String(r.hd); if (!latest.has(k) || latest.get(k).at < r.at) latest.set(k, r); if (r.running || r.at >= since) keep.add(k); }
  for (const [k, r] of latest) if (carded.has(k) || 'hd:' + k === sel || (r.view && (r.view.todo || r.view.ball === 'launcher'))) keep.add(k);
  return (runs || []).filter(r => keep.has(String(r.hd)));
}
// Éléments de la liste (un par demande) → les mêmes, avec leurs cartes ; une demande qui a une carte et ne travaille
// pas « attend ta décision » (couleur ask, groupe « À traiter »).
function withCards(items, cards) {
  const by = new Map();
  for (const c of cards || []) { const k = String(c.hd); if (!by.has(k)) by.set(k, []); by.get(k).push(c); }
  return (items || []).map(it => by.has(String(it.run.hd)) ? { ...it, cards: by.get(String(it.run.hd)), look: it.run.running ? it.look : 'ask' } : it);
}
function cardForm(card) {
  const qs = Array.isArray(card && card.questions) ? card.questions.filter(q => q && q.id != null) : [];
  return {
    id: String(card.id), title: CARD_FR[card.flavor] || CARD_FR[card.kind] || T('Question pour toi', 'Question for you'), neighbours: Number(card.neighbours) || 0,
    questions: qs.map(q => {
      // `effect` (facultatif) : ce que CHOISIR l'option attend de la demande — la clore, y lancer un correctif, poser
      // une question à un collègue (`ask`), ou rien — et `hd` la demande visée quand ce n'est pas celle de la carte.
      // Sans eux, la page ne lit pas un libellé.
      const options = (Array.isArray(q.options) ? q.options : []).map(o => ({ id: String(o.id), label: String(o.label || o.id), description: String(o.description || ''), recommended: !!o.recommended,
        ...(['close', 'go', 'none', 'ask'].includes(o.effect) ? { effect: o.effect } : {}), ...(/^[1-9]\d{0,8}$/.test(String(o.hd == null ? '' : o.hd)) ? { hd: String(o.hd) } : {}) }));
      options.sort((a, b) => (b.recommended ? 1 : 0) - (a.recommended ? 1 : 0));
      return { id: String(q.id), header: String(q.header || q.id), question: String(q.question || ''), multi: !!q.multiSelect, open: !options.length, options,
        required: card.kind === 'validation' && String(q.id) === 'decision' };
    }),
  };
}
// Ce qui part : { answers } ou { error } ; `missing` = les questions laissées sans réponse (la carte se ferme quand même).
function cardAnswers(card, picks, others) {
  const f = cardForm(card), answers = [], missing = [];
  for (const q of f.questions) {
    const known = new Set(q.options.map(o => o.id));
    let selected = ((picks && picks[q.id]) || []).filter(v => known.has(v));
    if (!q.multi) selected = selected.slice(0, 1);
    const other = String((others && others[q.id]) || '').trim();
    if (other.length > 2000) return { error: T('« ' + q.header + ' » : 2 000 caractères au plus', '"' + q.header + '": 2,000 characters at most') };
    if (selected.length || other) answers.push({ questionId: q.id, selected, other: other || null }); else missing.push(q.header);
  }
  if (!answers.length) return { error: T('Réponds à au moins une question', 'Answer at least one question') };
  const dec = f.questions.find(q => q.required);
  if (dec) {
    const a = answers.find(x => x.questionId === dec.id);
    if (!a || a.selected.length !== 1) return { error: T('Choisis la décision : ', 'Choose the decision: ') + dec.options.map(o => o.label).join(' / ') };
    if (card.flavor === 'validation' && a.selected[0] === 'non' && !a.other) return { error: T('« Ne pas faire » demande un motif : il est dit au demandeur', 'Declining needs a reason: it is told to the requester') };
  }
  return { answers, missing };
}
// Le jeton des cartes Tech ne sert qu'aux cartes du TICKET. Celles du LANCEUR (🚩 flag, 📊 KPI, 📜 script, ⚙️ réglage)
// vivent dans son `state.json` : la commande les rend aussi sans jeton (`token: "absent"`, HD-1019449) et y répond sans
// lui. Ne les montrer qu'avec « ok » les a fait disparaître quand le lanceur a changé de poste — le jeton, lui, n'a pas
// suivi : la carte « allumer le flag en production » ne se proposait plus. PURE (testée : server/test/page-cards.test.ts).
function cardsShown(token) { return token === 'ok' || token === 'absent'; }
const cardsOn = () => !!(runData && cardsShown(runData.cardsToken));
// Les cartes du ticket sont lues : le formulaire de décision de repli ne sert plus (la carte porte la décision).
const ticketCardsOn = () => !!(runData && runData.cardsToken === 'ok');
const cardsFor = hd => cardsOn() ? (runData.cards || []).filter(c => String(c.hd) === String(hd)) : [];
// Ce que l'opérateur a coché et écrit, PAR CARTE de la demande ouverte : une demande porte souvent plusieurs cartes, et
// un seul brouillon pour toutes était remis à zéro par le dessin de la carte suivante — un clic sur une option de la
// première carte ne cochait rien. Changer de demande oublie les brouillons. PURE (testée).
let cardUi = { hd: null, drafts: {}, busy: false };
function cardDraft(ui, hd, id) {
  if (ui.hd !== hd) { ui.hd = hd; ui.drafts = {}; }
  return ui.drafts[id] || (ui.drafts[id] = { picks: {}, others: {} });
}
// Carte de validation répondue ICI : le lanceur met le correctif en file, mais le run `go` n'apparaît qu'à sa passe
// suivante. D'ici là, le run affiché (le diagnostic) reproposait « Feu vert ». On retient, par demande, le dernier run
// au moment de la réponse ; tant que c'est toujours lui, pas de go. Un nouveau run lève la retenue. PURE (testée).
const goHeld = new Map();
function goHeldFor(held, hd, headDir) { return !!headDir && held.get(String(hd)) === headDir; }
const headDirOf = it => ((it.runs || []).find(i => i.run.running) || (it.runs || [])[0] || it).run.dir;
// Cartes répondues depuis cette page (ou une autre fenêtre) : « demande:carte » → l'heure de la réponse. Une lecture
// partie AVANT cette heure (la vue du lanceur, les cartes d'une demande) rend encore la carte ouverte : elle n'y est
// pas reprise. Une lecture partie après fait foi — une carte qui revient (« pas maintenant ») se repropose.
// cardsStillOpen est PURE (testée : server/test/page-cards.test.ts).
const cardSent = new Map();
function cardsStillOpen(cards, sent, started) {
  return (cards || []).filter(c => !(sent.get(String(c.hd) + ':' + String(c.id)) >= started));
}
let cardFresh = null;   // demande dont les cartes ont été relues à l'instant pour l'affichage
// CARTES POSÉES À QUELQU'UN D'AUTRE (le demandeur, un référent) : la commande des cartes les rend à part (`others`),
// relues avec celles de la demande ouverte. Elles ne sont pas « à toi » : ni pastille, ni boîte. Le détail les montre,
// et le dit près du feu vert — qui était proposé sans un mot sur des questions encore sans réponse.
const otherCards = new Map();
const othersFor = hd => cardsOn() ? otherCards.get(String(hd)) || [] : [];
// Ces cartes → ce qu'on en dit : combien de questions, qui est attendu, depuis quand (la plus ancienne), et si l'une
// d'elles se répond à sa place. null : aucune. PURE (testée : server/test/page-cards.test.ts).
function othersOpen(cards, now) {
  const list = (Array.isArray(cards) ? cards : []).filter(c => c && c.id != null);
  if (!list.length) return null;
  const n = list.reduce((a, c) => a + Math.max(1, cardForm(c).questions.length), 0);
  const who = [...new Set(list.map(c => String(c.addressee || '').trim()).filter(Boolean))];
  const since = Math.min(...list.map(c => c.postedAt ? Date.parse(String(c.postedAt).replace(/Z?$/, 'Z')) : NaN).filter(t => t > 0));
  const whoFr = who.length ? who.join(', ') : 'quelqu’un d’autre', whoEn = who.length ? who.join(', ') : 'someone else';
  const age = Number.isFinite(since) && now > since ? ago(now - since) : '';
  return { n, who, answerable: list.some(c => c.answerable !== false),
    head: T('❓ ' + plural(n, 'question sans réponse', 'questions sans réponse') + ' — posée' + (n > 1 ? 's' : '') + ' à ' + whoFr + (age ? ', il y a ' + age : ''),
      '❓ ' + plural(n, 'unanswered question', 'unanswered questions') + ' — put to ' + whoEn + (age ? ', ' + age + ' ago' : '')),
    go: T('⚠ Ce feu vert part sans ' + (n > 1 ? 'les ' + n + ' réponses attendues' : 'la réponse attendue') + ' de ' + whoFr + ' : le développement tranchera à sa place. Réponds d’abord à sa place ci-dessus, ou écris ta décision dans la consigne.',
      '⚠ This go-ahead starts without the ' + (n > 1 ? n + ' answers' : 'answer') + ' awaited from ' + whoEn + ': the development will decide in their place. Answer in their place above first, or write your decision in the instruction.') };
}
// Avant de proposer une carte, la relire dans le ticket : elle a pu être répondue ou remplacée depuis le dernier relevé.
async function refreshCards(it, hd) {
  if (cardFresh === hd) return;
  cardFresh = hd;
  try {
    const started = Date.now(), r = await (await fetch(launcherApi('/api/launcher/cards?hd=') + encodeURIComponent(hd), { cache:'no-store' })).json();
    if (!runData || !Array.isArray(r.cards)) return;
    const fresh = cardsStillOpen(r.cards.map(c => ({ hd, title: r.title || null, ...c })), cardSent, started);
    const before = JSON.stringify(cardsFor(hd).map(c => c.id)), was = decidedSig(it);
    runData.cards = (runData.cards || []).filter(c => String(c.hd) !== hd).concat(fresh);
    // Commande qui ne rend pas les cartes répondues : on garde ce que la page sait déjà (la réponse envoyée d'ici).
    if (Array.isArray(r.answered)) answeredCards.set(hd, r.answered);
    const ids = l => JSON.stringify((l || []).map(c => String(c.id))), theirsWas = ids(otherCards.get(hd));
    otherCards.set(hd, Array.isArray(r.others) ? cardsStillOpen(r.others.map(c => ({ hd, ...c })), cardSent, started) : []);
    const moved = before !== JSON.stringify(fresh.map(c => c.id));
    if (moved) renderList();
    if ((moved || theirsWas !== ids(otherCards.get(hd)) || was !== decidedSig(it)) && orderUi.key === it.key && !orderUi.busy) renderOrders(it);
  } catch {}
}
// Une carte posée à quelqu'un d'autre, en LECTURE : ses questions et leurs options, et le moyen d'y répondre à sa
// place quand la commande le permet (`answerable`) — jamais une validation, que seul son destinataire rend.
function renderOtherCard(box, it, card) {
  const f = cardForm(card), hd = String(it.run.hd), who = String(card.addressee || '').trim();
  const c = el('div', 'dlg qcard theirs');
  const since = card.postedAt ? Date.parse(String(card.postedAt).replace(/Z?$/, 'Z')) : 0;
  c.append(el('div', 'tabs', T('❓ Posée à ' + (who || 'quelqu’un d’autre'), '❓ Put to ' + (who || 'someone else')) + (since ? T(' · il y a ' + ago(Date.now() - since), ' · ' + ago(Date.now() - since) + ' ago') : '') + T(' · sans réponse', ' · unanswered')));
  for (const q of f.questions) {
    const blk = el('div', 'qblock');
    blk.append(el('div', 'q', q.header + ' — ' + q.question));
    q.options.forEach((o, i) => blk.append(el('div', 'oline', (i + 1) + '. ' + o.label + (o.recommended ? T(' (recommandé)', ' (recommended)') : '') + (o.description ? ' — ' + o.description : ''))));
    if (!q.options.length) blk.append(el('div', 'oline', T('réponse libre', 'free answer')));
    c.append(blk);
  }
  const a = el('div', 'row');
  if (card.answerable === false) a.append(el('span', 'hint', T('Validation : seul son destinataire peut la rendre.', 'Validation: only its addressee can give it.')));
  else if (canWrite) {
    const b = el('button', null, T('✍️ Répondre à sa place…', '✍️ Answer in their place…')); b.disabled = cardUi.busy;
    b.title = T('Ouvre la carte pour y répondre toi-même : ta réponse part dans le ticket sous ton nom, la carte se ferme et le lanceur reprend la demande avec elle.', 'Opens the card so you answer it yourself: your answer goes into the ticket under your name, the card closes and the launcher takes the request up again with it.');
    b.onclick = () => { cardUi.override = hd + ':' + f.id; orderUi.result = null; renderOrders(it); };
    a.append(b);
  }
  c.append(a); box.append(c);
}
function renderCard(box, it, card, override) {
  const f = cardForm(card), hd = String(it.run.hd), draft = cardDraft(cardUi, hd, f.id);
  const c = el('div', 'dlg qcard');
  const since = card.postedAt ? Date.parse(String(card.postedAt).replace(/Z?$/, 'Z')) : 0;
  c.append(el('div', 'tabs', (override ? T('✍️ Tu réponds à la place de', '✍️ You answer in place of') : f.title + (card.addressee ? ' ·' : '')) + (card.addressee ? ' ' + card.addressee : override ? T(' son destinataire', ' its addressee') : '') + (since ? T(' · posée il y a ' + ago(Date.now() - since), ' · asked ' + ago(Date.now() - since) + ' ago') : '')));
  for (const q of f.questions) {
    const blk = el('div', 'qblock');
    blk.append(el('div', 'q', q.header + ' — ' + q.question));
    if (q.options.length) {
      const os = el('div', 'opts');
      for (const o of q.options) {
        const on = (draft.picks[q.id] || []).includes(o.id);
        const b = el('button', 'opt' + (on ? ' sel' : '')); b.type = 'button'; b.disabled = cardUi.busy;
        b.append(el('span', 'n', on ? '✔' : (q.options.indexOf(o) + 1) + '.'), el('span', null, o.label + (o.recommended ? T(' (recommandé)', ' (recommended)') : '')));
        if (o.description) b.append(el('span', 'd', o.description));
        b.onclick = () => {
          const cur = draft.picks[q.id] || [];
          draft.picks[q.id] = on ? cur.filter(v => v !== o.id) : q.multi ? cur.concat(o.id) : [o.id];
          orderUi.result = null; renderOrders(it);
        };
        os.append(b);
      }
      blk.append(os);
      if (q.multi) blk.append(el('div', 'hint', T('Plusieurs réponses possibles.', 'Several answers allowed.')));
    }
    const row = el('div', 'row'); const ta = el('textarea'); ta.rows = q.open ? 2 : 1; ta.maxLength = 2000; ta.value = draft.others[q.id] || ''; ta.disabled = cardUi.busy;
    ta.placeholder = q.open ? T('Ta réponse…', 'Your answer…') : q.required ? T('Consigne pour le développement (Lancer), ou motif (Ne pas faire : obligatoire, dit au demandeur)', 'Instruction for the development (Start), or reason (Do not do: required, told to the requester)') : T('Autre réponse, ou une précision (facultatif)', 'Other answer, or a detail (optional)');
    ta.oninput = () => { draft.others[q.id] = ta.value; };
    row.append(ta); blk.append(row);
    c.append(blk);
  }
  const a = el('div', 'row');
  const go = el('button', 'primary', override ? T('Envoyer à sa place', 'Send in their place') : T('Envoyer les réponses', 'Send the answers')); go.disabled = cardUi.busy || !canWrite;
  go.onclick = () => sendCard(it, card, !!override);
  a.append(go);
  if (override) { const back = el('button', null, T('Annuler', 'Cancel')); back.disabled = cardUi.busy; back.onclick = () => { cardUi.override = null; orderUi.result = null; renderOrders(it); }; a.append(back); }
  c.append(a);
  if (override) c.append(el('div', 'hint', T('Tu tranches à la place de ' + (card.addressee || 'son destinataire') + ' : la carte se ferme pour tout le monde, ' + (card.addressee || 'son destinataire') + ' ne pourra plus y répondre et lira ta réponse dans le ticket.', 'You decide in place of ' + (card.addressee || 'its addressee') + ': the card closes for everyone, ' + (card.addressee || 'its addressee') + ' can no longer answer it and will read your answer in the ticket.')));
  c.append(el('div', 'hint', T('La réponse part dans le ticket sous ton nom, comme un clic sur la carte, et la carte se ferme : une question laissée vide reste sans réponse.', 'The answer goes into the ticket under your name, like a click on the card, and the card closes: a question left empty stays unanswered.')
    + (f.neighbours ? ' ' + T(plural(f.neighbours, 'autre carte reste ouverte', 'autres cartes restent ouvertes') + ' sous la même note.', plural(f.neighbours, 'other card stays open', 'other cards stay open') + ' under the same note.') : '')));
  box.append(c);
}
// Le message après « Envoyer les réponses » — PURE. L'orchestrateur prévenu dit ce qu'il a fait de la réponse
// (`launcher` : travail mis en file, suite signalée…) ; une commande qui ne le dit pas garde la phrase d'avant.
function cardAnsweredText(hd, missing, j) {
  const said = j && typeof j.launcher === 'string' && j.launcher.trim() ? j.launcher.trim() : '';
  return T('✅ Réponse enregistrée dans ' + refOf(hd), '✅ Answer saved in ' + refOf(hd)) + (missing.length ? T(' — sans réponse : ', ' — unanswered: ') + missing.join(', ') : '') + '. '
    + (said ? said.charAt(0).toUpperCase() + said.slice(1) + (/[.!?]$/.test(said) ? '' : '.') : T('Le lanceur la lit à sa prochaine passe.', 'The launcher reads it on its next pass.'));
}
// Carte RÉPONDUE (relue dans le ticket, ou tout juste envoyée d'ici) → ce qu'on en garde à l'écran : quand, par qui, et
// pour chaque question répondue son intitulé et le choix en clair (libellé de l'option, puis la précision libre).
// PURE (testée : server/test/page-cards.test.ts).
const DECIDED_FR = { arbitrage:T('⚖️ Arbitrage rendu', '⚖️ Ruling given'), validation:T('✅ Validation répondue', '✅ Validation answered'), cadrage:T('📐 Cadrage : réponse donnée', '📐 Scoping: answer given'), doc:T('📝 Mémoire de domaine : réponse donnée', '📝 Domain memory: answer given'), flag:T('🚩 Flag en production : réponse donnée', '🚩 Feature flag in production: answer given'), script:T('📜 Script à publier : réponse donnée', '📜 Script to publish: answer given'), kpi:T('📊 Tableau de suivi : réponse donnée', '📊 Tracking board: answer given'), setting:T('⚙️ Réglage en production : réponse donnée', '⚙️ Setting in production: answer given') };
function cardDecision(card) {
  const f = cardForm(card), by = new Map((Array.isArray(card.answers) ? card.answers : []).filter(a => a && a.questionId != null).map(a => [String(a.questionId), a]));
  const lines = [];
  for (const q of f.questions) {
    const a = by.get(q.id); if (!a) continue;
    const chosen = (Array.isArray(a.selected) ? a.selected : []).map(v => q.options.find(x => x.id === String(v)) || { label: String(v) });
    const picked = chosen.map(o => o.label), effects = chosen.filter(o => o.effect).map(o => ({ effect: o.effect, hd: o.hd || '' }));
    const other = String(a.other || '').trim();
    if (picked.length || other) lines.push({ header: q.header, picked, other, ...(effects.length ? { effects } : {}) });
  }
  const at = card.answeredAt ? Date.parse(String(card.answeredAt).replace(/Z?$/, 'Z')) : 0;
  return { id: f.id, kind: String(card.flavor || card.kind || ''), title: DECIDED_FR[card.flavor] || DECIDED_FR[card.kind] || T('✔ Réponse donnée', '✔ Answer given'), at: at || 0, by: String(card.answeredBy || ''), lines };
}
// Ce qui a SUIVI une réponse donnée à `at` : le premier run de la demande parti depuis (le lanceur a repris), sinon
// l'attente — avec ce que le lanceur dit attendre (`hold` : message daté) s'il vient de le dire. Une heure sans run :
// rien n'a suivi (« pas maintenant », « ne pas faire »). `age` : depuis quand on attend. `runs` : { dir, at, running,
// phase, outcome }. PURE (testée).
function afterDecision(at, runs, hold, now) {
  if (!at) return null;
  const next = (runs || []).filter(r => r && r.at >= at - 60000).sort((a, b) => a.at - b.at)[0];
  if (next) return { kind: next.running ? 'running' : 'done', run: next };
  if (now - at > 3600000) return { kind: 'none' };
  return { kind: 'pending', hold: hold && hold.message && now - hold.at < 180000 ? String(hold.message) : '', age: now - at };
}
// Les runs parmi lesquels chercher la SUITE d'une réponse, selon sa carte (`kind`). Une demande porte souvent plusieurs
// cartes d'étape à la fois (flag à allumer, tableau de suivi, script à publier), répondues à quelques secondes d'écart :
// chacune a ses runs à elle (phase « flag », « kpi… », « script… »). Sans ce tri, le premier run parti tenait lieu de
// suite à toutes, et seule la dernière réponse disait ce qu'elle était devenue : un flag refusé passait inaperçu dès
// qu'on répondait ensuite au tableau de suivi. Les autres cartes (arbitrage, validation…) gardent tous les runs sauf
// ceux des étapes. PURE (testée : server/test/page-cards.test.ts).
function decisionRuns(kind, runs) {
  const step = { flag: /^flag$/, kpi: /^kpi(-|$)/, script: /^script(-|$)/, setting: /^setting(\d|-|$)/ }, own = step[kind];
  const stepRun = r => Object.values(step).some(re => re.test(String(r.phase || '')));
  return (runs || []).filter(r => r && (own ? own.test(String(r.phase || '')) : !stepRun(r)));
}
// Une réponse antérieure se montre-t-elle EN ENTIER (avec sa suite) sous la dernière ? Oui tant qu'elle est du même
// épisode : moins d'un jour avant elle, trois au plus. Les autres restent repliées. PURE (testée, idem).
function decisionsShown(all) {
  const head = (all || [])[0];
  return head ? all.slice(1).filter(o => o.at && head.at - o.at < 86400000).slice(0, 3) : [];
}
// La suite d'une réponse en une phrase : { look, text }, `look` 'waiting' tant que le lanceur ne l'a pas lue. `ph` : la
// phase du run en clair, `when` son heure. Sert les réponses antérieures ; la dernière a son texte à elle, plus riche.
// PURE (testée, idem).
function decisionSuite(next, ph, when) {
  if (!next) return null;
  if (next.kind === 'running') return { look: 'busy', text: T('▶ Run « ' + ph + ' » en cours.', '▶ "' + ph + '" run in progress.') };
  if (next.kind === 'done') return next.run && next.run.outcome === 'failed'
    ? { look: 'failed', text: T('⚠ Run « ' + ph + ' » parti à ' + when + ' : en échec — ouvre-le pour le motif.', '⚠ "' + ph + '" run started at ' + when + ': failed — open it for the reason.') }
    : { look: 'done', text: T('✔ Run « ' + ph + ' » parti à ' + when + ', terminé' + (next.run && next.run.outcome ? ' (' + next.run.outcome + ')' : '') + '.', '✔ "' + ph + '" run started at ' + when + ', over' + (next.run && next.run.outcome ? ' (' + next.run.outcome + ')' : '') + '.') };
  if (next.kind === 'pending' && next.age < 600000) return { look: 'waiting', text: T('Pas encore reprise par le lanceur.', 'Not yet taken by the launcher.') };
  return { look: 'none', text: T('Aucun run n’a suivi cette réponse.', 'No run followed this answer.') };
}
// Une réponse qu'AUCUN run n'a suivie → ce qu'elle laisse à faire sur la demande `hd`, ou null (un run l'a suivie :
// l'étape fait foi ; ou la réponse n'attendait rien — options d'effet `none`). `pending` : le lanceur ne l'a pas encore
// lue ; `unapplied` : une heure sans suite. `effect` : ce que les options choisies attendent de CETTE demande (`close`
// avant `go`), '' quand la carte ne le dit pas ; `line` : la ligne qui le porte. Sans cela, une demande arbitrée
// redemandait « décide de la suite » comme si rien n'avait été répondu. Options d'effet `none` seulement (tableau de
// suivi, flag, script : la réponse n'attend rien de l'ÉTAPE, mais le lanceur peut en tirer un run) : dix minutes
// d'attente (`effect: 'none'`), puis rien — sans cela, la page disait « rien n'est attendu de toi » et offrait le feu
// vert à l'instant où la réponse partait. PURE (testée : server/test/page-cards.test.ts).
function decisionTodo(d, next, hd) {
  if (!d || !next || (next.kind !== 'pending' && next.kind !== 'none')) return null;
  const own = [];
  for (const l of d.lines || []) for (const e of l.effects || []) if (!e.hd || e.hd === String(hd)) own.push({ effect: e.effect, line: l });
  const eff = own.find(e => e.effect === 'close') || own.find(e => e.effect === 'go') || own.find(e => e.effect === 'ask') || null;
  if (!eff && own.length) return next.kind === 'pending' && next.age < 600000 ? { state: 'pending', effect: 'none', line: null } : null;
  return { state: next.kind === 'pending' ? 'pending' : 'unapplied', effect: eff ? eff.effect : '', line: eff ? eff.line : null };
}
// Cette réponse sans suite remplace-t-elle le « à toi » de l'étape (`kind` : celui de la vue) ? « Suite à décider » :
// toujours — la suite EST décidée. Feu vert, clôture, geste manuel : tant que le lanceur n'a pas lu la réponse
// (`pending`), elle tient toujours — il va reprendre la demande avec elle, et « Feu vert attendu » au-dessus d'un
// arbitrage tout juste rendu faisait croire qu'il restait un clic à donner. Restée sans suite (`unapplied`) :
// seulement si la carte dit ce qu'elle attend. Étape sans « à toi » (`kind` absent : demande en production, close côté
// lanceur…) : la réponse que le lanceur n'a pas encore lue tient aussi — elle RÉACTIVE la demande, et « Terminée, plus
// rien à faire ici » au-dessus d'un arbitrage tout juste rendu disait le contraire. Réponse qui n'attend rien de
// l'étape (`none`) : elle ne tient que là, jamais devant un « à toi ». → 'pending' | 'unapplied' | null.
// PURE (testée, idem).
function decidedHolds(kind, dec) {
  if (!dec) return null;
  if (dec.effect === 'none') return !kind ? 'pending' : null;
  if (!kind) return dec.state === 'pending' ? 'pending' : null;
  return kind === 'other' || ((dec.effect || dec.state === 'pending') && ['go', 'manual', 'close', 'send', 'answer'].includes(kind)) ? dec.state : null;
}
// Les AUTRES demandes qu'une décision cite (option qui en vise une, ou « HD-… » dans le choix ou la précision), trois
// au plus : « relancer le développement sur l'autre demande » se suit là-bas, pas ici. PURE (testée, idem).
function decisionRefs(d, hd) {
  const out = [], add = v => { const s = String(v || ''); if (s && s !== String(hd) && !out.includes(s) && out.length < 3) out.push(s); };
  for (const l of (d && d.lines) || []) {
    for (const e of l.effects || []) add(e.hd);
    for (const id of citedIds(l.picked.join(' ') + ' ' + l.other)) if (/^[1-9]\d{0,8}$/.test(id)) add(id);
  }
  return out;
}
// Pour chaque demande citée, son premier run parti depuis la réponse (null : aucun). `runs` : tous les runs connus,
// { hd, dir, at, running, phase }. PURE (testée, idem).
function decisionElsewhere(at, refs, runs) {
  if (!at) return [];
  return (refs || []).map(hd => ({ hd, run: (runs || []).filter(r => r && String(r.hd) === hd && r.at >= at - 60000).sort((a, b) => a.at - b.at)[0] || null }));
}
// Cartes répondues par demande, de la plus récente à la plus ancienne : celles du ticket (refreshCards), et en
// attendant sa relecture celle qu'on vient d'envoyer d'ici.
const answeredCards = new Map();
const answeredFor = hd => answeredCards.get(String(hd)) || [];
const requestRuns = it => (it.runs || [it]).map(x => ({ dir: x.run.dir, at: x.run.at, running: !!x.run.running, phase: x.run.phase, outcome: x.outcome || '' }));
const launcherHold = () => ((runData && runData.errors) || []).find(e => e.kind === 'lastWait') || null;
function decidedState(it) {
  const hd = String(it.run.hd), d = answeredFor(hd).map(cardDecision).filter(x => x.lines.length);
  if (!d.length) return { all: d, next: null, todo: null, elsewhere: [] };
  // Chaque réponse a SA suite (`next`), cherchée parmi les runs de sa carte ; `next` rendu ici est celle de la dernière.
  const runs = requestRuns(it), hold = launcherHold(), now = Date.now();
  for (const x of d) x.next = afterDecision(x.at, decisionRuns(x.kind, runs), hold, now);
  const next = d[0].next;
  return { all: d, next, todo: abandonedOf(hd) ? null : decisionTodo(d[0], next, hd), elsewhere: decisionElsewhere(d[0].at, decisionRefs(d[0], hd), runData && runData.runs) };
}
// La réponse sans suite qui tient lieu de « à toi » pour cette demande (decidedHolds), ou null. Une carte qui attend
// passe devant : c'est elle qu'il faut répondre.
function decidedTodo(it) {
  if (!answeredFor(it.run.hd).length || (it.cards && it.cards.length) || it.run.running) return null;
  const t = decidedState(it).todo, v = viewOf(it).todo;
  return t && decidedHolds(v ? v.kind : null, t) ? t : null;
}
// Ce dont dépend le bloc : il se redessine quand la réponse change, quand un run en part (ici ou sur une demande
// citée), et chaque minute tant qu'on attend.
function decidedSig(it) {
  const s = decidedState(it), n = s.next;
  return s.all.map(d => d.id + ':' + d.at + ':' + (d.next ? d.next.kind + (d.next.run ? d.next.run.dir : '') : '')).join(',') + '|' + (n ? n.kind + (n.run ? n.run.dir : '') + (n.kind === 'pending' || n.kind === 'running' ? Math.floor(Date.now() / 60000) : '') : '')
    + '|' + s.elsewhere.map(e => e.hd + ':' + (e.run ? e.run.dir + (e.run.running ? '+' : '') : '')).join(',');
}
const decidedText = l => l.picked.join(', ') + (l.other ? (l.picked.length ? ' — ' : '') + '« ' + l.other + ' »' : '');
const decidedWhen = at => at ? new Date(at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) : '';
// La décision en une phrase, pour le bandeau et la consigne d'une session : « Suivi → Clore en doublon ; … ».
const decidedSummary = d => d.lines.map(l => l.header + ' → ' + decidedText(l)).join(' ; ');
// La réponse donnée et ce qui l'a suivie, en tête du bloc « Piloter » : sans elle, la carte répondue disparaissait et
// rien ne disait ni ce qui avait été décidé, ni si le lanceur l'avait repris.
function renderDecided(box, it) {
  const { all, next, todo, elsewhere } = decidedState(it);
  if (!all.length) return;
  const d = all[0], now = Date.now(), c = el('div', 'banner decided');
  // « Voir ce run » : le run qui a suivi une réponse, quand ce n'est pas celui que le détail montre déjà.
  const seeRun = (n, run) => {
    if (!run || run.dir === it.run.dir || !it.runs) return;
    const b = el('button', 'quick', T('Voir ce run', 'See this run'));
    b.onclick = () => { const head = (it.runs.find(i => i.run.running) || it.runs[0]).run.dir; if (run.dir === head) runPick.delete(it.key); else runPick.set(it.key, run.dir); runFile = null; rdShowTab(it.key, 'run'); renderDetail(true); };
    n.append(' ', b);
  };
  c.append(el('div', 'dh', d.title + (d.at ? ' · ' + decidedWhen(d.at) : '') + (d.by ? T(' · par ', ' · by ') + d.by : '')));
  for (const l of d.lines) { const row = el('div', 'dl'); row.append(el('b', null, l.header), ' → ' + decidedText(l)); c.append(row); }
  if (next) {
    const ph = next.run ? RUN_FR[next.run.phase] || next.run.phase : '';
    const txt = next.kind === 'running' ? T('▶ Depuis cette réponse : run « ' + ph + ' » en cours depuis ' + ago(now - next.run.at) + '.', '▶ Since this answer: "' + ph + '" run in progress for ' + ago(now - next.run.at) + '.')
      : next.kind === 'done' && next.run.outcome === 'failed' ? T('⚠ Depuis cette réponse : run « ' + ph + ' » parti à ' + hhmm(next.run.at) + ', en échec — ouvre-le pour le motif.', '⚠ Since this answer: "' + ph + '" run started at ' + hhmm(next.run.at) + ', failed — open it for the reason.')
      : next.kind === 'done' ? T('✔ Depuis cette réponse : run « ' + ph + ' » parti à ' + hhmm(next.run.at) + ', terminé' + (next.run.outcome ? ' (' + next.run.outcome + ')' : '') + '.', '✔ Since this answer: "' + ph + '" run started at ' + hhmm(next.run.at) + ', over' + (next.run.outcome ? ' (' + next.run.outcome + ')' : '') + '.')
      // Plus attendue (elle n'attendait rien de l'étape, dix minutes ont passé) : un constat, pas une attente.
      : next.kind === 'pending' && todo ? T('⏳ Pas encore reprise par le lanceur : il relit la demande à sa prochaine passe, et le run qui en part apparaîtra ici.', '⏳ Not yet taken by the launcher: it reads the request again on its next pass, and the run it starts will show here.') + (next.hold ? T(' Il dit attendre : ', ' It says it is waiting: ') + next.hold : '')
      // La carte dit ce qu'elle attendait : on dit ce qui manque, au lieu d'un constat neutre sous un « à toi ».
      : next.kind === 'pending' ? T('Aucun run n’a suivi cette réponse sur cette demande.', 'No run followed this answer on this request.')
      : todo && todo.effect === 'close' ? T('⚠ Aucun run n’a suivi cette réponse et la demande n’est pas close : il reste à la clore, ci-dessous.', '⚠ No run followed this answer and the request is not closed: it remains to close it, below.')
      : todo && todo.effect === 'go' ? T('⚠ Aucun run n’a suivi cette réponse : le correctif n’est pas parti, il reste à donner le feu vert ci-dessous.', '⚠ No run followed this answer: the fix did not start, the go-ahead remains to be given below.')
      : todo && todo.effect === 'ask' ? T('⚠ Aucun run n’a suivi cette réponse : la question n’a pas été préparée pour le collègue.', '⚠ No run followed this answer: the question was not prepared for the colleague.')
      : T('Aucun run n’a suivi cette réponse sur cette demande.', 'No run followed this answer on this request.');
    // En attente du lanceur : la ligne tourne, comme celle d'un ordre en route.
    const n = next.kind === 'pending' && todo ? pendingLine({ look: 'waiting', text: txt.replace(/^⏳ /, '') }, true) : el('div', 'dn', txt);
    seeRun(n, next.run);
    c.append(n);
  }
  // Les autres réponses du même épisode, chacune avec sa suite : une demande qui porte deux cartes (flag et tableau de
  // suivi) reçoit deux réponses, et la première disparaissait sous « réponse antérieure » sans dire ce qu'elle
  // était devenue.
  const shown = decisionsShown(all);
  for (const o of shown) {
    c.append(el('div', 'dh dnext', o.title + (o.at ? ' · ' + decidedWhen(o.at) : '') + (o.by ? T(' · par ', ' · by ') + o.by : '')));
    for (const l of o.lines) { const row = el('div', 'dl'); row.append(el('b', null, l.header), ' → ' + decidedText(l)); c.append(row); }
    const s = decisionSuite(o.next, o.next && o.next.run ? RUN_FR[o.next.run.phase] || o.next.run.phase : '', o.next && o.next.run ? hhmm(o.next.run.at) : '');
    if (!s) continue;
    const n = s.look === 'waiting' ? pendingLine({ look: 'waiting', text: s.text }, true) : el('div', 'dn', s.text);
    seeRun(n, o.next.run);
    c.append(n);
  }
  // La réponse renvoie à une autre demande : sa suite se lit là-bas. « Rien non plus » ne se dit qu'une fois l'heure passée.
  for (const e of elsewhere) {
    if (!e.run && !(next && next.kind === 'none')) continue;
    const ph = e.run ? RUN_FR[e.run.phase] || e.run.phase : '';
    const n = el('div', 'dn', !e.run ? T('Aucun run non plus sur ' + refOf(e.hd) + ' depuis cette réponse.', 'No run on ' + refOf(e.hd) + ' either since this answer.')
      : e.run.running ? T('↪ Sur ' + refOf(e.hd) + ' depuis cette réponse : run « ' + ph + ' » en cours depuis ' + ago(now - e.run.at) + '.', '↪ On ' + refOf(e.hd) + ' since this answer: "' + ph + '" run in progress for ' + ago(now - e.run.at) + '.')
      : T('↪ Sur ' + refOf(e.hd) + ' depuis cette réponse : run « ' + ph + ' » parti le ' + decidedWhen(e.run.at) + '.', '↪ On ' + refOf(e.hd) + ' since this answer: "' + ph + '" run started on ' + decidedWhen(e.run.at) + '.'));
    if (e.run) { const b = el('button', 'quick', T('Voir ' + refOf(e.hd), 'See ' + refOf(e.hd))); b.onclick = () => openRun(e.hd); n.append(' ', b); }
    c.append(n);
  }
  const older = all.slice(1 + shown.length);
  if (older.length) {
    const more = el('details', 'dmore'); more.append(el('summary', null, T(plural(older.length, 'réponse antérieure', 'réponses antérieures'), plural(older.length, 'earlier answer', 'earlier answers'))));
    for (const o of older) more.append(el('div', 'dl', (o.at ? new Date(o.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) + ' · ' : '') + o.lines.map(l => l.header + ' → ' + decidedText(l)).join(' ; ')));
    c.append(more);
  }
  box.append(c);
}
// ── Demandes de la MÊME PANNE (`same` de la vue : le diagnostic de l'une a reconnu la panne de l'autre). Le lanceur clôt
// les autres demandes du groupe quand l'une reçoit le feu vert ; la page dit ce que ce feu vert emporte, avant le clic.
// Ce qu'un feu vert donné sur cette demande fait des autres : `closes`, celles qu'il clôt (encore ouvertes, rien
// d'engagé) ; `kept`, celles où un travail est engagé (run, dev, PR) — jamais closes seules. PURE (testée :
// server/test/page-cards.test.ts).
function sameCascade(same) {
  const all = ((same && same.same) || []).filter(m => m && m.hd);
  return { closes: all.filter(m => m.state === 'open').map(m => String(m.hd)), kept: all.filter(m => m.state === 'engaged').map(m => String(m.hd)) };
}
// Le libellé du feu vert quand il clôt d'autres demandes : elles sont nommées jusqu'à deux, comptées au-delà. PURE (testée, idem).
function sameGoLabel(label, closes) {
  if (!closes || !closes.length) return label;
  return label + T(' — clôt aussi ', ' — also closes ') + (closes.length <= 2 ? closes.map(refOf).join(', ') : T(closes.length + ' demandes', closes.length + ' requests'));
}
// Ce qu'on dit d'une demande du groupe. `go` : le feu vert est offert ICI (il la clôt) ; `refused` : sa dernière clôture
// a été refusée par le lanceur ({ at, reason }) — dit tant qu'elle n'est pas close. PURE (testée, idem).
function sameMemberText(state, go, refused) {
  const s = state === 'open' ? (go ? T('ouverte — close par le feu vert donné ici', 'open — closed by the go-ahead given here') : T('ouverte', 'open'))
    : state === 'engaged' ? T('travail engagé (run, dev ou PR) — jamais close seule, à trancher là-bas', 'work under way (run, development or PR) — never closed by itself, to settle there')
    : state === 'shipped' ? T('livrée ou en livraison', 'shipped or shipping')
    : state === 'closed' ? T('close', 'closed') : T('étape inconnue du lanceur', 'stage unknown to the launcher');
  return s + (refused && state !== 'closed' ? T(' · ⚠ clôture refusée — ', ' · ⚠ closing refused — ') + (String(refused.reason || '').replace(/^REFUSED:\s*/, '') || T('motif inconnu', 'unknown reason')) : '');
}
function renderSame(box, it) {
  const view = viewOf(it), same = view.same, hd = String(it.run.hd);
  if (!same || (!(same.same || []).length && !(same.related || []).length)) return;
  const go = view.orders.includes('go'), c = el('div', 'banner decided');
  const see = id => { if (!((runData && runData.runs) || []).some(r => String(r.hd) === String(id))) return null; const b = el('button', 'quick', T('Voir', 'See')); b.onclick = () => openRun(String(id)); return b; };
  const titleOf = id => { const r = ((runData && runData.runs) || []).find(x => String(x.hd) === String(id) && x.title); return r ? ' — ' + r.title : ''; };
  if ((same.same || []).length) {
    c.append(el('div', 'dh', T('🔗 Même panne que ' + plural(same.same.length, 'autre demande', 'autres demandes') + ' : le feu vert donné sur l’une clôt les autres.', '🔗 Same failure as ' + plural(same.same.length, 'other request', 'other requests') + ': the go-ahead given on one closes the others.')));
    for (const m of same.same) {
      const refused = ((runData && runData.abandonRefused) || []).find(x => String(x.hd) === String(m.hd)) || null;
      const row = el('div', 'dl'); row.append(el('b', null, refOf(m.hd)), titleOf(m.hd) + ' → ' + sameMemberText(m.state, go, refused));
      const b = see(m.hd); if (b) row.append(' ', b);
      c.append(row);
    }
  }
  if ((same.related || []).length) {
    const row = el('div', 'dn', T('Liée aussi, sans être la même panne (jamais close par un feu vert donné ailleurs) : ', 'Also linked, without being the same failure (never closed by a go-ahead given elsewhere): ') + same.related.map(refOf).join(', ') + '.');
    for (const id of same.related) { const b = see(id); if (b) { b.textContent = T('Voir ' + refOf(id), 'See ' + refOf(id)); row.append(' ', b); } }
    c.append(row);
  }
  // Le lien vient d'un diagnostic, qui peut se tromper : on peut en sortir la demande avant tout feu vert.
  if ((same.same || []).length && canWrite && !closedOf(it) && !it.run.running) {
    const n = el('div', 'dn'), b = el('button', 'quick', T('✂ Ce n’est pas la même panne', '✂ Not the same failure')); b.disabled = orderUi.busy;
    b.title = T('Sort ' + refOf(hd) + ' du groupe : un feu vert donné sur une autre demande ne la clôt plus, et le sien ne clôt plus les autres.', 'Takes ' + refOf(hd) + ' out of the group: a go-ahead given on another request no longer closes it, and its own no longer closes the others.');
    b.onclick = () => sendOrder(it, { order: 'unlink' });
    n.append(b); c.append(n);
  }
  box.append(c);
}
async function sendCard(it, card, override) {
  if (!canWrite || cardUi.busy) return;
  const hd = String(it.run.hd), key = it.key;
  const draft = cardDraft(cardUi, hd, String(card.id));
  const body = cardAnswers(card, draft.picks, draft.others);
  if (body.error) { orderUi.result = { ok: false, text: '⛔ ' + body.error }; renderOrders(it); return; }
  cardUi.busy = true; orderUi.result = null; renderOrders(it);
  let res, done = false;
  try {
    const r = await fetch(launcherApi('/api/launcher/answer'), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ hd, card: String(card.id), answers: body.answers, ...(override ? { override: true } : {}) }) });
    const j = await r.json().catch(() => ({}));
    done = !!(r.ok && (j.ok === true || j.gone));
    res = r.ok && j.ok === true ? { ok: true, text: cardAnsweredText(hd, body.missing, j) }
      : { ok: false, text: '⛔ ' + (j.error || T('réponse refusée (' + r.status + ')', 'answer refused (' + r.status + ')')) };
  } catch { res = { ok: false, text: T('⛔ serveur injoignable', '⛔ server unreachable') }; }
  cardUi.busy = false;
  if (done && card.kind === 'validation') goHeld.set(hd, headDirOf(it));
  // La réponse reste à l'écran tout de suite ; le ticket, relu dans la foulée (cartes et échanges), fait foi ensuite.
  const mine = res.ok ? { ...card, answers: body.answers, answeredAt: new Date().toISOString() } : null;
  if (mine) { answeredCards.set(hd, [mine].concat(answeredFor(hd).filter(c => String(c.id) !== String(card.id)))); cardFresh = null; delete hdInfo[hd]; }
  if (done) runsTell({ hd, held: card.kind === 'validation' ? headDirOf(it) : null, card: mine || { id: card.id } });
  if (done) cardSent.set(hd + ':' + String(card.id), Date.now());
  if (done && runData) { runData.cards = (runData.cards || []).filter(c => !(String(c.hd) === hd && String(c.id) === String(card.id))); if (cardUi.hd === hd) delete cardUi.drafts[String(card.id)]; renderList(); }
  if (done && override) { otherCards.set(hd, (otherCards.get(hd) || []).filter(c => String(c.id) !== String(card.id))); cardUi.override = null; }
  say(res.text.split('\n')[0]);
  if (orderUi.key !== key) return;
  orderUi.result = res; renderOrders(it); setTimeout(loadRuns, 3000);
}
const DONE_BY_HAND = T('✔ Geste fait — clore la demande', '✔ Action done — close the request');
const ORDER_FR = { go:T('▶ Feu vert (go)', '▶ Go-ahead (go)'), rediag:T('🩺 Nouveau diagnostic', '🩺 New diagnosis'), merge:T('🚀 Livrer la PR', '🚀 Ship the PR'), review:T('🔎 Relire la PR', '🔎 Review the PR'), 'recette-skip':T('⏭ Sauter la recette', '⏭ Skip testing'), rework:T('🔁 Reprendre la PR', '🔁 Rework the PR'),
  abandon:T('🗑️ Abandonner le sujet', '🗑️ Drop the subject'), delivered:T('✔ Clore — livré sans code', '✔ Close — delivered without code'), scope:T('📐 Démarrer une session de cadrage', '📐 Start a scoping session'), close:T('✔ Clore la demande', '✔ Close the request'),
  adopt:T('🔎 Relire les commits ajoutés, puis livrer', '🔎 Review the added commits, then ship'), retry:T('↻ Relancer la livraison', '↻ Restart the delivery'),
  resolved:T('🔎 Conflit résolu : relire, puis livrer', '🔎 Conflict resolved: review, then ship'), resolve:T('🔀 Relancer la résolution automatique', '🔀 Rerun the automatic resolution'), session:T('🧑‍💻 Reprendre en session', '🧑‍💻 Resume in a session'), delegate:T('🤝 Confier le geste à quelqu’un', '🤝 Hand the action to someone'),
  apply:T('⚙️ Lancer la mise à jour de la configuration telle que proposée', '⚙️ Apply the configuration update as proposed') };
// Livraison refusée : la NATURE du refus, publiée par le lanceur (stages.json → waiting.refusalKind), remplace « Livrer
// la PR » par la suite qui a un sens (adopt, retry, session, resolved) — choisie par le serveur avec les autres gestes.
// « resolved » se dit selon le refus (PURE, testée : server/test/page-pure.test.ts) : conflit résolu, ou PR corrigée
// après un contrôle en échec.
function resolvedLabel(refusalKind) {
  return refusalKind === 'conflict' ? T('🔎 Conflit résolu : relire, puis livrer', '🔎 Conflict resolved: review, then ship') : T('🔎 PR corrigée : relire, puis livrer', '🔎 PR fixed: review, then ship');
}
// Une PR INCHANGÉE ne se relivre que si le refus ne tenait pas à son contenu (commits ajoutés puis retirés, panne) :
// après un conflit, un doublon ou un contrôle en échec, la même tête donnerait le même refus. PURE (testée, idem).
function redeliverable(refusalKind) {
  return !refusalKind || refusalKind === 'head-changed' || refusalKind === 'technical';
}
// Refus qui ne tient plus : la PR porte toujours le commit contrôlé et GitHub la dit fusionnable MAINTENANT
// (`mergeableState` du diff de livraison, quand le lanceur le publie). Typiquement un contrôle obligatoire qui tournait
// encore au moment du refus. Relancer la livraison est alors la suite, pas une session. Un conflit ou un doublon gardent
// leur suite (le lanceur résout le premier, le second ne se relivre pas). PURE (testée : server/test/page-pure.test.ts).
function refusalLifted(d, refusalKind) {
  return !!d && !d.error && !d.merged && d.state !== 'closed' && !d.changed && !redeliverable(refusalKind)
    && refusalKind !== 'conflict' && refusalKind !== 'duplicate' && ['clean', 'unstable', 'has_hooks'].includes(d.mergeableState);
}
// POURQUOI la livraison a été refusée et QUOI FAIRE, d'après la cause que le serveur lit dans le journal du contrôle en
// échec (`waiting.refusal`, server/src/refusal-cause.ts). Panne de la MACHINE (disque, mémoire, fichier verrouillé,
// réseau) : la PR n'est pas en cause, la suite est de lever la panne puis de relancer la livraison (`lead: 'retry'`).
// Sinon : l'erreur dit si la PR est en cause. PURE (testée : server/test/page-pure.test.ts) : refusal → { why, todo,
// lead, errors } ; null sans cause lue.
const MACHINE_FR = {
  disk: [T('le disque de ce poste était plein pendant le contrôle', 'this machine’s disk was full during the check'), T('Libère de la place sur le disque (worktrees livrés, caches de build)', 'Free some disk space (shipped worktrees, build caches)')],
  memory: [T('ce poste a manqué de mémoire pendant le contrôle', 'this machine ran out of memory during the check'), T('Ferme ce qui consomme de la mémoire', 'Close what uses up memory')],
  locked: [T('un fichier était verrouillé par un autre programme pendant le contrôle', 'a file was locked by another program during the check'), T('Arrête le programme qui tient le fichier (serveur lancé, IDE, antivirus)', 'Stop the program holding the file (running server, IDE, antivirus)')],
  network: [T('le réseau a manqué pendant le contrôle (paquets, dépôt distant)', 'the network failed during the check (packages, remote repository)'), T('Vérifie la connexion', 'Check the connection')],
};
function refusalHelp(refusal) {
  if (!refusal || typeof refusal !== 'object' || !refusal.step) return null;
  const errors = Array.isArray(refusal.errors) ? refusal.errors.filter(x => typeof x === 'string').slice(0, 6) : [];
  const m = MACHINE_FR[refusal.machine];
  if (m) return { why: T('« ' + refusal.step + ' » a échoué parce que ' + m[0] + ' : la PR n’est pas en cause.', '"' + refusal.step + '" failed because ' + m[0] + ': the PR is not at fault.'),
    todo: m[1] + T(', puis « Relancer la livraison » : elle rejoue les contrôles sur la même PR.', ', then "Restart the delivery": it replays the checks on the same PR.'), lead: 'retry', errors, log: refusal.log || null };
  return { why: T('« ' + refusal.step + ' » a échoué' + (refusal.detail ? ' : ' + refusal.detail : '') + '.', '"' + refusal.step + '" failed' + (refusal.detail ? ': ' + refusal.detail : '') + '.'),
    todo: errors.length ? T('Lis les erreurs ci-dessous. Si elles viennent de la PR, « Reprendre en session » la fait corriger ; si elles n’y tiennent pas (contrôle instable, branche principale cassée), « Relancer la livraison » rejoue tout.', 'Read the errors below. If they come from the PR, "Resume in a session" gets it fixed; if not (flaky check, broken main branch), "Restart the delivery" replays everything.')
      : T('Le journal du contrôle ne dit rien de plus : « Reprendre en session » fait chercher la cause et corriger la PR ; « Relancer la livraison » rejoue tout si tu penses à un incident passager.', 'The check log says nothing more: "Resume in a session" has the cause found and the PR fixed; "Restart the delivery" replays everything if you think it was a passing glitch.'),
    lead: null, errors, log: refusal.log || null };
}
// Ce que fait chaque geste du bloc « Piloter », en infobulle : les libellés seuls ne disent pas où mène le clic.
const ORDER_HELP = {
  go: T('Met le correctif en file : le lanceur développe, contrôle et ouvre une PR.', 'Queues the fix: the launcher develops, checks and opens a PR.'),
  merge: T('Rebase, contrôles rejoués, merge et déploiement, sans autre clic.', 'Rebase, checks replayed, merge and deployment, with no further click.'),
  review: T('Une nouvelle relecture automatique de la PR, qui rend un verdict.', 'A new automatic review of the PR, which gives a verdict.'),
  'recette-skip': T('Passe la recette et libère la relecture ; la PR reste à livrer.', 'Skips testing and releases the review; the PR still has to be shipped.'),
  rework: T('Le lanceur reprend la PR lui-même, avec ta consigne.', 'The launcher reworks the PR itself, with your instruction.'),
  session: T('Ouvre une session Claude préremplie sur la PR : tu y suis et décides de la suite. Rien n’est mergé sans ton go.', 'Opens a Claude session prefilled on the PR: you follow it and decide. Nothing is merged without your go-ahead.'),
  resolved: T('Après correction de la PR : relire les commits ajoutés, puis livrer.', 'After the PR is fixed: review the added commits, then ship.'),
  resolve: T('Le lanceur retente de résoudre le conflit lui-même (session, contrôles rejoués, relecture) ; la livraison attendra un nouvel ordre.', 'The launcher tries again to resolve the conflict itself (session, checks replayed, review); the delivery will wait for a new order.'),
  adopt: T('Relire ce qui est arrivé sur la PR après les contrôles, puis livrer.', 'Review what reached the PR after the checks, then ship.'),
  retry: T('Rejoue la livraison sur la même PR (rebase, contrôles, merge) : la suite quand le refus ne tenait pas à la PR.', 'Replays the delivery on the same PR (rebase, checks, merge): the way on when the refusal was not about the PR.'),
  abandon: T('Clôt la demande sans correctif ; ton mot prévient le demandeur.', 'Closes the request without a fix; your note tells the requester.'),
  delivered: T('Clôt la demande comme livrée : ce qui était demandé est en place par un geste fait à la main, sans code ; ton mot prévient le demandeur.', 'Closes the request as delivered: what was asked is in place through an action done by hand, without code; your note tells the requester.'),
};
// Note de reprise du POSTE (modules.launcher.takeoverNote, portée par /api/launcher) : ce que ce poste attend d'une session
// qui reprend une demande — où rendre compte, par quelle commande. La page n'en sait rien d'autre : elle l'ajoute au
// premier message prérempli, `{hd}` devenant le numéro de la demande. Un message qui finit par une ligne à compléter
// (« Ma consigne pour la suite : ») la garde en dernier : la note se pose juste avant. PURE (testée :
// server/test/run-takeover-page.test.ts) : formulaire prérempli, note, numéro → le formulaire, inchangé sans note.
function withTakeoverNote(p, note, hd) {
  const n = String(note || '').trim().slice(0, 2000);
  if (!p || !p.prompt || !n) return p;
  const id = String(hd || '').replace(/\D/g, ''), text = n.replace(/\{(?:hd|id)\}/g, id).replace(/\{ref\}/g, refOf(id)), parts = String(p.prompt).split('\n\n');
  if (parts.length > 1 && /:\s*$/.test(p.prompt)) parts.splice(parts.length - 1, 0, text); else parts.push(text);
  return { ...p, prompt: parts.join('\n\n') };
}
const takeoverForm = (p, hd) => withTakeoverNote(p, runData && runData.takeoverNote, hd);
// Premier message de la session de reprise (PURE, testée : server/test/page-pure.test.ts) : la PR, ce que le lanceur a dit, et la règle —
// rien n'est mergé sans le go de l'humain. Une session qui livrerait seule ferait sauter la relecture que le refus garde.
// Dernière règle des messages préremplis d'une reprise (la même phrase que dans runTakeover) : une action ponctuelle en
// production (migration, script) ne se défait pas comme une PR — rien ne part sans le go de l'humain.
const NO_PROD = 'Ne lance rien en production (migration, script, correction de données) sans mon go : montre-moi d’abord ce que tu comptes exécuter et le résultat d’un essai à blanc.';
const RESUME_WHAT = { conflict:'résous le conflit avec la branche principale', duplicate:'vérifie si elle double un travail déjà livré ou ouvert (à fermer) ou si elle le complète (à livrer)',
  'head-changed':'relis les commits ajoutés après les contrôles du lanceur', technical:'comprends la panne de la livraison' };
function resumePrompt(hd, pr, kind, reason) {
  const why = String(reason || '').replace(/^livraison refusée — /, '').replace(/\s+/g, ' ').trim();
  return ['La livraison automatique de la PR #' + pr + ' (demande ' + refOf(hd) + ') a été refusée par le lanceur' + (why ? ' : « ' + why.slice(0, 500) + ' »' : '') + '.',
    'Reprends-la : pars de la branche de la PR à jour dans un worktree neuf, ' + (RESUME_WHAT[kind] || 'comprends ce qui bloque') + ', rebase sur la branche principale juste avant, rejoue build et tests.',
    'Ne merge rien sans mon go : montre-moi d’abord ce que tu as changé et le résultat des contrôles.', NO_PROD].join('\n\n');
}
// Premier message de la session qui reprend un DEV EN ÉCHEC (PURE, testée : server/test/page-pure.test.ts) : ce que le lanceur a dit,
// le dossier de son run (brief, diff d'une tentative précédente), et la règle — comprendre d'abord, ne rien supprimer,
// ouvrir ni merger sans le go de l'humain.
function devResumePrompt(hd, runDir, reason) {
  const why = String(reason || '').replace(/\s+/g, ' ').trim();
  return ['Le développement automatique de la demande ' + refOf(hd) + ' a échoué chez le lanceur' + (why ? ' : « ' + why.slice(0, 500) + ' »' : '') + '.',
    'Comprends d’abord ce qui bloque' + (runDir ? ' : lis le dossier « ' + runDir + ' » des runs du lanceur (brief, diff d’une tentative précédente s’il y en a un)' : '') + '. Si c’est le reste d’une tentative précédente (dossier de worktree ou branche non nettoyés), dis-moi ce que tu comptes supprimer avant de le faire.',
    'N’ouvre aucune PR et ne merge rien sans mon go : montre-moi d’abord ce que tu as trouvé et ce que tu proposes.', NO_PROD].join('\n\n');
}
// Premier message de la session qui prend la suite d'un DEV ABANDONNÉ (PURE, testée : server/test/page-pure.test.ts) : ce que le
// lanceur a dit, le dossier de son run, et une dernière ligne à compléter — la consigne (« c'est réglé à la main, préviens
// le demandeur »). Laissée vide, la session fait le point et propose la suite.
function devAbandonedPrompt(hd, runDir, reason, decided) {
  const why = String(reason || '').replace(/\s+/g, ' ').trim(), said = String(decided || '').replace(/\s+/g, ' ').trim();
  return ['Le développement automatique de la demande ' + refOf(hd) + ' a été abandonné par le lanceur' + (why ? ' : « ' + why.slice(0, 500) + ' »' : '') + '.',
    'Lis d’abord la demande' + (runDir ? ' et le dossier « ' + runDir + ' » des runs du lanceur (brief, résultat du dev)' : '') + ' pour savoir où il s’est arrêté et pourquoi.',
    // Carte répondue restée sans suite : la session part de ce qui est DÉJÀ décidé, au lieu de le redemander.
    ...(said ? ['J’ai déjà répondu à la carte du lanceur (' + said.slice(0, 800) + '), et aucun run n’a suivi cette réponse : elle reste à appliquer.'] : []),
    'Hors de ma consigne, ne merge rien et n’écris à personne sans mon go ; le reste suit les règles d’autonomie du dépôt.', NO_PROD,
    'Ma consigne pour la suite (si rien ne suit, dis-moi où en est la demande et propose la suite) : '].join('\n\n');
}
// Premier message de la session à qui l'on CONFIE UN GESTE MANUEL (PURE, testée : server/test/page-pure.test.ts) : le diagnostic
// conclut à un geste à la main qui revient à quelqu'un d'autre (autre équipe, prestataire). La session lit la demande,
// prépare le message à cette personne et le montre — rien ne part sans le go de l'humain. La dernière ligne est à
// compléter : à qui, et par quel canal.
function manualHandoffPrompt(hd, runDir, decided) {
  const said = String(decided || '').replace(/\s+/g, ' ').trim();
  return ['Le diagnostic de la demande ' + refOf(hd) + ' conclut à un geste à faire à la main (réglage, donnée, cause extérieure), pas à un correctif de code — et ce geste revient à quelqu’un d’autre que moi.',
    'Lis d’abord la demande et sa note de diagnostic' + (runDir ? ', ainsi que le dossier « ' + runDir + ' » des runs du lanceur' : '') + ', pour savoir quel geste est attendu, sur quoi et pourquoi. Vérifie ce que tu peux vérifier avant de le reprendre à ton compte.',
    ...(said ? ['J’ai déjà répondu à la carte du lanceur (' + said.slice(0, 800) + ').'] : []),
    'Prépare le message à envoyer à cette personne : le constat, un exemple qu’elle peut vérifier, ce qui lui est demandé en questions numérotées, et ce que tu n’as pas pu vérifier. Montre-le-moi d’abord : n’écris à personne, ne clos rien et ne modifie rien sans mon go.', NO_PROD,
    'À qui confier le geste, et par quel canal : '].join('\n\n');
}
// Premier message de la session qui APPLIQUE LE RÉGLAGE PROPOSÉ (PURE, testée : server/test/page-pure.test.ts) : le
// diagnostic conclut à un changement de configuration, et l'utilisateur demande qu'il soit fait tel que proposé. Son clic
// est le go pour CE changement, et lui seul : la session relève ce qui est proposé, vérifie l'état de départ, passe par
// l'outil du réglage (essai à blanc d'abord), applique puis constate. Elle s'arrête dès que la proposition, l'état de
// départ ou l'essai ne se recoupent pas. Une nouvelle version du script d'un formulaire est un réglage comme un autre :
// sans essai à blanc, la relecture de la version en vigueur et le bail sur cette version en tiennent lieu. Rien d'autre
// n'est couvert : ni code, ni script à exécuter, ni données, ni message. La clôture en est la suite logique : la session
// clôt la demande une fois l'EFFET constaté, sans annonce, et s'arrête si une autre question y attend une réponse.
function configApplyPrompt(hd, runDir, decided) {
  const said = String(decided || '').replace(/\s+/g, ' ').trim();
  return ['Le diagnostic de la demande ' + refOf(hd) + ' conclut à un changement de configuration (un réglage), pas à un correctif de code. Applique la mise à jour de configuration telle qu’il la propose : mon clic sur ce bouton est mon go pour ce changement-là, et pour lui seul.',
    'Lis d’abord la demande et sa note de diagnostic' + (runDir ? ', ainsi que le dossier « ' + runDir + ' » des runs du lanceur' : '') + ', et relève exactement ce qui est proposé : quel réglage, sa valeur actuelle, sa valeur après. Vérifie que l’état actuel est bien celui que le diagnostic décrit.',
    ...(said ? ['J’ai déjà répondu à la carte du lanceur (' + said.slice(0, 800) + ') : tiens-en compte.'] : []),
    'Passe par l’outil prévu pour ce réglage, avec un essai à blanc d’abord quand il en offre un. Si l’essai donne ce que le diagnostic propose, applique sans me redemander, puis relis le réglage pour constater le résultat.',
    'Une nouvelle version du script d’un formulaire, publiée par l’outil ou la route prévus pour ce formulaire, est un réglage au même titre qu’une clé de configuration : ce go la couvre. Si l’outil n’offre pas d’essai à blanc, relis la version en vigueur et vérifie que c’est bien celle d’où part la version proposée, puis publie en donnant cette version comme bail. Pour défaire, on republie la version précédente.',
    'Arrête-toi et demande-moi avant d’écrire si la proposition est ambiguë ou laisse plusieurs options, si l’état actuel ou l’essai à blanc diffère de ce que le diagnostic annonce, ou si le changement touche plus que ce qui est proposé.',
    'Ce go ne couvre rien d’autre : ni code, ni PR, ni migration, ni script à exécuter, ni correction de données en production. N’envoie aucun message à qui que ce soit, hors les notes de suivi sur la demande.',
    'Quand tu as constaté l’effet du réglage là où la demande l’attend (pas seulement sa valeur relue), clos la demande comme livrée, sans annonce et sans me redemander. Si l’effet vient plus tard (passe de nuit, déploiement), surveille-le et ne clos qu’après l’avoir vu. Ne clos pas, et dis-moi pourquoi, si l’effet n’est pas celui attendu ou si la demande porte une autre question ou carte sans réponse que celle à laquelle ce go répond. À la fin, dis-moi ce qui a changé (avant → après) et comment le défaire.'].join('\n\n');
}
// Ce que dit l'en-tête du bloc de relecture (PURE, testée : server/test/page-pure.test.ts) : commits ajoutés, ou PR réécrite (rebase,
// force-push) dont il faut tout relire, ou rien à relire (la PR porte de nouveau la tête contrôlée). Refus pour conflit et
// PR inchangée : le conflit n'est pas encore résolu, une livraison échouerait pareil.
function diffHeadline(d, refusalKind) {
  if (!d || d.error) return '⛔ ' + ((d && d.error) || T('diff illisible', 'unreadable diff'));
  if (d.merged || d.state === 'closed') return T('La PR n’est plus ouverte (' + (d.merged ? 'mergée' : 'fermée') + ') : rien à livrer.', 'The PR is no longer open (' + (d.merged ? 'merged' : 'closed') + '): nothing to ship.');
  if (refusalLifted(d, refusalKind)) return T('La PR est de nouveau fusionnable telle quelle (même commit, GitHub l’accepte) : le refus ne tient plus, relance la livraison.', 'The PR can be merged again as it is (same commit, GitHub accepts it): the refusal no longer holds, restart the delivery.');
  if (!d.changed && refusalKind === 'conflict') return T('La PR porte toujours le commit refusé pour conflit : résous-le d’abord (« Reprendre en session »), puis reviens relire.', 'The PR still carries the commit refused for a conflict: resolve it first ("Resume in a session"), then come back to review.');
  if (!d.changed && !redeliverable(refusalKind)) return T('Aucun commit n’est arrivé sur la PR depuis le refus : rien à relire. Corrige-la d’abord (« Reprendre en session ») puis reviens relire, ou relance la livraison si le refus ne tenait pas à elle.', 'No commit was added to the PR since the refusal: nothing to review. Fix it first ("Resume in a session") then come back to review, or restart the delivery if the refusal was not about the PR.');
  if (!d.changed) return T('La PR porte de nouveau le commit contrôlé par le lanceur : rien à relire, la livraison simple suffit.', 'The PR carries the commit checked by the launcher again: nothing to review, a plain delivery is enough.');
  const n = (d.commits || []).length, files = (d.files || []).length;
  const what = n + ' commit' + (n > 1 ? 's' : '') + ' · ' + files + T(' fichier', ' file') + (files > 1 ? 's' : '');
  return d.rewritten ? T('⚠️ La PR a été réécrite (rebase ou force-push) depuis les contrôles : c’est TOUTE la PR qui est à relire — ' + what + '.', '⚠️ The PR was rewritten (rebase or force-push) since the checks: the WHOLE PR needs a review — ' + what + '.')
    : T('Arrivé sur la PR après les contrôles du lanceur, lu par personne : ' + what + '.', 'Added to the PR after the launcher checks, read by nobody: ' + what + '.');
}
// ── CONSIGNE DE LIVRAISON d'une demande : « livre-la seule dès que sa PR est relue ✅ ». Posée ICI, demande par demande
// (au feu vert, ou plus tard) ; le serveur principal la suit et tape lui-même l'ordre de livraison quand la dernière
// relecture — et la recette s'il y en a une — concluent ✅ sur le dernier état de la PR (server/src/launcher-view.ts :
// standingStep). Une livraison refusée, une PR qui change ou deux semaines sans suite la retirent d'office.
// standingText est PURE (testée : server/test/page-chain.test.ts) : consigne (`standing` de /api/launcher) → { look, text }.
const STANDING_WAIT_FR = { 'no-pr':T('que la PR soit ouverte et à valider', 'the PR to be open and awaiting approval'), working:T('que le lanceur ait fini de travailler la PR', 'the launcher to be done working on the PR'),
  review:T('une relecture ✅ du dernier état de la PR', 'a ✅ review of the PR’s latest state'), testing:T('une recette ✅ du dernier état de la PR', 'a ✅ testing of the PR’s latest state') };
const STANDING_DROP_FR = { expired:T('posée depuis plus de deux semaines sans suite', 'set more than two weeks ago with no follow-up'), closed:T('la demande est close', 'the request is closed'),
  delivered:T('la PR est livrée ou en livraison par une autre voie', 'the PR is shipped or shipping by another path'), dead:T('le développement est mort ou la PR fermée', 'the development is dead or the PR closed'),
  refused:T('une livraison a été refusée : la suite demande ta décision', 'a delivery was refused: what follows needs your decision'), 'pr-changed':T('la demande porte une autre PR que celle de la consigne', 'the request carries another PR than the one the order was set on') };
function standingText(s) {
  if (!s) return null;
  const when = s.at ? new Date(s.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) : '';
  if (s.state === 'armed') return { look:'armed', text:T('🤖 Consigne posée le ' + when + ' : la PR sera livrée seule, sans autre clic. Elle attend ', '🤖 Standing order set on ' + when + ': the PR will ship by itself, with no further click. It waits for ')
    + (STANDING_WAIT_FR[s.why] || STANDING_WAIT_FR['no-pr']) + '.' };
  if (s.state === 'firing') return { look:'armed', text:T('🤖 Consigne : la PR est prête, l’ordre de livraison part…', '🤖 Standing order: the PR is ready, the delivery order is being sent…') };
  if (s.state === 'fired') return { look:'fired', text:T('🤖 Livraison lancée par ta consigne', '🤖 Delivery started by your standing order') + (s.doneAt ? T(' à ', ' at ') + hhmm(s.doneAt) : '') + (s.message ? ' — ' + s.message : '') + '.' };
  if (s.state === 'refused') return { look:'refused', text:T('⚠ Ta consigne a demandé la livraison, le lanceur l’a refusée : ', '⚠ Your standing order asked for the delivery, the launcher refused it: ') + (s.message || '?') + T(' Elle ne sera pas retentée seule.', ' It will not be retried unattended.') };
  return { look:'refused', text:T('⚠ Consigne de livraison retirée d’office : ', '⚠ Standing delivery order removed: ') + (STANDING_DROP_FR[s.why] || s.why || '?') + '.' };
}
const standingOf = hd => ((runData && runData.standing) || []).find(x => String(x.hd) === String(hd)) || null;
const standingSig = hd => { const s = standingOf(hd); return s ? [s.state, s.why, s.at, s.doneAt].join(':') : ''; };
async function sendStanding(it, on) {
  if (!canWrite || orderUi.busy) return false;
  const key = it.key, hd = String(it.run.hd); orderUi.label = clickedLabel() || ''; orderUi.busy = true; renderOrders(it);
  let res;
  try {
    const r = await fetch(launcherApi('/api/launcher/standing'), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ hd, on }) });
    const j = await r.json().catch(() => ({}));
    res = !r.ok || j.error ? { ok: false, text: '⛔ ' + (j.error || T('consigne refusée (' + r.status + ')', 'standing order refused (' + r.status + ')')) }
      : { ok: true, text: on ? T('✅ Consigne posée : ' + refOf(hd) + ' sera livrée seule dès que sa PR est relue ✅.', '✅ Standing order set: ' + refOf(hd) + ' will ship by itself once its PR is reviewed ✅.') : T('✅ Consigne retirée : la livraison de ' + refOf(hd) + ' t’attend de nouveau.', '✅ Standing order removed: the delivery of ' + refOf(hd) + ' waits for you again.') };
  } catch { res = { ok: false, text: T('⛔ serveur injoignable', '⛔ server unreachable') }; }
  if (res.ok) runsTell({ hd });
  await loadRuns();
  if (orderUi.key !== key) return res.ok;
  orderUi.busy = false; if (res.ok && orderUi.open === 'standing') orderUi.open = null;
  // Posée dans la foulée d'un feu vert : le message du feu vert reste, la consigne s'y ajoute.
  orderUi.result = orderUi.result && orderUi.result.ok && res.ok && on && orderUi.result.order === 'go' ? { ...orderUi.result, text: orderUi.result.text + '\n' + res.text } : { ...res, order: 'standing', at: Date.now() };
  say(res.text.split('\n')[0]); renderOrders(it);
  return res.ok;
}
// En tête du bloc « Piloter », même pendant un run : la consigne posée et ce qu'elle attend, ou le bouton qui la pose
// tant qu'un correctif est en route (feu vert à donner, dev ou relecture en cours, PR à valider).
function renderStanding(box, it) {
  const req = (it.picked && byKey(it.key)) || it, hd = String(it.run.hd), s = standingOf(hd), t = standingText(s);
  if (t) {
    const b = el('div', 'banner standing ' + t.look, t.text + ' ');
    if (canWrite) { const x = el('button', 'quick', s.state === 'armed' ? T('Retirer la consigne', 'Remove the standing order') : T('Effacer', 'Clear')); x.disabled = orderUi.busy || s.state === 'firing'; x.onclick = () => sendStanding(it, false); b.append(x); }
    box.append(b);
    return;
  }
  const v = viewOf(req), want = (req.todo && ['go', 'pr'].includes(req.todo.kind)) || v.ball === 'launcher' || !!req.run.running;
  if (!v.standing || !want || !canWrite || closedOf(req) || orderUi.open === 'go') return;
  if (orderUi.open === 'standing') {
    const f = el('div', 'orderform confirm');
    f.append(el('div', null, T('🤖 Livrer ' + refOf(hd) + ' seule : sa PR partira en PRODUCTION sans autre clic (rebase, contrôles rejoués, merge, déploiement) dès que sa dernière relecture conclut ✅ — et sa recette aussi, s’il y en a une — sur le dernier état de la PR.',
      '🤖 Ship ' + refOf(hd) + ' unattended: its PR will go to PRODUCTION with no further click (rebase, checks replayed, merge, deployment) as soon as its latest review concludes ✅ — and its testing too, if there is one — on the PR’s latest state.')));
    f.append(el('div', 'meta', T('La consigne ne vaut que pour cette demande. Elle tombe d’elle-même si une livraison est refusée, si la demande change de PR, si le développement échoue, ou au bout de deux semaines ; tu peux la retirer à tout moment.',
      'The order applies to this request only. It lapses by itself if a delivery is refused, if the request changes PR, if the development fails, or after two weeks; you can remove it at any time.')));
    const ok = el('button', 'primary', T('Poser la consigne', 'Set the standing order')); ok.disabled = orderUi.busy; ok.onclick = () => sendStanding(it, true);
    const cancel = el('button', null, T('Annuler', 'Cancel')); cancel.onclick = () => { orderUi.open = null; renderOrders(it); };
    const a = el('div', 'actions'); a.append(ok, cancel); f.append(a); box.append(f);
    return;
  }
  const a = el('div', 'actions standing-off'), b = el('button', 'quick', T('🤖 Livrer seule dès que relue ✅…', '🤖 Ship unattended once reviewed ✅…'));
  b.title = T('Poser une consigne sur CETTE demande : sa PR sera livrée sans autre clic dès qu’elle est relue ✅ (et recettée ✅)', 'Set a standing order on THIS request: its PR ships with no further click once reviewed ✅ (and tested ✅)');
  b.disabled = orderUi.busy; b.onclick = () => { orderUi.open = 'standing'; renderOrders(it); };
  a.append(b); box.append(a);
}
let orderUi = { key: null, open: null, text: '', busy: false, result: null, diff: null, arm: false };
const refusalOpen = new Set();   // demandes dont les erreurs du refus sont dépliées : l'en-tête est redessiné toutes les 2 s
// Mot proposé au demandeur quand on clôt une demande où il n'y a rien à corriger (il se corrige avant l'envoi).
const CLOSE_WORD = T('Rien à corriger côté outil : la note de diagnostic ci-dessus explique la cause. Je clos la demande ; réécris ici si le problème revient.', 'Nothing to fix in the tool: the diagnosis note above explains the cause. I am closing the request; write here again if the problem comes back.');
function renderOrders(it) {
  const box = $('orders'); if (!box) return;
  const r = it.run, hd = String(r.hd);
  if (orderUi.key !== it.key) orderUi = { key: it.key, open: null, text: '', busy: false, result: null, diff: null, arm: false };
  // Le mot proposé pour la clôture ne doit pas devenir la consigne d'un feu vert ou le mot d'un abandon.
  if (orderUi.open !== 'close' && orderUi.text === CLOSE_WORD) orderUi.text = '';
  box.replaceChildren();
  // En TÊTE, avant tout retour anticipé : l'ordre part, puis attend le lanceur. Le bas du bloc sortait souvent de l'écran.
  { const p = cardUi.busy ? { look: 'sending', text: T('Envoi de ta réponse au lanceur…', 'Sending your answer to the launcher…') } : orderPending(orderUi.busy ? orderUi.label : null, orderWatchOf(hd), Date.now()); if (p) box.append(pendingLine(p)); }
  // Les gestes sont ceux de la DEMANDE, quel que soit le run affiché : un run plus ancien choisi dans la frise porte
  // donc aussi son attente et sa PR (le dernier run seul les tient) — ses formulaires en ont besoin.
  if (it.picked && !it.wait) { const h = (it.runs || []).find(x => x.wait); if (h) it = { ...it, wait: h.wait, pr: it.pr || h.pr, prUrl: it.prUrl || h.prUrl }; }
  const view = viewOf(it), wait = it.wait || null, stage = view.stage, pr = it.pr, since = wait ? wait.since : null;
  if (stage === 'delivering') {
    const mr = (it.runs || []).map(x => x.run).filter(x => x.phase === 'merge' && (!since || x.at >= since - 60000)).sort((a, b) => b.at - a.at)[0];
    const note = el('div', 'banner delivering', deliveringNote(stage, since, mr ? mr.at : null, Date.now()));
    if (mr && mr.dir !== r.dir) { const b = el('button', 'quick', T('Voir le run de livraison', 'See the delivery run')); b.onclick = () => { const head = (it.runs.find(i => i.run.running) || it.runs[0]).run.dir; if (mr.dir === head) runPick.delete(it.key); else runPick.set(it.key, mr.dir); runFile = null; rdShowTab(it.key, 'run'); renderDetail(true); }; note.append(' ', b); }
    box.append(note);
  } else if (wait && wait.dropped) {
    // Ordre déposé (relecture, recette, reprise), pas encore pris : le serveur ne propose plus ses gestes — on dit pourquoi.
    box.append(el('div', 'banner delivering', '⏳ ' + (wait.detail || T('ordre déposé, pas encore pris par le lanceur', 'order filed, not yet taken by the launcher'))
      + (since ? T(' (à ' + hhmm(since) + ')', ' (at ' + hhmm(since) + ')') : '') + (wait.taken ? '.' : T(' — il le prend à sa prochaine passe.', ' — it takes it on its next pass.'))));
  }
  renderStanding(box, it);
  renderDecided(box, it);
  renderSame(box, it);
  // Les cartes répondues se lisent dans le ticket : relues même quand aucune n'attend plus.
  if (cardsOn()) refreshCards(it, hd);
  // Run en cours : rien à piloter. Pas encore soldé par le lanceur (l'étape publiée est celle d'AVANT lui) : aucun geste
  // — la vue n'en porte pas, le serveur bornant ce cas à une heure pour qu'un run planté ne confisque pas les ordres —,
  // mais ses cartes de questions restent : la pastille de la ligne les annonce.
  if (r.running) { if (orderUi.result && orderUi.result.order === 'standing') box.append(el('pre', 'orderres ' + (orderUi.result.ok ? 'ok' : 'ko'), orderUi.result.text)); return; }
  // Sujet abandonné : la demande est close — on le dit, et plus aucun ordre n'est proposé.
  const gone = abandonedOf(hd);
  if (gone) {
    const when = gone.at ? new Date(gone.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) : '';
    box.append(el('h2', null, T('Piloter ' + refOf(hd), 'Control ' + refOf(hd))),
      el('div', 'banner', (gone.delivered ? T('✅ Demande livrée sans développement' + (when ? ' le ' + when : '') + ' — demande close, demandeur prévenu : « ', '✅ Request delivered without development' + (when ? ' on ' + when : '') + ' — request closed, requester told: "')
        : gone.noFix ? T('✔ Demande close sans correctif' + (when ? ' le ' + when : '') + ' — demandeur prévenu : « ', '✔ Request closed without a fix' + (when ? ' on ' + when : '') + ' — requester told: "')
        : T('🗑️ Sujet abandonné' + (when ? ' le ' + when : '') + ' — demande close, demandeur prévenu : « ', '🗑️ Subject dropped' + (when ? ' on ' + when : '') + ' — request closed, requester told: "')) + (gone.motive || '') + T(' »', '"')));
    return;
  }
  // Abandon refusé : dit à la place de « abandon enregistré », les gestes restent (la cause se lève souvent dans le ticket).
  const refused = abandonRefusedOf(it);
  if (refused) {
    // « abandon enregistré — joué en arrière-plan » est démenti par le refus : on ne le laisse pas dessous.
    if (orderUi.result && (orderUi.result.order === 'abandon' || orderUi.result.order === 'delivered') && orderUi.result.at <= refused.at + 60000) orderUi.result = null;
    box.append(el('div', 'banner refused', T('⚠ Clôture refusée à ' + hhmm(refused.at) + ' — ', '⚠ Closing refused at ' + hhmm(refused.at) + ' — ')
      + (refused.reason || T('motif inconnu', 'unknown reason')).replace(/^REFUSED:\s*/, '')
      + T('. Rien n’a été écrit dans le ticket : lève la cause dans le ticket, puis redonne l’ordre.', '. Nothing was written to the ticket: clear the cause in the ticket, then give the order again.')));
  }
  // Cartes de questions (jeton rangé) : elles portent AUSSI la décision ✅ — l'ancien formulaire ne sert plus que sans elles.
  const cards = cardsFor(hd), theirs = othersFor(hd), open3 = othersOpen(theirs, Date.now());
  const dec = ticketCardsOn() || view.held ? null : decisionOf(hd);
  // Une décision en attente remplace le go nu : « Lancer » de la carte part avec ses choix et laisse la trace.
  // Réponse à une carte que le lanceur n'a pas encore lue : un go donné maintenant partirait sans elle.
  const answerPending = (decidedTodo(it.picked && byKey(it.key) || it) || {}).state === 'pending';
  const list = view.orders.filter(o => !((dec || answerPending || cards.some(c => c.kind === 'validation') || goHeldFor(goHeld, hd, headDirOf(it))) && o === 'go'));
  // Geste manuel qui revient à quelqu'un d'autre : une session prépare le message à cette personne (manualHandoffPrompt).
  if (view.conclusion === 'manual' && view.abandon && !it.carried) list.push('delegate');
  // Le geste est un RÉGLAGE que le diagnostic propose : une session l'applique tel que proposé (configApplyPrompt). En
  // tête : c'est ce que la demande attend. Sujet déjà repris dans une session : le geste s'y joue, on ne le relance pas.
  const applies = view.conclusion === 'manual' && (view.fixKinds || []).includes('config') && view.abandon && !it.carried;
  if (applies) list.unshift('apply');
  // Cadrage ouvert depuis la demande, pas encore mené en session : le geste attendu est d'ouvrir sa session.
  if (view.scoping && !it.carried && list.includes('go')) list.unshift('scope');
  // Rien n'est en route (l'abandon est offert) : la demande peut aussi avoir été satisfaite par un geste fait à la
  // main, sans code — réglage, donnée corrigée. « Abandonner » la clôt avec l'issue contraire ; « livré sans code »
  // la clôt pour ce qu'elle est. Avant, un dev abandonné puis réglé à la main n'avait aucune clôture juste.
  // Rien en route non plus : un nouveau diagnostic peut être demandé, avec une consigne — aussi quand aucun n'a abouti.
  if (view.rediag) list.push('rediag');
  if (view.abandon) list.push('delivered', 'abandon');
  const noToken = !!(runData && runData.cardsToken === 'absent' && (r.files || []).some(f => f.name === 'questions.json'));
  if (!list.length && !dec && !cards.length && !theirs.length && !noToken) return;
  // Livraison refusée pour une raison qui peut ne plus tenir : l'état ACTUEL de la PR est relu une fois (diff de
  // livraison, lecture seule) ; redevenue fusionnable, « Relancer la livraison » passe en tête.
  const kindNow = wait && wait.refusalKind;
  if (list.includes('retry') && kindNow && !redeliverable(kindNow)) probeRefusal(it);
  const lifted = list.includes('retry') && refusalLifted(orderUi.probe, kindNow);
  // Panne de la machine lue dans le journal du contrôle (disque plein…) : la PR n'est pas en cause, relancer passe en tête.
  const machine = list.includes('retry') && kindNow && (refusalHelp(wait && wait.refusal) || {}).lead === 'retry';
  if (lifted || machine) list.splice(0, 0, ...list.splice(list.indexOf('retry'), 1));
  box.append(el('h2', null, T('Piloter ' + refOf(hd), 'Control ' + refOf(hd))));
  // Sujet repris dans une session : la suite s'y joue. On le dit avant les ordres, qui restent ceux du lanceur.
  if (it.carried) {
    const n = it.carried.starting ? el('div', 'meta', T('⏳ La session de cadrage vient d’être lancée : elle s’ouvre dans son onglet, et c’est elle qui mènera le cadrage. Les ordres ci-dessous restent ceux du lanceur.', '⏳ The scoping session was just launched: it is opening in its tab, and it will run the scoping. The orders below remain the launcher’s.') + ' ')
      : el('div', 'meta', T('↪ Le sujet est repris dans une session ouverte : la suite s’y joue, et c’est elle qui se signale quand elle t’attend. Les ordres ci-dessous restent ceux du lanceur' + (view.abandon && view.conclusion === 'manual' ? ' — « Geste fait — clore la demande » clôt la demande une fois le geste fait (ton mot prévient le demandeur).' : view.abandon ? ' — « Clore — livré sans code » clôt la demande une fois le geste fait (ton mot prévient le demandeur).' : '.'),
      '↪ The subject is taken over in an open session: what follows happens there, and the session flags itself when it waits for you. The orders below remain the launcher’s' + (view.abandon && view.conclusion === 'manual' ? ' — "Action done — close the request" closes the request once the action is done (your note tells the requester).' : view.abandon ? ' — "Close — delivered without code" closes the request once the action is done (your note tells the requester).' : '.')) + ' ');
    const b = el('button', 'quick', T('Voir la session', 'View the session')); b.onclick = () => select(it.carried.sid, true); b.dataset.opens = it.carried.sid; n.append(b);
    box.append(n);
  }
  for (const c of cards) renderCard(box, it, c);
  // Questions posées à quelqu'un d'autre : dites AVANT les gestes, puis montrées — le feu vert reste offert, plus en silence.
  if (open3) box.append(el('div', 'banner refused', open3.head + T('. Sa réponse relance le lanceur ; le feu vert reste possible, il partirait sans elle.', '. Their answer starts the launcher again; the go-ahead stays possible, it would start without it.')));
  for (const c of theirs) { if (cardUi.override === hd + ':' + String(c.id) && c.answerable !== false) renderCard(box, it, c, true); else renderOtherCard(box, it, c); }
  if (noToken) box.append(el('div', 'meta', T('Ce run a posé des questions : pour y répondre ici, range le jeton des cartes sur ce poste. En attendant, elles se traitent dans le ticket.', 'This run asked questions: to answer them here, store the cards token on this machine. Meanwhile, they are handled in the ticket.')));
  if (dec) renderDecision(box, it, dec);
  if (lifted) box.append(el('div', 'meta', '✅ ' + diffHeadline(orderUi.probe, kindNow)));
  const row = el('div', 'actions omain');   // omain : la rangée que lit le raccourci de l'en-tête (orderBtns)
  // Geste à faire à la main : une fois fait, la clôture est l'ordre « livré sans code », dit pour ce qu'il est
  // (« Geste fait — clore la demande »). Elle passait par l'ordre « abandon », faute d'autre clôture au lanceur.
  const byHand = view.conclusion === 'manual';
  // Le geste que la demande attend (son « à toi ») ressort : après un refus, c'est le premier proposé.
  const req = it.picked && byKey(it.key) || it, want = req.todo;
  // Réponse restée sans suite : le geste qu'elle attendait ressort, et son texte s'y propose (mot au demandeur, consigne).
  const dt = decidedTodo(req), dd = dt && dt.state === 'unapplied' ? decidedState(req).all[0] : null;
  const fill = dd ? { abandon: dt.effect === 'close' ? decidedText(dt.line) : '', go: dt.effect === 'go' ? decidedText(dt.line) : '' } : {};
  const lead = dd && dt.effect === 'close' ? (list.includes('close') ? 'close' : 'abandon') : dd && dt.effect === 'go' ? 'go' : dd && dt.effect === 'ask' ? null
    : !want ? null : { pr:'merge', go:'go', close:'close', manual:applies ? 'apply' : 'delivered', scope:'scope' }[want.kind] || (want.kind === 'refused' ? list[0] : null);
  const devFailed = stage === 'dev-failed';
  for (const o of list) {
    if (o === 'verdict') {
      row.append(el('span', 'meta vlabel', T('Verdict du diagnostic :', 'Diagnosis verdict:')));   // .vlabel, .vd : sur leur propre ligne en écran étroit
      for (const v of ['ok', 'partiel', 'faux']) { const b = el('button', 'vd' + (orderUi.open === 'verdict:' + v ? ' primary' : ''), T(v, { ok:'ok', partiel:'partial', faux:'wrong' }[v])); b.disabled = orderUi.busy; b.onclick = () => { orderUi.open = orderUi.open === 'verdict:' + v ? null : 'verdict:' + v; renderOrders(it); }; row.append(b); }
      continue;
    }
    // Le diagnostic ne conclut pas à un correctif de code : le feu vert reste possible (il peut se tromper), dit comme tel.
    // Après un dev en échec, le feu vert est une RELANCE : le dire, au lieu d'un « Feu vert » qui ne promet rien.
    const plain = o === 'go' && devFailed ? T('↻ Relancer le correctif (go)', '↻ Restart the fix (go)')
      : o === 'go' && (view.conclusion === 'none' || view.conclusion === 'manual' || view.scoping) ? T('▶ Lancer quand même un correctif', '▶ Start a fix anyway')
      : o === 'resolved' ? resolvedLabel(it.wait && it.wait.refusalKind) : o === 'delivered' && byHand ? DONE_BY_HAND : ORDER_FR[o];
    // Même panne que d'autres demandes : le feu vert les clôt — dit sur le bouton, avant le clic.
    const label = (o === 'go' ? sameGoLabel(plain, sameCascade(view.same).closes) : plain) + (o === 'go' && open3 ? T(' — sans attendre ' + (open3.n > 1 ? 'les ' + open3.n + ' réponses' : 'la réponse'), ' — without waiting for the ' + (open3.n > 1 ? open3.n + ' answers' : 'answer')) : '');
    const b = el('button', orderUi.open === o || (o === 'resolved' && orderUi.open === 'adopt') ? 'primary' : o === lead ? 'lead' : null, label); b.disabled = orderUi.busy;
    if (ORDER_HELP[o]) b.title = ORDER_HELP[o];
    b.onclick = () => o === 'scope' ? openNew(null, { ...scopingTakeover(hd, view.scoping, r.title, r.dir), launched: (sid, until) => { scopeHeld.set(String(view.scoping), { sid, until }); renderList(); } }, null, launcherHost(data))
      : o === 'session' && devFailed ? openNew(null, takeoverForm({ title: 'Reprendre le dev de ' + refOf(hd),
        prompt: devResumePrompt(hd, r.dir, (wait && wait.detail) || r.detail), tags: [{ axis: 'fonction', v: 'dev-en-echec' }] }, hd), null, launcherHost(data))
      : o === 'session' && stage === 'dev-abandoned' ? openNew(null, takeoverForm({ title: 'Suite du dev abandonné de ' + refOf(hd),
        prompt: devAbandonedPrompt(hd, r.dir, r.detail || r.stageDetail, dd ? decidedWhen(dd.at) + ' — ' + decidedSummary(dd) : ''), tags: [{ axis: 'fonction', v: 'dev-abandonne' }] }, hd), null, launcherHost(data))
      : o === 'delegate' ? openNew(null, takeoverForm({ title: 'Confier le geste de ' + refOf(hd),
        prompt: manualHandoffPrompt(hd, r.dir, dd ? decidedWhen(dd.at) + ' — ' + decidedSummary(dd) : ''), tags: [{ axis: 'fonction', v: 'geste-confie' }] }, hd), null, launcherHost(data))
      : o === 'apply' ? openNew(null, takeoverForm({ title: 'Appliquer le réglage proposé pour ' + refOf(hd),
        prompt: configApplyPrompt(hd, r.dir, dd ? decidedWhen(dd.at) + ' — ' + decidedSummary(dd) : ''), tags: [{ axis: 'fonction', v: 'reglage-applique' }],
        note: T('Premier message d’une session neuve, qui applique la mise à jour de configuration proposée par le diagnostic de ' + refOf(hd) + ' : choisis le dossier du dépôt concerné, puis « Lancer ». Ton clic sur « Lancer » est le go pour ce changement, et lui seul ; la session s’arrête si l’état actuel ou l’essai à blanc ne correspond pas à la proposition. Une fois l’effet du réglage constaté, elle clôt la demande.',
          'First message of a fresh session, which applies the configuration update proposed by the diagnosis of ' + refOf(hd) + ': choose the folder of the repository concerned, then "Launch". Your click on "Launch" is the go-ahead for this change, and this change only; the session stops if the current state or the dry run does not match the proposal. Once it has seen the setting take effect, it closes the request.') }, hd), null, launcherHost(data))
      : o === 'session' ? openNew(null, takeoverForm({ title: 'Reprendre la livraison de ' + refOf(hd) + (pr ? ' (PR #' + pr + ')' : ''),
        prompt: resumePrompt(hd, pr || '?', it.wait && it.wait.refusalKind, it.wait && it.wait.detail), tags: [{ axis: 'fonction', v: 'livraison-refusee' }] }, hd), null, launcherHost(data))
      : (o === 'adopt' || o === 'resolved') ? toggleAdopt(it)
      : o === 'close' ? (orderUi.open = orderUi.open === o ? null : o, orderUi.text = orderUi.open && !orderUi.text.trim() ? CLOSE_WORD : orderUi.text, renderOrders(it))
      : (o === 'go' || o === 'rediag' || o === 'merge' || o === 'retry' || o === 'abandon' || o === 'delivered') ? (orderUi.open = orderUi.open === o ? null : o, orderUi.text = orderUi.open && fill[o] && !orderUi.text.trim() ? fill[o] : orderUi.text, renderOrders(it)) : sendOrder(it, { order: o });
    row.append(b);
  }
  box.append(row);
  const open = orderUi.open;
  if (open === 'go' || (open && open.startsWith('verdict:'))) {
    const f = el('div', 'orderform');
    // Feu vert : la consigne tirée du diagnostic (✨) remplit le champ dès qu'elle arrive, s'il est encore vide. Pas
    // quand le diagnostic ne conclut à aucun correctif de code : il n'y a pas de correctif à reprendre.
    if (open === 'go' && view.conclusion !== 'none' && view.conclusion !== 'manual') {
      startAi('go', it, hd);
      prefillAi('go');
      const ai = aiChip('go', it);
      if (ai) { const chips = el('div', 'actions'); chips.append(el('span', 'meta', T('Consigne :', 'Instruction:')), ai); f.append(chips); }
    }
    if (open === 'go' && open3) f.append(el('div', 'banner refused', open3.go));
    if (open === 'go') {
      const cas = sameCascade(view.same);
      if (cas.closes.length) f.append(el('div', 'banner refused', T('🔗 Ce feu vert clôt aussi ' + cas.closes.map(refOf).join(', ') + ' (même panne) : le lanceur les clôt et prévient leur demandeur que le correctif est suivi sur ' + refOf(hd) + '.',
        '🔗 This go-ahead also closes ' + cas.closes.map(refOf).join(', ') + ' (same failure): the launcher closes them and tells their requester that the fix is followed on ' + refOf(hd) + '.')
        ));
      // Un correctif est peut-être déjà en route pour cette panne : le dire avant d'en lancer un second.
      if (cas.kept.length) f.append(el('div', 'banner refused', T('⚠ Un travail est déjà engagé pour la même panne sur ' + cas.kept.map(refOf).join(', ') + ' (run, dev ou PR) : ce feu vert lancerait un second correctif, et ne clôt pas cette demande-là.',
        '⚠ Work is already under way for the same failure on ' + cas.kept.map(refOf).join(', ') + ' (run, development or PR): this go-ahead would start a second fix, and does not close that request.')));
    }
    const ta = el('textarea'); ta.value = orderUi.text; ta.maxLength = 2000; ta.rows = 3;
    ta.placeholder = open === 'go' ? T('Consigne pour la session de développement (facultatif) — ex. « charge les agents à part, comme dans AppointmentEndpointSetup »', 'Instruction for the development session (optional) — e.g. "load the agents separately, as in AppointmentEndpointSetup"') : T('Commentaire (facultatif)', 'Comment (optional)');
    ta.oninput = () => { orderUi.text = ta.value; };
    const v = open.startsWith('verdict:') ? open.slice(8) : null;
    const go = el('button', 'primary', v ? T('Noter « ' + v + ' »', 'Record "' + { ok:'ok', partiel:'partial', faux:'wrong' }[v] + '"') : T('Envoyer le feu vert', 'Send the go-ahead')); go.disabled = orderUi.busy;
    go.onclick = () => sendOrder(it, v ? { order: 'verdict', value: v, text: orderUi.text } : { order: 'go', text: orderUi.text });
    if (!v && view.standing && !standingOf(hd)) {
      const lab = el('label', 'armbox'), cb = el('input'); cb.type = 'checkbox'; cb.checked = !!orderUi.arm; cb.onchange = () => { orderUi.arm = cb.checked; };
      lab.append(cb, T(' puis livrer seule dès que la PR est relue ✅ (et recettée ✅) — sans autre clic, pour cette demande seulement', ' then ship unattended once the PR is reviewed ✅ (and tested ✅) — with no further click, for this request only'));
      f.append(lab);
    }
    const cancel = el('button', null, T('Annuler', 'Cancel')); cancel.onclick = () => { orderUi.open = null; renderOrders(it); };
    const a = el('div', 'actions'); a.append(go, cancel);
    f.append(ta, a, el('div', 'hint', v ? T('Ordre « verdict ' + hd + ' ' + v + ' » — noté à la prochaine passe.', 'Order "verdict ' + hd + ' ' + v + '" — recorded on the next pass.') : T('Ordre « go ' + hd + ' » — correctif en file, toujours en PR à relire (jamais de merge automatique).', 'Order "go ' + hd + '" — fix queued, always as a PR to review (never an automatic merge).')));
    box.append(f);
  } else if (open === 'rediag') {
    // Nouveau diagnostic : la consigne est facultative, elle dit à la session ce qu'il faut regarder cette fois.
    const f = el('div', 'orderform');
    f.append(el('div', null, T('🩺 Nouveau diagnostic de ' + refOf(hd) + ' : le lanceur relit toute la demande et y pose une nouvelle note. Aucun correctif ne part.',
      '🩺 New diagnosis of ' + refOf(hd) + ': the launcher reads the whole request again and posts a new note on it. No fix starts.')));
    const ta = el('textarea'); ta.value = orderUi.text; ta.maxLength = 2000; ta.rows = 3;
    ta.placeholder = T('Consigne pour la session de diagnostic (facultatif) — ex. « regarde plutôt du côté de l’envoi du lien par mail »', 'Instruction for the diagnosis session (optional) — e.g. "look rather at how the link is sent by email"');
    ta.oninput = () => { orderUi.text = ta.value; };
    const ok = el('button', 'primary', T('Demander le diagnostic', 'Ask for the diagnosis')); ok.disabled = orderUi.busy;
    ok.onclick = () => sendOrder(it, { order: 'rediag', text: orderUi.text });
    const cancel = el('button', null, T('Annuler', 'Cancel')); cancel.onclick = () => { orderUi.open = null; renderOrders(it); };
    const a = el('div', 'actions'); a.append(ok, cancel);
    f.append(ta, a, el('div', 'hint', T('Ordre « rediag ' + hd + ' » — le diagnostic part à la prochaine passe du lanceur.', 'Order "rediag ' + hd + '" — the diagnosis starts on the launcher’s next pass.')));
    box.append(f);
  } else if (open === 'abandon') {
    // Le mot est obligatoire : il prévient le demandeur (mention dans la note) et sert de motif à l'abandon.
    const f = el('div', 'orderform confirm');
    f.append(el('div', null, T('🗑️ Abandonner ' + refOf(hd) + ' : le sujet n’a plus d’intérêt. Le demandeur est prévenu par ton mot, les questions encore ouvertes sont fermées et la demande est close « Abandonné ».',
      '🗑️ Drop ' + refOf(hd) + ': the subject is no longer worth pursuing. The requester is told with your note, the questions still open are closed and the request is closed as "Dropped".')));
    // Motifs tout faits (modules.launcher.abandonReasons) : un clic remplit le mot, qui reste modifiable avant l'envoi.
    // En tête, le motif tiré du diagnostic par un petit modèle (aiChip), demandé à l'ouverture du formulaire.
    const reasons = (runData && Array.isArray(runData.abandonReasons)) ? runData.abandonReasons : [];
    startAi('word', it, hd);
    prefillAi('word');   // motif déjà là (gardé du serveur) : le mot part pré-rempli dès l'ouverture
    const ai = aiChip('word', it);
    // Réponse restée sans suite : ce qui a été décidé s'offre comme mot, ligne par ligne (la carte ne dit pas toujours laquelle clôt).
    if (dd) {
      const mine = el('div', 'actions');
      mine.append(el('span', 'meta', T('Ta réponse :', 'Your answer:')));
      for (const l of dd.lines) {
        const t = decidedText(l), c = el('button', 'quick' + (orderUi.text === t ? ' primary' : ''), t.length > 60 ? t.slice(0, 57) + '…' : t); c.title = l.header + ' → ' + t; c.disabled = orderUi.busy;
        c.onclick = () => { orderUi.text = t; renderOrders(it); };
        mine.append(c);
      }
      f.append(mine);
    }
    if (reasons.length || ai) {
      const chips = el('div', 'actions');
      chips.append(el('span', 'meta', T('Motif :', 'Reason:')));
      chips.append(ai || el('span', null));
      for (const r of reasons) {
        const c = el('button', 'quick' + (orderUi.text === r ? ' primary' : ''), r.length > 60 ? r.slice(0, 57) + '…' : r); c.title = r; c.disabled = orderUi.busy;
        c.onclick = () => { orderUi.text = r; renderOrders(it); };
        chips.append(c);
      }
      f.append(chips);
    }
    const ta = el('textarea'); ta.value = orderUi.text; ta.maxLength = 2000; ta.rows = 3;
    ta.placeholder = T('Mot pour le demandeur (obligatoire) — ex. « Le réglage a été corrigé à la main entre-temps, il n’y a plus rien à faire. »', 'Note to the requester (required) — e.g. "The setting was fixed by hand in the meantime, nothing is left to do."');
    const ok = el('button', 'primary', T('Abandonner et prévenir le demandeur', 'Drop and tell the requester')); ok.disabled = orderUi.busy || !orderUi.text.trim();
    ta.oninput = () => { orderUi.text = ta.value; ok.disabled = orderUi.busy || !ta.value.trim(); };
    ok.onclick = () => sendOrder(it, { order: 'abandon', text: orderUi.text });
    const cancel = el('button', null, T('Annuler', 'Cancel')); cancel.onclick = () => { orderUi.open = null; renderOrders(it); };
    const a = el('div', 'actions'); a.append(ok, cancel);
    f.append(ta, a, el('div', 'hint', T('Ordre « abandon ' + hd + ' » — le mot part tel quel : le lanceur le pose en note sur la demande et mentionne le demandeur.', 'Order "abandon ' + hd + '" — the note is sent as is: the launcher posts it on the request and mentions the requester.')));
    box.append(f);
  } else if (open === 'delivered') {
    // Demande satisfaite sans code (réglage ou geste fait à la main) : même relève qu'un abandon — mot au demandeur,
    // questions fermées — mais l'issue est « Livré ». L'annonce de la livraison est un choix : cochée, le mot devient public.
    const f = el('div', 'orderform confirm');
    f.append(el('div', null, T('✔ Clore ' + refOf(hd) + ' : ce qui était demandé est en place, sans développement. Le demandeur est prévenu par ton mot, les questions encore ouvertes sont fermées et la demande est close (issue « Livré », note de résolution = ton mot).',
      '✔ Close ' + refOf(hd) + ': what was asked is in place, without development. The requester is told with your note, the questions still open are closed and the request is closed (outcome "Delivered", resolution note = your note).')));
    const ta = el('textarea'); ta.value = orderUi.text; ta.maxLength = 2000; ta.rows = 3;
    ta.placeholder = T('Mot pour le demandeur (obligatoire) — ce qui a été fait, en une ou deux phrases.', 'Note to the requester (required) — what was done, in a sentence or two.');
    const ok = el('button', 'primary', T('Clore « Livré » et prévenir le demandeur', 'Close as "Delivered" and tell the requester')); ok.disabled = orderUi.busy || !orderUi.text.trim();
    ta.oninput = () => { orderUi.text = ta.value; ok.disabled = orderUi.busy || !ta.value.trim(); };
    const box2 = el('input'); box2.type = 'checkbox'; box2.checked = !!orderUi.announce; box2.disabled = orderUi.busy;
    box2.onchange = () => { orderUi.announce = box2.checked; };
    const lab = el('label', 'meta'); lab.append(box2, T(' Annoncer aussi la livraison aux équipes (ton mot devient alors public)', ' Also announce the delivery to the teams (your note then becomes public)'));
    ok.onclick = () => sendOrder(it, { order: 'delivered', text: orderUi.text, announce: !!orderUi.announce });
    const cancel = el('button', null, T('Annuler', 'Cancel')); cancel.onclick = () => { orderUi.open = null; renderOrders(it); };
    const a = el('div', 'actions'); a.append(ok, cancel);
    f.append(ta, lab, a, el('div', 'hint', T('Ordre « abandon ' + hd + ' --delivered » — le mot part tel quel : le lanceur le pose en note sur la demande et mentionne le demandeur. Il refuse si un correctif est en route ou déjà livré.', 'Order "abandon ' + hd + ' --delivered" — the note is sent as is: the launcher posts it on the request and mentions the requester. It refuses if a fix is under way or already shipped.')));
    box.append(f);
  } else if (open === 'close') {
    // Diagnostic sans rien à corriger : même clôture qu'un abandon (issue « Abandonné », demandeur prévenu), dite
    // autrement. Le mot est prérempli et se corrige : c'est lui que le demandeur lit, et le motif de la clôture.
    const f = el('div', 'orderform confirm');
    f.append(el('div', null, T('✔ Clore ' + refOf(hd) + ' : le diagnostic conclut qu’il n’y a rien à corriger. Le demandeur est prévenu par ton mot, les questions encore ouvertes sont fermées et la demande est close (issue « Abandonné », motif = ton mot).',
      '✔ Close ' + refOf(hd) + ': the diagnosis concludes there is nothing to fix. The requester is told with your note, the questions still open are closed and the request is closed (outcome "Dropped", reason = your note).')));
    // Comme pour l'abandon : le mot tiré du diagnostic (✨) remplace le mot type dès qu'il arrive, si tu n'y as pas
    // touché ; le mot type reste à un clic.
    startAi('word', it, hd);
    prefillAi('word');
    const ai = aiChip('word', it), chips = el('div', 'actions');
    chips.append(el('span', 'meta', T('Motif :', 'Reason:')), ai || el('span', null));
    const std = el('button', 'quick' + (orderUi.text === CLOSE_WORD ? ' primary' : ''), T('Mot type', 'Standard note')); std.title = CLOSE_WORD; std.disabled = orderUi.busy;
    std.onclick = () => { orderUi.text = CLOSE_WORD; renderOrders(it); };
    chips.append(std); f.append(chips);
    const ta = el('textarea'); ta.value = orderUi.text; ta.maxLength = 2000; ta.rows = 3;
    ta.placeholder = T('Mot pour le demandeur (obligatoire)', 'Note to the requester (required)');
    const ok = el('button', 'primary', T('Clore et prévenir le demandeur', 'Close and tell the requester')); ok.disabled = orderUi.busy || !orderUi.text.trim();
    ta.oninput = () => { orderUi.text = ta.value; ok.disabled = orderUi.busy || !ta.value.trim(); };
    ok.onclick = () => sendOrder(it, { order: 'close', text: orderUi.text });
    const cancel = el('button', null, T('Annuler', 'Cancel')); cancel.onclick = () => { orderUi.open = null; renderOrders(it); };
    const a = el('div', 'actions'); a.append(ok, cancel);
    f.append(ta, a, el('div', 'hint', T('Ordre « abandon ' + hd + ' --no-fix » — le mot part tel quel : le lanceur le pose en note sur la demande et mentionne le demandeur. Il refuse si la dernière note ne conclut pas « rien à corriger ».', 'Order "abandon ' + hd + ' --no-fix" — the note is sent as is: the launcher posts it on the request and mentions the requester. It refuses if the last note does not conclude "nothing to fix".')));
    box.append(f);
  } else if (open === 'adopt') {
    box.append(adoptForm(it, hd, pr));
  } else if (open === 'merge' || open === 'retry') {
    const f = el('div', 'orderform confirm');
    // Refus de nature inconnue : rien ne dit que la PR est hors de cause — la relance peut échouer à l'identique.
    if (open === 'retry') f.append(el('div', 'meta', (it.wait && it.wait.refusalKind === 'technical'
      ? T('La livraison précédente a échoué pour une raison technique, sans rapport avec la PR : ', 'The previous delivery failed for a technical reason, unrelated to the PR: ')
      : T('La livraison précédente a été refusée, sans que le lanceur dise si la PR est en cause — si elle l’est, la relance échouera pareil : ', 'The previous delivery was refused, and the launcher does not say whether the PR is at fault — if it is, the retry will fail the same way: ')) + ((it.wait && it.wait.detail) || '') ));
    f.append(el('div', null, T('🚀 Livrer ' + (pr ? 'la PR #' + pr : 'la PR du lanceur') + ' de ' + refOf(hd) + ' : rebase sur master, contrôles rejoués (20 à 40 min), puis squash-merge — elle part en PRODUCTION.', '🚀 Ship ' + (pr ? 'PR #' + pr : 'the launcher PR') + ' of ' + refOf(hd) + ': rebase on master, checks replayed (20 to 40 min), then squash-merge — it goes to PRODUCTION.')));
    const link = prLink(it); if (link) { const m = el('div', 'meta'); m.append(T('Relire avant : ', 'Review first: '), link); f.append(m); }
    const ok = el('button', 'primary', T('Confirmer la livraison', 'Confirm the delivery')); ok.disabled = orderUi.busy; ok.onclick = () => sendOrder(it, { order: 'merge', confirm: true });
    const cancel = el('button', null, T('Annuler', 'Cancel')); cancel.onclick = () => { orderUi.open = null; renderOrders(it); };
    const a = el('div', 'actions'); a.append(ok, cancel); f.append(a);
    box.append(f);
  }
  if (orderUi.busy) markSending(box, orderUi.label);
  else if (orderUi.result) box.append(el('pre', 'orderres ' + (orderUi.result.ok ? 'ok' : 'ko'), orderUi.result.text));
}
// Le bouton cliqué, retrouvé après reconstruction du bloc par son libellé : il tourne pendant l'envoi.
function markSending(box, label) {
  if (!label) return;
  for (const b of box.querySelectorAll('button')) if (b.textContent.trim() === label) { b.classList.add('sending'); b.setAttribute('aria-busy', 'true'); }
}
// Libellé du bouton qui vient d'être cliqué dans le bloc « Piloter » (pour le dire et le faire tourner), sinon null.
function clickedLabel() {
  const a = document.activeElement, box = $('orders');
  return a && a.tagName === 'BUTTON' && box && box.contains(a) ? a.textContent.trim() || null : null;
}
// Ce que la tête du bloc « Piloter » dit d'un ordre en route. PURE (testée : server/test/page-order-pending.test.ts).
// sending = libellé du geste en cours d'envoi ('' si inconnu), null s'il n'y en a pas ; watch = { at, until, timedOut }
// de l'ordre accepté que la page surveille pour cette demande, null sinon. { look, text } ou null.
function orderPending(sending, watch, now) {
  if (sending != null) return { look: 'sending', text: sending ? T('Envoi de « ' + sending + ' » au lanceur…', 'Sending "' + sending + '" to the launcher…') : T('Envoi de l’ordre au lanceur…', 'Sending the order to the launcher…') };
  if (!watch) return null;
  if (watch.timedOut) return { look: 'late', text: T('⏳ Ordre transmis à ' + hhmm(watch.at) + ', pas encore pris par le lanceur : il le prend à sa prochaine passe, la page suivra d’elle-même.', '⏳ Order sent at ' + hhmm(watch.at) + ', not yet taken by the launcher: it takes it on its next pass, the page will follow by itself.') };
  const s = Math.max(0, Math.round((now - watch.at) / 1000));
  return { look: 'waiting', text: T('Ordre transmis à ' + hhmm(watch.at) + ' — en attente du lanceur (' + s + ' s)…', 'Order sent at ' + hhmm(watch.at) + ' — waiting for the launcher (' + s + ' s)…') };
}
function pendingLine(p, tile) {
  const d = el('div', 'orderpend ' + p.look); if (!tile) d.id = 'orderpend';   // l'identifiant est celui du bloc « Piloter » (showPending)
  if (p.look !== 'late') d.append(el('span', 'spin'));
  d.append(el('span', 'pt', p.text)); d.setAttribute('role', 'status');
  return d;
}
// « J'ai relu, livrer » : le diff est relu à chaque ouverture (jamais un cache) — le sha envoyé est celui affiché.
// Relecture de l'état actuel de la PR d'une livraison refusée (une fois par demande affichée) : `orderUi.probe`.
async function probeRefusal(it) {
  if (orderUi.probe !== undefined && orderUi.probe !== null) return;
  const key = it.key; orderUi.probe = { loading: true };
  let d;
  try { const r = await fetch(launcherApi('/api/launcher/delivery-diff?hd=') + encodeURIComponent(String(it.run.hd))); d = await r.json().catch(() => ({ error: 'unreadable' })); }
  catch { d = { error: 'unreachable' }; }
  if (orderUi.key !== key) return;
  orderUi.probe = d;
  if (refusalLifted(d, it.wait && it.wait.refusalKind)) renderOrders(it);
}
async function toggleAdopt(it) {
  if (orderUi.open === 'adopt') { orderUi.open = null; renderOrders(it); return; }
  const key = it.key; orderUi.open = 'adopt'; orderUi.diff = { loading: true }; renderOrders(it);
  let d;
  try { const r = await fetch(launcherApi('/api/launcher/delivery-diff?hd=') + encodeURIComponent(String(it.run.hd))); d = await r.json().catch(() => ({ error: T('réponse illisible (' + r.status + ')', 'unreadable answer (' + r.status + ')') })); }
  catch { d = { error: T('lanceur injoignable', 'launcher unreachable') }; }
  if (orderUi.key !== key || orderUi.open !== 'adopt') return;
  orderUi.diff = d; renderOrders(it);
}
function adoptForm(it, hd, pr) {
  const f = el('div', 'orderform confirm adopt'), d = orderUi.diff || {}, kind = it.wait && it.wait.refusalKind;
  if (d.loading) { f.append(loader(T('Lecture du diff auprès du lanceur…', 'Reading the diff from the launcher…'))); return f; }
  f.append(el('div', null, diffHeadline(d, kind)));
  if (!d.error && d.changed) {
    const ul = el('ul', 'commits');
    for (const c of d.commits || []) {
      const li = el('li'); li.append(el('code', null, String(c.sha || '').slice(0, 10)), ' ' + (c.title || ''), el('span', 'meta', '  ' + [c.author, c.date ? new Date(c.date).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) : null].filter(Boolean).join(' · ')));
      ul.append(li);
    }
    f.append(ul);
    for (const x of d.files || []) {
      const det = el('details', 'difffile'), sum = el('summary');
      sum.append(el('code', null, x.path || '?'), el('span', 'meta', '  ' + (x.status || '') + '  +' + (x.additions ?? 0) + ' −' + (x.deletions ?? 0)));
      det.append(sum);
      const pre = el('pre', 'diff');
      for (const line of String(x.patch || '').split('\n')) pre.append(el('span', line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'hunk' : null, line + '\n'));
      if (x.patchTruncated || !x.patch) pre.append(el('span', 'hunk', x.patch ? T('… (tronqué — voir la PR)', '… (truncated — see the PR)') : T('(pas de diff texte : binaire, renommage ou trop gros)', '(no text diff: binary, rename or too large)')));
      det.append(pre); f.append(det);
    }
    if (d.truncated) f.append(el('div', 'meta', T('⚠️ Diff tronqué : la suite est sur la PR.', '⚠️ Diff truncated: the rest is on the PR.')));
  }
  const link = prLink(it); if (link) { const m = el('div', 'meta'); m.append(T('Sur GitHub : ', 'On GitHub: '), link); f.append(m); }
  const a = el('div', 'actions');
  if (!d.error && d.changed && !d.merged && d.state !== 'closed' && /^[0-9a-f]{40}$/.test(d.prHead || '')) {
    const ok = el('button', 'primary', T('✅ J’ai relu, livrer', '✅ Reviewed, ship')); ok.disabled = orderUi.busy;
    ok.onclick = () => sendOrder(it, { order: 'merge', confirm: true, adoptHead: d.prHead });
    a.append(ok);
  } else if (!d.error && !d.changed && !d.merged && d.state !== 'closed' && redeliverable(kind)) {
    const ok = el('button', 'primary', T('🚀 Livrer', '🚀 Ship')); ok.disabled = orderUi.busy; ok.onclick = () => sendOrder(it, { order: 'merge', confirm: true }); a.append(ok);
  }
  const again = el('button', null, T('↻ Relire le diff', '↻ Review the diff again')); again.onclick = () => { orderUi.open = null; toggleAdopt(it); };
  const cancel = el('button', null, T('Annuler', 'Cancel')); cancel.onclick = () => { orderUi.open = null; renderOrders(it); };
  a.append(again, cancel); f.append(a);
  f.append(el('div', 'hint', T('Ordre « merge ' + hd + ' --adopt-head ' + (d.prHead ? String(d.prHead).slice(0, 10) + '…' : '<sha>') + ' »'
    + ' — seul ce commit est adopté : si la PR bouge encore, nouveau refus avec le nouveau diff. Rebase, contrôles rejoués (20 à 40 min), puis squash-merge en PRODUCTION.', 'Order "merge ' + hd + ' --adopt-head ' + (d.prHead ? String(d.prHead).slice(0, 10) + '…' : '<sha>') + '"' + ' — only this commit is adopted: if the PR moves again, a new refusal with the new diff. Rebase, checks replayed (20 to 40 min), then squash-merge to PRODUCTION.')));
  return f;
}
// Texte tiré du diagnostic (server/src/abandon-suggest.ts), un par sorte : `word`, le mot au demandeur d'un abandon ou
// d'une clôture ; `go`, la consigne du feu vert pour la session de développement. Demandé une fois par demande à
// l'ouverture du formulaire, puis toutes les 3 s tant que le modèle tourne (2 min au plus). La puce se repeint seule,
// sans redessiner le formulaire : le texte en cours de frappe garde le focus.
const AI_FORMS = { word: ['abandon', 'close'], go: ['go'] };
const AI_ID = { word: 'abandon-ai', go: 'go-ai' };
const ais = { word: aiFresh('word', null, null, false), go: aiFresh('go', null, null, false) };
function aiFresh(kind, hd, it, filled) { return { kind, forms: AI_FORMS[kind], hd, it, state: hd ? 'pending' : null, text: '', since: Date.now(), filled }; }
// Le texte ✨ pré-remplit le champ dès qu'il arrive, formulaire de sa sorte ouvert (ai.forms), une fois par demande, et
// seulement si le champ est encore vide — ou, pour la clôture, encore le mot type (closeWord) laissé tel quel : ce que
// tu as tapé ou choisi n'est jamais écrasé, et un champ vidé exprès ne se remplit plus.
// Rend null (pas encore : texte absent ou formulaire fermé), '' (décidé, rien à remplir) ou le texte à poser.
function aiPrefill(ai, ui, closeWord = '') {
  if (ai.filled || ai.state !== 'ready' || !ai.text || !(ai.forms || ['abandon', 'close']).includes(ui.open)) return null;
  return !ui.text.trim() || (ui.open === 'close' && closeWord && ui.text === closeWord) ? ai.text : '';
}
/** Applique aiPrefill ; vrai si le champ vient d'être pré-rempli. */
function prefillAi(kind) {
  const ai = ais[kind], t = aiPrefill(ai, orderUi, CLOSE_WORD);
  if (t === null) return false;
  ai.filled = true;
  if (!t) return false;
  orderUi.text = t; return true;
}
function startAi(kind, it, hd) {
  const ai = ais[kind]; ai.it = it;
  if (ai.hd === hd && !(ai.state === 'failed' && Date.now() - ai.since > 120000)) return;
  ais[kind] = aiFresh(kind, hd, it, ai.hd === hd && ai.filled);
  pollAi(kind, hd);
}
async function pollAi(kind, hd) {
  let j = null; try { j = await postJson(launcherApi('/api/launcher/abandon-reason'), { hd, kind }); } catch {}
  const ai = ais[kind]; if (ai.hd !== hd) return;
  const st = j && ['off', 'none', 'pending', 'ready', 'failed'].includes(j.state) ? j.state : 'failed';
  ai.state = st === 'pending' && Date.now() - ai.since > 120000 ? 'failed' : st;
  ai.text = (j && typeof j.text === 'string' && j.text) || '';
  // Pré-rempli dans le champ en place (le focus reste où il est) ; son « input » réactive le bouton d'envoi.
  const id = AI_ID[kind], filled = prefillAi(kind), ta = filled && $(id) ? $(id).closest('.orderform')?.querySelector('textarea') : null;
  if (ta) { ta.value = orderUi.text; ta.dispatchEvent(new Event('input')); }
  else if (filled && ai.it) renderOrders(ai.it);
  const old = $(id), chip = aiChip(kind, ai.it);
  // Rien à proposer et aucun motif tout fait : la ligne « Motif : » (ou « Consigne : ») part avec la puce.
  if (old && !chip && old.parentElement && old.parentElement.children.length <= 2) old.parentElement.remove();
  else if (old) old.replaceWith(chip || el('span', null));
  if (ai.state === 'pending') setTimeout(() => { if (ais[kind].hd === hd && ai.forms.includes(orderUi.open)) pollAi(kind, hd); else if (ais[kind].hd === hd) ais[kind].hd = null; }, 3000);
}
/** Puce du texte calculé : « en cours », prêt, ou rien (pas de compte rendu, modèle éteint ou en échec). */
function aiChip(kind, it) {
  const ai = ais[kind], s = ai.state, t = ai.text, go = kind === 'go';
  if (s === 'pending') {
    // Le petit modèle calcule (quelques secondes) : la puce tourne comme un ordre en route (button.sending).
    const c = el('button', 'quick sending', go ? T('consigne tirée du diagnostic…', 'instruction from the diagnosis…') : T('motif tiré du diagnostic…', 'reason from the diagnosis…'));
    c.id = AI_ID[kind]; c.disabled = true; c.setAttribute('aria-busy', 'true');
    c.title = T('Un petit modèle rédige ce texte à partir du dernier compte rendu de la demande…', 'A small model is writing this text from the request’s last report…');
    return c;
  }
  if (s !== 'ready' || !t) return null;
  const c = el('button', 'quick' + (orderUi.text === t ? ' primary' : ''), '✨ ' + (t.length > 60 ? t.slice(0, 57) + '…' : t)); c.id = AI_ID[kind];
  c.title = (go ? T('Proposée par un petit modèle à partir du dernier compte rendu de la demande — relis-la avant d’envoyer :\n', 'Suggested by a small model from the request’s last report — read it before sending:\n')
    : T('Proposé par un petit modèle à partir du dernier compte rendu de la demande — relis-le avant d’envoyer :\n', 'Suggested by a small model from the request’s last report — read it before sending:\n')) + t;
  c.disabled = orderUi.busy; c.onclick = () => { orderUi.text = t; renderOrders(it); };
  return c;
}
async function sendOrder(it, o) {
  if (!canWrite || orderUi.busy) return;
  const key = it.key, pre = waitSig(String(it.run.hd)), armed = o.order === 'go' && !!orderUi.arm; orderUi.label = clickedLabel() || ''; orderUi.busy = true; orderUi.result = null; renderOrders(it);
  runsTell({ hd: String(it.run.hd), sending: orderUi.label });   // les tuiles des autres fenêtres le disent aussi
  let res;
  try {
    const r = await fetch(launcherApi('/api/launcher/order'), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ hd: String(it.run.hd), ...o }) });
    const j = await r.json().catch(() => ({}));
    res = !r.ok || j.error ? { ok: false, text: '⛔ ' + (j.error || T('ordre refusé (' + r.status + ')', 'order refused (' + r.status + ')')) } : { ok: true, text: '✅ ' + (j.message || T('ordre transmis', 'order sent')) };
  } catch { res = { ok: false, text: T('⛔ lanceur injoignable', '⛔ launcher unreachable') }; }
  if (!res.ok) runsTell({ hd: String(it.run.hd) });   // refusé : l'envoi annoncé aux autres fenêtres est clos
  // Feu vert accepté : le lanceur n'écrit le run `go` et la nouvelle étape que quelques secondes après avoir répondu.
  // D'ici là la vue relue redisait « Feu vert attendu » et reproposait le geste : retenu comme pour une carte (goHeldFor).
  if (res.ok && o.order === 'go') goHeld.set(String(it.run.hd), headDirOf(byKey(key) || it));
  // Une AUTRE demande a été ouverte pendant l'envoi : son bloc n'est pas touché, mais l'ordre a bien eu lieu — le
  // résultat est dit, le feu vert retenu, les autres fenêtres prévenues, la consigne cochée posée. Avant, rien de
  // cela : « Feu vert » était reproposé sur la demande, et un refus ne se voyait jamais.
  if (orderUi.key !== key) {
    const hd = String(it.run.hd);
    say(refOf(hd) + T(' : ', ': ') + res.text.split(String.fromCharCode(10))[0]);
    if (res.ok) runsTell({ hd, held: goHeld.get(hd) || null, watch: true, at: Date.now(), pre });
    if (res.ok && armed) { try { await fetch(launcherApi('/api/launcher/standing'), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ hd, on: true }) }); } catch {} }
    loadRuns();
    return;
  }
  const arm = res.ok && armed;
  orderUi.busy = false; orderUi.result = { ...res, order: o.order, at: Date.now() }; if (res.ok) { orderUi.open = null; orderUi.text = ''; orderUi.arm = false; }
  // Accepté : la tête du bloc dit qu'on attend le lanceur, jusqu'à ce que la demande bouge par rapport à AVANT l'ordre.
  const sentAt = Date.now(); if (res.ok) orderWatched = { hd: String(it.run.hd), at: sentAt, pre, timedOut: false };
  if (arm) await sendStanding(it, true);
  say(res.text.split('\n')[0]);
  renderOrders(it);
  // L'ordre accepté est DÉPOSÉ : le lanceur le prend à sa passe suivante, une à deux minutes plus tard (une livraison
  // déposée se lit déjà « livraison demandée », le serveur voit le fichier d'ordre). Relue tout de suite, puis de près
  // jusqu'à ce que la demande bouge — sinon le changement n'arrivait qu'avec la relecture des 30 s.
  if (res.ok) { runsTell({ hd: String(it.run.hd), held: goHeld.get(String(it.run.hd)) || null, watch: true, at: sentAt, pre }); loadRuns().then(() => watchOrder(String(it.run.hd))); }
  else setTimeout(loadRuns, 3000);
}
// Après un ordre accepté : la demande relue toutes les 5 s, trois minutes au plus, jusqu'à ce que son attente change
// (étape, date, ordre pris par le lanceur) par rapport à celle lue juste après l'ordre.
// orderWatched : l'ordre accepté DANS CETTE FENÊTRE ({ hd, at, pre = waitSig avant l'ordre, timedOut }), dit en tête du bloc.
let orderWatch = null, orderWatched = null, orderTick = null;
// La demande a bougé depuis AVANT l'ordre (ordre vu déposé, pris, abandon fait…) : plus rien à attendre ici.
function orderWatchOf(hd) {
  if (!orderWatched || orderWatched.hd !== String(hd)) return null;
  if (waitSig(String(hd)) !== orderWatched.pre) { orderWatched = null; return null; }
  return orderWatched;
}
// Un abandon ne change pas l'attente (souvent aucune) : son issue, faite ou refusée, compte aussi.
const waitSig = hd => { const w = ((runData && runData.waiting) || []).find(x => String(x.hd) === hd), of = l => ((runData && runData[l]) || []).find(x => String(x.hd) === hd);
  return [w ? [w.stage, w.since, !!w.dropped].join('|') : '', (of('abandoned') || {}).at, (of('abandonRefused') || {}).at].join('#'); };
function watchOrder(hd) {
  if (orderWatch) clearInterval(orderWatch);
  const sig = waitSig(hd), until = Date.now() + 180000; let reading = false;
  // Ligne d'attente : comptée chaque seconde, en place (une saisie en cours n'est pas dérangée) ; elle s'efface dès que la
  // demande a bougé (orderWatchOf), le bloc relu disant alors la suite.
  if (orderTick) clearInterval(orderTick);
  const tick = orderTick = setInterval(() => { const w = orderWatchOf(hd); showPending(hd); if (!w || w.timedOut) clearInterval(tick); }, 1000);
  orderWatch = setInterval(async () => {
    if (reading) return;
    reading = true; try { await loadRuns(); } finally { reading = false; }
    showPending(hd);
    if (Date.now() > until || waitSig(hd) !== sig) {
      clearInterval(orderWatch); orderWatch = null; clearInterval(tick);
      const w = orderWatchOf(hd); if (w) { w.timedOut = true; showPending(hd); }
    }
  }, 5000);
}
// Met à jour la ligne d'attente en place, sans toucher au reste du bloc « Piloter ».
function showPending(hd) {
  tilePending(hd);
  const box = $('orders'); if (!box || !orderUi.key || orderUi.busy || cardUi.busy) return;
  const cur = $('orderpend'), item = byKey(orderUi.key);
  if (!item || String(item.run.hd) !== String(hd)) return;
  const p = orderPending(null, orderWatchOf(hd), Date.now());
  if (!p) { if (cur) cur.remove(); return; }
  const line = pendingLine(p);
  if (cur) cur.replaceWith(line); else box.prepend(line);
}
