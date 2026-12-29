// TEAMS — la partie de la page propre au module « teams » : la vue par conversation (💬) et le récap groupé. Chargé
// après le cœur (app.js) et avant le démarrage (start.js), dans la même portée ; le serveur ne l'envoie que si le
// module est allumé — sinon la même adresse sert teams-off.js, qui définit à vide ce que le reste de la page en appelle
// (server/src/page-modules.ts, server/test/page-syntax.test.ts).

// ── Conversations Teams (💬, module « teams », teams-watcher.ts) : la vue TRANSVERSE, une ligne par chat et non par
// session. Le veilleur liste tous les chats actifs (qu'une session y soit abonnée ou non) ; la page les range en « à toi
// de répondre » (dernier mot au collègue, aucune session ne l'a reçu), « à voir » (il s'y est passé quelque chose depuis
// ton dernier pointage : un collègue a écrit, ou une session a écrit en ton nom) et « à jour ». L'état lu de Teams ne
// sert pas : le veilleur marque lu ce qu'une session a traité. Lue par /api/teams-conversations, relue toutes les 30 s
// et dès que le veilleur a refait sa liste ; les compteurs du bouton viennent de l'état (data.teams.conversations).
let chatsMode = false; notionMode = false, chatsData = null, chatsTimer = null;
const chatsOff = () => { const b = teamsBoard(data); return !(b && b.conversations); };
function chatsBadge() {
  $('mandatesbtn').hidden = !(data && data.teams);   // le suivi des mandats : ceux de ce poste, dès que le module y est allumé
  const t = teamsBoard(data), c = t && t.conversations, b = $('chatsbtn'); b.hidden = !c; if (!c) return;
  const n = c.reply + c.unseen + digestsNow().length; $('chatsn').textContent = badgeText(n);
  if (chatsMode && chatsData && chatsData.at !== c.at) loadChats();   // le veilleur vient de refaire sa liste
  // Un récap proposé, complété ou parti depuis le dernier rendu : la vue le suit sans attendre sa relecture.
  digestTrack();
  const sig = JSON.stringify(digestsNow());
  if (sig !== digestSig) { digestSig = sig; if (chatsMode && chatsData && !chatBusy()) renderChats(); }
}
function openChats() { if (chatsOff()) return; findMode = false; newMode = false; bcMode = false; boardMode = false; mosaicMode = false; launchMode = false; deployMode = false; envsMode = false; htMode = false; wtMode = false; histMode = false; memMode = false; hostsMode = false; cfgMode = false; pointsMode = false; reviewMode = false; selected = null; sessionStorage.removeItem('cc.sel'); chatsMode = true; setPane(true);
  clearInterval(chatsTimer); chatsTimer = setInterval(loadChats, 30000); renderList(); renderDetail(true); loadChats(); }
