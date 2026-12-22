// DEPLOYMENTS — la partie de la page propre au module « deployments » : l'écran 🚀, l'étiquette de déploiement d'une session et le bloc « Déploiement » de sa fiche. Chargé après le cœur (app.js)
// et avant le démarrage (start.js), dans la même portée ; le serveur ne l'envoie que si le module est allumé — sinon la
// même adresse sert deployments-off.js, qui définit à vide ce que le reste de la page en appelle (server/src/page-modules.ts,
// server/test/page-syntax.test.ts).

// ── Déploiements (module « deployments », 🚀, ?view=deploys) : ce que la production porte, ce qui attend d'y partir,
// ce qui vient d'y arriver — lu dans /api/deployments toutes les 30 s, page visible. Le relevé vient d'un collecteur
// du poste (server/src/deployments.ts) ; l'historique des arrivées est tenu par le serveur.
let deployMode = false, deployData = null, deployAsked = false;
const deploysOff = () => !(data && data.modules && data.modules.deployments);
async function loadDeploys() {
  if (deploysOff()) { deployData = null; return; }
  if (document.visibilityState === 'hidden' && deployData) return;
  deployAsked = true;
  try { const r = await fetch('/api/deployments', { cache:'no-store' }); deployData = r.ok ? await r.json() : null; if (deployMode) renderDeploys(); else if (data) { renderList(); renderDetail(); } } catch {}
}
function openDeploys() { if (deploysOff()) return; envsMode = false; htMode = false; wtMode = false; histMode = false; memMode = false; hostsMode = false; cfgMode = false; pointsMode = false; reviewMode = false; findMode = false; newMode = false; bcMode = false; boardMode = false; mosaicMode = false; launchMode = false; chatsMode = false; notionMode = false; selected = null; sessionStorage.removeItem('cc.sel'); deployMode = true; setPane(true);
  renderList(); renderDetail(true); loadDeploys(); }
