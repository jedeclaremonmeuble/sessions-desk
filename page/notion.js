// NOTION — la partie de la page propre au module « notion » : l'écran des tâches qui viennent de pages Notion, la
// page que tient une session (puce sur sa ligne, en-tête du détail, bloc « Page Notion » de sa fiche) et la fiche de
// fonctionnalité de son ticket. Chargé après
// le cœur (app.js) et avant le démarrage (start.js), dans la même portée ; le serveur ne l'envoie que si le module
// est allumé — sinon la même adresse sert notion-off.js, qui définit à vide ce que le reste de la page en appelle
// (server/src/page-modules.ts, server/test/page-syntax.test.ts).

// ── Tâches Notion (module « notion », notion-watcher.ts) : une ligne par page. Le veilleur lit les bases désignées
// avec le jeton d'une intégration interne ; la page range leurs lignes en « à traiter » (retenue par le filtre de sa
// base, pas pointée « Vu » depuis sa dernière modification, aucune session ne la tient), « en cours » (une session la
// tient) et « vues ». Lue par /api/notion-tasks, relue toutes les 30 s et dès que le veilleur a refait sa liste ; le
// compteur du bouton vient de l'état (data.notion.todo).
let notionMode = false, notionData = null, notionTimer = null, notionPicking = null;
const notionOff = () => !(data && data.notion);
function notionBadge() {
  const n = data && data.notion, b = $('notionbtn'); b.hidden = !n; if (!n) return;
  $('notionn').textContent = badgeText(n.todo || 0);
  if (notionMode && notionData && n.at > notionData.loaded) loadNotion();   // le veilleur vient de refaire sa liste
}
function openNotion() { if (notionOff()) return; findMode = false; newMode = false; bcMode = false; boardMode = false; mosaicMode = false; launchMode = false; deployMode = false; envsMode = false; htMode = false; wtMode = false; histMode = false; memMode = false; hostsMode = false; cfgMode = false; pointsMode = false; reviewMode = false; chatsMode = false; selected = null; sessionStorage.removeItem('cc.sel'); notionMode = true; setPane(true);
  clearInterval(notionTimer); notionTimer = setInterval(loadNotion, 30000); renderList(); renderDetail(true); loadNotion(); }