function closeChats() { chatsMode = false; notionMode = false; setPane(false); clearInterval(chatsTimer); renderDetail(true); }
async function loadChats(force) {
  if (!chatsMode) { clearInterval(chatsTimer); return; }
  // Pendant qu'on tape une réponse, la liste n'est pas redessinée sous les doigts (elle l'est à l'envoi, ou à la relecture suivante).
  try { const r = await fetch(teamsApi('/api/teams-conversations'), { cache:'no-store' }); chatsData = r.ok ? await r.json() : null; if (chatsData) aheadStep(chatsAhead.marks, chatsData, Date.now()); if (chatsMode && (force === true || !chatBusy())) renderChats(); } catch { say(T('conversations illisibles', 'could not read the conversations')); }
}
// chatGroups est PURE (testée par server/test/conversations-page.test.ts) : lignes du serveur → les trois groupes de la vue.
function chatGroups(rows) {
  const g = [
    { key:'reply', title:T('À toi de répondre', 'Your turn to reply'), hint:T('le dernier mot est au collègue et aucune session ne l’a reçu', 'a colleague wrote last and no session received it'), rows:[] },
    { key:'unseen', title:T('À voir', 'To look at'), hint:T('du nouveau depuis ton dernier pointage : un collègue a écrit, ou une session a écrit en ton nom', 'something new since you last checked: a colleague wrote, or a session wrote on your behalf'), rows:[] },
    { key:'ok', title:T('À jour', 'Up to date'), hint:'', rows:[] },
  ];
  // Une conversation de canal n'entre ici que si c'est à toi d'y répondre : les autres ont leur groupe (channelGroup).
  for (const r of rows || []) { if (r.type === 'channel' && r.ball !== 'reply') continue; (r.ball === 'reply' ? g[0] : r.unseen ? g[1] : g[2]).rows.push(r); }
  for (const x of g) x.rows.sort((a, b) => b.lastAt - a.lastAt);
  return g;
}
// ── Canaux suivis (réglage `channels` du module « teams ») : chaque conversation d'un canal (un post et ses réponses)
// est une ligne de la vue, sous la clé « canal:<équipe>:<canal>:<post> ». On lit, on pointe « Vu », on ouvre dans
// Teams, on CONFIE une conversation à une session comme un chat (« Confier », « → session »), et on y RÉPOND si le
// réglage `channels.reply` est allumé (`channelReply` dans la vue) : la réponse part SOUS le post, visible de tout le canal. Ce qui est « à voir » dépend du niveau du canal, décidé par le veilleur.
// channelGroup est PURE (testée par server/test/conversations-page.test.ts) : les conversations de canal où ce n'est
// pas à toi de répondre — « à voir » d'abord, puis la plus récente ; `fresh` compte les premières.
function channelGroup(rows) {
  const list = (rows || []).filter(r => r.type === 'channel' && r.ball !== 'reply').sort((a, b) => (b.unseen ? 1 : 0) - (a.unseen ? 1 : 0) || b.lastAt - a.lastAt);
  return { key:'chan', title:T('Canaux', 'Channels'), hint:T('les conversations des canaux que tu suis — « à voir » selon le niveau de chaque canal', 'the conversations of the channels you follow — "to look at" according to each channel’s level'), rows:list, fresh:list.filter(r => r.unseen).length };
}
// Clé du canal d'une conversation de canal (sa clé sans le post) ; null si ce n'en est pas une. PURE (même test).
function channelOf(key) {
  const m = /^(canal:[0-9a-f-]{36}:19:[\w-]+@thread\.[a-z0-9]+):\d+$/i.exec(typeof key === 'string' ? key : '');
  return m ? m[1] : null;
}
let chanAll = false;
// ── Onglets de la vue : « Fils » (chats 1:1, groupes, réunions) et « Canaux » (conversations des canaux suivis), chacun
// avec ce qu'il reste à y traiter. L'onglet « Canaux » n'existe que si un canal est suivi. Les trois fonctions qui
// suivent sont PURES (testées par server/test/conversations-page.test.ts).
// chatTabs : lignes du serveur et nombre de canaux suivis → les onglets ; `todo` : à toi de répondre, ou à voir.
function chatTabs(rows, followed) {
  const R = rows || [], ch = R.filter(r => r.type === 'channel'), ct = R.filter(r => r.type !== 'channel');
  const todo = L => L.filter(r => r.ball === 'reply' || r.unseen).length;
  const tabs = [{ key:'chats', count:ct.length, todo:todo(ct) }];
  if (followed || ch.length) tabs.push({ key:'chan', count:ch.length, todo:todo(ch) });
  return tabs;
}
// channelSections : les lignes de channelGroup, dans leur ordre → une section par canal ; d'abord les canaux qui ont
// du « à voir », puis le plus récent. `chan` : la clé du canal (celle de la conversation sans le post).
function channelSections(rows) {
  const by = new Map();
  for (const r of rows || []) {
    const chan = String(r.chatId).slice(0, String(r.chatId).lastIndexOf(':'));
    let s = by.get(chan); if (!s) by.set(chan, s = { key:'chan', chan, title:r.place || '', hint:'', rows:[], fresh:0, lastAt:0 });
    s.rows.push(r); if (r.unseen) s.fresh++; if (r.lastAt > s.lastAt) s.lastAt = r.lastAt;
  }
  return [...by.values()].sort((a, b) => (b.fresh ? 1 : 0) - (a.fresh ? 1 : 0) || b.lastAt - a.lastAt);
}
// chatMatches : la ligne contient-elle chaque mot du filtre (nom, canal, auteur, extrait, messages à lire), sans
// tenir compte de la casse ni des accents. Filtre vide : oui.
function chatMatches(r, q) {
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = norm([r.label, r.place, r.lastFrom, r.excerpt, ...(r.news || []).map(m => (m.from || '') + ' ' + (m.text || ''))].join(' '));
  return words.every(w => hay.includes(w));
}
let chatTab = localStorage.getItem('cc.chatTab') === 'chan' ? 'chan' : 'chats', chatFilter = '';
// ── Écran « Canaux suivis » : choisir les canaux et leur niveau sans ouvrir le fichier de configuration. La liste des
// équipes et des canaux vient du veilleur (/api/config/channels, « refresh » la fait relire) ; chaque choix écrit
// `channels.list` du poste, un canal à la fois. Sur le poste qui lit Teams seulement.
// channelChoices est PURE (testée par server/test/conversations-page.test.ts) : la liste du veilleur et les canaux du
// réglage → ce que l'écran montre ; `lost` : suivis, mais absents de la liste (canal quitté ou supprimé).
function channelChoices(catalog, list) {
  const k = (t, c) => (t + ':' + c).toLowerCase(), lv = new Map((list || []).map(c => [k(c.team, c.channel), c.level])), seen = new Set();
  const teams = ((catalog && catalog.teams) || []).map(t => ({ id: t.id, name: t.name, error: t.error || null, channels: (t.channels || []).map(c => { seen.add(k(t.id, c.id)); return { id: c.id, name: c.name, kind: c.kind || '', level: lv.get(k(t.id, c.id)) || '' }; }) }));
  const lost = (list || []).filter(c => !seen.has(k(c.team, c.channel))).map(c => ({ team: c.team, id: c.channel, name: c.channel, kind: '', level: c.level }));
  return { teams, lost, count: (list || []).length };
}
let chanPickOpen = false, chanPickData = null, chanPickWait = null, chanPickTimer = null;
const chanPickPost = async body => (await fetch('/api/config/channels', { method:'POST', headers:{ 'content-type':'application/json' }, body: JSON.stringify(body) })).json();
async function chanPickLoad(refresh) {
  clearTimeout(chanPickTimer);
  const before = chanPickData && chanPickData.catalog ? chanPickData.catalog.at : 0;
  try {
    if (refresh) { chanPickData = await chanPickPost({ op:'refresh' }); chanPickWait = { since: Date.now(), at: before }; }
    else { const r = await fetch('/api/config/channels', { cache:'no-store' }); chanPickData = r.ok ? await r.json() : { error: T('liste illisible', 'could not read the list') }; }
  } catch { chanPickData = { error: T('liste illisible', 'could not read the list') }; chanPickWait = null; }
  // Liste demandée au veilleur : relue toutes les 3 s jusqu'à ce qu'elle arrive (une minute au plus).
  const got = chanPickData && chanPickData.catalog ? chanPickData.catalog.at : 0;
  if (chanPickWait && (got > chanPickWait.at || Date.now() - chanPickWait.since > 60000)) chanPickWait = null;
  if (chanPickOpen && chanPickWait) chanPickTimer = setTimeout(() => chanPickLoad(false), 3000);
  if (chatsMode) renderChats();
}
function chanPickToggle() {
  chanPickOpen = !chanPickOpen; clearTimeout(chanPickTimer); chanPickWait = null;
  if (!chanPickOpen) return renderChats();
  // Jamais lue : demandée d'office.
  chanPickLoad(false).then(() => { if (chanPickOpen && chanPickData && !chanPickData.error && !chanPickData.catalog && canWrite) chanPickLoad(true); });
}
async function chanPickSet(team, channel, level) {
  if (!canWrite) return;
  try {
    const r = await chanPickPost(level ? { op:'set', team, channel, level } : { op:'remove', team, channel });
    if (r.error) say(T('refusé : ', 'refused: ') + r.error);
    else say(level ? T('canal suivi : lu à la prochaine passe du veilleur', 'channel followed: read at the watcher’s next pass') : T('canal retiré des canaux suivis', 'channel removed from the followed channels'));
    if (r.list) chanPickData = { ...(chanPickData || {}), ...r, error: null };
  } catch { say(T('échec de la demande', 'request failed')); }
  loadChats(true);
}
function chanPickBox() {
  const d = chanPickData, box = el('div', 'chanpick'), c = channelChoices(d && d.catalog, d && d.list);
  const h = el('div', 'chead', T('Canaux suivis', 'Followed channels') + (d && d.max ? ' · ' + c.count + ' / ' + d.max : ''));
  { const b = el('button', null, chanPickWait ? T('Lecture…', 'Reading…') : T('Relire la liste', 'Read the list again')); b.disabled = !!chanPickWait || !canWrite; b.title = T('Le veilleur relit tes équipes et leurs canaux dans Teams', 'The watcher reads your teams and their channels again from Teams'); b.onclick = () => chanPickLoad(true); h.append(b); }
  { const b = el('button', null, T('Fermer', 'Close')); b.onclick = chanPickToggle; h.append(b); }
  box.append(h);
  if (!d) { box.append(loader()); return box; }
  if (d.error) { box.append(el('div', 'lerr', d.error)); return box; }
  if (!d.enabled) box.append(el('div', 'lerr', T('La lecture des canaux est éteinte sur ce poste : « channels »: { « enabled »: true } dans modules.teams de la configuration, puis « login » du veilleur.', 'Channel reading is off on this machine: "channels": { "enabled": true } in modules.teams of the configuration, then the watcher’s "login".')));
  if (d.catalog && d.catalog.error) box.append(el('div', 'lerr', T('Liste illisible : ', 'Could not read the list: ') + d.catalog.error));
  if (!d.catalog) box.append(el('div', 'tx', chanPickWait ? T('Le veilleur lit tes équipes et leurs canaux…', 'The watcher is reading your teams and their channels…') : T('Liste jamais lue : « Relire la liste ».', 'List never read: "Read the list again".')));
  const line = (team, ch) => {
    const r = el('label', 'cchan' + (ch.level ? ' on' : '')), s = el('select');
    for (const [v, t] of [['', T('ne pas suivre', 'do not follow')], ['mine', T('ce qui me concerne', 'what concerns me')], ['all', T('tout', 'everything')]]) { const o = el('option', null, t); o.value = v; s.append(o); }
    s.value = ch.level; s.disabled = !canWrite || !d.writable || (!ch.level && c.count >= d.max);
    s.title = T('« ce qui me concerne » : une mention de toi, du canal ou de l’équipe, une réponse dans une conversation où tu as écrit. « tout » : tout ce qu’un collègue y écrit.', '"what concerns me": a mention of you, of the channel or of the team, a reply in a conversation you wrote in. "everything": whatever a colleague writes there.');
    s.onchange = () => chanPickSet(team, ch.id, s.value);
    r.append(el('span', 'n', ch.name + (ch.kind ? ' (' + ch.kind + ')' : '')), s); return r;
  };
  for (const t of c.teams) {
    const g = el('div', 'cteam'); g.append(el('div', 'tn', t.name));
    if (t.error) g.append(el('div', 'lerr', T('canaux illisibles : ', 'channels could not be read: ') + t.error));
    for (const ch of t.channels) g.append(line(t.id, ch));
    box.append(g);
  }
  if (c.lost.length) {
    const g = el('div', 'cteam'); g.append(el('div', 'tn', T('Suivis, mais absents de la liste (canal quitté ou supprimé)', 'Followed, but missing from the list (channel left or deleted)')));
    for (const ch of c.lost) g.append(line(ch.team, ch));
    box.append(g);
  }
  box.append(el('div', 'tx', (d.catalog && d.catalog.at ? T('liste d’il y a ' + ago(data.now - d.catalog.at) + ' · ', 'list from ' + ago(data.now - d.catalog.at) + ' ago · ') : '')
    + T('un canal ajouté est lu à la prochaine passe du veilleur ; ce qui y a été écrit avant est réputé vu. Répondre dans un canal et ouvrir une session à chaque post se règlent dans le fichier de configuration (réglages protégés).', 'a channel you add is read at the watcher’s next pass; what was written there before counts as seen. Replying in a channel and opening a session for each post are set in the configuration file (protected settings).')));
  return box;
}
// Le pointage se voit au clic (ahead, app.js) : la ligne change de groupe tout de suite, la demande part derrière.
// aheadChat est PURE (testée par server/test/ahead-page.test.ts) : la lecture des conversations + le geste → vrai si
// elle a dû la changer. `chatId` : une conversation, un canal (sa clé), « canal:* » ou « * », comme le serveur
// (channelSeenTargets). Un message arrivé après ce qui était affiché (`at`) reste à voir. « Rien à répondre » ne
// rend la main que sur LA conversation cliquée : un pointage en nombre laisse celles où c'est à toi de répondre.
function aheadChat(d, chatId, action, at) {
  let changed = false;
  for (const r of (d && d.rows) || []) {
    const id = String(r.chatId), chan = r.type === 'channel';
    if (!(chatId === '*' || (chatId === 'canal:*' ? chan : id === chatId || (chan && id.startsWith(chatId + ':'))))) continue;
    if (action === 'unseen') { if (id === chatId && !r.unseen) { r.unseen = true; changed = true; } continue; }
    if (r.lastAt > at) continue;
    if (r.unseen) { r.unseen = false; changed = true; }
    if (id === chatId && r.ball === 'reply') { r.ball = null; changed = true; }
  }
  return changed;
}
const chatsAhead = { marks: new Map(), state: () => chatsData, draw: () => { if (chatsMode) renderChats(); }, load: () => loadChats(true) };
async function chatSeen(chatId, action, at) {
  if (!canWrite) return;
  await ahead('chat:' + chatId, d => aheadChat(d, chatId, action, at), () => aheadSend(teamsApi('/api/teams-seen'), { chatId, action, at }), null, chatsAhead);
}
// Fils d'une session : ils arrivent dans l'état (`teams.rooms`, par session), le plus récent d'abord. Sans `kind` : un
// fil de groupe créé pour elle (réglage `rooms`) ; `direct` : le chat 1:1 qu'elle a reçu ; `linked` : un fil qu'elle
// suit ; `wait` : un chat où elle attend une réponse. Le plus récent est rappelé dans l'en-tête de la session
// (roomHead), visible quel que soit l'onglet de la colonne de contexte ; tous sont dans sa fiche (roomsBlock).
// L'emoji en tête de leur nom (réglage `rooms.icon`) se retrouve sur la ligne de la session, lien vers le fil dans
// Teams ; sa fiche liste les fils et laisse changer l'emoji (/api/teams-room-icon : le veilleur renomme les fils, en
// ton nom — Teams écrit une ligne « a renommé la conversation » dans chacun).
// Même liste que ROOM_ICONS de teams-watcher.ts (testé) : rien d'autre n'est accepté par le serveur.
const ROOM_ICONS = ['🟣', '🟢', '🔵', '🟠', '🟡', '🔴', '🟤', '🔷', '🔶', '🌵', '🍋', '🍇', '🍉', '🥝', '🍒', '🥥', '🌻', '🌙', '⭐', '🔥', '💧', '🌈', '🎈', '🎯', '🎲', '🧩', '🔑', '🔔', '📌', '🧭', '🚀', '⚓', '🪁', '🦊', '🐙', '🦉', '🐝', '🐢', '🦋', '🐳'];
// Adresse d'un chat dans Teams. Pure.
function roomUrl(chatId) {
  return 'https://teams.microsoft.com/l/chat/' + encodeURIComponent(chatId) + '/conversations';
}
// Adresse d'un message dans Teams : le fil s'ouvre sur ce message. Sans identifiant de message Teams (numérique),
// le fil seul. Null si ce n'est pas un chat Teams (email, note de ticket). Pure.
function teamsMsgUrl(chatId, messageId) {
  if (typeof chatId !== 'string' || !chatId.startsWith('19:')) return null;
  if (typeof messageId !== 'string' || !/^\d+$/.test(messageId)) return roomUrl(chatId);
  return 'https://teams.microsoft.com/l/message/' + encodeURIComponent(chatId) + '/' + messageId + '?context=' + encodeURIComponent('{"contextType":"chat"}');
}
// Lien « Teams ↗ » d'une attente ou d'une validation ; null s'il n'y a rien à ouvrir dans Teams.
function teamsOpenLink(chatId, messageId) {
  const u = teamsMsgUrl(chatId, messageId); if (!u) return null;
  const a = withLogo(el('a', 'tmsg', 'Teams ↗'), 'teams'); a.href = u; a.target = '_blank'; a.rel = 'noopener'; a.onclick = e => e.stopPropagation();
  a.title = u.includes('/l/message/') ? T('Ouvrir ce message dans Teams', 'Open this message in Teams') : T('Ouvrir le fil dans Teams', 'Open the thread in Teams');
  return a;
}
// Emojis que portent les fils des AUTRES sessions du même poste : à éviter pour s'y retrouver, pas interdits. Pure.
function roomIconsTaken(rooms, sessionId) {
  const out = [];
  for (const sid of Object.keys(rooms || {})) { const e = rooms[sid] && rooms[sid].icon; if (sid !== sessionId && e && !out.includes(e)) out.push(e); }
  return out;
}
const roomsOf = it => { const t = hostOf(it, data).teams; const r = t && t.rooms && it.sessionId && t.rooms[it.sessionId]; return r && Array.isArray(r.chats) && r.chats.length ? r : null; };
// Session dont on choisit l'emoji (la fiche est redessinée toutes les 2 s : le choix ouvert vit ici), et celle dont
// le renommage vient d'être demandé.
let roomPicking = null, roomSetting = null;
function roomLink(c, text) {
  const a = el('a', null, text); a.href = roomUrl(c.chatId); a.target = '_blank'; a.rel = 'noopener'; a.onclick = e => e.stopPropagation();
  return a;
}
function roomChip(it) {
  const r = roomsOf(it), g = r && r.icon ? r.chats.filter(c => !c.kind) : []; if (!g.length) return null;   // l'emoji : celui des fils de groupe
  const a = roomLink(g[0], r.icon); a.className = 'roomchip';
  a.title = T('Fil Teams de cette session — ouvrir dans Teams', 'Teams thread of this session — open in Teams') + '\n' + g.map(c => c.title).join('\n');
  return a;
}
// Ce qui lie la session à un fil, devant son nom. Pure.
function roomKindLabel(kind) {
  return kind === 'direct' ? T('Chat 1:1 : ', 'One-to-one chat: ') : kind === 'linked' ? T('Fil suivi : ', 'Followed thread: ') : kind === 'wait' ? T('Réponse attendue dans : ', 'Reply awaited in: ') : T('Fil Teams : ', 'Teams thread: ');
}
// Le fil de la session, en une ligne d'en-tête : le nom du plus récent (coupé à 48 caractères, 💬 devant s'il ne
// commence pas par l'emoji de la session) et le nombre des autres. Pure.
function roomHeadText(r) {
  const c = r.chats[0], t = String(c.title || ''), own = !c.kind && !!r.icon && t.startsWith(r.icon + ' ');
  return (own ? '' : '💬 ') + (t.length > 48 ? t.slice(0, 47) + '…' : t) + (r.chats.length > 1 ? ' +' + (r.chats.length - 1) : '');
}
function roomHead(it) {
  const r = roomsOf(it); if (!r) return null;
  const box = el('span', 'hroom'), a = withLogo(roomLink(r.chats[0], roomHeadText(r) + ' ↗'), 'teams');
  a.title = T('Ouvrir dans Teams le fil de cette session', 'Open this session’s thread in Teams') + '\n' + r.chats.map(c => roomKindLabel(c.kind) + c.title).join('\n') + (r.chats.length > 1 ? '\n' + T('Tous ses fils sont dans l’onglet « Session ».', 'All its threads are in the "Session" tab.') : '');
  box.append(a);
  return box;
}
function roomsBlock(it) {
  const r = roomsOf(it); if (!r) return null;
  const box = el('div', 'twaits rooms'), first = r.icon ? r.chats.findIndex(c => !c.kind) : -1, picking = first >= 0 && roomPicking === it.sessionId;   // l'emoji se change sur un fil de groupe
  r.chats.forEach((c, i) => {
    const l = el('div', 'tw room', roomKindLabel(c.kind)), a = withLogo(roomLink(c, c.title), 'teams');
    a.title = T('Ouvrir ce fil dans Teams', 'Open this thread in Teams'); l.append(a);
    if (c.hidden) { const h = el('span', 'tx', T(' · masqué dans Teams', ' · hidden in Teams')); h.title = T('Masqué dans ta liste de chats depuis la fermeture de la session (réglage rooms.hide). Il revient dès que quelqu’un y écrit, ou que la session le redemande.', 'Hidden from your chat list since the session was closed (setting rooms.hide). It comes back as soon as someone writes in it, or the session asks for it again.'); l.append(h); }
    if (i === first && canWrite) {
      const bs = el('span', 'twb'), b = el('button', null, picking ? T('Annuler', 'Cancel') : T('Changer l’emoji', 'Change the emoji'));
      b.title = T('Choisir l’emoji en tête du nom des fils de cette session. Ils sont renommés dans Teams : une ligne « a renommé la conversation » apparaît dans chacun, chez toi et chez tes collègues.', 'Pick the emoji that starts the name of this session’s threads. They are renamed in Teams: a "renamed the conversation" line appears in each, for you and your colleagues.');
      b.onclick = () => { roomPicking = picking ? null : it.sessionId; renderDetail(); }; bs.append(b); l.append(bs);
    }
    box.append(l);
  });
  if (picking) {
    const taken = roomIconsTaken(hostOf(it, data).teams.rooms, it.sessionId), g = el('div', 'roompick');
    for (const e of ROOM_ICONS) {
      const b = el('button', (e === r.icon ? 'cur' : '') + (taken.includes(e) ? ' taken' : ''), e);
      b.title = e === r.icon ? T('L’emoji actuel', 'The current emoji') : taken.includes(e) ? T('Déjà porté par les fils d’une autre session', 'Already carried by the threads of another session') : '';
      b.disabled = e === r.icon || roomSetting === it.sessionId; b.onclick = () => roomIconSet(it, e); g.append(b);
    }
    box.append(g, el('div', 'tx', T('Les fils de cette session sont renommés dans Teams : chacun reçoit une ligne « a renommé la conversation ».', 'This session’s threads are renamed in Teams: each gets a "renamed the conversation" line.')));
  }
  return box;
}
async function roomIconSet(it, icon) {
  if (!canWrite || roomSetting) return;
  roomSetting = it.sessionId; renderDetail();
  try {
    const r = await fetch(sx(it, '/api/teams-room-icon'), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ sessionId: it.sessionId, icon }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) say(j.error || T('action refusée', 'action refused'));
    else { roomPicking = null; say(T('renommage demandé : ' + icon + ' arrive sur les fils de la session', 'rename requested: ' + icon + ' is coming to the session’s threads')); }
  } catch { say(T('action impossible', 'action failed')); }
  roomSetting = null; renderDetail(); tick();
}
const CHAT_ICON = { oneOnOne:'👤', group:'👥', meeting:'📅', channel:'📣' };
const CHAT_ROLE = { linked:T('suit ce fil', 'follows this thread'), wait:T('attend leur réponse', 'waiting for their reply'), replied:T('reçoit leur réponse', 'receives their reply'), inbound:T('ouverte pour cette demande', 'opened for this request'), past:T('y a écrit', 'wrote here') };
const CHAT_WHY = { mention:T('tu es mentionné', 'you are mentioned'), quote:T('on répond à un de tes messages', 'someone replies to one of your messages'), named:T('on t’y nomme', 'you are named'), question:T('question qui suit ton message', 'question after your message') };
// Fil : messages en entier, fil dépliable (/api/teams-thread), réponse depuis la page (/api/teams-reply — le veilleur
// poste dans Teams en ton nom, sur ton clic). Brouillons, fils ouverts et boîtes de réponse survivent aux relectures.
const chatDrafts = new Map(), chatReplying = new Set(), chatThreads = new Map(), chatWide = new Set();
let chatSending = null;
const chatTyping = () => !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('.creply'));
// Fil confié : confier un fil à une session (/api/teams-link). La session reçoit les messages à traiter puis toute la suite,
// jusqu'au « Détacher ». Pendant le choix de la session, la liste n'est pas redessinée (comme pendant la frappe).
// « → session » sur un message : il rejoint les messages de référence de la remise (chatPickAnchors — on peut en retenir
// plusieurs, un nouveau clic sur un message retenu l'enlève) ; consigne facultative, et
// une case pour ne PAS suivre la suite du fil (remise unique).
let chatPicking = null, chatPickValue = 'new', chatPickNote = '', chatPickFollow = true;
const chatPickAnchors = new Map();   // id du message → { who, at }
function chatPickClose() { chatPicking = null; chatPickAnchors.clear(); chatPickNote = ''; }
// Nouvelle session : dossier et modèle choisis en confiant (le dernier choix est retenu). Vides : ceux des demandes
// entrantes (inbound.cwd, inbound.model). Dossiers proposés : ceux de « Nouvelle session » (/api/folders) ; ceux que
// Claude Code n'a pas approuvés sont grisés — la session y resterait bloquée sur la question d'approbation.
let chatPickCwd = localStorage.getItem('cc.chatcwd') || '', chatPickModel = localStorage.getItem('cc.chatmodel') || '', chatFolders = null;
function chatFillFolders(sel) {
  sel.replaceChildren();
  const o0 = el('option', null, T('📁 Dossier par défaut', '📁 Default folder')); o0.value = ''; sel.append(o0);
  for (const d of chatFolders || []) { const o = el('option', null, '📁 ' + (d.declared ? '★ ' : '') + (short(d.path) || d.path) + (d.untrusted ? '   ·   ⚠ ' + T('non approuvé dans Claude Code', 'not trusted in Claude Code') : '')); o.value = d.path; o.title = d.path + (d.untrusted ? '\n' + untrustedHint() : ''); o.disabled = !!d.untrusted; sel.append(o); }
  const known = [...sel.options].some(o => o.value === chatPickCwd && !o.disabled);
  if (chatFolders && !known) chatPickCwd = '';            // dossier retenu qui n'est plus proposé
  sel.value = known ? chatPickCwd : '';
}
async function loadChatFolders() {
  try { const r = await (await fetch(teamsApi('/api/folders'), { cache:'no-store' })).json(); chatFolders = r.folders || []; } catch { return; }
  const s = $('main').querySelector('.cpick select.cwd'); if (s) chatFillFolders(s);
}
// « Confier » (anchor absent) ouvre ou referme le choix pour ce fil ; « → session » retient ou enlève un message, sans
// toucher à la session choisie ni à la consigne déjà tapée.
function chatPick(chatId, anchor) {
  if (chatPicking !== chatId) { chatPickClose(); chatPicking = chatId; chatPickValue = 'new'; chatPickFollow = true; if (anchor) chatPickAnchors.set(anchor.id, anchor); loadChatFolders(); }
  else if (!anchor) chatPickClose();
  else if (chatPickAnchors.has(anchor.id)) chatPickAnchors.delete(anchor.id);
  else chatPickAnchors.set(anchor.id, anchor);
  renderChats();
  const i = $('main').querySelector('.cpick input[type=text]'); if (i && !anchor) i.focus();
}
const chatBusy = () => chatTyping() || digestTyping() || !!chatPicking || chanPickOpen;
// chatTargets est PURE (testée par server/test/conversations-page.test.ts) : les sessions à qui confier un fil — ouvertes,
// avec terminal, la plus récemment active d'abord ; celles d'un autre poste s'il lit par le même veilleur (`machines`).
function chatTargets(items, machines) {
  return (items || []).filter(i => (i.kind === 'open' || (i.kind === 'peer' && (machines || []).includes(i.machine))) && !i.headless && i.sessionId).sort((a, b) => (b.since || 0) - (a.since || 0));
}
// chatMachines est PURE (testée) : les autres postes dont une session peut recevoir un fil — le veilleur, et ceux qui lisent par lui.
function chatMachines(peers, hub, me) {
  return (peers || []).filter(p => p && p.ok && (p.name === hub || (p.host && p.host.teams && p.host.teams.hub && p.host.teams.hub.name === (hub || me)))).map(p => p.name);
}
async function chatLink(chatId, action, sessionId) {
  if (!canWrite) return;
  const it = action === 'attach' && sessionId !== 'new' ? allItems().find(i => isLive(i) && i.sessionId === sessionId) : null;
  const machine = it ? linkMachine(it.machine, teamsHub(data), selfMachine()) : '';
  const fresh = action === 'attach' && sessionId === 'new';
  const extra = action === 'attach' ? { anchors: [...chatPickAnchors.keys()], note: chatPickNote, once: !chatPickFollow, ...(fresh ? { cwd: chatPickCwd, model: chatPickModel } : {}) } : {};
  if (fresh) { sharedSet('cc.chatcwd', chatPickCwd); sharedSet('cc.chatmodel', chatPickModel); }
  try {
    const r = await (await fetch(teamsApi('/api/teams-link'), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ chatId, action, sessionId, ...(machine ? { machine } : {}), ...extra }) })).json();
    if (r.error) say(T('refusé : ', 'refused: ') + r.error); else say(action === 'detach' ? T('fil détaché', 'thread detached') : sessionId === 'new' ? T('fil confié : une nouvelle session s’ouvre', 'thread handed over: a new session is opening') : machine ? T('fil confié : « ' + machine + ' » le remet à la session dans les 2 à 4 minutes', 'thread handed over: "' + machine + '" delivers it to the session within 2 to 4 minutes') : T('fil confié : la session le reçoit dans un instant', 'thread handed over: the session gets it in a moment'));
  } catch { say(T('échec de la demande', 'request failed')); }
  chatPickClose(); loadChats(true);
}
// chatWho est PURE (testée par server/test/conversations-page.test.ts) : l'auteur d'un message tel qu'on l'affiche.
function chatWho(m) {
  return m.by === 'me' ? T('toi', 'you') : m.by === 'session' ? T('🤖 une session, en ton nom', '🤖 a session, on your behalf') : m.from || T('une application', 'an app');
}
function chatMsg(m, when, chatId, linked) {
  const picked = chatId && chatPicking === chatId && chatPickAnchors.has(m.id);
  const d = el('div', 'cmsg' + (m.by === 'me' || m.by === 'session' ? ' mine' : '') + (picked ? ' anchor' : ''));
  const h = el('span', 'who' + (m.by === 'session' ? ' ses' : ''), chatWho(m)); if (when) h.append(el('span', 'when', T(' · il y a ' + ago(data.now - m.at), ' · ' + ago(data.now - m.at) + ' ago')));
  if (chatId && m.id && canWrite && !linked) { const b = el('button', 'tos', picked ? T('✓ retenu', '✓ picked') : chatPicking === chatId && chatPickAnchors.size ? T('+ ajouter', '+ add') : '→ session'); b.title = picked ? T('Enlever ce message de ceux remis à la session', 'Remove this message from the ones handed to the session') : T('Ouvrir ou relancer une session à partir de ce message — tu peux en retenir plusieurs : ils deviennent la référence, avec ce qui les entoure', 'Open or restart a session from this message — you can pick several: they become the reference, with what surrounds them'); b.onclick = e => { e.stopPropagation(); chatPick(chatId, { id: m.id, who: chatWho(m), at: m.at }); }; h.append(b); }
  d.append(h, el('div', 'txt', m.text)); return d;
}
async function chatToggleThread(chatId) {
  if (chatThreads.has(chatId)) { chatThreads.delete(chatId); return renderChats(); }
  chatThreads.set(chatId, null); renderChats();
  try { const r = await fetch(teamsApi('/api/teams-thread?chatId=' + encodeURIComponent(chatId)), { cache:'no-store' }); if (chatThreads.has(chatId)) chatThreads.set(chatId, r.ok ? await r.json() : { fresh:false, messages:[] }); }
  catch { chatThreads.delete(chatId); say(T('fil illisible', 'could not read the thread')); }
  if (chatsMode) renderChats();
}
async function chatSend(chatId) {
  const text = (chatDrafts.get(chatId) || '').trim(); if (!text || chatSending || !canWrite) return;
  chatSending = chatId; renderChats();
  try {
    const r = await (await fetch(teamsApi('/api/teams-reply'), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ chatId, text }) })).json();
    if (r.error) say(T('non envoyé : ', 'not sent: ') + r.error); else { chatDrafts.delete(chatId); chatReplying.delete(chatId); chatThreads.delete(chatId); say(T('envoyé dans Teams', 'sent in Teams')); }
  } catch { say(T('échec de la demande — vérifie dans Teams avant de renvoyer', 'request failed — check in Teams before sending again')); }
  chatSending = null; await loadChats(true);
}
// ── Récap groupé (module « teams », réglage `digest`) : plusieurs sessions attendent la même personne dans le même fil
// ⇒ le veilleur propose UN message numéroté à la place de leurs relances (data.teams.digests). Ici l'utilisateur corrige
// les lignes, retire des points, puis l'envoie (/api/teams-digest) : rien ne part sans son clic. Ce qu'il a changé vit
// dans digestDrafts (le rendu repart à chaque relecture) ; pendant la frappe, la liste n'est pas redessinée.
// L'envoi se fait en arrière-plan côté serveur (jeton, Graph : jusqu'à 30 s) : le clic rend la main tout de suite. Le
// récap reste « en cours d'envoi » (digestPending : id du chat → heure du clic) jusqu'à ce qu'il quitte la liste — parti —
// ou au bout de DIGEST_PENDING_MS — raté, le serveur l'a dit par une notification.
const DIGEST_PENDING_MS = 90000;
const digestDrafts = new Map(), digestPending = new Map(); let digestSending = null, digestSig = '';
const digestsNow = () => { const b = teamsBoard(data); return (b && b.digests) || []; };
const digestTyping = () => !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('.dgbox'));
// digestForm est PURE (testée par server/test/page-pure.test.ts) : le récap proposé et ce que l'utilisateur y a changé →
// les lignes affichées et ce qui part. Un point décoché ne part pas, une ligne vidée non plus.
// digestSettled est PURE (testée par server/test/page-pure.test.ts) : récaps en cours d'envoi, récaps encore proposés →
// ceux qui sont partis (sortis de la liste) et ceux dont l'envoi a échoué (toujours là après le délai).
function digestSettled(pending, digests, now, maxMs) {
  const open = new Set((digests || []).map(d => d.chatId)), sent = [], failed = [];
  for (const [chatId, at] of pending) { if (!open.has(chatId)) sent.push(chatId); else if (now - at > maxMs) failed.push(chatId); }
  return { sent, failed };
}
function digestTrack() {
  if (!digestPending.size) return;
  const s = digestSettled(digestPending, digestsNow(), Date.now(), DIGEST_PENDING_MS);
  for (const c of s.sent.concat(s.failed)) digestPending.delete(c);
  if (s.sent.length) say(s.sent.length > 1 ? T(s.sent.length + ' récaps envoyés dans Teams', s.sent.length + ' digests sent in Teams') : T('récap envoyé dans Teams', 'digest sent in Teams'));
  if (s.failed.length && chatsMode && !chatBusy()) renderChats();
}
function digestForm(d, draft) {
  const dr = draft || {}, lines = dr.lines || {}, off = dr.off || {};
  const rows = (d.items || []).map(i => ({ messageId: i.messageId, sessionId: i.sessionId, on: !off[i.messageId], line: lines[i.messageId] !== undefined ? lines[i.messageId] : i.line }));
  const send = rows.filter(r => r.on && r.line.trim()).map(r => ({ messageId: r.messageId, line: r.line.trim() }));
  return { rows, send, intro: dr.intro !== undefined ? dr.intro : d.intro, outro: dr.outro !== undefined ? dr.outro : d.outro };
}
async function digestAct(d, action) {
  if (!canWrite || digestSending === d.chatId || digestPending.has(d.chatId)) return;
  const f = digestForm(d, digestDrafts.get(d.chatId));
  if (action === 'send' && !f.send.length) { say(T('aucun point à envoyer', 'no point to send')); return; }
  digestSending = d.chatId; renderChats();
  try {
    const r = await (await fetch(teamsApi('/api/teams-digest'), { method:'POST', headers:{ 'Content-Type':'application/json' },
      body: JSON.stringify(action === 'send' ? { chatId: d.chatId, action, items: f.send, intro: f.intro, outro: f.outro } : { chatId: d.chatId, action }) })).json();
    if (r.error) say((action === 'send' ? T('non envoyé : ', 'not sent: ') : '') + r.error);
    else if (action === 'send') { digestDrafts.delete(d.chatId); digestPending.set(d.chatId, Date.now()); say(T('récap en cours d’envoi — tu peux passer à autre chose, un échec te sera notifié', 'digest being sent — you can move on, a failure will be notified')); }
    else { digestDrafts.delete(d.chatId); say(T('récap repoussé au prochain jour ouvré', 'digest postponed to the next working day')); }
  } catch { say(action === 'send' ? T('échec de la demande — vérifie dans Teams avant de renvoyer', 'request failed — check in Teams before sending again') : T('action impossible', 'action failed')); }
  digestSending = null;
  if (chatsMode) { await tick(); await loadChats(true); }
}
// Les sessions de la vue, par id : une seule lecture de allItems() par rendu. allItems() refait toute la liste (sessions,
// runs, passes : ~15 ms avec quelques centaines d'éléments) ; l'appeler pour chaque pastille de session figeait la page
// plusieurs secondes à chaque relecture de la vue. Garde le PREMIER élément d'un id, comme le .find() qu'elle remplace.
// chatSessionIndex est PURE (testée par server/test/conversations-page.test.ts).
function chatSessionIndex(items) {
  const m = new Map();
  for (const i of items) if (i.kind !== 'run' && i.kind !== 'pass' && !m.has(i.sessionId)) m.set(i.sessionId, i);
  return m;
}
function digestBox(d, bySession) {
  const f = digestForm(d, digestDrafts.get(d.chatId)), busy = digestSending === d.chatId || digestPending.has(d.chatId), locked = busy || !canWrite;
  const draft = () => { let x = digestDrafts.get(d.chatId); if (!x) digestDrafts.set(d.chatId, x = { lines:{}, off:{} }); return x; };
  const row = el('div', 'crow g-reply dgbox');
  const t = el('div', 'ct', '📋 ' + (d.label || T('(chat sans nom)', '(unnamed chat)'))); t.append(el('span', 'when', T(f.rows.length + ' points en attente', f.rows.length + ' points waiting'))); row.append(t);
  const send = el('button'), no = el('button', null, T('Pas maintenant', 'Not now'));
  // Le compteur du bouton suit la frappe sans redessiner la liste (un redessin au changement mangerait le clic qui suit).
  const count = () => { const n = digestForm(d, digestDrafts.get(d.chatId)).send.length; send.textContent = busy ? T('Envoi en cours…', 'Sending…') : T('Envoyer le récap', 'Send the digest') + ' (' + n + ')'; send.disabled = locked || !n; };
  send.title = T('Part dans Teams en ton nom, en un seul message numéroté. Compte comme une relance de chaque point retenu ; les points décochés sont repoussés au prochain jour ouvré.', 'Goes to Teams on your behalf, as one numbered message. Counts as a reminder for each point kept; unticked points are postponed to the next working day.');
  send.onclick = () => digestAct(d, 'send');
  no.disabled = locked; no.title = T('Rien ne part : le récap sera reproposé le prochain jour ouvré', 'Nothing is sent: the digest will be offered again on the next working day'); no.onclick = () => digestAct(d, 'dismiss');
  const bs = el('div', 'cb'); bs.append(send, no); row.append(bs);
  const field = (val, set, max) => { const i = el('input'); i.type = 'text'; i.maxLength = max; i.value = val; i.title = val; i.disabled = locked; i.oninput = () => { set(i.value); i.title = i.value; count(); }; return i; };
  const m = el('div', 'cm dg');
  m.append(field(f.intro, v => { draft().intro = v; }, 600));
  let n = 0;
  for (const r of f.rows) {
    const l = el('div', 'dgi' + (r.on ? '' : ' off')), cb = el('input'); cb.type = 'checkbox'; cb.checked = r.on; cb.disabled = locked;
    cb.title = T('Décoché : ce point ne part pas dans ce récap, sa relance est repoussée au prochain jour ouvré', 'Unticked: this point is left out of this digest, its reminder is postponed to the next working day');
    cb.onchange = () => { draft().off[r.messageId] = !cb.checked; renderChats(); };
    l.append(cb, el('span', 'n', r.on ? (++n) + '.' : '–'), field(r.line, v => { draft().lines[r.messageId] = v; }, 400));
    const it = bySession.get(r.sessionId);
    if (it) { const b = el('button', 'chip', label(it)); b.title = T('Ouvrir la session qui attend cette réponse', 'Open the session waiting for this answer'); b.onclick = () => select(it.key, true); b.dataset.opens = it.key; l.append(b); }
    else { const o = el('span', 'chip gone', T('session fermée', 'closed session')); o.title = r.sessionId; l.append(o); }
    m.append(l);
  }
  m.append(field(f.outro, v => { draft().outro = v; }, 600));
  row.append(m); count();
  return row;
}
function renderChats() {
  const main = $('main'), keep = detailKey === '__chats__' ? main.scrollTop : 0;
  const foc = chatTyping() ? document.activeElement : null, focId = foc && foc.closest('.creply').dataset.chat, sel = foc && [foc.selectionStart, foc.selectionEnd];
  const fq = document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('cfilter') ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  detailKey = '__chats__'; main.replaceChildren();
  const D = chatsData, all = D && D.rows;
  main.append(el('div', 'dtitle', T('Conversations Teams', 'Teams conversations')));
  if (teamsHub(data)) main.append(el('div', 'meta', T('Lues par « ' + teamsHub(data) + ' », qui lit Teams pour ce poste : une réponse ou un fil confié passe par lui.', 'Read by "' + teamsHub(data) + '", which reads Teams for this machine: a reply or a thread handed over goes through it.')));
  if (!D) { main.append(loader(null, true)); return; }
  if (!all) { main.append(el('div', 'meta', T('Vue éteinte : le veilleur n’a encore rien listé ({ "conversations": { "enabled": true } } dans modules.teams de config.json).', 'View off: the watcher has not listed anything yet ({ "conversations": { "enabled": true } } in modules.teams of config.json).'))); return; }
  const followed = D.channels || [], tabs = chatTabs(all, followed.length), tab = tabs.find(t => t.key === chatTab) || tabs[0], onChan = tab.key === 'chan';
  // L'onglet ne montre que ses lignes, et parmi elles celles que le filtre retient.
  const rows = all.filter(r => (r.type === 'channel') === onChan && chatMatches(r, chatFilter)), wide = chanAll || !!chatFilter.trim();
  // Les récaps à envoyer comptent dans « Fils » : la somme des deux onglets est la pastille du bouton 💬 (chatsBadge).
  const due = t => t.todo + (t.key === 'chats' ? digestsNow().length : 0);
  const groups = chatGroups(rows), chan = channelGroup(rows), todo = due(tab), chats = tab.count;
  {
    const bar = el('div', 'ctabs');
    if (tabs.length > 1) for (const t of tabs) {
      const b = el('button', t.key === tab.key ? 'on' : null, t.key === 'chan' ? T('Canaux', 'Channels') : T('Fils', 'Chats'));
      if (due(t)) b.append(el('span', 'n', badgeText(due(t))));
      b.title = t.key === 'chan' ? T('Les conversations des canaux d’équipe que tu suis', 'The conversations of the team channels you follow') : T('Tes chats : 1:1, groupes, réunions', 'Your chats: 1:1, groups, meetings');
      b.onclick = () => { chatTab = t.key; localStorage.setItem('cc.chatTab', t.key); renderChats(); };
      bar.append(b);
    }
    const f = el('input', 'cfilter'); f.type = 'search'; f.value = chatFilter; f.placeholder = onChan ? T('Filtrer : canal, personne, mot…', 'Filter: channel, person, word…') : T('Filtrer : personne, groupe, mot…', 'Filter: person, group, word…');
    f.oninput = () => { chatFilter = f.value; renderChats(); }; f.onkeydown = e => { if (e.key === 'Escape' && chatFilter) { e.stopPropagation(); chatFilter = ''; renderChats(); } };
    bar.append(f); main.append(bar);
  }
  const tb = teamsBoard(data), canSend = canWrite && !!(tb && tb.conversations && tb.conversations.send);
  const meta = el('div', 'meta', (onChan
    ? T(followed.length + ' canaux suivis · ' + chats + ' conversations sur la période', followed.length + ' channels followed · ' + chats + ' conversations over the period')
    : T(chats + ' chats actifs sur 14 jours (1:1, groupes, réunions), qu’une session les suive ou non', chats + ' active chats over 14 days (1:1, groups, meetings), whether a session follows them or not'))
    + T(' · liste d’il y a ' + ago(data.now - D.at) + ' · ' + (todo ? todo + ' à traiter' : 'tu es à jour') + '. « Vu » pointe le dernier message affiché : ce qui arrive ensuite revient « à voir ».', ' · list from ' + ago(data.now - D.at) + ' ago · ' + (todo ? todo + ' to handle' : 'you are up to date') + '. "Seen" marks the last message shown: anything that arrives after comes back "to look at".')
    + (chatFilter.trim() ? T(' Filtre : ' + rows.length + ' sur ' + chats + '.', ' Filter: ' + rows.length + ' of ' + chats + '.') : ''));
  // Choisir les canaux suivis : sur le poste qui lit Teams (ailleurs, c'est là-bas que le réglage vit).
  if (canWrite && !teamsHub(data) && (onChan || tabs.length < 2)) { const b = el('button', 'cmore', chanPickOpen ? T('Fermer « Canaux suivis »', 'Close "Followed channels"') : T('Canaux suivis…', 'Followed channels…')); b.title = T('Choisir les canaux d’équipe dont les conversations figurent ici, et leur niveau', 'Choose the team channels whose conversations are listed here, and their level'); b.onclick = chanPickToggle; meta.append(' ', b); }
  main.append(meta);
  if (chanPickOpen) main.append(chanPickBox());
  const box = el('div', 'chats'), items = allItems(), bySession = chatSessionIndex(items);
  const dgs = digestsNow();
  if (dgs.length && !onChan) {
    const h = el('div', 'chead', T('Récaps à envoyer', 'Digests to send') + ' · ' + dgs.length);
    h.append(el('span', 'tx', T('plusieurs sessions attendent la même personne : un seul message numéroté à la place de leurs relances — corrige, décoche, envoie', 'several sessions wait for the same person: one numbered message instead of their reminders — edit, untick, send')));
    box.append(h);
    for (const d of dgs) box.append(digestBox(d, bySession));
  }
  // Onglet « Canaux » : d'abord ce qui attend ta réponse, puis une section par canal (ceux qui n'ont rien « à voir »
  // restent repliés derrière le bouton du bas, sauf sous un filtre).
  const secs = channelSections(chan.rows), quiet = onChan ? chan.rows.length - chan.fresh : 0;
  if (onChan) {
    // Un canal illisible (privé dont tu n'es pas membre, supprimé, droit non accordé) : dit ici, les autres sont lus.
    for (const c of followed) if (c.error) box.append(el('div', 'lerr', c.place + T(' — illisible : ', ' — could not be read: ') + c.error));
    if (!rows.length) box.append(el('div', 'meta', chatFilter.trim() ? T('Aucune conversation de canal ne correspond au filtre.', 'No channel conversation matches the filter.') : T('Rien dans les canaux suivis sur la période.', 'Nothing in the followed channels over the period.')));
    else if (!chan.fresh && !groups[0].rows.length && !wide) box.append(el('div', 'meta', T('Rien à voir dans les canaux suivis.', 'Nothing to look at in the followed channels.')));
    if (chan.fresh > 1 && canWrite && !chatFilter.trim()) { const b = el('button', 'cmore', T('Tout marquer vu (' + chan.fresh + ')', 'Mark all seen (' + chan.fresh + ')')); b.title = T('Pointe toutes les conversations de canal « à voir » d’un coup', 'Marks all "to look at" channel conversations at once'); b.onclick = () => chatSeen('canal:*', 'seen', data.now); box.append(b); }
  } else if (!rows.length && chatFilter.trim()) box.append(el('div', 'meta', T('Aucun chat ne correspond au filtre.', 'No chat matches the filter.')));
  for (const g of onChan ? [...(groups[0].rows.length ? [groups[0]] : []), ...secs.filter(s => wide || s.fresh)] : groups) {
    if (!g.rows.length && (g.key !== 'reply' || chatFilter.trim())) continue;
    const h = el('div', 'chead' + (g.key === 'chan' ? ' csec' : ''), g.title + ' · ' + (g.key === 'chan' ? (g.fresh ? g.fresh + T(' à voir', ' to look at') : T('à jour', 'up to date')) : g.rows.length)); if (g.hint) h.append(el('span', 'tx', g.hint));
    if (g.key === 'chan' && g.fresh && canWrite) { const b = el('button', null, T('Canal vu', 'Channel seen')); b.title = T('Pointe toutes les conversations de ce canal', 'Marks every conversation of this channel'); b.onclick = () => chatSeen(g.chan, 'seen', data.now); h.append(b); }
    if (g.key === 'unseen' && g.rows.length > 1 && canWrite) { const b = el('button', null, T('Tout marquer vu', 'Mark all seen')); b.title = T('Pointe toutes les conversations « à voir » d’un coup (celles où c’est à toi de répondre restent)', 'Marks all "to look at" conversations at once (the ones waiting for your reply stay)'); b.onclick = () => chatSeen('*', 'seen', D.at); h.append(b); }
    box.append(h);
    if (!g.rows.length && g.key === 'reply') box.append(el('div', 'meta', T('Personne n’attend ta réponse.', 'Nobody is waiting for your reply.')));
    // Canaux : les conversations « à jour » restent repliées derrière le bouton du bas.
    for (const r of g.key === 'chan' && !wide ? g.rows.slice(0, g.fresh) : g.rows) {
      const isChan = r.type === 'channel', k = g.key === 'chan' ? (r.unseen ? 'unseen' : 'ok') : g.key, cid = r.chatId;
      const row = el('div', 'crow g-' + k + (chatPicking === r.chatId ? ' picking' : ''));
      const t = el('div', 'ct', (CHAT_ICON[r.type] || '') + ' ' + (isChan && r.place && g.key !== 'chan' ? r.place + ' — ' : '') + (r.label || T('(chat sans nom)', '(unnamed chat)'))); t.append(el('span', 'when', T('il y a ' + ago(data.now - r.lastAt), ago(data.now - r.lastAt) + ' ago'))); row.append(t);
      const bs = el('div', 'cb');
      if (r.webUrl) { const l = withLogo(el('a', null, 'Teams ↗'), 'teams'); l.href = r.webUrl; l.target = '_blank'; l.rel = 'noopener'; l.title = T('Ouvrir la conversation dans Teams', 'Open the conversation in Teams'); bs.append(l); }
      { const b = el('button', null, chatThreads.has(r.chatId) ? T('Replier', 'Collapse') : T('Fil', 'Thread')); b.title = T('Les derniers messages de la conversation, en entier', 'The latest messages of the conversation, in full'); b.onclick = () => chatToggleThread(r.chatId); bs.append(b); }
      const mayReply = isChan ? canWrite && !!(chatsData && chatsData.channelReply) : canSend;
      if (mayReply) { const b = el('button', null, T('Répondre', 'Reply')); b.title = isChan ? T('Écrire ta réponse ici : elle part sous ce post, en ton nom — tout le canal la lit', 'Write your reply here: it goes under this post, on your behalf — the whole channel reads it') : T('Écrire ta réponse ici : elle part dans Teams en ton nom, sans ouvrir Teams', 'Write your reply here: it goes to Teams on your behalf, without opening Teams'); b.onclick = () => { chatReplying.has(r.chatId) ? chatReplying.delete(r.chatId) : chatReplying.add(r.chatId); renderChats(); const ta = main.querySelector('.creply[data-chat="' + CSS.escape(r.chatId) + '"] textarea'); if (ta) ta.focus(); }; bs.append(b); }
      if (canWrite && r.link) { const b = el('button', null, T('Détacher', 'Detach')); b.title = T('La session ne recevra plus les messages de ce fil', 'The session will no longer receive the messages of this thread'); b.onclick = () => chatLink(r.chatId, 'detach'); bs.append(b); }
      else if (canWrite) { const b = el('button', null, T('Confier', 'Hand over')); b.title = T(isChan ? 'Confier cette conversation à une session : elle reçoit le post et ses réponses puis toute la suite, jusqu’au détachement. Elle propose, rien ne part sans toi.' : 'Confier ce fil à une session : elle reçoit les messages à traiter puis toute la suite, jusqu’au détachement. Elle propose, rien ne part sans toi.', isChan ? 'Hand this conversation over to a session: it receives the post and its replies, then everything after, until you detach it. It suggests, nothing is sent without you.' : 'Hand this thread over to a session: it receives the messages to handle and everything after, until you detach it. It suggests, nothing is sent without you.'); b.onclick = () => chatPick(r.chatId, null); bs.append(b); }
      if (k === 'reply') { const b = el('button', null, T('Rien à répondre', 'Nothing to reply')); b.title = T('Tu as lu, il n’y a rien à répondre : la conversation passe « à jour » jusqu’au prochain message', 'You read it, there is nothing to reply: the conversation is "up to date" until the next message'); b.onclick = () => chatSeen(r.chatId, 'seen', r.lastAt); bs.append(b); }
      else if (k === 'unseen') { const b = el('button', null, T('Vu', 'Seen')); b.title = T('Tu as vu ce qui s’est passé ici : la conversation passe « à jour » jusqu’au prochain message', 'You saw what happened here: the conversation is "up to date" until the next message'); b.onclick = () => chatSeen(r.chatId, 'seen', r.lastAt); bs.append(b); }
      else if (r.by !== 'me' && r.by !== 'app') { const b = el('button', null, '↺'); b.title = T('Remettre à voir', 'Mark as to look at again'); b.onclick = () => chatSeen(r.chatId, 'unseen', r.lastAt); bs.append(b); }
      row.append(bs);
      const th = chatThreads.get(r.chatId);
      if (chatThreads.has(r.chatId)) {
        // Fil déplié : les derniers messages, du plus ancien au plus récent (il remplace les messages à lire, qu'il contient).
        const x = el('div', 'cthread');
        if (!th) x.append(loader());
        else { if (!th.messages.length || !th.fresh) x.append(el('div', 'tx', th.messages.length ? T('fil pas encore relu depuis le dernier message (prochaine passe du veilleur, 2 min)', 'thread not re-read since the last message yet (next watcher pass, 2 min)') : T('fil pas encore lu par le veilleur (prochaine passe, 2 min)', 'thread not read by the watcher yet (next pass, 2 min)'))); for (const m of th.messages) x.append(chatMsg(m, true, cid, !!r.link)); }
        row.append(x); if (th) requestAnimationFrame(() => { x.scrollTop = x.scrollHeight; });
      } else {
        const m = el('div', 'cm'), news = r.news || [];
        if (news.length > 1) m.append(el('div', 'cnt', T(news.length + ' messages à lire', news.length + ' messages to read')));
        if (news.length) for (const x of news) m.append(chatMsg(x, news.length > 1, cid, !!r.link));
        else {
          const last = chatMsg({ by: r.by, from: r.lastFrom, at: r.lastAt, text: r.excerpt }, false);
          // « À jour » : deux lignes suffisent, un clic donne le message entier.
          if (k === 'ok' && !chatWide.has(r.chatId)) { last.classList.add('clamp'); last.title = T('Clic : afficher le message en entier', 'Click: show the whole message'); last.onclick = () => { chatWide.add(r.chatId); renderChats(); }; }
          m.append(last);
        }
        row.append(m);
      }
      const s = el('div', 'cs');
      if (r.auto === 'capped') { const x = el('span', 'lerr', T('aucune session ouverte : le plafond de ce canal est atteint (openMax, sur 24 h) — à toi de voir, ou « Confier »', 'no session opened: this channel’s cap is reached (openMax, over 24 h) — yours to look at, or "Hand over"')); s.append(x); }
      else if (r.auto === 'opened') s.append(el('span', 'tag link', T('session ouverte par ce post', 'session opened by this post')));
      if (r.ball === 'reply') s.append(el('span', 'tag toreply', T('à toi de répondre', 'your turn to reply') + (r.why ? ' — ' + CHAT_WHY[r.why] : '')));
      else if (r.ball === 'session') s.append(el('span', 'tag ses', r.link ? (r.link.pending ? T('confié — remise à la session en cours', 'handed over — delivery to the session in progress') : T('confié — la session a reçu ce message', 'handed over — the session received this message')) : T('une session a reçu ce message', 'a session received this message')));
      if (r.link && r.ball !== 'session') s.append(el('span', 'tag link', T('🔗 fil confié', '🔗 thread handed over')));
      if (r.link && r.link.lastError) s.append(el('span', 'lerr', T('remise en attente : ', 'delivery pending: ') + r.link.lastError));
      else if (r.ball === 'waiting') s.append(el('span', 'tag wait', T('en attente de leur réponse', 'waiting for their reply')));
      for (const x of r.sessions) {
        const it = bySession.get(x.sessionId);
        if (it) { const b = el('button', 'chip', label(it) + ' — ' + CHAT_ROLE[x.role]); b.title = T('Ouvrir la session (' + LABEL[it.state] + ')', 'Open the session (' + LABEL[it.state] + ')'); b.onclick = () => select(it.key, true); b.dataset.opens = it.key; s.append(b); }
        else { const o = el('span', 'chip gone', T('session fermée — ', 'closed session — ') + CHAT_ROLE[x.role]); o.title = x.sessionId; s.append(o); }
      }
      if (s.childNodes.length) row.append(s);
      if (canWrite && chatPicking === r.chatId && !r.link) {
        const f = el('div', 'cpick'), sel = el('select');
        const o0 = el('option', null, T('➕ Nouvelle session', '➕ New session')); o0.value = 'new'; sel.append(o0);
        for (const it of chatTargets(items, chatMachines(data.peers, teamsHub(data), selfMachine()))) { const o = el('option', null, label(it) + ' — ' + LABEL[it.state] + (it.machine ? '  🖧 ' + it.machine : '')); o.value = it.sessionId; sel.append(o); }
        sel.value = [...sel.options].some(o => o.value === chatPickValue) ? chatPickValue : 'new';
        // Nouvelle session seulement : son dossier et son modèle.
        const cw = el('select', 'cwd'); cw.title = T('Dossier où s’ouvre la nouvelle session. « Par défaut » : celui des demandes entrantes (inbound.cwd dans modules.teams de config.json).', 'Folder the new session opens in. "Default": the one of inbound requests (inbound.cwd in modules.teams of config.json).');
        chatFillFolders(cw); cw.onchange = () => { chatPickCwd = cw.value; };
        const mo = el('select', 'mod'); mo.title = T('Modèle de la nouvelle session. « Par défaut » : celui des demandes entrantes (inbound.model), sinon celui de ta config.', 'Model of the new session. "Default": the one of inbound requests (inbound.model), else the one in your config.');
        { const o = el('option', null, T('Modèle par défaut', 'Default model')); o.value = ''; mo.append(o); }
        for (const e of (ui().models || []).filter(e => e.offer !== false)) { const o = el('option', null, e.label + (e.cost !== 1 ? ' ' + costFactor(e.cost) : '')); o.value = e.match; mo.append(o); }
        if (![...mo.options].some(o => o.value === chatPickModel)) chatPickModel = '';
        mo.value = chatPickModel; mo.onchange = () => { chatPickModel = mo.value; };
        cw.hidden = mo.hidden = sel.value !== 'new';
        sel.onchange = () => { chatPickValue = sel.value; cw.hidden = mo.hidden = sel.value !== 'new'; };
        const note = el('input'); note.type = 'text'; note.maxLength = 1500; note.placeholder = T('Ce que tu en attends (facultatif) — ta consigne à la session', 'What you expect (optional) — your instruction to the session'); note.value = chatPickNote; note.oninput = () => { chatPickNote = note.value; };
        const fl = el('label'), cb = el('input'); cb.type = 'checkbox'; cb.checked = chatPickFollow; cb.onchange = () => { chatPickFollow = cb.checked; }; fl.append(cb, T('lui remettre aussi la suite du fil', 'also hand it the rest of the thread')); fl.title = T('Coché : la session reçoit tous les prochains messages du fil, jusqu’au « Détacher ». Décoché : une seule remise.', 'Checked: the session gets every next message of the thread, until "Detach". Unchecked: a single handover.');
        const ok = el('button', null, T('Confier', 'Hand over')); ok.title = T('Entrée', 'Enter'); ok.onclick = () => chatLink(r.chatId, 'attach', sel.value);
        const no = el('button', null, T('Annuler', 'Cancel')); no.title = T('Échap', 'Esc'); no.onclick = () => { chatPickClose(); renderChats(); };
        const picks = [...chatPickAnchors.values()], one = picks[0];
        f.append(picks.length > 1 ? el('span', 'from', T('À partir des ' + picks.length + ' messages retenus → ', 'From the ' + picks.length + ' picked messages → ')) : one ? el('span', 'from', T('À partir du message de ' + one.who + ' (il y a ' + ago(data.now - one.at) + ') → ', 'From the message of ' + one.who + ' (' + ago(data.now - one.at) + ' ago) → ')) : T('Confier ce fil à ', 'Hand this thread to '), sel, cw, mo, note, fl, ok, no,
          el('span', 'tx', picks.length ? T('elle reçoit ' + (picks.length > 1 ? 'ces messages' : 'ce message') + ', ce qui l’entoure et ta consigne · « + ajouter » sur d’autres messages (ou « Fil » pour les plus anciens) pour compléter', 'it gets ' + (picks.length > 1 ? 'these messages' : 'this message') + ', what surrounds them and your instruction · "+ add" on other messages (or "Thread" for older ones) to complete') : T('elle reçoit les messages à traiter et ta consigne · ou « → session » sur les messages à retenir', 'it gets the messages to handle and your instruction · or "→ session" on the messages to pick')));
        row.append(f);
      }
      if (mayReply && chatReplying.has(r.chatId)) {
        const f = el('div', 'creply'); f.dataset.chat = r.chatId;
        const ta = el('textarea'); ta.placeholder = isChan ? T('Ta réponse sous ce post — publique : tout le canal la lit…', 'Your reply under this post — public: the whole channel reads it…') : T('Ta réponse à ' + (r.label || 'ce chat') + '…', 'Your reply to ' + (r.label || 'this chat') + '…'); ta.value = chatDrafts.get(r.chatId) || ''; ta.spellcheck = true;
        ta.oninput = () => chatDrafts.set(r.chatId, ta.value);
        const rb = el('div', 'rb'), busy = chatSending === r.chatId;
        const ok = el('button', null, busy ? T('Envoi…', 'Sending…') : T('Envoyer', 'Send')); ok.disabled = !!chatSending; ok.title = T('Poste ce message dans Teams, en ton nom  ( Ctrl+Entrée )', 'Posts this message in Teams, on your behalf  ( Ctrl+Enter )'); ok.onclick = () => chatSend(r.chatId);
        const no = el('button', null, T('Annuler', 'Cancel')); no.title = T('Referme sans envoyer (le brouillon est gardé)  ( Échap )', 'Closes without sending (the draft is kept)  ( Esc )'); no.onclick = () => { chatReplying.delete(r.chatId); renderChats(); };
        rb.append(ok, no, el('span', 'tx', isChan ? T('part sous ce post, en ton nom, tel quel — visible de tout le canal · Ctrl+Entrée pour envoyer', 'goes under this post, on your behalf, as is — visible to the whole channel · Ctrl+Enter to send') : T('part dans Teams en ton nom, tel quel · Ctrl+Entrée pour envoyer', 'goes to Teams on your behalf, as is · Ctrl+Enter to send')));
        f.append(ta, rb); row.append(f);
      }
      box.append(row);
    }
  }
  if (quiet && !chatFilter.trim()) { { const b = el('button', 'cmore', chanAll ? T('Replier les ' + quiet + ' conversations à jour', 'Collapse the ' + quiet + ' up-to-date conversations') : T('Afficher les ' + quiet + ' conversations à jour', 'Show the ' + quiet + ' up-to-date conversations')); b.onclick = () => { chanAll = !chanAll; renderChats(); }; box.append(b); }
  }
  main.append(box); main.scrollTop = keep;
  if (fq) { const f = main.querySelector('.cfilter'); if (f) { f.focus(); try { f.setSelectionRange(fq[0], fq[1]); } catch { /* champ sans sélection */ } } }
  if (focId) { const ta = main.querySelector('.creply[data-chat="' + CSS.escape(focId) + '"] textarea'); if (ta) refocus(ta, sel); }
}

