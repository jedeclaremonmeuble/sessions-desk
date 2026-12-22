// HEADLESS — la partie de la page propre au module « headless » : les tâches sans terminal lancées à la demande — le mode « Sans terminal » du formulaire « Nouvelle session », l'écran « Sans terminal », le détail d'une tâche et la case de la ligne des signaux. Chargé après le cœur (app.js)
// et avant le démarrage (start.js), dans la même portée ; le serveur ne l'envoie que si le module est allumé — sinon la
// même adresse sert headless-off.js, qui définit à vide ce que le reste de la page en appelle (server/src/page-modules.ts,
// server/test/page-syntax.test.ts).

// ── Tâches SANS TERMINAL (module « headless », ⚙, ?view=headless) : une consigne saisie dans le formulaire est jouée en
// `claude -p` sous les droits d'un TYPE de tâche (serveur : headless.ts). Source : /api/headless?hours=<n>, relu toutes
// les 5 s tant qu'une tâche tourne ou que l'écran est ouvert, toutes les 30 s sinon, et juste après chaque geste.
//
// UNE TÂCHE N'APPARAÎT QU'UNE FOIS. Son identifiant est celui de sa session : la session sans terminal d'une tâche est
// ABSORBÉE par sa ligne (htGroupOf) — ni dans la liste, ni dans la vue d'ensemble, ni dans « Fermées ». Une tâche
// reprise dans un terminal garde l'identifiant : cette session-là, interactive, reste une session comme les autres, et
// la ligne de la tâche y renvoie. Dans la vue d'ensemble, les tâches n'ajoutent aucune ligne : une case de la ligne des
// signaux les compte (htCell).
//
// POSTE. Tout ce qui parle au serveur prend le poste en paramètre (`host`, '' = celui-ci ; htApi) : pour l'instant seul
// ce poste lance et liste des tâches (htOffered).
let htMode = false, htData = null, htAsked = false;
let htHours = 48;         // fenêtre des « Terminées », en heures : « Voir plus » l'agrandit (30 jours au plus)
let htAt = 0, htLoading = false;
const headlessOff = () => !(data && data.modules && data.modules.headless);
const htApi = (host, path) => sx(host ? { machine: host } : null, path);
const htOffered = host => !headlessOff() && !host;
const htHostOf = t => (t && t.machine) || '';