function closeNotion() { notionMode = false; notionPicking = null; setPane(false); clearInterval(notionTimer); renderDetail(true); }
async function loadNotion() {
  if (!notionMode) { clearInterval(notionTimer); return; }
  try { const r = await fetch('/api/notion-tasks', { cache:'no-store' }); notionData = r.ok ? { ...(await r.json()), loaded: data ? data.now : 0 } : null; if (notionData) aheadStep(notionAhead.marks, notionData, Date.now()); if (notionMode && !notionPicking) renderNotion(); } catch { say(T('tâches Notion illisibles', 'could not read the Notion tasks')); }
}
// notionGroups est PURE (testée par server/test/notion-page.test.ts) : lignes du serveur → les trois groupes de l'écran.
function notionGroups(rows) {
  const g = { reply: [], todo: [], held: [], seen: [] };
  for (const r of rows || []) if (g[r.rank]) g[r.rank].push(r);
  return g;
}
// Une attente en quelques mots : la session a posé une question en commentaire, depuis quand, réponse arrivée ou non. Pure.
function notionWaitText(w, now) {
  const since = w.at && now ? ago(Math.max(0, now - w.at)) : '';
  return w.status === 'replied' ? T('réponse arrivée, remise dès que la session est au repos', 'reply in, delivered as soon as the session is idle')
    : T('attend une réponse à son commentaire' + (since ? ' depuis ' + since : ''), 'waiting for a reply to its comment' + (since ? ' for ' + since : ''));
}
// Un commentaire en une ligne : qui, quand, ses premiers mots. Pure.
function notionCommentText(c, now) {
  const text = String(c.text || '').replace(/\s+/g, ' ').trim();
  return (c.me ? T('toi', 'you') : c.who || T('quelqu’un', 'someone')) + (c.at && now ? ' · ' + T('il y a ' + ago(Math.max(0, now - c.at)), ago(Math.max(0, now - c.at)) + ' ago') : '') + ' : ' + (text.length > 220 ? text.slice(0, 220) + '…' : text);
}
// Ce qu'on sait d'une page, en une ligne : sa base, son état, les personnes, sa dernière modification. Pure.
function notionFacts(p, now) {
  const out = [];
  if (p.base || p.baseLabel) out.push(p.baseLabel || p.base);
  if (p.status) out.push(p.status);
  if (p.people && p.people.length) out.push(p.people.join(', '));
  if (p.editedAt && now) out.push(T('modifiée il y a ' + ago(Math.max(0, now - p.editedAt)), 'edited ' + ago(Math.max(0, now - p.editedAt)) + ' ago'));
  if (p.gone) out.push(T('supprimée dans Notion', 'deleted in Notion'));
  if (p.created) out.push(T('créée par la session', 'created by the session'));
  if (p.unreadable) out.push(T('hors de portée de l’intégration : ni modification ni commentaire ne reviendra', 'out of the integration’s reach: no edit or comment will come back'));
  return out.join(' · ');
}
// Une adresse de page Notion telle que le veilleur l'a lue : https seulement (le relevé d'un autre poste n'est pas
// celui de ce serveur). Pure.
function notionUrl(u) { return typeof u === 'string' && /^https:\/\//.test(u) ? u : ''; }
function notionA(p, text) {
  const u = notionUrl(p.url), a = el(u ? 'a' : 'span', null, text);
  if (u) { a.href = u; a.target = '_blank'; a.rel = 'noopener'; a.onclick = e => e.stopPropagation(); }
  return a;
}
async function notionPost(path, body, done) {
  if (!canWrite) return;
  try {
    const r = await (await fetch(path, { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(body) })).json();
    if (r.error) say(T('refusé : ', 'refused: ') + r.error); else if (done) say(done);
  } catch { say(T('échec de la demande', 'request failed')); }
  notionPicking = null; if (notionMode) loadNotion(); else renderDetail(true);
}
// Le pointage se voit au clic (ahead, app.js). aheadNotionSeen est PURE (testée par server/test/ahead-page.test.ts) : la
// lecture des tâches + le geste → vrai si elle a dû la changer. « * » : toutes celles à traiter, comme le serveur.
function aheadNotionSeen(d, pageId, action) {
  let changed = false;
  for (const r of (d && d.rows) || []) {
    if (action === 'unseen') { if (r.pageId === pageId && r.rank === 'seen') { r.rank = 'todo'; changed = true; } }
    else if ((pageId === '*' || r.pageId === pageId) && (r.rank === 'todo' || r.rank === 'reply')) { r.rank = 'seen'; changed = true; }
  }
  return changed;
}
const notionAhead = { marks: new Map(), state: () => notionData, draw: () => { if (notionMode) renderNotion(); }, load: () => loadNotion() };
function notionSeen(pageId, action) {
  if (!canWrite) return;
  notionPicking = null;
  return ahead('notion:' + pageId, d => aheadNotionSeen(d, pageId, action), () => aheadSend('/api/notion-seen', { pageId, action }), null, notionAhead);
}
const notionLink = (pageId, action, sessionId, o) => notionPost('/api/notion-link', { pageId, action, sessionId, ...(o || {}) },
  action === 'detach' ? T('page détachée', 'page detached') : action === 'done' ? T('« fait » demandé : le veilleur l’écrit dans Notion', '"done" requested: the watcher writes it to Notion') : sessionId === 'new' ? T('une nouvelle session s’ouvre sur cette page', 'a new session is opening on this page') : T('page confiée : la session la reçoit dès qu’elle est au repos', 'page handed over: the session gets it as soon as it is idle'));
// Nouvelle session : les dossiers proposés sont ceux de « Nouvelle session » (/api/folders) ; ceux que Claude Code n'a
// pas approuvés sont grisés. Vide : le dossier de la base de la page.
let notionFolders = null, notionCwd = localStorage.getItem('cc.notioncwd') || '';
async function loadNotionFolders() {
  try { const r = await (await fetch('/api/folders', { cache:'no-store' })).json(); notionFolders = r.folders || []; } catch { return; }
  const sel = $('main').querySelector('.cpick select.cwd'); if (sel) notionFillFolders(sel);
}
function notionFillFolders(sel) {
  sel.replaceChildren();
  const o0 = el('option', null, T('📁 Dossier de la base', '📁 Folder of the database')); o0.value = ''; sel.append(o0);
  for (const d of notionFolders || []) { const o = el('option', null, '📁 ' + (d.declared ? '★ ' : '') + (short(d.path) || d.path) + (d.untrusted ? '   ·   ⚠ ' + T('non approuvé dans Claude Code', 'not trusted in Claude Code') : '')); o.value = d.path; o.title = d.path; o.disabled = !!d.untrusted; sel.append(o); }
  sel.value = [...sel.options].some(o => o.value === notionCwd && !o.disabled) ? notionCwd : '';
}
// Une adresse ou un id de page Notion, tel que le serveur le lira : 32 chiffres hexadécimaux en fin de chemin, tirets
// admis. Pure (testée) : dit seulement si le bouton « Confier » peut s'allumer, le serveur revérifie.
function notionPageRef(v) {
  let s = String(v || '').trim();
  if (/^https?:\/\//i.test(s)) { try { s = new URL(s).pathname; } catch { return false; } }
  return /[0-9a-f]{32}\/?$/i.test(s.replace(/-/g, ''));
}
// Le choix de la session à qui confier une page : une nouvelle (dans un dossier), ou une session ouverte de ce poste ;
// consigne facultative ; suivre ou non ses modifications. `r` nul : une page donnée par son adresse (champ de plus).
function notionPickBox(r) {
  const box = el('div', 'cpick'), url = el('input'), sel = el('select'), cwd = el('select', 'cwd'), note = el('input'), fl = el('label'), follow = el('input'), go = el('button', null, T('Confier', 'Hand over')), no = el('button', null, T('Annuler', 'Cancel'));
  url.type = 'text'; url.placeholder = T('Adresse de la page Notion (elle doit être partagée avec l’intégration)', 'Address of the Notion page (it must be shared with the integration)');
  const o0 = el('option', null, T('＋ Nouvelle session', '＋ New session')); o0.value = 'new'; sel.append(o0);
  for (const it of allItems()) if (it.kind === 'open' && it.sessionId) { const o = el('option', null, label(it)); o.value = it.sessionId; sel.append(o); }
  notionFillFolders(cwd); sel.onchange = () => { cwd.hidden = sel.value !== 'new'; };
  note.type = 'text'; note.placeholder = T('Consigne (facultative) : ce que tu attends de la session', 'Instruction (optional): what you expect from the session'); note.maxLength = 2000;
  follow.type = 'checkbox'; follow.checked = true; fl.append(follow, T(' lui signaler les modifications de la page', ' tell it when the page is edited'));
  fl.title = T('Décoché : la page lui est remise une fois, puis le lien tombe', 'Unticked: the page is delivered once, then the link drops');
  const ok = () => { go.disabled = !r && !notionPageRef(url.value); }; url.oninput = ok; ok();
  go.onclick = () => { if (sel.value === 'new') { notionCwd = cwd.value; localStorage.setItem('cc.notioncwd', notionCwd); } notionLink(r ? r.pageId : url.value.trim(), 'attach', sel.value, { note: note.value, once: !follow.checked, ...(sel.value === 'new' && cwd.value ? { cwd: cwd.value } : {}) }); };
  no.onclick = () => { notionPicking = null; renderNotion(); };
  if (!r) box.append(url);
  box.append(sel, cwd, note, fl, go, no);
  return box;
}
// Ouvre (ou referme) le choix : pour une ligne, ou pour une page donnée par son adresse (« * »).
function notionPick(key) { notionPicking = notionPicking === key ? null : key; if (notionPicking) loadNotionFolders(); renderNotion(); const i = $('main').querySelector('.cpick input[type=text]'); if (i) i.focus(); }
function notionRow(r, bySession) {
  const row = el('div', 'crow ' + (r.rank === 'todo' || r.rank === 'reply' ? 'g-unseen' : r.rank === 'held' ? 'g-reply' : 'g-ok')), t = el('div', 'ct');
  t.append(withLogo(notionA(r, r.title + (notionUrl(r.url) ? ' ↗' : '')), 'notion'));
  const cb = el('div', 'cb');
  if (canWrite && r.rank !== 'held') {
    const b = el('button', null, T('Ouvrir une session', 'Open a session')); b.title = T('Confier cette page à une nouvelle session, ou à une session ouverte', 'Hand this page over to a new session, or to an open one');
    b.onclick = () => notionPick(r.pageId); cb.append(b);
    const s = el('button', null, r.rank === 'seen' ? T('Non vu', 'Unseen') : T('Vu', 'Seen')); s.onclick = () => notionSeen(r.pageId, r.rank === 'seen' ? 'unseen' : 'seen'); cb.append(s);
  }
  if (canWrite && r.rank === 'held' && r.doneOffer) { const f = el('button', null, T('Fait', 'Done')); f.title = T('Passe la ligne à son état « fait » dans Notion, si elle est encore « en cours »', 'Sets the row to its "done" status in Notion, if it is still "in progress"'); f.onclick = () => notionLink(r.pageId, 'done', ''); cb.append(f); }
  if (canWrite && r.rank === 'held') { const d = el('button', null, T('Détacher', 'Detach')); d.title = T('La session ne tient plus cette page ; rien n’est changé dans Notion', 'The session no longer holds this page; nothing changes in Notion'); d.onclick = () => notionLink(r.pageId, 'detach', ''); cb.append(d); }
  row.append(t, cb, el('div', 'cm', notionFacts(r, data ? data.now : 0)));
  if (r.rank === 'held') {
    const s = el('div', 'cs'), it = bySession.get(r.sessionId);
    if (it) { const b = el('button', 'chip', label(it)); b.title = T('Ouvrir la session qui tient cette page', 'Open the session that holds this page'); b.onclick = () => select(it.key, true); b.dataset.opens = it.key; s.append(b); }
    else s.append(el('span', 'tag', r.fresh ? T('session en cours d’ouverture', 'session opening') : T('session fermée', 'session closed')));
    if (r.auto) { const a = el('span', 'tag', T('ouverte toute seule', 'opened by itself')); a.title = r.auto === 'row' ? T('Nouvelle ligne de la base : réglage `open`', 'New row of the database: the `open` setting') : T('Un commentaire t’y attendait : réglage `comments.open`', 'A comment was waiting for you: the `comments.open` setting'); s.append(a); }
    if (r.waiting) s.append(el('span', 'tag' + (r.waiting.status === 'replied' ? ' toreply' : ''), notionWaitText(r.waiting, data ? data.now : 0)));
    if (r.statusSet) s.append(el('span', 'tag', r.statusSet === 'done' ? T('état « fait » écrit dans Notion', '"done" written to Notion') : T('état « en cours » écrit dans Notion', '"in progress" written to Notion')));
    if (r.statusDenied) s.append(el('span', 'tag toreply', r.statusDenied));
    if (r.error) s.append(el('span', 'tag toreply', r.error));
    row.append(s);
  }
  if (r.comments && r.comments.length) { const cs = el('div', 'cs'); for (const c of r.comments) cs.append(el('div', 'tx', '💬 ' + notionCommentText(c, data ? data.now : 0))); row.append(cs); }
  if (notionPicking === r.pageId) row.append(notionPickBox(r));
  return row;
}
function renderNotion() {
  const main = $('main'), keep = detailKey === '__notion__' ? main.scrollTop : 0;
  detailKey = '__notion__'; main.replaceChildren();
  main.append(el('div', 'dtitle', T('Tâches Notion', 'Notion tasks')));
  const D = notionData;
  if (!D) { main.append(loader(null, true)); return; }
  if (!D.connected) { main.append(el('div', 'meta', T('Le veilleur n’est pas connecté à Notion : `node notion-watcher.ts login`, le jeton de l’intégration sur l’entrée standard.', 'The watcher is not signed in to Notion: `node notion-watcher.ts login`, with the integration token on standard input.'))); return; }
  const g = notionGroups(D.rows), bases = D.bases || [];
  main.append(el('div', 'meta', T(bases.length + ' base(s) suivie(s)' + (D.at ? ' · liste d’il y a ' + ago(Math.max(0, data.now - D.at)) : ' · pas encore lue') + ' · ' + (g.todo.length + g.reply.length ? (g.todo.length + g.reply.length) + ' à traiter' : 'rien à traiter') + '. « Vu » vaut jusqu’à la prochaine modification de la page, ou le prochain commentaire.',
    bases.length + ' base(s) followed' + (D.at ? ' · list from ' + ago(Math.max(0, data.now - D.at)) + ' ago' : ' · not read yet') + ' · ' + (g.todo.length + g.reply.length ? (g.todo.length + g.reply.length) + ' to handle' : 'nothing to handle') + '. "Seen" holds until the page is edited or commented again.')));
  const box = el('div', 'chats'), bySession = chatSessionIndexOf(allItems());
  if (canWrite) {
    const b = el('button', 'cmore', notionPicking === '*' ? T('Fermer', 'Close') : T('Confier une page par son adresse…', 'Hand over a page by its address…'));
    b.title = T('Une page de spécification, une ligne d’une base non suivie : colle son adresse, une session la prend', 'A specification page, a row of a database you do not follow: paste its address, a session takes it');
    b.onclick = () => notionPick('*'); box.append(b);
    if (notionPicking === '*') box.append(notionPickBox(null));
  }
  for (const b of bases) if (b.error) box.append(el('div', 'lerr', T('Base « ' + (b.label || b.id) + ' » non lue : ', 'Base "' + (b.label || b.id) + '" not read: ') + b.error));
  if (!bases.length) box.append(el('div', 'lerr', T('Aucune base suivie : `bases` dans modules.notion de config.json (`node notion-watcher.ts bases` liste celles que l’intégration voit).', 'No base followed: `bases` in modules.notion of config.json (`node notion-watcher.ts bases` lists the ones the integration sees).')));
  const group = (rows, title, hint) => {
    if (!rows.length) return;
    const h = el('div', 'chead', title + ' · ' + rows.length); if (hint) h.append(el('span', 'tx', hint)); box.append(h);
    for (const r of rows) box.append(notionRow(r, bySession));
  };
  if (D.error) box.append(el('div', 'lerr', D.error));
  group(g.reply, T('À toi de répondre', 'Your turn to reply'), T('un commentaire t’y attend', 'a comment is waiting for you'));
  group(g.todo, T('À traiter', 'To handle'), '');
  if (canWrite && g.todo.length + g.reply.length > 1) { const b = el('button', 'cmore', T('Tout marquer vu', 'Mark all seen')); b.onclick = () => notionSeen('*', 'seen'); box.append(b); }
  group(g.held, T('En cours', 'In progress'), T('une session tient la page', 'a session holds the page'));
  group(g.seen, T('Vues', 'Seen'), '');
  const feats = D.features || [];
  if (feats.length) {
    const shared = notionSharedCount(feats), h = el('div', 'chead', T('Fonctionnalités', 'Features') + ' · ' + feats.length);
    h.append(el('span', 'tx', T('une fiche par ticket, tenue par les sessions de ce ticket' + (shared ? ' · ' + shared + ' tenue(s) par plusieurs sessions' : ''), 'one record per ticket, held by the sessions of that ticket' + (shared ? ' · ' + shared + ' held by several sessions' : ''))));
    box.append(h);
    const openIds = new Set(allItems().filter(i => i.kind === 'open' && i.sessionId).map(i => i.sessionId));
    for (const f of notionFeatureOrder(feats, openIds)) box.append(notionFeatureRow(f, bySession));
  }
  main.append(box); main.scrollTop = keep;
}
// ── Fiches de fonctionnalité ── Une base marquée `feature` porte une fiche par fonctionnalité : ce qui doit survivre
// aux sessions (besoin, lots, idées, questions). Le veilleur rapproche chaque session ouverte de la fiche de son
// ticket et garde, par fiche, les sessions qui l'ont tenue. Elles arrivent dans l'état (`notion.features`) et dans
// l'écran (/api/notion-tasks). Le veilleur remet la fiche à chaque session une fois ; il n'écrit rien dans la fiche.
// notionFeatureOf est PURE : la fiche que tient une session, d'après l'état de son poste ; null : aucune.
function notionFeatureOf(it, host) {
  const l = host && host.notion && host.notion.features;
  if (!Array.isArray(l) || !it || !it.sessionId) return null;
  return l.find(f => f && Array.isArray(f.holders) && f.holders.some(h => h && h.sessionId === it.sessionId)) || null;
}
// Les AUTRES sessions d'une fiche, la plus récemment vue d'abord (l'ordre du serveur). Pure.
function notionOtherHolders(f, sessionId) {
  return (f && Array.isArray(f.holders) ? f.holders : []).filter(h => h && h.sessionId !== sessionId);
}
// Ce que la fiche sait de CETTE session : depuis quand elle la tient, et si elle lui a été remise. Pure.
function notionOwnHolder(f, sessionId) {
  return (f && Array.isArray(f.holders) ? f.holders : []).find(h => h && h.sessionId === sessionId) || null;
}
// La fiche est-elle en retard sur la liste de tâches de la session ? Seules comptent les tâches DE CE TICKET (leur
// intitulé ou leur lien `ticket` le cite en entier). `late` : l'une a changé après la dernière modification de la
// fiche ; `ok` : la fiche a été modifiée depuis ; null : aucune tâche de ce ticket. Le veilleur ne lit pas le
// contenu : ce sont deux dates comparées. Pure.
function notionFeatureSync(f, it) {
  const items = it && it.tasks && Array.isArray(it.tasks.items) ? it.tasks.items : [];
  const id = f && f.ticket ? String(f.ticket).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '', rx = id ? new RegExp('(?<![0-9A-Za-z])' + id + '(?![0-9A-Za-z])', 'i') : null;
  const own = t => !!rx && (rx.test(String(t.text || '')) || rx.test(String((t.links && t.links.ticket) || '')));
  const at = items.reduce((m, t) => Math.max(m, t && typeof t.at === 'number' && own(t) ? t.at : 0), 0);
  if (!at || !f || !f.editedAt) return null;
  return at > f.editedAt ? 'late' : 'ok';
}
// Combien de fiches sont tenues par plus d'une session : la mesure du besoin d'un fil rouge. Pure.
function notionSharedCount(features) {
  return (features || []).filter(f => f && Array.isArray(f.holders) && f.holders.length > 1).length;
}
// Ce qu'on sait d'une fiche, en une ligne : son ticket, son état, les personnes, sa dernière modification. Pure.
function notionFeatureFacts(f, now) {
  const out = [];
  if (f.ticket) out.push(f.ticket);
  if (f.status) out.push(f.status);
  if (f.people && f.people.length) out.push(f.people.join(', '));
  if (f.editedAt && now) out.push(T('modifiée il y a ' + ago(Math.max(0, now - f.editedAt)), 'edited ' + ago(Math.max(0, now - f.editedAt)) + ' ago'));
  return out.join(' · ');
}
// Une session d'une fiche : un bouton vers elle si elle est encore listée, sinon son nom d'alors et depuis quand.
// Ce qui distingue, sur une fiche, des sessions de MÊME nom (une session et ses copies nées d'une bifurcation portent
// le même) : pour chacune le début de son identifiant, « #a1b2c3 » ; rien pour un nom que porte une seule session.
// `list` : { name, sessionId } par session, dans l'ordre d'affichage. Pure.
function notionHolderMarks(list) {
  const key = x => String((x && x.name) || '').trim().toLowerCase(), n = new Map();
  for (const x of list || []) n.set(key(x), (n.get(key(x)) || 0) + 1);
  return (list || []).map(x => n.get(key(x)) > 1 && x && x.sessionId ? '#' + String(x.sessionId).replace(/-/g, '').slice(0, 6) : '');
}
function notionHolderChip(h, bySession, mark) {
  const it = bySession.get(h.sessionId), now = data ? data.now : 0, m = mark ? ' · ' + mark : '';
  if (it) { const b = el('button', 'chip', label(it) + m); b.title = T('Ouvrir cette session', 'Open this session') + (mark ? T(' — plusieurs sessions de cette fiche portent ce nom : ' + mark + ' est le début de son identifiant', ' — several sessions of this record have this name: ' + mark + ' is the start of its id') : ''); b.onclick = () => select(it.key, true); b.dataset.opens = it.key; return b; }
  const t = el('span', 'tag', (h.label || T('session fermée', 'closed session')) + m + (h.last && now ? ' · ' + T('il y a ' + ago(Math.max(0, now - h.last)), ago(Math.max(0, now - h.last)) + ' ago') : ''));
  t.title = T('Session qui a tenu cette fiche et n’est plus listée', 'A session that held this record and is no longer listed');
  return t;
}
// L'ordre des fiches à l'écran : d'abord celles qu'aucune session OUVERTE ne tient (elles sont à reprendre), puis
// les autres ; dans chaque groupe, la plus récemment modifiée d'abord. `open` : les sessions ouvertes, par id. Pure.
function notionFeatureOrder(features, open) {
  const held = f => (f && Array.isArray(f.holders) ? f.holders : []).some(h => h && open.has(h.sessionId));
  return (features || []).slice().sort((a, b) => (held(a) ? 1 : 0) - (held(b) ? 1 : 0) || (b.editedAt || 0) - (a.editedAt || 0));
}
// « Reprendre » : une session neuve s'ouvre sur la fiche, dans le dossier choisi (vide : celui de la base). Les
// sessions qui tiennent déjà la fiche la gardent.
function notionResumeBox(f) {
  const box = el('div', 'cpick'), cwd = el('select', 'cwd'), go = el('button', null, T('Ouvrir la session', 'Open the session')), no = el('button', null, T('Annuler', 'Cancel'));
  notionFillFolders(cwd);
  go.onclick = () => { notionCwd = cwd.value; localStorage.setItem('cc.notioncwd', notionCwd);
    notionPost('/api/notion-link', { pageId: f.pageId, action: 'resume', ...(cwd.value ? { cwd: cwd.value } : {}) }, T('une nouvelle session s’ouvre sur cette fiche', 'a new session is opening on this record')); };
  no.onclick = () => { notionPicking = null; renderNotion(); };
  box.append(cwd, go, no);
  return box;
}
function notionFeatureRow(f, bySession) {
  const row = el('div', 'crow g-ok'), t = el('div', 'ct');
  t.append(withLogo(notionA(f, '🧵 ' + f.title + (notionUrl(f.url) ? ' ↗' : '')), 'notion'));
  row.append(t, el('div', 'cm', notionFeatureFacts(f, data ? data.now : 0)));
  const s = el('div', 'cs');
  if (f.dup) { const d = el('span', 'tag toreply', T('une autre fiche porte ce ticket : aucune n’est rapprochée des sessions', 'another record carries this ticket: neither is matched to sessions')); s.append(d); }
  else if (!f.ticket) s.append(el('span', 'tag', T('sans ticket : aucune session ne s’y rattache', 'no ticket: no session is matched to it')));
  const hs = f.holders || [], marks = notionHolderMarks(hs.map(h => { const it = bySession.get(h.sessionId); return { name: it ? label(it) : (h.label || ''), sessionId: h.sessionId }; }));
  hs.forEach((h, i) => s.append(notionHolderChip(h, bySession, marks[i])));
  if (!f.dup && f.ticket && !(f.holders || []).length) s.append(el('span', 'tag', T('aucune session pour l’instant', 'no session yet')));
  if (f.resume) {
    const r = el('span', 'tag' + (f.resume.error ? ' toreply' : ''), f.resume.error ? T('reprise non ouverte : ', 'resume not opened: ') + f.resume.error : T('reprise demandée : la session s’ouvre', 'resume requested: the session is opening'));
    s.append(r);
  }
  if (canWrite && (!f.resume || f.resume.error)) {
    const b = el('button', null, T('Reprendre', 'Resume'));
    b.title = T('Ouvre une session neuve avec la fiche pour premier message : elle dit où en sont les lots. Les sessions qui tiennent déjà la fiche la gardent', 'Opens a fresh session with the record as its first message: it says where the lots stand. Sessions already holding the record keep it');
    b.onclick = () => notionPick('f:' + f.pageId);
    s.append(b);
  }
  row.append(s);
  if (notionPicking === 'f:' + f.pageId) row.append(notionResumeBox(f));
  return row;
}
// Sessions par identifiant (la première de chaque : une session, pas un run du lanceur). Pure.
function chatSessionIndexOf(items) {
  const m = new Map();
  for (const i of items) if (i.kind !== 'run' && i.kind !== 'pass' && i.sessionId && !m.has(i.sessionId)) m.set(i.sessionId, i);
  return m;
}

// ── La page d'une session ── Les pages qu'une session tient arrivent dans l'état (`notion.sessions`, par session, la
// plus récemment modifiée d'abord) ; celles d'une session d'un autre poste viennent de son poste (hostOf). La première
// est rappelée dans l'en-tête du détail (notionHead) et sur la ligne de la session (notionChip) ; toutes sont dans sa
// fiche (notionBlock), avec ce que le veilleur en sait : base, état, personnes, dernière modification.
// notionPagesOf est PURE : les pages d'une session d'après l'état de son poste.
function notionPagesOf(it, host) {
  const n = host && host.notion, l = n && n.sessions && it && it.sessionId ? n.sessions[it.sessionId] : null;
  return Array.isArray(l) && l.length ? l : null;
}
// Le texte de l'en-tête : le titre de la première page (coupé à 48 caractères) et le nombre des autres. Pure.
function notionHeadText(pages) {
  const t = String(pages[0].title || '');
  return '📄 ' + (t.length > 48 ? t.slice(0, 47) + '…' : t) + (pages.length > 1 ? ' +' + (pages.length - 1) : '');
}
function notionChip(it) {
  const pages = notionPagesOf(it, hostOf(it, data));
  if (!pages) {
    const f = notionFeatureOf(it, hostOf(it, data)); if (!f) return null;
    const c = notionA(f, '🧵'); c.className = 'roomchip';
    c.title = T('Fiche de fonctionnalité du ticket de cette session — ouvrir dans Notion', 'Feature record of this session’s ticket — open in Notion') + '\n' + f.title;
    return c;
  }
  const a = notionA(pages[0], '📄'); a.className = 'roomchip';
  const waits = pages.some(p => p.waiting);
  if (waits) a.textContent = '📄⏳';
  a.title = T('Page Notion de cette session — ouvrir dans Notion', 'Notion page of this session — open in Notion') + (waits ? '\n' + T('Elle y attend une réponse à son commentaire', 'It is waiting there for a reply to its comment') : '') + '\n' + pages.map(p => p.title).join('\n');
  return a;
}
function notionHead(it) {
  const pages = notionPagesOf(it, hostOf(it, data));
  if (!pages) {
    const f = notionFeatureOf(it, hostOf(it, data)); if (!f) return null;
    const hb = el('span', 'hroom'), fa = withLogo(notionA(f, notionHeadText([{ title: f.title }]).replace('📄', '🧵') + (notionUrl(f.url) ? ' ↗' : '')), 'notion');
    fa.title = T('Ouvrir dans Notion la fiche de fonctionnalité de ce ticket', 'Open this ticket’s feature record in Notion') + '\n' + f.title + (f.status ? ' — ' + f.status : '');
    hb.append(fa);
    return hb;
  }
  const box = el('span', 'hroom'), a = withLogo(notionA(pages[0], notionHeadText(pages) + (notionUrl(pages[0].url) ? ' ↗' : '')), 'notion');
  a.title = T('Ouvrir dans Notion la page de cette session', 'Open this session’s page in Notion') + '\n' + pages.map(p => p.title + (p.status ? ' — ' + p.status : '')).join('\n');
  box.append(a);
  return box;
}
// ── La page de suivi d'une session ── Avec une base de suivi (`followup` du module), le veilleur tient pour une
// session une page Notion que d'autres peuvent lire et commenter : questions en attente, décisions, plan, étapes.
// L'état en porte le résumé (`notion.followup.sessions`). followupView est PURE : null quand il n'y a rien à montrer
// (pas de base de suivi, automate), sinon `state` — `none` (pas de page : on peut la demander), `pending` (demandée,
// pas encore écrite ; `note` : pourquoi elle ne le sera pas), `ok` ou `error` (la dernière écriture a échoué) — et ce
// qu'on sait de la page. `records` : le suivi s'écrit dans la fiche de fonctionnalité du ticket, aucune page n'est créée.
function followupView(it, host) {
  const f = host && host.notion && host.notion.followup;
  if (!f || !f.on || !it || !it.sessionId || it.headless) return null;
  const p = f.sessions ? f.sessions[it.sessionId] : null;
  const rec = f.records === true ? { records: true } : {};
  if (!p) return { state: 'none', ...rec };
  if (p.pending) return { state: 'pending', ...rec, ...(p.note ? { note: String(p.note) } : {}) };
  return { state: p.error ? 'error' : 'ok', ...rec, url: notionUrl(p.url), title: String(p.title || ''), at: Number(p.at) || 0, error: String(p.error || '') };
}
const notionFollowup = (sessionId, action) => notionPost('/api/notion-followup', { sessionId, action },
  action === 'on' ? T('page de suivi demandée : le veilleur l’écrit dans Notion', 'follow-up page requested: the watcher writes it to Notion') : T('suivi arrêté ; la page reste dans Notion', 'follow-up stopped; the page stays in Notion'));
function followupLine(it) {
  const v = followupView(it, hostOf(it, data)); if (!v) return null;
  const here = !it.machine, now = data ? data.now : 0;
  if (v.state === 'none' && !(canWrite && here)) return null;
  const l = el('div', 'tw room', v.records ? T('Suivi dans la fiche : ', 'Follow-up in the record: ') : T('Page de suivi : ', 'Follow-up page: '));
  if (v.state === 'none') l.append(el('span', 'tx', v.records ? T('aucun', 'none') : T('aucune', 'none')));
  else if (v.state === 'pending' && v.note) l.append(el('span', 'tx', '⚠ ' + v.note));
  else if (v.state === 'pending') l.append(el('span', 'tx', v.records ? T('demandé, le veilleur l’écrit à sa prochaine passe', 'requested, the watcher writes it at its next pass') : T('demandée, le veilleur l’écrit à sa prochaine passe', 'requested, the watcher writes it at its next pass')));
  else {
    const a = withLogo(notionA({ url: v.url }, v.title || T('page de suivi', 'follow-up page')), 'notion');
    a.title = T('Ouvrir dans Notion la page de suivi de cette session : questions en attente, décisions, plan, étapes', 'Open this session’s follow-up page in Notion: pending questions, decisions, plan, steps'); l.append(a);
    if (v.at && now) l.append(el('span', 'tx', ' · ' + T('écrite il y a ' + ago(Math.max(0, now - v.at)), 'written ' + ago(Math.max(0, now - v.at)) + ' ago')));
    if (v.error) l.append(el('span', 'tx', ' · ⚠ ' + v.error));
  }
  if (canWrite && here) {
    const bs = el('span', 'twb'), b = el('button', null, v.state === 'none' ? (v.records ? T('Suivre', 'Follow') : T('Créer', 'Create')) : T('Arrêter le suivi', 'Stop following'));
    b.title = v.state === 'none' && v.records ? T('Le veilleur écrit et tient à jour, dans la fiche de fonctionnalité du ticket de cette session, un cadre de suivi : ses questions, ses décisions et son avancement. Rien d’autre n’est touché dans la fiche', 'The watcher writes and keeps up to date, in the feature record of this session’s ticket, a follow-up frame: its questions, decisions and progress. Nothing else is touched in the record')
      : v.state === 'none' ? T('Crée dans Notion une page de suivi de cette session, tenue à jour par le veilleur : ses questions, ses décisions et son avancement y sont lisibles par ceux qui voient la base de suivi', 'Creates a follow-up page for this session in Notion, kept up to date by the watcher: its questions, decisions and progress are readable by whoever sees the follow-up database')
      : T('La page n’est plus mise à jour ; rien n’est effacé dans Notion', 'The page is no longer updated; nothing is erased in Notion');
    b.onclick = () => notionFollowup(it.sessionId, v.state === 'none' ? 'on' : 'off'); bs.append(b); l.append(bs);
  }
  return l;
}
function notionFeatureLine(it) {
  const f = notionFeatureOf(it, hostOf(it, data)); if (!f) return null;
  const l = el('div', 'tw room', T('Fiche de fonctionnalité : ', 'Feature record: ')), a = withLogo(notionA(f, f.title), 'notion'), now = data ? data.now : 0;
  a.title = T('Ouvrir dans Notion la fiche de ce ticket : besoin, lots, idées en réserve, questions ouvertes', 'Open this ticket’s record in Notion: need, lots, ideas set aside, open questions'); l.append(a);
  const facts = notionFeatureFacts(f, now); if (facts) l.append(el('span', 'tx', ' · ' + facts));
  const own = notionOwnHolder(f, it.sessionId);
  if (own && !it.headless) {
    const t = el('span', 'tx', ' · ' + (own.toldAt ? T('remise à la session' + (now ? ' il y a ' + ago(Math.max(0, now - own.toldAt)) : ''), 'handed to the session' + (now ? ' ' + ago(Math.max(0, now - own.toldAt)) + ' ago' : '')) : T('pas encore remise à la session', 'not handed to the session yet')));
    t.title = T('Le veilleur remet la fiche à la session une fois, en une ligne, quand elle est au repos : elle la lit par son connecteur Notion', 'The watcher hands the record to the session once, in one line, when it is idle: it reads it through its Notion connector');
    l.append(t);
  }
  const sync = notionFeatureSync(f, it);
  if (sync) {
    const y = el('span', 'tx', ' · ' + (sync === 'late' ? '⚠ ' + T('en retard sur la liste de tâches', 'behind the task list') : T('à jour avec la liste de tâches', 'up to date with the task list')));
    y.title = sync === 'late' ? T('Une tâche de la session a changé après la dernière modification de la fiche : le veilleur le lui rappelle au bout de dix minutes, quand elle est au repos', 'A task of the session changed after the record was last edited: the watcher reminds it after ten minutes, when it is idle')
      : T('La fiche a été modifiée après le dernier changement de la liste de tâches de la session', 'The record was edited after the last change of the session’s task list');
    l.append(y);
  }
  const others = notionOtherHolders(f, it.sessionId);
  if (others.length) {
    const o = el('span', 'tx', ' · ' + T(others.length + ' autre(s) session(s) l’ont tenue', others.length + ' other session(s) held it'));
    o.title = others.map(h => (h.label || h.sessionId) + (h.last && now ? ' — ' + T('il y a ' + ago(Math.max(0, now - h.last)), ago(Math.max(0, now - h.last)) + ' ago') : '')).join('\n');
    l.append(o);
  }
  return l;
}
function notionBlock(it) {
  const pages = notionPagesOf(it, hostOf(it, data)), fl = followupLine(it), ft = notionFeatureLine(it); if (!pages && !fl && !ft) return null;
  const box = el('div', 'twaits rooms'), here = !it.machine;
  if (ft) box.append(ft);
  if (fl) box.append(fl);
  for (const p of pages || []) {
    const l = el('div', 'tw room', T('Page Notion : ', 'Notion page: ')), a = withLogo(notionA(p, p.title), 'notion');
    a.title = T('Ouvrir cette page dans Notion', 'Open this page in Notion'); l.append(a);
    const facts = notionFacts(p, data ? data.now : 0); if (facts) l.append(el('span', 'tx', ' · ' + facts));
    if (p.error) l.append(el('span', 'tx', ' · ' + p.error));
    if (p.waiting) l.append(el('span', 'tx', ' · ⏳ ' + notionWaitText(p.waiting, data ? data.now : 0)));
    if (p.comment) l.append(el('span', 'tx', ' · 💬 ' + notionCommentText(p.comment, data ? data.now : 0)));
    if (canWrite && here) {
      const bs = el('span', 'twb'), b = el('button', null, T('Détacher', 'Detach'));
      b.title = T('La session ne tient plus cette page ; rien n’est changé dans Notion', 'The session no longer holds this page; nothing changes in Notion');
      b.onclick = () => notionLink(p.pageId, 'detach', ''); bs.append(b); l.append(bs);
    }
    box.append(l);
  }
  return box;
}
