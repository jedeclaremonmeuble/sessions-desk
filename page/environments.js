// ENVIRONMENTS — la partie de la page propre au module « environments » : l'écran 🧪 des emplacements (pris ou libres),
// sa case dans la ligne de signaux et le bouton « Libérer ». Chargé après le cœur (app.js) et avant le démarrage
// (start.js), dans la même portée ; le serveur ne l'envoie que si le module est allumé — sinon la même adresse sert
// environments-off.js, qui définit à vide ce que le reste de la page en appelle (server/src/page-modules.ts,
// server/test/page-syntax.test.ts). Le bloc « environnement de la branche » de la fiche d'une session reste dans le
// cœur (envBlock) : il ne lit que l'état.

// ── Environnements (module « environments », 🧪, ?view=envs) : tout vient de l'état (data.environments, serveur :
// environments.ts) — le relevé de la commande du poste, le nombre d'emplacements qu'elle dit, l'occupation des 7
// derniers jours, les libérations demandées. Rien n'est lu à part.
let envsMode = false;
const envsOff = () => !(data && data.modules && data.modules.environments);
function openEnvs() { if (envsOff()) return; deployMode = false; htMode = false; wtMode = false; histMode = false; memMode = false; hostsMode = false; cfgMode = false; pointsMode = false; reviewMode = false; findMode = false; newMode = false; bcMode = false; boardMode = false; mosaicMode = false; launchMode = false; chatsMode = false; notionMode = false; selected = null; sessionStorage.removeItem('cc.sel'); envsMode = true; setPane(true);
  renderList(); renderDetail(true); }