function closeDeploys() { deployMode = false; setPane(false); renderDetail(true); }
// deployOf est PURE (testée par server/test/deployments-page.test.ts) : où en est la PR MERGÉE d'une session —
// 'pending' (un composant ne la porte pas encore), 'rolling' (bascule en cours), 'live' (en production, depuis `at`).
// null : PR pas mergée, d'un autre dépôt, ou inconnue du relevé (plus ancienne que l'historique, ou pas encore vue).
function deployOf(it, D, prBase) {
  if (!D || !D.present || !D.listed || !it || !it.pr || !it.prUrl || !it.prInfo || it.prInfo.state !== 'MERGED') return null;
  const base = D.repo ? D.repo + '/pull/' : prBase || '';
  if (!base || it.prUrl !== base + it.pr) return null;
  const of = l => (l || []).find(c => c.pr === it.pr);
  let c = of(D.pending); if (c) return { state: 'pending', since: c.at ?? null, components: c.components || [] };
  c = of(D.rolling); if (c) return { state: 'rolling' };
  c = of(D.recent); return c ? { state: 'live', at: c.deployedAt } : null;
}
// deployRows est PURE (même test) : les commits d'une liste du relevé → lignes de l'écran, avec l'adresse de la PR
// et la session ouverte qui la porte (`sid`), s'il y en a une.
function deployRows(list, D, sessions, prBase) {
  const base = D.repo ? D.repo + '/pull/' : prBase || '';
  return (list || []).map(c => {
    const url = c.pr && base ? base + c.pr : null, s = url ? (sessions || []).find(x => x.prUrl === url) : null;
    return { sha: c.sha, title: c.title || '', pr: c.pr || null, url, at: c.deployedAt ?? c.at ?? null, components: c.components || [], sid: s ? s.sessionId : null, session: s ? (s.title || s.name || '') : '' };
  });
}
function deployTag(it) {
  const d = deployOf(it, deployData, ui().prUrl); if (!d) return null;
  const now = Date.now() - skew;
  const t = el('span', 'tag dep-' + d.state, d.state === 'pending' ? T('pas encore en prod', 'not in production yet') : d.state === 'rolling' ? T('déploiement en cours', 'rolling out') : T('en prod', 'in production'));
  t.title = d.state === 'pending' ? T('Mergée, en attente de déploiement', 'Merged, awaiting deployment') + (d.since ? T(' depuis ', ' for ') + ago(now - d.since) : '') + (d.components.length ? ' · ' + d.components.join(', ') : '')
    : d.state === 'rolling' ? T('Les composants basculent sur la version qui la porte', 'The components are switching to the version that carries it')
    : T('En production depuis ', 'In production for ') + ago(now - d.at);
  return t;
}
// deployPlan est PURE (même test) : où en est la PR d'une session sur le chemin de la production, pour le bloc
// « Déploiement » de sa fiche — 'open' (pas encore mergée), 'pending', 'rolling', 'live' (comme deployOf), 'unknown'
// (mergée mais absente du relevé : plus ancienne que l'historique, ou pas encore vue). `prod` : l'état du relevé.
// null : pas de PR, PR fermée sans merge, d'état inconnu ou d'un autre dépôt, relevé absent ou sans liste.
function deployPlan(it, D, prBase) {
  if (!D || !D.present || !D.listed || !it || !it.pr || !it.prUrl || !it.prInfo) return null;
  const base = D.repo ? D.repo + '/pull/' : prBase || '';
  if (!base || it.prUrl !== base + it.pr) return null;
  const prod = { label: D.label || '', at: D.at ?? null, error: D.error || null, waiting: (D.pending || []).length };
  if (it.prInfo.state === 'OPEN') return { pr: it.pr, state: 'open', prod };
  if (it.prInfo.state !== 'MERGED') return null;
  const of = l => (l || []).find(c => c.pr === it.pr);
  let c = of(D.pending); if (c) return { pr: it.pr, state: 'pending', since: c.at ?? null, components: c.components || [], prod };
  c = of(D.rolling); if (c) return { pr: it.pr, state: 'rolling', prod };
  c = of(D.recent); return c ? { pr: it.pr, state: 'live', at: c.deployedAt, prod } : { pr: it.pr, state: 'unknown', prod };
}
// Bloc « Déploiement » de la fiche d'une session : les deux étapes de sa PR (mergée, en production) et l'état du
// relevé. Redessiné seulement quand il change (les durées : à la minute).
function deployDraw(it) {
  const box = $('deploy'); if (!box) return;
  const p = deploysOff() ? null : deployPlan(it, deployData, ui().prUrl), col = box.tagName !== 'DETAILS', now = Date.now() - skew;
  const sig = JSON.stringify([it.key, p, p ? Math.floor(now / 60000) : 0]);
  if (box.dataset.sig === sig) return;
  const slot = col ? $('ctxa-deploy') : null, cnt = col ? $('ctxdn') : null;
  const short = !p ? '' : p.state === 'open' ? T('PR pas mergée', 'PR not merged') : p.state === 'pending' ? T('pas encore en prod', 'not in production yet') : p.state === 'rolling' ? T('déploiement en cours', 'rolling out') : p.state === 'live' ? T('en prod', 'in production') : T('inconnu du relevé', 'not in the reading');
  if (slot) slot.replaceChildren(); if (cnt) cnt.textContent = p ? ' · ' + short : '';
  box.dataset.sig = sig; box.hidden = !p; box.replaceChildren(); if (box.hidden) return;
  if (!col) {
    const sm = el('summary', 'vh', '🚀 ' + T('Déploiement', 'Deployment') + ' · ' + short);
    box.open = localStorage.getItem('cc.deploy') === '1';
    box.ontoggle = () => localStorage.setItem('cc.deploy', box.open ? '1' : '0');
    box.append(sm);
  }
  const step = (state, mark, text, sub, tip) => { const l = el('div', 'tw st ' + state), sx = el('span', 'sx', text); if (sub) sx.append(el('span', 'tx', ' · ' + sub)); if (tip) l.title = tip; l.append(el('span', 'sn', mark), sx); box.append(l); };
  const merged = p.state !== 'open';
  step(merged ? 'done' : 'cur', merged ? '✓' : '▶', 'PR #' + p.pr + (merged ? T(' mergée', ' merged') : T(' pas encore mergée', ' not merged yet')), '', '');
  if (p.state === 'open') step('todo', '·', T('En production', 'In production'), T('après le merge', 'after the merge'), '');
  else if (p.state === 'pending') step('cur', '▶', T('En attente de déploiement', 'Awaiting deployment'), [p.since ? T('depuis ', 'for ') + ago(now - p.since) : '', p.components.length ? T('attendue par ', 'awaited by ') + p.components.join(', ') : ''].filter(Boolean).join(' · '), T('Un composant au moins ne porte pas encore son commit', 'At least one component does not carry its commit yet'));
  else if (p.state === 'rolling') step('cur', '▶', T('Déploiement en cours', 'Rolling out'), '', T('Les composants basculent sur la version qui la porte', 'The components are switching to the version that carries it'));
  else if (p.state === 'live') step('done', '✓', T('En production', 'In production'), T('depuis ', 'for ') + ago(now - p.at), new Date(p.at).toLocaleString(LOCALE));
  else step('todo', '?', T('En production ?', 'In production?'), T('absente du relevé', 'not in the reading'), T('Mergée avant que ce serveur suive le relevé, il y a plus de 14 jours, ou pas encore vue par le collecteur', 'Merged before this server followed the reading, more than 14 days ago, or not seen by the collector yet'));
  const foot = [p.prod.label || T('production', 'production'), p.prod.error ? T('lecture en échec — dernier état connu', 'read failed — last known state') : p.prod.waiting ? p.prod.waiting + T(' commit(s) en attente', ' commit(s) pending') : T('à jour', 'up to date'), p.prod.at ? T('relevé il y a ', 'read ') + ago(now - p.prod.at) + T('', ' ago') : ''].filter(Boolean).join(' · ');
  const f = el('div', 'tx' + (p.prod.error ? ' warn' : ''), foot); if (p.prod.error) f.title = p.prod.error; box.append(f);
  if (slot) {
    const b = el('button', null, '🚀'); b.type = 'button';
    b.title = T('Ouvre l’écran Déploiements : composants, file d’attente, dernières arrivées', 'Opens the Deployments screen: components, waiting list, latest arrivals');
    b.onclick = () => openDeploys(); slot.append(b);
  }
}
function renderDeploys() {
  const main = $('main'), D = deployData; detailKey = '__deploys__';
  const keepScroll = main.scrollTop; main.replaceChildren();
  main.append(el('div', 'dtitle', T('Déploiements', 'Deployments') + (D && D.label ? ' — ' + D.label : '')));
  if (!D) { main.append(loader(null, true)); return; }
  if (!D.present) { main.append(el('div', 'empty', T('Relevé de déploiement absent ou illisible (modules.deployments.file).', 'Deployment reading missing or unreadable (modules.deployments.file).'))); return; }
  const vv = versionsView({ at: D.at, launcher: null, prod: { label: D.label, at: D.at, error: D.error, components: D.components } }, D.now).prod;
  const tiles = el('div', 'tiles');
  const tp = el('div', 'tile ' + vv.level); tp.append(el('b', null, vv.big), el('span', null, vv.sub)); tiles.append(tp);
  if (D.listed) {
    const n = D.pending.length, tw = el('div', 'tile ' + (n ? 'ask' : 'idle')); tw.append(el('b', null, n), el('span', null, T('commit(s) en attente de déploiement', 'commit(s) awaiting deployment'))); tiles.append(tw);
    if (D.rolling.length) { const tr = el('div', 'tile busy'); tr.append(el('b', null, D.rolling.length), el('span', null, T('en cours de bascule', 'rolling out'))); tiles.append(tr); }
    const day = D.recent.filter(c => D.now - c.deployedAt < 86400000).length, td = el('div', 'tile done'); td.append(el('b', null, day), el('span', null, T('arrivé(s) en prod depuis 24 h', 'reached production in the last 24 h'))); tiles.append(td);
  }
  if (D.main) { const tm = el('div', 'tile idle'); tm.append(el('b', null, D.main.sha), el('span', null, T('tête de la branche principale', 'head of the main branch') + (D.main.committedAt ? T(' · il y a ', ' · ') + ago(D.now - D.main.committedAt) + T('', ' ago') : ''))); tiles.append(tm); }
  main.append(tiles);
  const row = (level, when, title, sub) => { const d = el('div', 'notif ' + level); d.style.cursor = 'default'; const nt = el('span', 'nt'); nt.append(...[].concat(title)); const nx = el('span', 'nx'); nx.append(...[].concat(sub)); d.append(el('span', 'dot'), el('span', 'when', when), nt, nx); return d; };
  main.append(el('h2', null, T('Composants', 'Components')));
  const comps = el('div', 'notifs');
  if (D.error) comps.append(row('waiting', '', T('lecture en échec — dernier état connu', 'read failed — last known state'), D.error));
  for (const x of vv.lines) comps.append(row(x.level, x.sha, x.name, x.text + (x.age ? ' · ' + x.age : '')));
  if (!vv.lines.length && !D.error) comps.append(el('div', 'meta', T('aucun composant dans le relevé', 'no component in the reading')));
  main.append(comps);
  if (!D.listed) { main.append(el('div', 'meta', T('Le collecteur ne publie pas la liste des commits en attente (clé « pending » du relevé) : pas de file d’attente, d’historique ni de pastille sur les sessions.', 'The collector does not publish the list of pending commits ("pending" key of the reading): no waiting list, history or tag on sessions.'))); main.scrollTop = keepScroll; return; }
  const commitRow = (level, when, r, extra) => {
    const title = []; if (r.url) { const a = el('a', null, 'PR #' + r.pr); a.href = r.url; a.target = '_blank'; a.rel = 'noopener'; title.push(a, ' '); }
    title.push((r.url ? r.title.replace(/\s*\(#\d+\)$/, '') : r.title) || r.sha);   // le « (#123) » de fin de titre répète le lien
    const sub = [r.sha + (extra ? ' · ' + extra : '')];
    if (r.sid) { const b = el('a', null, T('→ session « ', '→ session "') + r.session + T(' »', '"')); b.href = routeUrl({ sel: r.sid }); b.onclick = e => { e.preventDefault(); select(r.sid, true); }; b.dataset.opens = r.sid; sub.push(' · ', b); }
    return row(level, when, title, sub);
  };
  const section = (title, list, level, when, extra, empty) => {
    main.append(el('h2', null, title + (list.length ? ' (' + list.length + ')' : '')));
    const box = el('div', 'notifs');
    for (const r of deployRows(list, D, data ? data.sessions : [], ui().prUrl)) box.append(commitRow(level, when(r), r, extra(r)));
    if (!list.length) box.append(el('div', 'meta', empty));
    main.append(box);
  };
  const since = r => r.at ? T('depuis ', 'for ') + ago(D.now - r.at) : '';
  section(T('En attente de déploiement', 'Awaiting deployment'), D.pending, 'ask', since, r => r.components.length ? T('attendu par ', 'awaited by ') + r.components.join(', ') : '', T('rien : la production porte toute la branche principale', 'nothing: production carries the whole main branch'));
  if (D.rolling.length) section(T('Bascule en cours', 'Rolling out'), D.rolling, 'busy', since, () => '', '');
  section(T('Derniers déploiements', 'Latest deployments'), D.recent, 'done', r => new Date(r.at).toLocaleString(LOCALE, { weekday:'short', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }), () => '', T('aucun vu depuis que ce serveur suit le relevé (14 jours gardés)', 'none seen since this server follows the reading (14 days kept)'));
  main.scrollTop = keepScroll;
}
