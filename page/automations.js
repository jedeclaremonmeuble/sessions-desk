// AUTOMATIONS — la partie de la page propre au module « automations » : les passes des automates dans la liste, leur carte, leur détail et leurs ordres. Chargé après le cœur (app.js)
// et avant le démarrage (start.js), dans la même portée ; le serveur ne l'envoie que si le module est allumé — sinon la
// même adresse sert automations-off.js, qui définit à vide ce que le reste de la page en appelle (server/src/page-modules.ts,
// server/test/page-syntax.test.ts).

// ── Passes des AUTOMATES du poste (module « automations ») : scripts planifiés déclarés dans la configuration du
// poste. Un groupe par automate dans la liste (la passe en cours et la DERNIÈRE passe du jour qui a agi ou échoué), une carte
// par automate dans la vue d'ensemble, le détail d'une passe (résumé, fichiers, conversation). Source :
// /api/automations?since=<minuit>, relu toutes les 30 s page visible et juste après un « Lancer maintenant ».
// Les passes sans effet (quiet) n'ont pas de ligne : l'en-tête du groupe les compte et redit la dernière.
let autoData = null, autoAsked = false;
const automationsOff = () => !(data && data.modules && data.modules.automations);
async function loadAutomations() {
  if (automationsOff()) { autoData = null; return; }
  if (document.visibilityState === 'hidden' && autoData) return;
  autoAsked = true;
  try { const r = await fetch('/api/automations?since=' + midnight(), { cache:'no-store' }); autoData = r.ok ? await r.json() : null; if (data) { renderList(); renderDetail(); } } catch {}
  if (pendingPass && autoData) { const p = pendingPass; pendingPass = null; openPass(p); }
}
// automationGroups est PURE (testée par server/test/automations-page.test.ts) : vue du serveur → un groupe par
// automate et ses éléments de liste. La session sans terminal de la passe en cours (même sessionId, ou même pid) est
// ABSORBÉE par la ligne de la passe : elle ne figure plus seule dans la liste.
// Une seule passe terminée par automate : la plus récente (l'historique du jour se lit dans la carte et l'en-tête).
// `keep` : clés de passes à garder quand même (la passe sélectionnée, celle qu'un lien de notification ouvre).
// Couleur (look) : en cours = busy · passe en erreur = waiting · alerte = ask · à blanc = idle · réussie = done.
function automationGroups(autos, open, keep) {
  const look = p => p.level === 'error' ? 'waiting' : p.level === 'warn' ? 'ask' : p.status === 'dry-run' ? 'idle' : 'done';
  const groups = [], items = [], absorbed = new Set();
  for (const a of autos || []) {
    const name = (a.icon ? a.icon + ' ' : '') + a.label;
    groups.push({ key:'automation:' + a.id, title:name, states:['auto:' + a.id], auto:a });
    if (a.running) {
      const s = (open || []).find(x => x.headless && (x.sessionId === a.running.sessionId || (a.running.pid && x.pid === a.running.pid))) || null;
      if (s) absorbed.add(s.sessionId);
      items.push({ kind:'pass', key:'pass:' + a.id + ':' + a.running.run, auto:a, pass:null, running:true, look:'busy', sessionId:a.running.sessionId,
        title:name + T(' · passe en cours', ' · pass running'), at:a.running.at, since:a.running.at, model:s ? s.model || null : null, tokens:s ? s.tokens || null : null, reply:s ? s.reply || null : null });
    }
    let shown = 0;
    for (const p of a.passes || []) {
      if (a.running && p.run === a.running.run) continue;
      if (shown++ && !(keep || []).includes('pass:' + a.id + ':' + p.run)) continue;
      items.push({ kind:'pass', key:'pass:' + a.id + ':' + p.run, auto:a, pass:p, running:false, look:look(p), sessionId:p.sessionId || null,
        title:name + ' · ' + new Date(p.at).toLocaleTimeString(LOCALE, { hour:'2-digit', minute:'2-digit' }), at:p.at, since:p.at + Math.round((p.minutes || 0) * 60000) });
    }
  }
  return { groups, items, absorbed };
}
let passKeep = null;      // passe qu'un lien de notification demande d'ouvrir, gardée dans la liste même si ce n'est plus la dernière
const autoGroup = () => automationGroups(autoData ? autoData.automations : [], data ? data.sessions : [], [selected, passKeep]);
// Groupes de la liste : ceux de la page, plus un par automate, juste avant « Fermées ».
const groupList = () => { const ag = autoGroup().groups; if (!ag.length) return GROUPS; const i = GROUPS.findIndex(g => g.key === 'closed'); return GROUPS.slice(0, i).concat(ag, GROUPS.slice(i)); };
const PASS_FR = { ok:T('a agi', 'acted'), nothing:T('rien à faire', 'nothing to do'), 'dry-run':T('à blanc', 'dry run'), conflict:T('conflit', 'conflict'), rejected:T('refusée', 'rejected'), failed:T('échec', 'failed'), unknown:T('issue inconnue', 'unknown outcome') };
function passSub(it) {
  if (it.running) return [T('travaille' + (it.at ? ' depuis ' + ago(Date.now() - it.at) : ''), 'working' + (it.at ? ' for ' + ago(Date.now() - it.at) : '')), it.reply ? lastLine(it.reply) : null].filter(Boolean).join(' · ');
  const p = it.pass;
  return [p.summary, p.minutes != null ? (p.minutes < 1 ? '< 1 min' : Math.round(p.minutes) + ' min') : null, p.costUsd != null ? money(p.costUsd) : null].filter(Boolean).join(' · ');
}
// En-tête d'un groupe d'automate : passe en cours, dernière passe (et son résumé si elle était sans effet), passes
// sans effet du jour.
function autoGroupTitle(a) {
  const parts = [];
  if (a.running) parts.push(T('en cours', 'running'));
  if (a.last) parts.push(T('dernière il y a ' + ago(Date.now() - a.last.at) + (a.last.quiet ? ' : ' + a.last.summary : ''), 'last ' + ago(Date.now() - a.last.at) + ' ago' + (a.last.quiet ? ': ' + a.last.summary : '')));
  else if (!a.present) parts.push(T('historique absent', 'no history'));
  if (a.quietToday) parts.push(T(a.quietToday + ' sans effet aujourd’hui', a.quietToday + ' with no effect today'));
  return parts.length ? parts.join(' · ') : '';
}
// automationCard est PURE (testée par server/test/automations-page.test.ts) : la carte d'un automate dans la vue
// d'ensemble — couleur, résumé de la dernière passe, et les lignes « dernière passe », « prochaine », « 7 jours »,
// « dernier échec ».
function automationCard(a, now) {
  const fr = { ok:T('a agi', 'acted'), nothing:T('rien à faire', 'nothing to do'), 'dry-run':T('à blanc', 'dry run'), conflict:T('conflit', 'conflict'), rejected:T('refusée', 'rejected'), failed:T('échec', 'failed'), unknown:T('issue inconnue', 'unknown outcome') };
  const since = ms => { const m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? m + ' min' : m < 2880 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') : Math.floor(m / 1440) + T(' j', ' d'); };
  const usd = v => (Math.round(v * 100) / 100).toLocaleString(LOCALE) + ' $';
  const l = a.last, w = a.week || {};
  const look = a.running ? 'busy' : !a.present || !l ? 'idle' : l.level === 'error' ? 'waiting' : l.level === 'warn' || a.late ? 'ask' : 'done';
  const lines = [];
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
function automationSection() {
  const list = autoData ? autoData.automations : []; if (!list.length) return null;
  const box = el('div', 'qcards');
  for (const a of list) {
    const v = automationCard(a, Date.now());
    const c = el('div', 'qcard acard ' + v.look);
    const h = el('div', 'qhead'); h.append(el('b', null, v.title)); c.append(h);
    const sm = el('div', 'asum', v.summary);
    const it = a.running ? allItems().find(x => x.kind === 'pass' && x.running && x.auto.id === a.id) : a.last && allItems().find(x => x.key === 'pass:' + a.id + ':' + a.last.run);
    if (it) { sm.classList.add('lnk'); sm.title = T('Ouvrir cette passe', 'Open this pass'); sm.onclick = () => select(it.key, true); }
    c.append(sm);
    const dl = el('dl'); for (const [k, x] of v.lines) dl.append(el('dt', null, k), el('dd', null, x)); c.append(dl);
    const ob = automationOrders(a); if (ob) c.append(ob);
    box.append(c);
  }
  return box;
}
// « Lancer maintenant » : un bouton par ordre déclaré dans la configuration ; confirmation si l'ordre en demande une.
// Pendant l'envoi, le bouton cliqué tourne et ceux de l'automate sont grisés (un double clic lançait deux passes) ; une
// fois l'ordre accepté, une ligne dit qu'on attend la passe jusqu'à ce qu'elle démarre (autoOrderLine).
function automationOrders(a) {
  if (!canWrite || !a.orders || !a.orders.length) return null;
  const box = el('div', 'actions'), st = autoOrderLine(autoOrder, a, Date.now());
  for (const o of a.orders) {
    const mine = st && st.look === 'sending' && autoOrder.order === o.id;
    const b = el('button', mine ? 'sending' : null, mine ? T('Envoi…', 'Sending…') : (o.session ? '💬 ' : '▶ ') + o.label);
    b.title = o.session ? T('Ouvre une session Claude interactive, à suivre en direct : ', 'Opens an interactive Claude session, to follow live: ') + o.label : T('Lancer maintenant : ', 'Run now: ') + o.label + (a.week && a.week.costAvg != null ? T(' — coût moyen d’une passe sur 7 jours : ', ' — average cost of a pass over 7 days: ') + money(a.week.costAvg) : '');
    b.disabled = !!st && st.look !== 'late';
    b.onclick = e => { e.stopPropagation(); runAutomationOrder(a, o); };
    box.append(b);
  }
  if (st && st.look !== 'sending') { const l = el('span', 'meta aorder ' + st.look, st.text); l.dataset.auto = a.id; box.append(l); }
  return box;
}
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
function autoOrderRedraw() { if (data) { renderList(); renderDetail(true); } }
async function runAutomationOrder(a, o) {
  if (!canWrite || (autoOrder && autoOrder.phase === 'sending')) return;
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
// Notification d'échec (cloche ou notification Windows ?pass=<automate>:<passe>) : la passe, si elle est du jour.
let pendingPass = new URLSearchParams(location.search).get('pass');
function openPass(ref) {
  passKeep = 'pass:' + ref;
  const it = byKey(passKeep);
  if (!it) { say(T('passe introuvable dans la liste (d’avant minuit ?)', 'pass not found in the list (from before midnight?)')); return; }
  if (launchMode) closeLauncher();
  select(it.key, true);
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
// Compte rendu d'une passe (`details`), demandé à l'ouverture de son détail : { key, sections | null (en route) | 'err' }.
let passDetails = null;
const passOpen = new Set();                    // sections dépliées ou repliées à la main : '<clé>/<titre>'
async function loadPassDetails(it) {
  const key = it.key; passDetails = { key, sections: null };
  let v = 'err';
  try { const r = await fetch('/api/automations/details?id=' + encodeURIComponent(it.auto.id) + '&run=' + encodeURIComponent(it.pass.run), { cache:'no-store' }); if (r.ok) v = (await r.json()).sections || []; } catch { /* v = 'err' */ }
  if (passDetails && passDetails.key === key) { passDetails.sections = v; if (detailKey === key) renderDetail(true); }
}
// Titre d'une section du compte rendu : son nombre de lignes s'il y en a plusieurs. PURE (server/test/automations-page.test.ts).
function passSectionTitle(s) {
  const n = s && Array.isArray(s.items) ? s.items.length : 0;
  return (s && s.title || '') + (n > 1 ? ' · ' + n : n === 0 ? T(' · aucun', ' · none') : '');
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
    if (s.items.length) { const ul = el('ul'); for (const x of s.items) ul.append(el('li', null, x)); d.append(ul); }
    box.append(d);
  }
  return box;
}
const passFileUrl = (it, name) => '/api/automations/file?id=' + encodeURIComponent(it.auto.id) + '&run=' + encodeURIComponent(it.pass.run) + '&name=' + encodeURIComponent(name);
// Détail d'une passe : en-tête (automate, issue, durée, coût), résumé, fichiers, conversation (en direct pendant la passe).
function renderPassDetail(it, force) {
  const main = $('main'), a = it.auto, p = it.pass;
  if (detailKey !== it.key || force) {
    if (detailKey !== it.key) { passFile = null; passFileText = null; }
    detailKey = it.key; main.replaceChildren();
    const head = el('div'); head.id = 'head'; const body = el('div'); body.id = 'body'; main.append(head, body);
    if (p) { const card = el('div', 'rcard ' + it.look); card.append(el('div', 'rtitle', p.summary)); body.append(card); }
    if (p && p.details) {
      if (!passDetails || passDetails.key !== it.key) loadPassDetails(it);
      body.append(el('h2', null, T('Compte rendu', 'Report')), passDetailsBox(it));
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
  if (!it.running && it.sessionId && canWrite) {
    const b = el('button', 'primary', T('↻ Reprendre dans un onglet', '↻ Resume in a tab')); b.title = 'claude --resume ' + it.sessionId + T(' — pour l’inspecter ou la questionner ; l’automate ne la reprend pas', ' — to inspect or question it; the automation does not resume it');
    b.onclick = () => openPassConversation(it); actions.append(b);
  }
  const ob = automationOrders(a); if (ob) for (const b of [...ob.children]) actions.append(b);
  head.append(actions);
}
async function openPassConversation(it) {
  if (!await ask(T('Rouvrir la conversation de cette passe (' + it.auto.label + ') dans un nouvel onglet (claude --resume) ?\n\nPour l’inspecter ou la questionner. L’automate ne la reprend pas.', 'Reopen the conversation of this pass (' + it.auto.label + ') in a new tab (claude --resume)?\n\nTo inspect or question it. The automation does not resume it.'), T('Rouvrir', 'Reopen'))) return;
  try { const x = await post('/api/reopen?id=' + it.sessionId); say(x.error ? T('refusé : ', 'refused: ') + x.error : T('onglet ouvert — la session apparaît dans quelques secondes', 'tab opened — the session shows up in a few seconds')); } catch { say(T('échec de la demande', 'request failed')); }
}