// ── Fonctions PURES (testées par server/test/headless-page.test.ts) ──────────────────────────────────────────────────
// htSection : la section d'une tâche. « À toi » (mine) : elle bute, sa fin est à lire, ou elle a échoué (échec,
// lancement impossible, délai dépassé, interrompue), tant qu'elle n'a pas été marquée « vue ».
function htSection(t) {
  if (t.state === 'running') return 'running';
  return ['blocked', 'unread', 'failed', 'nostart', 'timeout', 'interrupted'].includes(t.state) && !t.seenAt ? 'mine' : 'done';
}
// htSections : les tâches rangées par section. « À toi » et « Terminées » : la fin la plus récente d'abord ; « En
// cours » : la plus ancienne d'abord (celle qui dure se voit).
function htSections(tasks) {
  const out = { mine: [], running: [], done: [] };
  for (const t of tasks || []) if (t && t.id) out[htSection(t)].push(t);
  const end = t => t.endedAt || t.startedAt || 0;
  out.mine.sort((a, b) => end(b) - end(a)); out.done.sort((a, b) => end(b) - end(a));
  out.running.sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
  return out;
}
// htCounts : les compteurs de l'en-tête et de la case des signaux. `since` : minuit, heure du navigateur. `failed` :
// parmi « à toi », celles qui ont échoué (rouge). `cost` : la somme des coûts connus des tâches finies depuis `since`,
// null si aucun n'est connu — une tâche en cours n'a pas de coût.
function htCounts(tasks, since) {
  const c = { running: 0, mine: 0, failed: 0, today: 0, cost: null };
  for (const t of tasks || []) {
    if (!t || !t.id) continue;
    const s = htSection(t);
    if (s === 'running') { c.running++; continue; }
    if (s === 'mine') { c.mine++; if (t.state !== 'blocked' && t.state !== 'unread') c.failed++; }
    if ((t.endedAt || 0) >= since) { c.today++; if (typeof t.costUsd === 'number') c.cost = (c.cost || 0) + t.costUsd; }
  }
  return c;
}
// htCost : le coût affiché d'une tâche. Rien tant qu'elle tourne, rien quand il n'est pas connu (arrêtée, hors délai) ;
// zéro arrondi : « < 0,01 $ ».
function htCost(t, locale) {
  if (!t || t.state === 'running' || typeof t.costUsd !== 'number') return '';
  const f = v => v.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return t.costUsd < 0.005 ? '< ' + f(0.01) + ' $' : f(Math.round(t.costUsd * 100) / 100) + ' $';
}
// htSpan : une durée en secondes, en clair.
function htSpan(seconds) {
  const s = Math.max(0, Math.round(seconds || 0));
  if (s < 60) return s + ' s';
  const m = Math.floor(s / 60);
  return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0');
}
// htLinks : ce qu'une tâche a créé (`created`) puis ses liens (`links`), prêts à afficher. Une adresse n'est gardée
// que si elle est en http(s), sans identifiants dans l'adresse ; `host` est ce que le survol montre. Ce que la tâche
// lit vient de tiers : une autre adresse (javascript:, file:, data:…) n'est jamais un lien. Un « créé » sans adresse
// sûre reste lisible, en texte (`url` nul) ; un lien sans adresse sûre disparaît.
function htLinks(t) {
  const out = [], seen = new Set();
  const add = (l, made) => {
    const label = l && typeof l.label === 'string' ? l.label.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    let u = null;
    try { u = l && typeof l.url === 'string' && l.url ? new URL(l.url.trim()) : null; } catch { u = null; }
    const ok = !!u && (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password && !!u.host;
    if (!label && !ok) return;
    if (!ok && !made) return;
    if (ok && seen.has(u.href)) return;
    if (ok) seen.add(u.href);
    out.push({ label: label || u.host, url: ok ? u.href : null, host: ok ? u.host : '', made });
  };
  for (const l of (t && t.created) || []) add(l, true);
  for (const l of (t && t.links) || []) add(l, false);
  return out;
}
// htLook : la couleur d'une tâche — en cours = busy · finie = done · bute ou à lire = ask · échec = waiting ; une fois
// vue, arrêtée ou reprise : idle.
function htLook(t) {
  if (t.state === 'running') return 'busy';
  if (t.state === 'done') return 'done';
  if (t.seenAt) return 'idle';
  if (t.state === 'blocked' || t.state === 'unread') return 'ask';
  return ['failed', 'nostart', 'timeout', 'interrupted'].includes(t.state) ? 'waiting' : 'idle';
}
// htView : ce qu'une ligne dit d'une tâche. `mark` et `word` : l'état, en pictogramme et en mot ; `kind` : le type ;
// `text` : ce qu'elle fait maintenant (dernier message de sa session), ou sa question, son résumé, son erreur ; `bad` :
// ce texte est une erreur (rouge) ; `apiError` : la sorte d'une erreur de l'API lue dans sa session, que l'appelant met
// en mots ; `span` : sa durée ; `by` : sa provenance quand elle n'est pas la page de ce poste.
function htView(t, now) {
  const word = { running:T('en cours', 'running'), done:T('finie', 'done'), blocked:T('bute', 'blocked'), unread:T('finie, à lire', 'done, to read'), failed:T('échec', 'failed'), nostart:T('lancement impossible', 'could not start'),
    stopped:T('arrêtée', 'stopped'), interrupted:T('interrompue', 'interrupted'), timeout:T('délai dépassé', 'timed out'), resumed:T('reprise dans un terminal', 'resumed in a terminal') };
  const mark = { running:'⏳', done:'✓', blocked:'❓', unread:'📄', failed:'✗', nostart:'⛔', stopped:'■', interrupted:'⚡', timeout:'⏱', resumed:'↻' };
  const from = { remote:T('lancée à distance', 'started remotely'), peer:T('lancée d’un autre poste', 'started from another machine'), local:T('lancée par un process du poste', 'started by a process of this machine') };
  const last = r => { const l = String(r || '').split('\n').map(x => x.trim()).filter(Boolean); return l.length ? l[l.length - 1].replace(/[*`#]/g, '').slice(0, 300) : ''; };
  const running = t.state === 'running', s = running ? t.session || null : null;
  const apiError = s && s.apiError ? s.apiError : null;
  const min = Math.round((t.timeoutMs || 0) / 60000);
  const text = running ? (t.stopping ? T('arrêt demandé…', 'stop requested…') : s && s.reply ? last(s.reply) : T('démarre…', 'starting…'))
    : (t.state === 'blocked' && t.question) || t.summary || t.error || (t.state === 'timeout' && min ? T('arrêtée au bout de ' + min + ' min', 'stopped after ' + min + ' min') : '');
  const kind = t.kind || {};
  return { look: htLook(t), mark: mark[t.state] || '·', word: word[t.state] || String(t.state || ''), kind: (kind.icon ? kind.icon + ' ' : '') + (kind.label || kind.id || ''),
    head: t.head || String(t.text || '').replace(/\s+/g, ' ').slice(0, 160), text, apiError,
    bad: !running && !t.summary && !!t.error || ['failed', 'nostart', 'timeout', 'interrupted'].includes(t.state),
    span: htSpan(running ? (now - t.startedAt) / 1000 : t.seconds), by: from[t.by] || '' };
}
// htActs : les gestes d'une tâche, dans l'ordre. `write` : la page peut agir ; `live` : une session interactive ouverte
// porte son identifiant (tâche reprise dans un terminal) — on y va au lieu de la rouvrir. « Arrêter » tant qu'elle
// tourne (« arrêt demandé » une fois l'ordre parti) ; « Reprendre dans un terminal » pour toute tâche finie qui a une
// conversation ; « Vu » dans « À toi » ; « Relancer ».
function htActs(t, write, live) {
  if (!t) return [];
  if (t.state === 'running') return t.stopping ? ['stopping'] : write ? ['stop'] : [];
  const out = [];
  if (live) out.push('session'); else if (write && t.state !== 'nostart') out.push('resume');
  if (write && htSection(t) === 'mine') out.push('seen');
  if (write) out.push('again');
  return out;
}
// htAgain : « Relancer » — le formulaire prérempli (même type, même consigne, même dossier, même modèle), et de quoi
// prévenir d'abord (`made`) quand la tentative précédente a déjà créé quelque chose : relancer le créerait deux fois.
function htAgain(t) {
  const made = ((t && t.created) || []).map(l => l && typeof l.label === 'string' ? l.label.trim() : '').filter(Boolean);
  return { form: { kind: (t.kind && t.kind.id) || '', text: t.text || '', cwd: t.cwd || '', model: t.model || '', notify: !!t.notify }, made };
}
// htCell : la case des tâches dans la ligne des signaux — « n en cours, m à toi ». Orange quand une tâche attend dans
// « À toi », rouge sur un échec non vu ; null quand il n'y a rien à dire (rien en cours, rien à toi).
function htCell(tasks, since) {
  const c = htCounts(tasks, since);
  if (!c.running && !c.mine) return null;
  const parts = [c.running ? T(c.running + ' en cours', c.running + ' running') : null, c.mine ? T(c.mine + ' à toi', c.mine + ' for you') : null].filter(Boolean);
  const tip = [T('Tâches sans terminal, lancées à la demande.', 'Tasks without a terminal, started on request.'),
    c.failed ? T(c.failed + (c.failed > 1 ? ' en échec, pas encore vues' : ' en échec, pas encore vue'), c.failed + ' failed, not seen yet') : null,
    c.mine > c.failed ? T((c.mine - c.failed) + (c.mine - c.failed > 1 ? ' butent ou sont à lire' : ' bute ou est à lire'), (c.mine - c.failed) + ' blocked or to read') : null,
    T('Clic : ouvrir l’écran « Sans terminal »', 'Click: open the "Without a terminal" screen')].filter(Boolean).join('\n');
  return { key: 'headless', icon: '⚙', label: T('sans terminal', 'no terminal'), big: parts.join(', '), level: c.failed ? 'waiting' : c.mine ? 'ask' : 'busy', stale: false, tip, go: { view: 'headless' } };
}
// htGroupOf : ce que la liste des sessions fait des tâches. `ids` : tous les identifiants de tâches que le serveur
// garde, anciennes comprises ; `open` : les sessions ouvertes du poste. La session SANS TERMINAL qui porte l'identifiant
// d'une tâche est absorbée par elle (`absorbed`) ; une session INTERACTIVE du même identifiant (tâche reprise dans un
// terminal) ne l'est jamais — elle reste visible, et l'élément de la tâche y renvoie (`resumed`). `ids` écarte aussi
// ces identifiants de « Fermées ». Un élément par tâche lue (`items`, clé « task:<id> ») : il ne figure dans aucun
// groupe de la liste, il sert au détail.
function htGroupOf(tasks, ids, open) {
  const all = new Set(ids || []), absorbed = new Set(), live = new Map(), auto = new Map();
  for (const t of tasks || []) if (t && t.id) all.add(t.id);
  for (const s of open || []) {
    if (!s || !all.has(s.sessionId)) continue;
    if (s.headless) { absorbed.add(s.sessionId); auto.set(s.sessionId, s); } else live.set(s.sessionId, s);
  }
  const items = (tasks || []).filter(t => t && t.id).map(t => {
    const s = auto.get(t.id) || null, k = t.kind || {};
    return { kind: 'task', key: 'task:' + t.id, task: t, running: t.state === 'running', look: htLook(t), sessionId: t.state === 'nostart' ? null : t.id,
      title: (k.icon ? k.icon + ' ' : '') + (k.label || k.id || '') + ' · ' + (t.head || ''), at: t.startedAt, since: t.endedAt || t.startedAt,
      model: (s && s.model) || t.model || null, tokens: s ? s.tokens || null : null, resumed: live.has(t.id) ? t.id : null };
  });
  return { items, absorbed, ids: all };
}
// Sous-titre d'une tâche dans une liste de la page (« Consultées récemment ») : son état, puis ce qu'elle dit.
function taskSub(it) { const v = htView(it.task, Date.now() - skew); return v.word + (v.text ? ' · ' + v.text : ''); }
// newFormMode : le formulaire « Nouvelle session » s'ouvre-t-il en mode sans terminal ? `offered` : le module est
// allumé sur le poste visé. Jamais pour une session source (copie d'une conversation, session fille). Un brouillon
// garde son mode ; une demande explicite (`want` : « ＋ Nouvelle tâche », « Relancer ») l'impose ; un formulaire
// prérempli ou dans un dossier imposé reste dans un terminal ; sinon, le mode retenu la dernière fois (`kept`).
function newFormMode(offered, fork, prefill, cwd, want, kept) {
  if (!offered || fork) return false;
  if (prefill && prefill.draft) return !!prefill.draft.headless;
  if (want) return true;
  if (prefill || cwd) return false;
  return kept === 'headless';
}
// htDraft : le brouillon d'un formulaire en mode sans terminal, tel que /api/draft-save le garde — le mode
// (`headless`), le type (`kind`), la consigne, le dossier, le modèle, « me prévenir ».
function htDraft(f, id) {
  return { id: id || '', cwd: f.cwd || '', host: f.host || '', prompt: f.text || '', model: f.model || '', branch: '', forkFrom: '', forkTitle: '', tags: [], attachments: [],
    headless: true, kind: f.kind || '', notify: !!f.notify };
}
// htKindPick : le type choisi dans le formulaire — celui demandé s'il est proposé, sinon le premier.
function htKindPick(kinds, want) {
  const l = kinds || [];
  return l.find(k => k.id === want) || l[0] || null;
}

// ── Lecture ──────────────────────────────────────────────────────────────────────────────────────────────────────────
let htPending = new URLSearchParams(location.search).get('task');   // ?task=<id> (notification) : ouverte une fois la liste lue
async function loadHeadless(force) {
  if (headlessOff()) { htData = null; return; }
  if (document.visibilityState === 'hidden' && htData && !force) return;
  // Rien ne tourne et rien n'est regardé : une lecture toutes les 30 s suffit.
  const watched = htMode || (selected && /^task:/.test(selected)) || (htData && (htData.tasks || []).some(t => t.state === 'running'));
  if (!force && htData && !watched && Date.now() - htAt < 30000) return;
  if (htLoading) return;
  htLoading = true; htAsked = true;
  try {
    const r = await fetch(htApi('', '/api/headless?hours=' + htHours), { cache:'no-store' });
    if (r.ok) htData = await r.json();
  } catch { /* le dernier relevé reste */ }
  htLoading = false; htAt = Date.now();
  if (!data) return;
  htBadge();
  renderList();                                                 // la liste aussi : une session absorbée la quitte
  if (newMode && htNew && !$('nf-kinds')) renderDetail(true);   // formulaire ouvert avant la première lecture
  else if (htMode) renderHeadless(); else renderDetail();
  try { renderSignals(); renderStatus(); } catch (e) { console.log('[sessions] signaux :', e); }
  if (htPending && htData) { const id = htPending; htPending = null; openTask(id); }
}
const htTasks = () => (htData && htData.tasks) || [];
const htGroup = () => headlessOff() || !htData ? { items: [], absorbed: new Set(), ids: new Set() } : htGroupOf(htData.tasks, htData.ids, data ? data.sessions : []);
const headlessCell = () => headlessOff() || !htData ? null : htCell(htData.tasks, midnight());
// Le bouton ⚙ de la barre : montré quand le module est allumé, avec le nombre de tâches « à toi ».
function htBadge() {
  const b = $('headbtn'), n = $('headn'); if (!b || !n) return;
  const c = htCounts(htTasks(), midnight());
  n.textContent = c.mine ? String(c.mine) : ''; n.className = 'badge' + (c.failed ? ' red' : '');
}
// Un message de la page suivi d'un lien (« Tâche lancée — voir sa ligne ») : dans la ligne d'état et dans le message
// du bas de l'écran.
function htSay(text, link, go) {
  say(text);
  for (const box of [$('live'), document.querySelector('#toast .tt')]) {
    if (!box || box.textContent !== text) continue;
    const a = el('a', 'htlnk', link); a.href = '#'; a.onclick = e => { e.preventDefault(); go(); };
    box.append(' — ', a);
  }
}

// ── Écran « Sans terminal » ──────────────────────────────────────────────────────────────────────────────────────────
let htFlash = null;                    // tâche dont la ligne est mise en avant à la prochaine ouverture de l'écran
const htFolded = new Map();            // sections repliées ou dépliées à la main : nom → ouverte ?
function openHeadless() {
  if (headlessOff()) return;
  findMode = false; newMode = false; bcMode = false; boardMode = false; mosaicMode = false; launchMode = false; deployMode = false; envsMode = false; wtMode = false; histMode = false; memMode = false; hostsMode = false; cfgMode = false; pointsMode = false; reviewMode = false; chatsMode = false; notionMode = false;
  selected = null; sessionStorage.removeItem('cc.sel'); htMode = true; setPane(true);
  renderList(); renderDetail(true); loadHeadless(true);
}
function closeHeadless() { htMode = false; setPane(false); renderDetail(true); }
// La tâche `id` : son détail si elle est dans la liste lue, sinon l'écran.
function openTask(id) {
  if (headlessOff()) return;
  const it = byKey('task:' + id);
  if (it) select(it.key, true); else { htFlash = id; openHeadless(); }
}
// La ligne de la tâche `id` sur l'écran, mise en avant.
function openTaskRow(id) { htFlash = id; openHeadless(); }
// Les liens d'une tâche : un « créé » en tête (→), puis ses liens. Nouvel onglet, sans rien transmettre à la page
// ouverte ; l'hôte se lit au survol.
function htLinkEls(t) {
  return htLinks(t).map(l => {
    if (!l.url) return el('span', 'htmade', '→ ' + l.label);
    const a = el('a', l.made ? 'htmade' : null, (l.made ? '→ ' : '') + l.label);
    a.href = l.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.title = l.host + '\n' + l.url;
    a.onclick = e => e.stopPropagation();
    return a;
  });
}
const htByText = by => ({ page:T('la page de ce poste', 'the page of this machine'), remote:T('à distance, par le relais', 'remotely, through the relay'), peer:T('un autre de tes postes', 'another of your machines'), local:T('un process de ce poste, sans navigateur (script ou session)', 'a process of this machine, without a browser (script or session)') })[by] || by || '';
// Les boutons d'une tâche. `short` : sur une ligne de l'écran (libellés courts).
function htActEls(t, short) {
  const live = htGroup().items.find(x => x.task.id === t.id), acts = htActs(t, canWrite, !!(live && live.resumed)), out = [];
  for (const a of acts) {
    if (a === 'stopping') { out.push(el('span', 'meta htstopping', T('arrêt demandé…', 'stop requested…'))); continue; }
    const b = el('button', a === 'seen' ? 'aseen' : a === 'resume' && !short ? 'primary' : null,
      a === 'stop' ? T('■ Arrêter', '■ Stop') : a === 'seen' ? T('✓ Vu', '✓ Seen') : a === 'again' ? T('↺ Relancer', '↺ Run again')
      : a === 'session' ? T('→ Session ouverte', '→ Open session') : short ? T('↻ Reprendre', '↻ Resume') : T('↻ Reprendre dans un terminal', '↻ Resume in a terminal'));
    b.type = 'button';
    b.title = a === 'stop' ? T('Arrête cette tâche : son process et ce qu’il a lancé. Rien d’autre n’est arrêté.', 'Stops this task: its process and what it started. Nothing else is stopped.')
      : a === 'seen' ? T('Ne plus ranger cette tâche dans « À toi »', 'Stop listing this task under "For you"')
      : a === 'again' ? T('Ouvre le formulaire prérempli : même type, même consigne, même dossier. Rien n’est lancé sans toi.', 'Opens the form prefilled: same kind, same instruction, same folder. Nothing starts without you.')
      : a === 'session' ? T('Cette tâche a été reprise dans un terminal : ouvrir cette session', 'This task was resumed in a terminal: open that session')
      : 'claude --resume ' + t.id + T(' — rouvre sa conversation dans un onglet de terminal, pour lui répondre ou la poursuivre', ' — reopens its conversation in a terminal tab, to answer it or carry on');
    b.onclick = e => { e.stopPropagation(); if (a === 'stop') htStop(t); else if (a === 'seen') htSeen(t); else if (a === 'again') htRunAgain(t); else if (a === 'session') select(t.id, true); else htResume(t); };
    out.push(b);
  }
  return out;
}
function htRowEl(t, now) {
  const v = htView(t, now), r = el('div', 'htrow ' + v.look + (htFlash === t.id ? ' flash' : '')); r.dataset.task = t.id;
  r.onclick = () => select('task:' + t.id, true);
  r.title = T('Ouvrir le détail de cette tâche : consigne, compte rendu, conversation', 'Open the detail of this task: instruction, report, conversation');
  const l1 = el('div', 'htl1'), st = el('span', 'htst'); st.append(el('span', 'htmk', v.mark), ' ' + v.word);
  const hd = el('span', 'hthd', v.head ? '« ' + v.head + ' »' : ''); hd.title = t.text || '';
  const cost = htCost(t, LOCALE);
  l1.append(st, el('b', 'htkind', v.kind), hd, el('span', 'htmeta', [v.span, cost, v.by].filter(Boolean).join(' · ')));
  const acts = el('span', 'htacts'); acts.append(...htActEls(t, true)); if (acts.childNodes.length) l1.append(acts);
  r.append(l1);
  const l2 = el('div', 'htl2');
  if (v.apiError) l2.append(el('span', 'htnow bad', '⛔ ' + blockedLabel(v.apiError)));
  else if (v.text) { const x = el('span', 'htnow' + (v.bad ? ' bad' : ''), v.text); x.title = v.text; l2.append(x); }
  l2.append(...htLinkEls(t));
  if (l2.childNodes.length) r.append(l2);
  return r;
}
function renderHeadless(force) {
  const main = $('main'), D = htData, now = Date.now() - skew;
  const sig = JSON.stringify([D ? D.tasks : null, D ? [D.canRun, D.why] : null, Math.floor(now / 30000), htHours, canWrite, htFlash, (data ? data.sessions : []).filter(s => !s.headless && D && (D.ids || []).includes(s.sessionId)).map(s => s.sessionId)]);
  if (detailKey === '__headless__' && !force && renderHeadless.sig === sig) return;
  renderHeadless.sig = sig; detailKey = '__headless__';
  const keepScroll = main.scrollTop; main.replaceChildren();
  const top = el('div', 'httop'); top.append(el('div', 'dtitle', T('Sans terminal', 'Without a terminal')));
  if (canWrite) {
    const nb = el('button', 'primary', T('＋ Nouvelle tâche', '＋ New task')); nb.type = 'button';
    nb.title = T('Ouvre le formulaire « Nouvelle session » en mode sans terminal', 'Opens the "New session" form in the mode without a terminal');
    nb.onclick = () => openTaskForm(null, true); top.append(nb);
  }
  main.append(top, el('div', 'meta', T('Les tâches lancées à la demande : une consigne, un type qui fixe ce qu’elle peut faire, aucun onglet. Personne n’approuve rien en route ; une tâche qui bute s’arrête et le dit ici.', 'Tasks started on request: an instruction, a kind that sets what it may do, no tab. Nobody approves anything on the way; a task that gets stuck stops and says so here.')));
  if (!D) { main.append(loader(null, true)); return; }
  if (!D.canRun && D.why) main.append(el('div', 'banner', D.why));
  const S = htSections(D.tasks), c = htCounts(D.tasks, midnight());
  const tiles = el('div', 'tiles'), tile = (look, big, text) => { const x = el('div', 'tile ' + look); x.append(el('b', null, big), el('span', null, text)); tiles.append(x); };
  tile(c.running ? 'busy' : 'idle', c.running, T('en cours', 'running'));
  tile(c.failed ? 'waiting' : c.mine ? 'ask' : 'idle', c.mine, T('à toi', 'for you'));
  tile(c.today ? 'done' : 'idle', c.today, T(c.today > 1 ? 'finies aujourd’hui' : 'finie aujourd’hui', 'finished today'));
  if (c.cost != null) tile('idle', htCost({ state: 'done', costUsd: c.cost }, LOCALE), T('coût du jour', 'cost today'));
  main.append(tiles);
  const narrow = typeof matchMedia === 'function' && matchMedia('(max-width: 820px)').matches;
  const section = (name, title, rows, empty, foot) => {
    const d = el('details', 'htsec ' + name);
    // « À toi » reste dépliée ; au téléphone, « Terminées » s'ouvre repliée. Un choix fait à la main est gardé.
    d.open = name === 'mine' ? true : htFolded.has(name) ? htFolded.get(name) : !(narrow && name === 'done');
    const sm = el('summary', null, title); sm.append(el('span', 'n', rows.length)); d.append(sm);
    if (name === 'mine') sm.onclick = e => e.preventDefault(); else d.ontoggle = () => htFolded.set(name, d.open);
    const box = el('div', 'htrows');
    if (rows.length) for (const t of rows) box.append(htRowEl(t, now)); else box.append(el('div', 'meta htnone', empty));
    if (foot) box.append(foot);
    d.append(box); main.append(d);
  };
  section('mine', T('À toi', 'For you'), S.mine, T('rien ne t’attend', 'nothing waits for you'));
  section('running', T('En cours', 'Running'), S.running, T('aucune tâche en cours', 'no task running'));
  const days = Math.round(htHours / 24), more = htHours < 720 ? el('button', 'quick htmore', T('Voir plus', 'Show more')) : null;
  if (more) { more.type = 'button'; more.title = T('Remonter plus loin : ' + (htHours < 168 ? '7 jours' : '30 jours'), 'Go further back: ' + (htHours < 168 ? '7 days' : '30 days')); more.onclick = () => { htHours = htHours < 168 ? 168 : 720; loadHeadless(true); }; }
  section('done', T('Terminées', 'Finished') + ' · ' + (htHours <= 48 ? '48 h' : days + T(' j', ' d')), S.done, T('aucune tâche terminée sur cette période', 'no finished task in this period'), more);
  main.scrollTop = keepScroll;
  if (htFlash) { const id = htFlash; htFlash = null; const r = main.querySelector('.htrow.flash'); if (r && r.dataset.task === id) r.scrollIntoView({ block: 'center' }); }
}

// ── Gestes ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// Une demande au serveur du poste de la tâche ; dit le refus, relit la liste.
async function htPost(t, op, ok) {
  if (!canWrite) return false;
  let x; try { x = await postJson(htApi(htHostOf(t), '/api/headless/' + op), { id: t.id }); } catch { x = { error: T('échec de la demande', 'request failed') }; }
  if (x && x.error) say(T('refusé : ', 'refused: ') + x.error); else if (ok) say(ok);
  await loadHeadless(true);
  return !(x && x.error);
}
async function htStop(t) {
  if (!await ask(T('Arrêter cette tâche ?\n\n', 'Stop this task?\n\n') + htView(t, Date.now() - skew).kind + ' — « ' + (t.head || '') + ' »' + T('\n\nSon process est arrêté tout de suite. Ce qu’elle a déjà fait reste fait.', '\n\nIts process is stopped right away. What it already did stays done.'), T('Arrêter', 'Stop'), true)) return;
  await htPost(t, 'stop', T('arrêt demandé…', 'stop requested…'));
}
function htSeen(t) { return htPost(t, 'seen', null); }
async function htResume(t) {
  if (!await ask(T('Reprendre cette tâche dans un terminal ?\n\nSa conversation est rouverte dans un nouvel onglet (claude --resume), sur ce poste : tu peux lui répondre ou la poursuivre. La tâche dira « reprise dans un terminal ».', 'Resume this task in a terminal?\n\nIts conversation is reopened in a new tab (claude --resume), on this machine: you can answer it or carry on. The task will read "resumed in a terminal".'), T('Reprendre', 'Resume'))) return;
  await htPost(t, 'resume', T('onglet ouvert — la session apparaît dans quelques secondes', 'tab opened — the session shows up in a few seconds'));
}
async function htRunAgain(t) {
  const a = htAgain(t);
  if (a.made.length && !await ask(T('Relancer cette tâche ?\n\nLa tentative précédente a déjà créé : ' + a.made.join(', ') + '.\nLa relancer peut le créer une seconde fois : vérifie d’abord ce qui existe.', 'Run this task again?\n\nThe previous attempt already created: ' + a.made.join(', ') + '.\nRunning it again may create it a second time: check what exists first.'), T('Relancer quand même', 'Run it again anyway'), true)) return;
  openTaskForm(a.form, htMode);
}

// ── Détail d'une tâche ───────────────────────────────────────────────────────────────────────────────────────────────
let htReport = null;      // compte rendu de la tâche affichée : { id, at, text } — text : null (en route), false (illisible), sinon le texte
let htFile = null;        // fichier de la tâche affiché : { key, name, text }
const htFileUrl = (t, name) => htApi(htHostOf(t), '/api/headless/file?id=' + encodeURIComponent(t.id) + '&name=' + encodeURIComponent(name));
async function htLoadReport(t) {
  const mine = htReport = { id: t.id, at: t.endedAt, text: null };
  let v = false; try { const r = await fetch(htFileUrl(t, 'report.md'), { cache:'no-store' }); if (r.ok) v = await r.text(); } catch { /* illisible */ }
  if (htReport === mine) { mine.text = v; if (detailKey === 'task:' + t.id) renderDetail(true); }
}
async function htOpenFile(it, name) {
  if (htFile && htFile.key === it.key && htFile.name === name) { htFile = null; return renderDetail(true); }
  const mine = htFile = { key: it.key, name, text: name.toLowerCase().endsWith('.png') ? '' : null }; renderDetail(true);
  if (mine.text !== null) return;
  let v; try { const r = await fetch(htFileUrl(it.task, name), { cache:'no-store' }); v = r.ok ? await r.text() : T('(illisible : ' + r.status + ')', '(unreadable: ' + r.status + ')'); } catch { v = T('(illisible)', '(unreadable)'); }
  if (htFile === mine) { mine.text = v; renderDetail(true); }
}
// « Ce type peut » : d'abord la liste d'outils que le serveur tire des options du type (c'est elle qui fait foi), puis
// le texte écrit par celui qui a déclaré le type.
function htCanBox(k) {
  const box = el('div', 'htcan');
  if (!k) { box.append(el('span', 'meta', T('ce type n’est plus déclaré sur ce poste', 'this kind is no longer declared on this machine'))); return box; }
  const tl = el('div', 'httools');
  for (const x of k.tools || []) tl.append(el('code', null, x));
  if (!(k.tools || []).length) tl.append(el('span', 'meta', T('aucun outil annoncé', 'no tool announced')));
  box.append(tl);
  if (k.can) box.append(el('div', 'htcant', k.can));
  return box;
}
function renderTaskDetail(it, force) {
  const main = $('main'), t = it.task, now = Date.now() - skew, v = htView(t, now), K = htData ? (htData.kinds || []).find(k => k.id === (t.kind && t.kind.id)) || null : null;
  const sig = JSON.stringify([t.state, t.stopping, t.endedAt, t.seenAt, t.resumedAt, t.summary, t.question, t.error, t.files, t.created, t.links, it.resumed, canWrite, K]);
  if (detailKey !== it.key || force || renderTaskDetail.sig !== sig) {
    if (detailKey !== it.key) htFile = null;
    renderTaskDetail.sig = sig; detailKey = it.key; main.replaceChildren();
    const head = el('div'); head.id = 'head'; const body = el('div'); body.id = 'body'; main.append(head, body);
    if (t.question) { const q = el('div', 'rcard ask'); q.append(el('div', 'rtitle', T('Elle bute : ', 'It is stuck: ') + t.question), el('div', 'rline', T('Personne ne lui répond d’ici : « Reprendre dans un terminal » rouvre sa conversation pour lui répondre.', 'Nobody answers it from here: "Resume in a terminal" reopens its conversation so you can answer.'))); body.append(q); }
    if (t.error) { const e = el('div', 'rcard waiting'); e.append(el('div', 'rtitle', T('Erreur', 'Error')), el('div', 'rline', t.error)); body.append(e); }
    const links = htLinkEls(t);
    if (t.summary || links.length) {
      const card = el('div', 'rcard ' + v.look); if (t.summary) card.append(el('div', 'rtitle', t.summary));
      if (links.length) { const ll = el('div', 'htl2'); ll.append(...links); card.append(ll); }
      body.append(card);
    }
    body.append(el('h2', null, T('Consigne', 'Instruction')), el('pre', 'lview httext', t.text || ''));
    const dl = el('dl', 'htfacts'), fact = (k, x) => { const dd = el('dd'); dd.append(x); dl.append(el('dt', null, k), dd); };
    fact(T('Type', 'Kind'), v.kind);
    fact(T('Ce type peut', 'This kind may'), htCanBox(K));
    fact(T('Dossier', 'Folder'), t.cwd || '—');
    if (t.model) fact(T('Modèle', 'Model'), t.model);
    fact(T('Lancée par', 'Started by'), htByText(t.by));
    if (t.denials) fact(T('Refus', 'Denials'), T(t.denials + (t.denials > 1 ? ' outils refusés' : ' outil refusé') + ' en route : le type ne les permet pas', t.denials + ' tool call(s) denied on the way: the kind does not allow them'));
    if (t.notify) fact(T('Avis', 'Notice'), T('prévient à la fin', 'notifies at the end'));
    body.append(dl);
    const files = t.files || [];
    if (files.includes('report.md')) {
      if (!htReport || htReport.id !== t.id || htReport.at !== t.endedAt) htLoadReport(t);
      body.append(el('h2', null, T('Compte rendu', 'Report')));
      const r = htReport && htReport.id === t.id ? htReport.text : null;
      if (r === null) body.append(loader(T('compte rendu…', 'report…'))); else if (r === false) body.append(el('div', 'empty', T('Compte rendu illisible.', 'Report unreadable.')));
      else { const w = el('div', 'htreport'); w.append(mdRender({ t: r })); body.append(w); }
    }
    const others = files.filter(f => f !== 'report.md');
    if (others.length) {
      body.append(el('h2', null, T('Fichiers', 'Files')));
      const fl = el('div', 'lf');
      for (const f of others) { const b = el('button', 'quick' + (htFile && htFile.key === it.key && htFile.name === f ? ' on' : ''), f); b.onclick = () => htOpenFile(it, f); fl.append(b); }
      body.append(fl);
      if (htFile && htFile.key === it.key && others.includes(htFile.name)) {
        if (htFile.name.toLowerCase().endsWith('.png')) { const img = el('img', 'lview'); img.src = htFileUrl(t, htFile.name); body.append(img); }
        else if (htFile.text === null) body.append(loader(T('lecture…', 'loading…')));
        else body.append(el('pre', 'lview', htFile.text));
      }
    }
    if (it.sessionId) { body.append(el('h2', null, it.running ? T('Conversation, en direct', 'Conversation, live') : T('Conversation', 'Conversation')), convPane()); applyConvView(it); }
    else body.append(el('div', 'empty', T('Cette tâche n’est jamais partie : il n’y a pas de conversation.', 'This task never started: there is no conversation.')));
  }
  const head = $('head'); head.replaceChildren(); head.className = v.look;
  const back = el('button', 'quick htback', T('← Sans terminal', '← Without a terminal')); back.type = 'button'; back.onclick = () => openTaskRow(t.id);
  back.title = T('Revenir à l’écran « Sans terminal », sur la ligne de cette tâche', 'Back to the "Without a terminal" screen, on the row of this task');
  head.append(back, el('div', 'dtitle', v.kind + (v.head ? ' · ' + v.head : '')));
  const chip = el('span', 'chip'); chip.append(el('span', 'dot'), v.mark + ' ' + v.word + (it.running ? T(' · depuis ', ' · for ') + v.span : t.endedAt ? T(' · il y a ' + ago(now - t.endedAt), ' · ' + ago(now - t.endedAt) + ' ago') : ''));
  head.append(chip);
  if (it.model) head.append(modelBadge(it.model));
  if (it.tokens) head.append(el('span', 'tok', T('  ·  contexte ', '  ·  context ')), ctxGauge(it.tokens));
  const live = it.running ? (v.apiError ? '⛔ ' + blockedLabel(v.apiError) : v.text) : '';
  if (live) head.append(el('div', 'meta htlive' + (v.apiError ? ' bad' : ''), live));
  head.append(el('div', 'meta', [T('lancée le ', 'started ') + new Date(t.startedAt).toLocaleString(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }), it.running ? null : v.span, htCost(t, LOCALE), v.by, t.id].filter(Boolean).join(' · ')));
  if (t.state === 'resumed') head.append(el('div', 'banner', it.resumed ? T('Reprise dans un terminal : la conversation continue dans la session ouverte du même identifiant.', 'Resumed in a terminal: the conversation carries on in the open session of the same id.') : T('Reprise dans un terminal ; cette session est fermée depuis. « Reprendre dans un terminal » la rouvre.', 'Resumed in a terminal; that session has been closed since. "Resume in a terminal" reopens it.')));
  const actions = el('div', 'actions'); actions.append(...htActEls(t, false)); head.append(actions);
}

// ── Formulaire « Nouvelle session », mode sans terminal ──────────────────────────────────────────────────────────────
// Un choix en tête du formulaire : « Dans un terminal | Sans terminal », montré quand le module est allumé sur le poste
// visé, retenu d'une fois sur l'autre (par poste, dans ce navigateur). Sans terminal : le type, la consigne, le dossier
// si le type le permet, le modèle, « me prévenir », et ce que le type peut faire ; rien de ce qui ne vaut que pour un
// terminal (branche, session source, pièces jointes, tags, classe de tâche).
let htNew = false;        // le formulaire ouvert est en mode sans terminal
let htWant = null;        // ce que le prochain formulaire doit porter : { form, back } (« ＋ Nouvelle tâche », « Relancer »)
let htForm = null;        // le formulaire affiché : { host, kind, text, cwd, model, notify, error, back }
let htDirs = null;        // dossiers proposés par le poste du formulaire : { host, list } — list nul : en route
const htKeptKey = host => 'cc.newmode' + (host ? ':' + host : '');
const htKept = host => { try { return localStorage.getItem(htKeptKey(host)) || ''; } catch { return ''; } };
const htKeep = (host, on) => { try { if (on) localStorage.setItem(htKeptKey(host), 'headless'); else localStorage.removeItem(htKeptKey(host)); } catch {} };
const htKeptKind = () => { try { return localStorage.getItem('cc.htkind') || ''; } catch { return ''; } };
// Les types proposés par un poste, et ceux que son réglage a refusés. Pour l'instant : ce poste seulement.
const htKinds = host => (!host && htData ? htData.kinds || [] : []);
const htRefused = host => (!host && htData ? htData.refused || [] : []);
// Appelé par openNew : dans quel mode s'ouvre le formulaire, et avec quoi.
function htNewInit(fork, prefill, cwd, host) {
  const want = htWant; htWant = null;
  const d = prefill && prefill.draft ? prefill.draft : null;
  htNew = newFormMode(htOffered(host), fork, prefill, cwd, want, htKept(host));
  const f = want && want.form ? want.form : d ? { kind: d.kind || '', text: d.prompt || '', cwd: d.cwd || '', model: d.model || '', notify: !!d.notify } : null;
  htForm = htNew ? { host: host || '', kind: f ? f.kind : htKeptKind(), text: f ? f.text : '', cwd: f ? f.cwd : '', model: f ? f.model : '', notify: f ? !!f.notify : false, error: '', back: !!(want && want.back) } : null;
  htDirs = null;
}
const htNewOn = () => htNew && !!htForm;
// « ＋ Nouvelle tâche » et « Relancer » : le formulaire, en mode sans terminal. `back` : revenir à l'écran après le lancement.
function openTaskForm(form, back) { if (headlessOff()) return; htWant = { form: form || null, back: !!back }; openNew(); }
// Le choix du mode, en tête du formulaire. Absent quand le module n'est pas allumé sur le poste visé, ou pour une
// session source (sa conversation se copie dans un terminal).
function htModeBar() {
  if (headlessOff() || newFork) return null;
  const bar = el('div', 'htmode'); bar.id = 'nf-mode'; bar.setAttribute('role', 'radiogroup'); bar.setAttribute('aria-label', T('Mode de la session', 'Mode of the session'));
  bar.hidden = !htOffered(newHost);
  for (const [on, lab, tip] of [[false, T('Dans un terminal', 'In a terminal'), T('Une session interactive, dans un onglet de terminal : tu la suis et tu lui réponds', 'An interactive session, in a terminal tab: you follow it and answer it')],
    [true, T('Sans terminal', 'Without a terminal'), T('Une tâche sans onglet : une consigne, un type qui fixe ses droits, un compte rendu à la fin', 'A task without a tab: an instruction, a kind that sets its rights, a report at the end')]]) {
    const b = el('button', htNew === on ? 'sel' : null, lab); b.type = 'button'; b.title = tip; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(htNew === on));
    b.onclick = () => htSetMode(on); bar.append(b);
  }
  return bar;
}
// Le poste du formulaire a changé : le choix du mode n'est offert que là où le module est allumé.
function htModeSync() { const b = $('nf-mode'); if (b) b.hidden = !htOffered(newHost); }
function htSetMode(on) {
  if (on === htNew || launching) return;
  if (htNew) htFormRead();
  const pr = $('nf-prompt'), text = htNew && htForm ? htForm.text : pr ? pr.value : '', cw = $('nf-cwd');
  htKeep(newHost, on);
  if (on) {
    htForm = { host: newHost || '', kind: htKeptKind(), text, cwd: cw && !cw.disabled ? cw.value : '', model: '', notify: false, error: '', back: false };
    htNew = true; htDirs = null; renderDetail(true);
  } else {
    htNew = false; htForm = null; renderDetail(true);
    const p = $('nf-prompt'); if (p && p.value !== text) { p.value = text; p.dispatchEvent(new Event('input')); }
  }
}
// Ce que les champs portent, remis dans htForm avant tout redessin ou envoi.
function htFormRead() {
  const F = htForm; if (!F) return;
  const pr = $('nf-prompt'), cw = $('nf-cwd'), mo = $('nf-model'), nt = $('nf-notify');
  if (pr) F.text = pr.value;
  if (cw && !cw.disabled) F.cwd = cw.value;
  if (mo) F.model = mo.value;
  if (nt) F.notify = nt.checked;
}
async function htLoadDirs(host) {
  const mine = htDirs = { host, list: null };
  let list = []; try { const r = await (await fetch(htApi(host, '/api/folders'), { cache:'no-store' })).json(); list = r.folders || []; } catch { /* aucun dossier proposé */ }
  if (htDirs !== mine) return;
  mine.list = list;
  if (newMode && htNewOn() && htForm.host === host && $('nf-kinds')) { htFormRead(); renderDetail(true); }
}
function htRenderNew() {
  detailKey = '__new__'; const main = $('main'), F = htForm, D = htData, draft = newPrefill && newPrefill.draft;
  const focus = document.activeElement && document.activeElement.id === 'nf-prompt' ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  main.replaceChildren();
  main.append(el('div', 'dtitle', draft ? T('Brouillon — ', 'Draft — ') + newPrefill.title : T('Nouvelle tâche sans terminal', 'New task without a terminal')),
    el('div', 'meta', (draft ? T('Enregistré il y a ' + ago(Date.now() - draft.updatedAt) + '. ', 'Saved ' + ago(Date.now() - draft.updatedAt) + ' ago. ') : '') + T('Part tout de suite, sans onglet de terminal. Personne n’approuve rien en route : le type choisi fixe ce qu’elle peut faire. Elle se suit sur l’écran « Sans terminal ».', 'Starts right away, with no terminal tab. Nobody approves anything on the way: the chosen kind sets what it may do. Follow it on the "Without a terminal" screen.')));
  const mb = htModeBar(); if (mb) main.append(mb);
  if (!D) { main.append(loader(T('types de tâche…', 'task kinds…'), true)); if (!htLoading) loadHeadless(true); return; }
  const kinds = htKinds(F.host), K = htKindPick(kinds, F.kind); if (K) F.kind = K.id;
  const f = el('div'); f.id = 'newform'; f.classList.add('htform');
  // Types, en puces : icône et libellé. Les types refusés à la lecture du réglage se lisent dessous, discrètement.
  const kb = el('div', 'htkinds'); kb.id = 'nf-kinds'; kb.setAttribute('role', 'radiogroup'); kb.setAttribute('aria-label', T('Type de tâche', 'Kind of task'));
  for (const k of kinds) {
    const b = el('button', K && k.id === K.id ? 'sel' : null, (k.icon ? k.icon + ' ' : '') + k.label); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(!!K && k.id === K.id));
    b.title = [k.can, (k.tools || []).join('\n')].filter(Boolean).join('\n\n');
    b.onclick = () => { htFormRead(); F.kind = k.id; F.model = ''; F.error = ''; try { localStorage.setItem('cc.htkind', k.id); } catch {} renderDetail(true); };
    kb.append(b);
  }
  if (!kinds.length) kb.append(el('span', 'meta', T('aucun type de tâche proposé sur ce poste', 'no kind of task offered on this machine')));
  f.append(el('label', null, T('Type', 'Kind')), kb);
  const ref = htRefused(F.host);
  if (ref.length) { const h = el('div', 'hint htrefused'); h.append(T('Types écartés à la lecture du réglage : ', 'Kinds set aside when the setting was read: ')); ref.forEach((r, i) => { const x = el('span', null, (i ? ' ; ' : '') + r.id + ' — ' + r.why); h.append(x); }); f.append(h); }
  const pr = el('textarea'); pr.id = 'nf-prompt'; pr.maxLength = 20000; pr.spellcheck = true; pr.value = F.text; pr.rows = 6;
  pr.placeholder = T('Ce que la tâche doit faire, en entier : personne ne lui répondra en route', 'What the task must do, in full: nobody will answer it on the way');
  f.append(el('label', null, T('Consigne', 'Instruction')), pr);
  // Poste : seul celui-ci lance des tâches pour l'instant ; le champ reviendra avec les autres postes (F.host).
  if (K && K.cwdChoice) {
    const cw = el('select'); cw.id = 'nf-cwd';
    if (!htDirs || htDirs.host !== F.host) htLoadDirs(F.host);
    const list = htDirs && htDirs.host === F.host ? htDirs.list : null;
    if (list === null) { cw.append(el('option', null, T('chargement des dossiers…', 'loading folders…'))); cw.disabled = true; }
    else {
      if (!K.builtin) { const o = el('option', null, T('— le dossier du type —', '— the folder of the kind —')); o.value = ''; cw.append(o); }
      for (const d of list) {
        const o = el('option', null, (d.declared ? '★ ' : '') + (short(d.path) || d.path) + (d.untrusted ? '   ·   ⚠ ' + T('non approuvé dans Claude Code', 'not trusted in Claude Code') : '')); o.value = d.path; o.title = d.path;
        if (d.untrusted) o.disabled = true;      // `claude -p` saute le dialogue de confiance : le serveur refuse ce dossier
        cw.append(o);
      }
      const want = (F.cwd || (K.builtin ? localStorage.getItem('cc.newcwd') || '' : '')).replace(/[\\/]+$/, '').toLowerCase();
      const same = [...cw.options].find(o => !o.disabled && o.value.toLowerCase() === want);
      if (same) cw.value = same.value; else if (K.builtin) { const first = [...cw.options].find(o => !o.disabled); if (first) cw.value = first.value; }
      if (!cw.options.length) { cw.append(el('option', null, T('aucun dossier proposé', 'no folder offered'))); cw.disabled = true; }
      else if (![...cw.options].some(o => !o.disabled)) { const o = el('option', null, T('— aucun dossier approuvé dans Claude Code —', '— no folder trusted in Claude Code —')); o.value = ''; cw.prepend(o); cw.value = ''; }
    }
    f.append(el('label', null, T('Dossier', 'Folder')), cw, el('div', 'hint', T('Les dossiers que « Nouvelle session » propose. Un dossier pas encore approuvé dans Claude Code n’est pas pris : ouvre-y d’abord une session dans un terminal.', 'The folders "New session" offers. A folder not trusted in Claude Code yet is not taken: open a session in a terminal there first.')));
  }
  const mo = el('select'); mo.id = 'nf-model';
  { const o = el('option', null, T('Celui du type', 'The one of the kind') + (K && K.model ? ' — ' + K.model : T(' — par défaut du poste', ' — default of the machine'))); o.value = ''; mo.append(o); }
  for (const e of (ui().models || []).filter(e => e.offer !== false && e.match)) { const o = el('option', null, e.label || e.match); o.value = e.match; mo.append(o); }
  if (F.model && ![...mo.options].some(o => o.value === F.model)) { const o = el('option', null, F.model); o.value = F.model; mo.append(o); }
  mo.value = F.model || '';
  f.append(el('label', null, T('Modèle', 'Model')), mo);
  f.append(el('label', null, T('Ce type peut', 'This kind may')), htCanBox(K));
  const nl = el('label', 'hint htnotify'), nc = el('input'); nc.type = 'checkbox'; nc.id = 'nf-notify'; nc.checked = !!F.notify;
  nl.append(nc, el('span', null, T(' 🔔 Me prévenir à la fin', ' 🔔 Notify me at the end')));
  nl.title = T('Une tâche qui échoue ou qui bute prévient toujours. Cochée : elle prévient aussi quand elle finit sans rien à signaler.', 'A task that fails or gets stuck always notifies. Ticked: it also notifies when it ends with nothing to report.');
  f.append(nl);
  const err = el('div', 'hint warn'); err.id = 'nf-err'; err.textContent = F.error || ''; err.hidden = !F.error; f.append(err);
  const go = el('button', 'primary', T('Lancer', 'Launch')); go.id = 'nf-go'; go.type = 'button'; go.onclick = () => htLaunch();
  const why = !canWrite ? T('lecture seule à distance', 'read-only remotely') : !D.canRun ? D.why || T('ce serveur ne lance pas de tâche', 'this server starts no task') : !K ? T('aucun type de tâche proposé', 'no kind of task offered') : '';
  go.disabled = !!why; go.title = why || T('Lance la tâche tout de suite  ( Ctrl+Entrée )', 'Starts the task right away  ( Ctrl+Enter )');
  const save = el('button', null, draft ? T('💾 Mettre à jour le brouillon', '💾 Update the draft') : T('💾 Enregistrer en brouillon', '💾 Save as draft')); save.id = 'nf-save'; save.type = 'button';
  save.title = T('Garder ce formulaire sans lancer la tâche : il t’attend en tête de liste, avec son mode et son type  ( Ctrl+S )', 'Keep this form without starting the task: it waits at the top of the list, with its mode and its kind  ( Ctrl+S )');
  save.onclick = () => htSaveDraft();
  const cancel = el('button', null, draft ? T('Fermer', 'Close') : T('Annuler', 'Cancel')); cancel.type = 'button'; cancel.onclick = () => htFormClose();
  const acts = el('div', 'actions'); acts.append(go, save, cancel);
  if (draft) { const del = el('button', 'danger', T('Supprimer le brouillon', 'Delete the draft')); del.type = 'button'; del.onclick = () => deleteDraft(); acts.append(del); }
  f.append(acts);
  if (why) f.append(el('div', 'hint warn htwhy', T('« Lancer » est désactivé : ', '"Launch" is disabled: ') + why));
  f.append(el('div', 'hint', T('Ctrl+Entrée lance · Ctrl+S enregistre en brouillon · Échap annule', 'Ctrl+Enter launches · Ctrl+S saves as draft · Esc cancels')));
  main.append(f);
  pr.focus(); if (focus) { try { pr.setSelectionRange(focus[0], focus[1]); } catch {} }
}
// Ferme le formulaire : retour à l'écran « Sans terminal » quand on en vient.
function htFormClose() { const back = htForm && htForm.back; htNew = false; htForm = null; if (back) { newPrefill = null; openHeadless(); } else closeNew(); }
function htFormError(text) { if (htForm) htForm.error = text; const e = $('nf-err'); if (e) { e.textContent = text; e.hidden = !text; } }
async function htLaunch() {
  const F = htForm, D = htData; if (!F || !D || launching) return;
  htFormRead();
  if (!canWrite) return htFormError(T('lecture seule à distance', 'read-only remotely'));
  if (!D.canRun) return htFormError(D.why || T('ce serveur ne lance pas de tâche', 'this server starts no task'));
  const K = htKindPick(htKinds(F.host), F.kind); if (!K) return htFormError(T('aucun type de tâche proposé', 'no kind of task offered'));
  if (!F.text.trim()) { htFormError(T('consigne vide', 'empty instruction')); const p = $('nf-prompt'); if (p) p.focus(); return; }
  const draft = newPrefill && newPrefill.draft, go = $('nf-go');
  launching = true; htFormError(''); if (go) { go.disabled = true; go.classList.add('sending'); }
  let r = null, fail = '';
  try {
    const res = await fetch(htApi(F.host, '/api/headless/new'), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ kind: K.id, text: F.text, cwd: K.cwdChoice ? F.cwd : '', model: F.model, notify: !!F.notify }) });
    r = await res.json().catch(() => null);
    if (!r || r.error || !r.id) fail = (r && r.error) || T('erreur ' + res.status, 'error ' + res.status);
  } catch { fail = T('échec de la demande', 'request failed'); }
  launching = false;
  if (fail) { if (go && $('nf-go') === go) { go.disabled = false; go.classList.remove('sending'); } return htFormError(fail); }   // l'erreur reste dans le formulaire
  try { localStorage.setItem('cc.htkind', K.id); if (K.cwdChoice && F.cwd && !F.host) localStorage.setItem('cc.newcwd', F.cwd); } catch {}
  if (draft) { try { await fetch('/api/draft-delete', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ id: draft.id }) }); } catch { /* le brouillon reste : il se supprime à la main */ } }
  const id = r.id; newPrefill = null; htFormClose();
  await loadHeadless(true); tick();
  htSay(T('Tâche lancée', 'Task started'), T('voir sa ligne', 'see its row'), () => openTaskRow(id));
}
async function htSaveDraft() {
  const F = htForm; if (!F || launching) return;
  htFormRead();
  const draft = newPrefill && newPrefill.draft, body = htDraft(F, draft ? draft.id : '');
  launching = true; say(T('enregistrement du brouillon…', 'saving the draft…'));
  try {
    const r = await (await fetch('/api/draft-save', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(body) })).json();
    launching = false;
    if (r.error) return htFormError(T('brouillon non enregistré : ', 'draft not saved: ') + r.error);
    say(draft ? T('brouillon mis à jour', 'draft updated') : T('brouillon enregistré — il t’attend en tête de liste', 'draft saved — it waits at the top of the list'));
    newPrefill = null; htFormClose(); tick(); return;
  } catch { htFormError(T('échec de la demande', 'request failed')); }
  launching = false;
}
