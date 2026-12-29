// AUTOMATIONS — la partie de la page propre au module « automations » : les passes des automates dans la liste, leur carte, leur détail et leurs ordres. Chargé après le cœur (app.js)
// et avant le démarrage (start.js), dans la même portée ; le serveur ne l'envoie que si le module est allumé — sinon la
// même adresse sert automations-off.js, qui définit à vide ce que le reste de la page en appelle (server/src/page-modules.ts,
// server/test/page-syntax.test.ts).

// ── Passes des AUTOMATES du poste (module « automations ») : scripts planifiés déclarés dans la configuration du
// poste. Un groupe par automate dans la liste (la passe en cours et la DERNIÈRE passe du jour qui a agi ou échoué), une carte
// par automate dans la vue d'ensemble, le détail d'une passe (résumé, fichiers, conversation). Source :
// /api/automations?since=<minuit>, relu toutes les 30 s page visible et juste après un « Lancer maintenant ».
// Les passes sans effet (quiet) n'ont pas de ligne : l'en-tête du groupe les compte et redit la dernière.
// Les passes plus anciennes (8 jours, silencieuses comprises) se lisent dans l'HISTORIQUE du détail d'une passe
// (/api/automations/history, demandé à l'ouverture) : chaque ligne ouvre sa passe.
//
// AUTRES POSTES. Chaque poste tient ses automates ; la page de n'importe lequel les montre tous. Un poste qui en a le
// dit dans son état (`host.automations`, serveur : peers.ts) ; sa vue est lue par le relais
// (/api/peer/<poste>/automations), comme son historique, ses comptes rendus et ses fichiers. Rien ne s'y commande d'ici :
// pas d'ordre, pas de session ouverte. Un poste qui ne répond plus garde son dernier relevé lu par cette page, dit comme tel.
let autoData = null, autoAsked = false;
let autoOwn = [];         // automates de ce poste, au dernier relevé
const autoFar = {};       // autres postes : nom → { list, at, down }
const autoHere = () => !!(data && data.modules && data.modules.automations);
const autoHosts = () => ((data && data.peers) || []).filter(p => p && p.name && ((p.ok && p.host && p.host.automations) || autoFar[p.name]));
const automationsOff = () => !autoHere() && !autoHosts().length;
// farAutomations est PURE (testée par server/test/automations-page.test.ts) : les automates d'un autre poste tels que la
// page les range avec ceux d'ici — identifiant « <id>@<poste> » (deux postes peuvent déclarer le même automate), poste
// dans le libellé, aucun ordre (seul un geste proposé par une passe s'ouvre d'ici : proposalAsk) ; `far` garde le poste et l'identifiant à demander là-bas, la date du relevé, et si le
// poste ne répond plus.
function farAutomations(machine, list, at, down) {
  return (list || []).filter(a => a && a.id).map(a => ({ ...a, id: a.id + '@' + machine, label: a.label + ' · ' + machine, orders: [], far: { machine, id: a.id, at, down: !!down } }));
}
// Adresse d'une lecture, ou de la session d'un geste proposé, pour cet automate : le relais du serveur quand il vit sur un autre poste ; son identifiant là-bas.
const autoApi = (a, path) => a && a.far ? '/api/peer/' + encodeURIComponent(a.far.machine) + path.slice(4) : path;
const autoId = a => a && a.far ? a.far.id : a.id;
async function loadAutomations() {
  if (automationsOff()) { autoData = null; return; }
  if (document.visibilityState === 'hidden' && autoData) return;
  autoAsked = true;
  // undefined : pas de réponse (le dernier relevé reste) ; null : refus.
  const read = async url => { try { const r = await fetch(url, { cache:'no-store' }); return r.ok ? await r.json() : null; } catch { return undefined; } };
  const since = midnight(), hosts = autoHosts();
  const [own, ...far] = await Promise.all([autoHere() ? read('/api/automations?since=' + since) : null, ...hosts.map(p => p.ok ? read('/api/peer/' + encodeURIComponent(p.name) + '/automations?since=' + since) : undefined)]);
  if (own !== undefined) autoOwn = own ? own.automations || [] : [];
  hosts.forEach((p, i) => { const v = far[i]; if (v) autoFar[p.name] = { list: v.automations || [], at: Date.now(), down: false }; else if (autoFar[p.name]) autoFar[p.name].down = true; });
  autoData = { automations: autoOwn.concat(...Object.keys(autoFar).sort().map(n => farAutomations(n, autoFar[n].list, autoFar[n].at, autoFar[n].down))) };
  aheadStep(autoAhead.marks, autoData, Date.now());
  if (data) { renderList(); renderDetail(); autoRowsDraw(); autoFicheDraw(); }
  if (pendingPass && autoData) { const p = pendingPass; pendingPass = null; openPass(p); }
}
// Les automates de tous les postes, lus depuis `since` plutôt que depuis minuit : l'écran « Sans terminal » y prend les
// passes d'avant minuit de sa fenêtre (headless.js, htWider). Ne touche pas au relevé de la page ; null : rien de lu.
async function automationsSince(since) {
  if (automationsOff()) return null;
  const read = async url => { try { const r = await fetch(url, { cache:'no-store' }); return r.ok ? await r.json() : null; } catch { return null; } };
  const hosts = autoHosts().filter(p => p.ok);
  const [own, ...far] = await Promise.all([autoHere() ? read('/api/automations?since=' + since) : null, ...hosts.map(p => read('/api/peer/' + encodeURIComponent(p.name) + '/automations?since=' + since))]);
  if (!own && !far.some(Boolean)) return null;
  return (own ? own.automations || [] : []).concat(...hosts.map((p, i) => far[i] ? farAutomations(p.name, far[i].automations || [], Date.now(), false) : []));
}
// automationGroups est PURE (testée par server/test/automations-page.test.ts) : vue du serveur → un groupe par
// automate et ses éléments de liste. La session sans terminal de la passe en cours (même sessionId, ou même pid) est
// ABSORBÉE par la ligne de la passe : elle ne figure plus seule dans la liste. La passe d'un automate d'un autre poste
// porte ce poste (`machine`) : sa conversation se lit par le relais, comme celle d'une session de là-bas.
// Une seule passe terminée par automate : la plus récente (l'historique du jour se lit dans la carte et l'en-tête).
// `keep` : clés de passes à garder quand même (la passe sélectionnée, celle qu'un lien de notification ouvre).
// Couleur (look) : en cours = busy · passe en erreur = waiting · alerte = ask · à blanc = idle · réussie = done.
function automationGroups(autos, open, keep) {
  const look = p => p.level === 'error' ? 'waiting' : p.level === 'warn' ? 'ask' : p.status === 'dry-run' || p.status === 'stopped' ? 'idle' : 'done';
  const groups = [], items = [], absorbed = new Set();
  for (const a of autos || []) {
    const name = (a.icon ? a.icon + ' ' : '') + a.label;
    groups.push({ key:'automation:' + a.id, title:name, states:['auto:' + a.id], auto:a });
    if (a.running) {
      const s = (open || []).find(x => x.headless && (x.sessionId === a.running.sessionId || (a.running.pid && x.pid === a.running.pid))) || null;
      if (s) absorbed.add(s.sessionId);
      items.push({ kind:'pass', key:'pass:' + a.id + ':' + a.running.run, auto:a, pass:null, running:true, look:'busy', sessionId:a.running.sessionId, ...(a.far ? { machine:a.far.machine } : {}),
        title:name + T(' · passe en cours', ' · pass running'), at:a.running.at, since:a.running.at, model:s ? s.model || null : null, tokens:s ? s.tokens || null : null, reply:s ? s.reply || null : null });
    }
    let shown = 0;
    for (const p of a.passes || []) {
      if (a.running && p.run === a.running.run) continue;
      if (shown++ && !(keep || []).includes('pass:' + a.id + ':' + p.run)) continue;
      items.push({ kind:'pass', key:'pass:' + a.id + ':' + p.run, auto:a, pass:p, running:false, look:look(p), sessionId:p.sessionId || null, ...(a.far ? { machine:a.far.machine } : {}),
        title:name + ' · ' + new Date(p.at).toLocaleTimeString(LOCALE, { hour:'2-digit', minute:'2-digit' }), at:p.at, since:p.at + Math.round((p.minutes || 0) * 60000) });
    }
  }
  return { groups, items, absorbed };
}
let passKeep = null;      // passe qu'un lien de notification demande d'ouvrir, gardée dans la liste même si ce n'est plus la dernière
let histPick = null;      // { id, pass } : passe ouverte depuis l'historique — elle n'est pas forcément dans les passes du jour
// withPick est PURE (testée par server/test/automations-page.test.ts) : les automates, où la passe ouverte depuis
// l'historique figure parmi les passes de son automate (à la fin : elle ne prend pas la place de la dernière).
function withPick(autos, pick) {
  if (!pick || !pick.pass) return autos || [];
  return (autos || []).map(a => a.id !== pick.id || (a.passes || []).some(p => p.run === pick.pass.run) ? a : { ...a, passes: (a.passes || []).concat(pick.pass) });
}
const autoGroup = () => automationGroups(withPick(autoData ? autoData.automations : [], histPick), data ? data.sessions : [], [selected, passKeep, histPick ? 'pass:' + histPick.id + ':' + histPick.pass.run : null]);
// Groupes de la liste : ceux de la page, plus un par automate, juste avant « Fermées ».
const groupList = () => { const ag = autoGroup().groups; if (!ag.length) return GROUPS; const i = GROUPS.findIndex(g => g.key === 'closed'); return GROUPS.slice(0, i).concat(ag, GROUPS.slice(i)); };
const PASS_FR = { ok:T('a agi', 'acted'), nothing:T('rien à faire', 'nothing to do'), 'dry-run':T('à blanc', 'dry run'), conflict:T('conflit', 'conflict'), rejected:T('refusée', 'rejected'), failed:T('échec', 'failed'), stopped:T('arrêtée', 'stopped'), unknown:T('issue inconnue', 'unknown outcome') };
function passSub(it) {
  if (it.running) return [T('travaille' + (it.at ? ' depuis ' + ago(Date.now() - it.at) : ''), 'working' + (it.at ? ' for ' + ago(Date.now() - it.at) : '')), it.reply ? lastLine(it.reply) : null].filter(Boolean).join(' · ');
  const p = it.pass;
  return [p.summary, p.minutes != null ? (p.minutes < 1 ? '< 1 min' : Math.round(p.minutes) + ' min') : null, p.costUsd != null ? money(p.costUsd) : null].filter(Boolean).join(' · ');
}
// En-tête d'un groupe d'automate : passe en cours, dernière passe (et son résumé si elle était sans effet), passes
// sans effet du jour.
function autoGroupTitle(a) {
  const parts = [];
  if (a.far && a.far.down) parts.push(T('poste injoignable', 'machine unreachable'));
  if (a.running) parts.push(T('en cours', 'running'));
  if (a.last) parts.push(T('dernière il y a ' + ago(Date.now() - a.last.at) + (a.last.quiet ? ' : ' + a.last.summary : ''), 'last ' + ago(Date.now() - a.last.at) + ' ago' + (a.last.quiet ? ': ' + a.last.summary : '')));
  else if (!a.present) parts.push(T('historique absent', 'no history'));
  if (a.quietToday) parts.push(T(a.quietToday + ' sans effet aujourd’hui', a.quietToday + ' with no effect today'));
  return parts.length ? parts.join(' · ') : '';
}
// automationCard est PURE (testée par server/test/automations-page.test.ts) : le détail d'un automate, sous sa ligne
// dépliée de la vue d'ensemble — couleur, résumé de la dernière passe, et les lignes « dernière passe », « prochaine », « 7 jours »,
// « dernier échec ».
function automationCard(a, now) {
  const fr = { ok:T('a agi', 'acted'), nothing:T('rien à faire', 'nothing to do'), 'dry-run':T('à blanc', 'dry run'), conflict:T('conflit', 'conflict'), rejected:T('refusée', 'rejected'), failed:T('échec', 'failed'), stopped:T('arrêtée', 'stopped'), unknown:T('issue inconnue', 'unknown outcome') };
  const since = ms => { const m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? m + ' min' : m < 2880 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') : Math.floor(m / 1440) + T(' j', ' d'); };
  const usd = v => (Math.round(v * 100) / 100).toLocaleString(LOCALE) + ' $';
  const l = a.last, w = a.week || {};
  const look = a.far && a.far.down ? 'idle' : a.running ? 'busy' : !a.present || !l ? 'idle' : l.level === 'error' ? 'waiting' : l.level === 'warn' || a.late ? 'ask' : 'done';
  const lines = [];
  if (a.far && a.far.down) lines.push([T('poste', 'machine'), T('« ' + a.far.machine + ' » ne répond pas — relevé d’il y a ' + since(now - a.far.at), '"' + a.far.machine + '" does not answer — read ' + since(now - a.far.at) + ' ago')]);
  if (!a.present) lines.push([T('historique', 'history'), T('introuvable — l’automate a-t-il déjà tourné ? (chemin dans la configuration du poste)', 'not found — has the automation ever run? (path in the configuration of this machine)')]);
  if (a.running) lines.push([T('en cours', 'running'), T('depuis ' + since(now - a.running.at), 'for ' + since(now - a.running.at))]);
  if (l) lines.push([T('dernière passe', 'last pass'), T('il y a ' + since(now - l.at), since(now - l.at) + ' ago') + ' · ' + (fr[l.status] || l.status) + (l.dryRun && l.status !== 'dry-run' ? T(' (à blanc)', ' (dry run)') : '')]);
  if (a.late) lines.push([T('en retard', 'late'), (l ? T('aucune passe depuis ' + since(now - l.at), 'no pass for ' + since(now - l.at)) : T('aucune passe', 'no pass')) + T(' — la tâche planifiée tourne toutes les ' + a.everyMinutes + ' min', ' — the scheduled task runs every ' + a.everyMinutes + ' min')]);
  else if (a.next && !a.running) lines.push([T('prochaine', 'next'), T('dans ' + since(a.next - now), 'in ' + since(a.next - now))]);
  if (w.count) lines.push([T('7 jours', '7 days'), [w.count + (w.count > 1 ? ' passes' : T(' passe', ' pass')), w.failures ? w.failures + (w.failures > 1 ? T(' échecs', ' failures') : T(' échec', ' failure')) : T('aucun échec', 'no failure'),
    w.warnings ? w.warnings + (w.warnings > 1 ? T(' alertes', ' warnings') : T(' alerte', ' warning')) : null, w.costUsd != null ? usd(w.costUsd) + T(' (' + usd(w.costAvg) + ' par passe)', ' (' + usd(w.costAvg) + ' per pass)') : null].filter(Boolean).join(' · ')]);
  if (w.lastFailure) lines.push([T('dernier échec', 'last failure'), T('il y a ' + since(now - w.lastFailure.at) + ' : ' + w.lastFailure.summary, since(now - w.lastFailure.at) + ' ago: ' + w.lastFailure.summary)]);
  return { look, title:(a.icon ? a.icon + ' ' : '') + a.label, summary: l ? l.summary : a.running ? T('première passe en cours', 'first pass running') : T('aucune passe sur 8 jours', 'no pass in 8 days'), lines };
}
// automationRow est PURE (testée par server/test/automations-page.test.ts) : la ligne d'un automate dans la vue
// d'ensemble. `rank` : 0 = un échec (dernière passe, 7 jours, ou ce qu'il surveille), 1 = à regarder (alerte de la
// dernière passe, retard, ce qu'il surveille en alerte), 2 = le reste ; `alert` dit pourquoi, sauf quand c'est l'état
// surveillé : son badge le dit déjà. Ce qui date d'avant le dernier « vu » (`seenAt`) ne compte plus ; `ack` : il y a
// quelque chose à marquer « vu » (pas un retard, ni l'automate d'un autre poste). Couleur : en cours =
// busy · échec = waiting · à regarder = ask · dernière passe qui a agi = done · sinon idle. `days` : la frise, une
// case par jour (serveur : weekDays) ; un poste dont le serveur ne la donne pas n'en a pas.
function automationRow(a, now) {
  const since = ms => { const m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? m + ' min' : m < 2880 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') : Math.floor(m / 1440) + T(' j', ' d'); };
  const l = a.last, w = a.week || {}, h = a.health || null, down = !!(a.far && a.far.down);
  const seen = a.seenAt || 0, unseen = w.failuresUnseen != null ? w.failuresUnseen : w.failures || 0;
  const lastErr = !!(l && l.level === 'error' && l.at > seen), lastWarn = !!(l && l.level === 'warn' && l.at > seen);
  const hNew = !!h && !(h.at <= seen), hErr = hNew && h.level === 'error', hWarn = hNew && h.level === 'warn';
  const failed = lastErr || !!unseen || hErr, warned = lastWarn || !!a.late || hWarn;
  const look = down ? 'idle' : a.running ? 'busy' : failed ? 'waiting' : warned ? 'ask' : l && !l.quiet && l.status === 'ok' ? 'done' : 'idle';
  const lf = w.lastFailure;
  const alert = down ? T('poste injoignable — relevé d’il y a ' + since(now - a.far.at), 'machine unreachable — read ' + since(now - a.far.at) + ' ago')
    : unseen ? T('⚠ ' + unseen + (unseen > 1 ? ' échecs' : ' échec') + ' sur 7 jours' + (lf ? ' — dernier il y a ' + since(now - lf.at) : ''), '⚠ ' + unseen + (unseen > 1 ? ' failures' : ' failure') + ' in 7 days' + (lf ? ' — last ' + since(now - lf.at) + ' ago' : ''))
    : lastErr ? T('⚠ dernière passe en échec', '⚠ last pass failed')
    : a.late ? (l ? T('en retard — aucune passe depuis ' + since(now - l.at), 'late — no pass for ' + since(now - l.at)) : T('en retard — aucune passe', 'late — no pass'))
    : lastWarn ? T('⚠ dernière passe en alerte', '⚠ last pass raised a warning') : null;
  const when = a.running ? T('en cours depuis ' + since(now - a.running.at), 'running for ' + since(now - a.running.at))
    : [l ? T('il y a ' + since(now - l.at), since(now - l.at) + ' ago') : null, a.next && !a.late ? T('→ dans ' + since(a.next - now), '→ in ' + since(a.next - now)) : null].filter(Boolean).join(' ');
  const dl = { error:'waiting', warn:'ask', acted:'done', quiet:'idle', none:'none' };
  const dw = { error:T('échec', 'failure'), warn:T('alerte', 'warning'), acted:T('a agi', 'acted'), quiet:T('sans effet', 'no effect'), none:T('aucune passe', 'no pass') };
  const days = (a.days || []).map(d => ({ look: dl[d.level] || 'none', pass: d.pass || null,
    title: new Date(d.at).toLocaleDateString(LOCALE, { weekday:'short', day:'2-digit', month:'2-digit' }) + ' — ' + (dw[d.level] || d.level) + (d.count ? ' · ' + d.count + (d.count > 1 ? ' passes' : T(' passe', ' pass')) : '') }));
  return { look, rank: down ? 2 : failed ? 0 : warned ? 1 : 2, alert, when, days, ack: !down && !a.far && (lastErr || !!unseen || hErr || lastWarn || hWarn), title:(a.icon ? a.icon + ' ' : '') + a.label,
    health: h ? { label: h.label, look: h.level === 'error' ? 'waiting' : h.level === 'warn' ? 'ask' : h.level === 'ok' ? 'busy' : 'idle' } : null,
    summary: l ? l.summary : a.running ? T('première passe en cours', 'first pass running') : T('aucune passe sur 8 jours', 'no pass in 8 days') };
}
// automationRows est PURE (testée par server/test/automations-page.test.ts) : les lignes dans l'ordre de la vue
// d'ensemble — ce qui est à regarder d'abord (rang), puis l'ordre de la configuration.
function automationRows(autos, now) {
  return (autos || []).map((a, i) => ({ a, v: automationRow(a, now), i })).sort((x, y) => x.v.rank - y.v.rank || x.i - y.i).map(x => ({ a: x.a, v: x.v }));
}
let autoOpenRow = null, autoMenu = null;       // ligne dépliée, menu d'ordres ouvert (identifiants d'automate)
document.addEventListener('click', () => { if (autoMenu) { autoMenu = null; autoRowsDraw(); } });
function automationSection() {
  const list = autoData ? autoData.automations : []; if (!list.length) return null;
  const box = el('div', 'arows'); box.id = 'arows';
  const rows = automationRows(list, Date.now()), n = rows.filter(r => r.v.rank < 2).length;
  box.append(el('div', 'ahint' + (n ? ' att' : ''), T(list.length + (list.length > 1 ? ' automates' : ' automate'), list.length + (list.length > 1 ? ' automations' : ' automation')) + ' · ' + (n ? T(n + ' à regarder', n + ' to look at') : T('rien à signaler', 'nothing to report'))));
  for (const r of rows) box.append(automationRowEl(r.a, r.v));
  return box;
}
// Redessine les lignes en place (ligne dépliée, menu, ordre en route, nouveau relevé) : le reste de la vue d'ensemble ne bouge pas.
function autoRowsDraw() { const b = $('arows'), n = b && automationSection(); if (n) b.replaceWith(n); }
// La dernière passe d'un automate (ou celle en cours) et son historique.
function openLastPass(a) {
  const it = a.running ? allItems().find(x => x.kind === 'pass' && x.running && x.auto.id === a.id) : a.last && allItems().find(x => x.key === 'pass:' + a.id + ':' + a.last.run);
  // Une dernière passe sans effet n'a pas de ligne dans la liste : elle s'ouvre quand même, avec l'historique.
  if (it) select(it.key, true); else if (a.last) openHistPass(a, a.last);
}
// « ✓ » d'une ligne ou d'une fiche : marque « vu » ce que l'automate signale (échecs des 7 jours, alerte de la dernière
// passe, état surveillé). Il n'est plus rangé « à regarder » tant qu'une passe plus récente ne le redit pas.
function autoSeenButton(a, v) {
  if (!canWrite || !v.ack) return null;
  const b = el('button', 'aseen', T('✓ Vu', '✓ Seen'));
  b.title = T('Ne plus ranger cet automate « à regarder » pour ce qu’il signale jusqu’ici ; une passe plus récente qui le redit le fera remonter', 'Stop listing this automation as needing a look for what it reports so far; a newer pass saying it again brings it back');
  b.onclick = e => { e.stopPropagation(); autoSeen(a); };
  return b;
}
// « Vu » se voit au clic (ahead, app.js). aheadAutoSeen est PURE (testée par server/test/ahead-page.test.ts) : le relevé
// des automates + le geste → vrai s'il a dû le changer. Vu à `now` (heure du serveur) : ce qu'une passe plus récente
// signale compte encore.
function aheadAutoSeen(d, id, now) {
  const a = ((d && d.automations) || []).find(a => a && a.id === id && !a.far); if (!a) return false;
  const w = a.week, left = !!(w && w.failuresUnseen);
  if (a.seenAt >= now && !left) return false;
  a.seenAt = Math.max(a.seenAt || 0, now); if (left) w.failuresUnseen = 0;
  return true;
}
const autoAhead = { marks: new Map(), state: () => autoData, draw: () => { if (data) { renderList(); renderDetail(); autoRowsDraw(); autoFicheDraw(); } }, load: () => loadAutomations() };
async function autoSeen(a) {
  if (!canWrite || a.far) return;
  const at = Date.now() - skew;
  await ahead('auto:' + a.id, d => aheadAutoSeen(d, a.id, at), () => aheadSend('/api/automations/seen', { id: a.id }), null, autoAhead);
}
// Frise d'un automate : une case par jour, qui ouvre la passe du jour. `big` : celle de la fiche, sur toute la largeur.
function autoStrip(a, days, big) {
  const st = el('div', 'astrip' + (big ? ' big' : ''));
  for (const d of days) { const c = el('i', 'acell ' + d.look + (d.pass ? ' lnk' : '')); c.title = d.title; if (d.pass) c.onclick = e => { e.stopPropagation(); openHistPass(a, d.pass); }; st.append(c); }
  return st;
}
function automationRowEl(a, v) {
  const r = el('div', 'arow ' + v.look + (v.rank < 2 ? ' att' : '') + (autoOpenRow === a.id ? ' open' : ''));
  r.onclick = () => { autoOpenRow = autoOpenRow === a.id ? null : a.id; autoRowsDraw(); };
  const l1 = el('div', 'al1'); l1.append(el('span', 'adot'), el('b', 'an', v.title));
  if (v.health) l1.append(el('span', 'ahl ' + v.health.look, v.health.label));
  l1.append(el('span', 'asp'));
  if (v.days.length) l1.append(autoStrip(a, v.days, false));
  const ab = autoSeenButton(a, v); if (ab) l1.append(ab);
  const m = automationMenu(a); if (m) l1.append(m);
  const l2 = el('div', 'al2'), sm = el('span', 'asm', v.summary); sm.title = v.summary; l2.append(sm, el('span', 'awh', v.when));
  r.append(l1, l2);
  if (v.alert) r.append(el('div', 'al3', v.alert));
  const os = autoOrderLine(autoOrder, a, Date.now());
  if (os && os.look !== 'sending') { const s = el('span', 'meta aorder ' + os.look, os.text); s.dataset.auto = a.id; r.append(s); }
  if (autoOpenRow === a.id) {
    const more = el('div', 'amore'), dl = el('dl'); more.onclick = e => e.stopPropagation();
    for (const [k, x] of automationCard(a, Date.now()).lines) dl.append(el('dt', null, k), el('dd', null, x));
    more.append(dl);
    if (a.running || a.last) { const lk = el('span', 'alnk', T('Ouvrir la fiche de l’automate →', 'Open the automation’s sheet →')); lk.onclick = () => openLastPass(a); more.append(lk); }
    r.append(more);
  }
  return r;
}
// Menu « ▶ ▾ » d'une ligne : les ordres de l'automate, ceux qui demandent une confirmation (ils agissent) à part, en bas.
function automationMenu(a) {
  if (!canWrite || !a.orders || !a.orders.length) return null;
  const st = autoOrderLine(autoOrder, a, Date.now()), sending = !!st && st.look === 'sending';
  const m = el('div', 'aomenu'), b = el('button', sending ? 'sending' : null, sending ? T('Envoi…', 'Sending…') : '▶ ▾');
  b.title = T('Lancer…', 'Run…'); b.disabled = !!st && st.look !== 'late';
  b.onclick = e => { e.stopPropagation(); autoMenu = autoMenu === a.id ? null : a.id; autoRowsDraw(); };
  m.append(b);
  if (autoMenu !== a.id) return m;
  const p = el('div', 'apop'); p.onclick = e => e.stopPropagation();
  const item = o => {
    const it = el('button', 'aitem'); it.append(el('b', null, (o.session ? '💬 ' : '▶ ') + o.label));
    const sub = autoOrderSub(a, o);
    if (sub) it.append(el('small', null, sub));
    it.onclick = () => { autoMenu = null; autoRowsDraw(); runAutomationOrder(a, o); };
    p.append(it);
  };
  const soft = a.orders.filter(o => !o.confirm), hard = a.orders.filter(o => o.confirm);
  soft.forEach(item); if (soft.length && hard.length) p.append(el('hr')); hard.forEach(item);
  m.append(p);
  return m;
}
// Ce qu'un ordre fait, sous son libellé (menu d'une ligne, fiche) : session interactive, confirmation demandée, coût moyen.
function autoOrderSub(a, o) {
  return o.session ? T('session interactive, à suivre en direct', 'interactive session, to follow live') : [o.confirm ? T('agit — demande une confirmation', 'acts — asks for a confirmation') : null,
    a.week && a.week.costAvg != null ? T('coût moyen d’une passe : ', 'average cost of a pass: ') + money(a.week.costAvg) : null].filter(Boolean).join(' · ');
}
// Ordres d'un automate dans sa fiche : une tuile par ordre déclaré dans la configuration, avec ce qu'il fait ;
// confirmation si l'ordre en demande une. Pendant l'envoi, la tuile cliquée le dit et celles de l'automate sont grisées
// (un double clic lançait deux passes) ; une fois l'ordre accepté, une ligne dit qu'on attend la passe jusqu'à ce
// qu'elle démarre (autoOrderLine).
function automationOrderTiles(a) {
  if (!canWrite || !a.orders || !a.orders.length) return null;
  const box = el('div', 'atiles'), st = autoOrderLine(autoOrder, a, Date.now());
  for (const o of a.orders) {
    const mine = st && st.look === 'sending' && autoOrder.order === o.id, sub = autoOrderSub(a, o);
    const b = el('button', 'atile' + (o.confirm ? ' hard' : '') + (mine ? ' sending' : ''));
    b.append(el('b', null, mine ? T('Envoi…', 'Sending…') : (o.session ? '💬 ' : '▶ ') + o.label)); if (sub) b.append(el('small', null, sub));
    b.disabled = !!st && st.look !== 'late';
    b.onclick = () => runAutomationOrder(a, o);
    box.append(b);
  }
  if (st && st.look !== 'sending') { const l = el('span', 'meta aorder ' + st.look, st.text); l.dataset.auto = a.id; box.append(l); }
  return box;
}
// automationFiche est PURE (testée par server/test/automations-page.test.ts) : les chiffres clés de la fiche d'un
// automate — [valeur, libellé] : dernière passe (ou celle en cours), prochaine (ou le retard), passes, échecs et
// alertes, coût des 7 jours.
function automationFiche(a, now) {
  const fr = { ok:T('a agi', 'acted'), nothing:T('rien à faire', 'nothing to do'), 'dry-run':T('à blanc', 'dry run'), conflict:T('conflit', 'conflict'), rejected:T('refusée', 'rejected'), failed:T('échec', 'failed'), stopped:T('arrêtée', 'stopped'), unknown:T('issue inconnue', 'unknown outcome') };
  const since = ms => { const m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? m + ' min' : m < 2880 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') : Math.floor(m / 1440) + T(' j', ' d'); };
  const usd = v => (Math.round(v * 100) / 100).toLocaleString(LOCALE) + ' $';
  const l = a.last, w = a.week || {}, out = [];
  if (a.running) out.push([since(now - a.running.at), T('passe en cours', 'pass running')]);
  else if (l) out.push([T('il y a ' + since(now - l.at), since(now - l.at) + ' ago'), T('dernière passe · ', 'last pass · ') + (fr[l.status] || l.status)]);
  if (a.late) out.push([T('en retard', 'late'), T('tourne toutes les ' + a.everyMinutes + ' min', 'runs every ' + a.everyMinutes + ' min')]);
  else if (a.next && !a.running) out.push([T('dans ' + since(a.next - now), 'in ' + since(a.next - now)), T('prochaine passe', 'next pass')]);
  if (w.count) out.push([String(w.count), T('passes sur 7 jours', 'passes in 7 days')], [(w.failures || 0) + ' · ' + (w.warnings || 0), T('échecs · alertes', 'failures · warnings')]);
  if (w.costUsd != null) out.push([usd(w.costUsd), T('coût sur 7 jours · ' + usd(w.costAvg) + ' par passe', 'cost in 7 days · ' + usd(w.costAvg) + ' per pass')]);
  return out;
}
// La fiche d'un automate, en tête du détail d'une de ses passes : état, chiffres clés, frise, dernier échec, ordres.
function autoFicheBox(a) {
  const now = Date.now(), v = automationRow(a, now), box = el('div', 'afiche ' + v.look); box.id = 'afiche';
  const h = el('div', 'afh'); h.append(el('b', null, v.title)); if (v.health) h.append(el('span', 'ahl ' + v.health.look, v.health.label));
  const ab = autoSeenButton(a, v); if (ab) h.append(ab);
  box.append(h);
  const k = el('div', 'akpis'); for (const [val, lab] of automationFiche(a, now)) { const d = el('div'); d.append(el('b', null, val), el('span', null, lab)); k.append(d); } box.append(k);
  if (v.days.length) box.append(autoStrip(a, v.days, true));
  if (v.alert) box.append(el('div', 'al3', v.alert));
  const lf = a.week && a.week.lastFailure;
  if (lf) { const d = el('div', 'alf', T('Dernier échec, il y a ' + ago(now - lf.at) + ' : ', 'Last failure, ' + ago(now - lf.at) + ' ago: ') + lf.summary); d.title = T('Ouvrir cette passe', 'Open this pass'); d.onclick = () => openHistPass(a, lf); box.append(d); }
  const t = automationOrderTiles(a); if (t) box.append(t);
  return box;
}
// Redessine la fiche en place à chaque relevé : le reste du détail (historique, conversation) ne bouge pas.
function autoFicheDraw() { const b = $('afiche'), it = b && byKey(detailKey); if (it && it.kind === 'pass') b.replaceWith(autoFicheBox(it.auto)); }
// Ordre d'automate en route ({ id, order, phase: 'sending' | 'waiting', at, run }) — run : la dernière passe connue
// avant l'ordre, pour voir la nouvelle arriver.
let autoOrder = null, autoOrderTimer = null;
// Ce que les boutons d'un automate disent de l'ordre en route. PURE (testée : server/test/page-automation-order.test.ts).
// null : rien en route pour cet automate, ou la passe a démarré (automate au travail, ou passe plus récente que celle
// d'avant l'ordre). { look: 'sending' | 'waiting' | 'late', text }.
function autoOrderLine(st, a, now) {
  if (!st || !a || st.id !== a.id) return null;
  if (st.phase === 'sending') return { look: 'sending', text: '' };
  const last = a.last ? a.last.run : null;
  if (a.running || (last != null && last !== st.run)) return null;
  const s = Math.max(0, Math.round((now - st.at) / 1000));
  if (s > 180) return { look: 'late', text: T('Passe demandée à ' + hhmm(st.at) + ', pas encore démarrée.', 'Pass requested at ' + hhmm(st.at) + ', not started yet.') };
  return { look: 'waiting', text: T('Passe lancée — en attente de sa session (' + s + ' s)…', 'Pass started — waiting for its session (' + s + ' s)…') };
}
// Redessine ce qui montre les automates (vue d'ensemble, détail d'une passe).
function autoOrderRedraw() { if (data) { renderList(); renderDetail(true); autoRowsDraw(); } }
async function runAutomationOrder(a, o) {
  if (!canWrite || a.far || (autoOrder && autoOrder.phase === 'sending')) return;
  if (o.confirm && !await ask(o.confirm, o.label)) return;
  if (o.session) {                             // session interactive : elle apparaît dans la liste, pas de passe à attendre
    say((a.icon ? a.icon + ' ' : '') + o.label + '…');
    try { const r = await fetch('/api/automations/order', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ id: a.id, order: o.id }) }); const j = await r.json().catch(() => ({})); say(j.error ? T('refusé : ', 'refused: ') + j.error : T('session ouverte — elle apparaît dans quelques secondes', 'session opened — it shows up in a few seconds')); }
    catch { say(T('échec de la demande', 'request failed')); }
    return;
  }
  say((a.icon ? a.icon + ' ' : '') + a.label + T(' : ', ': ') + o.label + '…');
  autoOrder = { id: a.id, order: o.id, phase: 'sending', at: Date.now(), run: a.last ? a.last.run : null }; autoOrderRedraw();
  let j = null;
  try {
    const r = await fetch('/api/automations/order', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ id: a.id, order: o.id }) });
    j = await r.json().catch(() => ({}));
    say(j.error ? T('refusé : ', 'refused: ') + j.error : j.done ? a.label + T(' : terminé', ': done') + (j.output ? ' — ' + j.output : '') : a.label + T(' : passe lancée — elle apparaît dans son groupe dès que sa session démarre', ': pass started — it shows up in its group as soon as its session starts'));
  } catch { say(T('échec de la demande', 'request failed')); }
  // Acceptée sans être finie : on attend la passe, relue toutes les 5 s (trois minutes au plus) plutôt qu'à 3 s puis 15 s.
  const wait = !!j && !j.error && !j.done;
  autoOrder = wait ? { ...autoOrder, phase: 'waiting', at: Date.now() } : null; autoOrderRedraw();
  clearInterval(autoOrderTimer);
  if (!wait) { setTimeout(loadAutomations, 3000); return; }
  const mine = autoOrder, until = Date.now() + 200000;
  autoOrderTimer = setInterval(async () => {
    if (autoOrder !== mine) return clearInterval(autoOrderTimer);
    await loadAutomations();
    const cur = autoData && (autoData.automations || []).find(x => x.id === mine.id), line = autoOrderLine(mine, cur, Date.now());
    if (!line || Date.now() > until) { clearInterval(autoOrderTimer); if (!line) autoOrder = null; autoOrderRedraw(); return; }
    // Le compteur suit sans tout redessiner.
    for (const n of document.querySelectorAll('.aorder[data-auto="' + CSS.escape(mine.id) + '"]')) { n.textContent = line.text; n.className = 'meta aorder ' + line.look; }
  }, 5000);
}
// Notification d'échec (cloche ou notification Windows ?pass=<automate>:<passe>), case de la ligne de signaux : la
// passe. Celle qui n'est pas dans la liste (d'avant minuit, ou sans effet) est demandée à l'historique.
let pendingPass = new URLSearchParams(location.search).get('pass');
function openPass(ref) {
  passKeep = 'pass:' + ref;
  const it = byKey(passKeep);
  if (!it) { findOlderPass(ref); return; }
  if (launchMode) closeLauncher();
  select(it.key, true);
}
async function findOlderPass(ref) {
  const a = autoData && (autoData.automations || []).find(x => ref.startsWith(x.id + ':'));
  let p = null;
  if (a) try { const r = await fetch(autoApi(a, '/api/automations/history?id=' + encodeURIComponent(autoId(a)) + '&run=' + encodeURIComponent(ref.slice(a.id.length + 1))), { cache:'no-store' }); if (r.ok) p = ((await r.json()).passes || [])[0] || null; } catch { /* p reste null */ }
  if (!p) { say(T('passe introuvable (elle a plus de 8 jours ?)', 'pass not found (older than 8 days?)')); return; }
  if (launchMode) closeLauncher();
  openHistPass(a, p);
}
// ── HISTORIQUE d'un automate, dans le détail d'une de ses passes : les passes que le serveur garde (8 jours),
// silencieuses comprises, de la plus récente à la plus ancienne, par pages. Une frise d'une case par passe quand
// l'automate surveille quelque chose (`health`), puis une ligne par passe ; un clic ouvre la passe.
let passHist = null;      // { id, kind, passes, more, total, counts, state: 'load' | 'ok' | 'err', top } — top : dernière passe connue à la demande
let passHistKind = null;  // filtre de l'historique : un genre de passe (error, warn, acted, quiet), ou null pour tout ; remis à zéro d'un automate à l'autre
async function loadPassHistory(a, older) {
  const prev = passHist && passHist.id === a.id ? passHist : null;
  if (!prev) passHistKind = null;
  const same = prev && prev.kind === passHistKind ? prev : null;       // filtre changé : la liste repart de zéro, les comptes restent
  const cur = passHist = { id: a.id, kind: passHistKind, passes: same ? same.passes : [], more: same ? same.more : false, total: prev ? prev.total : 0, counts: prev ? prev.counts : null, state: 'load', top: a.last ? a.last.run : null };
  const before = older && cur.passes.length ? cur.passes[cur.passes.length - 1].at : 0;
  if (prev) passHistDraw();
  let j = null;
  try { const r = await fetch(autoApi(a, '/api/automations/history?id=' + encodeURIComponent(autoId(a)) + (before ? '&before=' + before : '') + (cur.kind ? '&kind=' + cur.kind : '')), { cache:'no-store' }); if (r.ok) j = await r.json(); } catch { /* j reste null */ }
  if (passHist !== cur) return;
  if (!j) cur.state = 'err';
  else {
    const got = j.passes || [];
    if (before) { cur.passes = cur.passes.concat(got); cur.more = !!j.more; }
    else {                                     // relecture : les pages plus anciennes déjà chargées restent à la suite
      const tail = got.length ? cur.passes.filter(p => p.at < got[got.length - 1].at) : [];
      cur.passes = got.concat(tail); if (!tail.length) cur.more = !!j.more;
    }
    cur.total = j.total || 0; cur.counts = j.counts || null; cur.state = 'ok';
  }
  passHistDraw();
}
// Redessine l'historique en place : le reste du détail (conversation) ne bouge pas, la liste garde sa position.
function passHistDraw() {
  const b = $('phist'), it = b && byKey(detailKey);
  if (!b || !it || it.kind !== 'pass' || !passHist || it.auto.id !== passHist.id) return;
  const rows = b.querySelector('.prows');
  b.replaceWith(passHistoryBox(it, rows ? rows.scrollTop : null));
}
function openHistPass(a, p) { histPick = { id: a.id, pass: p }; select('pass:' + a.id + ':' + p.run, true); }
// passHistoryRows est PURE (testée par server/test/automations-page.test.ts) : (passes de la plus récente à la plus
// ancienne, passe affichée, maintenant, libellés des issues) → lignes de l'historique, une ligne { day } avant la
// première passe de chaque jour. Couleur : passe en erreur = waiting ; sinon ce que la passe dit de ce qu'elle
// surveille (error = waiting, warn = ask, ok = busy, non rangé = idle) ; sinon alerte = ask, à blanc = idle, le reste = done.
function passHistoryRows(passes, cur, now, fr) {
  const day = t => { const d = new Date(t); return d.getFullYear() * 10000 + d.getMonth() * 100 + d.getDate(); };
  const y = new Date(now); y.setDate(y.getDate() - 1);
  const today = day(now), yesterday = day(y.getTime()), out = [];
  let last = null;
  for (const p of passes || []) {
    const k = day(p.at), h = p.health || null;
    if (k !== last) { last = k; out.push({ day: k === today ? T('Aujourd’hui', 'Today') : k === yesterday ? T('Hier', 'Yesterday') : new Date(p.at).toLocaleDateString(LOCALE, { weekday:'long', day:'2-digit', month:'2-digit' }) }); }
    const odd = p.status !== 'ok' && p.status !== 'nothing' && p.summary !== p.status;
    out.push({ pass: p, cur: p.run === cur, quiet: !!p.quiet, time: new Date(p.at).toLocaleTimeString(LOCALE, { hour:'2-digit', minute:'2-digit' }),
      look: p.level === 'error' ? 'waiting' : h ? (h.level === 'error' ? 'waiting' : h.level === 'warn' ? 'ask' : h.level === 'ok' ? 'busy' : 'idle') : p.level === 'warn' ? 'ask' : p.status === 'dry-run' ? 'idle' : 'done',
      health: h ? h.label : null,
      text: (odd ? ((fr || {})[p.status] || p.status) + ' · ' : '') + p.summary + (p.dryRun && p.status !== 'dry-run' ? T(' (à blanc)', ' (dry run)') : ''),
      meta: [p.minutes != null ? (p.minutes < 1 ? '< 1 min' : Math.round(p.minutes) + ' min') : null, p.costUsd != null ? (Math.round(p.costUsd * 100) / 100).toLocaleString(LOCALE) + ' $' : null].filter(Boolean).join(' · ') });
  }
  return out;
}
// passHistoryChips est PURE (testée par server/test/automations-page.test.ts) : les filtres de l'historique —
// { kind (null : tout), label avec son compte, on (filtre actif), none (aucune passe de ce genre) }. Sans comptes (poste
// dont le serveur ne les donne pas) : aucun filtre.
function passHistoryChips(counts, total, kind) {
  if (!counts) return [];
  const c = k => counts[k] || 0;
  return [[null, T('Tout', 'All'), total || 0], ['error', T('Échecs', 'Failures'), c('error')], ['warn', T('Alertes', 'Warnings'), c('warn')], ['acted', T('A agi', 'Acted'), c('acted')], ['quiet', T('Sans effet', 'No effect'), c('quiet')]]
    .map(([k, l, n]) => ({ kind: k, label: l + ' · ' + n, on: (kind || null) === k, none: !n }));
}
// `top` : position de la liste à garder (redessin en place) ; null : la passe affichée est amenée au milieu.
function passHistoryBox(it, top) {
  const a = it.auto, box = el('div', 'phist'); box.id = 'phist';
  const h = passHist && passHist.id === a.id ? passHist : null;
  if (!h || (h.state === 'load' && !h.passes.length && !h.counts)) { box.append(loader(T('historique…', 'history…'))); return box; }
  if (h.state === 'err' && !h.passes.length) { box.append(el('div', 'empty', T('Historique illisible.', 'History unreadable.'))); return box; }
  if (!h.passes.length && !h.total) { box.append(el('div', 'empty', T('Aucune passe sur 8 jours.', 'No pass in 8 days.'))); return box; }
  const rows = passHistoryRows(h.passes, it.pass ? it.pass.run : null, Date.now(), PASS_FR);
  box.append(el('div', 'meta', T(h.total + (h.total > 1 ? ' passes gardées' : ' passe gardée') + ' (8 jours)', h.total + (h.total > 1 ? ' passes kept' : ' pass kept') + ' (8 days)')
    + (!h.kind && h.passes.length < h.total ? T(' · les ' + h.passes.length + ' dernières ci-dessous', ' · the last ' + h.passes.length + ' below') : '') + (h.state === 'err' ? T(' · relecture en échec', ' · refresh failed') : '')));
  const chips = passHistoryChips(h.counts, h.total, h.kind);
  if (chips.length) {
    const cb = el('div', 'pchips');
    for (const c of chips) { const b = el('button', 'quick' + (c.on ? ' on' : '') + (c.none ? ' none' : ''), c.label); b.onclick = () => { if (passHistKind === c.kind) return; passHistKind = c.kind; loadPassHistory(a); }; cb.append(b); }
    box.append(cb);
  }
  if (!h.passes.length) { box.append(h.state === 'load' ? loader(T('historique…', 'history…')) : el('div', 'empty', T('Aucune passe de ce genre sur 8 jours.', 'No pass of this kind in 8 days.'))); return box; }
  const tip = r => new Date(r.pass.at).toLocaleString(LOCALE, { weekday:'short', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) + (r.health ? ' — ' + r.health : '') + '\n' + r.text;
  if (rows.some(r => r.health)) {              // frise : de la plus ancienne (à gauche) à la plus récente
    const strip = el('div', 'pstrip');
    for (const r of rows.filter(x => x.pass).reverse()) { const c = el('i', 'pcell ' + r.look + (r.cur ? ' cur' : '')); c.title = tip(r); c.onclick = () => openHistPass(a, r.pass); strip.append(c); }
    box.append(strip);
  }
  const list = el('div', 'prows');
  for (const r of rows) {
    if (r.day) { list.append(el('div', 'pday', r.day)); continue; }
    const d = el('div', 'prow ' + r.look + (r.cur ? ' cur' : '') + (r.quiet ? ' quiet' : ''));
    d.title = r.cur ? T('Passe affichée', 'Pass shown') : T('Ouvrir cette passe', 'Open this pass');
    d.append(el('span', 'pt', r.time)); if (r.health) d.append(el('b', 'ph', r.health));
    d.append(el('span', 'px', r.text)); if (r.meta) d.append(el('span', 'pm', r.meta));
    if (!r.cur) d.onclick = () => openHistPass(a, r.pass);
    list.append(d);
  }
  if (h.more) {
    const b = el('button', 'quick', h.state === 'load' ? T('Lecture…', 'Loading…') : T('Passes plus anciennes', 'Older passes'));
    b.disabled = h.state === 'load'; b.onclick = () => loadPassHistory(a, true); list.append(b);
  }
  box.append(list);
  requestAnimationFrame(() => { const c = list.querySelector('.prow.cur'); list.scrollTop = top != null ? top : c ? Math.max(0, c.offsetTop - list.clientHeight / 2) : 0; });
  return box;
}
let passFile = null, passFileText = null;      // fichier de la passe affiché dans le détail : '<clé>/<nom>'
async function openPassFile(it, name) {
  const key = it.key + '/' + name;
  if (passFile === key) { passFile = null; passFileText = null; return renderDetail(true); }
  passFile = key; passFileText = name.endsWith('.png') ? null : '…'; renderDetail(true);
  if (name.endsWith('.png')) return;
  let t; try { const r = await fetch(passFileUrl(it, name), { cache:'no-store' }); t = r.ok ? await r.text() : T('(illisible : ' + r.status + ')', '(unreadable: ' + r.status + ')'); } catch { t = T('(illisible)', '(unreadable)'); }
  if (passFile === key) { passFileText = t; renderDetail(true); }
}
// Compte rendu d'une passe (`details`) et ses gestes proposés, demandés à l'ouverture de son détail :
// { key, sections | null (en route) | 'err', proposals }.
let passDetails = null;
const passOpen = new Set();                    // sections dépliées ou repliées à la main : '<clé>/<titre>'
async function loadPassDetails(it) {
  const key = it.key; passDetails = { key, sections: null };
  let v = 'err', g = [];
  try { const r = await fetch(autoApi(it.auto, '/api/automations/details?id=' + encodeURIComponent(autoId(it.auto)) + '&run=' + encodeURIComponent(it.pass.run)), { cache:'no-store' }); if (r.ok) { const j = await r.json(); v = j.sections || []; g = j.proposals || []; } } catch { /* v = 'err' */ }
  if (passDetails && passDetails.key === key) { passDetails.sections = v; passDetails.proposals = g; if (detailKey === key) renderDetail(true); }
}
// Titre d'une section du compte rendu : son nombre de lignes s'il y en a plusieurs. PURE (server/test/automations-page.test.ts).
function passSectionTitle(s) {
  const n = s && Array.isArray(s.items) ? s.items.length : 0;
  return (s && s.title || '') + (n > 1 ? ' · ' + n : n === 0 ? T(' · aucun', ' · none') : '');
}
// Une ligne du compte rendu, coupée aux « · » : chaque morceau, et l'adresse par laquelle il finit s'il en a une. PURE (server/test/automations-page.test.ts).
function passItemParts(x) {
  return String(x).split(' · ').map(t => { const m = /^(.*\S)\s+(https:\/\/[^\s<>"]+)$/.exec(t); return m ? { text: m[1], url: m[2] } : { text: t, url: '' }; });
}
function passDetailsBox(it) {
  const box = el('div', 'pdetails');
  const st = passDetails && passDetails.key === it.key ? passDetails.sections : null;
  if (st === null) { box.append(loader(T('compte rendu…', 'report…'))); return box; }
  if (st === 'err') { box.append(el('div', 'empty', T('Compte rendu illisible.', 'Report unreadable.'))); return box; }
  for (const s of st) {
    const k = it.key + '/' + s.title, d = el('details', 'psec');
    d.open = passOpen.has(k) ? !s.open : s.open;
    d.ontoggle = () => { if (d.open !== s.open) passOpen.add(k); else passOpen.delete(k); };
    d.append(el('summary', null, passSectionTitle(s)));
    if (s.items.length) { const ul = el('ul'); for (const x of s.items) { const li = el('li'); passItemParts(x).forEach((p, i) => { li.append((i ? ' · ' : '') + p.text); if (p.url) { const a = el('a', null, '↗'); a.href = p.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.title = p.url; li.append(' ', a); } }); ul.append(li); } d.append(ul); }
    box.append(d);
  }
  return box;
}
// Lignes d'un geste proposé : titre, puis raison et gain quand la passe les donne. PURE (server/test/automations-page.test.ts).
function proposalLines(g) {
  return { title: (g && g.title) || '', sub: [g && g.why, g && g.gain ? T('gain : ', 'gain: ') + g.gain : ''].filter(Boolean).join(' · ') };
}
function passProposalsBox(it) {
  const box = el('div', 'pdetails');
  const st = passDetails && passDetails.key === it.key ? passDetails : null;
  if (!st || st.sections === null) { box.append(loader(T('gestes proposés…', 'proposals…'))); return box; }
  (st.proposals || []).forEach((g, n) => {
    const l = proposalLines(g), row = el('div', 'psec');
    row.append(el('div', 'rtitle', l.title));
    if (l.sub) row.append(el('div', 'meta', l.sub));
    if (canWrite && !(it.auto.far && it.auto.far.down)) { const b = el('button', 'quick', it.auto.far ? T('Ouvrir une session sur ' + it.auto.far.machine, 'Open a session on ' + it.auto.far.machine) : T('Ouvrir une session', 'Open a session')); b.onclick = () => openProposal(it, n, l.title); row.append(b); }
    box.append(row);
  });
  return box;
}
// La demande qui ouvre la session d'un geste proposé : sur le poste de la passe — par le relais, avec l'identifiant
// de l'automate là-bas, quand il vit sur un autre poste. PURE (server/test/automations-page.test.ts).
function proposalAsk(a, run, n) {
  return { path: autoApi(a, '/api/automations/propose'), body: { id: autoId(a), run, n }, machine: a && a.far ? a.far.machine : null };
}
async function openProposal(it, n, title) {
  const q = proposalAsk(it.auto, it.pass.run, n);
  const where = q.machine ? T('\n\nElle s’ouvre sur le poste de la passe, « ' + q.machine + ' », et rejoint la liste d’ici.', '\n\nIt opens on the machine of the pass, "' + q.machine + '", and joins the list here.') : '';
  if (!await ask(T('Ouvrir une session sur ce geste proposé par la passe ?\n\n' + title + where + '\n\nRien n’est fait avant que tu le lui demandes dans la session.', 'Open a session on this action proposed by the pass?\n\n' + title + where + '\n\nNothing is done before you ask for it in the session.'), T('Ouvrir', 'Open'))) return;
  try { const x = await postJson(q.path, q.body); say(x.error ? T('refusé : ', 'refused: ') + x.error : T('session ouverte — elle apparaît dans quelques secondes', 'session opened — it shows up in a few seconds')); } catch { say(T('échec de la demande', 'request failed')); }
}
const passFileUrl = (it, name) => autoApi(it.auto, '/api/automations/file?id=' + encodeURIComponent(autoId(it.auto)) + '&run=' + encodeURIComponent(it.pass.run) + '&name=' + encodeURIComponent(name));
// Détail d'une passe : en-tête (automate, issue, durée, coût) ; puis la fiche de son automate (chiffres clés, frise,
// ordres), l'historique filtrable, et la passe elle-même : résumé, fichiers, conversation (en direct pendant la passe).
function renderPassDetail(it, force) {
  const main = $('main'), a = it.auto, p = it.pass;
  // Historique : demandé à la première passe ouverte de cet automate, relu quand une nouvelle passe est arrivée.
  if (!passHist || passHist.id !== a.id || (passHist.state !== 'load' && a.last && passHist.top !== a.last.run)) loadPassHistory(a);
  if (detailKey !== it.key || force) {
    if (detailKey !== it.key) { passFile = null; passFileText = null; }
    detailKey = it.key; main.replaceChildren();
    const head = el('div'); head.id = 'head'; const body = el('div'); body.id = 'body'; main.append(head, body);
    body.append(autoFicheBox(a), el('h2', null, T('Historique des passes', 'Pass history')), passHistoryBox(it, null));
    body.append(el('h2', null, it.running ? T('Passe en cours', 'Pass running') : T('Passe du ', 'Pass of ') + new Date(it.at).toLocaleString(LOCALE, { weekday:'long', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' })));
    if (p) { const card = el('div', 'rcard ' + it.look); card.append(el('div', 'rtitle', p.summary)); body.append(card); }
    if (p && (p.details || p.proposals)) {
      if (!passDetails || passDetails.key !== it.key) loadPassDetails(it);
      if (p.proposals) body.append(el('h2', null, T('Gestes proposés', 'Proposed actions')), passProposalsBox(it));
      if (p.details) body.append(el('h2', null, T('Compte rendu', 'Report')), passDetailsBox(it));
    }
    if (p && p.files && p.files.length && a.files) {
      body.append(el('h2', null, T('Fichiers de la passe', 'Pass files')));
      const fl = el('div', 'lf');
      for (const f of p.files) { const b = el('button', 'quick' + (passFile === it.key + '/' + f ? ' on' : ''), f); b.onclick = () => openPassFile(it, f); fl.append(b); }
      body.append(fl);
      if (passFile && passFile.startsWith(it.key + '/')) {
        const name = passFile.slice(it.key.length + 1);
        if (name.endsWith('.png')) { const img = el('img', 'lview'); img.src = passFileUrl(it, name); body.append(img); }
        else if (name.endsWith('.html') && passFileText !== '…') body.append(noteFrame(passFileText || ''));
        else if (passFileText === '…') body.append(loader(T('lecture…', 'loading…')));
        else body.append(el('pre', 'lview', passFileText));
      }
    }
    if (it.sessionId) { body.append(el('h2', null, T('Conversation complète', 'Full conversation')), convPane()); applyConvView(it); }
    else if (it.running) body.append(el('div', 'empty', T('Session de la passe pas encore repérée.', 'Session of the pass not found yet.')));
    else if (!(p && (p.details || (p.files && p.files.length)))) body.append(el('div', 'empty', T('Passe sans session Claude et sans compte rendu : son résumé est tout ce qu’elle dit.', 'Pass without a Claude session or report: its summary is all it says.')));
  }
  const head = $('head'); head.replaceChildren(); head.className = it.look;
  head.append(el('div', 'dtitle', it.title));
  const chip = el('span', 'chip'); chip.append(el('span', 'dot'), it.running ? T('travaille · depuis ' + ago(Date.now() - it.at), 'working · for ' + ago(Date.now() - it.at)) : (PASS_FR[p.status] || p.status) + T(' · il y a ' + ago(Date.now() - it.since), ' · ' + ago(Date.now() - it.since) + ' ago'));
  if (p && p.dryRun && p.status !== 'dry-run') chip.append(el('span', 'tag cl', T('à blanc', 'dry run')));
  head.append(chip);
  if (it.model) head.append(modelBadge(it.model));
  if (it.tokens) head.append(el('span', 'tok', T('  ·  contexte ', '  ·  context ')), ctxGauge(it.tokens));
  head.append(el('div', 'meta', [(a.icon ? a.icon + ' ' : '') + a.label, T('lancée le ', 'started ') + new Date(it.at).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }),
    p && p.minutes != null ? (p.minutes < 1 ? '< 1 min' : Math.round(p.minutes) + ' min') : null, p && p.costUsd != null ? money(p.costUsd) : null, it.sessionId].filter(Boolean).join(' · ')));
  const actions = el('div', 'actions');
  if (!it.running && it.sessionId && canWrite && !a.far) {   // la passe d'un autre poste se lit d'ici ; elle se reprend là-bas
    const b = el('button', 'primary', T('↻ Reprendre dans un onglet', '↻ Resume in a tab')); b.title = 'claude --resume ' + it.sessionId + T(' — pour l’inspecter ou la questionner ; l’automate ne la reprend pas', ' — to inspect or question it; the automation does not resume it');
    b.onclick = () => openPassConversation(it); actions.append(b);
  }
  head.append(actions);
}
async function openPassConversation(it) {
  if (!await ask(T('Rouvrir la conversation de cette passe (' + it.auto.label + ') dans un nouvel onglet (claude --resume) ?\n\nPour l’inspecter ou la questionner. L’automate ne la reprend pas.', 'Reopen the conversation of this pass (' + it.auto.label + ') in a new tab (claude --resume)?\n\nTo inspect or question it. The automation does not resume it.'), T('Rouvrir', 'Reopen'))) return;
  try { const x = await post('/api/reopen?id=' + it.sessionId); say(x.error ? T('refusé : ', 'refused: ') + x.error : T('onglet ouvert — la session apparaît dans quelques secondes', 'tab opened — the session shows up in a few seconds')); } catch { say(T('échec de la demande', 'request failed')); }
}