// ── DEMANDER AU MÉTIER : des questions mises de côté vers Teams ──
// Une session (sous AI-DLC ou non) pose ses questions de décision en dialogue à options. Quand la réponse appartient
// à un collègue qu'on ne peut pas joindre sur le moment, « Chat about this » met le dialogue de côté, et ce bloc de la
// carte prépare la consigne : la session écrit elle-même au collègue par son connecteur Teams, déclare chaque question
// (`validation expect`), rend la main, puis reprend quand la réponse lui est remise. La page n'envoie rien : la
// consigne est recopiée dans la zone de réponse, à relire avant de l'envoyer.
// La consigne pour les questions retenues, le destinataire et le travail AI-DLC de la session (`work`, null hors
// AI-DLC) ; '' sans question ou sans destinataire. PURE (testée : server/test/business-ask-page.test.ts).
function businessAsk(qs, to, work, en) {
  const who = String(to || '').replace(/\s+/g, ' ').trim(), list = (Array.isArray(qs) ? qs : []).filter(q => q && q.question);
  if (!who || !list.length) return '';
  const one = list.length === 1, out = [];
  out.push(en ? 'I cannot answer ' + (one ? 'this question' : 'these questions') + ' myself: the decision belongs to ' + who + '. Ask them on Teams, in one message, and do not wait for me.'
    : 'Je ne peux pas répondre moi-même à ' + (one ? 'cette question' : 'ces questions') + ' : la décision revient à ' + who + '. Pose-' + (one ? 'la' : 'les') + '-lui sur Teams, en un seul message, sans m’attendre.');
  list.forEach((q, i) => {
    out.push('');
    out.push('Q' + (i + 1) + (q.header ? ' (' + q.header + ')' : '') + (en ? ': ' : ' : ') + String(q.question).trim());
    for (const o of Array.isArray(q.options) ? q.options : []) if (o && o.label) out.push('  - ' + o.label + (o.description ? ' — ' + o.description : ''));
  });
  out.push('');
  const where = work && work.intent ? (en ? ', write it down in the questionnaire of the current stage' + (work.stage ? ' (' + work.stage + ')' : '') + ' of the work ' + work.intent + ', as an answer given by ' + who + ','
    : ', reporte-la dans le questionnaire de l’étape en cours' + (work.stage ? ' (' + work.stage + ')' : '') + ' du travail ' + work.intent + ', comme réponse donnée par ' + who + ',') : ',';
  const steps = en ? [
    'Write for someone who has not followed the work: the context in two sentences, then each question with its id (Q1, Q2…) and its options in plain words, without technical vocabulary.',
    'If every question is settled by a plain yes (no choice between options), end your message with: "A 👍 on this message counts as your approval." Otherwise leave that sentence out.',
    'Declare each question right after sending, with the same ids (`validation expect`).',
    'Then end your turn: the reply will be handed to you here.',
    'When it arrives, record each decision (`validation record`)' + where + ' and resume where you stopped, without asking me again. If the reply settles only some of the questions, go on with what does not depend on the others.',
  ] : [
    'Écris pour quelqu’un qui n’a pas suivi le travail : le contexte en deux phrases, puis chaque question avec son identifiant (Q1, Q2…) et ses options en mots simples, sans vocabulaire technique.',
    'Si chaque question se valide par un simple oui (aucun choix entre des options), termine ton message par : « Un 👍 sur ce message vaut validation. » Sinon ne mets pas cette phrase.',
    'Déclare chaque question juste après l’envoi, avec les mêmes identifiants (`validation expect`).',
    'Rends ensuite la main : la réponse te sera remise ici.',
    'Quand elle arrive, enregistre chaque décision (`validation record`)' + where + ' puis reprends là où tu t’es arrêtée, sans me redemander. Si la réponse ne tranche qu’une partie des questions, avance sur ce qui ne dépend pas des autres.',
  ];
  steps.forEach((s, i) => out.push((i + 1) + '. ' + s));
  return out.join('\n');
}
// À QUI DEMANDER : les personnes que le ticket de la session concerne (`people`, lues par l'étiqueteur), le demandeur
// d'abord, puis qui répond du domaine, puis qui suit le ticket ; à défaut, ou en complément, le demandeur et le
// responsable des tags de la session. Sans doublon. PURE (testée).
function baskPeople(people, tags) {
  const out = [], seen = new Set();
  const add = (name, role) => { const n = String(name || '').replace(/\s+/g, ' ').trim(), k = n.toLowerCase(); if (!n || seen.has(k)) return; seen.add(k); out.push({ name: n, role }); };
  const list = (Array.isArray(people) ? people : []).filter(p => p && typeof p === 'object'), ts = (Array.isArray(tags) ? tags : []).filter(t => t && typeof t === 'object');
  for (const p of list) if (p.role === 'requester') add(p.name, 'requester');
  for (const t of ts) if (t.axis === 'demandeur') add(t.v, 'requester');
  for (const p of list) if (p.role === 'owner') add(p.name, 'owner');
  for (const p of list) if (p.role !== 'requester' && p.role !== 'owner') add(p.name, 'follower');
  for (const t of ts) if (t.axis === 'responsable') add(t.v, 'assignee');
  return out;
}
const BASK_ROLE = () => ({ requester: T('demandeur', 'requester'), owner: T('référent du domaine', 'domain owner'), follower: T('suit le ticket', 'follows the ticket'), assignee: T('responsable du ticket', 'ticket assignee') });
// Le formulaire « Demander au métier » : les questions à transmettre (toutes cochées), le destinataire — choisi dans
// la liste des personnes du ticket, le demandeur par défaut, ou tapé (retenu d'une fois sur l'autre) — et le bouton,
// qui remet la consigne à `use`.
function businessAskForm(qs, it, label, title, hint, use) {
  const box = el('details', 'bask'), picks = [];
  box.append(el('summary', null, T('💬 Demander au métier sur Teams', '💬 Ask a colleague on Teams')));
  if (qs.length > 1) qs.forEach((q, i) => {
    const l = el('label', 'bq'), cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = true; picks.push(cb);
    l.append(cb, el('b', null, ' ' + (q.header || 'Question ' + (i + 1))), el('span', null, ' — ' + q.question)); box.append(l);
  });
  const row = el('div', 'row'), to = document.createElement('input'); to.type = 'text'; to.placeholder = T('À qui ? Prénom Nom', 'To whom? First Last');
  try { to.value = localStorage.getItem('cc.bask.to') || ''; } catch {}
  const who = baskPeople(it.people, it.tags), roles = BASK_ROLE(), sel = who.length ? document.createElement('select') : null;
  if (sel) {
    sel.title = T('Les personnes que le ticket de la session concerne', 'The people the session’s ticket concerns');
    for (const p of who) { const o = document.createElement('option'); o.value = p.name; o.textContent = p.name + ' — ' + roles[p.role]; sel.append(o); }
    const o = document.createElement('option'); o.value = ''; o.textContent = T('Quelqu’un d’autre…', 'Someone else…'); sel.append(o);
    to.hidden = true; sel.onchange = () => { to.hidden = !!sel.value; if (!sel.value) to.focus(); };
  }
  const go = el('button', null, label); go.title = title;
  const fire = () => {
    const name = sel && sel.value ? sel.value : to.value;
    const msg = businessAsk(qs.filter((_, i) => !picks.length || picks[i].checked), name, isLive(it) && it.aidlc ? it.aidlc : null, T(false, true));
    if (!msg) { to.focus(); return; }
    if (!(sel && sel.value)) try { localStorage.setItem('cc.bask.to', to.value.trim()); } catch {}
    use(msg);
  };
  go.onclick = fire; to.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); fire(); } };
  if (sel) row.append(sel);
  row.append(to, go); box.append(row, el('div', 'hint', hint));
  return box;
}
const BASK_HINT = () => T('La session écrit elle-même au collègue, déclare les questions, puis attend sa réponse sans te bloquer : elle passe sous « En attente sur Teams ». À la réponse, rien à cliquer : la session l’enregistre et reprend seule. Si le collègue te répond ailleurs que sur Teams, rapporte sa réponse à la session.', 'The session writes to your colleague itself, declares the questions, then waits for the reply without blocking you: it moves under "Waiting on Teams". On the reply, nothing to click: the session records it and resumes by itself. If your colleague answers you elsewhere than on Teams, tell the session what they said.');
// La consigne dans la zone de réponse ; false si elle n'est pas disponible.
function businessAskFill(msg) {
  const t = $('sendtext'); if (!t || t.disabled) return false;
  t.value = msg; t.dispatchEvent(new Event('input')); t.focus(); return true;
}
// Un point d'attention « choix par défaut » (pointsBlock, app.js) à faire trancher par un collègue : la consigne va
// dans la zone de réponse, adressée à la première personne que le ticket de la session concerne — sinon à un nom à
// compléter avant l'envoi. Faux si la zone de réponse n'est pas disponible.
function businessAskPoint(it, text) {
  const who = baskPeople(it.people, it.tags)[0];
  const q = T('Tu as tranché par défaut : ' + text + ' — est-ce le bon choix ?', 'You decided by default: ' + text + ' — is it the right choice?');
  const msg = businessAsk([{ header: '', question: q, options: [] }], who ? who.name : T('<Prénom Nom>', '<First Last>'), isLive(it) && it.aidlc ? it.aidlc : null, T(false, true));
  return !!msg && businessAskFill(msg);
}
// Consigne préparée depuis un dialogue encore ouvert, en attente de la carte des questions mises de côté (même
// identifiant d'appel) : { key, id, text, at }. Oubliée après deux minutes.
let baskPending = null;
// Le bloc de la carte des questions mises de côté. Une consigne préparée depuis le dialogue y est déposée.
function businessAskBox(c, p, it) {
  const qs = p && Array.isArray(p.questions) ? p.questions : []; if (!qs.length || !c) return;
  if (baskPending && baskPending.key === it.key && baskPending.id === p.id) { if (Date.now() - baskPending.at > 120000 || businessAskFill(baskPending.text)) baskPending = null; }
  c.append(businessAskForm(qs, it, T('Préparer la demande', 'Prepare the request'), T('Recopie la consigne dans ta réponse — rien n’est envoyé tant que tu ne l’envoies pas', 'Copies the instruction into your reply — nothing is sent until you send it'), BASK_HINT(), businessAskFill));
}
// Le bloc du dialogue encore ouvert : le bouton choisit « Chat about this » dans le terminal (`aside`), ce qui met le
// dialogue de côté, et la consigne attend dans la zone de réponse — rien n'est envoyé au collègue ni à la session.
function businessAskLive(c, asked, it, aside) {
  const qs = asked && Array.isArray(asked.questions) ? asked.questions : []; if (!qs.length) return;
  c.append(businessAskForm(qs, it, T('Mettre de côté et préparer la demande', 'Set aside and prepare the request'),
    T('Choisit « Chat about this » dans le terminal, puis recopie la consigne dans ta réponse — elle ne part que quand tu l’envoies', 'Picks "Chat about this" in the terminal, then copies the instruction into your reply — it leaves only when you send it'),
    T('Le dialogue est mis de côté sans réponse. ', 'The dialog is set aside unanswered. ') + BASK_HINT(),
    msg => { baskPending = { key: it.key, id: asked.id, text: msg, at: Date.now() }; businessAskFill(msg); aside(); }));
}