function closeEnvs() { envsMode = false; setPane(false); renderDetail(true); }
// envSlots est PURE (testée par server/test/environments-screen.test.ts) : (état du module, sessions, maintenant) →
// ce que l'écran montre. `rows` : un par emplacement de 1 à `total` quand le relevé dit combien il y en a (les libres
// compris : `env` nul), puis les environnements hors de cette plage ou sans emplacement ; sans total, un par
// environnement, par emplacement croissant. Chaque ligne prise porte ses sessions OUVERTES de ce poste (branche de
// l'environnement, ou déclaration), l'état de la pull request de sa branche (`pr` : celle d'une session de ce poste sur
// la branche, sinon celle que dit le relevé), et
// `hints` — ce qui laisse penser qu'il peut être libéré : 'expired' (échéance passée), 'merged' ou 'closed' (PR de la
// branche mergée ou fermée), 'idle' (aucune session ouverte dessus). `level` : 'full' (tous pris), 'last' (un seul
// libre), 'ok', ou '' sans total. `used` : avec un total, les emplacements pris (jamais plus que le total) et
// `extra` les environnements qui n'en tiennent aucun ; sans total, le nombre d'environnements.
function envSlots(ev, sessions, now) {
  const list = ev && Array.isArray(ev.list) ? ev.list : [], uses = ev && Array.isArray(ev.uses) ? ev.uses : [];
  const total = ev && Number.isInteger(ev.slots) && ev.slots > 0 ? ev.slots : null, all = sessions || [];
  const local = all.filter(s => s && !s.machine);
  const onBranch = (s, e) => !!e.branch && !!s.git && s.git.branch === e.branch;
  const declares = (s, e) => uses.some(u => u.session === s.sessionId && (u.environment ? u.environment === e.name : !!u.slot && u.slot === e.slot));
  const row = e => {
    const mine = local.filter(s => onBranch(s, e) || declares(s, e));
    const open = mine.filter(s => s.kind === 'open').map(s => ({ key: s.key || s.sessionId || '', id: s.sessionId || '', title: s.title || s.name || '' }));
    const prs = local.filter(s => onBranch(s, e) && s.prInfo && s.prInfo.state), pick = st => prs.find(s => s.prInfo.state === st);
    const withPr = pick('OPEN') || pick('MERGED') || pick('CLOSED') || null;
    const pr = withPr ? { state: withPr.prInfo.state, n: withPr.pr || null, url: withPr.prUrl || '' } : e.pr ? { state: e.pr.state, n: e.pr.number || null, url: e.pr.url || '', at: e.pr.at || null } : null;
    const hints = [];
    if (e.expiresAt && e.expiresAt <= now) hints.push('expired');
    if (pr && pr.state === 'MERGED') hints.push('merged'); else if (pr && pr.state === 'CLOSED') hints.push('closed');
    if (!open.length) hints.push('idle');
    return { slot: e.slot || '', env: e, sessions: open, pr, hints };
  };
  const num = s => (/^\d+$/.test(s) ? Number(s) : null), rows = []; let used = list.length;
  if (total) {
    const bySlot = new Map();
    for (const e of list) { const n = num(e.slot || ''); if (n && n <= total && !bySlot.has(n)) bySlot.set(n, e); }
    for (let n = 1; n <= total; n++) rows.push(bySlot.has(n) ? row(bySlot.get(n)) : { slot: String(n), env: null, sessions: [], pr: null, hints: [] });
    for (const e of list) if (![...bySlot.values()].includes(e)) rows.push(row(e));
    used = bySlot.size;
  } else {
    for (const e of [...list].sort((a, b) => (num(a.slot || '') ?? 1e9) - (num(b.slot || '') ?? 1e9) || a.name.localeCompare(b.name))) rows.push(row(e));
  }
  const free = total ? total - used : null;
  return { total, used, free, extra: list.length - used, level: !total ? '' : free === 0 ? 'full' : free === 1 ? 'last' : 'ok', rows,
    soon: list.filter(e => e.expiresAt && e.expiresAt > now && e.expiresAt - now < 24 * 3600e3).length,
    freeable: rows.filter(r => r.env && (r.hints.includes('expired') || r.hints.includes('merged') || r.hints.includes('closed'))).length };
}
// envSignal est PURE (même test) : la case « environnements » de la ligne de signaux — { big, level, stale, tip }, ou
// null tant qu'aucun relevé n'est revenu. Rouge quand tous les emplacements sont pris, orange quand il n'en reste qu'un.
function envSignal(ev, now) {
  if (!ev || ev.at == null) return null;
  const v = envSlots(ev, [], now), stale = !!ev.error || now - ev.at > 30 * 60000;
  const tip = [v.total ? T(v.used + ' emplacement(s) pris sur ' + v.total, v.used + ' of ' + v.total + ' slot(s) taken') : T(v.used + ' environnement(s) de test montés', v.used + ' test environment(s) set up')];
  if (v.extra) tip.push(T(v.extra + ' environnement(s) hors emplacement', v.extra + ' environment(s) outside the slots'));
  if (v.level === 'full') tip.push(T('Tous les emplacements sont pris : aucun autre environnement ne peut être monté', 'Every slot is taken: no other environment can be set up'));
  if (v.soon) tip.push(T(v.soon + ' expire(nt) dans moins de 24 h', v.soon + ' expire(s) in less than 24 h'));
  if (ev.error) tip.push(T('Dernier relevé en échec : ce qui est affiché date du dernier relevé réussi', 'Last reading failed: what is shown dates from the last successful reading'));
  return { big: v.total ? v.used + '/' + v.total : String(v.used), level: v.level === 'full' ? 'waiting' : v.level === 'last' ? 'ask' : 'idle', stale, tip: tip.join('\n') };
}
// envWeekText est PURE (même test) : l'occupation des 7 derniers jours en une phrase — temps passé plein et pic ;
// '' sans trace. La trace peut être plus courte que 7 jours : la phrase dit alors sur combien de temps elle porte.
function envWeekText(week, total, now) {
  if (!week) return '';
  const span = Math.max(0, now - week.since), days = span >= 6.5 * 86400e3;
  const over = days ? T('sur 7 jours', 'over 7 days') : T('depuis ' + ago(span), 'for the last ' + ago(span));
  const full = !total ? '' : week.fullMs > 0 ? T('plein pendant ' + ago(week.fullMs), 'full for ' + ago(week.fullMs)) + (span > 0 ? ' (' + Math.round(100 * week.fullMs / span) + ' %)' : '') : T('jamais plein', 'never full');
  return [full, T('pic à ' + week.peak, 'peak at ' + week.peak) + (total ? '/' + total : ''), over].filter(Boolean).join(' · ');
}
async function releaseEnv(r) {
  const e = r.env, why = [];
  if (r.sessions.length) why.push(T('⚠ ' + r.sessions.length + ' session(s) ouverte(s) dessus : ', '⚠ ' + r.sessions.length + ' open session(s) on it: ') + r.sessions.map(s => '« ' + s.title + ' »').join(', '));
  if (r.pr && r.pr.state === 'OPEN') why.push(T('⚠ La pull request de sa branche est encore ouverte.', '⚠ The pull request of its branch is still open.'));
  if (e.expiresAt && e.expiresAt > data.now) why.push(T('Il expirerait de lui-même dans ' + ago(e.expiresAt - data.now) + '.', 'It would expire by itself in ' + ago(e.expiresAt - data.now) + '.'));
  why.push(T('La commande de libération du poste (modules.environments.release) est lancée : l’environnement est démonté, ce qu’il contient est perdu.', 'The release command of this machine (modules.environments.release) is run: the environment is taken down, what it holds is lost.'));
  if (!await ask(T('Libérer l’environnement ' + e.name + (e.slot ? ' (emplacement ' + e.slot + ')' : '') + ' ?', 'Release environment ' + e.name + (e.slot ? ' (slot ' + e.slot + ')' : '') + '?') + '\n\n' + (e.branch ? T('Branche ', 'Branch ') + e.branch + '\n\n' : '') + why.join('\n\n'), T('Libérer', 'Release'), true)) return;
  try { const x = await post('/api/environments/release?name=' + encodeURIComponent(e.name)); say(x.error || T('libération de ' + e.name + ' demandée', 'release of ' + e.name + ' requested')); } catch { say(T('serveur injoignable', 'server unreachable')); }
  tick();
}
async function refreshEnvs() {
  try { const x = await post('/api/environments/refresh'); say(x.error || T('relevé des environnements demandé', 'reading of the environments requested')); } catch { say(T('serveur injoignable', 'server unreachable')); }
}
// Redessiné quand l'état change (les durées : à la minute).
function renderEnvs(force) {
  const main = $('main'), ev = data && data.environments, now = data ? data.now : Date.now();
  // Les sessions telles que la page les tient (allItems) : c'est elle qui dit lesquelles sont ouvertes et leur donne leur clé.
  const items = allItems();
  const sig = JSON.stringify([ev, Math.floor(now / 60000), canWrite, items.map(s => [s.sessionId, s.kind, s.git && s.git.branch, s.prInfo && s.prInfo.state, s.title])]);
  if (!force && detailKey === '__envs__' && main.dataset.envsig === sig) return;
  detailKey = '__envs__'; main.dataset.envsig = sig;
  const keepScroll = main.scrollTop; main.replaceChildren();
  const head = el('div', 'dtitle', T('Environnements de test', 'Test environments'));
  if (canWrite) { const b = el('button', 'envread', '↻ ' + T('Relire', 'Read again')); b.type = 'button'; b.title = T('Relance la commande de lecture du poste sans attendre la prochaine passe', 'Runs the reading command of this machine again without waiting for the next pass'); b.onclick = () => void refreshEnvs(); head.append(' ', b); }
  main.append(head);
  if (!ev || ev.at == null) { main.append(ev && ev.error ? el('div', 'empty', T('La commande du module « environments » a échoué, et aucun relevé n’a encore réussi (modules.environments.command).', 'The command of the "environments" module failed, and no reading has succeeded yet (modules.environments.command).')) : loader(T('premier relevé en cours…', 'first reading in progress…'), true)); return; }
  const v = envSlots(ev, items, now);
  if (v.level === 'full') main.append(el('div', 'envfull', '⚠ ' + T('Les ' + v.total + ' emplacements sont pris : aucun autre environnement ne peut être monté tant que l’un d’eux n’est pas libéré.', 'All ' + v.total + ' slots are taken: no other environment can be set up until one of them is released.')
    + (v.freeable ? ' ' + T(v.freeable + ' semble(nt) libérable(s) (échéance passée, ou pull request mergée ou fermée).', v.freeable + ' look(s) releasable (expired, or pull request merged or closed).') : '')));
  const tiles = el('div', 'tiles'), tile = (level, big, text, tip) => { const t = el('div', 'tile ' + level); t.append(el('b', null, big), el('span', null, text)); if (tip) t.title = tip; tiles.append(t); };
  tile(v.level === 'full' ? 'waiting' : v.level === 'last' ? 'ask' : 'busy', v.total ? v.used + '/' + v.total : v.used, v.total ? T('emplacements pris', 'slots taken') : T('environnement(s) monté(s)', 'environment(s) set up'));
  if (v.total) tile(v.free ? 'done' : 'idle', v.free, T('libre(s)', 'free'));
  if (v.extra) tile('ask', v.extra, T('hors emplacement', 'outside the slots'), T('Environnements sans emplacement, hors de la plage, ou sur un emplacement qu’un autre tient déjà : ils ne comptent pas parmi les emplacements pris', 'Environments with no slot, outside the range, or on a slot another one already holds: they do not count among the taken slots'));
  if (v.freeable) tile('ask', v.freeable, T('libérable(s) ?', 'releasable?'), T('Échéance passée, ou pull request de la branche mergée ou fermée', 'Expired, or pull request of the branch merged or closed'));
  if (v.soon) tile('ask', v.soon, T('expire(nt) sous 24 h', 'expire(s) within 24 h'));
  const wk = envWeekText(ev.week, v.total, now); if (wk) tile(ev.week.fullMs > 0 ? 'ask' : 'idle', '7 j', wk, T('Occupation relevée par ce serveur à chaque passe (14 jours gardés)', 'Occupancy recorded by this server at each pass (14 days kept)'));
  main.append(tiles);
  const foot = [T('relevé il y a ', 'read ') + ago(now - ev.at) + T('', ' ago'), ev.error ? T('dernier relevé en échec', 'last reading failed') : '', v.total ? '' : T('le relevé ne dit pas combien d’emplacements existent (clé « slots » de la sortie) : pas d’emplacements libres ni d’alerte « plein »', 'the reading does not say how many slots exist ("slots" key of the output): no free slots, no "full" alert'),
    ev.canRelease ? '' : T('aucune commande de libération déclarée (modules.environments.release) : pas de bouton « Libérer »', 'no release command declared (modules.environments.release): no "Release" button')].filter(Boolean).join(' · ');
  main.append(el('div', 'meta' + (ev.error ? ' warn' : ''), foot));
  const box = el('div', 'notifs envs');
  for (const r of v.rows) {
    const e = r.env, d = el('div', 'notif ' + (!e ? 'idle' : r.hints.includes('expired') ? 'waiting' : r.hints.includes('merged') || r.hints.includes('closed') ? 'ask' : 'busy')); d.style.cursor = 'default';
    const nt = el('span', 'nt'), nx = el('span', 'nx');
    d.append(el('span', 'dot'), el('span', 'when', r.slot ? T('n° ', 'no. ') + r.slot : '—'), nt, nx);
    if (!e) { nt.append(T('libre', 'free')); box.append(d); continue; }
    nt.append(e.name); if (e.branch) nt.append(el('span', 'tx', ' · ' + e.branch));
    const x = envExpiry(e, now); if (x) { const t = el('span', 'tag ' + x.level, x.text); t.title = new Date(e.expiresAt).toLocaleString(LOCALE); nt.append(' ', t); }
    if (r.pr) { const t = el(r.pr.url ? 'a' : 'span', 'tag ' + (r.pr.state === 'OPEN' ? 'ok' : 'pending'), 'PR' + (r.pr.n ? ' #' + r.pr.n : '') + ' ' + (r.pr.state === 'OPEN' ? T('ouverte', 'open') : r.pr.state === 'MERGED' ? T('mergée', 'merged') : T('fermée', 'closed'))); if (r.pr.url) { t.href = r.pr.url; t.target = '_blank'; t.rel = 'noopener'; } if (r.pr.at && r.pr.state !== 'OPEN') t.title = (r.pr.state === 'MERGED' ? T('mergée le ', 'merged on ') : T('fermée le ', 'closed on ')) + new Date(r.pr.at).toLocaleString(LOCALE); nt.append(' ', t); }
    if (r.hints.includes('idle')) { const t = el('span', 'tag', T('aucune session ouverte', 'no open session')); t.title = T('Aucune session ouverte de ce poste ne travaille sur sa branche ni ne le déclare', 'No open session of this machine works on its branch or declares it'); nt.append(' ', t); }
    const rel = ev.releases && ev.releases[e.name];
    if (rel) { const t = el('span', 'tag ' + (rel.state === 'failed' ? 'ko' : 'pending'), rel.state === 'running' ? T('libération en cours…', 'releasing…') : rel.state === 'done' ? T('libération demandée il y a ', 'release requested ') + ago(now - rel.at) + T('', ' ago') : T('libération en échec', 'release failed')); if (rel.error) t.title = rel.error; nt.append(' ', t); }
    const sub = [e.owner ? T('monté par ', 'set up by ') + e.owner : '', e.updatedAt ? T('déployé il y a ', 'deployed ') + ago(now - e.updatedAt) + T('', ' ago') : e.createdAt ? T('créé il y a ', 'created ') + ago(now - e.createdAt) + T('', ' ago') : ''].filter(Boolean).join(' · ');
    if (sub) nx.append(sub);
    for (const s of r.sessions) { const a = el('a', null, T('→ session « ', '→ session "') + s.title + T(' »', '"')); a.href = routeUrl({ sel: s.key }); a.onclick = c => { c.preventDefault(); select(s.key, true); }; a.dataset.opens = s.key; nx.append(' · ', a); }
    for (const l of e.links || []) { const a = el('a', null, (l.label || l.url.replace(/^https?:\/\//i, '')) + ' ↗'); a.href = l.url; a.target = '_blank'; a.rel = 'noopener'; a.title = l.url; nx.append(' · ', a); }
    for (const i of e.info || []) nx.append(' · ' + i.label + T(' : ', ': ') + i.value);
    if (ev.canRelease && canWrite && !REMOTE && !(rel && rel.state === 'running')) {
      const b = el('button', 'envrel', T('Libérer', 'Release')); b.type = 'button';
      b.title = T('Démonte cet environnement par la commande de libération du poste, après confirmation', 'Takes this environment down with the release command of this machine, after confirmation');
      b.onclick = () => void releaseEnv(r); d.append(b);
    }
    box.append(d);
  }
  if (!v.rows.length) box.append(el('div', 'meta', T('aucun environnement monté', 'no environment set up')));
  main.append(box); main.scrollTop = keepScroll;
}