// ── Suivi des mandats (« ⚖ Suivi des mandats » du menu ⋯, /api/teams-mandates) : la fiche d'une session ne montre que
// ses mandats en vigueur. Ici, tous ceux du poste, le plus récent d'abord, finis compris : quand chacun a été donné,
// les décisions métier enregistrées sur son ticket, ce que les sessions ont fait sous son couvert, où elles ont rendu
// la main, et sa fin. Lu à l'ouverture de la boîte, relu par « Rafraîchir ».
const MANDATE_DEC = { valide:T('✅ validé', '✅ approved'), 'valide-reserve':T('✅ validé sous réserve', '✅ approved with a reservation'), refuse:T('⛔ refusé', '⛔ refused'), 'a-preciser':T('à préciser', 'to clarify') };
// Les compteurs en tête du suivi : mandats en vigueur et finis, décisions métier, gestes faits, mains rendues. Pure
// (testée : server/test/page-pure.test.ts).
function mandateLogCounts(periods) {
  const c = { on: 0, ended: 0, decisions: 0, done: 0, stops: 0 };
  for (const p of Array.isArray(periods) ? periods : []) {
    if (!p) continue;
    if (p.ended) c.ended++; else c.on++;
    c.decisions += (p.decisions || []).length;
    for (const a of p.acts || []) if (a.what === 'stop') c.stops++; else c.done++;
  }
  return c;
}
// Le fil d'un mandat dans l'ordre du temps : décisions métier (`d`) et gestes des sessions (`a`) mêlés. Les décisions
// déjà enregistrées quand il a été donné (`before`) n'y sont pas : la boîte les range à part, repliées. Pure (testée).
function mandateLogLines(p) {
  const l = [...((p && p.decisions) || []).filter(d => !d.before).map(d => ({ at: d.at, d })), ...((p && p.acts) || []).map(a => ({ at: a.at, a }))];
  return l.sort((x, y) => x.at - y.at);
}
// Où en est un mandat : en vigueur jusqu'à quand, ou comment et quand il a fini. `day` rend une date. Pure (testée).
function mandateLogState(p, day) {
  if (p.ended === 'off') return T('retiré le ' + day(p.endAt), 'withdrawn on ' + day(p.endAt));
  if (p.ended === 'expired') return T('éteint le ' + day(p.endAt) + ' (30 jours)', 'ended on ' + day(p.endAt) + ' (30 days)');
  return T('en vigueur jusqu’au ' + day(p.until), 'in force until ' + day(p.until));
}
// Une décision métier du suivi, en une ligne : quand, laquelle, par qui. Pure (testée).
function mandateDecisionLine(d, at) {
  return at(d.at) + ' · ' + d.q + ' ' + (MANDATE_DEC[d.decision] || d.decision) + T(' par ', ' by ') + d.validator + (d.channel ? ' (' + d.channel + ')' : '');
}
async function openMandates() {
  let j = null;
  const read = async () => { try { const r = await fetch('/api/teams-mandates', { cache:'no-store' }); j = r.ok ? await r.json() : null; } catch { j = null; } };
  await read();
  const at = ms => new Date(ms).toLocaleString(LOCALE, { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const day = ms => new Date(ms).toLocaleDateString(LOCALE, { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit' });
  formDialog('teamdlg wide valsdlg mlogdlg', (d, end) => {
    const title = el('div', 'askq', T('⚖ Suivi des mandats', '⚖ Mandates log')), sub = el('div', 'askbody'), read_ = el('span', 'askbody'), body = el('div', 'vbody twaits');
    // Le nom d'une session encore connue de la page ouvre sa fiche ; sinon le début de son identifiant.
    const sess = sid => {
      const s = data && (data.sessions || []).find(x => x.sessionId === sid);
      if (!s) return el('span', 'tx', String(sid || '?').slice(0, 8));
      const b = el('button', 'vtk mls', label(s)); b.title = T('Ouvrir cette session', 'Open this session');
      b.onclick = () => { end(null); select(s.key, true); };
      return b;
    };
    const fill = () => {
      body.replaceChildren(); read_.textContent = T('lu à ', 'read at ') + hhmm(Date.now());
      const ps = (j && j.periods) || [], c = mandateLogCounts(ps);
      sub.textContent = !j ? T('Suivi illisible.', 'Could not read the log.')
        : T(c.on + ' en vigueur · ' + c.ended + ' fini' + (c.ended > 1 ? 's' : '') + ' · ' + c.decisions + ' décision' + (c.decisions > 1 ? 's' : '') + ' métier · ' + c.done + ' geste' + (c.done > 1 ? 's' : '') + ' fait' + (c.done > 1 ? 's' : '') + ' sous mandat · ' + c.stops + ' fois la main rendue',
          c.on + ' in force · ' + c.ended + ' ended · ' + c.decisions + ' business decision' + (c.decisions > 1 ? 's' : '') + ' · ' + c.done + ' thing' + (c.done > 1 ? 's' : '') + ' done under mandate · handed back ' + c.stops + ' time' + (c.stops > 1 ? 's' : ''));
      if (j && !ps.length) body.append(el('div', 'tx', T('Aucun mandat donné sur ce poste.', 'No mandate given on this machine.')));
      for (const p of ps) {
        const l = el('div', 'tw mdt' + (p.ended ? '' : ' on'));
        const h = el('div', 'mlh', '⚖ ' + (p.hd || T('Session', 'Session')) + T(' · donné le ', ' · given on ') + at(p.at) + ' · ' + mandateLogState(p, day));
        if (p.sessionId) { h.append(' · ', sess(p.sessionId)); h.append(el('span', 'tx', T(' (merge de sa PR)', ' (merging its PR)'))); }
        l.append(h);
        const decision = (to, x) => {
          const r = el('div', 'tx mld', mandateDecisionLine(x, at));
          r.append(' · ', sess(x.sessionId));
          to.append(r);
          if (x.question) to.append(el('div', 'tx mlq', x.question));
          if (x.reserve) to.append(el('div', 'tx mlq', (x.decision === 'a-preciser' ? T('Demande : ', 'Asks: ') : T('Réserve : ', 'Reservation: ')) + x.reserve));
          if (x.quote) to.append(el('div', 'tx mlq q', T('« ' + x.quote + ' »', '"' + x.quote + '"')));
        };
        // Ce que le ticket portait déjà quand le mandat a été donné : replié, pour laisser voir ce qui s'est passé depuis.
        const before = (p.decisions || []).filter(x => x.before);
        if (before.length) {
          const f = el('details', 'mlb');
          f.append(el('summary', 'tx', T(before.length + ' décision' + (before.length > 1 ? 's' : '') + ' métier déjà enregistrée' + (before.length > 1 ? 's' : '') + ' sur ce ticket quand le mandat a été donné', before.length + ' business decision' + (before.length > 1 ? 's' : '') + ' already recorded on this ticket when the mandate was given')));
          for (const x of before) decision(f, x);
          l.append(f);
        }
        const lines = mandateLogLines(p);
        for (const x of lines) {
          if (x.d) { decision(l, x.d); continue; }
          const r = el('div', 'tx' + (x.a.what === 'stop' ? ' alert' : ''), mandateActLine(x.a));
          if (x.a.sessionId && x.a.sessionId !== p.sessionId) r.append(' · ', sess(x.a.sessionId));
          l.append(r);
        }
        if (!lines.length) l.append(el('div', 'tx', T('Rien n’a été noté depuis que ce mandat a été donné.', 'Nothing was written down since this mandate was given.')));
        body.append(l);
      }
    };
    const again = el('button', '', T('Rafraîchir', 'Refresh')), close = el('button', 'primary', T('Fermer', 'Close'));
    again.onclick = async () => { await read(); fill(); }; close.onclick = () => end(null);
    const btns = el('div', 'askbtns'); btns.append(read_, again, close);
    fill(); d.append(title, sub, body, btns);
  });
}
$('mandatesbtn').onclick = () => { void openMandates(); };

// ── Captures et pièces d'un message remis à une session ──
// La carte d'un message Teams ou email montre ce qu'il porte, dès que c'est écrit sur le poste de la session (par la
// session elle-même, commande `attachment` du veilleur, ou par « Afficher les pièces » ici) : les captures en vignettes,
// les autres pièces en liens. Rien d'écrit encore : le bouton les fait lire par le veilleur, au même endroit.
const piecesSeen = new Map();   // poste|session|messages → { at, pieces, busy } : la conversation se redessine à chaque lecture
function relayPiecesBox(d, pc) {
  const c = conv; if (!c || !c.id) return;
  const key = (c.machine || '') + '|' + c.id + '|' + (pc.mail ? 'mail:' : pc.chat + ':') + pc.ids.join(',');
  const box = el('div', 'rpieces'); box.dataset.key = key; d.append(box);
  const hit = piecesSeen.get(key);
  if (hit && hit.pieces) piecesDraw(box, c, pc, hit);
  // Encore rien : relu de temps en temps, la session peut les lire entre-temps.
  if (!hit || (!hit.busy && !(hit.pieces && hit.pieces.length) && Date.now() - hit.at > 20000)) void piecesLoad(c, pc, key);
}
async function piecesLoad(c, pc, key, read) {
  const was = piecesSeen.get(key) || {};
  piecesSeen.set(key, { ...was, at: Date.now(), busy: true });
  let v = { pieces: was.pieces || [] }, err = null;
  try {
    const r = read
      ? await fetch(sx(c, '/api/teams-pieces-read'), { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ sessionId: c.id, chat: pc.chat, mail: pc.mail, ids: pc.ids }) })
      : await fetch(sx(c, '/api/teams-pieces?session=' + encodeURIComponent(c.id) + '&ids=' + encodeURIComponent(pc.ids.join(','))), { cache:'no-store' });
    const j = r.ok ? await r.json() : { error: 'HTTP ' + r.status };
    if (Array.isArray(j.pieces)) v = { pieces: j.pieces }; err = j.error || null;
  } catch { err = T('serveur injoignable', 'server unreachable'); }
  const now = { at: Date.now(), pieces: v.pieces, busy: false, ...(read && err ? { err } : {}) };
  piecesSeen.set(key, now);
  if (read && err) say(T('pièces non lues : ', 'attachments not read: ') + err);
  for (const b of document.querySelectorAll('.rpieces')) if (b.dataset.key === key) piecesDraw(b, c, pc, now);
}
function piecesDraw(box, c, pc, v) {
  box.replaceChildren();
  const ps = v.pieces || [], imgs = imageFigures(ps.filter(p => p.image).map(p => p.path));
  if (imgs) box.append(imgs);
  const files = ps.filter(p => !p.image);
  if (files.length) withFiles({ sessionId: c.id, machine: c.machine }, '', () => {
    for (const f of files) { const r = el('div', 'rpfile'); r.title = f.path; r.append('📎 ', fileCode(f.path, f.name)); box.append(r); }
  });
  if (ps.length) return;
  if (v.busy) { box.append(el('div', 'rpnote', T('lecture des pièces…', 'reading the attachments…'))); return; }
  if (!canWrite) return;
  const b = el('button', 'quick', T('🖼 Afficher les pièces du message', '🖼 Show the message’s attachments'));
  b.title = v.err || T('Le veilleur Teams les lit et les écrit sur le poste de la session, là où elle les aurait mises', 'The Teams watcher reads them and writes them on the session’s machine, where the session would have put them');
  b.onclick = () => { b.disabled = true; b.textContent = T('lecture des pièces…', 'reading the attachments…'); void piecesLoad(c, pc, box.dataset.key, true); };
  box.append(b);
  if (v.err) box.append(el('div', 'rpnote', v.err));
}
